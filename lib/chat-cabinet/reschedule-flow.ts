/**
 * Перенос выезда в чате кабинета (#5013): даты → проверка → отправка → ответы
 * → подтверждение. Правила и запись — lib/requests/reschedule, здесь экраны и ожидание
 * дат текстом.
 *
 * Действует только владелец кабинета: менеджер команды отвечает туристам
 * через владельца, как и по остальным заявкам. Имена туристов — только в MAX.
 */
import type { PickDay } from '@/lib/requests/reschedule/screen-types';
import { pool } from '@/lib/db-pool';
import { escapeLine } from '@/lib/text/escape-html';
import { cabinetNavRows, noticeScreen, failedScreen, type CabinetButton, type CabinetChannel, type CabinetScreen } from '@/lib/chat-cabinet/screens';
import { cabinetPayload, type CabinetPress } from '@/lib/chat-cabinet/payload';
import {
  cancelDraft, latestOffer, loadOffer, loadRecipients, logFail, nearestDays, offerSources, sendOffer, setOfferDates, startOffer,
  type Offer, type OfferActor,
} from '@/lib/requests/reschedule/offers';
import { ALT_DATES_MIN, dayButton, dayWords, parseDatesText, toggleDate, TOO_MANY_DATES } from '@/lib/requests/reschedule/rules';
import { confirmedWords, confirmRequest, loadRequest, requestButtons, requestCheck, requestHtml, type RescheduleRequest } from '@/lib/requests/reschedule/requests';
import { START_NO_SOURCES, START_PAST, choiceLine, offerHead, recipientName, recipientWords, reviewView, sentView, warnedConfirmView } from '@/lib/requests/reschedule/views';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';

export type ReschedulePress = Extract<CabinetPress, { kind: `reschedule_${string}` }>;

export interface RescheduleCtx {
  partnerId: string;
  userId: string | null;
  owner: boolean;
  channel: CabinetChannel;
  chatId: number;
  nowMs: number;
}

const DAY_BUTTONS = 8;
const WAIT_MIN = 30;
export const RESCHEDULE_OWNER_ONLY = 'Перенос выезда предлагает и подтверждает владелец кабинета. Здесь ничего не изменено.';
const FAILED = 'Не получилось: сбой на нашей стороне. Ничего не закрыто и не отправлено — повторите через минуту.';
const GONE = 'Этот перенос не найден или уже закрыт. Ничего не изменено — откройте «Сегодня».';

const START_REFUSED = { past: START_PAST, no_sources: START_NO_SOURCES, not_found: GONE } as const;

const actorOf = (c: RescheduleCtx): OfferActor => ({ partnerIds: [c.partnerId], userId: c.userId, via: c.channel });
const withNav = (lines: Array<string | null>, rows: CabinetButton[][], pd = false): CabinetScreen => ({
  text: lines.filter((l): l is string => Boolean(l)).join('\n\n'), rows: [...rows, ...cabinetNavRows()], pd,
});
const pairs = (buttons: CabinetButton[]): CabinetButton[][] => buttons.flatMap((_b, i) => (i % 2 === 0 ? [buttons.slice(i, i + 2)] : []));

/** «Открыть календарь» — мини-приложение сразу на этом выезде; черновик там тот же. */
export const moveStartParam = (o: Pick<Offer, 'tourId' | 'originalDate'>): string => `mv_${o.tourId}_${o.originalDate.replace(/-/g, '')}`;

