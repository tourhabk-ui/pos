'use client';

/**
 * Модалка брони тура на /calendar и /routes/[id].
 *
 * ── Почему внутри та же форма, что на карточке тура (26.09) ───────────────
 *
 * До этого дня модалка была отдельной дверью со своей логикой: вошедший
 * турист бронировал через `POST /api/bookings/tour` (своя копия вставки
 * брони, мимо `reserveBooking`), и тут же открывался виджет CloudPayments —
 * деньги списывались с карты ДО того, как оператор подтвердил дату. Правило
 * платформы обратное (§7, `lib/bookings/success-view.ts`): платится бронь,
 * ПОДТВЕРЖДЁННАЯ оператором, QR на `new` не выдаётся. Гость же вместо брони
 * получал лид, и продажа по ссылке агента в нём терялась.
 *
 * Теперь модалка — только рамка. Внутри `BookingFormClient`: та же форма, тот
 * же `POST /api/hub/bookings/create` → `reserveBooking`, тот же код агентской
 * ссылки и тот же переход на `/booking-success/{id}?t=...`, где турист
 * оплатит после подтверждения. Имя файла оставлено ради двух потребителей;
 * «Payment» в нём теперь историческое.
 */

import { useRef } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { X, AlertTriangle } from 'lucide-react';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { useModalDialog } from '@/hooks/use-modal-dialog';

/**
 * Форма догружается, когда окно открыли (30.12): карточке маршрута и календарю
 * она нужна только после нажатия, а весила почти как сама страница. Связь пропала
 * — окно говорит об этом словами: брошенная ошибка уронила бы всю страницу.
 */
const BookingFormClient = dynamic(
  () => import('@/components/marketplace/BookingFormClient').catch(() => ({ default: FormNotLoaded })),
  { ssr: false, loading: () => <p role="status" className="text-sm text-[var(--text-muted)]">Открываем форму…</p> },
);

function FormNotLoaded({ tourId }: { tourId: number }) {
  return (
    <p role="alert" className="text-sm text-[var(--text-secondary)]">
      Форма не загрузилась: похоже, нет связи. Обновите страницу или{' '}
      {/* Обычная ссылка: переход загружает страницу заново, вместе с формой. */}
      <a href={`/catalog/tours/${tourId}`} className="text-[var(--ocean)] hover:underline">откройте карточку тура</a>.
    </p>
  );
}

interface TourPaymentModalProps {
  open: boolean;
  onClose: () => void;
  tourId: number;
  tourName: string;
  operatorName: string;
  priceBase: number | null;
  /** operator_tours.price_unit — «за группу» не множится на участников. */
  priceUnit?: string | null;
  /** Для «за человека в день»: без неё сумма считалась бы как за один день. */
  duration?: { multi_day_count: number | null; duration_hours: number | null };
  maxGroupSize: number | null;
  /**
   * Группа тура не ограничена (1342): форма под счётчиком говорит, как
   * заявить группу больше. Потолок заявки прежний.
   */
  groupSizeUnlimited?: boolean;
  /** Дата, выбранная снаружи (день календаря, ближайший выезд) — стартовое значение формы. */
  nextDeparture: string | null;
  /**
   * Даты, которые открыл Ведар, а не оператор (метка 1543), и слова о такой
   * дате от сервера: форма говорит их, когда выбрана одна из этих дат. Нет —
   * null.
   */
  vedarSeats?: { dateNote: string; dates: readonly string[] } | null;
}

export default function TourPaymentModal({
  open,
  onClose,
  tourId,
  tourName,
  operatorName,
  priceBase,
  priceUnit,
  duration,
  maxGroupSize,
  groupSizeUnlimited = false,
  nextDeparture,
  vedarSeats = null,
}: TourPaymentModalProps) {
  // Escape, ловушка фокуса, возврат фокуса — общим правилом слоёв.
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(dialogRef, onClose, () => true, open);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        className="relative w-full max-w-md bg-[var(--bg-card)] border border-[var(--border)] rounded-lg shadow-xl max-h-[90vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label={`Заявка на тур ${tourName}`}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors z-10"
          aria-label="Закрыть"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="p-6 space-y-4">
          <div className="pr-6">
            <p className="text-xs text-[var(--text-muted)]">
              {operatorName}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {platformAcceptsPayments()
                ? 'Оплата — после того, как оператор подтвердит дату.'
                : 'Заявка уйдёт оператору: дату и оплату он подтвердит с вами напрямую.'}
            </p>
          </div>

          {priceBase != null && priceBase > 0 ? (
            <BookingFormClient
              tourId={tourId}
              tourTitle={tourName}
              basePrice={priceBase}
              priceUnit={priceUnit}
              duration={duration}
              maxParticipants={maxGroupSize ?? 10}
              groupSizeUnlimited={groupSizeUnlimited}
              initialDate={nextDeparture ? nextDeparture.slice(0, 10) : null}
              vedarSeats={vedarSeats}
            />
          ) : (
            // Цены нет — сумму заявки посчитать не из чего, и выдумывать её
            // нельзя (§4.0). Честнее отправить на карточку тура.
            <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] p-3 text-sm text-[var(--text-secondary)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--warning)]" aria-hidden="true" />
              <p>
                Цена этого тура не указана.{' '}
                <Link href={`/catalog/tours/${tourId}`} className="text-[var(--ocean)] hover:underline">
                  Откройте карточку тура
                </Link>
                , чтобы уточнить детали у оператора.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
