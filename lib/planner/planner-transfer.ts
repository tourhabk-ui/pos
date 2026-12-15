/**
 * «Трансфер аэропорт Елизово» — строка Kiwitaxi в первый и последний день
 * планера (владелец 15.12 «согласен»: партнёрские программы Travelpayouts
 * по одной, в нашем дизайне, без чужих виджетов).
 *
 * Чистая логика без базы и сети: ворота показа и проверка партнёрской ссылки.
 * Экран — app/planner/DayAirportTransfer.tsx, сервер читает env в
 * app/planner/page.tsx и передаёт результат пропом (серверный рендер).
 *
 * Цены: у Kiwitaxi нет API или фида цен для партнёров Travelpayouts
 * (список брендов с API: intui.travel и GetTransfer, Kiwitaxi там нет),
 * поэтому цена не показывается — выдуманных цен нет.
 *
 * Ссылка: только готовая партнёрская ссылка Travelpayouts с erid, заданная
 * в KIWITAXI_PARTNER_URL. erid не выдумывается: нет ссылки с erid — нет блока.
 * Строка маркировки «Реклама. <рекламодатель>. ИНН …» — KIWITAXI_AD_DISCLOSURE,
 * берётся из кабинета Travelpayouts (Инструменты → Ссылки программы Kiwitaxi).
 */

export interface PlannerTransferOffer {
  href: string;
  erid: string;
  disclosure: string;
}

const ERID_RE = /^[\p{L}\p{N}_-]{4,40}$/u;

/** Параметры, в которых могли бы оказаться данные туриста, — вырезаются всегда. */
const PERSONAL_PARAMS = /^(name|fio|first_?name|last_?name|email|e-mail|mail|phone|tel|telephone|mobile|contact|user|login)$/i;

function allowedHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'tpk.lu' || h.endsWith('.tpk.lu')
    || h === 'tp.st' || h.endsWith('.tp.st')
    || h === 'kiwitaxi.ru' || h.endsWith('.kiwitaxi.ru')
    || h === 'kiwitaxi.com' || h.endsWith('.kiwitaxi.com');
}

/**
 * Партнёрская ссылка Kiwitaxi с erid. Возвращает очищенную ссылку и erid
 * или null, если ссылка не https, ведёт не на Travelpayouts/Kiwitaxi или
 * в ней нет erid.
 */
export function parseKiwitaxiPartnerUrl(raw: string | undefined): { href: string; erid: string } | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || !allowedHost(u.hostname) || u.username || u.password) return null;
  const erid = (u.searchParams.get('erid') ?? '').trim();
  if (!ERID_RE.test(erid)) return null;
  for (const k of [...u.searchParams.keys()]) if (PERSONAL_PARAMS.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return { href: u.toString(), erid };
}

/** Маркировка: непустая строка, начинающаяся с «Реклама». */
export function parseDisclosure(raw: string | undefined): string | null {
  const s = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (s.length < 8 || s.length > 200) return null;
  if (!/^реклама(\s|[.:]|$)/i.test(s)) return null;
  return s;
}

/**
 * Показ только при PLANNER_TRANSFER_ENABLED=true (или 1), заданной
 * KIWITAXI_PARTNER_URL с erid и заданной KIWITAXI_AD_DISCLOSURE.
 */
export function plannerTransferOffer(
  env: Record<string, string | undefined> = process.env,
): PlannerTransferOffer | null {
  const flag = (env.PLANNER_TRANSFER_ENABLED ?? '').trim().toLowerCase();
  if (!(flag === 'true' || flag === '1')) return null;
  const link = parseKiwitaxiPartnerUrl(env.KIWITAXI_PARTNER_URL);
  const disclosure = parseDisclosure(env.KIWITAXI_AD_DISCLOSURE);
  if (!link || !disclosure) return null;
  return { href: link.href, erid: link.erid, disclosure };
}

export type TransferLeg = 'arrival' | 'departure';

/**
 * Какие строки трансфера у дня: первый день плана — прилёт (аэропорт →
 * жильё/город), последний — отъезд (жильё/город → аэропорт). План из одного
 * дня — обе строки. Дни считаются по позиции в списке, а не по номеру.
 */
export function transferLegsForDay(index: number, total: number): TransferLeg[] {
  if (total <= 0 || index < 0 || index >= total) return [];
  const legs: TransferLeg[] = [];
  if (index === 0) legs.push('arrival');
  if (index === total - 1) legs.push('departure');
  return legs;
}

export const TRANSFER_LEG_TEXT: Record<TransferLeg, string> = {
  arrival: 'Трансфер аэропорт Елизово → жильё/город',
  departure: 'Трансфер жильё/город → аэропорт Елизово',
};
