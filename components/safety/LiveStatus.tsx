'use client';

/**
 * Живая обстановка — радар, лента предупреждений, сейсмический пульс.
 *
 * P0-3b (редизайн 31.07): реализации переехали с главной сюда, в
 * components/safety/ — главная показывает статус-пилюлю и плитку-ссылку на
 * /safety#radar, а тяжёлые виджеты рендерит страница «Спасателя». Данные —
 * серверный срез getSafetyLiveData() (app/_home/data.ts), один построитель
 * на всех потребителей.
 *
 * CSS компонентов экспортируется строкой LIVE_STATUS_CSS в скоупе .kh-live —
 * потребитель оборачивает блок в <div className="kh-live"> и вставляет стиль.
 * Цвета — только глобальные токены (+ локальный --radar для зелёной развёртки).
 */

import { isUnnamedRoadClosure, UNNAMED_ROAD_NOTE } from '@/lib/safety/unnamed-road-closure';
import { requestPosition, geoFailureText, type GeoFailure } from '@/lib/geo/current-position';
import {
  ACC_META, VOLCANO_STALE_DAYS, volcanoObservationAgeDays, formatObservationAge,
  isVolcanoObservationStale, type AccColor,
} from '@/lib/services/safety/kvert-vona';
import { coastPaths } from '@/lib/geo/coastline';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { alertKey } from '@/lib/safety/new-alerts';
import { useNewAlerts } from '@/hooks/use-new-alerts';
import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import type { SafetyAlert } from '@/app/_home/data';
import { clip } from '@/lib/safety/alert-clip';
import { plural } from '@/lib/home/data-freshness';
import { compactTicker, tickerCycleSeconds } from '@/lib/safety/ticker-compact';
import { alertTerm, isTechnicalExpiry } from '@/lib/safety/alert-dates';

/** Правило срока — общее с MCP и «Что меняет план»: lib/safety/alert-dates. */
export { isTechnicalExpiry };

