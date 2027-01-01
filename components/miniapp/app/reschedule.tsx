'use client';

/**
 * «Перенос выезда» в /m (#5013): даты → проверка → отправлено. Ничего не
 * закрывается и не отправляется до «Отправить туристам». Выбор дат живёт на
 * экране: обрыв связи его не стирает и успехом не притворяется.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MoveView, MoveWriteInput } from '@/lib/requests/reschedule/screen-types';
import type { DayBlock } from '@/lib/requests/reschedule/rules';
import { ALT_DATES_MAX, ALT_DATES_MIN, daysList, DAY_BLOCK_WORDS, dayWithWeekday, dayWords, TOO_MANY_DATES, toggleDate } from '@/lib/requests/reschedule/rules';
import { Alert, Screen, Skeleton } from './ui';
import { ConfirmMove } from './operator-today';
import { ensureSession, monthGrid, monthTitle, shiftMonth } from './partner-roles';
import { loadMove, troubleText, writeMove, type Trouble, type WriteReply } from './reschedule-api';

const TODAY_HREF = '/m/cabinet/operator';
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
type Dates = Extract<MoveView, { step: 'dates' }>;

/** Ключ адреса: «12_20270102» — выезд, «other-<номер>» — одна заявка «перенос», иначе — номер предложения. */
export function startOf(key: string): MoveWriteInput | { action: 'read'; offer: string } {
  const dep = /^(\d{1,18})_(\d{4})(\d{2})(\d{2})$/.exec(key);
  if (dep) return { action: 'start', tour: dep[1]!, date: `${dep[2]}-${dep[3]}-${dep[4]}` };
  return key.startsWith('other-') ? { action: 'other', request: key.slice(6) } : { action: 'read', offer: key };
}

function Steps({ at }: { at: 2 | 3 }) {
  return (
    <ol className="vsteps" aria-label="Шаги переноса">
      {['Выезд', 'Даты', 'Проверка'].map((t, i) => (
        <li key={t} className={i + 1 === at ? 'on' : ''} aria-current={i + 1 === at ? 'step' : undefined}>{i + 1} {t}</li>
      ))}
    </ol>
  );
}

export function PickCalendar({ view, chosen, busy, onMonth, onPick }: {
  view: Dates; chosen: readonly string[]; busy: boolean; onMonth: (m: string) => void; onPick: (date: string, block: DayBlock | null) => void;
}) {
  const by = useMemo(() => new Map(view.days.map((d) => [d.date, d])), [view.days]);
  return (
    <div className="vcal" data-pick-calendar>
      <div className="vcal-nav">
        <button type="button" aria-label="Предыдущий месяц" disabled={busy || view.month <= view.today.slice(0, 7)} onClick={() => onMonth(shiftMonth(view.month, -1))}><ChevronLeft size={22} aria-hidden /></button>
        <b aria-live="polite">{monthTitle(view.month)}</b>
        <button type="button" aria-label="Следующий месяц" disabled={busy} onClick={() => onMonth(shiftMonth(view.month, 1))}><ChevronRight size={22} aria-hidden /></button>
      </div>
      <div className="vcal-grid">
        {WD.map((w) => <span key={w} className="vcal-wd" aria-hidden>{w}</span>)}
        {monthGrid(view.month).map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const day = by.get(d);
          const on = chosen.includes(d);
          const block = day ? day.block : 'past';
          const mark = on ? '✓' : block === 'original' ? 'перенос' : block === 'closed' || block === 'closed_by_vedar' ? '×' : '';
          const signs = `${day?.warning && block !== 'original' ? '!' : ''}${day?.requests && block !== 'original' ? '·' : ''}`;
          const words = [dayWithWeekday(d), on ? 'выбрано' : '', block ? DAY_BLOCK_WORDS[block] : '', day?.warning ? 'день под предупреждением' : '',
            day?.unchecked ? 'обстановка не проверена' : '', day?.requests ? 'есть заявки' : ''].filter(Boolean).join(', ');
          return (
            <button key={d} type="button" disabled={busy || block === 'past'} aria-pressed={on} aria-disabled={block !== null}
              aria-label={words} data-date={d} className={`vcal-d${on ? ' s-pick' : ''}${block === 'closed' || block === 'closed_by_vedar' ? ' s-closed' : block ? ' s-off' : ''}`}
              onClick={() => onPick(d, block)}>
              <span>{Number(d.slice(8))}</span>
              <small aria-hidden>{mark}{signs}</small>
            </button>
          );
        })}
      </div>
      <p className="vcal-legend"><span>✓ выбрано</span><span>× закрыт вами</span><span>! предупреждение</span><span>· есть заявки</span></p>
    </div>
  );
}

