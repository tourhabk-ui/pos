/**
 * Перенос выезда в мини-приложении /m (#5013): «Сегодня», даты, проверка,
 * отправка, ответы туристов. Правила и запись — lib/requests/reschedule, вход — сессия
 * мини-приложения (4 часа), владение — как у кабинетов ролей.
 *
 * Менеджер команды видит «Сегодня» и обстановку; предлагать перенос и
 * подтверждать даты — решение владельца. Имена туристов отдаются только
 * владельцу и только в MAX; в Telegram — «Заявка».
 */
import { isMonth, monthBounds, ownedTourCards, cardsForRole, whoFromSession, type Query, type Who } from '@/lib/miniapp/partner';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import {
  cancelDraft, loadOffer, loadRecipients, logFail, offerSources, pickDays, sendOffer, setOfferDates, startOffer,
  type Offer, type OfferActor, type StartOutcome,
} from '@/lib/requests/reschedule/offers';
import { ALT_DATES_MIN, dayWords } from '@/lib/requests/reschedule/rules';
import {
  confirmedWords, confirmRequest, loadPendingRequests, loadRequest, requestCard, requestCheck,
} from '@/lib/requests/reschedule/requests';
import { Id, MoveWrite, type ConfirmView, type MoveView, type MoveWriteInput, type OfferHead, type RequestView, type TodayView } from '@/lib/requests/reschedule/screen-types';
import { loadTodayTrips, uniqueWarnings } from '@/lib/requests/reschedule/today';
import {
  choiceLine, offerHead, recipientName, recipientWords, reviewView, sentView, START_NO_SOURCES, START_PAST, warnedConfirmView,
} from '@/lib/requests/reschedule/views';
import { situationWords, UNREAD_SITUATION, warningSourceLine, warningText, warningTitle } from '@/lib/trips/departure-warnings';

type Denied = { outcome: 'guest' | 'not_partner' | 'owner_only' | 'not_found' | 'failed' };
type Said = { outcome: 'refused'; why: string };

export { MoveWrite };

interface Deps { query: Query; now?: Date; env?: NodeJS.ProcessEnv }

const headOf = (o: Offer): OfferHead => ({ id: o.id, title: o.tourTitle, head: offerHead(o), date: o.originalDate, only: o.only !== null });
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

async function owner(headers: Headers, deps: Deps): Promise<Denied | { outcome: 'ok'; who: Who; actor: OfferActor; names: boolean }> {
  const who = await whoFromSession(headers, deps.query, deps.env ?? process.env);
  if (!who) return { outcome: 'guest' };
  const owned = await ownedTourCards(deps.query, who);
  if (owned.length === 0) {
    const any = await cardsForRole(deps.query, who, 'operator');
    return { outcome: any.length > 0 ? 'owner_only' : 'not_partner' };
  }
  return { outcome: 'ok', who, actor: { partnerIds: owned, userId: who.userId, via: 'miniapp' }, names: who.platform === 'max' };
}

// ── «Сегодня» ────────────────────────────────────────────────────────────────

export async function readToday(headers: Headers, deps: Deps): Promise<Denied | TodayView> {
  const now = deps.now ?? new Date();
  try {
    const who = await whoFromSession(headers, deps.query, deps.env ?? process.env);
    if (!who) return { outcome: 'guest' };
    const cards = await cardsForRole(deps.query, who, 'operator');
    if (cards.length === 0) return { outcome: 'not_partner' };
    const owned = new Set(await ownedTourCards(deps.query, who));
    const ids = cards.map((c) => c.id);
    const mine = ids.filter((id) => owned.has(id));
    // Список заявок «перенос» не должен ронять выезды: его отказ назван отдельно.
    const [data, pending] = await Promise.all([
      loadTodayTrips(ids, now),
      // Свои и чужие — отдельно: заявки кабинета, где человек менеджер, не вытеснят те, на которые отвечает он.
      Promise.all([mine, ids.filter((id) => !owned.has(id))].map(async (part) => (part.length > 0 ? (await loadPendingRequests(part, now)).slice(0, 10) : [])))
        .then((parts) => parts.flat()).catch((err: unknown) => { logFail('заявки на перенос не прочитаны', err); return null; }),
    ]);
    // Менеджер команды видит заявку, но без имени и без кнопок: отвечает владелец.
    const requests = await Promise.all((pending ?? []).map(async (r): Promise<RequestView> => {
      const own = owned.has(r.partnerId);
      return {
        ...requestCard(r, await requestCheck(r)), id: r.id, own, name: own && who.platform === 'max' ? r.name : null,
        confirm: own && r.toDate ? `Подтвердить ${dayWords(r.toDate)}` : null,
      };
    }));
    const day = (date: string, label: string): TodayView['days'][number] => ({
      title: `${label}, ${dayWords(date)}`, today: date === data.today,
      departures: data.trips.filter((t) => t.date === date).map((t) => {
        const warned = t.check?.state === 'warning';
        const holes = t.check ? situationWords(t.check) : '';
        return {
          key: `${t.tourId}_${t.date.replace(/-/g, '')}`, title: t.title, state: t.confirmed ? 'выезд есть' as const : 'есть заявки' as const, warned,
          line: !t.check ? UNREAD_SITUATION
            : warned ? `Под предупреждением: ${t.check.warnings[0]!.territory}. Ехать или переносить — решаете вы.${holes ? ` ${holes}` : ''}` : holes,
          offerId: mine.length > 0 ? t.offerId : null,
        };
      }),
    });
    return {
      outcome: 'ok', owner: mine.length > 0,
      days: [day(data.tomorrow, 'Завтра'), day(data.today, 'Сегодня')],
      warnings: uniqueWarnings(data.trips).map(({ warning: w, checkedAt }) => ({
        level: w.level, title: warningTitle(w), text: warningText(w), source: warningSourceLine(w, checkedAt), url: w.sourceUrl,
      })),
      requests, requestsFailed: pending === null,
    };
  } catch (err) {
    logFail('«Сегодня» в мини-приложении', err);
    return { outcome: 'failed' };
  }
}

