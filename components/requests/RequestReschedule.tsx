'use client';

/**
 * «Предложение перенести выезд» на странице заявки (#5013): те же слова и
 * даты, что в сообщении туристу. Выбор — заявка, не бронь: дату подтверждает
 * организатор. Не прочиталось — так и сказано, а не «предложения нет».
 */
import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';

interface Offer { paragraphs: string[]; dates: Array<{ date: string; label: string; warning: boolean }>; open: boolean; result: string | null }
interface Reply { success: boolean; error?: string; data?: { offer: Offer | null; text: string | null } }

const OFFLINE = 'Нет связи с сервером. Попробуйте ещё раз.';

async function ask(key: string, answer?: string): Promise<Reply> {
  try {
    const res = await fetch('/api/requests/reschedule', {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(answer ? { key, answer } : { key }),
    });
    return (await res.json().catch(() => null)) as Reply | null ?? { success: false, error: `Сервер ответил ${res.status}` };
  } catch {
    return { success: false, error: OFFLINE };
  }
}

export function RequestReschedule({ requestKey }: { requestKey: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void ask(requestKey).then((r) => {
      if (!live) return;
      if (r.success) setOffer(r.data?.offer ?? null);
      else setNote({ text: r.error ?? 'Предложение о переносе не прочиталось.', bad: true });
    });
    return () => { live = false; };
  }, [requestKey]);

  const answer = async (value: string): Promise<void> => {
    setBusy(true);
    const r = await ask(requestKey, value);
    if (r.success) {
      setOffer(r.data?.offer ?? null);
      setNote(r.data?.text ? { text: r.data.text, bad: false } : null);
    } else setNote({ text: r.error ?? 'Ответ не записан.', bad: true });
    setBusy(false);
  };

  if (!offer) return note ? <p className="text-sm text-[var(--danger)]" role="alert">{note.text}</p> : null;
  return (
    <section className="ds-card p-6 space-y-4" data-request-reschedule>
      <h2 className="ds-h2 flex items-start gap-2">
        <CalendarClock className="w-5 h-5 mt-1 shrink-0 text-[var(--accent)]" aria-hidden /> Предложение перенести выезд
      </h2>
      {offer.paragraphs.map((p) => <p key={p} className="text-sm text-[var(--text-primary)]">{p}</p>)}
      {offer.open && (
        <div className="space-y-2">
          {offer.dates.map((d) => (
            <button key={d.date} type="button" disabled={busy} onClick={() => void answer(d.date)} className="ds-btn ds-btn-primary w-full min-h-[44px]">
              {d.label}{d.warning ? ' — день под предупреждением' : ''}
            </button>
          ))}
          <button type="button" disabled={busy} onClick={() => void answer('cannot')} className="ds-btn ds-btn-secondary w-full min-h-[44px]">Не смогу в эти даты</button>
        </div>
      )}
      {(note?.text ?? offer.result) && (
        <p role="status" className={`text-sm ${note?.bad ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'}`}>{note?.text ?? offer.result}</p>
      )}
    </section>
  );
}
