/**
 * «Что закрыто сейчас» по краю целиком — для статей, где речь не об одном месте:
 * «Когда ехать», «Восхождения на вулканы», «Какой тур выбрать» (слово владельца
 * 27.12: «да, переведи и эти три статьи»). До этого дня они пересказывали сводку
 * от 12 ноября и коды KVERT от 20 ноября словами «сейчас».
 *
 * Три ответа: закрытые парки, запреты подходить к вулканам, повышенные коды KVERT.
 * Своего правила нет: закрытие — живая строка `park_closure`, запрет — заголовок
 * `APPROACH_TITLE_RE`, свежесть — `PLACE_STATUS_FRESH_MS` и пороги KVERT. Здесь только
 * слова, чтение — lib/safety/access-now-load; модуль серверный (порядок вулканов — volcano-tool).
 *
 * «Не прочиталось» — «не знаем», а не «закрытий нет» (§4.0). «Закрытий нет» идёт с
 * оговоркой: сводка не проверяет тропы.
 */
import { ACCESS_UNREAD, BANS_START, PARKS_CLOSED_START, SVODKA_WORDS, accessStamp, linkSvodka, plain } from '@/lib/safety/access-now';
import { APPROACH_TITLE_RE } from '@/lib/safety/approach-title';
import { decodeAlertText } from '@/lib/safety/alert-text';
import { PLACE_STATUS_FRESH_MS } from '@/lib/safety/place-day-status';
import { ACC_META, isVolcanoObservationStale, volcanoObservationDate } from '@/lib/services/safety/kvert-vona';
import { KVERT_POLL_STALE_MS, elevatedVolcanoes, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';

export interface RegionAlertRow {
  type: string;
  title: string | null;
  /** Имена парков строки по справочнику `parks`; null — парк в строке не назван. */
  parks: string[] | null;
}

export interface RegionNow {
  parks: string;
  bans: string;
  /** Парки и запреты одной фразой — с одним временем и одной ссылкой. */
  limits: string;
  /** Время пересчёта сводки; null — сводки нет или она устарела. */
  at: string | null;
}

export const REGION_UNREAD: RegionNow = { parks: ACCESS_UNREAD.text, bans: ACCESS_UNREAD.text, limits: ACCESS_UNREAD.text, at: null };

const uniq = (xs: string[]): string[] => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));

/** «Национальный парк „Вулканы Камчатки“ — „Ключевской“» → «Ключевской»; имя без кавычек — целиком. */
function parkName(display: string): string {
  const last = [...display.matchAll(/«([^«»]+)»/g)].pop()?.[1];
  return last ? `«${plain(last)}»` : plain(display);
}

/** «Вулкан X: не ближе 10 км к вершине» → «X (не ближе 10 км к вершине)»; «не приближаться» — просто имя. */
function banName(raw: string): string | null {
  const title = decodeAlertText(raw).trim();
  if (!APPROACH_TITLE_RE.test(title)) return null;
  const cut = title.lastIndexOf(': ');
  const name = plain(title.slice(0, cut)).replace(/^вулкан\s+/i, '');
  const term = title.slice(cut + 2);
  if (!name) return null;
  return term === 'не приближаться' ? name : `${name} (${term})`;
}