export function fmtAgo(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '';
  const min = Math.max(0, Math.round((Date.now() - d) / 60000));
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.round(h / 24)} дн назад`;
}

// Абсолютная дата новости для ленты алертов: у МЧС/дорожных сводок важно ВИДЕТЬ
// само число (июльское закрытие ≠ свежее), а не только «N дн назад».
function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // Год печатаем, когда он не текущий. Без него «1 июл.» в августе читается как
  // прошедшая дата — владелец так и прочитал ленту 05.08 («не удаляет старые»),
  // хотя запись была действующей: просто срок у неё в следующем году.
  //
  // Часовой пояс — Камчатки, явно (04.10). Без него сервер (UTC) и телефон на
  // Камчатке печатали разный день для событий второй половины суток по UTC:
  // React ронял гидратацию (#418), а дата на сервере была не камчатской.
  const year = (x: Date) => x.toLocaleDateString('ru-RU', { year: 'numeric', timeZone: KAMCHATKA_TZ });
  const sameYear = year(d) === year(new Date());
  return d.toLocaleDateString('ru-RU', sameYear
    ? { day: 'numeric', month: 'short', timeZone: KAMCHATKA_TZ }
    : { day: 'numeric', month: 'short', year: 'numeric', timeZone: KAMCHATKA_TZ });
}

const KAMCHATKA_TZ = 'Asia/Kamchatka';

/** Час по Камчатке: «10:00». Пояс явный — та же причина, что у fmtDate. */
function fmtTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: KAMCHATKA_TZ });
}

/**
 * Подпись строки ленты. Для ограничения (дорога перекрыта, пропускной режим)
 * возраст новости не значит ничего: туристу важно, действует ли оно СЕЙЧАС и до
 * какого числа. Подпись «18 дн назад» под работающим перекрытием читается как
 * «протухло» — ровно это и заметил владелец на живой главной.
 * Для остальных типов возраст осмыслен: сводка недельной давности и правда
 * стареет.
 */
const IN_FORCE_TYPES = new Set(['road_closure', 'flood', 'avalanche', 'landslide', 'park_closure', 'park_status_unknown', 'warning_test']);

export function alertStamp(a: { type: string | null; at: string | null; until: string | null; manual?: boolean }): string {
  // Ручная запись (#2495): срок ставит человек, а когда окончание не объявлено —
  // заглушкой на годы вперёд. «Действует до 1 янв.» у пропусков на Вилючинский
  // перевал обещало знание, которого нет; честно — когда внесли и до какого
  // числа запись стоит в ленте. Тем же словом говорит MCP.
  if (alertTerm(a) === 'feed_window' || (a.manual && !a.until)) {
    const since = a.at ? `внесено вручную ${fmtDate(a.at)}` : 'внесено вручную';
    return a.until ? `${since} · в ленте до ${fmtDate(a.until)}` : since;
  }
  if (a.type && IN_FORCE_TYPES.has(a.type)) {
    // Срок, выставленный нашим ingest'ом, за срок действия не выдаём: источник
    // его не сообщал. Тогда честнее показать дату самого сообщения — турист
    // видит, насколько оно свежее, и не думает, что мы знаем дату открытия.
    if (alertTerm(a) === 'technical') {
      return a.at ? `сообщение от ${fmtDate(a.at)}` : 'действует';
    }
    const until = fmtDate(a.until);
    if (!until) return 'действует';
    // Короткое ограничение («пока до 10 утра», 10.10) — с часом: «до 9 окт.»
    // у закрытия до десяти утра обещал бы весь день. Длинные — датой, как было.
    const span = a.at && a.until ? new Date(a.until).getTime() - new Date(a.at).getTime() : NaN;
    if (Number.isFinite(span) && span > 0 && span <= 72 * 3_600_000) {
      return `действует до ${until}, ${fmtTime(a.until)}`;
    }
    return `действует до ${until}`;
  }
  return `${fmtDate(a.at)}${a.at ? ` · ${fmtAgo(a.at)}` : ''}`;
}

/** Обрезка — общая с сервером: lib/safety/alert-clip. */
export { clip };

function magColor(m: number): string {
  if (m >= 6) return 'var(--danger)';
  if (m >= 4.5) return 'var(--level-high)';
  if (m >= 3) return 'var(--warning)';
  return 'var(--ocean)';
}
export const SRC_LABEL: Record<string, string> = { kbgsras: 'КБГС РАН', usgs: 'USGS', none: '' };

const LEVEL_COLOR: Record<string, string> = {
  critical: 'var(--danger)', danger: 'var(--level-high)', warning: 'var(--warning)',
};
const KIND_LABEL: Record<string, string> = {
  volcano: 'Вулкан', thermal: 'Термы', quake: 'Сейсмика',
  bear: 'Медведь', fire: 'Пожар', report: 'Наблюдение',
};
/**
 * Внешнее кольцо радара.
 *
 * 500, а не 200 (владелец 02.09: «это сейсмика, вулканов нет, круг радара
 * увеличь»). Радар центрируется на Петропавловске, а вулканы с повышенным
 * кодом KVERT стоят севернее: Ключевской ~360 км, Безымянный ~350,
 * Шивелуч ~440, Крашенинников ~200. При 200 км внутри оказывались только
 * зелёные Авачинский и Корякский, и слой вулканов был пуст по построению —
 * не потому, что данных нет, а потому что круг их не вмещал.
 *
 * Сторож tests/unit/radar-reach.test.ts держит: вулканы Ключевской группы
 * и Шивелуч попадают в круг от Петропавловска.
 */
export const RADAR_MAX_KM = 500;
const MAX_KM = RADAR_MAX_KM;

interface RadarHazard { lat: number; lng: number; level: string; kind: string; label: string; note: string }
interface Placed extends RadarHazard { x: number; y: number; dist: number }

/**
 * Точки радара, стоящие рядом на экране, расходятся так, чтобы каждая
 * осталась видна и тапаема отдельно.
 *
 * ── Случай 02.09 ───────────────────────────────────────────────────────────
 *
 * Владелец, глядя на /safety: «Ключевского не вижу на карте, а он постоянно
 * извергается». Ключевской в данных БЫЛ — оранжевый, координаты внутри
 * 500-км круга. Причина не в данных, а в отрисовке: Ключевская сопка и
 * Безымянный стоят на экране в 1.8 условной единицы друг от друга при
 * радиусе точки 4 — верхняя (критичная, рисуется поверх) полностью
 * закрывала нижнюю. Рядом же, в 14-16 единицах, ещё и Шивелуч с пульсирующим
 * кольцом до ~11 единиц радиуса — три вулкана сливались в один блик, и
 * различить среди них Ключевского было нечем: ни глазом, ни тапом.
 *
 * ── Что делает функция ──────────────────────────────────────────────────
 *
 * Группирует точки, которые стоят ближе MIN_SEP (объединение по компонентам
 * связности — если А близко к Б, а Б близко к В, все трое в одной группе),
 * и раскладывает каждую группу равномерно по окружности вокруг ЦЕНТРА
 * ТЯЖЕСТИ исходных позиций. Реальные координаты, расстояние до центра
 * радара (`dist`) и текст карточки при тапе не меняются — сдвигается только
 * экранная точка. Порядок раскладки — по имени (не по порядку прихода из
 * БД), иначе один и тот же вулкан менял бы место на экране между
 * перезагрузками без единой причины.
 */
export const RADAR_MIN_SEP = 9; // немного больше суммы радиусов двух критичных точек (4+4) плюс обводка
export const RADAR_CLUSTER_SPREAD = 6;

export function declutterPlaced<T extends { x: number; y: number; label: string }>(points: T[]): T[] {
  const n = points.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  function find(i: number): number {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
      if (d < RADAR_MIN_SEP) {
        const ri = find(i), rj = find(j);
        if (ri !== rj) parent[ri] = rj;
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(i); else groups.set(r, [i]);
  }

  const out = points.slice();
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    const cx = idxs.reduce((s, i) => s + points[i].x, 0) / idxs.length;
    const cy = idxs.reduce((s, i) => s + points[i].y, 0) / idxs.length;
    const ordered = [...idxs].sort((a, b) => points[a].label.localeCompare(points[b].label, 'ru'));
    ordered.forEach((i, k) => {
      const angle = (2 * Math.PI * k) / ordered.length - Math.PI / 2;
      out[i] = { ...points[i], x: cx + RADAR_CLUSTER_SPREAD * Math.cos(angle), y: cy + RADAR_CLUSTER_SPREAD * Math.sin(angle) };
    });
  }
  return out;
}

/**
 * Радар обстановки: реальные точки (вулканы KVERT, сейсмика, модерированные
 * наблюдения туристов) по настоящему азимуту и расстоянию от центра. Центр —
 * геолокация (если разрешена) или Петропавловск. Луч-развёртка декоративен
 * поверх реальных блипов; несуществующих точек не рисуем.
 *
 * Радар НЕ обещает «безопасность»: медведей техника не отслеживает, а на
 * Камчатке медведь — главная реальная опасность и он может быть где угодно.
 * Отсюда постоянная приписка про медведей и пустое состояние, которое говорит
 * только о том, что радар реально видит, — не «опасностей нет».
 */
export function RadarScope({ hazards, center, degraded = false, action }: {
  hazards: RadarHazard[];
  center: { lat: number; lng: number; label: string };
  /** Часть источников не ответила — на круге показано НЕ всё. */
  degraded?: boolean;
  /**
   * Действие в правом верхнем углу карточки радара — «Обновить данные»
   * (владелец 01.10: «маленькой иконкой в правом верхнем углу карты»).
   * Кнопка живёт у того, что обновляет: отдельной карточкой ниже по странице
   * она стояла под зонами, и что именно она обновляет, было не видно.
   */
  action?: ReactNode;
}) {
  const [c, setC] = useState(center);
  // Состояний четыре, а не три: «ищу» — отдельное. Без него нажатие кнопки
  // выглядело как молчание на все восемь секунд ожидания (владелец 09.08).
  const [geo, setGeo] = useState<'idle' | 'busy' | 'ok' | 'deny'>('idle');
  const [geoErr, setGeoErr] = useState<GeoFailure | null>(null);
  const [sel, setSel] = useState<Placed | null>(null);
  const [copied, setCopied] = useState(false);

  const copyCoords = () => {
    const t = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`;
    navigator.clipboard?.writeText(t)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })
      .catch(() => {});
  };

  const useMyLocation = async () => {
    setGeo('busy');
    setGeoErr(null);
    const r = await requestPosition({ maxAgeMs: 300_000 });
    if (r.ok) {
      setC({ lat: r.lat, lng: r.lng, label: 'Ваше местоположение' });
      setGeo('ok');
      setSel(null);
      return;
    }
    // Причина сохраняется: таймаут лечится повтором, запрет — настройками.
    setGeoErr(r.kind);
    setGeo('deny');
  };

  const R = 92, CX = 100, CY = 100;
  const kmLat = 111.32, kmLng = 111.32 * Math.cos((c.lat * Math.PI) / 180);
  // В SVG последний нарисованный — сверху, поэтому критичные рисуем ПОСЛЕДНИМИ:
  // красный блип не должен прятаться под жёлтым
  const LEVEL_RANK: Record<string, number> = { warning: 0, danger: 1, critical: 2 };
  const placedRaw: Placed[] = hazards
    .map((h) => {
      const north = (h.lat - c.lat) * kmLat;
      const east = (h.lng - c.lng) * kmLng;
      const dist = Math.hypot(north, east);
      return { ...h, dist, x: CX + (east / MAX_KM) * R, y: CY - (north / MAX_KM) * R };
    })
    .filter((h) => h.dist <= MAX_KM);
  // Раскладка близких точек — до сортировки по слою: порядок отрисовки
  // (критичные поверх) не зависит от того, раздвинуты точки или нет.
  const placed: Placed[] = declutterPlaced(placedRaw)
    .sort((a, b) => (LEVEL_RANK[a.level] ?? 0) - (LEVEL_RANK[b.level] ?? 0));

  /**
   * Берег — та же проекция, что у блипов: сдвинулся центр, сдвинулся и берег.
   *
   * Контур приходит из Natural Earth (`lib/geo/coastline`), а не из головы.
   * До 09.08 здесь лежала ломаная из двух десятков узлов на весь полуостров,
   * и в круге радиусом 200 км прямые между ними резали скоп диагоналями через
   * воду — владелец: «радар сломан». Порог длины звена был временной затычкой
   * к тем же выдуманным узлам; с настоящим контуром он не нужен: разрывы
   * теперь ровно там, где берег кончается на самом деле.
   */
  const coastSegments = useMemo(
    () => coastPaths(c, (lat, lng) => [
      CX + (((lng - c.lng) * kmLng) / MAX_KM) * R,
      CY - (((lat - c.lat) * kmLat) / MAX_KM) * R,
    ]),
    [c, kmLng, kmLat],
  );

  const rings = [0.2, 0.5, 1]; // 100 / 250 / 500 км

  return (
    <div className="radar">
      {action && <div className="ract">{action}</div>}
      <div className="scope">
        {/* role="img" — иначе подпись графики не попадает в accessibility tree
            предсказуемо. Подпись считается из того, что реально нарисовано:
            статичное «Радар обстановки» врало бы при пустом радаре. */}
        <svg
          viewBox="0 0 200 200"
          role="img"
          aria-label={`Радар обстановки: предупреждений в радиусе ${MAX_KM} км — ${placed.length}`}
        >
          <defs>
            <radialGradient id="sweepGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--radar)" stopOpacity="0.35" />
              <stop offset="100%" stopColor="var(--radar)" stopOpacity="0" />
            </radialGradient>
            <clipPath id="scopeClip"><circle cx={CX} cy={CY} r={R} /></clipPath>
          </defs>
          {/* Фон — берег из Natural Earth, спроецированный формулами радара:
              масштаб колец и берег совпадают. Куски рисуются отдельными
              путями — сшивать их одной линией значило бы провести берег там,
              где его нет. Ориентир, aria-hidden. */}
          <g clipPath="url(#scopeClip)" aria-hidden>
            {coastSegments.map((d, i) => (
              <path
                key={i}
                d={d}
                fill="none"
                stroke="var(--radar)" strokeOpacity="0.55" strokeWidth="1.4"
                strokeLinejoin="round" strokeLinecap="round"
              />
            ))}
          </g>
          {rings.map((k, i) => (
            <g key={i}>
              <circle cx={CX} cy={CY} r={R * k} fill="none" stroke="var(--radar)" strokeOpacity={0.28} strokeWidth={0.8} />
              {/* Кольцо без подписи — узор, а не масштаб. Расстояние радар
                  знает точно, в отличие от формы берега. */}
              {/* Пробел в конце — для чтения текста без SVG-раскладки
                  (план Firecrawl 07.12: было «100 км250 км500 кмС»). На
                  рисунке хвостовой пробел не виден: подпись выровнена влево. */}
              <text x={CX + 2.5} y={CY - R * k + 8} className="rk">{`${Math.round(MAX_KM * k)} км `}</text>
            </g>
          ))}
          <line x1={CX - R} y1={CY} x2={CX + R} y2={CY} stroke="var(--radar)" strokeOpacity={0.18} strokeWidth={0.7} />
          <line x1={CX} y1={CY - R} x2={CX} y2={CY + R} stroke="var(--radar)" strokeOpacity={0.18} strokeWidth={0.7} />
          {/* «С» на рисунке та же. Слово «север» — в <desc> перед ней (Эскиз
              07.12: sr-only в SVG не работает): текст радара читается
              «… 500 км север С», а не «500 кмС». <desc> не рисуется и не даёт
              всплывающей подсказки; пробел в конце — разделитель для чтения. */}
          <g>
            <desc>север </desc>
            <text x={CX} y={CY - R - 3} textAnchor="middle" className="rn">С</text>
          </g>
          <g className="sweep">
            <path d={`M ${CX} ${CY} L ${CX} ${CY - R} A ${R} ${R} 0 0 1 ${CX + R * Math.sin(0.7)} ${CY - R * Math.cos(0.7)} Z`} fill="url(#sweepGrad)" />
            <line x1={CX} y1={CY} x2={CX} y2={CY - R} stroke="var(--radar)" strokeOpacity={0.7} strokeWidth={1} />
          </g>
          <circle cx={CX} cy={CY} r={2.4} fill="var(--radar)" />
          {placed.map((h, i) => {
            // Форма несёт РОД опасности, цвет — её силу. До 03.09 оба несла
            // только заливка круга: вулкан и землетрясение рядом на круге
            // были одинаковыми точками, различить их можно было только
            // тапом по одной за раз — владелец: «в радаре нужно отличать
            // вулкан от сейсмособытий». Треугольник — у вулканов, ромб — у
            // пожаров, метка-капля — у землетрясений (29.09); остальное
            // (медведь, наблюдение, термы) — по-прежнему круг.
            const r = h.level === 'critical' ? 4 : h.level === 'danger' ? 3.2 : 2.6;
            const shadow = sel === h ? { filter: 'drop-shadow(0 0 4px currentColor)' } : undefined;
            return (
              <g key={i} onClick={() => setSel(h)} style={{ cursor: 'pointer' }}>
                {h.level === 'critical' && <circle cx={h.x} cy={h.y} r={6} className="pulse" fill={LEVEL_COLOR[h.level]} />}
                {h.kind === 'volcano' ? (
                  <polygon
                    points={`${h.x},${h.y - r * 1.25} ${h.x - r * 1.15},${h.y + r * 0.85} ${h.x + r * 1.15},${h.y + r * 0.85}`}
                    fill={LEVEL_COLOR[h.level]} stroke="#fff" strokeWidth={0.6} strokeLinejoin="round"
                    style={shadow}
                  />
                ) : h.kind === 'fire' ? (
                  // Ромб — своя форма для пожара (03.09, владелец: «на радаре
                  // есть пожары, отметь другим значком»). Термоточки NASA
                  // FIRMS раньше рисовались тем же кругом, что медведь и
                  // погода, — различить пожар среди них можно было только
                  // тапом. Третья форма после треугольника вулкана: круг
                  // остаётся за всем, для чего своей формы нет.
                  <polygon
                    points={`${h.x},${h.y - r * 1.3} ${h.x + r * 1.3},${h.y} ${h.x},${h.y + r * 1.3} ${h.x - r * 1.3},${h.y}`}
                    fill={LEVEL_COLOR[h.level]} stroke="#fff" strokeWidth={0.6} strokeLinejoin="round"
                    style={shadow}
                  />
                ) : h.kind === 'quake' ? (
                  // Метка-капля с белой точкой — землетрясение (29.09,
                  // владелец прислал пост сейсмоканала eqkam: «в радаре сделай
                  // землетрясения таким значком»). Остриё стоит РОВНО в
                  // эпицентре, головка — над ним: точка события не смещается
                  // формой. Цвет по-прежнему несёт силу, форма — род.
                  (() => {
                    const hr = r * 1.15;
                    const cy = h.y - r * 2.4;
                    const dx = hr * 0.87;
                    return (
                      <>
                        <path
                          d={`M ${h.x} ${h.y} L ${h.x - dx} ${cy + hr * 0.5} A ${hr} ${hr} 0 1 1 ${h.x + dx} ${cy + hr * 0.5} Z`}
                          fill={LEVEL_COLOR[h.level]} stroke="#fff" strokeWidth={0.6} strokeLinejoin="round"
                          style={shadow}
                        />
                        <circle cx={h.x} cy={cy} r={hr * 0.42} fill="#fff" />
                      </>
                    );
                  })()
                ) : (
                  <circle cx={h.x} cy={h.y} r={r} fill={LEVEL_COLOR[h.level]} stroke="#fff" strokeWidth={0.6} style={shadow} />
                )}
              </g>
            );
          })}
        </svg>
        {placed.length === 0 && (
          // Пустой круг говорит ровно то, что известно, и не больше.
          //
          // Прежняя подпись обещала два источника — «Сейсмики и тревог вулканов
          // рядом нет», — а радар знал один: вулканы с повышенным кодом KVERT.
          // Предупреждения МЧС и сейсмособытия на круг не попадали вовсе.
          // Полевой случай 10.08: в 70 км от человека Мутновский с активным
          // предупреждением «не приближаться», а круг пуст. Формально про свой
          // источник радар не врал; беда в том, что читают его не про источники.
          //
          // Сбой источников назван отдельно: пустой круг после упавшего запроса
          // и пустой круг в спокойный день — разные вещи.
          <div className="clean">
            {degraded ? 'Часть источников не ответила — показано не всё' : 'Опасностей рядом не зафиксировано'}
          </div>
        )}
      </div>

      <div className="rmeta">
        <div className="rrow">
          <span className="rc">Центр: <b>{c.label}</b><span className="sr-only">. </span></span>
          {geo !== 'ok' && (
            <button className="rgeo" onClick={useMyLocation} disabled={geo === 'busy'}>
              {geo === 'busy' ? 'Ищем спутники…' : geo === 'deny' ? 'Попробовать снова' : 'Моё местоположение'}
            </button>
          )}
        </div>
        {geo === 'ok' && (
          <button className="rcoord" onClick={copyCoords} title="Скопировать координаты">
            {c.lat.toFixed(5)}, {c.lng.toFixed(5)}
            <span>{copied ? 'скопировано' : 'копировать'}</span>
          </button>
        )}
        {geo === 'deny' && (
          <div className="rhint">
            {geoErr ? geoFailureText(geoErr) : 'Определить местоположение не удалось'}. Пока показываю от Петропавловска.
          </div>
        )}
        {sel ? (
          <button className="rsel" onClick={() => setSel(null)}>
            <span className="rdot" style={{ background: LEVEL_COLOR[sel.level] }} />
            <span className="rtx"><b>{sel.label}</b><span>{KIND_LABEL[sel.kind]} · {Math.round(sel.dist)} км · {sel.note}</span></span>
          </button>
        ) : (
          <div className="rleg">
            {/* sr-only разделители: absolute, в gap легенды не входят. */}
            <span><i style={{ background: LEVEL_COLOR.critical }} />критично<span className="sr-only">, </span></span>
            <span><i style={{ background: LEVEL_COLOR.danger }} />опасно<span className="sr-only">, </span></span>
            <span><i style={{ background: LEVEL_COLOR.warning }} />внимание<span className="sr-only">. </span></span>
            <span className="rcount">{placed.length} рядом</span>
          </div>
        )}
        {/* Форма — только когда на круге реально есть чем различать: иначе
            строка объясняла бы разницу, которой сейчас не видно. Четыре формы
            (треугольник вулкана, ромб пожара, капля землетрясения, круг
            остального) — в легенде только те, что реально стоят на круге. */}
        {!sel && (() => {
          const hasVolcano = placed.some((h) => h.kind === 'volcano');
          const hasFire = placed.some((h) => h.kind === 'fire');
          const hasQuake = placed.some((h) => h.kind === 'quake');
          const hasOther = placed.some((h) => h.kind !== 'volcano' && h.kind !== 'fire' && h.kind !== 'quake');
          if ([hasVolcano, hasFire, hasQuake, hasOther].filter(Boolean).length < 2) return null;
          return (
            <div className="rshapes">
              {hasVolcano && (
                <span>
                  <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden>
                    <polygon points="4.5,0.6 8.3,8.1 0.7,8.1" fill="var(--text-muted)" />
                  </svg>
                  вулкан
                </span>
              )}
              {hasFire && (
                <span>
                  <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden>
                    <polygon points="4.5,0.4 8.4,4.5 4.5,8.6 0.6,4.5" fill="var(--text-muted)" />
                  </svg>
                  пожар
                </span>
              )}
              {hasQuake && (
                <span>
                  <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden>
                    <path d="M 4.5 8.8 L 1.3 4.9 A 3.3 3.3 0 1 1 7.7 4.9 Z" fill="var(--text-muted)" />
                    <circle cx="4.5" cy="3.3" r="1.3" fill="var(--bg-card)" />
                  </svg>
                  землетрясение
                </span>
              )}
              {hasOther && (
                <span>
                  <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden>
                    <circle cx="4.5" cy="4.5" r="4" fill="var(--text-muted)" />
                  </svg>
                  остальное
                </span>
              )}
            </div>
          );
        })()}
        {/* Честность радара: медведей техника не видит, а это главная реальная
            опасность края. Приписка постоянная — пустой радар не значит «безопасно» */}
        <div className="rhint">
          Радар видит сейсмику, вулканы КВЕРТ, термоточки NASA FIRMS (возможные пожары) и
          наблюдения туристов. Медведей он не видит —
          на Камчатке медведь может быть рядом всегда: шумите на тропе, держите дистанцию.{' '}
          <Link href="/safety/offline">Протокол встречи →</Link>
        </div>
      </div>
    </div>
  );
}

