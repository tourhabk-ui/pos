'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDatesSummary } from '@/lib/tours/multi-dates';

/**
 * Календарь свободных дат тура.
 *
 * Переработан 04.08 по замечанию владельца. Что было не так в прежней версии и
 * почему это чинится именно так — по пунктам, чтобы следующий читатель не
 * вернул «как было красивее»:
 *
 *  1. ХАРДКОД ЦВЕТА. Легенда и подсветка были прибиты как rgba(63,185,80,.4) и
 *     rgba(210,153,34,.4) — мимо токенов (CLAUDE.md §2). В тёмной теме такие
 *     заливки живут своей жизнью. Теперь только color-mix по var(--success) и
 *     var(--warning).
 *
 *  2. ТАЧ-ЦЕЛИ. Ячейки шли aspect-square в семь колонок — на 360px это ~43px,
 *     а стрелки месяцев с p-1 давали 24px. Календарём пользуются пальцем, часто
 *     на ходу: минимум 44px (DS), у стрелок — полноценная кнопка.
 *
 *  3. НАВИГАЦИЯ В ПУСТОТУ. Месяцы листались бесконечно: тур Июн—Сен, а уйти
 *     можно было в январь и увидеть пустую сетку. Так делают только у нас;
 *     Airbnb, Booking и GetYourGuide гасят стрелку на границе доступности.
 *     Теперь диапазон выводится ИЗ САМИХ дат, и за него не выйти.
 *
 *  4. ОТКРЫВАЛСЯ НА ТЕКУЩЕМ МЕСЯЦЕ. В октябре турист видел пустой октябрь и
 *     уходил, хотя даты есть в июне. Открываемся на первом месяце с датами.
 *
 *  5. `scale-110` НА ВЫБОРЕ — ячейка вылезала из сетки и наезжала на соседей.
 *     Выделяем заливкой, а не размером.
 *
 *  6. `<div onKeyDown>` ВМЕСТО КНОПКИ и `title` вместо подписи: на телефоне
 *     title не показывается вовсе, а роль/фокус держались на костылях.
 *
 *  7. ЧИСЛО МЕСТ В ЯЧЕЙКЕ БОЛЬШЕ НЕ ПОКАЗЫВАЕМ (слово владельца 07.11,
 *     подтверждено 30.11 для #3954; доводка #4132). Раньше его выносили
 *     из title на экран; теперь день только «доступен» или «недоступен».
 *     Нулевой день в ответ слотов не входит — он недоступен, как раньше.
 *     Проверку «хватает ли мест» при заявке делает сервер.
 *
 *  8. ВЫБОР ЖИЛ В ДВУХ МЕСТАХ (аудит 24.09, П2). Календарь держал свою копию
 *     даты, форма — свою. Повторный тап снимал выделение здесь, но наверх всё
 *     равно уходила дата; листание месяца сбрасывало выделение молча. Итог:
 *     форма отправляла день, которого на экране не видно. Теперь календарь
 *     УПРАВЛЯЕМЫЙ, когда владелец передаёт `value`: выделение — это значение
 *     формы, повторный тап зовёт `onDateClear`, листание выбор не трогает, а
 *     строка «Выбрано: …» стоит над сеткой при любом месяце. Без `value`
 *     (страница маршрута) календарь держит выбор сам, но и там повторный тап
 *     больше не рапортует снятую дату как выбранную.
 *
 *  9. «Сентябрь 2026 Г.» — класс `capitalize` поднимал каждое слово. Заглавной
 *     делаем только первую букву месяца, год без «г.».
 *
 * 10. «НЕ СМОГЛИ» ВЫДАВАЛОСЬ ЗА «ДАТ НЕТ» (#3990, аудит сайта 01.12). Ответ
 *     не 200 и сетевая ошибка превращались в пустой список, и календарь писал
 *     «Оператор пока не открыл даты» — хотя даты могли быть. Таймаута не было:
 *     повисший запрос держал скелет бесконечно. Теперь исходов три (§4.0):
 *     даты есть, дат нет, не смогли загрузить; ответа нет за
 *     `SLOTS_TIMEOUT_MS` — тоже «не смогли», запрос отменяется. О каждом
 *     исходе владелец экрана узнаёт через `onLoadState`.
 *
 * 11. ЗЕЛЁНЫЙ — ТОЛЬКО ПОДТВЕРЖДЁННОЕ ОПЕРАТОРОМ (аудит бронирования 05.12).
 *     Раньше каждый день из ответа слотов красился зелёным «доступна», хотя
 *     у многих туров даты открыл не оператор, а Ведар (миграция 1420 и
 *     другие), и места назвал не он. Теперь день из календаря без явного
 *     `confirmed: true` — нейтральный, «по запросу»: его можно выбрать, и
 *     оператор подтвердит его в ответ на заявку. Числа мест нигде не
 *     показываются.
 *
 * 12. ДАТЫ ГРУЗЯТСЯ ОДИН РАЗ НА НАБОР ТУРОВ (30.12). Загрузка шла по ссылке
 *     на массив `offers`, а страница маршрута собирает его заново при каждой
 *     перерисовке: выбор даты перезапускал все запросы, прятал сетку за
 *     скелет и сбрасывал выбранный день. Теперь повод для загрузки — номера
 *     туров. `loadWhenShown` ещё и не просит даты, пока календарь скрыт: на
 *     телефоне страница маршрута его не показывает.
 *
 * Честность: сетка рисует ровно то, что вернул /api/tours/[id]/slots (там
 * занятость считается по реальным броням). Нет дат — говорим прямо и отдаём
 * решение наверх через `onEmpty`, а не изображаем доступность.
 */