export function datesScreen(offer: Offer, days: readonly PickDay[], channel: CabinetChannel, notice?: string | null): CabinetScreen {
  const shown = new Map(days.slice(0, DAY_BUTTONS).map((d) => [d.date, d]));
  const dates = [...new Set([...shown.keys(), ...offer.altDates])].sort();
  const warned = new Set([...days.filter((d) => d.warning).map((d) => d.date), ...offer.altWarned]);
  const rows = pairs(dates.map((d) => ({
    text: `${offer.altDates.includes(d) ? '✓ ' : ''}${dayButton(d)}${warned.has(d) ? ' !' : ''}`,
    payload: cabinetPayload.rescheduleToggle(offer.id, d),
  })));
  if (offer.altDates.length >= ALT_DATES_MIN) rows.push([{ text: 'Дальше: проверить', payload: cabinetPayload.rescheduleReview(offer.id) }]);
  // Календарь мини-приложения выбирает даты всему выезду; предложение одному туристу идёт кнопками.
  if (channel === 'max' && !offer.only) rows.push([{ text: 'Открыть календарь', app: moveStartParam(offer) }]);
  rows.push([{ text: 'Отмена', payload: cabinetPayload.rescheduleCancel(offer.id) }]);
  return withNav([
    notice ? `<b>${escapeLine(notice)}</b>` : null,
    `<b>${offer.only ? 'Другие даты туристу' : 'Перенос выезда'}</b>\n«${escapeLine(offer.tourTitle)}»\n${escapeLine(offerHead(offer))}`,
    `Выберите 2–3 другие даты. ${escapeLine(choiceLine(offer))}`,
    channel === 'max'
      ? 'Можно открыть календарь в приложении или написать даты текстом, например: «6, 7 и 9 января».'
      : 'Нажмите на дату, чтобы выбрать или снять её.',
    dates.some((d) => warned.has(d)) ? '«!» — день под предупреждением: его можно выбрать, но турист увидит пометку.' : null,
    dates.length === 0 ? 'Ближайших открытых дат не нашлось: проверьте календарь и сезон тура.' : null,
  ], rows);
}

export async function reviewScreen(offer: Offer, channel: CabinetChannel): Promise<CabinetScreen> {
  const names = channel === 'max';
  const v = reviewView(offer, await offerSources(offer), names);
  return withNav([
    '<b>Проверьте перед отправкой</b>',
    v.happens.map((h) => `${escapeLine(h.label)}: ${escapeLine(h.text)}.`).join('\n'),
    `<b>Так увидят туристы</b>\n<blockquote>${[v.previewTitle, ...v.preview].map(escapeLine).join('\n')}\n${v.previewButtons.map((b) => `[${escapeLine(b)}]`).join(' ')}</blockquote>`,
    v.withoutMax.length > 0 ? v.withoutMax.map(escapeLine).join('\n') : null,
    escapeLine(v.kept),
    'Пока вы не нажали «Отправить туристам», ничего не закрыто и не отправлено.',
  ], [
    [{ text: 'Отправить туристам', payload: cabinetPayload.rescheduleSend(offer.id), intent: 'positive' }],
    [{ text: 'Изменить даты', payload: cabinetPayload.rescheduleDates(offer.id) }, { text: 'Отмена', payload: cabinetPayload.rescheduleCancel(offer.id) }],
  ], names);
}

async function sentScreen(offer: Offer, channel: CabinetChannel): Promise<CabinetScreen> {
  const v = sentView(offer, await loadRecipients(offer.id), channel === 'max');
  return withNav([
    `<b>${escapeLine(v.title)}</b>\n${escapeLine(v.text)}`,
    v.undelivered.length > 0 ? v.undelivered.map(escapeLine).join('\n') : null,
    v.closed ? escapeLine(v.closed) : null,
  ], [[{ text: 'Кто ответил', payload: cabinetPayload.rescheduleAnswers(offer.id) }]], channel === 'max');
}

async function answersScreen(offer: Offer, channel: CabinetChannel): Promise<CabinetScreen> {
  const names = channel === 'max';
  const list = await loadRecipients(offer.id);
  const rows: CabinetButton[][] = list.filter((r) => r.requestId).slice(0, 8)
    .map((r) => [{ text: `${recipientName(r, names)}: ${recipientWords(r)}`.slice(0, 40), payload: cabinetPayload.item('reschedule_request', r.requestId!) }]);
  return withNav([
    `<b>Ответы туристов</b>\n«${escapeLine(offer.tourTitle)}» · было ${dayWords(offer.originalDate)}`,
    list.map((r) => `${escapeLine(recipientName(r, names))} — ${escapeLine(recipientWords(r))}`).join('\n') || 'Получателей нет.',
    names ? null : 'Имена туристов — в MAX и в кабинете на сайте.',
  ], rows, names);
}

