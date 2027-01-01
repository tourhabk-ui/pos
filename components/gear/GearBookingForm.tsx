'use client';

import React, { useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Backpack } from 'lucide-react';
import toast from 'react-hot-toast';
import { calcRentalDays, calcGearPrice } from '@/lib/gear/pricing';
import { GEAR_PENDING_HOLD_HOURS } from '@/lib/gear/availability';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { GEAR_REQUEST_FORM_TOOL, toolParam } from '@/lib/webmcp/form-attrs';
import { useWebMcpFormSync } from '@/hooks/use-webmcp-form-sync';
import { photoSrc } from '@/lib/images/variant';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { leadPhoneProblem } from '@/lib/leads/lead-phone';

interface GearItem {
  id: string;
  name: string;
  category: string;
  description?: string;
  pricePerDay: number;
  pricePerWeek?: number;
  pricePerMonth?: number;
  /** Реальный тариф страховки за день; нет тарифа — чекбокс не показывается. */
  insurancePerDay?: number;
  /** Залог: показывается туристу, в итог аренды не входит. */
  depositAmount?: number;
  imageUrl?: string;
  availableQuantity: number;
  rating?: number;
  condition: string;
  size?: string;
}

const CONDITION_META: Record<string, { label: string; toneVar: string }> = {
  new:       { label: 'Новое',              toneVar: '--success' },
  excellent: { label: 'Отличное',           toneVar: '--success' },
  good:      { label: 'Хорошее',            toneVar: '--warning' },
  fair:      { label: 'Удовлетворительное', toneVar: '--warning' },
};

interface GearBookingFormProps {
  gear: GearItem;
  onBookingComplete: () => void;
  onCancel: () => void;
}

interface BookingForm {
  name: string;
  email: string;
  phone: string;
  startDate: string;
  endDate: string;
  quantity: number;
  insurance: boolean;
  comments?: string;
}

/**
 * Поля, которые агент WebMCP может заполнить: по `name`. Галочки согласия и
 * страховки среди них нет: согласие и платный выбор — за человеком.
 */
const WEBMCP_FIELDS = ['name', 'email', 'phone', 'start_date', 'end_date', 'quantity', 'comments'] as const;

/**
 * Заявка на аренду — ПОД ВХОДОМ (аудит 15.10, находка A13, вариант «а»):
 * гость, отправивший форму, видит ссылку на вход, как в форме брони жилья, а
 * не немой отказ. Имя, телефон и почта уходят прокату, поэтому галочка
 * согласия называет его (вариант 'gear') и без неё заявка не уходит.
 *
 * «Сегодня» — по Камчатке, как судит сервер: по UTC с полуночи до полудня
 * местного времени форма предлагала бы вчерашний день.
 */