interface PulseQuake { magnitude: number; place: string; time: number; depth: number | null }

/**
 * Живая лента предупреждений — компактное окно ~4 строки с плавной вертикальной
 * прокруткой (экономит место на мобильном). Только актуальные алерты (фильтр и
 * срок годности — на стороне data.ts). При 1-2 записях не крутим — статичный
 * список; при большем числе — бесшовный цикл (список продублирован).
 *
 * Взаимодействие: тап РАСКРЫВАЕТ ленту в полный читаемый список и сворачивает
 * обратно. Раньше единственной реакцией была пауза анимации по :hover/:focus —
 * на телефоне тап давал «залипший» эмулированный hover, и лента просто
 * замирала на середине, не раскрываясь (фидбэк владельца). Теперь развёрнутое
 * состояние — статичный скроллящийся список без маски и без бегущей анимации.
 */
/**
 * Лента предупреждений: свёрнутая — бегущая снизу вверх, развёрнутая — весь
 * список с описаниями. Одна реализация на /safety и главную: две копии одного
 * блока уже расходились (подписи, пороги цвета).
 *
 * `lines` — компактный режим главной (владелец 26.09: «блок безопасности был
 * интерактивный, новости снизу вверх писались; уменьши, но интерактивные —
 * развернуть и свернуть»; вечером: «новость целиком, в 2 строчки»): окно на
 * `lines` новостей, заголовок целиком, дата и описание — в развёрнутом. Раскрывашка
 * есть всегда, даже когда лента стоит: в строку не влезает деталь, ради которой
 * и разворачивают.
 */