export async function requestScreen(c: RescheduleCtx, id: string, notice?: string): Promise<CabinetScreen> {
  const r = await loadRequest([c.partnerId], id);
  if (!r || r.status !== 'pending') return noticeScreen(r?.status === 'confirmed' ? confirmedWords(r) : GONE);
  // Имя туриста — только владельцу и только в MAX: менеджер команды видит карточку без него.
  const check = await requestCheck(r);
  const html = c.owner ? requestHtml(r, check, c.channel === 'max') : requestHtml(r, check, false, 'в кабинете на сайте');
  return requestView(r, html, c, notice);
}

function requestView(r: RescheduleRequest, html: string, c: RescheduleCtx, notice?: string): CabinetScreen {
  const rows = c.owner ? requestButtons(r).filter((b) => c.channel === 'max' || b.text !== 'Написать').map((b) => [b]) : [];
  return withNav([notice ? escapeLine(notice) : null, html, c.owner ? null : RESCHEDULE_OWNER_ONLY], rows, c.owner && c.channel === 'max');
}

// ── Ожидание дат текстом (только MAX — там же, где ожидание поиска) ──────────

const ARM_SQL = `
  INSERT INTO chat_cabinet_waits (channel, chat_id, partner_id, purpose, offer_id, expires_at)
  VALUES ('max', $1::bigint, $2::uuid, 'reschedule_dates', $3::uuid, NOW() + make_interval(mins => $4::int))
  ON CONFLICT (channel, chat_id) WHERE status = 'waiting'
  DO UPDATE SET partner_id = EXCLUDED.partner_id, purpose = EXCLUDED.purpose, offer_id = EXCLUDED.offer_id,
                created_at = NOW(), expires_at = EXCLUDED.expires_at`;

async function armDates(c: RescheduleCtx, offerId: string): Promise<void> {
  if (c.channel !== 'max') return;
  // Последняя кнопка — главная: ожидание переписки и причины отказа в этом чате гаснет.
  for (const sql of [
    `UPDATE partner_chat_actions SET status = 'superseded' WHERE channel = 'max' AND chat_id = $1::bigint AND status = 'awaiting_reason'`,
    `UPDATE request_chat_waits SET status = 'superseded' WHERE channel = 'max' AND chat_id = $1::bigint AND status IN ('waiting', 'draft')`,
  ]) await pool.query(sql, [String(c.chatId)]);
  await pool.query(ARM_SQL, [String(c.chatId), c.partnerId, offerId, WAIT_MIN]);
}

async function datesView(c: RescheduleCtx, offer: Offer, notice?: string | null): Promise<CabinetScreen> {
  const days = await nearestDays(offer, DAY_BUTTONS, new Date(c.nowMs));
  await armDates(c, offer.id);
  return datesScreen(offer, days, c.channel, notice);
}

/** Сообщение чата, который ждёт даты: «6, 7 и 9 января». */
export async function rescheduleDatesText(c: RescheduleCtx, offerId: string, text: string): Promise<CabinetScreen> {
  try {
    const offer = await loadOffer(actorOf(c), offerId);
    if (!offer || offer.status !== 'draft') return noticeScreen(GONE);
    const parsed = parseDatesText(text, kamchatkaDate(new Date(c.nowMs)));
    if (!parsed.ok) return await datesView(c, offer, parsed.why);
    const r = await setOfferDates(actorOf(c), offerId, parsed.dates, new Date(c.nowMs));
    if (r.outcome === 'ok') return await reviewScreen(r.offer, c.channel);
    return r.outcome === 'refused' ? await datesView(c, offer, r.why) : noticeScreen(GONE);
  } catch (err) {
    logFail('даты переноса из чата', err);
    return failedScreen(FAILED);
  }
}

// ── Нажатия ──────────────────────────────────────────────────────────────────

