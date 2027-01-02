/**
 * Календарь занятости в чате кабинета (#5013, раздел 4): туры, дни, причина,
 * заявки на эти даты, закрытие, «Открыть снова». Правила и запись —
 * lib/tours/closures, те же, что в /m; здесь экраны и даты текстом.
 *
 * Текст «занят 9 января» сам ничего не закрывает: он открывает черновик, а
 * закрывает кнопка причины — и если на даты уже есть заявки, сначала показан
 * их список. Действует владелец кабинета. Имена туристов — только в MAX.
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { escapeLine } from '@/lib/text/escape-html';
import { cabinetNavRows, failedScreen, noticeScreen, type CabinetButton, type CabinetScreen } from '@/lib/chat-cabinet/screens';
import { cabinetPayload, type CabinetPress } from '@/lib/chat-cabinet/payload';
import type { RescheduleCtx } from '@/lib/chat-cabinet/reschedule-flow';
import { dayButton, dayWords } from '@/lib/requests/reschedule/rules';
import { cancelClosureDraft, createDraft, markDraft, toggleDraftTour, updateDraft, type DraftFields } from '@/lib/tours/closures/drafts';
import {
  CLOSURE_REASONS, closureDatesWords, closureHorizon, expandDates, isBusyCommand, MODE_LABELS, parseBusyText, reasonLabel,
  toursCount, WEEKDAY_SHORT, type ClosureDates, type ClosureMode, type ClosureReason,
} from '@/lib/tours/closures/rules';
import {
  applyClosure, listClosures, loadClosedDaysOf, loadClosure, loadClosureTours, logFail, previewClosure, reopenClosure, seasonEndOf, specOf,
  TOO_MANY_TOURS, type Closure, type ClosureActor, type ClosurePreview, type ClosureTour,
} from '@/lib/tours/closures/service';
import { CHANGED, closedTitle, conflictTitle, leftWords, reopenedWords, reopenLabel, requestDates, requestLine, scopeWhere, scopeWords } from '@/lib/tours/closures/views';

export type ClosurePress = Extract<CabinetPress, { kind: `closure_${string}` }>;
export interface ClosureCtx extends RescheduleCtx { role: 'operator' | 'guide' }

const DAYS_PAGE = 10;
const TOURS_PAGE = 8;
const LIST_PAGE = 10;
const WAIT_MIN = 30;
export const CLOSURE_OWNER_ONLY = 'Даты закрывает и открывает владелец кабинета. Здесь ничего не изменено.';
const FAILED = 'Не получилось: сбой на нашей стороне. Даты не закрыты — повторите через минуту.';
const GONE = 'Этот выбор уже закрыт или отменён. Ничего не изменено — начните с «Закрыть даты».';
const NO_TOURS = 'Своих туров пока нет — закрывать нечего.';

const actorOf = (c: ClosureCtx): ClosureActor => ({ partnerIds: [c.partnerId], userId: c.userId, via: c.channel });
const todayOf = (c: ClosureCtx): string => kamchatkaDate(new Date(c.nowMs));
const pairs = (b: CabinetButton[], n = 2): CabinetButton[][] => b.flatMap((_x, i) => (i % n === 0 ? [b.slice(i, i + n)] : []));
const view = (lines: Array<string | null>, rows: CabinetButton[][], pd = false): CabinetScreen => ({
  text: lines.filter((l): l is string => Boolean(l)).join('\n\n'), rows: [...rows.filter((r) => r.length > 0), ...cabinetNavRows()], pd,
});
const calendarButton = (c: ClosureCtx, text: string): CabinetButton[] => (c.channel === 'max' ? [{ text, app: c.role === 'guide' ? 'guide_cal' : 'op_cal' }] : []);

/** Выбранные даты целиком; null — ещё выбирают. */
function datesOf(d: Closure): ClosureDates | null {
  if (!d.from || (d.mode !== 'day' && !d.to) || (d.mode === 'weekly' && d.weekdays.length === 0)) return null;
  return { mode: d.mode === 'period' && d.from === d.to ? 'day' : d.mode, from: d.from, to: d.mode === 'day' ? d.from : d.to!, weekdays: d.weekdays };
}
const selectedOf = (d: Closure, tours: readonly ClosureTour[]): ClosureTour[] => (d.scope === 'all' ? [...tours] : tours.filter((t) => d.tourIds.includes(t.id)));

