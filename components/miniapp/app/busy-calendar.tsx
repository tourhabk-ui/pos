'use client';

/**
 * «Календарь занятости» в /m (#5013, раздел 4): туры → дни → причина → заявки
 * на эти даты → закрыто. До последнего нажатия ничего не закрывается. Выбор
 * живёт на экране: обрыв связи его не стирает и успехом не притворяется.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, MessageCircle } from 'lucide-react';
import { miniAppSource, startParamFromSearch } from '@/lib/miniapp/start-param';
import { dayWithWeekday, dayWords } from '@/lib/requests/reschedule/rules';
import {
  CLOSURE_REASONS, closedSummary, closureDatesWords, daysCount, dayView, expandDates, MODE_LABELS, toursCount, WEEKDAY_SHORT, weekdayOf,
  type ClosureDates, type ClosureMode, type ClosureReason, type MonthData,
} from '@/lib/tours/closures/rules';
import type { CalendarRole, CalendarView, ClosedView, ClosureRow, PreviewView, SpecInput } from '@/lib/tours/closures/screen-types';
import { CHANGED, closedTitle, conflictText, conflictTitle, reopenedWords, reopenLabel, scopeWords, type RequestLine } from '@/lib/tours/closures/views';
import { Alert, Screen, Skeleton } from './ui';
import { BotLink } from './links';
import { busyTroubleText, loadCalendar, loadWarnings, writeCalendar, type BusyTrouble } from './busy-calendar-api';
import { ensureSession, monthGrid, monthTitle, shiftMonth } from './partner-roles';

type Conflict = Pick<PreviewView, 'mark' | 'total' | 'items' | 'more'> & { page: number; changed: boolean };
type Done = { view: ClosedView; dates: ClosureDates; all: boolean; titles: string[]; move: boolean };
type Say = { kind: 'ok' | 'am'; text: string };

/** Номер закрытия: повтор того же нажатия приходит на сервер с тем же номером. */
function newId(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const datesOf = (c: ClosureRow): ClosureDates => ({ mode: c.mode, from: c.from, to: c.to, weekdays: c.weekdays });
const holds = (c: ClosureRow, date: string): boolean => c.from <= date && date <= c.to && (c.mode !== 'weekly' || c.weekdays.includes(weekdayOf(date)));

function BusyMonth({ month, today, data, trips, selected, chosen, busy, onMonth, onDay }: {
  month: string; today: string; data: MonthData; trips: readonly string[]; selected: readonly string[]; chosen: ReadonlySet<string>; busy: boolean;
  onMonth: (m: string) => void; onDay: (d: string) => void;
}) {
  return (
    <div className="vcal vbusy" data-busy-calendar>
      <div className="vcal-nav">
        <button type="button" aria-label="Предыдущий месяц" disabled={busy || month <= today.slice(0, 7)} onClick={() => onMonth(shiftMonth(month, -1))}><ChevronLeft size={22} aria-hidden /></button>
        <b aria-live="polite">{monthTitle(month)}</b>
        <button type="button" aria-label="Следующий месяц" disabled={busy || month >= shiftMonth(today.slice(0, 7), 12)} onClick={() => onMonth(shiftMonth(month, 1))}><ChevronRight size={22} aria-hidden /></button>
      </div>
      <div className="vcal-grid">
        {WEEKDAY_SHORT.map((w) => <span key={w} className="vcal-wd" aria-hidden>{w}</span>)}
        {monthGrid(month).map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const v = dayView(data, selected, d);
          const on = chosen.has(d);
          const past = d < today;
          const trip = trips.includes(d);
          const words = [dayWithWeekday(d), on ? 'выбрано' : '', v.state === 'open' ? 'открыт' : v.cell.replace('× ', 'закрыт, '),
            v.requests ? 'есть заявки' : '', trip ? 'ваш выезд' : '', v.warning ? 'предупреждение' : ''].filter(Boolean).join(', ');
          return (
            <button key={d} type="button" disabled={busy || past || selected.length === 0} aria-pressed={on} aria-label={words} data-date={d} data-state={v.state}
              className={`vcal-d${v.state === 'closed' ? ' s-closed' : v.state === 'part' ? ' s-part' : ''}${on ? ' on' : ''}${d === today ? ' td' : ''}`} onClick={() => onDay(d)}>
              <span>{Number(d.slice(8))}{on ? ' ✓' : ''}{v.warning ? ' !' : ''}</span>
              {v.cell && <small aria-hidden>{v.cell}</small>}
              {(v.requests || trip) && <small aria-hidden>{v.requests ? '· заявки' : '· выезд'}</small>}
            </button>
          );
        })}
      </div>
      <p className="vcal-legend"><span>✓ выбрано</span><span><i className="s-closed" aria-hidden />× закрыт, с причиной</span><span>часть закрыта — не у всех туров</span><span>· есть заявки</span><span>! предупреждение</span></p>
    </div>
  );
}