/**
 * `activeOnly` (/safety, 05.12): свёрнутая лента крутит только действующие
 * записи без дублей, не больше 12, цикл 40–60 с (lib/safety/ticker-compact).
 * Раскрытая — весь список, как пришёл: оттуда ничего не убирается.
 */
export function AlertsTicker({ alerts, lines, activeOnly }: { alerts: SafetyAlert[]; lines?: number; activeOnly?: boolean }) {
  const fresh = useNewAlerts(alerts.map(alertKey));
  const compact = lines != null && lines > 0;
  const [open, setOpen] = useState(false);
  const picked = useMemo(() => (activeOnly ? compactTicker(alerts) : null), [activeOnly, alerts]);
  // Свёрнутая лента — отобранные; раскрытая — всё. Пустой отбор (все записи —
  // отбои) свёрнутую ленту не опустошает: тогда крутится полный список.
  const rows = !open && picked && picked.shown.length > 0 ? picked.shown : alerts;
  const more = !open && picked && picked.shown.length > 0 ? picked.more : 0;
  const scroll = alerts.length > (compact ? lines : 2) && rows.length > (compact ? lines : 2);
  const animate = scroll && !open; // бегущая строка только в свёрнутом длинном списке
  const cycle = activeOnly ? tickerCycleSeconds(rows.length) : Math.max(16, rows.length * 5);
  const row = (a: SafetyAlert, i: number, dup: boolean) => (
    <li key={`${dup ? 'd' : 'a'}-${i}`} aria-hidden={dup || undefined} className={fresh.has(alertKey(a)) ? 'is-new' : undefined} data-new={fresh.has(alertKey(a)) ? 'true' : undefined}>
      {/* Порог цвета — правило платформы: важность 2+ — опасность (как у
          пилюли шапки, push-рассылки и статуса мест). До 26.09 лента красила
          красным только с 3, и паводок важности 2 был красным на главной и
          жёлтым на /safety. */}
      <i className={a.severity >= 2 ? 'sev-hi' : a.severity === 1 ? 'sev-mid' : 'sev-lo'} />
      <span className="atx">
        {a.title}
        {isUnnamedRoadClosure(a.title) ? <span className="adesc">{UNNAMED_ROAD_NOTE}</span> : null}
        {a.description ? <span className="adesc">{clip(a.description)}</span> : null}
        {/* Основание — документ, по которому закрыли (10.10). Прочитанное со
            снимка помечено: номер на фото бумаги модель может прочесть неточно. */}
        {a.basis ? (
          <span className="adesc abasis">
            Основание:{' '}
            {a.basis.url && !dup
              ? <a href={a.basis.url} target="_blank" rel="noopener noreferrer">{a.basis.title}</a>
              : a.basis.title}
            {a.basis.recognized ? ' — распознано со снимка' : ''}
          </span>
        ) : null}
      </span>
      {/* «N мин назад» считается от часов: сервер и браузер расходятся на
          секунды, и на границе минуты текст разный (#418, 04.10). */}
      <span className="ago" suppressHydrationWarning>{alertStamp(a)}</span>
    </li>
  );
  const toggle = (
    <button
      type="button"
      className={`ticker-toggle${open ? ' open' : ''}`}
      aria-expanded={open}
      aria-label={open ? 'Свернуть ленту предупреждений' : 'Развернуть все предупреждения'}
      onClick={() => setOpen((o) => !o)}
    >
      <ChevronDown className="tchev" size={16} strokeWidth={2.2} />
    </button>
  );
  const cls = `ticker${scroll ? ' scroll' : ''}${open ? ' open' : ''}${compact ? ' compact' : ''}`;
  return (
    <>
    <div className={cls} style={compact ? ({ '--tk-rows': lines } as CSSProperties) : undefined}>
      <ul
        className="alerts ticker-track"
        style={animate ? { animationDuration: `${cycle}s` } : undefined}
      >
        {rows.map((a, i) => row(a, i, false))}
        {animate && rows.map((a, i) => row(a, i, true))}
      </ul>
      {(scroll || compact) && (toggle)}
      {/* Отбор оставил ≤ 2 строки, а в полном списке больше — раскрыть всё равно можно. */}
      {!(scroll || compact) && alerts.length > rows.length && toggle}
    </div>
    {/* Вне окна ленты: у свёрнутой ленты высота фиксирована и overflow скрыт. */}
    {more > 0 && (
      <button type="button" className="ticker-more" onClick={() => setOpen(true)} data-testid="ticker-more">
        {`ещё ${more} — в полном списке`}
      </button>
    )}
    </>
  );
}

