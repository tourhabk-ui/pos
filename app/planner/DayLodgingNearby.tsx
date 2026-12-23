'use client';

/**
 * «Где переночевать рядом» — блок у дня планера: ОДИН подходящий вариант
 * жилья Суточно.ру (Планер 2.0, этап 1, слово владельца «го», 18.12:
 * «меньше мусора», один вариант на потребность) вместо прежних 3–5 карточек.
 * Остальные варианты сервера — под неброской ссылкой «Ещё варианты».
 *
 * Показывается только когда сервер ответил enabled (флаг
 * PLANNER_LODGING_ENABLED и заданный SUTOCHNO_ERID) и для дня нашлись
 * варианты. Нет вариантов — нет блока, без пустых заглушек.
 *
 * Маркировка рекламы: метка «Реклама» и строка «Реклама. АО "СУТОЧНО". ИНН 7300037501»
 * (текст из кабинета Travelpayouts), erid — от сервера (SUTOCHNO_ERID).
 * Фото — прямая ссылка на CDN Суточно, referrer не передаётся.
 * Ссылки ведут на Суточно через партнёрскую ссылку Travelpayouts; данных
 * туриста в них нет.
 */

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export interface LodgingOptionView {
  id: string;
  title: string;
  town: string;
  nightPrice: number;
  priceDate: string;
  photo: string | null;
  href: string;
  distanceKm: number;
}

interface LodgingResponse {
  enabled: boolean;
  erid: string | null;
  days: Array<{ day: number; radiusKm: number; options: LodgingOptionView[] }>;
}

export interface DayLike {
  day: number;
  type: string;
  coords: [number, number];
  /** У тура дня нет точки места: coords — центр Петропавловска, а не место (движок, аудит дорог 22.11). */
  pointUnknown?: boolean;
  /** Точка места тура, если движок её знает. */
  weatherPoint?: [number, number];
  /** Тур дня: ночлег в его программе — свой, жильё рядом не предлагаем. */
  realTour?: { lodgingIncluded?: boolean | null; durationDays?: number } | null;
}

/**
 * Точка дня для подбора жилья. null — места дня мы не знаем, и «рядом»
 * считать не от чего: блок у такого дня не показывается.
 */
export function dayLodgingPoint(d: DayLike): { lat: number; lng: number } | null {
  if (d.type === 'departure') return null;
  if (d.pointUnknown) return null;
  // Ночь в программе тура (палатки, гостиница оператора) или многодневный
  // тур без отметки «без проживания»: реклама жилья у такого дня лишняя.
  const t = d.realTour;
  if (t && (t.lodgingIncluded === true || ((t.durationDays ?? 1) > 1 && t.lodgingIncluded !== false))) return null;
  const c = d.weatherPoint ?? d.coords;
  if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || (c[0] === 0 && c[1] === 0)) return null;
  return { lat: c[0], lng: c[1] };
}

interface Ctx {
  erid: string | null;
  byDay: Record<number, LodgingOptionView[]>;
}

/**
 * Дни, у которых блок показывается: один и тот же набор вариантов (город,
 * Паратунка) — только у первого дня, где он выпал, а не на каждом дне
 * отдыха и прогулки (прогон 16.12: пять одинаковых блоков на 14 дней).
 */
export function lodgingDaysToShow(days: ReadonlyArray<{ day: number; options: ReadonlyArray<{ id: string }> }>): Record<number, true> {
  const seen = new Set<string>();
  const out: Record<number, true> = {};
  for (const d of [...days].sort((a, b) => a.day - b.day)) {
    if (d.options.length === 0) continue;
    const key = d.options.map((o) => o.id).sort().join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out[d.day] = true;
  }
  return out;
}

export type LodgingTier = 'economy' | 'comfort' | 'premium';

/** Петропавловск-Камчатский — город забора большинства однодневных туров. */
export const PKC_POINT = { lat: 53.0452, lng: 158.6483 };
const PKC_RADIUS_KM = 15;

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dx = (a.lat - b.lat);
  const dy = (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180);
  return 111.0 * Math.sqrt(dx * dx + dy * dy);
}

/**
 * Точка подбора жилья с учётом города забора: однодневный тур с местом вне
 * Петропавловска (вулкан, бухта) возвращает группу в город, и ночевать
 * человек будет там, а не у подножия вулкана. Многодневный тур «без
 * проживания» и дни в дальней зоне ночуют на месте — точка дня как была.
 */
export function lodgingSearchPoint(d: DayLike & { zone?: string; zoneShown?: string | null }): { lat: number; lng: number } | null {
  const pt = dayLodgingPoint(d);
  if (!pt) return null;
  const t = d.realTour;
  const oneDayTour = !!t && (t.durationDays ?? 1) <= 1;
  if (oneDayTour && km(pt, PKC_POINT) > PKC_RADIUS_KM) return { ...PKC_POINT };
  return pt;
}

/**
 * Один вариант под уровень жилья: «эконом» — самый дешёвый из ближайших,
 * «премиум» — самый дорогой из ближайших, иначе — ближайший (порядок
 * сервера: расстояние, затем цена). Цену уровень не меняет.
 */
export function pickOneLodging<T extends { nightPrice: number; distanceKm: number }>(
  options: readonly T[],
  tier: LodgingTier = 'comfort',
): { best: T | null; rest: T[] } {
  if (options.length === 0) return { best: null, rest: [] };
  let best = options[0]!;
  if (tier === 'economy') {
    for (const o of options) if (o.nightPrice < best.nightPrice || (o.nightPrice === best.nightPrice && o.distanceKm < best.distanceKm)) best = o;
  } else if (tier === 'premium') {
    for (const o of options) if (o.nightPrice > best.nightPrice || (o.nightPrice === best.nightPrice && o.distanceKm < best.distanceKm)) best = o;
  }
  return { best, rest: options.filter((o) => o !== best) };
}