export function MoveScreen({ moveKey }: { moveKey: string }) {
  const router = useRouter();
  const [view, setView] = useState<MoveView | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const inFlight = useRef(false);

  const take = useCallback((r: WriteReply): void => {
    if (r.outcome === 'ok') {
      setView(r);
      setTrouble(null);
      if (r.step === 'dates') setChosen(r.chosen);
    } else if (r.outcome !== 'cancelled' && r.outcome !== 'confirmed' && r.outcome !== 'warned') setTrouble(troubleText(r as Trouble));
  }, []);

  /** Одно действие за раз: второе нажатие, пока идёт первое, ничего не шлёт. */
  const run = useCallback(async (act: () => Promise<WriteReply>): Promise<WriteReply | null> => {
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

  const open = useCallback(async () => {
    const s = startOf(moveKey);
    const r = await run(async () => {
      await ensureSession();
      return s.action === 'read' ? loadMove(s.offer) : writeMove(s);
    });
    if (r) take(r);
  }, [moveKey, run, take]);
  useEffect(() => { void open(); }, [open]);

  const offerId = view?.offer.id ?? '';
  const month = async (m: string): Promise<void> => {
    const r = await run(() => loadMove(offerId, m));
    if (!r) return;
    // Месяц сменился — выбранное на экране остаётся.
    if (r.outcome === 'ok' && r.step === 'dates') { setView(r); setTrouble(null); } else take(r);
  };
  const pick = (d: string, block: DayBlock | null): void => {
    if (block) { setTrouble(`${dayWords(d)} предложить нельзя: ${DAY_BLOCK_WORDS[block]}.`); return; }
    const t = toggleDate(chosen, d);
    setTrouble(t.full ? TOO_MANY_DATES : null);
    setChosen(t.dates);
  };
  const act = async (body: MoveWriteInput): Promise<void> => {
    const r = await run(() => writeMove(body));
    if (!r) return;
    if (r.outcome === 'cancelled') { router.push(TODAY_HREF); return; }
    take(r);
    if (r.outcome === 'ok' && r.step === 'sent') window.history.replaceState(window.history.state, '', `${TODAY_HREF}/move/${r.offer.id}`);
    if (r.outcome === 'ok') window.scrollTo?.(0, 0);
  };
  const back = async (): Promise<void> => {
    const r = await run(() => loadMove(offerId));
    if (r) take(r);
  };

  const note = trouble && <p className="vnote" role="alert">{trouble}</p>;
  const head = view && (
    <div className="card"><p className="vtour">{view.offer.title}</p><p className="sm">{view.offer.head}</p></div>
  );
  return (
    <Screen title="Перенос выезда" back={TODAY_HREF}>
      {!view && busy && <Skeleton label="Загружаю даты и обстановку…" height={320} bars={4} />}
      {!view && !busy && (
        <>
          <Alert kind="am" title="Перенос не открылся" text={trouble ?? troubleText({ outcome: 'failed' })} />
          <button type="button" className="btn" onClick={() => void open()}><span>Попробовать ещё раз</span></button>
          <Link className="btn" href={TODAY_HREF}><span>Вернуться в «Сегодня»</span></Link>
        </>
      )}
      {view?.step === 'dates' && (
        <>
          <Steps at={2} />
          {head}
          <div className="card wide">
            <h2>Выберите 2–3 другие даты</h2>
            <p className="sm" aria-live="polite">
              {chosen.length > 0 ? `Выбрано ${chosen.length} из ${ALT_DATES_MAX}: ${daysList(chosen)}.` : 'Пока ничего не выбрано.'} «!» — день под предупреждением, его можно выбрать, но турист увидит пометку.
            </p>
            <PickCalendar view={view} chosen={chosen} busy={busy} onMonth={(m) => void month(m)} onPick={pick} />
          </div>
          {note}
          <button type="button" className="btn p" disabled={busy || chosen.length < ALT_DATES_MIN} onClick={() => void act({ action: 'dates', offer: offerId, dates: chosen })}><span>Дальше: проверить сообщение</span></button>
          <button type="button" className="btn" disabled={busy} onClick={() => void act({ action: 'cancel', offer: offerId })}><span>Отмена</span></button>
        </>
      )}
      {view?.step === 'review' && (
        <>
          <Steps at={3} />
          <div className="card">
            <h2>Что произойдёт</h2>
            <dl className="vwhat">{view.review.happens.map((h) => <div key={h.label}><dt>{h.label}</dt><dd>{h.text}</dd></div>)}</dl>
          </div>
          <div className="card">
            <h2>Так увидят туристы</h2>
            <div className="vmsg">
              <p><b>{view.review.previewTitle}</b></p>
              {view.review.preview.map((p) => <p key={p}>{p}</p>)}
              <ul>{view.review.previewButtons.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          </div>
          {view.review.withoutMax.length > 0 && <Alert kind="am" title="Не все получат сообщение в MAX" text={view.review.withoutMax.join(' ')} />}
          <p className="sm">{view.review.kept}</p>
          {note}
          <button type="button" className="btn p" disabled={busy} onClick={() => void act({ action: 'send', offer: offerId })} data-send><span>Отправить туристам</span></button>
          <button type="button" className="btn" disabled={busy} onClick={() => void back()}><span>Изменить даты</span></button>
        </>
      )}
      {view?.step === 'sent' && (
        <>
          <Alert kind={view.sent.ok ? 'in' : 'am'} title={view.sent.title} text={view.sent.text} />
          {view.sent.undelivered.length > 0 && <div className="card"><h2>Кому не доставлено</h2>{view.sent.undelivered.map((u) => <p key={u}>{u}</p>)}</div>}
          <div className="card">
            <h2>Ответы туристов</h2>
            {view.recipients.map((r, i) => (
              <div className="vdep" key={`${r.name}${i}`} data-recipient>
                <p className="vdep-h"><b>{r.name}</b><span>{r.state}</span></p>
                <p className="sm">{view.offer.title} · {r.was}</p>
                {r.requestId && r.confirm && <ConfirmMove id={r.requestId} label={r.confirm} onDone={() => void back()} />}
                {r.requestId && <Link className="btn" href={`${TODAY_HREF}/move/other-${r.requestId}`}><span>{r.confirm ? 'Другая дата' : 'Предложить другие даты'}</span></Link>}
              </div>
            ))}
          </div>
          {view.sent.closed && <div className="card"><h2>{dayWords(view.offer.date)}</h2><p>× {view.sent.closed.replace(/^[^:]*:\s*з/, 'З')}</p></div>}
          {note}
          <button type="button" className="btn" disabled={busy} onClick={() => void back()}><span>Обновить ответы</span></button>
          <Link className="btn p" href={TODAY_HREF}><span>Вернуться в «Сегодня»</span></Link>
        </>
      )}
    </Screen>
  );
}
