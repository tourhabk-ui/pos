'use client';

/**
 * _FreeDatesPanel — панель массового управления свободными датами.
 * Встраивается в /hub/operator/calendar как вкладка.
 *
 * Функции:
 * 1. Показывает туры и сколько дней открыто в ближайшие 90 дней
 * 2. Быстрое bulk-открытие: тур + диапазон + слоты + фильтр дней недели
 * 3. Индикация туров без единой открытой даты (красный алерт)
 */

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { formatDateOnly } from '@/lib/dates/date-only';
import {
  CalendarDays, ChevronDown, ChevronUp,
  AlertTriangle, RefreshCw, Zap, X, Plus,
} from 'lucide-react';
import { isManagerSeat, useOperatorSeat } from '@/components/operator/use-operator-seat';
import { BulkOpenResult, type BulkResult } from './_BulkOpenResult';
import { VEDAR_SEATS_OPERATOR_NOTE, VEDAR_SEATS_OPERATOR_TAG } from '@/lib/tours/seats-origin';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TourCoverage {
  id: string;
  title: string;
  openDays: number;     // дней с открытыми слотами в ближайшие 90 дней
  totalSlots: number;   // суммарно свободных мест
  /** Из открытых дней — с числом мест, которое назвал Ведар (метка 1543, пункт 0.8). */
  vedarDays: number;
  nextDate: string | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WEEKDAY_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

// Быстрые пресеты
const PRESETS = [
  { label: 'Каждый день',   weekdays: [] },
  { label: 'Будни',         weekdays: [0,1,2,3,4] },
  { label: 'Выходные',      weekdays: [5,6] },
  { label: 'Только Сб',     weekdays: [5] },
  { label: 'Сб + Вс',       weekdays: [5,6] },
];

function isoPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * Пометка у тура во вкладке «Свободные даты»: над ней — сумма СВОБОДНЫХ мест
 * по датам, а Ведар назвал ОБЩЕЕ число мест на каждой дате (метка 1543, пункт
 * 0.8). Поэтому пометка называет даты, а не число (находка проверки 06.12).
 */
function vedarDaysTag(vedarDays: number, openDays: number): string {
  // «из 21 даты», «из 2 дат»: после «из» — родительный падеж.
  const of = openDays % 10 === 1 && openDays % 100 !== 11 ? 'даты' : 'дат';
  const which = vedarDays >= openDays ? 'на всех датах' : `на ${vedarDays} из ${openDays} ${of}`;
  return `${which} всего мест — ${VEDAR_SEATS_OPERATOR_TAG}`;
}

export default function FreeDatesPanel() {
  const [tours, setTours]         = useState<TourCoverage[]>([]);
  const [loading, setLoading]     = useState(true);
  /** «Не смогли спросить» — третий исход, отдельный от «туров нет» (§4.0). */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openForm, setOpenForm]   = useState(false);

  // Form state
  const [formTour,      setFormTour]      = useState('');
  const [formStart,     setFormStart]     = useState(today());
  const [formEnd,       setFormEnd]       = useState(isoPlus(30));
  const [formSlots,     setFormSlots]     = useState(8);
  const [formWeekdays,  setFormWeekdays]  = useState<number[]>([]);
  const [formPrice,     setFormPrice]     = useState('');
  const [skipExisting,  setSkipExisting]  = useState(true);
  const [submitting,    setSubmitting]    = useState(false);
  const [result,        setResult]        = useState<BulkResult | null>(null);
  const [error,         setError]         = useState('');
  // Цену на даты ставит владелец или менеджер с правом цен (CRM 2г); без
  // права поля нет, а сервер такую цену и не примет.
  const seat = useOperatorSeat();
  const mayPrice = !(isManagerSeat(seat) && !seat.perms.can_edit_prices);

  // ── Загрузка покрытия дат ──────────────────────────────────────────────────
  const loadCoverage = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // 1. Список туров оператора. Роут отдаёт { success, data: Tour[],
      //    pagination } — массив в data, а не data.tours. До 11.09 панель
      //    читала data.tours, получала [] и всем операторам говорила «нет
      //    активных туров» (#1796).
      const toursRes = await fetch('/api/hub/operator/tours?page=1&limit=100');
      const toursJson: { success?: boolean; data?: unknown; error?: string } =
        await toursRes.json().catch(() => ({}));
      if (!toursRes.ok || !toursJson.success || !Array.isArray(toursJson.data)) {
        throw new Error(toursJson.error ?? `туры не загружены (HTTP ${toursRes.status})`);
      }
      const tourList = (toursJson.data as Array<{ id: string | number; title: string }>)
        .map(t => ({ id: String(t.id), title: t.title }));
      if (tourList.length === 0) { setTours([]); return; }

      // 2. Для каждого тура — сколько дней открыто в ближайшие 90 дней
      const from = today();
      const to   = isoPlus(90);
      const coverageRes = await fetch(
        `/api/operator/calendar?startDate=${from}&endDate=${to}`
      );
      const coverageJson: {
        success?: boolean;
        error?: string;
        data?: { availability?: {
          tourId: string | number; date: string; availableSlots: number; bookedSpots: number; maxGroupSize: number | null;
          vedarSeats?: boolean; isCancelled?: boolean;
        }[] };
      } = await coverageRes.json().catch(() => ({}));
      if (!coverageRes.ok || !coverageJson.success) {
        throw new Error(coverageJson.error ?? `даты не загружены (HTTP ${coverageRes.status})`);
      }

      const avail = (coverageJson.data?.availability ?? []).map(a => ({ ...a, tourId: String(a.tourId) }));

      // Группируем по tourId
      const byTour = new Map<string, { dates: string[]; slots: number; vedarDays: number }>();
      for (const a of avail) {
        // Закрытая дата не на продаже: ни в счёт открытых дней, ни в пометку
        // Ведара. Закрытие места не трогает, и у закрытой даты Ведара метка
        // остаётся — без этого условия вкладка звала бы открыть её заново.
        //
        // Свободно — как туристу (`freeSlotsSql`): не больше группы тура и за
        // вычетом занятых. `remainingSlots` роута группой тура не ограничен:
        // дата на 12 мест у тура с группой до 8 дала бы «свободно 10» при 6.
        const free = Math.max(0, Math.min(a.availableSlots, a.maxGroupSize ?? a.availableSlots) - a.bookedSpots);
        if (free <= 0 || a.isCancelled === true) continue;
        const existing = byTour.get(a.tourId) ?? { dates: [], slots: 0, vedarDays: 0 };
        existing.dates.push(a.date);
        existing.slots += free;
        if (a.vedarSeats === true) existing.vedarDays += 1;
        byTour.set(a.tourId, existing);
      }

      const coverage: TourCoverage[] = tourList.map(t => {
        const d = byTour.get(t.id);
        const sortedDates = (d?.dates ?? []).sort();
        return {
          id:         t.id,
          title:      t.title,
          openDays:   d?.dates.length ?? 0,
          totalSlots: d?.slots ?? 0,
          vedarDays:  d?.vedarDays ?? 0,
          nextDate:   sortedDates[0] ?? null,
        };
      });

      // Сначала туры с 0 открытых дат
      coverage.sort((a, b) => a.openDays - b.openDays);
      setTours(coverage);

      // Если один тур — сразу выбираем его
      if (tourList.length === 1) setFormTour(tourList[0].id);
    } catch (err) {
      // Ловить можно, молчать нельзя: причина — в консоль, оператору —
      // отдельное состояние с повтором, а не «туров нет».
      console.error('[free-dates] покрытие дат не загружено:', err instanceof Error ? err.message : String(err));
      setLoadError('Не удалось загрузить открытые даты. Проверьте связь и повторите.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadCoverage(); }, [loadCoverage]);

  // ── Отправка ──────────────────────────────────────────────────────────────
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formTour) { setError('Выберите тур'); return; }
    if (!formSlots || formSlots < 1) { setError('Укажите кол-во мест'); return; }
    setError('');
    setResult(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/operator/calendar/bulk-open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tourId:        Number(formTour),
          startDate:     formStart,
          endDate:       formEnd,
          slots:         formSlots,
          weekdays:      formWeekdays.length > 0 ? formWeekdays : undefined,
          priceOverride: mayPrice && formPrice ? Number(formPrice) : undefined,
          skipExisting,
        }),
      });
      const json: { success: boolean; data?: BulkResult; error?: string; message?: string } =
        await res.json();
      if (json.success && json.data) {
        setResult(json.data);
        void loadCoverage(); // обновляем покрытие
      } else {
        setError(json.error ?? 'Ошибка');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function toggleWeekday(d: number) {
    setFormWeekdays(prev =>
      prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]
    );
  }

  function applyPreset(weekdays: number[]) {
    setFormWeekdays(weekdays);
  }

  const noDatesTours = tours.filter(t => t.openDays === 0);
  const hasTours     = tours.length > 0;

  return (
    <div className="space-y-4">

      {/* ── Алерт: туры без открытых дат ─────────────────────────────────── */}
      {!loading && noDatesTours.length > 0 && (
        <div className="ds-card p-3 border-l-4 flex items-start gap-3"
          style={{ borderLeftColor: 'var(--warning)' }}>
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--warning)' }} />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>
              {noDatesTours.length} тур{noDatesTours.length === 1 ? '' : 'а'} без открытых дат
            </p>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Туристы не смогут их найти и забронировать
            </p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {noDatesTours.slice(0, 3).map(t => (
                <button key={t.id}
                  onClick={() => { setFormTour(t.id); setOpenForm(true); }}
                  className="text-xs px-1.5 py-0.5 rounded border underline-offset-2 hover:underline"
                  style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}>
                  {t.title}
                </button>
              ))}
              {noDatesTours.length > 3 && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  +{noDatesTours.length - 3} ещё
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Список туров с покрытием ──────────────────────────────────────── */}
      <div className="ds-card overflow-hidden">
        <div className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Открытые даты по турам
          </span>
          <div className="flex items-center gap-2">
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>ближайшие 90 дней</span>
            <button onClick={loadCoverage} disabled={loading}
              className="p-1 rounded hover:bg-[var(--bg-hover)] transition-colors">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                style={{ color: 'var(--text-muted)' }} />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-4 space-y-2">
            {[1,2,3].map(i => (
              <div key={i} className="h-10 rounded animate-pulse"
                style={{ background: 'var(--bg-hover)' }} />
            ))}
          </div>
        ) : loadError ? (
          <div className="p-5 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--danger)' }} />
              <p className="text-sm" style={{ color: 'var(--text-primary)' }}>{loadError}</p>
            </div>
            <button type="button" onClick={loadCoverage}
              className="min-h-[44px] px-4 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] transition-colors shrink-0"
              style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
              <RefreshCw className="w-4 h-4" /> Повторить
            </button>
          </div>
        ) : !hasTours ? (
          <div className="p-6 text-center">
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              Активных туров пока нет — открывать даты нечему.
            </p>
            <Link href="/hub/operator/tours/new"
              className="mt-3 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg text-sm font-semibold transition-opacity hover:opacity-90"
              style={{ background: 'var(--accent)', color: '#fff' }}>
              <Plus className="w-4 h-4" /> Создать первый тур
            </Link>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {tours.map(t => (
              <div key={t.id} className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--bg-hover)] transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                    {t.title}
                  </p>
                  {t.nextDate && (
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Ближайшая дата:{' '}
                      {formatDateOnly(t.nextDate, { day: 'numeric', month: 'short' })}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  {t.openDays > 0 ? (
                    <>
                      <div className="text-xs font-medium" style={{ color: t.openDays >= 10 ? 'var(--success)' : 'var(--warning)' }}>
                        {t.openDays} дней
                      </div>
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        свободно {t.totalSlots}
                      </div>
                      {/* Ведар назвал общее число мест на каждой дате, а не сумму
                          свободных: пометка говорит о датах, а не о числе над ней. */}
                      {t.vedarDays > 0 && (
                        <div className="text-xs" data-testid="vedar-seats-tag" style={{ color: 'var(--warning)' }}>
                          {vedarDaysTag(t.vedarDays, t.openDays)}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-xs font-semibold px-1.5 py-0.5 rounded"
                      style={{ background: 'rgba(220,38,38,0.10)', color: 'var(--danger)' }}>
                      нет дат
                    </span>
                  )}
                </div>
                <button
                  onClick={() => { setFormTour(t.id); setOpenForm(true); setResult(null); }}
                  className="text-xs px-2.5 py-1.5 rounded-lg border transition-colors hover:bg-[var(--accent)]/10 shrink-0"
                  style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                  <Zap className="w-3 h-3 inline-block mr-1" />
                  Открыть
                </button>
              </div>
            ))}
            {tours.some(t => t.vedarDays > 0) && (
              <p className="px-4 py-3 text-xs" data-testid="vedar-seats-note" style={{ color: 'var(--text-secondary)' }}>
                {VEDAR_SEATS_OPERATOR_NOTE}
              </p>
            )}
          </div>
        )}
      </div>

      {/* ── Форма bulk-открытия ───────────────────────────────────────────── */}
      <div className="ds-card overflow-hidden">
        <button
          onClick={() => { setOpenForm(f => !f); setResult(null); setError(''); }}
          className="w-full px-4 py-3 flex items-center justify-between hover:bg-[var(--bg-hover)] transition-colors">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Массовое открытие дат
            </span>
          </div>
          {openForm
            ? <ChevronUp className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
            : <ChevronDown className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />}
        </button>

        {openForm && (
          <form onSubmit={e => void handleSubmit(e)} className="px-4 pb-4 space-y-4 border-t"
            style={{ borderColor: 'var(--border)' }}>
            <div className="pt-4 space-y-3">

              {/* Тур */}
              <div>
                <label className="ds-label">Тур</label>
                <select
                  value={formTour}
                  onChange={e => setFormTour(e.target.value)}
                  className="ds-input w-full mt-1"
                  required>
                  <option value="">— Выберите тур —</option>
                  {tours.map(t => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              </div>

              {/* Диапазон дат */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="ds-label">Начало</label>
                  <input type="date" value={formStart} min={today()}
                    onChange={e => setFormStart(e.target.value)}
                    className="ds-input w-full mt-1" required />
                </div>
                <div>
                  <label className="ds-label">Конец</label>
                  <input type="date" value={formEnd} min={formStart}
                    onChange={e => setFormEnd(e.target.value)}
                    className="ds-input w-full mt-1" required />
                </div>
              </div>

              {/* Пресеты */}
              <div>
                <label className="ds-label">Дни недели</label>
                <div className="flex gap-1.5 flex-wrap mt-1.5 mb-2">
                  {PRESETS.map(p => (
                    <button key={p.label} type="button"
                      onClick={() => applyPreset(p.weekdays)}
                      className="text-xs px-2 py-1 rounded border transition-colors"
                      style={{
                        borderColor: JSON.stringify(formWeekdays.sort()) === JSON.stringify([...p.weekdays].sort())
                          ? 'var(--accent)' : 'var(--border)',
                        color: JSON.stringify(formWeekdays.sort()) === JSON.stringify([...p.weekdays].sort())
                          ? 'var(--accent)' : 'var(--text-secondary)',
                      }}>
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  {WEEKDAY_LABELS.map((label, d) => (
                    <button key={d} type="button"
                      onClick={() => toggleWeekday(d)}
                      className="flex-1 py-1.5 text-xs font-semibold rounded transition-colors"
                      style={{
                        background: formWeekdays.includes(d) ? 'var(--accent)' : 'var(--bg-hover)',
                        color:      formWeekdays.includes(d) ? '#fff' : 'var(--text-secondary)',
                      }}>
                      {label}
                    </button>
                  ))}
                </div>
                {formWeekdays.length === 0 && (
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    Не выбрано — откроются все дни диапазона
                  </p>
                )}
              </div>

              {/* Слоты */}
              <div className={mayPrice ? 'grid grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="ds-label">Мест на дату</label>
                  <input type="number" min={1} max={500}
                    value={formSlots}
                    onChange={e => setFormSlots(Number(e.target.value))}
                    className="ds-input w-full mt-1" required />
                </div>
                {mayPrice ? (
                  <div>
                    <label className="ds-label">Цена (если отличается)</label>
                    <input type="number" min={0} placeholder="оставьте пустым"
                      value={formPrice}
                      onChange={e => setFormPrice(e.target.value)}
                      className="ds-input w-full mt-1" />
                  </div>
                ) : (
                  <p className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                    Даты откроются по цене тура; цену на отдельные даты ставит владелец кабинета.
                  </p>
                )}
              </div>

              {/* Пропускать существующие */}
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={skipExisting}
                  onChange={e => setSkipExisting(e.target.checked)}
                  className="rounded" />
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Не перезаписывать уже открытые даты
                </span>
              </label>
            </div>

            {/* Ошибка */}
            {error && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg"
                style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}>
                <X className="w-3.5 h-3.5 shrink-0" />
                <span className="text-xs">{error}</span>
              </div>
            )}

            {/* Результат — строками по исходам (_BulkOpenResult) */}
            {result && <BulkOpenResult result={result} />}

            <button type="submit" disabled={submitting}
              className="w-full py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-opacity"
              style={{ background: 'var(--accent)', color: '#fff', opacity: submitting ? 0.7 : 1 }}>
              {submitting
                ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Открываем даты...</>
                : <><Zap className="w-4 h-4" /> Открыть даты</>}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
