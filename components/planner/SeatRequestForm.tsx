'use client';

/**
 * Запрос свободных мест у оператора из планера (решение владельца 29.09).
 *
 * Турист называет дату и число людей, оператор отвечает одним нажатием в
 * мессенджере; «Есть места» сразу заводит подтверждённую бронь. Ответ туристу
 * — туда, где ему удобно: после отправки форма показывает ссылки на ботов
 * Telegram и MAX (нажать «Старт» — и ответ придёт туда) и ссылку на страницу
 * статуса, которая работает всегда.
 *
 * WhatsApp и звонок: ответ придёт на страницу статуса, а оператор с
 * подтверждённой бронью свяжется по телефону. Писать туристу в WhatsApp
 * первыми мы не можем без утверждённых шаблонов Meta — это отдельное решение.
 * Для этих двух каналов ссылка на страницу статуса — ЕДИНСТВЕННЫЙ путь к
 * ответу, поэтому она копируется кнопкой и подписана как единственная.
 */

import { useModalDialog } from '@/hooks/use-modal-dialog';
import { useEffect, useRef, useState } from 'react';
import { Loader2, X, Send, MessageCircle, Phone, ExternalLink, Copy, Check } from 'lucide-react';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { agentReferralForBooking } from '@/lib/referral/agent-link';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { goToLeadLogin, takeLeadDraft } from '@/lib/leads/lead-draft';
import { LeadLoginHint } from '@/components/leads/LeadLoginHint';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { leadPhoneProblem } from '@/lib/leads/lead-phone';

type ReplyChannel = 'telegram' | 'max' | 'whatsapp' | 'phone';

const CHANNELS: { value: ReplyChannel; label: string }[] = [
  { value: 'max', label: 'MAX' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'phone', label: 'Звонок' },
];

/**
 * Ссылки на отправленные запросы, на этом устройстве. Сервер по совпадению
 * телефона ссылку не отдаёт (телефон — не секрет), поэтому автор возвращается
 * к своему запросу так: ключ у него на устройстве. Это удобство одного
 * зрителя, а не состояние платформы: без localStorage форма работает.
 */
const STORE_KEY = 'vedar_seat_requests_v1';

function loadSaved(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
  } catch { return {}; }
}

function saveLink(key: string, url: string): void {
  try {
    const all = loadSaved();
    all[key] = url;
    // Хранится не больше десяти последних: хранилище не бесконечно.
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 10))) delete all[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch { /* хранилище недоступно — не страшно */ }
}

interface Created {
  status_url: string;
  deadline_at: string;
  bot_links: { telegram: string; max: string };
}

