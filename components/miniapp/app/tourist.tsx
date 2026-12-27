'use client';

/**
 * Экраны туриста мини-приложения (набор v2 Эскиза, 06.12): 01 Старт,
 * 02 Куда идёте, 03 Маршрут, 07 SOS. «Моя поездка» и ваучер — trip.tsx,
 * роли — roles.tsx, нет связи — offline.tsx.
 *
 * Данные — только живые публичные ответы сайта (/api/public/safety-status,
 * /api/routes?top16=1, /api/routes/<id>/verdict); значений-«примеров» нет. Не
 * загрузилось — так и сказано, а не «спокойно». Погоды здесь нет: погоду
 * владелец делает сам (05.12, «по погоде стоп»).
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Footprints, Users, Mountain, Search, FileText, Ban, Copy, Check, Map as MapIcon, Share2 } from 'lucide-react';
import { shareMaxContent } from '@/lib/miniapp/bridge';
import { MAP_START_PAYLOADS } from '@/lib/map/map-target';
import { savePublicRouteSnapshot } from '@/lib/miniapp/route-snapshot';
import { MiniAppCall112 } from '@/components/shared/EmergencyAction';
import { stemRu } from '@/lib/search/query-words';
import type { Top16Route } from '@/lib/routes/top16-routes';
import { Alert, Btn, ExtBtn, Rows, Screen, Skeleton, kamchatkaTime } from './ui';
import { ExtLink } from './links';
import { isUnnamedRoadClosure, UNNAMED_ROAD_NOTE } from '@/lib/safety/unnamed-road-closure';

export const MCHS_FORM = 'https://forms.mchs.gov.ru/registration_tourist_groups/form';

/* ─── 01 Старт ─────────────────────────────────────────────────────────── */
export function StartScreen() {
  return (
    <Screen title="Ведар">
      <h1 className="t">Как вы едете?</h1>
      <Btn big href="/m/solo" icon={Footprints} title="Еду сам" sub="маршруты, закрытия и сводка МЧС" />
      <Btn big href="/m/trip" icon={Users} title="Еду с гидом или оператором" sub="моя заявка и поездка" />
      <Link className="pr" href="/m/cabinet">Я гид · оператор · партнёр</Link>
    </Screen>
  );
}

/* ─── Обстановка края: закрытия (янтарь) ───────────────────────────────── */
interface SafetyStatus {
  hasAlert: boolean; topTitle: string | null; source: string | null; dataUpdatedAt: string | null;
  feedTitles?: string[]; feedWhen?: Array<{ createdAt: string | null } | null>;
}

type Load<T> = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ok'; data: T };

