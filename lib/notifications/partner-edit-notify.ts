/**
 * Партнёру — решение по его черновику прайса: одобрено или отклонено, с
 * причиной (#2862 этап C). До этого дня ни прокатчик, ни перевозчик о
 * решении не узнавали: одобренный и отклонённый черновик просто пропадал из
 * списка pending, а причина отказа оставалась у администратора.
 *
 * ПД в этом сообщении нет (строка прайса, цена, причина модератора), поэтому
 * текст для MAX и заглушка для Telegram — один и тот же; `sendPdAlert` взят
 * ради строгой адресации (`to`): без отката на рабочий чат платформы. Причина
 * отказа написана человеком — экранируется.
 *
 * Исход — четыре (§4.0): доставлено / Telegram / нет канала / адрес не
 * прочитался; все, кроме доставки, названы в логе. Решение уже записано, и
 * отказ доставки его не отменяет — партнёр увидит итог в кабинете.
 */

import { getPublicBaseUrl } from '@/lib/config';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import type { PersonalLeadOutcome } from '@/lib/notifications/lead-notify';
import { reachForPartner } from '@/lib/partners/reach';
import { escapeHtml } from '@/lib/text/escape-html';

export type EditSubject = 'charter' | 'car_rental' | 'tour' | 'pricing_rule';

export interface EditDecisionNotice {
  partnerId: string;
  subject: EditSubject;
  /** Подпись строки прайса словами: направление или название машины. */
  label: string;
  outcome: 'approved' | 'rejected';
  /** Причина отказа модератора; у одобрения null. */
  reason: string | null;
  /**
   * Только у тура (план готовности 23.11, этап 4): правка просила первую
   * публикацию — тогда решение о туре целиком, а не о правке.
   */
  firstPublication?: boolean;
  /** Только у тура: что менялось, словами («цена, фото»). */
  fieldsWords?: string;
  /** Только у тура: кабинет зависит от роли владельца (оператор или гид). */
  cabinetPath?: string;
  /**
   * Только у тура: поля, которые предложил автомат платформы, словами
   * («описание»). Владелец их не присылал — сообщение обязано это сказать.
   */
  platformFieldsWords?: string;
  /** Только у тура: вся правка — предложение автомата, полей владельца в ней нет. */
  platformOnly?: boolean;
  /**
   * Только у правила цены (1514): правило словами («Скидка на последние
   * места: −15%, …») и что решалось — новое правило или его снятие.
   */
  ruleWords?: string;
  ruleKind?: 'new' | 'removal';
  /**
   * Только у тура: пакетное одобрение первой публикации (#3959) — названия
   * всех опубликованных туров одним сообщением, а не сообщение на каждый.
   */
  batchLabels?: string[];
}

const CABINET_PATH: Record<EditSubject, string> = {
  charter: '/hub/carrier',
  car_rental: '/hub/carrier/rental',
  tour: '/hub/operator/tours',
  pricing_rule: '/hub/operator/pricing',
};

const SUBJECT_WORD: Record<Exclude<EditSubject, 'tour' | 'pricing_rule'>, string> = {
  charter: 'прайса',
  car_rental: 'прайса проката',
};

/**
 * Решение по туру. В тексте — название тура, какие поля менялись и причина
 * модератора: ни имён, ни телефонов туристов здесь быть не может.
 */
function tourDecisionText(n: EditDecisionNotice): string {
  const title = `«${escapeHtml(n.label)}»`;
  const what = n.fieldsWords ? ` (${escapeHtml(n.fieldsWords)})` : '';
  // Что из правки владелец не присылал: предложил автомат платформы.
  const platform = n.platformFieldsWords ? escapeHtml(n.platformFieldsWords) : '';
  const fromPlatform = platform && !n.platformOnly ? [`Из этого предложила платформа: ${platform}.`] : [];
  if (n.outcome === 'approved') {
    if (n.firstPublication && n.batchLabels && n.batchLabels.length > 1) {
      return [
        '<b>Туры одобрены</b>',
        `Проверка пройдена, опубликовано туров: ${n.batchLabels.length}.`,
        ...n.batchLabels.map((l) => `«${escapeHtml(l)}»`),
        ...(platform ? [`Из этого предложила платформа: ${platform}.`] : []),
      ].join('\n');
    }
    if (n.firstPublication) return ['<b>Тур одобрен</b>', `${title}: проверка пройдена, тур опубликован.`, ...fromPlatform].join('\n');
    // Вся правка — предложение платформы: владелец её не отправлял и узнаёт о ней отсюда.
    if (n.platformOnly && platform) {
      return [
        '<b>Тур изменён по предложению платформы</b>',
        `${title}: платформа предложила правку (${platform}), администратор её одобрил — она на сайте.`,
        'Изменить это можно в кабинете на сайте: правка уйдёт на проверку.',
      ].join('\n');
    }
    return ['<b>Правка тура одобрена</b>', `${title}: правка на сайте${what}.`, ...fromPlatform].join('\n');
  }
  return [
    n.firstPublication ? '<b>Тур не опубликован</b>' : '<b>Правка тура отклонена</b>',
    n.firstPublication ? `${title}: на сайт не вышел.` : `${title}: на сайте прежняя версия${what}.`,
    ...fromPlatform,
    n.reason ? `Причина: ${escapeHtml(n.reason)}` : 'Причина не записана.',
    'Исправить и отправить на проверку ещё раз можно в кабинете на сайте.',
  ].join('\n');
}