/**
 * «Пульс полуострова» — реальные сейсмособытия (КБГС РАН / USGS) ритмом, а не
 * списком: сильнейший толчок крупно + столбики по магнитуде (свежие справа).
 * Тап по столбику → деталь. Столбики = настоящие события, не синтетика.
 */
export function SeismicPulse({ events, source }: { events: PulseQuake[]; source: string }) {
  const [sel, setSel] = useState<number | null>(null);
  if (events.length === 0) return null;
  const strongest = events.reduce((a, b) => (b.magnitude > a.magnitude ? b : a), events[0]);
  const bars = [...events].reverse(); // events: свежие первыми → разворот, чтобы свежие были справа
  const maxMag = Math.max(6, ...events.map((e) => e.magnitude));
  const selected = sel != null ? bars[sel] : null;
  return (
    <div className="pulse">
      <div className="phead">
        <div className="pbig">
          <b>M{strongest.magnitude.toFixed(1)}</b>
          <span suppressHydrationWarning>сильнейший · {strongest.depth != null ? `${Math.round(strongest.depth)} км · ` : ''}{fmtAgo(new Date(strongest.time).toISOString())}</span>
        </div>
        <div className="psrc">Пульс полуострова<i>{source}</i></div>
      </div>
      <div className="pbars">
        {bars.map((q, i) => (
          <button key={i} className={`pbar${sel === i ? ' on' : ''}`}
            style={{ height: `${Math.max(12, (q.magnitude / maxMag) * 100)}%`, background: magColor(q.magnitude) }}
            aria-label={`M${q.magnitude.toFixed(1)}`} onClick={() => setSel(sel === i ? null : i)} />
        ))}
      </div>
      <div className="paxis"><span>старее</span><span>сейчас →</span></div>
      {selected ? (
        <button className="psel" onClick={() => setSel(null)}>
          <span className="pmag" style={{ background: magColor(selected.magnitude) }}>{selected.magnitude.toFixed(1)}</span>
          <span className="ptx"><b>{selected.place}</b><span suppressHydrationWarning>{selected.depth != null ? `${Math.round(selected.depth)} км · ` : ''}{fmtAgo(new Date(selected.time).toISOString())}</span></span>
        </button>
      ) : (
        <div className="psum">за ~48 ч — {events.length} {plural(events.length, 'толчок', 'толчка', 'толчков')} · макс M{strongest.magnitude.toFixed(1)}</div>
      )}
    </div>
  );
}

interface PulseVolcano {
  name: string; placeId: string | null; acc: string;
  ashHeightM: number | null; observedAt: string | null; summary: string | null;
}