// ── Выбор ────────────────────────────────────────────────────────────────────

const ARM_SQL = `
  INSERT INTO chat_cabinet_waits (channel, chat_id, partner_id, purpose, closure_id, expires_at)
  VALUES ('max', $1::bigint, $2::uuid, 'closure_dates', $3::uuid, NOW() + make_interval(mins => $4::int))
  ON CONFLICT (channel, chat_id) WHERE status = 'waiting'
  DO UPDATE SET partner_id = EXCLUDED.partner_id, purpose = EXCLUDED.purpose, offer_id = NULL, closure_id = EXCLUDED.closure_id,
                created_at = NOW(), expires_at = EXCLUDED.expires_at`;

async function armDates(c: ClosureCtx, id: string): Promise<void> {
  if (c.channel !== 'max') return;
  // Последняя кнопка — главная: ожидание переписки и причины отказа в этом чате гаснет.
  for (const sql of [
    `UPDATE partner_chat_actions SET status = 'superseded' WHERE channel = 'max' AND chat_id = $1::bigint AND status = 'awaiting_reason'`,
    `UPDATE request_chat_waits SET status = 'superseded' WHERE channel = 'max' AND chat_id = $1::bigint AND status IN ('waiting', 'draft')`,
  ]) await pool.query(sql, [String(c.chatId)]);
  await pool.query(ARM_SQL, [String(c.chatId), c.partnerId, id, WAIT_MIN]);
}

