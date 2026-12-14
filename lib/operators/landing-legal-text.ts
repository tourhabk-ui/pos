/**
 * Договор и оплата — один раз, в «Юридической информации» (редизайн страницы
 * оператора, одобрен Андреем 14.12 по разбору Эскиза /operators/mestechko).
 *
 * До этого у «Местечка Камчатки» одно и то же говорилось трижды: в «О компании»
 * («Договор о туре заключается с ООО …», «…по договору на счёт юридического
 * лица»), в «Особенностях» (пункт «Договор и оплата на счёт компании») и в
 * частых вопросах. Теперь предложения и пункты о договоре и оплате на счёт
 * уходят из «О компании» и «Особенностей» и показываются один раз в
 * «Юридической информации» — словами оператора, без пересказа. Ответ в частых
 * вопросах остаётся: это ответ на прямой вопрос туриста.
 *
 * Там же снимается фраза «для небольших групп»: размер группы на публичной
 * странице не показывается (правило владельца 07.11), а фильтр размера группы
 * ловит только формы с числом. Текст в базе не меняется.
 */
import type { FeatureItem } from '@/lib/operators/profile-parse';

const SENTENCES = /[^.!?…]+(?:[.!?…]+|$|\n)\s*/g;

/** Предложение о договоре или оплате на счёт. */
// Целыми формами: «по договорённости» — не договор, «расчёт маршрута» — не оплата
// (ревью Bugbot #4350). «на счёт» — только банковский/расчётный счёт или «на счёт юрлица/компании».
const CONTRACT_OR_PAYMENT = /(?<![а-яё])(?:договор(?:а|у|ом|е|ы|ов|ам|ами|ах)?|оплат(?:а|ы|е|у|ой|ою)|оплатить|оплачива[а-яё]*|предоплат(?:а|ы|е|у|ой|ою)|на\s+(?:(?:банковский|расч[её]тный)\s+)?сч[её]т\s+(?:юридического\s+лица|компании|юрлица)|на\s+(?:банковский|расч[её]тный)\s+сч[её]т)(?![а-яё])/i;

/** «для небольших групп», «в небольших группах», «небольшими группами» — без числа, но о размере группы. */
const SMALL_GROUPS = /\s*(?<![а-яё])(?:(?:для|в)\s+)?(?:небольш|мал|маленьк)[а-яё]*\s+групп(?:а|ы|е|у|ой|ах|ами|ам)?(?![а-яё])/gi;

/** Сокращения с точкой, после которых предложение не кончается: «ул.», «г.», «д.», «т. д.». */
const ABBR = /(?:^|[\s(«"])(?:ул|г|д|кв|обл|пос|с|стр|корп|оф|т|д|п|им|пр|руб|тыс|км|см|ч|мин|тел)\.$/i;

function splitSentences(text: string): string[] {
  const raw = text.match(SENTENCES) ?? [text];
  const out: string[] = [];
  for (const part of raw) {
    const prev = out[out.length - 1];
    if (prev !== undefined && ABBR.test(prev.trimEnd())) out[out.length - 1] = prev + part;
    else out.push(part);
  }
  return out;
}

export function stripSmallGroups(text: string): string {
  return text.replace(SMALL_GROUPS, '').replace(/\s+([:;,.])/g, '$1').replace(/[ \t]{2,}/g, ' ');
}

/**
 * «О компании»: фраза о небольших группах снята, предложения о договоре и
 * оплате вынесены отдельно (moved) — их место в «Юридической информации».
 */
export function splitAboutLegal(about: string | null): { about: string | null; moved: string[] } {
  if (!about) return { about: null, moved: [] };
  const moved: string[] = [];
  const kept: string[] = [];
  for (const s of splitSentences(about)) {
    if (CONTRACT_OR_PAYMENT.test(s)) moved.push(stripSmallGroups(s).trim());
    else kept.push(s);
  }
  const rest = stripSmallGroups(kept.join('')).trim();
  return { about: rest || null, moved };
}

/** «Особенности»: пункт о договоре и оплате уходит в «Юридическую информацию». */
export function splitFeaturesLegal(features: readonly FeatureItem[]): { features: FeatureItem[]; moved: string[] } {
  const kept: FeatureItem[] = [];
  const moved: string[] = [];
  for (const f of features) {
    if (CONTRACT_OR_PAYMENT.test(f.title)) {
      const desc = (f.desc ?? '').trim();
      moved.push(stripSmallGroups(desc ? (/[.!?…]$/.test(desc) ? desc : `${desc}.`) : `${f.title.trim()}.`));
    } else {
      kept.push({ ...f, title: stripSmallGroups(f.title), ...(f.desc ? { desc: stripSmallGroups(f.desc) } : {}) });
    }
  }
  return { features: kept, moved };
}

/** Одна строка для «Юридической информации»: без повторов одинаковых предложений. */
export function legalPaymentLine(moved: readonly string[]): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of moved) {
    const key = m.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(m.trim());
  }
  return out.length ? out.join(' ') : null;
}