const ACC_BAR_H: Record<string, number> = { green: 28, yellow: 52, orange: 76, red: 100 };
const ACC_ORDER: Record<string, number> = { green: 0, yellow: 1, orange: 2, red: 3 };

/** Выбранный вулкан: ссылкой на место, если место есть, и просто плашкой, если нет. */
function SelWrap({ placeId, children }: { placeId: string | null; children: ReactNode }) {
  return placeId
    ? <a className="psel" href={`/places/${placeId}`}>{children}</a>
    : <div className="psel">{children}</div>;
}

function volcanoWord(n: number): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'вулканов';
  if (mod10 === 1) return 'вулкан';
  if (mod10 >= 2 && mod10 <= 4) return 'вулкана';
  return 'вулканов';
}

/**
 * «Пульс вулканов» — по образу сейсмического (владелец 02.09: «нужен график
 * вулканов как у сейсмики»). Отличие честное: истории кодов в volcano_status
 * нет, одна строка на вулкан, — поэтому ось не «старее → сейчас», а
 * «спокойнее → активнее». Столбик = настоящий вулкан с кодом KVERT, высота и
 * цвет по коду; самый активный — справа и крупно в шапке. Зелёные рисуются:
 * пульс из одних повышенных в спокойный день был бы пустым, а пустота на
 * слое безопасности читается как «не дошло».
 *
 * Возраст наблюдения — по observed_at, и устаревшее (VOLCANO_STALE_DAYS)
 * называется словами: замороженный зелёный опаснее любого другого цвета.
 */
export function VolcanoPulse({ items, degraded = false }: { items: PulseVolcano[]; degraded?: boolean }) {
  const [sel, setSel] = useState<number | null>(null);
  if (items.length === 0) {
    return degraded
      ? <div className="pulse"><div className="psum">Коды вулканов не получены — считать спокойным нельзя.</div></div>
      : null;
  }
  // Порядок столбиков — по коду и высоте пепла, БЕЗ тай-брейка по имени.
  //
  // 03.09: владелец заметил, что в шапке ВСЕГДА Шивелуч, хотя код KVERT
  // сводного формата (parseAccSummary) высоты пепла не даёт — у двух
  // оранжевых вулканов ashHeightM оба null. Прежний тай-брейк
  // `a.name.localeCompare(b.name, 'ru')` в такой ничьей решал всё: «Шивелуч»
  // алфавитно позже «Ключевской сопки», и bars[bars.length-1] выбирал его
  // каждый раз — не потому что он активнее, а потому что «Ш» после «К».
  // Придуманный ранг там, где ранжировать нечем, — ровно то, что §4.0
  // запрещает: обязана быть третья возможность сказать «не могу выбрать».
  const bars = [...items].sort((a, b) =>
    (ACC_ORDER[a.acc] ?? 0) - (ACC_ORDER[b.acc] ?? 0)
    || (a.ashHeightM ?? -1) - (b.ashHeightM ?? -1));
  // Ничья на вершине — когда после кода и пепла остались несколько с
  // одинаковым результатом. Выбирать одного и называть его «самым активным»
  // нечестно: у KVERT нет сигнала различить их. Шапка тогда говорит «N
  // вулканов», а не выдумывает лидера.
  const topOrder = ACC_ORDER[bars[bars.length - 1].acc] ?? 0;
  const topAsh = bars[bars.length - 1].ashHeightM ?? -1;
  const topTier = bars.filter((v) => (ACC_ORDER[v.acc] ?? 0) === topOrder && (v.ashHeightM ?? -1) === topAsh);
  const top = topTier[0];
  const topTied = topTier.length > 1;
  // Повышенные — поимённо, а не счётом (владелец 02.09, увидев пульс:
  // «только Шивелуч?»). В шапке крупно только самый активный (если он
  // определим), остальные читались лишь по тапу — а вопрос «кто ещё»
  // должен отвечаться сразу.
  const elevated = [...items]
    .filter((v) => (ACC_ORDER[v.acc] ?? 0) >= 1)
    .sort((a, b) => (ACC_ORDER[b.acc] ?? 0) - (ACC_ORDER[a.acc] ?? 0) || a.name.localeCompare(b.name, 'ru'));
  const selected = sel != null ? bars[sel] : null;
  const ageOf = (v: PulseVolcano) => {
    const d = volcanoObservationAgeDays(v.observedAt);
    return d == null ? 'дата наблюдения не передана' : formatObservationAge(d);
  };
  const staleAny = items.some((v) => isVolcanoObservationStale(v.observedAt));
  const meta = (acc: string) => ACC_META[(acc as AccColor)] ?? ACC_META.unassigned;
  return (
    <div className="pulse">
      <div className="phead">
        {topTied ? (
          <div className="pbig">
            <b>{topTier.length} {volcanoWord(topTier.length)} {meta(top.acc).short.toLowerCase()}</b>
            <span>{topTier.map((v) => v.name.replace(/^Вулкан\s+/i, '')).join(', ')} — выделить одного нечем</span>
          </div>
        ) : (
          <div className="pbig">
            <b>{top.name.replace(/^Вулкан\s+/i, '')}</b>
            <span suppressHydrationWarning>{meta(top.acc).short.toLowerCase()} · {top.ashHeightM != null ? `пепел до ${(top.ashHeightM / 1000).toFixed(1)} км · ` : ''}{ageOf(top)}</span>
          </div>
        )}
        <div className="psrc">Пульс вулканов<i>KVERT</i></div>
      </div>
      <div className="pbars">
        {bars.map((v, i) => (
          <button key={v.placeId ?? v.name} className={`pbar vbar${sel === i ? ' on' : ''}`} data-acc={v.acc}
            style={{ height: `${ACC_BAR_H[v.acc] ?? 16}%`, background: meta(v.acc).token }}
            aria-label={`${v.name}: ${meta(v.acc).short}`} onClick={() => setSel(sel === i ? null : i)} />
        ))}
      </div>
      <div className="paxis"><span>спокойнее</span><span>активнее →</span></div>
      {selected ? (
        // Места в каталоге может не быть — тогда карточка без ссылки: ссылка
        // на `/places/null` вела бы на несуществующую страницу.
        <SelWrap placeId={selected.placeId}>
          <span className="pmag" style={{ background: meta(selected.acc).token }}>{meta(selected.acc).short.slice(0, 1)}</span>
          <span className="ptx">
            <b>{selected.name}</b>
            <span suppressHydrationWarning>{meta(selected.acc).label}{selected.ashHeightM != null ? ` · пепел до ${(selected.ashHeightM / 1000).toFixed(1)} км` : ''} · {ageOf(selected)}</span>
          </span>
        </SelWrap>
      ) : (
        <div className="psum">
          под наблюдением {items.length}
          {elevated.length > 0
            ? ` · повышенный код у ${elevated.length}: ${elevated
                .map((v) => `${v.name.replace(/^Вулкан\s+/i, '')} (${meta(v.acc).short.toLowerCase()})`)
                .join(', ')}`
            : ' · повышенных кодов нет'}
          {staleAny ? ` · часть наблюдений старше ${VOLCANO_STALE_DAYS} дн — сверьте на KVERT` : ''}
          {degraded ? ' · показано не всё' : ''}
        </div>
      )}
    </div>
  );
}