/**
 * Сколько ждать ответа о датах. Замер 01.12 (#3990): сам запрос дат в базе —
 * единицы миллисекунд даже на годе ежедневных дат; долгий ответ — это
 * ожидание соединения с базой (5 с и один повтор, lib/db-pool). Шесть секунд
 * дают дождаться первого ожидания и не держат туриста дольше.
 */
export const SLOTS_TIMEOUT_MS = 6_000;

/** Исход загрузки дат: грузим, даты есть, дат нет, не смогли загрузить. */
export type CalendarLoadState = 'loading' | 'ready' | 'empty' | 'failed';

interface SlotDay {
  date: string; // YYYY-MM-DD
  /** Публичный ответ слотов: день есть в календаре тура. Старый пейлоад с free_slots игнорируем. */
  available?: boolean;
  /**
   * Места на этот день назвал и подтвердил оператор. Зелёным рисуется только
   * `confirmed: true`; нет поля или `false` — «по запросу». Сервер этого поля
   * пока не присылает: в `tour_availability` нет метки, кто открыл дату
   * (Ведар или оператор), и она заводится отдельной правкой по плану
   * бронирования. До тех пор ни один день зелёным не рисуется.
   */
  confirmed?: boolean;
}

interface OfferInfo {
  tourId: number;
  tourName: string;
  nextDeparture: string | null;
  nextSlots: number | null;
}

interface AvailabilityCalendarProps {
  offers: OfferInfo[];
  /** Клик по доступной дате: YYYY-MM-DD и tourId подходящего тура. */
  onDateSelect?: (date: string, tourId: number) => void;
  /**
   * Свободных дат нет вовсе. Нужен, чтобы владелец экрана мог показать другой
   * путь (ручной ввод даты) и при этом НЕ делать второй запрос за теми же
   * слотами — раньше TourDateField спрашивал их отдельно, чтобы решить, стоит
   * ли рисовать календарь.
   */
  onEmpty?: () => void;
  /**
   * Выбранная дата от владельца (YYYY-MM-DD, '' — не выбрана). Передан —
   * календарь управляемый и своей копии выбора не держит (п.8 шапки).
   */
  value?: string | null;
  /** Повторный тап по выбранной дате: снять выбор у владельца. */
  onDateClear?: () => void;
  /**
   * Исход загрузки дат — владельцу экрана (#3990): пока «loading», кнопка
   * заявки говорит «загружаем даты», а не «выберите дату выше»; при «failed»
   * владелец показывает ручной ввод даты, как при «empty».
   */
  onLoadState?: (state: CalendarLoadState) => void;
  /** Мультивыбор дат (YYYY-MM-DD[]): передан — календарь работает в режиме toggle нескольких дней. */
  values?: readonly string[];
  /** Клик по доступному дню в режиме мультивыбора (добавить/снять дату). */
  onDateToggle?: (date: string, tourId: number) => void;
  /** Режим «за чел./день»: подпись диапазона использует «дня/дней» вместо «даты/дат». */
  perDay?: boolean;
  /** Пояснение после списка выбранных дат при 2+ датах. */
  selectionHint?: string | null;
  /** Просить даты, только когда календарь попал на экран (п.12 шапки). */
  loadWhenShown?: boolean;
}