const TierCtx = createContext<LodgingTier>('comfort');
const LodgingCtx = createContext<Ctx>({ erid: null, byDay: {} });

function rub(n: number): string {
  return n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' ₽';
}

export function PlannerLodgingProvider({ days, local = false, tier = 'comfort', children }: {
  days: readonly DayLike[];
  /** «Живу на Камчатке»: план исходит из того, что человек ночует дома, — блока нет. */
  local?: boolean;
  /** Уровень жилья плана — какой из ближайших вариантов показать одним. */
  tier?: LodgingTier;
  children: React.ReactNode;
}) {
  const [data, setData] = useState<LodgingResponse | null>(null);

  // Ночь после дня — в месте этого дня; в день отъезда ночёвки в плане нет.
  const payload = useMemo(() => local ? [] : days.flatMap((d) => {
    const pt = lodgingSearchPoint(d);
    return pt ? [{ day: d.day, places: [pt] }] : [];
  }), [days, local]);
  const key = JSON.stringify(payload);

  useEffect(() => {
    const body = JSON.parse(key) as unknown[];
    if (body.length === 0) return;
    const ctrl = new AbortController();
    fetch('/api/planner/lodging-nearby', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: body }),
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { success?: boolean; data?: LodgingResponse } | null) => {
        setData(j?.success && j.data ? j.data : null);
      })
      .catch((err: unknown) => {
        // Блок просто не показывается, но отказ назван.
        if ((err as { name?: string } | null)?.name !== 'AbortError') logSwallowedFailure('planner-lodging-nearby', 'fetch', err);
      });
    return () => ctrl.abort();
  }, [key]);

  const value = useMemo<Ctx>(() => {
    if (!data?.enabled || !data.erid || payload.length === 0) return { erid: null, byDay: {} };
    const asked = new Set(payload.map((p) => p.day));
    const fresh = data.days.filter((d) => asked.has(d.day));
    const show = lodgingDaysToShow(fresh);
    const byDay: Record<number, LodgingOptionView[]> = {};
    for (const d of fresh) if (show[d.day]) byDay[d.day] = d.options;
    return { erid: data.erid, byDay };
  }, [data, payload]);

  return (
    <TierCtx.Provider value={tier}>
      <LodgingCtx.Provider value={value}>{children}</LodgingCtx.Provider>
    </TierCtx.Provider>
  );
}

function LodgingCard({ o, wide = false }: { o: LodgingOptionView; wide?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <li className={`${wide ? 'w-full' : 'shrink-0 w-[200px] snap-start'} rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden flex flex-col`}
      data-testid="lodging-nearby-card">
      {o.photo && !broken && (
        // Хотлинк на CDN Суточно: файл к себе не копируется.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={o.photo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="block w-full h-[112px] object-cover bg-[var(--bg-hover)]" />
      )}
      <div className="flex flex-col gap-1 p-2.5 flex-1">
        <p className="text-[13px] font-semibold leading-snug text-[var(--text-primary)] line-clamp-3">{o.title}</p>
        {o.town && <p className="text-xs text-[var(--text-secondary)]">{o.town}</p>}
        <p className="text-xs leading-snug text-[var(--text-primary)]">
          цена от {rub(o.nightPrice)} за ночь, <span className="text-[var(--text-secondary)]">по данным Суточно на {o.priceDate}</span>
        </p>
        <a href={o.href} target="_blank" rel="sponsored nofollow noopener noreferrer"
          className="mt-auto inline-flex items-center justify-center gap-1 min-h-[40px] rounded-md px-2.5 text-[13px] font-semibold whitespace-nowrap text-[var(--on-accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
          Смотреть на Суточно.ру
          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </a>
      </div>
    </li>
  );
}

export function DayLodgingNearby({ day }: { day: number }) {
  const { erid, byDay } = useContext(LodgingCtx);
  const tier = useContext(TierCtx);
  const options = byDay[day];
  if (!erid || !options || options.length === 0) return null;
  const { best, rest } = pickOneLodging(options, tier);
  if (!best) return null;
  return (
    <section className="mx-3 mb-2.5 mt-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden"
      aria-label="Где переночевать рядом" data-testid="lodging-nearby">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[var(--accent)] text-[var(--on-accent)]">
        <h4 className="text-[13px] font-semibold">Где переночевать · 1 вариант</h4>
        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded border border-white/60">Реклама</span>
      </div>
      <ul className="flex flex-col gap-2 px-3 py-2.5">
        <LodgingCard o={best} wide />
      </ul>
      {rest.length > 0 && (
        <details className="px-3 pb-2" data-testid="lodging-more">
          <summary className="cursor-pointer text-xs text-[var(--text-secondary)] min-h-[32px] flex items-center">
            Ещё варианты рядом: {rest.length}
          </summary>
          <ul className="flex flex-col gap-2 pt-2">
            {rest.map((o) => <LodgingCard key={o.id} o={o} wide />)}
          </ul>
        </details>
      )}
      <p className="px-3 pb-2 text-[11px] text-[var(--text-secondary)]">
        {'Реклама. АО "СУТОЧНО". ИНН 7300037501'}. erid: {erid}
      </p>
    </section>
  );
}
