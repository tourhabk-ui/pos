'use client';

import { useModalDialog } from '@/hooks/use-modal-dialog';
import { useState, useRef } from 'react';
import useSWR from 'swr';
import { formatDateOnly } from '@/lib/dates/date-only';
import {
  ArrowLeft, CheckCircle, XCircle, Award, UserX,
  Phone, Mail, Calendar, Users, Wallet, AlertTriangle,
} from 'lucide-react';
import Link from 'next/link';
import GuideAssign from './_GuideAssign';
import DirectPayments from './_DirectPayments';
import { isManagerSeat, useOperatorSeat } from '@/components/operator/use-operator-seat';
import { alreadyInStatusText } from '@/lib/bookings/owner-status-words';
import { bookingDates } from '@/lib/tours/trip-days';

interface BookingDetail {
  id: string;
  operator_tour_id: string;
  tour_title: string;
  location_name: string | null;
  tour_base_price: string | null;
  tourist_name: string | null;
  tourist_email: string | null;
  tourist_phone: string | null;
  booking_date: string;
  duration_days?: number | null;
  participants: number;
  base_total_price: string | null;
  final_price: string | null;
  currency: string;
  payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
  booking_status: 'new' | 'pending_payment' | 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  special_requests: string | null;
  notes: string | null;
  cancellation_reason: string | null;
  weather_alert_triggered: boolean;
  created_via: string | null;
  created_at: string;
  updated_at: string;
  /** Назначенный гид (миграция 1018); NULL — не назначен. */
  guide_partner_id: string | null;
  guide_name: string | null;
}

const fetcher = (url: string) => fetch(url).then(r => r.json());

const RUB = (v: string | number | null | undefined) =>
  v == null ? '—' : Number(v).toLocaleString('ru-RU') + ' ₽';

const STATUS_LABEL: Record<string, string> = {
  new: 'Новая', pending_payment: 'Ждёт оплаты', confirmed: 'Подтверждена',
  cancelled: 'Отменена', completed: 'Завершена', no_show: 'Не явился',
};
const STATUS_STYLE: Record<string, string> = {
  new:       'bg-[var(--warning)]/10  text-[var(--warning)]',
  confirmed: 'bg-[var(--success)]/10 text-[var(--success)]',
  cancelled: 'bg-[var(--danger)]/10  text-[var(--danger)]',
  completed: 'bg-[var(--ocean)]/10   text-[var(--ocean)]',
  no_show:   'bg-[var(--bg-hover)] text-[var(--text-muted)]',
};
const PAY_LABEL: Record<string, string> = {
  pending: 'Ожидает оплаты', paid: 'Оплачено', failed: 'Ошибка оплаты', refunded: 'Возврат',
};
const PAY_STYLE: Record<string, string> = {
  pending: 'text-[var(--warning)]',
  paid: 'text-[var(--success)]',
  failed: 'text-[var(--danger)]',
  refunded: 'text-[var(--text-muted)]',
};

interface Props { bookingId: string }