export function regionNow(input: { at: string | null; alerts: readonly RegionAlertRow[] }, nowMs: number = Date.now()): RegionNow {
  const ms = input.at ? Date.parse(input.at) : NaN;
  if (!input.at || !Number.isFinite(ms)) return REGION_UNREAD;
  if (nowMs - ms > PLACE_STATUS_FRESH_MS) {
    const text = `Обстановка не пересчитывалась с ${accessStamp(input.at)}, поэтому что закрыто сейчас, мы не знаем. Перед выездом проверьте её в ${SVODKA_WORDS}.`;
    return { parks: text, bans: text, limits: text, at: null };
  }
  const closures = input.alerts.filter((a) => a.type === 'park_closure');
  const closed = uniq(closures.flatMap((a) => a.parks ?? []).map(parkName));
  const unnamed = closures.some((a) => !a.parks?.length);
  const unsure = uniq(input.alerts.filter((a) => a.type === 'park_status_unknown').flatMap((a) => a.parks ?? []).map(parkName))
    .filter((p) => !closed.includes(p));
  const bans = uniq(input.alerts.map((a) => banName(a.title ?? '')).filter((x): x is string => x !== null));

  const src = `по ${SVODKA_WORDS} на ${accessStamp(input.at)}`;
  const tail = [
    ...(closed.length > 0 ? ['Отдельные маршруты внутри парка могут быть открыты: смотрите карточку места.'] : []),
    ...(unnamed ? ['Есть ещё сообщение о закрытии, в котором парк не назван.'] : []),
    ...(unsure.length > 0 ? [`Свежих сведений о маршрутах нет по паркам: ${unsure.join(', ')}.`] : []),
    ...(closed.length === 0 ? ['Открыт ли нужный маршрут, уточните у дирекции парка.'] : []),
  ];
  const parksHead = (from: string) => closed.length > 0
    ? `${PARKS_CLOSED_START}: ${closed.join(', ')}${from}.`
    : unnamed || unsure.length > 0
      ? `Закрытий с названным парком сейчас нет${from}.`
      : `Сообщений о закрытии природных парков сейчас нет${from}.`;
  const bansHead = (from: string) => bans.length > 0
    ? `${BANS_START}: ${bans.join(', ')}${from}.`
    : `Запретов подходить к вулканам сейчас нет${from}. Это не значит, что восхождение безопасно.`;
  const from = ` — ${src}`;
  return {
    parks: [parksHead(from), ...tail].join(' '),
    bans: bansHead(from),
    // Запрет подходить строже закрытия: он первым, и по началу фразы блок в статье красный.
    limits: (bans.length > 0 ? [bansHead(from), parksHead(''), ...tail] : [parksHead(from), ...tail, bansHead('')]).join(' '),
    at: input.at,
  };
}

const CODES_UNREAD = `Авиационные коды KVERT сейчас прочитать не удалось. Перед выездом проверьте вулканы в ${SVODKA_WORDS}.`;

/** Повышенные авиационные коды KVERT словами; input null — чтение не удалось. */
export function volcanoCodesNow(input: VolcanoInput | null, nowMs: number = Date.now()): string {
  const newest = (key: 'observed_at' | 'polled_at'): string | null =>
    (input?.kvert ?? []).map((k) => k[key]).filter((x): x is string => !!x)
      .sort((a, b) => Date.parse(a) - Date.parse(b)).pop() ?? null;
  const observed = newest('observed_at');
  const polled = newest('polled_at');
  if (!input || !observed || !polled || !Number.isFinite(Date.parse(polled))) return CODES_UNREAD;
  const stamp = accessStamp(new Date(polled).toISOString());
  if (nowMs - Date.parse(polled) > KVERT_POLL_STALE_MS || isVolcanoObservationStale(observed, nowMs)) {
    return `Коды KVERT не обновлялись с ${stamp}, поэтому какие они сейчас, мы не знаем. Перед выездом проверьте вулканы в ${SVODKA_WORDS}.`;
  }
  const { items, complete } = elevatedVolcanoes(input, nowMs);
  const raised = items.flatMap((m) => {
    const acc = m.kvert?.acc;
    if (acc !== 'yellow' && acc !== 'orange' && acc !== 'red') return [];
    const old = isVolcanoObservationStale(m.kvert?.observed_at, nowMs)
      ? ` (наблюдение ${volcanoObservationDate(m.kvert?.observed_at)}, оно устарело)` : '';
    return [`${plain(m.name).replace(/^вулкан\s+/i, '')} — ${ACC_META[acc].short.toLowerCase()}${old}`];
  });
  const head = raised.length > 0
    ? `Повышенные авиационные коды KVERT на ${stamp}: ${raised.join(', ')}.`
    : `Повышенных авиационных кодов KVERT на ${stamp} нет. Это код для самолётов, а не разрешение на восхождение.`;
  return `${head}${complete ? '' : ' Не все источники по вулканам прочитаны, поэтому список может быть неполным.'} Обстановка по краю — в ${SVODKA_WORDS}.`;
}

/** Метки статей: `{{region_now:parks}}`, `{{region_now:bans}}`, `{{region_now:limits}}`, `{{region_now:codes}}`. */
const MARK_RE = /\{\{region_now:(parks|bans|limits|codes)\}\}/g;
export type RegionMark = 'parks' | 'bans' | 'limits' | 'codes';

export function regionMarks(text: string): RegionMark[] {
  return [...new Set([...text.matchAll(MARK_RE)].map((m) => m[1] as RegionMark))];
}

export function fillRegionMarks(text: string, region: RegionNow, codes: string): string {
  return text.replace(MARK_RE, (_all, key: RegionMark) => linkSvodka(key === 'codes' ? codes : region[key]));
}
