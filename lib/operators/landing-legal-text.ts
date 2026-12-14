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
const CONTRACT_OR_PAYMENT = /(?<![а-яё])(?:договор[а-яё]*|оплат[а-яё]*|предоплат[а-яё]*|расч[её]т[а-яё]*|на\s+(?:банковский\s+|расч[её]тный\s+)?сч[её]т)(?![а-яё])/i;

/** «для небольших групп», «в небольших группах», «небольшими группами» — без числа, но о размере группы. */
const SMALL_GROUPS = /\s*(?<![а-яё])(?:(?:для|в)\s+)?(?:небольш|мал|маленьк)[а-яё]*\s+групп(?:а|ы|е|у|ой|ах|ами|ам)?(?![а-яё])/gi;

function splitSentences(text: string): string[] {
  return text.match(SENTENCES) ?? [text];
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
    if (CONTRACT_OR_PAYMENT.test(s)) moved.push(s.trim());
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
      moved.push(desc ? (/[.!?…]$/.test(desc) ? desc : `${desc}.`) : `${f.title.trim()}.`);
    } else {
      kept.push(f.desc ? { ...f, desc: stripSmallGroups(f.desc) } : f);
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