// ── Шаги ─────────────────────────────────────────────────────────────────────

async function datesStep(offer: Offer, month: string | null | undefined, now: Date, notice?: string): Promise<MoveView> {
  const today = kamchatkaDate(now);
  const shown = isMonth(month) ? month : (offer.altDates[0] ?? offer.originalDate).slice(0, 7);
  const { from, to } = monthBounds(shown);
  return {
    outcome: 'ok', step: 'dates', offer: headOf(offer), today, month: shown, days: await pickDays(offer, from, to, now),
    chosen: offer.altDates, choice: choiceLine(offer), ...(notice ? { notice } : {}),
  };
}

async function sentStep(offer: Offer, names: boolean): Promise<MoveView> {
  const list = await loadRecipients(offer.id);
  return {
    outcome: 'ok', step: 'sent', offer: headOf(offer), sent: sentView(offer, list, names),
    recipients: list.map((r) => ({
      name: recipientName(r, names), was: `было ${dayWords(offer.originalDate)}`, state: cap(recipientWords(r)), requestId: r.requestId,
      confirm: r.requestId && r.answerDate ? `Подтвердить ${dayWords(r.answerDate)}` : null,
    })),
  };
}

const stepOf = (offer: Offer, names: boolean, month: string | null | undefined, now: Date): Promise<MoveView> =>
  (offer.status === 'draft' ? datesStep(offer, month, now) : sentStep(offer, names));

/** Экран предложения: черновик — выбор дат, отправленное — ответы. */
export async function readMove(headers: Headers, input: { offer: string; month?: string | null }, deps: Deps): Promise<Denied | MoveView> {
  try {
    const o = await owner(headers, deps);
    if (o.outcome !== 'ok') return o;
    if (!Id.safeParse(input.offer).success) return { outcome: 'not_found' };
    const offer = await loadOffer(o.actor, input.offer);
    if (!offer || offer.status === 'cancelled') return { outcome: 'not_found' };
    return await stepOf(offer, o.names, input.month, deps.now ?? new Date());
  } catch (err) {
    logFail('перенос в мини-приложении не прочитан', err);
    return { outcome: 'failed' };
  }
}

const startRefused = (s: Exclude<StartOutcome, { outcome: 'ok' }>): Denied | Said =>
  (s.outcome === 'not_found' ? { outcome: 'not_found' } : { outcome: 'refused', why: s.outcome === 'past' ? START_PAST : START_NO_SOURCES });

export async function writeMove(
  headers: Headers, input: MoveWriteInput, deps: Deps,
): Promise<Denied | Said | MoveView | ConfirmView | { outcome: 'cancelled' }> {
  const now = deps.now ?? new Date();
  try {
    const o = await owner(headers, deps);
    if (o.outcome !== 'ok') return o;
    const { actor, names } = o;
    switch (input.action) {
      case 'start': {
        const s = await startOffer(actor, { tourId: Number(input.tour), date: input.date }, now);
        return s.outcome === 'ok' ? await datesStep(s.offer, null, now) : startRefused(s);
      }
      case 'dates': {
        const r = await setOfferDates(actor, input.offer, input.dates, now);
        if (r.outcome === 'refused') return { outcome: 'refused', why: r.why };
        if (r.outcome === 'not_found') return { outcome: 'not_found' };
        if (r.outcome === 'not_draft') return await stepOf(r.offer, names, null, now);
        if (r.offer.altDates.length < ALT_DATES_MIN) return { outcome: 'refused', why: 'Выберите 2–3 другие даты.' };
        return { outcome: 'ok', step: 'review', offer: headOf(r.offer), review: reviewView(r.offer, await offerSources(r.offer), names), names };
      }
      case 'cancel': {
        const r = await cancelDraft(actor, input.offer);
        return r.outcome === 'not_draft' ? await sentStep(r.offer, names) : { outcome: r.outcome };
      }
      case 'send': {
        const r = await sendOffer(actor, input.offer, now);
        if (r.outcome === 'sent') return await sentStep(r.offer, names);
        return r.outcome === 'refused' ? { outcome: 'refused', why: r.why } : { outcome: 'not_found' };
      }
      case 'confirm': {
        const r = await confirmRequest(actor, input.request, { despiteWarning: input.despite === true, now });
        if (r.outcome === 'not_found') return { outcome: 'not_found' };
        if (r.outcome === 'refused') return { outcome: 'refused', why: r.why };
        if (r.outcome === 'warned') return { outcome: 'warned', warned: warnedConfirmView(r.request.toDate!, r.check) };
        return { outcome: 'confirmed', text: confirmedWords(r.request) };
      }
      case 'other': {
        const r = await loadRequest(actor.partnerIds, input.request);
        if (!r || r.status !== 'pending') return { outcome: 'not_found' };
        const s = await startOffer(actor, { tourId: r.tourId, date: r.fromDate, only: r.source }, now);
        return s.outcome === 'ok' ? await datesStep(s.offer, null, now) : startRefused(s);
      }
    }
  } catch (err) {
    logFail(`действие «${input.action}» в мини-приложении`, err);
    return { outcome: 'failed' };
  }
}