export function GearBookingForm({ gear, onBookingComplete, onCancel }: GearBookingFormProps) {
  const today = kamchatkaDate(new Date());
  const [form, setForm] = useState<BookingForm>({
    name: '',
    email: '',
    phone: '',
    startDate: today,
    endDate: shiftDate(today, 1),
    quantity: 1,
    insurance: false,
    comments: ''
  });

  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pdConsent, setPdConsent] = useState(false);
  const [loginNeeded, setLoginNeeded] = useState(false);

  // WebMCP (lib/webmcp/form-attrs): агент в браузере заполняет поля, согласие и
  // отправка — за человеком. Что он вписал, перечитывается в состояние.
  const formRef = useRef<HTMLFormElement>(null);
  useWebMcpFormSync(formRef, WEBMCP_FIELDS, (v) => {
    setForm(prev => ({
      ...prev,
      name: v.name ?? prev.name,
      email: v.email ?? prev.email,
      phone: v.phone ?? prev.phone,
      startDate: v.start_date ?? prev.startDate,
      endDate: v.end_date ?? prev.endDate,
      quantity: v.quantity ? parseInt(v.quantity) || 1 : prev.quantity,
      comments: v.comments ?? prev.comments,
    }));
    setErrors({});
  });

  // Цена — тем же модулем, что и сервер (lib/gear/pricing): показанное на
  // кнопке и записанное в заявку обязаны совпадать до копейки. Прежний
  // локальный расчёт расходился с сервером (10 дней = цена одной недели,
  // страховка — выдуманные 10%).
  const days = calcRentalDays(form.startDate, form.endDate) ?? 1;
  const price = calcGearPrice({
    days,
    quantity: form.quantity,
    pricePerDay: gear.pricePerDay,
    pricePerWeek: gear.pricePerWeek,
    pricePerMonth: gear.pricePerMonth,
    insurancePerDay: gear.insurancePerDay,
    insurance: form.insurance,
  });
  const { basePrice, insuranceCost, totalPrice, breakdown } = price;
  const depositTotal = (gear.depositAmount ?? 0) * form.quantity;

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!form.name.trim()) newErrors.name = 'Введите имя';
    if (!form.email.trim()) newErrors.email = 'Введите email';
    const phoneProblem = form.phone.trim() ? leadPhoneProblem(form.phone) : 'Введите телефон';
    if (phoneProblem) newErrors.phone = phoneProblem;
    if (!form.startDate) newErrors.startDate = 'Выберите дату начала';
    if (!form.endDate) newErrors.endDate = 'Выберите дату окончания';

    const start = new Date(form.startDate);
    const end = new Date(form.endDate);
    if (start >= end) newErrors.endDate = 'Дата окончания должна быть позже даты начала';

    if (form.quantity > gear.availableQuantity) {
      newErrors.quantity = `Доступно только ${gear.availableQuantity} шт.`;
    }

    if (!pdConsent) newErrors.pdConsent = 'Нужно согласие на обработку и передачу данных прокату';

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) return;

    setLoading(true);

    try {
      // Ровно форма контракта сервера: цену клиент НЕ отправляет — её считает
      // сервер тем же модулем, поэтому подсунуть свою сумму невозможно.
      const bookingData = {
        gearId: gear.id,
        customer: {
          name: form.name,
          email: form.email,
          phone: form.phone
        },
        rental: {
          startDate: form.startDate,
          endDate: form.endDate,
          quantity: form.quantity,
          insurance: form.insurance
        },
        comments: form.comments,
        // Состояние галочки, а не литерал: сервер требует ровно true.
        pd_consent: pdConsent
      };

      const response = await fetch('/api/gear/rentals', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(bookingData)
      });

      // Заявку отправляет вошедший: гостю Edge отвечает 401 до роута, и
      // разбирать тело незачем — нужна дорога ко входу, а не «ошибка».
      if (response.status === 401) {
        setLoginNeeded(true);
        return;
      }

      const result = await response.json();

      if (result.success) {
        toast.success(
          `Заявка отправлена прокату — он свяжется с вами для подтверждения. Без ответа заявка держит снаряжение за вами ${GEAR_PENDING_HOLD_HOURS} часов.`
        );
        onBookingComplete();
      } else {
        // Серверные отказы содержательны (занято на даты, страховка недоступна) —
        // показываем их, а не generic «попробуйте позже».
        toast.error(result.error || 'Ошибка создания заявки. Попробуйте позже.');
      }
    } catch (error) {
      toast.error('Произошла ошибка при создании заявки. Попробуйте позже.');
    } finally {
      setLoading(false);
    }
  };

  const updateForm = (field: keyof BookingForm, value: string | number | boolean) => {
    setForm(prev => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: '' }));
    }
  };

  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6">
      <div className="flex items-center gap-4 mb-6">
        <button
          onClick={onCancel}
          className="p-2 hover:bg-[var(--bg-hover)] rounded-lg transition-colors"
        >
          ←
        </button>
        <h2 className="text-2xl font-bold">Бронирование снаряжения</h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Gear Info */}
        <div>
          <h3 className="text-xl font-bold mb-4">Выбранное снаряжение</h3>

          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-4">
            <div className="flex gap-4 mb-4">
              <div className="w-20 h-20 bg-[var(--bg-card)] rounded-lg flex-shrink-0">
                {gear.imageUrl ? (
                  <Image src={photoSrc(gear.imageUrl, 320)} alt={gear.name} fill className="object-cover rounded-lg" sizes="80px" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center"><Backpack className="w-10 h-10 text-[var(--text-muted)]" /></div>
                )}
              </div>

              <div className="flex-1">
                <h4 className="font-bold text-lg">{gear.name}</h4>
                <p className="text-[var(--text-muted)] text-sm">{gear.category}</p>
                {gear.size && <p className="text-[var(--accent)] text-sm">Размер: {gear.size}</p>}
                {CONDITION_META[gear.condition] && (
                  <p className="text-sm" style={{ color: `var(${CONDITION_META[gear.condition].toneVar})` }}>
                    Состояние: {CONDITION_META[gear.condition].label}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span>Цена за день:</span>
                <span className="text-[var(--accent)]">{gear.pricePerDay.toLocaleString('ru-RU')} ₽</span>
              </div>
              {gear.pricePerWeek && (
                <div className="flex justify-between">
                  <span>Цена за неделю:</span>
                  <span className="text-[var(--accent)]">{gear.pricePerWeek.toLocaleString('ru-RU')} ₽</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Доступно:</span>
                <span>{gear.availableQuantity} шт.</span>
              </div>
            </div>
          </div>
        </div>

        {/* Booking Form */}
        <div>
          <h3 className="text-xl font-bold mb-4">Параметры аренды</h3>

          <form ref={formRef} onSubmit={handleSubmit} className="space-y-4" {...GEAR_REQUEST_FORM_TOOL}>
            <div>
              <label htmlFor="gear-booking-name" className="block text-sm font-medium mb-2">Имя *</label>
              <input
                id="gear-booking-name"
                name="name"
                {...toolParam('Имя человека, оставляющего заявку')}
                value={form.name}
                onChange={(e) => updateForm('name', e.target.value)}
                className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                  errors.name ? 'border-red-500' : 'border-[var(--border)]'
                }`}
                placeholder="Введите ваше имя"
              />
              {errors.name && <p className="text-red-400 text-sm mt-1">{errors.name}</p>}
            </div>

            <div>
              <label htmlFor="gear-booking-email" className="block text-sm font-medium mb-2">Email *</label>
              <input
                id="gear-booking-email"
                name="email"
                {...toolParam('Почта для связи с прокатом')}
                value={form.email}
                onChange={(e) => updateForm('email', e.target.value)}
                className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                  errors.email ? 'border-red-500' : 'border-[var(--border)]'
                }`}
                placeholder="example@email.com"
              />
              {errors.email && <p className="text-red-400 text-sm mt-1">{errors.email}</p>}
            </div>

            <div>
              <label htmlFor="gear-booking-phone" className="block text-sm font-medium mb-2">Телефон *</label>
              <PhoneInput
                id="gear-booking-phone"
                name="phone"
                {...toolParam('Телефон для связи с прокатом, например +7 900 000 00 00')}
                value={form.phone}
                onChange={(e) => updateForm('phone', e.target.value)}
                className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                  errors.phone ? 'border-red-500' : 'border-[var(--border)]'
                }`}
                placeholder="+7 (999) 123-45-67"
              />
              {errors.phone && <p className="text-red-400 text-sm mt-1">{errors.phone}</p>}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="gear-booking-start-date" className="block text-sm font-medium mb-2">Дата начала *</label>
                <input
                  id="gear-booking-start-date"
                  name="start_date"
                  {...toolParam('Дата начала аренды, ГГГГ-ММ-ДД')}
                  value={form.startDate}
                  onChange={(e) => updateForm('startDate', e.target.value)}
                  min={today}
                  className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                    errors.startDate ? 'border-red-500' : 'border-[var(--border)]'
                  }`}
                />
                {errors.startDate && <p className="text-red-400 text-sm mt-1">{errors.startDate}</p>}
              </div>

              <div>
                <label htmlFor="gear-booking-end-date" className="block text-sm font-medium mb-2">Дата окончания *</label>
                <input
                  id="gear-booking-end-date"
                  name="end_date"
                  {...toolParam('Дата окончания аренды, ГГГГ-ММ-ДД, позже начала')}
                  value={form.endDate}
                  onChange={(e) => updateForm('endDate', e.target.value)}
                  min={form.startDate}
                  className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                    errors.endDate ? 'border-red-500' : 'border-[var(--border)]'
                  }`}
                />
                {errors.endDate && <p className="text-red-400 text-sm mt-1">{errors.endDate}</p>}
              </div>
            </div>

            <div>
              <label htmlFor="gear-quantity" className="block text-sm font-medium mb-2">Количество *</label>
              <input
                id="gear-quantity"
                name="quantity"
                {...toolParam('Сколько единиц снаряжения, не больше доступного')}
                min="1"
                max={gear.availableQuantity}
                value={form.quantity}
                onChange={(e) => updateForm('quantity', parseInt(e.target.value) || 1)}
                className={`w-full px-4 py-3 bg-[var(--bg-card)] border rounded-lg text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                  errors.quantity ? 'border-red-500' : 'border-[var(--border)]'
                }`}
              />
              {errors.quantity && <p className="text-red-400 text-sm mt-1">{errors.quantity}</p>}
            </div>

            {/* Страховка — только когда у позиции есть реальный тариф.
                Прежний чекбокс «+10%» был выдумкой клиента: сервер писал 0. */}
            {gear.insurancePerDay != null && gear.insurancePerDay > 0 && (
              <div>
                <label htmlFor="gear-insurance" className="flex items-center gap-3">
                  <input
                    id="gear-insurance"
                    type="checkbox"
                    checked={form.insurance}
                    onChange={(e) => updateForm('insurance', e.target.checked)}
                    className="text-[var(--accent)] rounded"
                  />
                  <span>
                    Страховка — {gear.insurancePerDay.toLocaleString('ru-RU')} ₽/день за единицу
                  </span>
                </label>
              </div>
            )}

            <div>
              <label htmlFor="gear-comments" className="block text-sm font-medium mb-2">Комментарии</label>
              <textarea
                id="gear-comments"
                name="comments"
                {...toolParam('Комментарий прокату, необязательно')}
                value={form.comments}
                onChange={(e) => updateForm('comments', e.target.value)}
                className="w-full px-4 py-3 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-none"
                rows={3}
                placeholder="Особые пожелания или требования"
              />
            </div>

            {/* Price Summary */}
            <div className="bg-[var(--accent)]/10 border border-[var(--accent)]/20 rounded-lg p-4">
              <h4 className="font-bold mb-3">Расчет стоимости</h4>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>Период аренды:</span>
                  <span>{days} {days === 1 ? 'день' : days < 5 ? 'дня' : 'дней'}</span>
                </div>
                {(breakdown.months > 0 || breakdown.weeks > 0) && (
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Тариф:</span>
                    <span>
                      {[
                        breakdown.months > 0 ? `${breakdown.months} мес` : null,
                        breakdown.weeks > 0 ? `${breakdown.weeks} нед` : null,
                        breakdown.days > 0 ? `${breakdown.days} дн` : null,
                      ].filter(Boolean).join(' + ')}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Базовая стоимость:</span>
                  <span>{basePrice.toLocaleString('ru-RU')} ₽</span>
                </div>
                {insuranceCost > 0 && (
                  <div className="flex justify-between">
                    <span>Страховка:</span>
                    <span>{insuranceCost.toLocaleString('ru-RU')} ₽</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Количество:</span>
                  <span>{form.quantity} шт.</span>
                </div>
                <hr className="border-[var(--border)] my-2" />
                <div className="flex justify-between text-lg font-bold">
                  <span>Итого:</span>
                  <span className="text-[var(--accent)]">{totalPrice.toLocaleString('ru-RU')} ₽</span>
                </div>
                {depositTotal > 0 && (
                  <p className="text-xs text-[var(--text-muted)] pt-1">
                    Плюс залог {depositTotal.toLocaleString('ru-RU')} ₽ — возвращается при сдаче снаряжения.
                  </p>
                )}
              </div>
            </div>

            <div>
              <PdConsentCheckbox
                id="gear-pd-consent"
                purpose="gear"
                checked={pdConsent}
                onChange={(v) => {
                  setPdConsent(v);
                  if (errors.pdConsent) setErrors(prev => ({ ...prev, pdConsent: '' }));
                }}
              />
              {errors.pdConsent && <p className="text-[var(--danger)] text-sm mt-1">{errors.pdConsent}</p>}
            </div>

            {loginNeeded && (
              <p role="alert" className="text-sm text-[var(--danger)]">
                Чтобы отправить заявку на аренду, войдите в аккаунт.{' '}
                <Link href="/auth/login" className="underline text-[var(--ocean)]">Войти</Link>
              </p>
            )}

            <button
              type="submit"
              disabled={loading || !pdConsent}
              className="w-full px-8 py-4 bg-[var(--accent)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-[var(--bg-primary)] font-bold rounded-lg transition-colors text-lg"
            >
              {loading ? 'Создание заявки...' : `Забронировать за ${totalPrice.toLocaleString('ru-RU')} ₽`}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