function useJson<T>(url: string | null, pick: (body: unknown) => T | null): Load<T> {
  const [s, setS] = useState<Load<T>>({ kind: 'loading' });
  useEffect(() => {
    if (!url) return;
    let alive = true;
    fetch(url, { cache: 'no-store', credentials: 'omit' })
      .then(async (r) => {
        const data = r.ok ? pick(await r.json()) : null;
        if (alive) setS(data === null ? { kind: 'failed' } : { kind: 'ok', data });
      })
      .catch(() => { if (alive) setS({ kind: 'failed' }); });
    return () => { alive = false; };
    // pick — чистая функция модуля
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return s;
}

const pickSafety = (b: unknown): SafetyStatus | null => {
  const d = (b as { data?: SafetyStatus } | null)?.data;
  return d && typeof d === 'object' ? d : null;
};

/**
 * Одна янтарная строка про край: закрытие маршрутов из ленты (со словом
 * «закрыт»), иначе главное действующее предупреждение. Источник и время —
 * из ответа. Стоит в карточке маршрута под его вердиктом (слово владельца
 * 23.12: «само предупреждение непосредственно в карточке»), а не над списком.
 * Красного здесь нет: строка про край, а не про выбранный маршрут.
 */
export function RegionLine() {
  const s = useJson('/api/public/safety-status', pickSafety);
  if (s.kind === 'loading') return <Skeleton label="Загружаю обстановку…" height={92} bars={1} />;
  if (s.kind === 'failed') {
    return <Alert kind="am" title="Обстановку в крае сейчас не загрузил" text="Это не значит, что спокойно. Сводка — на сайте." source={<ExtLink className="lk" href="/safety">Сводка безопасности ↗</ExtLink>} />;
  }
  const d = s.data;
  const titles = d.feedTitles ?? [];
  const i = titles.findIndex((t) => /закрыт/i.test(t));
  const title = i >= 0 ? titles[i]! : d.hasAlert ? d.topTitle : null;
  if (!title) return null;
  const when = i >= 0 ? d.feedWhen?.[i]?.createdAt ?? null : d.dataUpdatedAt;
  return (
    <Alert
      kind="am"
      title={title}
      text={`${isUnnamedRoadClosure(title) ? `${UNNAMED_ROAD_NOTE}. ` : ''}Сообщение по краю: относится ли к этому маршруту, Ведар не проверял.`}
      source={<>{d.source ? `${d.source}` : 'Сводка Ведара'}{when ? ` · ${kamchatkaTime(when)} по Камчатке` : ''}{' '}<ExtLink className="lk" href="/safety">Сводка ↗</ExtLink></>}
    />
  );
}

/* ─── 02 Куда идёте ────────────────────────────────────────────────────── */
interface RouteBrief { id: string; slug?: string | null; title: string; distanceKm: number | null; lat?: number | null; lng?: number | null }
const pickTop16 = (b: unknown): Top16Route[] | null => {
  const d = (b as { data?: unknown } | null)?.data;
  if (!Array.isArray(d)) return null;
  return d.filter((r): r is Top16Route => typeof r?.id === 'string' && typeof r?.title === 'string' && typeof r?.place?.label === 'string');
};

const DIFFICULTY_WORD: Record<string, string> = { easy: 'лёгкая', medium: 'средняя', hard: 'сложная', extreme: 'экстремальная' };
/** Число и «км» не разрываются по строкам. */
const kmWord = (n: number) => `${String(n).replace('.', ',')}\u00A0км`;
const km = (n: number | null) => (n === null ? 'маршрут' : `маршрут · ${kmWord(n)}`);

/**
 * Длина и сложность словами: «14 км · средняя». Сложности в базе нет — её и не
 * называем (#4587): «13,5 км» без слова о трудности ничего не обещает, а
 * «сложность не записана» в списке читалось как сбой. Нет длины — сказано.
 */
function factWords(r: BriefFacts): string[] {
  const length = r.distanceKm != null ? [kmWord(r.distanceKm), r.distanceNote].filter(Boolean).join(' ')
    : r.distanceWithApproachKm != null ? `${kmWord(r.distanceWithApproachKm)} с дорогой` : 'длина не записана';
  const level = r.difficulty ? DIFFICULTY_WORD[r.difficulty] : undefined;
  return level ? [length, level] : [length];
}

const wordsOf = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stemRu);
/** Слова, которые к названию места ничего не добавляют: «Восхождение на Авачинский вулкан». */
const WAY_WORDS = new Set(wordsOf('восхождение подъём поход маршрут тропа путь на к ко в во до по'));
/**
 * Маршрут назван самим местом: в названии все слова места и кроме них только
 * WAY_WORDS. «Вулкан Горелый — Вулкан Мутновский» — другой маршрут, его называем.
 */
function namesPlace(title: string, label: string): boolean {
  const inTitle = wordsOf(title);
  const inLabel = wordsOf(label);
  return inLabel.every((w) => inTitle.includes(w)) && inTitle.every((w) => inLabel.includes(w) || WAY_WORDS.has(w));
}

/**
 * Вторая строка места — «12,2 км в обе стороны · средняя» (#4587: слово
 * «маршрут» и повтор названия места убраны). Маршрут о другом названии назван:
 * нажатие откроет его, а не место.
 */
export function top16Line(r: Top16Route): string {
  return [...(namesPlace(r.title, r.place.label) ? [] : [`«${r.title}»`]), ...factWords(r)].join(' · ');
}

type BriefFacts = Pick<Top16Route, 'distanceKm' | 'distanceNote' | 'distanceWithApproachKm' | 'difficulty'>;
interface FoundRoute { id: string; title: string; brief: BriefFacts }
const pickFound = (b: unknown): FoundRoute[] | null => {
  const body = b as { routes?: unknown; failed?: unknown } | null;
  const d = body?.routes;
  if (!Array.isArray(d) || body?.failed === true) return null;
  return d.filter((r): r is FoundRoute => typeof r?.id === 'string' && typeof r?.title === 'string' && !!r?.brief);
};

/** Вторая строка найденного маршрута — те же слова, что у популярных мест. */
export function foundLine(r: FoundRoute): string {
  return factWords(r.brief).join(' · ');
}

const SEARCH_MIN = 2;

/** Найденное по названию маршрута или места на нём. key=q: новый запрос — новая загрузка. */
function FoundRoutes({ q }: { q: string }) {
  const found = useJson(`/api/routes/search?q=${encodeURIComponent(q)}`, pickFound);
  if (found.kind === 'loading') return <Skeleton label="Ищу маршруты…" height={132} bars={2} />;
  if (found.kind === 'failed') return <Alert kind="am" title="Поиск сейчас не ответил" text="Это не значит, что маршрута нет. Повторите через минуту." />;
  if (found.data.length === 0) return <p className="sm" role="status">По запросу «{q}» маршрутов не нашёл. Попробуйте название места или вулкана.</p>;
  return <Rows items={found.data.map((r) => ({ icon: Mountain, title: r.title, sub: foundLine(r), href: `/m/route/${r.id}` }))} />;
}

export function PlacesScreen() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim().slice(0, 100)), 350);
    return () => clearTimeout(t);
  }, [text]);
  const searching = q.length >= SEARCH_MIN;
  const routes = useJson('/api/routes?top16=1', pickTop16);
  return (
    <Screen title="Еду сам" back="/m">
      <h1 className="t">Куда идёте?</h1>
      <form className="srch" role="search" onSubmit={(e) => { e.preventDefault(); setQ(text.trim().slice(0, 100)); }}>
        <Search size={20} aria-hidden className="ic" />
        <input type="search" enterKeyHint="search" autoComplete="off" maxLength={100} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="Вулкан, место или маршрут" aria-label="Поиск маршрута" />
      </form>
      {searching ? <FoundRoutes key={q} q={q} /> : <>
      {routes.kind === 'loading' && <Skeleton label="Загружаю маршруты…" height={252} bars={4} />}
      {routes.kind === 'failed' && <Alert kind="am" title="Маршруты сейчас не загрузились" text="Повторите через минуту или откройте каталог на сайте." source={<ExtLink className="lk" href="/routes">Маршруты на сайте ↗</ExtLink>} />}
      {routes.kind === 'ok' && routes.data.length > 0 && (
        <>
          <p className="sm">Популярные места 2026 года по сводке МЧС — те, к которым есть маршрут.</p>
          <Rows items={routes.data.map((r) => ({ icon: Mountain, title: r.place.label, sub: top16Line(r), href: `/m/route/${r.id}` }))} />
        </>
      )}
      {routes.kind === 'ok' && routes.data.length === 0 && <p className="sm">Маршрутов к популярным местам сейчас нет. Спросите Кузьмича в чате — подскажет по месту и сезону.</p>}
      </>}
    </Screen>
  );
}

