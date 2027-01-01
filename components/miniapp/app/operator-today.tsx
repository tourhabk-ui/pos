'use client';

/**
 * «Сегодня у оператора» (#5013): предупреждения на выезды, сами выезды и
 * заявки «перенос». Числа людей нет. Обстановка не прочиталась — сказано
 * словами, а не показано «спокойно».
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import type { RequestView, TodayView } from '@/lib/requests/reschedule/screen-types';
import { Alert, Skeleton } from './ui';
import { BotLink, ExtLink } from './links';
import { loadToday, troubleText, writeMove, type Trouble } from './reschedule-api';

const MOVE = '/m/cabinet/operator/move/';

/** «Подтвердить 6 января»: предупреждение на новую дату подтверждают вторым нажатием. */
export function ConfirmMove({ id, label, onDone }: { id: string; label: string; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState<{ title: string; lines: string[]; note: string; confirm: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const press = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await writeMove({ action: 'confirm', request: id, ...(warned ? { despite: true } : {}) });
    if (r.outcome === 'confirmed') onDone(r.text);
    else if (r.outcome === 'warned') setWarned(r.warned);
    else if (r.outcome !== 'ok' && r.outcome !== 'cancelled') setError(troubleText(r));
    setBusy(false);
  };
  return (
    <>
      {warned && <Alert kind="am" title={warned.title} text={warned.lines.join(' ')} source={warned.note} />}
      <button type="button" className="btn p" disabled={busy} onClick={() => void press()} data-confirm-move><span>{warned ? warned.confirm : label}</span></button>
      {error && <p className="sm" role="alert">{error}</p>}
    </>
  );
}

function MoveRequest({ r, onDone }: { r: RequestView; onDone: (text: string) => void }) {
  return (
    <div className="card" data-move-request>
      <h2>{r.title}</h2>
      <p><b>{r.name ?? 'Турист'}</b> {r.answer}</p>
      <p className="sm">{r.tour} · {r.was}. {r.answeredAt}.</p>
      {r.warnings.map((w) => <p key={w} className="sm">{w}</p>)}
      <p className="sm">{r.note}</p>
      {r.confirm && <ConfirmMove id={r.id} label={r.confirm} onDone={onDone} />}
      {r.own ? (
        <>
          <Link className="btn" href={`${MOVE}other-${r.id}`}><span>{r.confirm ? 'Другая дата' : 'Предложить другие даты'}</span></Link>
          <BotLink className="btn"><span>Написать<small>в чате бота, в карточке заявки</small></span></BotLink>
        </>
      ) : <p className="sm">Отвечает на заявку владелец кабинета.</p>}
    </div>
  );
}

export function OperatorToday({ onWarned }: { onWarned?: (warned: boolean) => void }) {
  const [view, setView] = useState<TodayView | Trouble | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const v = await loadToday();
    setView(v);
    onWarned?.(v.outcome === 'ok' && v.owner && v.days.some((d) => d.departures.some((x) => x.warned)));
  }, [onWarned]);
  useEffect(() => { void reload(); }, [reload]);

  if (!view) return <Skeleton label="Проверяю обстановку на выезды…" height={180} bars={3} />;
  if (view.outcome !== 'ok') {
    return <Alert kind="am" title="Выезды не прочитались" text={view.outcome === 'failed' ? 'Обстановка не прочиталась, это не „спокойно“. Обновите экран через минуту.' : troubleText(view)} />;
  }
  const first = view.days.flatMap((d) => d.departures).find((d) => d.warned && !d.offerId)?.key;
  return (
    <div data-operator-today>
      {view.warnings.map((w) => (
        <Alert key={w.title + w.source} kind={w.level === 'red' ? 'rd' : 'am'} title={w.title} text={w.text}
          source={<>{w.source}{w.url && <> <ExtLink href={w.url}>Открыть источник</ExtLink></>}</>} />
      ))}
      {done && <Alert kind="in" title="Дата подтверждена" text={done} />}
      {view.requestsFailed && <Alert kind="am" title="Заявки на перенос не прочитались" text="Это не значит, что их нет. Обновите экран через минуту." />}
      {view.requests.map((r) => <MoveRequest key={r.id} r={r} onDone={(t) => { setDone(t); void reload(); }} />)}
      {view.days.filter((d) => !d.today || d.departures.length > 0).map((d) => (
        <div className="card" key={d.title} data-day={d.today ? 'today' : 'tomorrow'}>
          <h2>{d.title}</h2>
          {d.departures.length === 0 && <p className="sm">Выездов и заявок нет.</p>}
          {d.departures.map((t) => (
            <div key={t.key} className="vdep" data-departure={t.key}>
              <p className="vdep-h"><b>{t.title}</b><span>{t.state}</span></p>
              <p className="sm">{t.line}</p>
              {view.owner && t.offerId && <Link className="btn" href={MOVE + t.offerId}><span>Ответы туристов</span></Link>}
              {view.owner && t.warned && (
                <Link className={t.key === first ? 'btn p' : 'btn'} href={MOVE + t.key} data-move>
                  <CalendarClock size={22} aria-hidden className="ic" />
                  <span>Перенести выезд{t.key === first && <small>предложить туристам 2–3 другие даты</small>}</span>
                </Link>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