function Requests({ items }: { items: readonly RequestLine[] }) {
  return (
    <>
      {items.map((r, i) => (
        <div className="vdep" key={`${r.tourId}${r.date}${i}`} data-affected>
          <p className="vdep-h"><b>{r.who}</b><span>{r.date === r.endDate ? dayWords(r.date) : `${dayWords(r.date)} – ${dayWords(r.endDate)}`}</span></p>
          <p className="sm">{r.tour}<br />{r.status}</p>
        </div>
      ))}
    </>
  );
}

const TITLE = 'Календарь занятости';

export function BusyCalendarScreen({ role }: { role: CalendarRole }) {
  const home = `/m/cabinet/${role}`;
  const [view, setView] = useState<CalendarView | null>(null);
  const [warn, setWarn] = useState<{ month: string; data: MonthData['warnings']; unchecked: boolean } | null>(null);
  const [say, setSay] = useState<Say | null>(null);
  const [busy, setBusy] = useState(true);
  const [fromBot, setFromBot] = useState(false);
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<ClosureMode>('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [weekFrom, setWeekFrom] = useState<string | null>(null);
  const [weekTo, setWeekTo] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [reason, setReason] = useState<ClosureReason | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const inFlight = useRef(false);
  const attempt = useRef({ key: '', id: '' });

  const fail = useCallback((t: BusyTrouble): void => setSay({ kind: 'am', text: busyTroubleText(t) }), []);
  /** Одно действие за раз: второе нажатие, пока идёт первое, ничего не шлёт. */
  const run = useCallback(async <T,>(act: () => Promise<T>): Promise<T | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    try {
      return await act();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const warnSeq = useRef(0);
  const readMonth = useCallback(async (month: string | null): Promise<CalendarView | null> => {
    await ensureSession();
    const r = await loadCalendar(role, month);
    if (r.outcome !== 'ok') { fail(r); return null; }
    setView(r);
    const mine = ++warnSeq.current;
    setWarn(null);
    void loadWarnings(role, r.month).then((w) => {
      if (mine === warnSeq.current) setWarn(w.outcome === 'ok' ? { month: r.month, data: w.warnings, unchecked: w.unchecked } : { month: r.month, data: [], unchecked: true });
    });
    return r;
  }, [role, fail]);

  const open = useCallback(async (): Promise<void> => {
    const q = new URLSearchParams(window.location.search);
    const date = q.get('date');
    setFromBot(miniAppSource() !== null || startParamFromSearch(window.location.search) !== null);
    const v = await run(() => readMonth(date ? date.slice(0, 7) : null));
    if (!v) return;
    // Из «Заявок, ждущих ответа»: тур, дата и причина уже названы, закрывает всё равно человек.
    const tour = v.tours.find((t) => t.id === q.get('tour'));
    if (tour) { setAll(false); setPicked([tour.id]); }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= v.today) { setFrom(date); setTo(date); }
    const r = CLOSURE_REASONS.find((x) => x.id === q.get('reason'));
    if (r) setReason(r.id);
  }, [run, readMonth]);
  useEffect(() => { void open(); }, [open]);

  const tours = useMemo(() => view?.tours ?? [], [view]);
  const selected = useMemo(() => (all ? tours.map((t) => t.id) : tours.filter((t) => picked.includes(t.id)).map((t) => t.id)), [all, picked, tours]);
  const titles = tours.filter((t) => selected.includes(t.id)).map((t) => t.title);
  const scope = scopeWords(all, titles);
  const today = view?.today ?? '';
  /** Конец сезона известен, только когда он записан у каждого выбранного тура. */
  const seasonEnd = useMemo(() => {
    const ends = tours.filter((t) => selected.includes(t.id)).map((t) => t.lastStart);
    return ends.length > 0 && ends.every((e) => e !== null) ? (ends as string[]).reduce((a, b) => (a > b ? a : b)) : '';
  }, [tours, selected]);
  const dates: ClosureDates | null = useMemo(() => {
    if (mode === 'weekly') {
      const a = weekFrom ?? today;
      const b = weekTo ?? seasonEnd;
      return weekdays.length > 0 && a && b ? { mode, from: a, to: b, weekdays: [...weekdays].sort((x, y) => x - y) } : null;
    }
    return from ? { mode: mode === 'period' && to && to !== from ? 'period' : 'day', from, to: (mode === 'period' && to) || from, weekdays: [] } : null;
  }, [mode, from, to, weekdays, weekFrom, weekTo, today, seasonEnd]);
  const expanded = dates ? expandDates(dates, today) : null;
  const chosen = useMemo(() => new Set(expanded?.ok ? expanded.dates : []), [expanded]);
  const data: MonthData = { tours, closed: view?.closed ?? [], requests: view?.requests ?? [], warnings: warn && warn.month === view?.month ? warn.data : [] };
  /** Один выбранный день, который уже закрыт: его открывают, а не закрывают второй раз. */
  const oneDay = dates?.mode === 'day' && view && dates.from.slice(0, 7) === view.month ? dayView(data, selected, dates.from) : null;
  const waitLast = mode === 'period' && from !== '' && to === '';

  const touch = (): void => { setSay(null); setConflict(null); setAsked(false); };
  const pickMode = (m: ClosureMode): void => { touch(); setMode(m); if (m !== 'weekly' && !(m === 'period' && mode === 'day')) { setFrom(''); setTo(''); } else if (m === 'period') setTo(''); };
  const pickDay = (d: string): void => {
    touch();
    if (mode === 'weekly') {
      const w = weekdayOf(d);
      setWeekdays((x) => (x.includes(w) ? x.filter((y) => y !== w) : [...x, w]));
    } else if (mode === 'day') {
      setFrom(from === d ? '' : d);
      setTo('');
    } else if (!from || to) {
      setFrom(d);
      setTo('');
    } else if (d < from) {
      setTo(from);
      setFrom(d);
    } else setTo(d);
  };
  const clear = (): void => { touch(); setFrom(''); setTo(''); setWeekdays([]); setWeekFrom(null); setWeekTo(null); setReason(null); setDone(null); };

  const spec = (): SpecInput | null => (dates ? { tours: all ? 'all' : selected, mode: dates.mode, from: dates.from, to: dates.to, weekdays: [...dates.weekdays] } : null);

  const apply = async (seen: string, move: boolean): Promise<void> => {
    const s = spec();
    if (!s || !dates || !reason) return;
    const key = JSON.stringify([s, reason]);
    if (attempt.current.key !== key) attempt.current = { key, id: newId() };
    const r = await writeCalendar({ role, action: 'apply', id: attempt.current.id, reason, seen, ...s });
    if (r.outcome === 'closed') {
      attempt.current = { key: '', id: '' };
      setDone({ view: r, dates, all, titles, move });
      setConflict(null);
      setSay(null);
      window.scrollTo?.(0, 0);
      await readMonth(view?.month ?? null);
    } else if (r.outcome === 'changed') {
      if (r.total > 0) setConflict({ mark: r.mark, total: r.total, items: r.items, more: r.more, page: 0, changed: true });
      else { setConflict(null); setSay({ kind: 'am', text: CHANGED }); }
    } else if (r.outcome !== 'preview' && r.outcome !== 'opened') fail(r);
  };
  const check = (): Promise<unknown> => run(async () => {
    const s = spec();
    if (!s) return;
    setSay(null);
    const r = await writeCalendar({ role, action: 'preview', ...s });
    if (r.outcome === 'preview') {
      if (r.total === 0) { await apply(r.mark, false); return; }
      setConflict({ mark: r.mark, total: r.total, items: r.items, more: r.more, page: 0, changed: false });
      window.scrollTo?.(0, 0);
    } else if (r.outcome !== 'changed' && r.outcome !== 'closed' && r.outcome !== 'opened') fail(r);
  });
  const more = (): Promise<unknown> => run(async () => {
    const s = spec();
    if (!s || !conflict) return;
    const r = await writeCalendar({ role, action: 'preview', page: conflict.page + 1, ...s });
    if (r.outcome !== 'preview') { if (r.outcome !== 'changed' && r.outcome !== 'closed' && r.outcome !== 'opened') fail(r); return; }
    // Список сменился между страницами — показываем его сначала.
    if (r.mark !== conflict.mark) {
      const first = await writeCalendar({ role, action: 'preview', ...s });
      if (first.outcome === 'preview') setConflict({ mark: first.mark, total: first.total, items: first.items, more: first.more, page: 0, changed: true });
      return;
    }
    setConflict({ ...conflict, items: [...conflict.items, ...r.items], more: r.more, page: conflict.page + 1 });
  });
  const reopen = (id: string, d: ClosureDates): Promise<unknown> => run(async () => {
    const r = await writeCalendar({ role, action: 'reopen', id });
    if (r.outcome !== 'opened') { if (r.outcome !== 'preview' && r.outcome !== 'changed' && r.outcome !== 'closed') fail(r); return; }
    clear();
    await readMonth(view?.month ?? null);
    setSay({ kind: 'ok', text: reopenedWords(d, r.stillClosed) });
  });
  const openDay = (date: string, ids: string[]): Promise<unknown> => run(async () => {
    const r = await writeCalendar({ role, action: 'open_day', tours: ids, date });
    if (r.outcome !== 'opened') { if (r.outcome !== 'preview' && r.outcome !== 'changed' && r.outcome !== 'closed') fail(r); return; }
    clear();
    await readMonth(view?.month ?? null);
    setSay({ kind: 'ok', text: `${dayWords(date)} снова открыто для заявок.` });
  });

  const note = say && (say.kind === 'ok' ? <Alert kind="ok" title={say.text} /> : <p className="vnote" role="alert">{say.text}</p>);

  if (!view) {
    return (
      <Screen title={TITLE} back={home}>
        {busy ? <Skeleton label="Загружаю календарь…" height={360} bars={4} /> : (
          <>
            <Alert kind="am" title="Календарь не открылся" text={say?.text ?? busyTroubleText({ outcome: 'failed' })} />
            <button type="button" className="btn" onClick={() => void open()}><span>Попробовать ещё раз</span></button>
            <BotLink className="btn"><MessageCircle size={22} aria-hidden className="ic" /><span>Открыть чат бота</span></BotLink>
          </>
        )}
      </Screen>
    );
  }

  if (done) {
    const moves = [...new Map(done.view.items.filter((i) => i.move).map((i) => [`${i.tourId}_${i.date.replace(/-/g, '')}`, i])).entries()];
    const where = done.all ? 'Все мои туры.' : `${done.titles.length === 1 ? 'Тур' : 'Туры'}: ${done.titles.map((t) => `«${t}»`).join(', ')}.`;
    return (
      <Screen title={TITLE} back={home}>
        <Alert kind="ok" title={closedTitle(done.dates, done.view.reason)} text={`${where} ${done.view.left}`.trim()} />
        {done.move && moves.length > 0 && (
          <div className="card" data-moves>
            <h2>Предложить перенос</h2>
            <p className="sm">Туристам пока ничего не отправлено. Для каждого выезда выберите 2–3 другие даты и проверьте сообщение.</p>
            {moves.map(([key, i]) => <Link key={key} className="btn" href={`/m/cabinet/operator/move/${key}`}><span>{i.tour}<small>{dayWords(i.date)}</small></span><ChevronRight size={18} aria-hidden className="ic e" /></Link>)}
            {done.view.total > done.view.items.length && <p className="sm">Показаны первые {done.view.items.length} из {done.view.total}. Остальные — в чате бота, во «Входящих».</p>}
          </div>
        )}
        {done.view.waiting > 0 && (
          <BotLink className={done.move ? 'btn' : 'btn p'}><MessageCircle size={22} aria-hidden className="ic" /><span>Ответить на заявки {done.view.waitingDates} · {done.view.waiting}<small>откроется чат бота, «Входящие»</small></span></BotLink>
        )}
        {note}
        <button type="button" className="btn" disabled={busy} onClick={() => void reopen(done.view.id, done.dates)} data-reopen><span>{reopenLabel(done.dates)}</span></button>
        <button type="button" className="btn" disabled={busy} onClick={clear}><span>Вернуться в календарь</span></button>
      </Screen>
    );
  }

  if (conflict && dates && reason) {
    return (
      <Screen title={TITLE} back={home}>
        {conflict.changed && <p className="vnote" role="alert">{CHANGED}</p>}
        <Alert kind="am" title={conflictTitle(conflict.items)} text={`${conflictText(dates, reason)} Закрываются ${scope}.`} />
        <div className="card">
          <h2>Заявки на эти даты · {conflict.total}</h2>
          <Requests items={conflict.items} />
          {conflict.more && <button type="button" className="btn" disabled={busy} onClick={() => void more()}><span>Показать ещё</span></button>}
        </div>
        <h2 className="t">Что сделать с этими заявками?</h2>
        {note}
        <button type="button" className="btn p" disabled={busy} onClick={() => void run(() => apply(conflict.mark, false))} data-keep><span>Закрыть даты, заявки оставить<small>отвечу на каждую сам во «Входящих»</small></span></button>
        {view.owner && conflict.items.some((i) => i.move) && (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(() => apply(conflict.mark, true))} data-move><span>Закрыть даты и предложить перенос<small>туристы получат выбор других дат, как при переносе из-за погоды</small></span></button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={touch} data-not-close><span>Не закрывать</span></button>
      </Screen>
    );
  }

  const ready = expanded?.ok === true && !waitLast && selected.length > 0;
  const fullyClosed = oneDay?.state === 'closed';
  const showReason = ready && !fullyClosed && (mode !== 'weekly' || asked);
  const monthDays = monthGrid(view.month).filter((d): d is string => d !== null && d >= today);
  const summary = closedSummary(data, selected, monthDays);
  const covering = oneDay && dates ? view.closures.filter((c) => holds(c, dates.from) && c.tours.some((t) => selected.includes(t))) : [];
  const plain = oneDay && covering.length === 0 ? [...new Set(oneDay.closed.filter((c) => c.by === 'partner').flatMap((c) => c.tours))] : [];

  return (
    <Screen title={TITLE} back={home}>
      {fromBot && <p className="sm" data-from-bot>Открыт из чата бота, повторный вход не нужен.</p>}
      {tours.length === 0 ? (
        <div className="card"><h2>Туров пока нет</h2><p>Добавьте тур в чате бота или в кабинете — здесь появится календарь его дат.</p></div>
      ) : (
        <>
          <div className="vseg" role="group" aria-label="Какие туры">
            <button type="button" className={all ? 'on' : ''} aria-pressed={all} disabled={busy} onClick={() => { touch(); setAll(true); }}>Все мои туры</button>
            <button type="button" className={all ? '' : 'on'} aria-pressed={!all} disabled={busy} onClick={() => { touch(); setAll(false); }}>Выбранные{all ? '' : ` · ${selected.length}`}</button>
          </div>
          {!all && (
            <div className="card" data-tour-list>
              <p className="sm">Показаны и меняются только выбранные туры. ✓ — тур выбран.</p>
              {tours.map((t) => {
                const on = picked.includes(t.id);
                return (
                  <label key={t.id} className={`vopt${on ? ' on' : ''}`}>
                    <input type="checkbox" checked={on} disabled={busy} onChange={() => { touch(); setPicked(on ? picked.filter((x) => x !== t.id) : [...picked, t.id]); }} />
                    <span>{on ? '✓ ' : ''}{t.title}</span>
                  </label>
                );
              })}
              {selected.length === 0 && <p className="sm" role="status">Отметьте хотя бы один тур, чтобы продолжить.</p>}
            </div>
          )}
          {note}
          <div className="vseg" role="group" aria-label="Что закрыть">
            {(Object.keys(MODE_LABELS) as ClosureMode[]).map((m) => <button key={m} type="button" className={mode === m ? 'on' : ''} aria-pressed={mode === m} disabled={busy} onClick={() => pickMode(m)}>{MODE_LABELS[m]}</button>)}
          </div>
          {mode === 'period' && <p className="sm" aria-live="polite">{waitLast ? `Первый день: ${dayWords(from)}. Теперь нажмите последний.` : 'Нажмите первый и последний день периода.'}</p>}
          {mode === 'weekly' && (
            <div className="card" data-weekly>
              <h2>Повтор по дням недели</h2>
              <p className="sm">Например, выходные каждую неделю до конца сезона.</p>
              <div className="vweek" role="group" aria-label="Дни недели">
                {WEEKDAY_SHORT.map((w, i) => {
                  const on = weekdays.includes(i + 1);
                  return <button key={w} type="button" className={on ? 'on' : ''} aria-pressed={on} disabled={busy} onClick={() => { touch(); setWeekdays(on ? weekdays.filter((x) => x !== i + 1) : [...weekdays, i + 1]); }}>{w}{on ? ' ✓' : ''}</button>;
                })}
              </div>
              <div className="vrange">
                <label>С<input type="date" min={today} value={weekFrom ?? today} disabled={busy} onChange={(e) => { touch(); setWeekFrom(e.target.value); }} /></label>
                <label>По<input type="date" min={today} value={weekTo ?? seasonEnd} disabled={busy} onChange={(e) => { touch(); setWeekTo(e.target.value); }} /></label>
              </div>
              <p className="sm">{weekTo !== null ? '' : seasonEnd ? 'По — конец сезона туров. ' : 'Конец сезона у туров не записан: укажите дату «По». '}Туры: {scope}.</p>
            </div>
          )}
          <div className="card wide">
            <BusyMonth month={view.month} today={today} data={data} trips={view.trips} selected={selected} chosen={waitLast ? new Set([from]) : chosen} busy={busy}
              onMonth={(m) => { setSay(null); void run(() => readMonth(m)); }} onDay={pickDay} />
            {warn?.unchecked && <p className="sm">Предупреждения прочитаны не полностью: дни без «!» могут быть не проверены.</p>}
          </div>
          {expanded && !expanded.ok && <p className="vnote" role="alert">{expanded.why}</p>}
          {oneDay && dates && oneDay.state !== 'open' && (
            <div className="card" data-closed-day>
              <h2>{dayWords(dates.from)}: {oneDay.state === 'closed' ? 'закрыто' : 'закрыто у части туров'}</h2>
              {closedSummary(data, selected, [dates.from]).map((s) => <p key={s} style={{ marginBottom: 8 }}>{s}</p>)}
              {covering.map((c) => (
                <button key={c.id} type="button" className="btn" disabled={busy} onClick={() => void reopen(c.id, datesOf(c))} data-reopen>
                  <span>{reopenLabel(datesOf(c))}<small>{c.mode === 'weekly' ? `${closureDatesWords(datesOf(c))} · ` : ''}{c.all ? 'все туры' : toursCount(c.tours.length)}</small></span>
                </button>
              ))}
              {plain.length > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void openDay(dates.from, plain)}><span>Открыть {dayWords(dates.from)} снова</span></button>}
              {covering.length === 0 && plain.length === 0 && <p className="sm">Эту дату закрыл Ведар, здесь её не открыть. Вопрос можно задать в чате бота.</p>}
            </div>
          )}
          {ready && mode === 'weekly' && !asked && <button type="button" className="btn p" disabled={busy} onClick={() => setAsked(true)}><span>Дальше: причина закрытия</span></button>}
          {showReason && dates && expanded?.ok && (
            <>
              <div className="card" data-reason>
                <h2>Закрыть {closureDatesWords(dates)} · {scope}</h2>
                <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
                  <legend className="sm">Почему закрываете?</legend>
                  {CLOSURE_REASONS.map((r) => (
                    <label key={r.id} className={`vopt${reason === r.id ? ' on' : ''}`}>
                      <input type="radio" name="reason" value={r.id} checked={reason === r.id} disabled={busy} onChange={() => { setSay(null); setReason(r.id); }} />
                      <span>{r.label}<small>{r.hint}</small></span>
                    </label>
                  ))}
                </fieldset>
                <p className="sm" style={{ marginTop: 10 }}>Причину видите вы. Турист видит только, что дата недоступна, и может оставить заявку на другую дату.</p>
              </div>
              <button type="button" className="btn p" disabled={busy || !reason} onClick={() => void check()} data-close><span>{busy ? 'Проверяю заявки…' : `Закрыть ${daysCount(expanded.dates.length)}`}</span></button>
            </>
          )}
          {!dates && (
            <div className="card" data-summary>
              <h2>Закрытые даты и причины</h2>
              <p>{selected.length === 0 ? 'Выберите туры, чтобы увидеть их закрытые даты.' : summary.length > 0 ? summary.join(' · ') : 'В этом месяце закрытых дат нет.'}</p>
              <p className="sm" style={{ marginTop: 8 }}>Чтобы открыть дату снова, нажмите на неё в режиме «День». Можно и написать боту: «занят с 12 по 15 января» — бот попросит подтвердить.</p>
            </div>
          )}
        </>
      )}
      <Link className="btn" href={home}><span>Вернуться в кабинет</span></Link>
    </Screen>
  );
}