/* ─── 03 Маршрут ───────────────────────────────────────────────────────── */
interface Verdict {
  verdict: { status: 'go' | 'caution' | 'no'; code: string; reason: string; unknown: string[]; label: string };
  signals: { closures: Array<{ place: string; reason: string | null }> | null };
  /** Когда сервер собрал вердикт (ISO). Время «данные на …» берётся отсюда, а не с часов телефона. */
  checked_at?: string;
}
const pickVerdict = (b: unknown): Verdict | null => {
  const v = b as Verdict | null;
  return v && v.verdict && typeof v.verdict.status === 'string' ? v : null;
};

/** Время сервера из ответа вердикта; нет или не время — null (тогда подписи нет, а не «сейчас» с часов телефона). */
export function serverCheckedAt(v: Verdict | null): number | null {
  const t = typeof v?.checked_at === 'string' ? Date.parse(v.checked_at) : NaN;
  return Number.isFinite(t) ? t : null;
}
const pickRoute = (b: unknown): RouteBrief | null => {
  const d = (b as { data?: RouteBrief } | null)?.data;
  if (!d || typeof d.title !== 'string') return null;
  return {
    id: d.id,
    slug: typeof d.slug === 'string' && d.slug.trim() ? d.slug.trim() : null,
    title: d.title,
    distanceKm: typeof d.distanceKm === 'number' && Number.isFinite(d.distanceKm) ? d.distanceKm : null,
    lat: typeof d.lat === 'number' && Number.isFinite(d.lat) ? d.lat : null,
    lng: typeof d.lng === 'number' && Number.isFinite(d.lng) ? d.lng : null,
  };
};