/** Ключ месяца для сравнения без возни с датами. */
const monthKey = (d: Date) => d.getFullYear() * 12 + d.getMonth();
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

/** «сентябрь 2026» → «Сентябрь 2026»: заглавная только у месяца, без «г.». */
export function monthTitle(d: Date): string {
  const m = d.toLocaleDateString('ru-RU', { month: 'long' });
  return `${m.charAt(0).toUpperCase()}${m.slice(1)} ${d.getFullYear()}`;
}

/** «28 сентября» — родительный падеж, как говорят о дате. */
function dayMonth(iso: string): string {
  return new Date(iso + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function isoOf(year: number, monthIdx: number, day: number): string {
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function AvailabilityCalendar({ offers, onDateSelect, onEmpty, value, values, onDateClear, onDateToggle, onLoadState, perDay = false, selectionHint, loadWhenShown = false }: AvailabilityCalendarProps) {
  const [slots, setSlots] = useState<Set<string>>(new Set());
  /** На какой день какие туры есть; который из них назвать — решает текущий порядок `offers`. */
  const [slotTours, setSlotTours] = useState<Map<string, number[]>>(new Map());
  /** Дни, на которые оператор сам подтвердил места (`confirmed: true` в ответе). */
  const [confirmedDays, setConfirmedDays] = useState<Set<string>>(new Set());
  const [load, setLoad] = useState<CalendarLoadState>('loading');
  const [ownDate, setOwnDate] = useState<string | null>(null);
  const [month, setMonth] = useState<Date | null>(null);

  // Один источник правды: передан values или value — выбор принадлежит владельцу.
  const multiControlled = values !== undefined;
  const controlled = multiControlled || value !== undefined;
  const selectedDates = useMemo<readonly string[]>(
    () => (multiControlled ? (values ?? []) : (value ? [value] : (!controlled && ownDate ? [ownDate] : []))),
    [multiControlled, values, value, controlled, ownDate],
  );
  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates]);
  const selectedDate = selectedDates[0] ?? null;

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);

  const waitRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(!loadWhenShown);
  useEffect(() => {
    if (shown) return;
    const el = waitRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setShown(true); return; }
    // Скрытый (display: none) блок не пересекает экран никогда — и не грузится.
    const io = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) setShown(true); }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);

  const told = useRef({ onEmpty, onLoadState });
  useEffect(() => { told.current = { onEmpty, onLoadState }; });
  const tourKey = [...new Set(offers.map(o => o.tourId))].sort((a, b) => a - b).join(',');

  useEffect(() => {
    let alive = true;
    const settle = (state: CalendarLoadState) => {
      if (!alive) return;
      setLoad(state);
      told.current.onLoadState?.(state);
      if (state === 'empty') told.current.onEmpty?.();
    };
    if (!controlled) setOwnDate(null);
    if (tourKey === '') { settle('empty'); return; }
    if (!shown) return;

    const tourIds = tourKey.split(',').map(Number);
    setLoad('loading');
    told.current.onLoadState?.('loading');

    // Повисший запрос отменяется по таймауту и считается «не смогли»: скелет
    // не висит бесконечно (#3990).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SLOTS_TIMEOUT_MS);

    Promise.all(
      tourIds.map(id =>
        fetch(`/api/tours/${id}/slots`, { signal: ctrl.signal, cache: 'no-store' })
          .then(async (r) => {
            // Не 200 — «не смогли», а не «дат нет» (§4.0).
            if (!r.ok) return { id, ok: false, days: [] as SlotDay[] };
            const data = (await r.json()) as { slots?: unknown };
            return Array.isArray(data.slots)
              ? { id, ok: true, days: data.slots as SlotDay[] }
              : { id, ok: false, days: [] as SlotDay[] };
          })
          .catch(() => ({ id, ok: false, days: [] as SlotDay[] })),
      ),
    ).then(results => {
      clearTimeout(timer);
      if (!alive) return;
      const merged = new Set<string>();
      const confirmed = new Set<string>();
      const tourMap = new Map<string, number[]>();
      for (const { id, days } of results) {
        for (const d of days) {
          // В списке — доступна; available: false (если вдруг) не берём.
          // Число мест, если старый ответ его ещё принёс, не используем.
          if (!d.date || d.available === false) continue;
          merged.add(d.date);
          if (d.confirmed === true) confirmed.add(d.date);
          tourMap.set(d.date, [...(tourMap.get(d.date) ?? []), id]);
        }
      }
      setSlots(merged);
      setConfirmedDays(confirmed);
      setSlotTours(tourMap);
      // Даты, которые пришли, показываем, даже если по другому туру ответа нет.
      // «Дат нет» — только когда ответили ВСЕ и пусто у всех.
      if (merged.size > 0) settle('ready');
      else settle(results.every(r => r.ok) ? 'empty' : 'failed');
    });

    return () => { alive = false; clearTimeout(timer); ctrl.abort(); };
    // controlled намеренно не в зависимостях: сброс своей копии нужен только
    // при смене набора туров, а не при каждом выборе даты.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourKey, shown]);

  /** Границы доступности — из самих дат, а не из предположений о сезоне. */
  const bounds = useMemo(() => {
    if (slots.size === 0) return null;
    const sorted = [...slots.keys()].sort();
    return {
      first: new Date(sorted[0] + 'T00:00:00'),
      last: new Date(sorted[sorted.length - 1] + 'T00:00:00'),
    };
  }, [slots]);

  // Открываемся на месяце выбранной даты, если она в границах доступности;
  // иначе — на первом месяце, где даты ЕСТЬ (см. п.4 и п.8 в шапке файла).
  useEffect(() => {
    if (!bounds || month) return;
    const sel = selectedDate ? new Date(selectedDate + 'T00:00:00') : null;
    const start = sel && !Number.isNaN(sel.getTime())
      && monthKey(sel) >= monthKey(bounds.first) && monthKey(sel) <= monthKey(bounds.last)
      ? sel : bounds.first;
    setMonth(new Date(start.getFullYear(), start.getMonth(), 1));
  }, [bounds, month, selectedDate]);

  const view = month ?? new Date(today.getFullYear(), today.getMonth(), 1);
  const canPrev = !!bounds && monthKey(view) > monthKey(bounds.first);
  const canNext = !!bounds && monthKey(view) < monthKey(bounds.last);

  // Листание выбор НЕ трогает: дата стоит в форме, и строка «Выбрано» над
  // сеткой называет её при любом месяце (п.8).
  const step = useCallback((delta: number) => {
    setMonth(new Date(view.getFullYear(), view.getMonth() + delta, 1));
  }, [view]);

  const pick = useCallback((iso: string) => {
    if (!slots.has(iso)) return;
    const onDay = slotTours.get(iso) ?? [];
    const tourId = (offers.find(o => onDay.includes(o.tourId)) ?? offers[0])?.tourId;
    if (multiControlled && onDateToggle) {
      if (tourId !== undefined) onDateToggle(iso, tourId);
      return;
    }
    // Повторный тап снимает выбор — и сообщает об этом наверх, а не шлёт
    // снятую дату как выбранную.
    if (selectedDate === iso) {
      if (!controlled) setOwnDate(null);
      onDateClear?.();
      return;
    }
    if (!controlled) setOwnDate(iso);
    if (onDateSelect && tourId !== undefined) {
      onDateSelect(iso, tourId);
    }
  }, [slots, multiControlled, onDateToggle, selectedDate, controlled, onDateClear, onDateSelect, slotTours, offers]);

  if (load === 'loading') {
    return (
      <div ref={waitRef} className="space-y-2" aria-busy="true" aria-label="Загружаем свободные даты">
        <div className="ds-skeleton" style={{ height: 24, width: '60%', borderRadius: 8 }} />
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: 35 }).map((_, i) => (
            <div key={i} className="ds-skeleton" style={{ height: 44, borderRadius: 10 }} />
          ))}
        </div>
      </div>
    );
  }

  // Не смогли загрузить — так и говорим, а не «дат нет» (#3990, §4.0).
  // Владелец экрана получил onLoadState('failed') и показывает ручной ввод.
  if (load === 'failed') {
    return (
      <p className="text-sm text-[var(--text-secondary)] py-2" role="status" data-calendar-state="failed">
        Не смогли загрузить свободные даты.
        {/* Ручной ввод обещаем, только где он есть: его показывает владелец
            экрана, который слушает onLoadState (форма заявки). На странице
            маршрута поля даты нет — там строка кончается на сбое. */}
        {onLoadState && ' Укажите день вручную — оператор подтвердит его в ответ на заявку.'}
      </p>
    );
  }

  // Дат нет — говорим прямо. Экран-владелец уже получил onEmpty и, скорее
  // всего, покажет ручной ввод; изображать доступность здесь нельзя.
  if (slots.size === 0) {
    return (
      <p className="text-sm text-[var(--text-secondary)] py-2">
        Оператор пока не открыл даты. Выберите день вручную — он подтвердит его в ответ на заявку.
      </p>
    );
  }

  const year = view.getFullYear();
  const mIdx = view.getMonth();
  const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
  const firstWeekday = new Date(year, mIdx, 1).getDay(); // 0 = вс
  const fullOffset = firstWeekday === 0 ? 6 : firstWeekday - 1; // неделя с понедельника
  // В текущем месяце целиком прошедшие недели не рисуем: четыре ряда серых
  // дней на телефоне отодвигали живые даты на 200px вниз (аудит 24.09, #147).
  // Сетка начинается с понедельника текущей недели.
  const isThisMonth = year === today.getFullYear() && mIdx === today.getMonth();
  const todayOffset = (today.getDay() + 6) % 7;
  const weekStart = today.getDate() - todayOffset; // день месяца понедельника
  const firstDay = isThisMonth && weekStart > 1 ? weekStart : 1;
  const offset = firstDay === 1 ? fullOffset : 0;

  return (
    // Доступное имя, а не видимый заголовок: внутри формы бронирования поле уже
    // подписано «Дата заезда», и третья подпись над сеткой была бы шумом. Но
    // сетка из чисел без имени непонятна скринридеру — отсюда role+aria-label.
    <div className="space-y-3" role="group" aria-label="Доступные даты">
      {/* Выбор называется над сеткой при ЛЮБОМ месяце: листание не должно
          прятать дату, которая уйдёт в заявку (п.8). */}
      {selectedDates.length === 1 && selectedDate && (
        <p className="text-sm text-[var(--text-secondary)]" aria-live="polite">
          Выбрано:{' '}
          <span className="font-semibold text-[var(--text-primary)]">{dayMonth(selectedDate)}</span>
          {/* Дату обещает не платформа, а оператор — хвост держит сторож
              bystraya-tour-dates; из формы брони сняты ДРУГИЕ повторы. */}
          {' '}— оператор подтвердит дату в ответ на заявку.
        </p>
      )}
      {selectedDates.length > 1 && (
        <p className="text-sm text-[var(--text-secondary)]" aria-live="polite">
          Выбрано:{' '}
          <span className="font-semibold text-[var(--text-primary)]">{formatDatesSummary(selectedDates, undefined, perDay)}</span>
          {selectionHint ?? ' — оператор подтвердит одну подходящую в ответ на заявку.'}
        </p>
      )}

      <div className="flex items-center justify-between gap-2">
        <span
          className="text-sm font-semibold text-[var(--text-primary)]"
          style={{ fontFamily: 'var(--font-playfair)' }}
        >
          {monthTitle(view)}
        </span>
        <div className="flex items-center gap-1">
          {/* Стрелки гаснут на границе доступности: листать в месяцы, где тура
              нет и быть не может, — значит показывать пустоту как результат. */}
          <button
            type="button" onClick={() => step(-1)} disabled={!canPrev}
            aria-label="Предыдущий месяц"
            className="grid place-items-center rounded-lg border border-[var(--border)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed"
            style={{ width: 44, height: 44 }}
          >
            <ChevronLeft className="w-4 h-4 text-[var(--text-secondary)]" />
          </button>
          <button
            type="button" onClick={() => step(1)} disabled={!canNext}
            aria-label="Следующий месяц"
            className="grid place-items-center rounded-lg border border-[var(--border)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:cursor-not-allowed"
            style={{ width: 44, height: 44 }}
          >
            <ChevronRight className="w-4 h-4 text-[var(--text-secondary)]" />
          </button>
        </div>
      </div>

      {/* gap-1, а не 1.5: на 390px ячейка выходит ≥40px в ширину (аудит 24.09). */}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map(d => (
          <div key={d} className="text-center text-[10px] font-bold uppercase pb-1 text-[var(--text-secondary)]">
            {d}
          </div>
        ))}

        {Array.from({ length: offset }).map((_, i) => <div key={`pad-${i}`} />)}

        {Array.from({ length: daysInMonth - firstDay + 1 }, (_, i) => firstDay + i).map(day => {
          const iso = isoOf(year, mIdx, day);
          const isPast = new Date(year, mIdx, day) < today;
          const open = !isPast && slots.has(iso);
          const selected = selectedSet.has(iso);

          if (!open) {
            return (
              <div
                key={day}
                className="grid place-items-center rounded-lg text-sm text-[var(--text-muted)] opacity-40"
                style={{ height: 44 }}
                aria-hidden="true"
              >
                {day}
              </div>
            );
          }

          // Зелёный — только день с местами, подтверждёнными оператором.
          // Остальные открытые дни нейтральные: «по запросу», выбрать можно.
          const confirmed = confirmedDays.has(iso);
          const tone = 'var(--success)';
          const idleBackground = confirmed ? `color-mix(in srgb, ${tone} 14%, transparent)` : 'var(--bg-card)';
          const idleBorder = confirmed
            ? `color-mix(in srgb, ${tone} 30%, transparent)`
            : 'color-mix(in srgb, var(--text-secondary) 45%, transparent)';
          return (
            <button
              key={day}
              type="button"
              onClick={() => pick(iso)}
              aria-pressed={selected}
              aria-label={`${dayMonth(iso)}, ${confirmed ? 'места подтверждены оператором' : 'дата по запросу'}`}
              data-day-state={confirmed ? 'confirmed' : 'request'}
              className="flex flex-col items-center justify-center rounded-lg transition-all duration-200 cursor-pointer"
              style={{
                height: 44,
                background: selected ? 'var(--accent)' : idleBackground,
                // Номер дня — текстовым токеном: зелёный на зелёной заливке
                // давал 2.5:1. Цвет доступности остаётся заливке и рамке.
                color: selected ? 'var(--bg-card)' : 'var(--text-primary)',
                border: `1px solid ${selected ? 'var(--accent)' : idleBorder}`,
                fontWeight: 600,
              }}
            >
              <span className="text-sm leading-none">{day}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2 border-t border-[var(--border)] text-[10px] text-[var(--text-secondary)]">
        {confirmedDays.size > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: 'color-mix(in srgb, var(--success) 45%, transparent)' }} />
            места подтвердил оператор
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: 'var(--bg-card)', border: '1px solid color-mix(in srgb, var(--text-secondary) 55%, transparent)' }} />
          по запросу
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: 'var(--text-muted)', opacity: 0.4 }} />
          недоступна
        </span>
      </div>
    </div>
  );
}