/**
 * Решение по скидке или наценке тура. Четыре исхода: новое правило одобрено
 * или отклонено, снятие одобрено или в нём отказано. Сказано, что стало с
 * ценой на сайте: «одобрено» без этого ничего не говорит владельцу.
 */
function pricingRuleDecisionText(n: EditDecisionNotice): string {
  const title = `«${escapeHtml(n.label)}»`;
  const rule = n.ruleWords ? escapeHtml(n.ruleWords) : 'правило цены';
  const reason = n.reason ? `Причина: ${escapeHtml(n.reason)}` : 'Причина не записана.';
  if (n.ruleKind === 'removal') {
    return n.outcome === 'approved'
      ? ['<b>Правило цены снято</b>', `${title}: ${rule} — больше не действует.`].join('\n')
      : ['<b>В снятии правила цены отказано</b>', `${title}: ${rule} — продолжает действовать.`, reason].join('\n');
  }
  if (n.outcome === 'approved') {
    return ['<b>Скидка или наценка одобрена</b>', `${title}: ${rule} — действует на сайте.`].join('\n');
  }
  return [
    '<b>Скидка или наценка отклонена</b>',
    `${title}: ${rule} — цена на сайте прежняя.`,
    reason,
    'Изменить и отправить на проверку ещё раз можно в кабинете на сайте.',
  ].join('\n');
}

export function editDecisionText(n: EditDecisionNotice): string {
  if (n.subject === 'tour') return tourDecisionText(n);
  if (n.subject === 'pricing_rule') return pricingRuleDecisionText(n);
  const label = escapeHtml(n.label);
  if (n.outcome === 'approved') {
    return [
      `<b>Правка ${SUBJECT_WORD[n.subject]} одобрена</b>`,
      `${label}: правка на сайте.`,
    ].join('\n');
  }
  return [
    `<b>Правка ${SUBJECT_WORD[n.subject]} отклонена</b>`,
    `${label}: на сайте прежняя строка.`,
    n.reason ? `Причина: ${escapeHtml(n.reason)}` : 'Причина не записана.',
    'Исправить и прислать ещё раз можно в кабинете на сайте или в этом чате.',
  ].join('\n');
}

export async function notifyPartnerEditDecision(n: EditDecisionNotice): Promise<PersonalLeadOutcome> {
  const text = editDecisionText(n);
  const reach = await reachForPartner(n.partnerId);
  if (reach === null) {
    console.error(`[partner-edit-notify] адрес партнёра ${n.partnerId} не прочитался — о решении по правке не сообщено`);
    return { state: 'unknown' };
  }
  if (!reach.reachable) {
    console.error(`[partner-edit-notify] у партнёра ${n.partnerId} нет ни MAX, ни Telegram — решение по правке увидит в кабинете`);
    return { state: 'no_channel' };
  }
  const res = await sendPdAlert({
    text,
    stub: text,
    buttons: [{ text: 'Кабинет на сайте', url: `${getPublicBaseUrl()}${n.cabinetPath ?? CABINET_PATH[n.subject]}` }],
    to: { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
  });
  if (res.channel === 'max' && res.delivered) return { state: 'delivered', channel: 'max' };
  if (res.channel === 'telegram-stub') return { state: 'stub', channel: 'telegram-stub' };
  console.error(`[partner-edit-notify] партнёру ${n.partnerId} решение по правке не доставлено (${res.channel}) — ${res.reason}`);
  return { state: 'failed', channel: res.channel, reason: res.reason };
}

/** Отправка после решения: решение уже записано, отказ доставки его не отменяет и наружу не роняет. */
export async function notifyPartnerEditDecisionQuietly(n: EditDecisionNotice): Promise<void> {
  try {
    await notifyPartnerEditDecision(n);
  } catch (err) {
    console.error('[partner-edit-notify] отправка упала:', err instanceof Error ? err.message : err);
  }
}
