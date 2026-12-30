'use client';

import { isImeKeyEvent } from '@/lib/ui/ime';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { formatDateOnly } from '@/lib/dates/date-only';
import {
  Save, X, Plus, Images, ArrowLeft,
  MapPin, Clock, Users, DollarSign, Mountain, Upload, Loader2,
  CalendarDays,
} from 'lucide-react';
import { readApiResponse } from '@/lib/http/api-response';
import { TourModerationStatus, type TourModerationView } from '@/components/tours/TourModerationStatus';
import MainPlacePicker, { asMainPlaceSource, type MainPlaceValue } from '@/components/operator/Tours/MainPlacePicker';
import TourRouteSelect from '@/components/operator/Tours/TourRouteSelect';
import TourDateAdd from '@/components/operator/Tours/TourDateAdd';
import { VEDAR_SEATS_OPERATOR_NOTE, VEDAR_SEATS_OPERATOR_TAG } from '@/lib/tours/seats-origin';
import TourScheduleKind, { type ScheduleKindValue } from '@/components/operator/Tours/TourScheduleKind';
import TourClosedDays from '@/components/operator/Tours/TourClosedDays';
import { scheduleKindOf } from '@/lib/tours/schedule-kind';
import {
  TourProgramSection, TourSafetySection, TourVideosSection, PhotoCreditField, TouristViewLink,
  operatorExtrasOf, operatorExtrasBody, operatorExtrasGaps, photoCaption, type OperatorTourExtras,
} from '@/components/operator/Tours/TourExtras';
import { photoSrc } from '@/lib/images/variant';

// ─── Типы ───────────────────────────────────────────────────────────────────

interface TourData {
  id: string;
  title: string;
  short_description: string | null;
  description: string | null;
  location_type: string;
  activity_type: string;
  location_name: string;
  latitude: number | null;
  longitude: number | null;
  base_price: number;
  price_old: number | null;
  price_unit: string;
  max_participants: number;
  min_participants: number | null;
  duration_hours: number | null;
  duration_type: string | null;
  multi_day_count: number | null;
  season_start: string | null;
  season_end: string | null;
  seasonal_only: boolean;
  schedule_kind?: string | null;
  difficulty: string | null;
  weather_dependent: boolean;
  is_active: boolean;
  is_published: boolean;
  included: string[] | null;
  not_included: string[] | null;
  what_to_bring: string[] | null;
  cancellation_policy: string | null;
  pickup_type: string | null;
  pickup_details: string | null;
  photos: string[] | null;
  tour_image: string | null;
  /** Закреплён наверху страницы оператора (1267); NULL — нет. */
  pinned_at?: string | null;
  /** Главное место тура (1286): id места, его имя и откуда связь. */
  main_place_id?: string | null;
  main_place_name?: string | null;
  main_place_source?: string | null;
  /** Маршрут, на странице которого виден тур; NULL — не указан. */
  route_id?: string | null;
  /** Программа дня, правила, клипы (с адресами превью) — как у формы гида (08.11). */
  program?: unknown;
  safety_notes?: unknown;
  video_clips?: unknown;
  /** Подписи снимков из карты партнёра (адрес → автор). */
  photo_credits?: { [url: string]: string };
  /** Видит ли тур турист — ответ шлюза каталога. */
  on_storefront?: boolean | null;
  /** Проверка администратором: статус и что ждёт (этап 4 плана готовности, 23.11). */
  moderation?: TourModerationView & { direct?: boolean };
}

const NO_EXTRAS: OperatorTourExtras = { program: [], safety_notes: '', video_clips: [], photo_credit: '' };

// ─── Константы ──────────────────────────────────────────────────────────────

const LOCATION_TYPES = [
  ['volcano', 'Вулкан'], ['hot_spring', 'Термальный источник'], ['bay', 'Бухта'],
  ['lake', 'Озеро'], ['mountain', 'Горы'], ['river', 'Река'],
  ['geyser', 'Гейзер'], ['other', 'Другое'],
];
const ACTIVITY_TYPES = [
  ['trekking', 'Трекинг'], ['thermal', 'Термальный'], ['boat_trip', 'Морская прогулка'],
  ['rafting', 'Сплав'], ['fishing', 'Рыбалка'], ['bears', 'Медведи'],
  ['helicopter', 'Вертолёт'], ['jeep', 'Джип-тур'], ['other', 'Другое'],
];
/** Ниже этого — почти всегда опечатка в цене тура, не настоящее предложение. */
const SUSPICIOUS_PRICE_RUB = 1000;

const DIFFICULTY_TYPES = [
  ['easy', 'Лёгкий'], ['medium', 'Средний'], ['hard', 'Сложный'], ['expert', 'Экстрим'],
];