export function SeatRequestForm({
  tour, defaultDate, defaultParticipants, onClose, source = 'planner', seasonWindow = null,
  maxParticipants = null, groupSizeUnlimited = false,
}: {
  tour: { id: string; title: string };
  defaultDate: string;
  defaultParticipants: number;
  /**
   * operator_tours.max_participants: больше людей одним запросом сервер не
   * примет (lib/seat-requests/service, `group_too_large`) — бронь после «Есть
   * места» упёрлась бы в тот же потолок. Не передано — прежние 100.
   */
  maxParticipants?: number | null;
  /** Группа тура не ограничена (1342): под полем — как заявить группу больше. */
  groupSizeUnlimited?: boolean;
  onClose: () => void;
  /** Откуда открыта форма — пишется в запрос (карточка тура или планер). */
  source?: 'planner' | 'tour_card';
  /** Сезон тура без календаря (lib/tours/request-window): границы даты. */
  seasonWindow?: { from: string; to: string } | null;
}) {
  const [date, setDate] = useState(defaultDate);
  // Строка, а не число: поле можно стереть и набрать заново; «пустое» не
  // превращается в 1 на лету (обзор 29.09).
  const [participants, setParticipants] = useState(String(Math.max(1, defaultParticipants)));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [channel, setChannel] = useState<ReplyChannel>('max');
  const [consent, setConsent] = useState(false);
  // Вернулись со входа — поля формы на месте (lib/leads/lead-draft).
  useEffect(() => {
    const d = takeLeadDraft(`seat:${tour.id}`);
    // Черновик у каждого тура свой: в планере окно одно на все туры страницы.
    if (!d) return;
    if (d.participants) setParticipants(d.participants);
    const picked = CHANNELS.find((c) => c.value === d.channel);
    if (picked) setChannel(picked.value);
    if (d.date) setDate(d.date);
    if (d.name) setName(d.name);
    if (d.phone) setPhone(d.phone);
  }, []);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingUrl, setExistingUrl] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Сегодня по Камчатке (UTC+12) — нижняя граница выбора даты.
  const [today] = useState(() => new Date(Date.now() + 12 * 3600 * 1000).toISOString().slice(0, 10));

  // Диалог — общим правилом слоёв (hooks/use-modal-dialog): фокус внутрь,
  // Escape закрывает (только верхнее окно, и не во время набора иероглифа),
  // Tab не уходит под затемнение, фокус возвращается на кнопку. Во время
  // отправки окно не закрывается: запрос уже уходит, а ссылка на ответ
  // появится только после — закрыв окно раньше, её не увидеть.
  useEffect(() => { sendingRef.current = sending; });
  useModalDialog(dialogRef, onClose, () => !sendingRef.current);

  // После отправки фокус остаётся на исчезнувшей кнопке: переводим его на окно,
  // чтобы скринридер прочёл заголовок и новое содержимое.
  useEffect(() => { if (created) dialogRef.current?.focus(); }, [created]);

  const count = Number(participants);
  const countCap = maxParticipants !== null && Number.isInteger(maxParticipants) && maxParticipants > 0
    ? Math.min(maxParticipants, 100)
    : 100;
  const countValid = Number.isInteger(count) && count >= 1 && count <= countCap;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setExistingUrl(null);
    if (!countValid) {
      setError(countCap === 1 ? 'Одним запросом — только 1 человек' : `Укажите число человек от 1 до ${countCap}`);
      return;
    }
    const phoneProblem = leadPhoneProblem(phone);
    if (phoneProblem) { setError(phoneProblem); return; }
    if (!consent) { setError('Нужно согласие на обработку персональных данных'); return; }
    setSending(true);
    try {
      const res = await fetch('/api/seat-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tour_id: tour.id, date, participants: count,
          tourist_name: name, tourist_phone: phone,
          reply_channel: channel, pd_consent: consent,
          referral_code: agentReferralForBooking(window.location.search, Date.now()) ?? undefined,
          source,
        }),
      });
      // Без входа заявку не отправить (слово владельца 14.12): введённое — в
      // черновик вкладки, на экран входа и обратно сюда.
      if (res.status === 401) { goToLeadLogin(`seat:${tour.id}`, { date, participants, channel, name, phone }); return; }
      const body = await res.json().catch(() => null) as
        | { success: true; data: Created }
        | { success: false; error?: string; reason?: string }
        | null;
      if (!res.ok || !body || !body.success) {
        setError((body && !body.success && body.error) || `Сервер ответил ${res.status}`);
        // Уже отправленный запрос: ссылка берётся с ЭТОГО устройства, а не из
        // ответа сервера (телефон — не секрет, ключ по нему не выдаётся).
        if (body && !body.success && (body.reason === 'duplicate' || body.reason === 'already_confirmed')) {
          setExistingUrl(loadSaved()[`${tour.id}:${date}`] ?? null);
        }
        return;
      }
      saveLink(`${tour.id}:${date}`, body.data.status_url);
      setCreated(body.data);
    } catch {
      setError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      setSending(false);
    }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Буфер недоступен — ссылка показана текстом ниже, её можно выделить.
      setError('Не удалось скопировать — выделите ссылку вручную.');
    }
  }

  const deadline = created
    ? new Date(created.deadline_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : '';
  const onlyLink = channel === 'whatsapp' || channel === 'phone';

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      role="presentation"
      onMouseDown={e => { if (e.target === e.currentTarget && !sending) onClose(); }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="seat-request-title"
        className="ds-card w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-t-lg sm:rounded-lg p-5 space-y-4 outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="seat-request-title" className="text-xl font-bold text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-playfair)' }}>
              Уточнить места у оператора
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">{tour.title}</p>
          </div>
          <button type="button" onClick={onClose} disabled={sending} aria-label="Закрыть" className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-40">
            <X className="w-5 h-5" />
          </button>
        </div>

        {created ? (
          <div className="space-y-3" aria-live="polite">
            <p className="text-sm text-[var(--text-primary)]">
              Запрос отправлен оператору. Ответ — до {deadline}. Если места есть, заявка подтвердится сразу{platformAcceptsPayments() ? ' и вы получите ссылку на оплату' : ', а оплату вы внесёте оператору напрямую'}.
            </p>
            {(channel === 'telegram' || channel === 'max') ? (
              <>
                <p className="text-sm text-[var(--text-secondary)]">
                  Чтобы ответ пришёл в {channel === 'max' ? 'MAX' : 'Telegram'}, откройте бота и нажмите «Старт»:
                </p>
                <a
                  href={channel === 'max' ? created.bot_links.max : created.bot_links.telegram}
                  target="_blank" rel="noopener noreferrer"
                  className="ds-btn ds-btn-primary w-full inline-flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4" />
                  Получать ответ в {channel === 'max' ? 'MAX' : 'Telegram'}
                </a>
              </>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">
                {channel === 'whatsapp'
                  ? 'Писать в WhatsApp первыми мы пока не можем: ответ появится на странице запроса, а при подтверждении оператор свяжется по телефону.'
                  : 'Ответ появится на странице запроса; при подтверждении оператор позвонит.'}
              </p>
            )}
            <div className="space-y-1.5">
              {onlyLink && (
                <p className="text-sm font-semibold text-[var(--warning)]">
                  Сохраните ссылку — это единственный способ увидеть ответ.
                </p>
              )}
              <input readOnly value={created.status_url} onFocus={e => e.currentTarget.select()} className="ds-input w-full text-xs font-mono" aria-label="Ссылка на страницу запроса" />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => copyLink(created.status_url)} className="ds-btn ds-btn-secondary inline-flex items-center justify-center gap-1.5">
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Скопировано' : 'Скопировать'}
                </button>
                <a href={created.status_url} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-secondary inline-flex items-center justify-center gap-1.5">
                  <ExternalLink className="w-4 h-4" />
                  Открыть
                </a>
              </div>
              {error && <p className="text-xs text-[var(--danger)]" role="alert">{error}</p>}
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="ds-label">Дата</span>
                <input type="date" required min={seasonWindow && seasonWindow.from > today ? seasonWindow.from : today} max={seasonWindow?.to} value={date} onChange={e => setDate(e.target.value)} className="ds-input w-full" />
              </label>
              <label className="block">
                <span className="ds-label">Человек</span>
                <input type="number" inputMode="numeric" required min={1} max={countCap} value={participants}
                       aria-describedby={groupSizeUnlimited ? 'seat-request-participants-more' : undefined}
                       onChange={e => setParticipants(e.target.value)} className="ds-input w-full" />
              </label>
            </div>
            {groupSizeUnlimited && (
              <p id="seat-request-participants-more" className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Группа не ограничена, но одним запросом — до {countCap} человек. Больше — оставьте обычную заявку и напишите о группе в пожеланиях, оператор соберёт её.
              </p>
            )}
            <label className="block">
              <span className="ds-label">Имя</span>
              <input required minLength={2} maxLength={255} value={name} onChange={e => setName(e.target.value)} className="ds-input w-full" autoComplete="name" />
            </label>
            <div>
              <label htmlFor="seat-request-phone" className="ds-label">Телефон</label>
              <PhoneInput id="seat-request-phone" required type="tel" inputMode="tel" minLength={10} maxLength={30} value={phone} onChange={e => setPhone(e.target.value)} className="ds-input w-full" autoComplete="tel" placeholder="+7 900 000-00-00" />
            </div>
            <fieldset>
              <legend className="ds-label">Где получить ответ</legend>
              <div className="grid grid-cols-4 gap-1.5 mt-1">
                {CHANNELS.map(c => (
                  <button key={c.value} type="button" onClick={() => setChannel(c.value)}
                          aria-pressed={channel === c.value}
                          className={`text-xs py-2 rounded-md border transition-all duration-200 inline-flex items-center justify-center gap-1 ${
                            channel === c.value
                              ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-hover)]'
                              : 'border-[var(--border)] text-[var(--text-secondary)]'}`}>
                    {c.value === 'phone' ? <Phone className="w-3 h-3" /> : <MessageCircle className="w-3 h-3" />}
                    {c.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <PdConsentCheckbox checked={consent} onChange={setConsent} />
            {error && (
              <div className="text-sm text-[var(--danger)] space-y-1" role="alert">
                <p>{error}</p>
                {existingUrl ? (
                  <a href={existingUrl} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)] hover:underline">
                    Открыть отправленный запрос
                  </a>
                ) : null}
              </div>
            )}
            <LeadLoginHint door="login" />
            <button type="submit" disabled={sending} className="ds-btn ds-btn-primary w-full inline-flex items-center justify-center gap-2">
              {sending && <Loader2 className="w-4 h-4 animate-spin" />}
              Отправить запрос оператору
            </button>
            <p className="text-xs text-[var(--text-muted)]">
              Оператор ответит в течение 2 часов. Если места есть — заявка подтверждается сразу, оплата после подтверждения.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