export const LIVE_STATUS_CSS = `
.kh-live{--radar:#3FB950;--fm:var(--font-jetbrains),ui-monospace,monospace}
.kh-live .radar{position:relative;border:1px solid var(--border);border-radius:16px;padding:16px;background:radial-gradient(120% 100% at 50% 0%,color-mix(in srgb,var(--radar) 8%,transparent),transparent 70%)}
.kh-live .radar .scope{position:relative;width:100%;max-width:300px;margin:0 auto}
.kh-live .radar .ract{position:absolute;top:8px;right:8px;z-index:2}
@media (min-width:1024px){.kh-live .radar .scope{max-width:440px}}
.kh-live .radar .scope svg{width:100%;height:auto;display:block;overflow:visible}
.kh-live .radar .rn{font:600 8px var(--font-outfit),system-ui,sans-serif;fill:var(--radar);opacity:.8}
.kh-live .radar .rk{font:500 5.5px var(--fm),ui-monospace,monospace;fill:var(--radar);opacity:.45}
.kh-live .radar .sweep{transform-origin:100px 100px;animation:radarSweep 4.5s linear infinite}
@keyframes radarSweep{to{transform:rotate(360deg)}}
.kh-live .radar .pulse{animation:radarPulse 1.6s ease-out infinite;transform-origin:center;transform-box:fill-box}
@keyframes radarPulse{0%{opacity:.5;transform:scale(.6)}70%{opacity:0;transform:scale(1.8)}100%{opacity:0}}
/* Пустое состояние стояло ровно в центре — поверх колец, точки «вы здесь» и
   развёртки. Опускаем вниз: это подпись, а не заслонка. */
.kh-live .radar .clean{position:absolute;left:50%;bottom:2%;transform:translateX(-50%);font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.06em;color:var(--text-secondary);background:var(--bg-primary);padding:6px 10px;border-radius:999px;border:1px solid var(--border)}
.kh-live .radar .rmeta{margin-top:14px}
.kh-live .radar .rrow{display:flex;align-items:center;justify-content:space-between;gap:10px}
/* 320 px: кнопка «Моё местоположение» выходила за экран — уходит под подпись. */
@media (max-width:359px){.kh-live .radar .rrow{flex-wrap:wrap}}
.kh-live .radar .rc{font:400 12px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .radar .rc b{color:var(--text-primary);font-weight:600}
.kh-live .radar .rgeo{font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--ocean);background:none;border:1px solid color-mix(in srgb,var(--ocean) 35%,transparent);border-radius:999px;padding:7px 11px;cursor:pointer;white-space:nowrap}
/* Пока ищем спутники, кнопка должна выглядеть занятой, а не сломанной. */
.kh-live .radar .rgeo:disabled{opacity:.6;cursor:progress}
/* Подписи радара — от 12 px: на телефоне 9-9,5 px не читались, а среди них совет про медведей (аудит 10.11). */
.kh-live .radar .rhint{margin-top:6px;font:400 12px/1.4 var(--fm);color:var(--text-muted)}
.kh-live .radar .rhint a{color:var(--ocean);text-decoration:none}
.kh-live .radar .rcoord{margin-top:6px;display:inline-flex;align-items:center;gap:8px;font:500 12px/1 var(--fm);color:var(--text-primary);background:none;border:none;padding:0;cursor:pointer;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.kh-live .radar .rcoord span{font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--ocean)}
.kh-live .radar .rleg{margin-top:12px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.kh-live .radar .rleg span{display:inline-flex;align-items:center;gap:5px;font:400 12px/1 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .radar .rleg i{width:7px;height:7px;border-radius:50%}
.kh-live .radar .rleg .rcount{margin-left:auto;font:400 12px/1 var(--fm);color:var(--text-muted)}
.kh-live .radar .rshapes{margin-top:6px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.kh-live .radar .rshapes span{display:inline-flex;align-items:center;gap:5px;font:400 12px/1 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
.kh-live .radar .rsel{margin-top:12px;width:100%;display:flex;align-items:center;gap:11px;text-align:left;background:var(--bg-hover,color-mix(in srgb,var(--text-primary) 5%,transparent));border:1px solid var(--border);border-radius:12px;padding:11px 12px;cursor:pointer;font-family:var(--font-outfit),system-ui,sans-serif}
.kh-live .radar .rsel .rdot{width:9px;height:9px;border-radius:50%;flex:none}
.kh-live .radar .rsel .rtx{display:flex;flex-direction:column;gap:3px}
.kh-live .radar .rsel .rtx b{font:600 12.5px/1.2 var(--font-playfair),Georgia,serif;color:var(--text-primary)}
.kh-live .radar .rsel .rtx span{font:400 12px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .safety{border:1px solid var(--border);padding:16px;margin-top:14px}
.kh-live .safety.calm{display:flex;flex-direction:column;gap:6px}
.kh-live .safety.calm b{font:600 15px/1.3 var(--font-playfair),Georgia,serif;color:var(--success)}
.kh-live .safety.calm span{font:400 13px/1.5 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .ticker{position:relative;overflow:hidden}
.kh-live .ticker.scroll{height:76px;-webkit-mask-image:linear-gradient(180deg,transparent 0,#000 16%,#000 84%,transparent 100%);mask-image:linear-gradient(180deg,transparent 0,#000 16%,#000 84%,transparent 100%)}
.kh-live .ticker.scroll .ticker-track{animation:v7-ticker linear infinite;will-change:transform}
.kh-live .ticker.scroll.open{height:auto;max-height:min(58vh,420px);overflow-y:auto;-webkit-overflow-scrolling:touch;-webkit-mask-image:none;mask-image:none}
.kh-live .ticker.scroll.open .ticker-track{animation:none;transform:none}
/* Раскрывашка — отдельная цель 44px в углу, а НЕ вся площадь ленты.
   Пока кнопка занимала inset:0, любой тап по ленте (в том числе случайный при
   прокрутке страницы пальцем) разворачивал её на пол-экрана — владелец поймал
   это на живой главной. Кнопка должна быть там, где нарисован шеврон. */
.kh-live .ticker-toggle{position:absolute;border:0;cursor:pointer;color:var(--text-muted);display:flex;align-items:center;justify-content:center;z-index:2;
  width:44px;height:44px;border-radius:999px;background:transparent}
.kh-live .ticker-toggle:not(.open){right:0;bottom:0}
.kh-live .ticker-toggle.open{top:2px;right:2px;width:32px;height:32px;background:var(--bg-card);border:1px solid var(--border)}
.kh-live .ticker-more{display:block;border:0;background:none;padding:4px 0 0;font-size:11px;color:var(--text-muted);cursor:pointer;text-decoration:underline}
.kh-live .ticker-toggle .tchev{transition:transform .2s ease;opacity:.7}
.kh-live .ticker-toggle.open .tchev{transform:rotate(180deg);opacity:1}
@keyframes v7-ticker{from{transform:translateY(0)}to{transform:translateY(-50%)}}
.kh-live .alerts{list-style:none}
.kh-live .alerts li{display:flex;align-items:baseline;gap:10px;padding:7px 0;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);transition:background-color 1.2s ease;border-radius:6px}
.kh-live .alerts li.is-new{background:color-mix(in srgb,var(--accent) 14%,transparent)}
@media (prefers-reduced-motion:reduce){.kh-live .alerts li{transition:none}}
.kh-live .ticker:not(.scroll) .alerts li:first-child{border-top:0}
.kh-live .alerts li i{width:6px;height:6px;border-radius:50%;flex:none;align-self:center}
.kh-live .alerts i.sev-hi{background:var(--danger)}.kh-live .alerts i.sev-mid{background:var(--warning)}.kh-live .alerts i.sev-lo{background:var(--ocean)}
.kh-live .alerts .atx{font:500 12px/1.4 var(--font-outfit),system-ui,sans-serif;flex:1}
.kh-live .alerts .adesc{display:block;margin-top:2px;font:400 10.5px/1.35 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
.kh-live .alerts .abasis a{color:var(--ocean);text-decoration:underline}
/* Свёрнутая бегущая лента: описание в одну строку. Многострочное описание
   маска окна режет посередине — у владельца 08.08 над «Вилючинским перевалом»
   висела одинокая строка «полотно…» (хвост записи о реконструкции дороги).
   Полный текст — в раскрытом состоянии (тап), как и было. */
.kh-live .ticker.scroll:not(.open) .adesc{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:calc(100% - 8px)}
.kh-live .alerts .ago{font:400 8.5px/1 var(--fm);color:var(--text-muted);white-space:nowrap}
/* Компактная лента главной (владелец 26.09, вечер: «новость целиком и
   поднималась наверх, в 2 строчки для экономии места»): заголовок целиком,
   без обрезки многоточием; окно — на --tk-rows новостей по две строки
   текста; дата и описание — только в развёрнутой ленте, в свёрнутой они
   отнимали ширину у самой новости. Справа место под раскрывашку. */
.kh-live .ticker.compact:not(.open) .alerts li{padding:6px 40px 6px 0;align-items:flex-start}
.kh-live .ticker.compact:not(.open) .alerts li i{align-self:flex-start;margin-top:6px}
.kh-live .ticker.compact:not(.open) .alerts .adesc,.kh-live .ticker.compact:not(.open) .alerts .ago{display:none}
.kh-live .ticker.compact.scroll:not(.open){height:calc(var(--tk-rows) * 46px)}
.kh-live .ticker.compact:not(.scroll) .ticker-toggle:not(.open){bottom:auto;top:-6px}
@media (prefers-reduced-motion:reduce){.kh-live .ticker.scroll{height:auto;-webkit-mask-image:none;mask-image:none}.kh-live .ticker.scroll .ticker-track{animation:none}}
/* Без анимации окно компактной ленты остаётся на --tk-rows строк: остальное —
   раскрывашкой, а не простынёй из двадцати строк на главной. */
@media (prefers-reduced-motion:reduce){.kh-live .ticker.compact.scroll:not(.open){height:calc(var(--tk-rows) * 46px)}}
.kh-live .safety .src{margin-top:12px;padding-top:10px;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);font:400 12px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
.kh-live .pulse{margin-top:12px;border:1px solid var(--border);border-radius:14px;padding:13px 14px;background:color-mix(in srgb,var(--bg-hover) 45%,transparent)}
.kh-live .pulse .phead{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.kh-live .pulse .pbig b{font:600 21px/1 var(--font-playfair),Georgia,serif;letter-spacing:-.02em;display:block}
.kh-live .pulse .pbig span{display:block;margin-top:4px;font:400 12px/1.35 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .pulse .psrc{text-align:right;font:600 12px/1.3 var(--font-outfit),system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted)}
.kh-live .pulse .psrc i{display:block;font:400 12px/1.4 var(--font-outfit),system-ui,sans-serif;letter-spacing:0;color:var(--text-muted);text-transform:none;font-style:normal;margin-top:2px;opacity:.85}
.kh-live .pulse .pbars{margin-top:12px;display:flex;align-items:flex-end;gap:3px;height:44px}
.kh-live .pulse .pbar{flex:1;min-width:0;border:0;padding:0;border-radius:2px;cursor:pointer;opacity:.62;transition:opacity .18s ease,box-shadow .18s ease;transform-origin:bottom}
.kh-live .pulse .pbar:hover{opacity:.9}
.kh-live .pulse .pbar.on{opacity:1;box-shadow:0 0 0 1.5px var(--bg-primary),0 0 0 3px var(--text-primary)}
.kh-live .pulse .pbar.vbar{transition:opacity .18s ease,box-shadow .18s ease,background-color .6s ease,height .6s ease}
.kh-live .pulse .psel .pmag{transition:background-color .6s ease}
@media (prefers-reduced-motion:reduce){.kh-live .pulse .pbar.vbar,.kh-live .pulse .psel .pmag{transition:none}}
.kh-live .pulse .paxis{margin-top:8px;display:flex;justify-content:space-between;font:400 12px/1.2 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
.kh-live .pulse .psum{margin-top:11px;padding-top:9px;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);font:400 13px/1.45 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.kh-live .pulse .psel{margin-top:11px;width:100%;display:flex;align-items:center;gap:10px;text-align:left;background:none;border:0;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);padding:10px 0 0;cursor:pointer;font-family:var(--font-outfit),system-ui,sans-serif}
.kh-live .pulse .psel .pmag{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#fff;font:700 12px/1 var(--font-playfair),Georgia,serif}
.kh-live .pulse .psel .ptx{display:flex;flex-direction:column;gap:2px}
.kh-live .pulse .psel .ptx b{font:500 14px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary)}
.kh-live .pulse .psel .ptx span{font:400 12px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
/* Лента на /safety (01.01): здесь предупреждения читают, а не замечают краем
   глаза. Срок стоит под текстом, а не сбоку: сбоку он отнимал треть строки у
   самого предупреждения. Лента главной — своя, её эти правила не трогают. */
.kh-live.kh-safety .alerts li{flex-wrap:wrap;padding:10px 0}
.kh-live.kh-safety .alerts li i{align-self:flex-start;width:8px;height:8px;margin-top:6px}
.kh-live.kh-safety .alerts .atx{font-size:14px;min-width:0}
.kh-live.kh-safety .alerts .adesc{font-size:13px;line-height:1.4;color:var(--text-secondary)}
.kh-live.kh-safety .alerts .ago{flex-basis:100%;white-space:normal;padding-left:18px;font:400 12px/1.3 var(--font-outfit),system-ui,sans-serif}
.kh-live.kh-safety .ticker.scroll:not(.open){height:190px}
/* Стрелка «развернуть» стоит в правом нижнем углу — место под неё у каждой строки. */
.kh-live.kh-safety .ticker:not(.open) .alerts li{padding-right:44px}
.kh-live.kh-safety .ticker.open .alerts li:first-child .atx{padding-right:36px}
.kh-live.kh-safety .ticker-more{min-height:44px;padding:0;font-size:13px;color:var(--ocean)}
@media (prefers-reduced-motion:reduce){.kh-live.kh-safety .ticker.scroll:not(.open){height:auto}}
`;