export default function EditTourClient() {
  const router = useRouter();
  const params = useParams();
  const tourId = params.id as string;

  const [tour, setTour] = useState<TourData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  // Таймер, гасящий «Сохранено». Снимается при закрытии формы: иначе он
  // срабатывает в уже закрытой форме (и в тестах — после снятия окружения).
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (successTimer.current) clearTimeout(successTimer.current);
  }, []);
  // Что сказать после сохранения, когда правка ушла на проверку, а не на сайт.
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [statusBusy, setStatusBusy] = useState(false);

  // Форм-стейт
  const [form, setForm] = useState({
    title: '',
    short_description: '',
    description: '',
    location_type: 'other',
    activity_type: 'other',
    location_name: '',
    latitude: '',
    longitude: '',
    base_price: '',
    price_old: '',
    price_unit: 'per_person',
    max_participants: '1',
    min_participants: '',
    duration_hours: '',
    duration_type: 'day',
    multi_day_count: '',
    season_start: '',
    season_end: '',
    seasonal_only: false,
    schedule_kind: '' as ScheduleKindValue,
    difficulty: '',
    weather_dependent: true,
    is_active: true,
    is_published: false,
    pinned: false,
    included: '',
    not_included: '',
    what_to_bring: '',
    cancellation_policy: '',
    pickup_type: '',
    pickup_details: '',
  });
  // Главное место тура — выбор из справочника (аудит 15.10, TOUR-PLACE).
  const [mainPlace, setMainPlace] = useState<MainPlaceValue | null>(null);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  // Программа, правила, видео, подпись снимков: что загружено и что сейчас.
  // В правку уходит только изменённое (components/operator/Tours/TourExtras).
  const [extras, setExtras] = useState<OperatorTourExtras>(NO_EXTRAS);
  const [extrasLoaded, setExtrasLoaded] = useState<OperatorTourExtras>(NO_EXTRAS);
  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Availability
  // vedar_seats — число мест на дате назвал Ведар, а не оператор (метка 1543, пункт 0.8).
  interface AvailSlot { id: string; date: string; available_slots: number; booked_slots: number; base_price_override: number | null; vedar_seats?: boolean }
  const [avail, setAvail] = useState<AvailSlot[]>([]);
  // Закрытые оператором дни; null — не прочитались (§4.0).
  const [closedDays, setClosedDays] = useState<string[] | null>([]);
  const [availLoading, setAvailLoading] = useState(false);

  const loadAvail = useCallback(async () => {
    setAvailLoading(true);
    try {
      const res = await fetch(`/api/hub/operator/tours/${tourId}/availability?from=${new Date().toISOString().slice(0,10)}&to=${new Date(Date.now()+365*86400000).toISOString().slice(0,10)}`);
      const json = await res.json() as { success: boolean; data: AvailSlot[]; closed_days?: string[] | null };
      if (json.success) {
        setAvail(json.data);
        setClosedDays(Array.isArray(json.closed_days) ? json.closed_days : null);
      } else {
        setClosedDays(null);
      }
    } catch (e) {
      console.error('[operator/tour-edit] расписание не загрузилось:', e instanceof Error ? e.message : String(e));
      setClosedDays(null);
    }
    finally { setAvailLoading(false); }
  }, [tourId]);

  async function handleFileUpload(file: File) {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/upload/tour-photo', { method: 'POST', body: fd });
      const data = await res.json() as { ok?: boolean; url?: string; error?: string };
      if (!res.ok || !data.ok || !data.url) {
        throw new Error(data.error ?? 'Ошибка загрузки');
      }
      setPhotos(prev => [...prev, data.url!]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить фото');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  useEffect(() => { void loadAvail(); }, [loadAvail]);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await fetch(`/api/hub/operator/tours/${tourId}`);
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError(json.error || 'Ошибка загрузки тура');
          return;
        }
        const t: TourData = json.data;
        setTour(t);
        setPhotos(t.photos || []);
        const x = operatorExtrasOf(t);
        setExtras(x);
        setExtrasLoaded(x);
        setRouteId(t.route_id ?? null);
        setMainPlace(t.main_place_id ? { id: t.main_place_id, name: t.main_place_name ?? t.main_place_id } : null);
        setForm({
          title: t.title,
          short_description: t.short_description || '',
          description: t.description || '',
          location_type: t.location_type ?? '',
          activity_type: t.activity_type ?? '',
          location_name: t.location_name ?? '',
          latitude: t.latitude?.toString() || '',
          longitude: t.longitude?.toString() || '',
          base_price: t.base_price.toString(),
          price_old: t.price_old?.toString() || '',
          price_unit: t.price_unit || 'per_person',
          max_participants: t.max_participants.toString(),
          min_participants: t.min_participants?.toString() || '',
          duration_hours: t.duration_hours?.toString() || '',
          // Не записано — так и показываем: подставленный «Однодневный» ушёл бы
          // при сохранении правкой, которой владелец не делал.
          duration_type: t.duration_type ?? '',
          multi_day_count: t.multi_day_count?.toString() || '',
          season_start: t.season_start?.slice(0, 10) || '',
          season_end: t.season_end?.slice(0, 10) || '',
          seasonal_only: t.seasonal_only,
          schedule_kind: scheduleKindOf(t.schedule_kind) ?? '',
          difficulty: t.difficulty || '',
          weather_dependent: t.weather_dependent,
          is_active: t.is_active,
          is_published: t.is_published,
          pinned: t.pinned_at != null,
          included: (t.included || []).join('\n'),
          not_included: (t.not_included || []).join('\n'),
          what_to_bring: (t.what_to_bring || []).join('\n'),
          cancellation_policy: t.cancellation_policy ?? '',
          pickup_type: t.pickup_type ?? '',
          pickup_details: t.pickup_details ?? '',
        });
      } catch {
        setError('Ошибка загрузки');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [tourId, reloadKey]);

  // Экран «Чего не хватает» ведёт на #якорь секции (lib/operator/blocker-targets).
  // Форма рисуется после загрузки тура, а браузер прокручивает по хэшу в
  // момент открытия страницы — на спиннер, где секции ещё нет. Поэтому
  // прокручиваем сами, когда секция уже в документе.
  useEffect(() => {
    if (loading || !tour) return;
    const anchor = window.location.hash.slice(1);
    if (!anchor) return;
    document.getElementById(anchor)?.scrollIntoView({ block: 'start' });
  }, [loading, tour]);

  function setF<K extends keyof typeof form>(key: K, val: (typeof form)[K]) {
    setForm(f => ({ ...f, [key]: val }));
  }

  function parseLines(s: string) {
    return s.split('\n').map(l => l.trim()).filter(Boolean);
  }

  // Администратор ставит и снимает публикацию сам; владелец — через проверку.
  const publishesDirectly = tour?.moderation?.direct === true;

  /** Снять с публикации — сразу, отдельным запросом: форма публикацию не шлёт. */
  async function handleUnpublish() {
    if (!confirm('Снять тур с публикации? Туристы перестанут его видеть сразу. Вернуть на сайт можно будет только через проверку.')) return;
    setStatusBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/hub/operator/tours/${tourId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_published: false }),
      });
      const { data, error: apiError } = await readApiResponse<{ success?: boolean; error?: string }>(res);
      if (apiError) throw new Error(apiError);
      if (!data?.success) throw new Error(data?.error || 'Не удалось снять с публикации');
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось снять с публикации');
    } finally {
      setStatusBusy(false);
    }
  }

  /** Отозвать правку или просьбу о публикации, пока её не решили. */
  async function handleWithdraw() {
    if (!confirm('Отозвать с проверки? Правка, которая ждёт администратора, будет удалена: в форме останется то, что сейчас на сайте.')) return;
    setStatusBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/hub/operator/tours/${tourId}/edit`, { method: 'DELETE' });
      const { data, error: apiError } = await readApiResponse<{ success?: boolean; error?: string }>(res);
      if (apiError) throw new Error(apiError);
      if (!data?.success) throw new Error(data?.error || 'Не удалось отозвать');
      setPendingNotice(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отозвать');
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleSave(opts: { askPublish?: boolean } = {}) {
    // Чего не хватает программе, правилам и видео — словами, до отправки.
    const gaps = operatorExtrasGaps(extras, photos);
    if (gaps.length > 0) {
      setError(`Чтобы сохранить, не хватает: ${gaps.join(', ')}.`);
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(false);
    setPendingNotice(null);
    try {
      const payload: Record<string, unknown> = {
        title: form.title,
        short_description: form.short_description || null,
        description: form.description || null,
        location_name: form.location_name,
        latitude: form.latitude ? parseFloat(form.latitude) : null,
        longitude: form.longitude ? parseFloat(form.longitude) : null,
        base_price: parseFloat(form.base_price),
        price_old: form.price_old ? parseFloat(form.price_old) : null,
        price_unit: form.price_unit,
        max_participants: parseInt(form.max_participants, 10),
        min_participants: form.min_participants ? parseInt(form.min_participants, 10) : null,
        duration_hours: form.duration_hours ? parseFloat(form.duration_hours) : null,
        duration_type: form.duration_type || null,
        multi_day_count: form.multi_day_count ? parseInt(form.multi_day_count, 10) : null,
        season_start: form.season_start || null,
        season_end: form.season_end || null,
        seasonal_only: form.seasonal_only,
        schedule_kind: form.schedule_kind || null,
        difficulty: form.difficulty || null,
        weather_dependent: form.weather_dependent,
        is_active: form.is_active,
        // Публикацию форма владельца не шлёт: её ставит одобрение, а снятие —
        // отдельная кнопка. Иначе форма, открытая до одобрения, при сохранении
        // сняла бы только что одобренный тур с сайта.
        ...(publishesDirectly ? { is_published: form.is_published } : opts.askPublish ? { is_published: true } : {}),
        pinned: form.pinned,
        included: parseLines(form.included),
        not_included: parseLines(form.not_included),
        what_to_bring: parseLines(form.what_to_bring),
        // Пусто — NULL, «не записано»: пустую строку в условия не сохраняем.
        cancellation_policy: form.cancellation_policy.trim() || null,
        // Пустой выбор уходит как NULL, а не как пустая строка: «не выбрано»
        // и «выбрано ничего» — разные ответы, и схема (932) различает их.
        pickup_type: form.pickup_type || null,
        pickup_details: form.pickup_details.trim() || null,
        photos,
        // Роут пишет только перемену и проверяет, что место живое.
        main_place_id: mainPlace?.id ?? null,
        route_id: routeId,
        // Программа, правила, видео — только изменённое; подпись снимков —
        // когда автор назван.
        ...operatorExtrasBody(extrasLoaded, extras, photos),
      };

      // Незаполненный тип не отправляется вовсе: PATCH частичный, и «поле не
      // трогали» — не то же самое, что «поле пустое». Иначе Zod-enum отвергает
      // весь запрос из-за поля, которого оператор не касался (#1797).
      if (form.location_type) payload.location_type = form.location_type;
      if (form.activity_type) payload.activity_type = form.activity_type;

      const res = await fetch(`/api/hub/operator/tours/${tourId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      // Через общий разбор: пустое тело пятисотки раньше превращалось в
      // «Unexpected end of JSON input» вместо причины отказа.
      const { data, error: apiError } = await readApiResponse<{ success?: boolean; error?: string; pending?: { notice?: string } | null }>(res);
      if (apiError) throw new Error(apiError);
      if (!data?.success) throw new Error(data?.error || 'Ошибка сохранения');
      // Содержание ушло на проверку: «сохранено» без оговорки читалось бы как «на сайте».
      setPendingNotice(typeof data.pending?.notice === 'string' ? data.pending.notice : null);
      // Сохранённая связь теперь — выбор оператора (или снята): подпись
      // «связано по координатам» больше к ней не относится.
      setTour(prev => prev && ({
        ...prev,
        main_place_id: mainPlace?.id ?? null,
        main_place_name: mainPlace?.name ?? null,
        main_place_source: mainPlace
          ? (mainPlace.id === prev.main_place_id ? prev.main_place_source : 'operator')
          : null,
      }));
      setExtrasLoaded(extras);
      setSuccess(true);
      if (successTimer.current) clearTimeout(successTimer.current);
      successTimer.current = setTimeout(() => setSuccess(false), 3000);
      // Подписи снимков и «видит ли турист» после записи — с сервера: их
      // решает не форма (карта партнёра, шлюз каталога).
      try {
        const fresh = await fetch(`/api/hub/operator/tours/${tourId}`);
        const fj = await fresh.json() as { success?: boolean; data?: TourData };
        if (!fresh.ok || !fj.success || !fj.data) throw new Error(`HTTP ${fresh.status}`);
        const d = fj.data;
        setTour(prev => prev && ({ ...prev, photo_credits: d.photo_credits, on_storefront: d.on_storefront, moderation: d.moderation }));
      } catch {
        setError('Сохранено, но подписи фото и видимость для туристов не обновились — обновите страницу');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  }

  const inp = 'w-full px-3 py-2 text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] transition-colors';
  const lbl = 'block text-xs font-medium text-[var(--text-muted)] mb-1';
  const heading = 'text-xs font-semibold text-[var(--text-muted)] uppercase tracking-widest border-b border-[var(--border)] pb-1 mb-4';

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-6 h-6 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!tour) {
    return (
      <div className="p-6 text-center">
        <Mountain className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-2" />
        <p className="text-sm text-[var(--text-secondary)]">{error || 'Тур не найден'}</p>
        <button onClick={() => router.push('/hub/operator/tours')}
          className="mt-4 text-xs text-[var(--ocean)] hover:underline">
          Вернуться к турам
        </button>
      </div>
    );
  }

  return (
    <div className="p-5 lg:p-6 max-w-3xl mx-auto space-y-6">
      {/* Заголовок */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <button
            onClick={() => router.push('/hub/operator/tours')}
            className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] mb-2 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Все туры
          </button>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Редактирование тура</h1>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">#{tour.id} · {tour.title}</p>
          <div className="mt-1"><TouristViewLink tourId={tour.id} onStorefront={tour.on_storefront} /></div>
        </div>
        <div className="flex gap-2 shrink-0">
          <button onClick={() => router.push('/hub/operator/tours')}
            className="px-4 py-2 text-xs border border-[var(--border)] rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors">
            Отмена
          </button>
          <button onClick={() => handleSave()} disabled={saving}
            className="flex items-center gap-1.5 px-4 py-2 text-xs bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-lg font-medium transition-colors disabled:opacity-50">
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Сохранение...' : 'Сохранить'}
          </button>
        </div>
      </div>

      {/* Статус сохранения */}
      {success && !pendingNotice && (
        <div className="px-4 py-2 bg-[var(--success)]/10 border border-[var(--success)]/30 rounded-lg text-xs text-[var(--success)]">
          Изменения сохранены
        </div>
      )}
      {pendingNotice && (
        <div role="status" className="px-4 py-2 bg-[var(--warning)]/10 border border-[var(--warning)]/30 rounded-lg text-xs text-[var(--text-primary)]">
          {pendingNotice}
        </div>
      )}
      {error && (
        <div className="px-4 py-2 bg-[var(--danger)]/10 border border-[var(--danger)]/30 rounded-lg text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      {/* Статус и публикация */}
      <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3">
        <p className={heading}>Статус</p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.is_active} onChange={e => setF('is_active', e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]" />
            <span className="text-sm text-[var(--text-primary)]">Активен</span>
          </label>
          {publishesDirectly && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.is_published} onChange={e => setF('is_published', e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)]" />
              <span className="text-sm text-[var(--text-primary)]">Опубликован</span>
            </label>
          )}
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.pinned} onChange={e => setF('pinned', e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]" />
            <span className="text-sm text-[var(--text-primary)]">Закрепить наверху моей страницы</span>
          </label>
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          Закреплённые туры идут первыми на вашей странице на Ведаре, в порядке закрепления. Остальные — по началу сезона.
        </p>
        {tour.moderation && !publishesDirectly && (
          <TourModerationStatus
            moderation={tour.moderation}
            busy={saving || statusBusy}
            onAskPublish={() => handleSave({ askPublish: true })}
            onUnpublish={handleUnpublish}
            onWithdraw={handleWithdraw}
          />
        )}
        {tour.moderation?.direct && tour.moderation.pending && (
          <p className="text-xs text-[var(--text-muted)]">
            У владельца тура есть правка на проверке — она в очереди модерации. В этой форме — то, что сейчас на сайте.
          </p>
        )}
      </section>

      {/* Основное */}
      <section id="basics" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <p className={heading}>Основная информация</p>
        <div>
          <label className={lbl}>Название тура</label>
          <input className={inp} value={form.title} onChange={e => setF('title', e.target.value)} />
        </div>
        <div>
          <label className={lbl}>Короткое описание (до 500 символов)</label>
          <input className={inp} value={form.short_description} onChange={e => setF('short_description', e.target.value)} placeholder="Захватывающий тур на вулкан..." />
        </div>
        <div>
          <label className={lbl}>Полное описание</label>
          <textarea className={inp + ' min-h-[120px] resize-y'} value={form.description} onChange={e => setF('description', e.target.value)} />
        </div>
      </section>

      {/* Фотографии */}
      <section id="photos" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3">
        <p className={heading}>Фотографии ({photos.length})</p>
        {photos.length > 0 ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-3">
            {photos.map((photo, idx) => (
              <div key={idx}>
                <div className="relative group">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoSrc(photo, 640)}
                    alt={`Фото ${idx + 1}`}
                    className="w-full h-24 object-cover rounded-lg border border-[var(--border)]"
                    onError={e => { (e.target as HTMLImageElement).style.opacity = '0.3'; }}
                  />
                  <div className="absolute inset-0 bg-black/50 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center gap-1.5">
                    <button type="button"
                      onClick={() => setPhotos(p => p.filter((_, i) => i !== idx))}
                      className="p-1.5 bg-[var(--danger)] rounded-lg text-[var(--on-danger)] hover:bg-[var(--danger)]/80">
                      <X className="w-3.5 h-3.5" />
                    </button>
                    {idx > 0 && (
                      <button type="button"
                        onClick={() => setPhotos(p => { const a=[...p]; [a[idx-1],a[idx]]=[a[idx],a[idx-1]]; return a; })}
                        className="p-1.5 bg-[var(--bg-card)] rounded-lg text-[var(--text-primary)] text-xs font-bold hover:bg-[var(--bg-hover)]">←</button>
                    )}
                    {idx < photos.length - 1 && (
                      <button type="button"
                        onClick={() => setPhotos(p => { const a=[...p]; [a[idx],a[idx+1]]=[a[idx+1],a[idx]]; return a; })}
                        className="p-1.5 bg-[var(--bg-card)] rounded-lg text-[var(--text-primary)] text-xs font-bold hover:bg-[var(--bg-hover)]">→</button>
                    )}
                  </div>
                  {idx === 0 && (
                    <span className="absolute top-1 left-1 text-[9px] bg-[var(--accent)] text-white px-1.5 py-0.5 rounded font-medium">Главное</span>
                  )}
                </div>
                <p className="text-[10px] text-[var(--text-muted)] mt-1 truncate">{photoCaption(photo, tour.photo_credits ?? {})}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center py-6 border border-dashed border-[var(--border)] rounded-lg text-[var(--text-muted)] mb-3">
            <Images className="w-6 h-6 mb-2" />
            <p className="text-xs">Нет фотографий</p>
          </div>
        )}
        {/* Upload from file */}
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleFileUpload(f); }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-[var(--accent)] text-[var(--accent)] rounded-lg hover:bg-[var(--accent)]/10 transition-colors disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {uploading ? 'Загружается...' : 'Загрузить фото с устройства'}
          </button>
        </div>
        {/* Or add by URL */}
        <div className="flex gap-2">
          <input
            className={inp + ' flex-1'}
            value={newPhotoUrl}
            onChange={e => setNewPhotoUrl(e.target.value)}
            placeholder="https://... или /images/tours/photo.jpg"
            onKeyDown={e => {
              if (!isImeKeyEvent(e.nativeEvent) && e.key === 'Enter' && newPhotoUrl.trim()) {
                e.preventDefault();
                setPhotos(p => [...p, newPhotoUrl.trim()]);
                setNewPhotoUrl('');
              }
            }}
          />
          <button type="button"
            onClick={() => {
              if (newPhotoUrl.trim()) {
                setPhotos(p => [...p, newPhotoUrl.trim()]);
                setNewPhotoUrl('');
              }
            }}
            className="flex items-center gap-1.5 px-4 py-2 text-sm bg-[var(--bg-hover)] text-[var(--text-primary)] rounded-lg hover:bg-[var(--border)] transition-colors whitespace-nowrap border border-[var(--border)]">
            <Plus className="w-4 h-4" /> По URL
          </button>
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">Первое фото — главное на карточке. Hover → удалить или поменять порядок.</p>
        <PhotoCreditField photos={photos} credits={tour.photo_credits ?? {}} value={extras} onChange={setExtras} />
      </section>

      <TourVideosSection value={extras} onChange={setExtras} />

      {/* Категории */}
      <section id="location" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <p className={heading}>Категории и место</p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl}>Тип локации</label>
            <select className={inp} value={form.location_type} onChange={e => setF('location_type', e.target.value)}>
              {/*
                Пустое значение — настоящее состояние записи, а не ошибка формы:
                у туров из импорта и старых миграций location_type NULL. До 11.09
                форма молча слала это NULL дальше, Zod резал весь PATCH, и тур
                нельзя было сохранить ВООБЩЕ (#1797).
              */}
              <option value="">— не указано —</option>
              {LOCATION_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Тип активности</label>
            <select className={inp} value={form.activity_type} onChange={e => setF('activity_type', e.target.value)}>
              <option value="">— не указано —</option>
              {ACTIVITY_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className={lbl}>Название места</label>
          <input className={inp} value={form.location_name} onChange={e => setF('location_name', e.target.value)} placeholder="Авачинский вулкан" />
        </div>
        <MainPlacePicker
          value={mainPlace}
          savedId={tour.main_place_id ?? null}
          savedSource={asMainPlaceSource(tour.main_place_source)}
          onChange={setMainPlace}
        />
        <TourRouteSelect value={routeId} onChange={setRouteId} />
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl}><MapPin className="w-3 h-3 inline mr-1" />Широта</label>
            <input type="number" step="0.0001" className={inp} value={form.latitude} onChange={e => setF('latitude', e.target.value)} placeholder="53.0" />
          </div>
          <div>
            <label className={lbl}><MapPin className="w-3 h-3 inline mr-1" />Долгота</label>
            <input type="number" step="0.0001" className={inp} value={form.longitude} onChange={e => setF('longitude', e.target.value)} placeholder="158.0" />
          </div>
        </div>
      </section>

      {/* Цена */}
      <section id="price" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <p className={heading}>Цена и участники</p>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className={lbl}><DollarSign className="w-3 h-3 inline mr-1" />Цена (₽)</label>
            <input type="number" min="0" className={inp} value={form.base_price} onChange={e => setF('base_price', e.target.value)} />
            {/*
              Предупреждение, а не запрет: цену назначает оператор, и дешёвый
              тур бывает. Но «8 ₽» — почти всегда опечатка или цена в тысячах,
              и узнать об этом лучше здесь, чем от туриста на витрине (#1797).
            */}
            {form.base_price !== '' && Number(form.base_price) > 0 && Number(form.base_price) < SUSPICIOUS_PRICE_RUB && (
              <p className="text-[11px] mt-1" style={{ color: 'var(--warning)' }}>
                Цена ниже {SUSPICIOUS_PRICE_RUB.toLocaleString('ru-RU')} ₽ — проверьте, не опечатка ли
              </p>
            )}
          </div>
          <div>
            <label className={lbl}>Старая цена</label>
            <input type="number" min="0" className={inp} value={form.price_old} onChange={e => setF('price_old', e.target.value)} placeholder="Зачёркнутая" />
          </div>
          <div>
            <label className={lbl}>Единица цены</label>
            <select className={inp} value={form.price_unit} onChange={e => setF('price_unit', e.target.value)}>
              <option value="per_person">за человека</option>
              <option value="per_tour">за тур</option>
              <option value="per_day_per_person">за день/чел.</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl}><Users className="w-3 h-3 inline mr-1" />Макс. участников</label>
            <input type="number" min="1" className={inp} value={form.max_participants} onChange={e => setF('max_participants', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Мин. участников</label>
            <input type="number" min="1" className={inp} value={form.min_participants} onChange={e => setF('min_participants', e.target.value)} placeholder="Не указано" />
          </div>
        </div>
      </section>

      {/* Длительность и сезон */}
      <section id="duration" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <p className={heading}>Длительность и сезон</p>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className={lbl}><Clock className="w-3 h-3 inline mr-1" />Длительность (ч.)</label>
            <input type="number" min="0" step="0.5" className={inp} value={form.duration_hours} onChange={e => setF('duration_hours', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Тип</label>
            <select className={inp} value={form.duration_type} onChange={e => setF('duration_type', e.target.value)}>
              <option value="">— не указано —</option>
              <option value="day">Однодневный</option>
              <option value="multi_day">Многодневный</option>
            </select>
          </div>
          <div>
            <label className={lbl}>Дней (если многодн.)</label>
            <input type="number" min="1" className={inp} value={form.multi_day_count} onChange={e => setF('multi_day_count', e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl}>Начало сезона</label>
            <input type="date" className={inp} value={form.season_start} onChange={e => setF('season_start', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Конец сезона</label>
            <input type="date" className={inp} value={form.season_end} onChange={e => setF('season_end', e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={lbl}>Сложность</label>
            <select className={inp} value={form.difficulty} onChange={e => setF('difficulty', e.target.value)}>
              <option value="">Не указано</option>
              {DIFFICULTY_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.seasonal_only} onChange={e => setF('seasonal_only', e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)]" />
              <span className="text-sm text-[var(--text-primary)]">Только в сезон</span>
            </label>
          </div>
        </div>
      </section>

      <TourProgramSection value={extras} onChange={setExtras} />

      {/* Состав тура */}
      <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <p className={heading}>Состав тура</p>
        <div>
          <label className={lbl}>Включено (каждый пункт — с новой строки)</label>
          <textarea className={inp + ' min-h-[80px] resize-y font-mono text-xs'} value={form.included}
            onChange={e => setF('included', e.target.value)} placeholder={'Трансфер\nОбед\nСнаряжение'} />
        </div>
        <div>
          <label className={lbl}>Не включено</label>
          <textarea className={inp + ' min-h-[60px] resize-y font-mono text-xs'} value={form.not_included}
            onChange={e => setF('not_included', e.target.value)} placeholder={'Страховка\nАвиабилеты'} />
        </div>
        <div>
          <label className={lbl}>Что взять с собой</label>
          <textarea className={inp + ' min-h-[60px] resize-y font-mono text-xs'} value={form.what_to_bring}
            onChange={e => setF('what_to_bring', e.target.value)} placeholder={'Удобная обувь\nДождевик'} />
        </div>
        {/* Якоря pickup/cancellation — для экрана «Чего не хватает турам» (lib/operator/blocker-targets). */}
        <div id="pickup" className="scroll-mt-20">
          <label className={lbl}>Как турист попадает на тур</label>
          <select className={inp} value={form.pickup_type} onChange={e => setF('pickup_type', e.target.value)}>
            <option value="">Не выбрано</option>
            <option value="hotel_pickup">Забираем сами (от отеля или из района)</option>
            <option value="meeting_point">Встречаемся в назначенном месте</option>
            <option value="self_drive">Турист добирается сам</option>
          </select>
          <textarea className={inp + ' min-h-[60px] resize-y text-xs mt-2'} value={form.pickup_details}
            onChange={e => setF('pickup_details', e.target.value)}
            placeholder={form.pickup_type === 'hotel_pickup'
              ? 'Забираем из Петропавловска, Елизова и Паратунки. Время согласуем накануне вечером.'
              : form.pickup_type === 'meeting_point'
                ? 'Сбор у стелы на въезде в Елизово, 07:30. Парковка бесплатная.'
                : 'Дорога грунтовая, последние 12 км — только внедорожник.'} />
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            {form.pickup_type === '' ? 'Пока не выбрано, тур нельзя выложить на чужие витрины: покупатель обязан знать, ждать его или ехать самому.'
              : form.pickup_type === 'self_drive' ? 'Подробности необязательны — куда ехать, скажут координаты тура. Но описание дороги снимает половину вопросов.'
              : 'Без подробностей ответ бесполезен: напишите границы забора или адрес и время.'}
          </p>
        </div>
        <div id="cancellation" className="scroll-mt-20">
          <label className={lbl}>Условия отмены и возврата</label>
          <textarea className={inp + ' min-h-[60px] resize-y text-xs'} value={form.cancellation_policy}
            onChange={e => setF('cancellation_policy', e.target.value)}
            placeholder={'Бесплатная отмена за 48 часов до начала; позже удерживается 30% стоимости. При отмене по погоде — полный возврат или перенос.'} />
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            Пока поле пустое, карточка тура блок не показывает, а Кузьмич на вопрос об отмене направляет к вам — условия он не выдумывает.
          </p>
        </div>
      </section>

      <TourSafetySection value={extras} onChange={setExtras} />

      {/* Расписание / доступность */}
      <section id="schedule" className="scroll-mt-20 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <p className={heading} style={{ marginBottom: 0 }}>
            <CalendarDays className="w-3.5 h-3.5 inline mr-1.5" />
            Расписание (ближайшие даты туров)
          </p>
          <button type="button" onClick={loadAvail} disabled={availLoading}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors">
            {availLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Обновить'}
          </button>
        </div>

        {/* Как тур выезжает (#3476): сохраняется общей кнопкой карточки */}
        <TourScheduleKind
          value={form.schedule_kind}
          onChange={(v) => setF('schedule_kind', v)}
          seasonStart={form.season_start}
          seasonEnd={form.season_end}
        />

        {/* Добавить дату — исход «записано, но туристам не видно» назван (TourDateAdd) */}
        <TourDateAdd tourId={String(tourId)} onAdded={loadAvail} onError={setError} />

        {/* Закрыть день — исключение календаря (#3476 шаг 4) */}
        <TourClosedDays tourId={String(tourId)} closed={closedDays} onChanged={loadAvail} onError={setError} />

        {/* Existing slots */}
        {availLoading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : avail.length === 0 ? (
          <p className="text-xs text-center py-4" style={{ color: 'var(--text-muted)' }}>
            Дат пока нет. Добавьте первую дату выше — туристы смогут бронировать конкретные числа.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {avail.map(slot => {
              const dateStr = formatDateOnly(slot.date, { weekday: 'short', day: 'numeric', month: 'short' });
              const pct = slot.available_slots > 0 ? Math.round((slot.booked_slots / slot.available_slots) * 100) : 0;
              const isFull = slot.booked_slots >= slot.available_slots;
              return (
                <div key={slot.id} className="flex items-center gap-3 px-3 py-2 rounded-lg border border-[var(--border)] hover:border-[var(--accent)]/30 transition-colors">
                  <CalendarDays className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <span className="text-sm font-medium w-36 shrink-0" style={{ color: 'var(--text-primary)' }}>{dateStr}</span>
                  <div className="flex-1 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--bg-hover)' }}>
                      <div className="h-full rounded-full transition-all" style={{
                        width: `${pct}%`,
                        background: isFull ? 'var(--danger)' : pct > 70 ? 'var(--warning)' : 'var(--success)',
                      }} />
                    </div>
                    <span className="text-xs whitespace-nowrap" style={{ color: isFull ? 'var(--danger)' : 'var(--text-muted)' }}>
                      {slot.booked_slots}/{slot.available_slots} мест
                    </span>
                    {slot.vedar_seats === true && (
                      <span className="text-xs whitespace-nowrap" data-testid="vedar-seats-tag" style={{ color: 'var(--warning)' }}>
                        {VEDAR_SEATS_OPERATOR_TAG}
                      </span>
                    )}
                  </div>
                  {slot.base_price_override && (
                    <span className="text-xs font-medium shrink-0" style={{ color: 'var(--accent)' }}>
                      {Number(slot.base_price_override).toLocaleString('ru-RU')} ₽
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {avail.some(s => s.vedar_seats === true) && (
          <p className="text-xs" data-testid="vedar-seats-note" style={{ color: 'var(--text-secondary)' }}>
            {VEDAR_SEATS_OPERATOR_NOTE}
          </p>
        )}
        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
          Туристы видят только даты с свободными местами. Занятые даты скрыты автоматически.
        </p>
      </section>

      {/* Кнопка внизу */}
      <div className="flex justify-end gap-3 pb-6">
        <button onClick={() => router.push('/hub/operator/tours')}
          className="px-5 py-2.5 text-sm border border-[var(--border)] rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors">
          Отмена
        </button>
        <button onClick={() => handleSave()} disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 text-sm bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-lg font-medium transition-colors disabled:opacity-50">
          <Save className="w-4 h-4" />
          {saving ? 'Сохранение...' : 'Сохранить изменения'}
        </button>
      </div>
    </div>
  );
}