export default function BookingDetailClient({ bookingId }: Props) {
  const { data, error, mutate } = useSWR<{ success: boolean; data: BookingDetail }>(
    `/api/hub/operator/bookings/${bookingId}`,
    fetcher,
  );

  const [updating, setUpdating] = useState(false);
  /**
   * Подтверждение необратимой отметки. «Не явился» остаётся в истории брони и
   * влияет на статистику туриста; в списке броней подтверждение появилось
   * 11.09 (#1802), а здесь кнопка срабатывала с первого касания.
   */
  const [confirmNoShow, setConfirmNoShow] = useState(false);
  // Окно подтверждения — общим правилом слоёв (hooks/use-modal-dialog):
  // фокус внутрь, Escape закрывает, Tab не уходит под затемнение, фокус
  // возвращается на кнопку; пока идёт запрос, окно не закрывается.
  const noShowRef = useRef<HTMLDivElement>(null);
  useModalDialog(noShowRef, () => setConfirmNoShow(false), () => !updating, confirmNoShow);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  // Менеджер команды (CRM 2г): деньги ему закрыты, отмена — по праву от
  // владельца. Блоки прячутся здесь, а закрывает их сервер.
  const seat = useOperatorSeat();
  const manager = isManagerSeat(seat);

  const booking = data?.data;

  async function updateStatus(booking_status: string, cancellation_reason?: string) {
    setUpdating(true);
    let hideAfterMs = 4000;
    try {
      const res = await fetch(`/api/hub/operator/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_status, cancellation_reason }),
      });
      const json = await res.json() as { success?: boolean; error?: string; changed?: boolean; tourist_notice?: string | null };
      if (!res.ok) throw new Error(json.error ?? 'Ошибка');
      // Бронь уже была в этом статусе (повтор, другая вкладка): туристу
      // ничего не ушло, и «Статус изменён» было бы неправдой.
      if (json.changed === false) {
        setNotification({ type: 'success', text: alreadyInStatusText(bookingId, booking_status) });
        await mutate();
        return;
      }
      // Письмо — для гостя единственный путь к оплате: что оно не ушло,
      // оператор видит сразу, а не от туриста (04.10).
      const notice = json.tourist_notice === 'retrying'
        ? ' Письмо туристу не ушло — повторим через 5 минут. Лучше позвоните ему сами.'
        : json.tourist_notice === 'no_email'
          ? ' У туриста не указана почта — сообщите ему по телефону.'
          : '';
      setNotification({ type: notice ? 'error' : 'success', text: `Статус изменён: ${STATUS_LABEL[booking_status]}.${notice}` });
      if (notice) hideAfterMs = 20000;
      await mutate();
    } catch (e) {
      setNotification({ type: 'error', text: e instanceof Error ? e.message : 'Ошибка обновления' });
    } finally {
      setUpdating(false);
      setTimeout(() => setNotification(null), hideAfterMs);
    }
  }

  if (error) return (
    <div className="ds-page">
      <Link href="/hub/operator/bookings" className="flex items-center gap-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] mb-6 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Назад к бронированиям
      </Link>
      <div className="ds-card p-6 text-[var(--danger)]">Не удалось загрузить бронирование</div>
    </div>
  );

  if (!booking) return (
    <div className="ds-page">
      <Link href="/hub/operator/bookings" className="flex items-center gap-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] mb-6 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Назад к бронированиям
      </Link>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="ds-card p-6 animate-pulse h-32" />
        ))}
      </div>
    </div>
  );

  const canConfirm = booking.booking_status === 'new' || booking.booking_status === 'pending_payment';
  const canComplete = booking.booking_status === 'confirmed';
  const canCancel = ['new', 'pending_payment', 'confirmed'].includes(booking.booking_status)
    && !(manager && !seat.perms.can_cancel_bookings);
  const canMarkNoShow = booking.booking_status === 'confirmed';

  return (
    <div className="ds-page">
      {notification && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-lg text-sm font-medium shadow-lg ${
          notification.type === 'success'
            ? 'bg-[var(--success)]/10 text-[var(--success)] border border-[var(--success)]/20'
            : 'bg-[var(--danger)]/10 text-[var(--danger)] border border-[var(--danger)]/20'
        }`}>
          {notification.text}
        </div>
      )}

      <Link href="/hub/operator/bookings" className="flex items-center gap-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] mb-6 transition-colors text-sm">
        <ArrowLeft className="w-4 h-4" /> Все бронирования
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <p className="text-[var(--text-muted)] text-xs mb-1">Бронь #{booking.id}</p>
          <h1 className="ds-h2">{booking.tour_title}</h1>
          {booking.location_name && (
            <p className="text-[var(--text-secondary)] text-sm mt-1">{booking.location_name}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className={`text-xs font-semibold px-3 py-1 rounded-full ${STATUS_STYLE[booking.booking_status]}`}>
            {STATUS_LABEL[booking.booking_status]}
          </span>
          <span className={`text-xs font-medium ${PAY_STYLE[booking.payment_status]}`}>
            {PAY_LABEL[booking.payment_status]}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
        {/* Tourist */}
        <div className="ds-card p-5">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] uppercase tracking-wide mb-4">Турист</h2>
          <div className="space-y-3">
            <div>
              <p className="ds-label">Имя</p>
              <p className="text-[var(--text-primary)] font-medium">{booking.tourist_name ?? '—'}</p>
            </div>
            {booking.tourist_phone && (
              <div>
                <p className="ds-label">Телефон</p>
                <a href={`tel:${booking.tourist_phone}`} className="flex items-center gap-2 text-[var(--ocean)] hover:underline">
                  <Phone className="w-4 h-4" /> {booking.tourist_phone}
                </a>
              </div>
            )}
            {booking.tourist_email && (
              <div>
                <p className="ds-label">Email</p>
                <a href={`mailto:${booking.tourist_email}`} className="flex items-center gap-2 text-[var(--ocean)] hover:underline">
                  <Mail className="w-4 h-4" /> {booking.tourist_email}
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Booking details */}
        <div className="ds-card p-5">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] uppercase tracking-wide mb-4">Детали</h2>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[var(--text-muted)]" />
              <div>
                <p className="ds-label">Дата тура</p>
                <p className="text-[var(--text-primary)] font-medium">
                  {bookingDates(booking) ?? formatDateOnly(booking.booking_date, {
                    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
                  })}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--text-muted)]" />
              <div>
                <p className="ds-label">Участников</p>
                <p className="text-[var(--text-primary)] font-medium">{booking.participants} чел.</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[var(--text-muted)]" />
              <div>
                <p className="ds-label">Итоговая сумма</p>
                <p className="text-[var(--text-primary)] font-medium text-lg">{RUB(booking.final_price ?? booking.base_total_price)}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <GuideAssign
        bookingId={booking.id}
        currentGuideId={booking.guide_partner_id}
        currentGuideName={booking.guide_name}
        closed={!canCancel}
        onSaved={() => mutate()}
      />

      {(booking.special_requests || booking.notes || booking.cancellation_reason || booking.weather_alert_triggered) && (
        <div className="ds-card p-5 mb-6">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] uppercase tracking-wide mb-4">Дополнительно</h2>
          <div className="space-y-3">
            {booking.weather_alert_triggered && (
              <div className="flex items-center gap-2 text-[var(--warning)] bg-[var(--warning)]/10 px-3 py-2 rounded-lg text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" /> Погодное предупреждение активно
              </div>
            )}
            {booking.special_requests && (
              <div>
                <p className="ds-label">Пожелания туриста</p>
                <p className="text-[var(--text-primary)] text-sm">{booking.special_requests}</p>
              </div>
            )}
            {booking.notes && (
              <div>
                <p className="ds-label">Заметки оператора</p>
                <p className="text-[var(--text-primary)] text-sm">{booking.notes}</p>
              </div>
            )}
            {booking.cancellation_reason && (
              <div>
                <p className="ds-label">Причина отмены</p>
                <p className="text-[var(--danger)] text-sm">{booking.cancellation_reason}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Actions */}
      {/* Непрозрачный по DS: отметка — действие, стекла здесь нет. */}
      {confirmNoShow && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4"
          ref={noShowRef} role="dialog" aria-modal="true" aria-labelledby="no-show-title">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <UserX className="w-5 h-5 mt-0.5 shrink-0 text-[var(--warning)]" />
              <div className="min-w-0">
                <h2 id="no-show-title" className="text-base font-semibold text-[var(--text-primary)]">
                  Отметить «не явился»?
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mt-1">
                  Отметка останется в истории брони и повлияет на статистику. Снять её самостоятельно нельзя.
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => setConfirmNoShow(false)} disabled={updating}
                className="flex-1 min-h-[44px] rounded-lg border border-[var(--border)] text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors disabled:opacity-50">
                Не надо
              </button>
              <button type="button" disabled={updating}
                onClick={() => { setConfirmNoShow(false); void updateStatus('no_show'); }}
                className="flex-1 min-h-[44px] rounded-lg text-sm font-semibold text-white bg-[var(--warning)] hover:opacity-90 transition-opacity disabled:opacity-50">
                Отметить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Деньги, полученные оператором напрямую (CRM фаза 2в): только владельцу кабинета. */}
      {!manager && <DirectPayments bookingId={String(booking.id)} />}

      {(canConfirm || canComplete || canCancel || canMarkNoShow) && (
        <div className="ds-card p-5">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] uppercase tracking-wide mb-4">Действия</h2>
          <div className="flex flex-wrap gap-3">
            {canConfirm && (
              <button
                onClick={() => updateStatus('confirmed')}
                disabled={updating}
                className="ds-btn ds-btn-primary flex items-center gap-2"
              >
                <CheckCircle className="w-4 h-4" /> Подтвердить
              </button>
            )}
            {canComplete && (
              <button
                onClick={() => updateStatus('completed')}
                disabled={updating}
                className="ds-btn ds-btn-secondary flex items-center gap-2"
              >
                <Award className="w-4 h-4" /> Завершить тур
              </button>
            )}
            {canMarkNoShow && (
              <button
                onClick={() => setConfirmNoShow(true)}
                disabled={updating}
                className="ds-btn ds-btn-secondary flex items-center gap-2"
              >
                <UserX className="w-4 h-4" /> Не явился
              </button>
            )}
            {canCancel && (
              <button
                onClick={() => {
                  // «Отмена» в окне причины — это отказ отменять бронь, а не
                  // отмена без причины (до 25.09 бронь отменялась в обоих).
                  const reason = window.prompt('Причина отмены брони (необязательно). Нажмите «Отмена», чтобы не отменять:');
                  if (reason === null) return;
                  updateStatus('cancelled', reason.trim() || undefined);
                }}
                disabled={updating}
                className="ds-btn ds-btn-danger flex items-center gap-2"
              >
                <XCircle className="w-4 h-4" /> Отменить
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-4 text-xs text-[var(--text-muted)]">
        Создано: {new Date(booking.created_at).toLocaleString('ru-RU')}
        {booking.created_via && ` · через ${booking.created_via}`}
        {booking.updated_at && ` · Обновлено: ${new Date(booking.updated_at).toLocaleString('ru-RU')}`}
      </div>
    </div>
  );
}