/** Запрет, который красный: прямой запрет МЧС или закрытие точки/маршрута парком. */
const RED_CODES = new Set(['alert_ban', 'point_closed', 'park_closed_hazard']);

export function verdictAlert(v: Verdict['verdict']): { kind: 'rd' | 'am' | 'in'; title: string } {
  if (v.status === 'no' && RED_CODES.has(v.code)) return { kind: 'rd', title: v.code === 'alert_ban' ? 'Запрет МЧС' : 'Маршрут закрыт' };
  if (v.status === 'no') return { kind: 'am', title: 'Не сегодня' };
  if (v.status === 'caution') return { kind: 'am', title: 'Осторожно' };
  return { kind: 'in', title: 'Запретов на сегодня не нашёл' };
}

/**
 * Текст плашки вердикта. Оговорка «не смог узнать … не значит, что спокойно»
 * идёт в основном тексте, а не в серой строке источника (замечание Эскиза к #4232).
 */
export function verdictText(reason: string, banned: boolean, unknown: string[]): string {
  const head = `${reason}${banned ? '. Не выходите на этот маршрут.' : ''}`;
  if (unknown.length === 0) return head;
  const sep = /[.!?]$/.test(head) ? ' ' : '. ';
  return `${head}${sep}Не смог узнать: ${unknown.join(', ')}. Это не значит, что спокойно.`;
}