export async function reschedulePress(press: ReschedulePress, c: RescheduleCtx): Promise<CabinetScreen> {
  if (!c.owner) return noticeScreen(RESCHEDULE_OWNER_ONLY);
  const actor = actorOf(c);
  const now = new Date(c.nowMs);
  try {
    switch (press.kind) {
      case 'reschedule_start': {
        const s = await startOffer(actor, { tourId: Number(press.tourId), date: press.date }, now);
        if (s.outcome !== 'ok') return noticeScreen(START_REFUSED[s.outcome]);
        return await datesView(c, s.offer);
      }
      case 'reschedule_toggle': {
        const offer = await loadOffer(actor, press.offerId);
        if (!offer || offer.status !== 'draft') return noticeScreen(GONE);
        const t = toggleDate(offer.altDates, press.date);
        if (t.full) return await datesView(c, offer, TOO_MANY_DATES);
        const r = await setOfferDates(actor, offer.id, t.dates, now);
        if (r.outcome === 'ok') return await datesView(c, r.offer);
        return r.outcome === 'refused' ? await datesView(c, offer, r.why) : noticeScreen(GONE);
      }
      case 'reschedule_dates': case 'reschedule_review': {
        const offer = await loadOffer(actor, press.offerId);
        if (!offer || offer.status !== 'draft') return noticeScreen(GONE);
        if (press.kind === 'reschedule_dates' || offer.altDates.length < ALT_DATES_MIN) return await datesView(c, offer);
        return await reviewScreen(offer, c.channel);
      }
      case 'reschedule_cancel': {
        const r = await cancelDraft(actor, press.offerId);
        if (r.outcome === 'not_found') return noticeScreen(GONE);
        // Старая «Отмена» после отправки: предложение уже у туристов — показать, как есть.
        if (r.outcome === 'not_draft') return await sentScreen(r.offer, c.channel);
        return noticeScreen('Перенос отменён: ничего не закрыто и не отправлено.');
      }
      case 'reschedule_send': {
        const r = await sendOffer(actor, press.offerId, now);
        if (r.outcome === 'not_found') return noticeScreen(GONE);
        if (r.outcome === 'refused') {
          const offer = await loadOffer(actor, press.offerId);
          return offer?.status === 'draft' ? await datesView(c, offer, r.why) : noticeScreen(r.why);
        }
        return await sentScreen(r.offer, c.channel);
      }
      case 'reschedule_answers': {
        const offer = await loadOffer(actor, press.offerId);
        return offer ? await answersScreen(offer, c.channel) : noticeScreen(GONE);
      }
      case 'reschedule_who': {
        const offer = await latestOffer(actor, Number(press.tourId), press.date);
        return offer ? await answersScreen(offer, c.channel) : noticeScreen(GONE);
      }
      case 'reschedule_confirm': {
        const r = await confirmRequest(actor, press.requestId, { despiteWarning: press.despite, now });
        if (r.outcome === 'not_found') return noticeScreen(GONE);
        if (r.outcome === 'refused') return await requestScreen(c, press.requestId, r.why);
        if (r.outcome === 'warned') {
          const w = warnedConfirmView(r.request.toDate!, r.check);
          return withNav([`<b>${escapeLine(w.title)}</b>`, w.lines.map(escapeLine).join('\n'), w.note], [
            [{ text: w.confirm, payload: cabinetPayload.rescheduleConfirm(press.requestId, true) }],
            [{ text: 'Предложить другую дату', payload: cabinetPayload.rescheduleOther(press.requestId) }],
          ]);
        }
        return noticeScreen(confirmedWords(r.request));
      }
      case 'reschedule_other': {
        const r = await loadRequest([c.partnerId], press.requestId);
        if (!r || r.status !== 'pending') return noticeScreen(GONE);
        const s = await startOffer(actor, { tourId: r.tourId, date: r.fromDate, only: r.source }, now);
        if (s.outcome !== 'ok') return noticeScreen(s.outcome === 'past' ? 'Исходный выезд уже прошёл — предложить другие даты через перенос нельзя. Напишите туристу.' : GONE);
        return await datesView(c, s.offer);
      }
    }
  } catch (err) {
    logFail(`нажатие ${press.kind}`, err);
    return failedScreen(FAILED);
  }
}