const monthEnd = (iso: string): string => {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

async function dayRows(d: Closure, tours: readonly ClosureTour[], page: number, today: string): Promise<CabinetButton[][]> {
  const last = closureHorizon(today);
  const all = Array.from({ length: DAYS_PAGE }, (_, i) => shiftDate(today, page * DAYS_PAGE + i)).filter((x) => x <= last);
  const sel = selectedOf(d, tours);
  const closed = all.length > 0 ? await loadClosedDaysOf(sel, all[0]!, all[all.length - 1]!) : [];
  const full = new Set(all.filter((x) => new Set(closed.filter((g) => g.date === x).flatMap((g) => (g.tours === 'all' ? sel.map((t) => t.id) : g.tours))).size === sel.length && sel.length > 0));
  const on = (x: string): boolean => d.from !== null && (d.mode === 'day' || d.to === null ? x === d.from : d.from <= x && x <= d.to);
  const rows = pairs(all.map((x) => ({ text: `${on(x) ? '✓ ' : ''}${dayButton(x)}${full.has(x) ? ' ×' : ''}`, payload: cabinetPayload.closureDay(d.id, x) })));
  const nav: CabinetButton[] = [];
  if (page > 0) nav.push({ text: '‹ Раньше', payload: cabinetPayload.closureDays(d.id, page - 1) });
  if (shiftDate(today, (page + 1) * DAYS_PAGE) <= last) nav.push({ text: 'Позже ›', payload: cabinetPayload.closureDays(d.id, page + 1) });
  return [...rows, nav];
}

function untilRow(d: Closure, tours: readonly ClosureTour[], today: string): CabinetButton[][] {
  const season = seasonEndOf(selectedOf(d, tours), today);
  const ends = new Set<string>();
  for (let x = monthEnd(d.from ?? today); ends.size < 4 && x <= closureHorizon(today); x = monthEnd(shiftDate(x, 1))) ends.add(x);
  const b = (x: string, text: string): CabinetButton => ({ text: `${x === d.to ? '✓ ' : ''}${text}`, payload: cabinetPayload.closureUntil(d.id, x) });
  return [...(season ? [[b(season, `До конца сезона, ${dayWords(season)}`)]] : []), ...pairs([...ends].filter((x) => x !== season).map((x) => b(x, `До ${dayWords(x)}`)))];
}

/** Экран выбора: туры, режим, дни; всё выбрано — вопрос «Почему закрываете?». */
async function setupScreen(c: ClosureCtx, d: Closure, notice?: string | null, page = 0): Promise<CabinetScreen> {
  const today = todayOf(c);
  const tours = await loadClosureTours([c.partnerId], null, today);
  if (tours.length === 0) return noticeScreen(NO_TOURS);
  const sel = selectedOf(d, tours);
  const dates = datesOf(d);
  const ex = dates ? expandDates(dates, today) : null;
  const ready = ex?.ok === true && sel.length > 0;
  await armDates(c, d.id);
  const mode = (m: ClosureMode): CabinetButton => ({ text: `${d.mode === m ? '✓ ' : ''}${MODE_LABELS[m]}`, payload: cabinetPayload.closureMode(d.id, m) });
  const rows: CabinetButton[][] = [
    [{ text: `${d.scope === 'all' ? '✓ ' : ''}Все мои туры`, payload: cabinetPayload.closureAll(d.id) },
      { text: d.scope === 'selected' ? `✓ Выбранные · ${sel.length}` : 'Выбранные', payload: cabinetPayload.closureTours(d.id) }],
    [mode('day'), mode('period'), mode('weekly')],
  ];
  if (ready) rows.push(...CLOSURE_REASONS.map((r) => [{ text: r.label, payload: cabinetPayload.closureReason(d.id, r.id) }]));
  else if (d.mode === 'weekly') {
    rows.push(...pairs(WEEKDAY_SHORT.map((w, i) => ({ text: `${d.weekdays.includes(i + 1) ? '✓ ' : ''}${w}`, payload: cabinetPayload.closureWeekday(d.id, i + 1) })), 4));
    if (d.weekdays.length > 0) rows.push(...untilRow(d, tours, today));
  } else if (sel.length > 0) rows.push(...await dayRows(d, tours, page, today));
  if (ready && d.mode === 'weekly') rows.push([{ text: 'Изменить дни недели', payload: cabinetPayload.closureDays(d.id, 0) }]);
  rows.push([...calendarButton(c, 'Открыть календарь'), { text: 'Отмена', payload: cabinetPayload.closureCancel(d.id) }]);
  const scope = scopeWords(d.scope === 'all', sel.map((t) => t.title));
  const ask = sel.length === 0 ? 'Сначала отметьте хотя бы один тур.'
    : ready ? null
      : d.mode === 'weekly' ? (d.weekdays.length === 0 ? 'Нажмите дни недели.' : 'До какой даты повторять?')
        : d.mode === 'period' ? (d.from && !d.to ? `Первый день: ${dayWords(d.from)}. Теперь нажмите последний.` : 'Нажмите первый и последний день периода.')
          : 'Нажмите день.';
  return view([
    notice ? `<b>${escapeLine(notice)}</b>` : null,
    ready && dates ? `<b>Закрыть ${escapeLine(closureDatesWords(dates))} · ${escapeLine(scope)}</b>\n${d.scope === 'selected' && sel.length > 1 ? `${sel.map((t) => `«${escapeLine(t.title)}»`).join(', ')}\n` : ''}Почему закрываете?`
      : `<b>Закрыть даты</b>\nВыбрано: ${escapeLine(scope)}.`,
    ex && !ex.ok ? escapeLine(ex.why) : ask,
    ready ? 'Пока вы не выбрали причину, ничего не закрыто. Причину видите вы; турист видит только, что дата недоступна.'
      : c.channel === 'max' ? 'Можно написать текстом: «с 12 по 15 января» или «по субботам до 28 февраля». «×» — уже закрыто.' : '«×» — уже закрыто.',
  ], rows);
}

async function toursScreen(c: ClosureCtx, d: Closure, page: number, notice?: string): Promise<CabinetScreen> {
  const tours = await loadClosureTours([c.partnerId], null, todayOf(c));
  if (tours.length === 0) return noticeScreen(NO_TOURS);
  const at = Math.min(page, Math.ceil(tours.length / TOURS_PAGE) - 1);
  const rows = tours.slice(at * TOURS_PAGE, (at + 1) * TOURS_PAGE)
    .map((t) => [{ text: `${d.scope === 'selected' && d.tourIds.includes(t.id) ? '✓ ' : ''}${t.title}`.slice(0, 40), payload: cabinetPayload.closureTour(d.id, t.id) }]);
  const nav: CabinetButton[] = [];
  if (at > 0) nav.push({ text: '‹ Назад', payload: cabinetPayload.closureTours(d.id, at - 1) });
  if ((at + 1) * TOURS_PAGE < tours.length) nav.push({ text: 'Дальше ›', payload: cabinetPayload.closureTours(d.id, at + 1) });
  const n = selectedOf(d, tours).length;
  if (d.scope === 'selected' && n > 0) rows.push([{ text: `Готово: ${toursCount(n)}`, payload: cabinetPayload.closureDays(d.id, 0) }]);
  rows.push([{ text: 'Все мои туры', payload: cabinetPayload.closureAll(d.id) }]);
  return view([
    notice ? `<b>${escapeLine(notice)}</b>` : null, '<b>Какие туры закрыть</b>\nЗакрываются только выбранные туры. ✓ — тур выбран.',
  ], [...rows, nav]);
}

// ── Заявки на эти даты ───────────────────────────────────────────────────────

function conflictScreen(c: ClosureCtx, d: Closure, reason: ClosureReason, p: ClosurePreview, page = 0, notice?: string): CabinetScreen {
  const today = todayOf(c);
  const names = c.channel === 'max';
  const lines = p.items.map((i) => requestLine(i, today, names));
  const at = Math.min(page, Math.max(0, Math.ceil(lines.length / LIST_PAGE) - 1));
  const list = lines.slice(at * LIST_PAGE, (at + 1) * LIST_PAGE).map((l, i) =>
    `${at * LIST_PAGE + i + 1}. ${escapeLine(l.who)}, ${l.date === l.endDate ? dayWords(l.date) : `${dayWords(l.date)} – ${dayWords(l.endDate)}`}\n«${escapeLine(l.tour)}» — ${l.status}`);
  const nav: CabinetButton[] = [];
  if (at > 0) nav.push({ text: '‹ Назад', payload: cabinetPayload.closureRequests(d.id, at - 1) });
  if ((at + 1) * LIST_PAGE < lines.length) nav.push({ text: 'Дальше ›', payload: cabinetPayload.closureRequests(d.id, at + 1) });
  return view([
    notice ? `<b>${escapeLine(notice)}</b>` : null,
    `<b>${escapeLine(conflictTitle(p.items))}</b>\nЗакрываю ${escapeLine(closureDatesWords(specDates(p)))}, ${escapeLine(scopeWords(p.spec.tours === 'all', p.tours.map((t) => t.title)))}, причина «${reasonLabel(reason)}».`,
    list.join('\n'),
    names ? null : 'Имена туристов — в MAX и в кабинете на сайте.',
    'Закрытие остановит только новые заявки. Эти заявки не отменяются.',
  ], [
    nav,
    [{ text: 'Закрыть, заявки оставить мне', payload: cabinetPayload.closureKeep(d.id) }],
    lines.some((l) => l.move) ? [{ text: 'Закрыть и предложить перенос', payload: cabinetPayload.closureMove(d.id) }] : [],
    [{ text: 'Не закрывать', payload: cabinetPayload.closureCancel(d.id) }],
  ], names);
}
const specDates = (p: ClosurePreview): ClosureDates => p.spec;

/** Причина выбрана или нажато «Закрыть…»: сервис перечитывает заявки и сверяет с показанными. */
async function apply(c: ClosureCtx, d: Closure, reason: ClosureReason, seen: string, move: boolean): Promise<CabinetScreen> {
  const actor = actorOf(c);
  const today = todayOf(c);
  const dates = datesOf(d);
  if (d.status === 'draft' && !dates) return setupScreen(c, d, 'Сначала выберите даты.');
  const r = await applyClosure(actor, { id: d.id, spec: { ...specOf(d), ...(dates ?? {}) }, reason, seen }, today);
  switch (r.outcome) {
    case 'foreign': return noticeScreen('Среди выбранных есть тур не из вашего кабинета. Ничего не закрыто — выберите туры заново.');
    case 'refused': return d.status === 'draft' ? setupScreen(c, d, r.why) : noticeScreen(r.why);
    case 'changed': {
      if (!await markDraft(actor, d.id, reason, r.preview.mark)) return noticeScreen(GONE);
      // Заявок больше нет — причину нажмут ещё раз; есть — показан новый список.
      return r.preview.items.length === 0 ? setupScreen(c, d, CHANGED) : conflictScreen(c, d, reason, r.preview, 0, seen === 'none' ? undefined : CHANGED);
    }
    case 'closed': return closedScreen(c, r.id, r.reason, r.preview, move);
  }
}

const MOVES_SHOWN = 8;

function closedScreen(c: ClosureCtx, id: string, reason: ClosureReason, p: ClosurePreview, move: boolean): CabinetScreen {
  const today = todayOf(c);
  const lines = p.items.map((i) => requestLine(i, today, false));
  const waiting = lines.filter((l) => l.waiting);
  const moves = move ? [...new Map(lines.filter((l) => l.move).map((l) => [`${l.tourId}|${l.date}`, l])).values()] : [];
  const title = closedTitle(specDates(p), reason);
  const where = scopeWhere(p.spec.tours === 'all', p.tours.map((t) => t.title));
  return view([
    `<b>Готово. ${escapeLine(title)}</b>\nЗакрыто ${escapeLine(where)}.`,
    leftWords(lines) || null,
    moves.length > 0 ? `Туристам пока ничего не отправлено. Нажмите выезд, выберите 2–3 другие даты и проверьте сообщение.${moves.length > MOVES_SHOWN ? ` Показаны первые ${MOVES_SHOWN} из ${moves.length} — остальные в «Сегодня» и «Входящих».` : ''}` : null,
  ], [
    ...moves.slice(0, MOVES_SHOWN).map((l) => [{ text: `Перенос ${dayWords(l.date)} · ${l.tour}`.slice(0, 40), payload: cabinetPayload.rescheduleStart(l.tourId, l.date) }]),
    waiting.length > 0 ? [{ text: `Ответить на заявки ${requestDates(waiting)} · ${waiting.length}`.slice(0, 48), payload: cabinetPayload.inbox() }] : [],
    [{ text: reopenLabel(specDates(p)), payload: cabinetPayload.closureReopen(id) }],
    calendarButton(c, 'Календарь в приложении'),
  ]);
}

// ── Действующие закрытия ─────────────────────────────────────────────────────

const LIST_MAX = 8;

async function listScreen(c: ClosureCtx, notice?: string): Promise<CabinetScreen> {
  const today = todayOf(c);
  const list = (await listClosures([c.partnerId], today, closureHorizon(today))).slice(0, LIST_MAX + 1);
  const shown = list.slice(0, LIST_MAX);
  return view([
    notice ? `<b>${escapeLine(notice)}</b>` : null,
    '<b>Закрытые даты и причины</b>',
    shown.length === 0 ? 'Закрытых вами дат впереди нет.'
      : shown.map((x) => `• ${escapeLine(closureDatesWords(specOf(x)))} — ${reasonLabel(x.reason!).toLowerCase()} (${x.scope === 'all' ? 'все туры' : toursCount(x.activeTours.length)})`).join('\n'),
    list.length > LIST_MAX ? `Показаны ближайшие ${LIST_MAX}. Остальные — в календаре приложения.` : null,
  ], [
    ...shown.map((x) => [{ text: x.mode === 'weekly' ? `Открыть снова: ${x.weekdays.map((w) => WEEKDAY_SHORT[w - 1]!.toLowerCase()).join(', ')} до ${dayWords(specOf(x).to)}` : reopenLabel(specOf(x)), payload: cabinetPayload.closureReopen(x.id) }]),
    [{ text: 'Закрыть даты', payload: cabinetPayload.closureNew() }, ...calendarButton(c, 'Открыть календарь')],
  ]);
}

// ── Вход: нажатие и текст ────────────────────────────────────────────────────

/** Черновик из текста: «занят 9 января». Ничего не закрывает. */
async function fromText(c: ClosureCtx, text: string, d: Closure | null): Promise<CabinetScreen> {
  const today = todayOf(c);
  const parsed = parseBusyText(text, today);
  if (!parsed.ok) return d ? setupScreen(c, d, parsed.why) : noticeScreen(`${parsed.why} Ничего не закрыто.`);
  const v = parsed.value;
  const scope: DraftFields = d && !v.allTours ? {} : { scope: 'all', tourIds: [] };
  const fields: DraftFields = { ...scope, mode: v.mode, from: v.from, to: v.to, weekdays: v.weekdays };
  const next = d ? await updateDraft(actorOf(c), d, fields) : await createDraft(actorOf(c), fields);
  if (!next) return noticeScreen(GONE);
  if (v.mode !== 'weekly' || v.to) return setupScreen(c, next);
  const season = seasonEndOf(selectedOf(next, await loadClosureTours([c.partnerId], null, today)), today);
  return setupScreen(c, (season && season >= v.from ? await updateDraft(actorOf(c), next, { to: season }) : null) ?? next);
}

/** Команда «занят …» в личном диалоге MAX. null — не команда: сообщение идёт дальше. */
export async function busyCommandText(c: ClosureCtx, text: string): Promise<CabinetScreen | null> {
  if (!isBusyCommand(text)) return null;
  try {
    return await fromText(c, text, null);
  } catch (err) {
    logFail('команда «занят» из чата', err);
    return failedScreen(FAILED);
  }
}

/** Даты текстом для черновика, который их ждёт. */
export async function closureDatesText(c: ClosureCtx, id: string, text: string): Promise<CabinetScreen> {
  try {
    const d = await loadClosure(actorOf(c), id);
    return d?.status === 'draft' ? await fromText(c, text, d) : noticeScreen(GONE);
  } catch (err) {
    logFail('даты закрытия из чата', err);
    return failedScreen(FAILED);
  }
}

/** «Закрыть 09.01» в датах тура: тот же путь, что у календаря, — причина, заявки, закрытие. */
export async function closeTourDay(c: ClosureCtx, tourId: string, date: string): Promise<CabinetScreen> {
  if (!c.owner) return noticeScreen(CLOSURE_OWNER_ONLY);
  try {
    const today = todayOf(c);
    if (date < today) return noticeScreen(`${dayWords(date)}: дата прошла — ничего не изменил.`);
    if ((await loadClosureTours([c.partnerId], [tourId], today)).length === 0) return noticeScreen('Среди ваших туров этого нет. Ничего не изменено.');
    return await setupScreen(c, await createDraft(actorOf(c), { scope: 'selected', tourIds: [tourId], mode: 'day', from: date, to: date }));
  } catch (err) {
    logFail('закрытие даты тура из чата', err);
    return failedScreen(FAILED);
  }
}

export async function closurePress(press: ClosurePress, c: ClosureCtx): Promise<CabinetScreen> {
  if (!c.owner) return noticeScreen(CLOSURE_OWNER_ONLY);
  const actor = actorOf(c);
  const today = todayOf(c);
  try {
    if (press.kind === 'closure_new') {
      // Без туров черновик не заводится: выбирать нечего.
      if ((await loadClosureTours(actor.partnerIds, null, today)).length === 0) return noticeScreen(NO_TOURS);
      return await setupScreen(c, await createDraft(actor, {}));
    }
    if (press.kind === 'closure_list') return await listScreen(c);
    if (press.kind === 'closure_reopen') {
      const r = await reopenClosure(actor, press.id);
      return r.outcome === 'opened' ? await listScreen(c, reopenedWords(specOf(r.closure), r.stillClosed)) : noticeScreen('Это закрытие не найдено. Ничего не изменено.');
    }
    const d = await loadClosure(actor, press.id);
    if (!d) return noticeScreen(GONE);
    // Второе нажатие «Закрыть…» после закрытия отвечает тем же итогом.
    if ((press.kind === 'closure_keep' || press.kind === 'closure_move' || press.kind === 'closure_reason') && d.status === 'applied') {
      return await apply(c, d, d.reason!, d.seen ?? 'none', press.kind === 'closure_move');
    }
    if (press.kind === 'closure_cancel') {
      return await cancelClosureDraft(actor, d.id) ? noticeScreen('Хорошо, даты не закрыты.')
        : noticeScreen(d.status === 'applied' ? 'Эти даты уже закрыты. Открыть их снова можно в «Закрытых датах».' : 'Хорошо, даты не закрыты.');
    }
    if (d.status !== 'draft') return noticeScreen(GONE);
    const edit = async (f: DraftFields): Promise<CabinetScreen> => {
      const next = await updateDraft(actor, d, f);
      return next ? setupScreen(c, next) : noticeScreen(GONE);
    };
    switch (press.kind) {
      case 'closure_all': return await edit({ scope: 'all', tourIds: [] });
      case 'closure_tours': {
        const next = d.scope === 'selected' ? d : await updateDraft(actor, d, { scope: 'selected', tourIds: [] });
        return next ? await toursScreen(c, next, press.page) : noticeScreen(GONE);
      }
      case 'closure_tour': {
        const t = await toggleDraftTour(actor, d, press.tourId, today);
        if (t === 'foreign') return await toursScreen(c, d, 0, 'Среди ваших туров этого нет.');
        if (t === 'full') return await toursScreen(c, d, 0, TOO_MANY_TOURS);
        if (!t) return noticeScreen(GONE);
        const at = (await loadClosureTours(actor.partnerIds, null, today)).findIndex((x) => x.id === press.tourId);
        return await toursScreen(c, t, Math.max(0, Math.floor(at / TOURS_PAGE)));
      }
      case 'closure_mode': return await edit({ mode: press.mode, from: press.mode === 'weekly' ? today : null, to: null, weekdays: [] });
      // «Изменить дни недели» и «Готово» возвращают к выбору: у повтора дата конца спрашивается снова.
      case 'closure_days': return d.mode === 'weekly' && datesOf(d) ? await edit({ to: null }) : await setupScreen(c, d, null, press.page);
      case 'closure_day': {
        if (d.mode === 'weekly') return await setupScreen(c, d);
        if (d.mode === 'day') return await edit({ from: press.date, to: press.date });
        if (!d.from || d.to) return await edit({ from: press.date, to: null });
        return await edit(press.date < d.from ? { from: press.date, to: d.from } : { to: press.date });
      }
      case 'closure_weekday': {
        if (d.mode !== 'weekly') return await setupScreen(c, d);
        const w = d.weekdays.includes(press.weekday) ? d.weekdays.filter((x) => x !== press.weekday) : [...d.weekdays, press.weekday].sort((a, b) => a - b);
        return await edit({ weekdays: w, to: null });
      }
      case 'closure_until': return d.mode === 'weekly' ? await edit({ to: press.date }) : await setupScreen(c, d);
      case 'closure_reason': return await apply(c, d, press.reason, 'none', false);
      case 'closure_requests': case 'closure_keep': case 'closure_move': {
        if (!d.reason || !d.seen) return await setupScreen(c, d, 'Выбор изменился — выберите причину ещё раз.');
        if (press.kind !== 'closure_requests') return await apply(c, d, d.reason, d.seen, press.kind === 'closure_move');
        const p = await previewClosure(actor, { ...specOf(d), ...(datesOf(d) ?? {}) }, today);
        if (p.outcome !== 'ok') return await setupScreen(c, d, p.outcome === 'refused' ? p.why : null);
        if (p.preview.mark === d.seen) return conflictScreen(c, d, d.reason, p.preview, press.page);
        if (!await markDraft(actor, d.id, d.reason, p.preview.mark)) return noticeScreen(GONE);
        return p.preview.items.length === 0 ? await setupScreen(c, d, CHANGED) : conflictScreen(c, d, d.reason, p.preview, 0, CHANGED);
      }
    }
  } catch (err) {
    logFail(`нажатие ${press.kind}`, err);
    return failedScreen(FAILED);
  }
}