export function RouteScreen({ id }: { id: string }) {
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const route = useJson(valid ? `/api/routes/${id}` : null, pickRoute);
  const verdict = useJson(valid ? `/api/routes/${id}/verdict` : null, pickVerdict);
  const [shareState, setShareState] = useState<'idle' | 'shared' | 'copied' | 'failed'>('idle');
  const title = route.kind === 'ok' ? route.data.title : 'Маршрут';
  const slug = route.kind === 'ok' ? (route.data.slug ?? null) : null;
  const closed = verdict.kind === 'ok' && verdict.data.verdict.status === 'no';
  const checkedAt = verdict.kind === 'ok' ? serverCheckedAt(verdict.data) : null;

  useEffect(() => {
    if (!valid || route.kind !== 'ok' || verdict.kind !== 'ok') return;
    const v = verdict.data.verdict;
    const a = verdictAlert(v);
    savePublicRouteSnapshot({
      id: route.data.id || id,
      slug: route.data.slug ?? null,
      title: route.data.title,
      distanceKm: route.data.distanceKm,
      verdictStatus: v.status,
      verdictCode: v.code,
      verdictTitle: a.title,
      verdictReason: verdictText(v.reason, a.kind === 'rd', v.unknown),
      closures: verdict.data.signals?.closures ?? [],
      startLat: route.data.lat ?? null,
      startLng: route.data.lng ?? null,
      checkedAt,
      savedAt: Date.now(),
    });
  }, [valid, id, route, verdict, checkedAt]);

  // По id, а не по слагу: у многих маршрутов он вида «вулкан горелый|52.5|158.0»,
  // в payload не проходит, и карта открывалась обзором всего края (23.12).
  const mapPayload = MAP_START_PAYLOADS.route(id);
  const mapHref = `/map/compact?startapp=${mapPayload}`;

  const shareRoute = async () => {
    const kmPart = route.kind === 'ok' && route.data.distanceKm !== null
      ? ` (${String(route.data.distanceKm).replace('.', ',')} км)`
      : '';
    const statusPart = verdict.kind === 'ok'
      ? (() => {
          const v = verdict.data.verdict;
          const a = verdictAlert(v);
          return ` — ${a.title}. ${verdictText(v.reason, a.kind === 'rd', v.unknown)}`;
        })()
      : '';
    const link = `https://vedarai.ru/routes/${slug && /^[A-Za-z0-9_-]{1,120}$/.test(slug) ? slug : id}`;
    const outcome = await shareMaxContent({ text: `${title}${kmPart}${statusPart}`, link });
    if (outcome === 'max' || outcome === 'web') setShareState('shared');
    else if (outcome === 'copied') setShareState('copied');
    else setShareState('failed');
  };

  return (
    <Screen title={title} back="/m/solo">
      {valid && <p className="sub" style={{ minHeight: 20 }}>{[
        route.kind === 'ok' ? km(route.data.distanceKm) : null,
        checkedAt !== null ? `данные на ${kamchatkaTime(checkedAt)} по Камчатке` : null,
      ].filter(Boolean).join(' · ') || '\u00a0'}</p>}
      {!valid && <Alert kind="am" title="Такого маршрута нет" />}
      {valid && verdict.kind === 'loading' && <Skeleton label="Проверяю закрытия и запреты…" height={132} />}
      {valid && verdict.kind === 'failed' && <Alert kind="am" title="Обстановку по маршруту не проверил" text="Это не значит, что спокойно. Перед выходом посмотрите сводку на сайте." source={<ExtLink className="lk" href="/safety">Сводка безопасности ↗</ExtLink>} />}
      {verdict.kind === 'ok' && (() => {
        const v = verdict.data.verdict;
        const a = verdictAlert(v);
        const closures = verdict.data.signals?.closures ?? [];
        return (
          <>
            <Alert
              kind={a.kind}
              title={a.title}
              text={verdictText(v.reason, a.kind === 'rd', v.unknown)}
              source="Сводка Ведара по маршруту"
              icon={a.kind === 'rd' ? Ban : undefined}
            />
            {closures.length > 0 && (
              <div className="card"><h2>Закрытые точки на пути</h2>
                {closures.map((c) => <p key={c.place}><b>{c.place}</b>{c.reason ? ` — ${c.reason}` : ''}</p>)}
              </div>
            )}
          </>
        );
      })()}
      {valid && verdict.kind !== 'loading' && <RegionLine />}
      {valid && (
        <>
          <Btn href={mapHref} icon={MapIcon} title="Открыть на карте" sub="карта обстановки внутри приложения" />
          <button type="button" className="btn" onClick={shareRoute} data-route-share>
            {shareState === 'shared' || shareState === 'copied'
              ? <Check size={22} aria-hidden className="ic" />
              : <Share2 size={22} aria-hidden className="ic" />}
            <span>
              {shareState === 'copied'
                ? 'Маршрут и статус скопированы'
                : shareState === 'shared'
                  ? 'Отправлено'
                  : 'Поделиться маршрутом и статусом'}
              <small>название, вердикт, километраж и ссылка</small>
            </span>
          </button>
        </>
      )}
            <Btn primary={closed} href="/m/solo" icon={Search} title="Выбрать другой маршрут" />
      <Alert kind="in" title="Регистрация в МЧС: проверьте заранее" text="Для маршрутов с повышенным риском уведомление подают за 10 рабочих дней до старта и сообщают в ЦУКС о возвращении. Ведар в МЧС за группу не подаёт." source="Источник: МЧС России" />
      <ExtBtn href={MCHS_FORM} icon={FileText} title="Форма МЧС России" sub="откроется в браузере · личные данные здесь не вводятся" />
    </Screen>
  );
}

/* ─── 07 SOS ───────────────────────────────────────────────────────────── */
export function SosScreen() {
  const [copied, setCopied] = useState(false);
  const copy112 = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText('112').then(
        () => setCopied(true),
        () => setCopied(false),
      );
    }
  };
  return (
    <Screen title="SOS" back="/m" sosScreen>
      <MiniAppCall112 />
      <button type="button" className="btn" onClick={copy112} data-copy-112>
        {copied ? <Check size={22} aria-hidden className="ic" /> : <Copy size={22} aria-hidden className="ic" />}
        <span>
          {copied ? 'Номер 112 скопирован' : 'Скопировать 112'}
          <small>на компьютере наберите 112 с телефона (работает без баланса и SIM)</small>
        </span>
      </button>
      <div className="card">
        <h2>Что делать</h2>
        <ol className="ol">
          <li>Стойте на месте. Назовите дежурному координаты или ориентиры.</li>
          <li>Ждите помощи на месте.</li>
          <li>Есть спутниковый маяк или трекер — включите его сейчас.</li>
        </ol>
      </div>
      <p className="sm">Единый номер экстренных служб — 112 (работает без баланса и SIM-карты). На компьютере наберите 112 с телефона. Другие номера: 101 — пожарные и спасатели · 102 — полиция · 103 — скорая.</p>
    </Screen>
  );
}
