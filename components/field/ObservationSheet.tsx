'use client';

/**
 * Наблюдение с экрана маршрута (владелец 27.08).
 *
 * Перенос с главной: там форма (TrailReportSheet) жила без контекста —
 * координаты просили отдельной кнопкой, фото не было, а без сети текст
 * ПРОПАДАЛ. На экране «На маршруте» координаты и офлайн-статус система
 * знает сама; человеку остаются категория, описание и снимок.
 *
 * Дисциплина отправки — та же, что у полевых проверок (/field-check), и
 * правило у них одно (lib/offline/outbox, #2448): СНАЧАЛА на диск
 * (IndexedDB), потом попытка отправить; досыл идёт на старте приложения и
 * при возврате сети на любой странице (lib/offline/field-queues). Фото не
 * блокирует наблюдение: сначала уходят текст и координаты, затем снимки по
 * одному (см. /api/safety/reports/photo), и запись живёт, пока не довезены
 * все. Наблюдение, которое сервер не примет никогда (мат, координаты вне
 * края), очередь не держит: оно откладывается с причиной, и форма
 * показывает его человеку — исправить или удалить.
 *
 * Состояние пути (#5040, миграция 1676): снег, брод, дорога — по три
 * ступени одним нажатием. Отметка сама и есть наблюдение, описание к ней
 * необязательно: уходит название отметки («Брод: по колено»).
 *
 * Категории — полевые (миграция 917): Медведь, Животное, Растение,
 * Опасность, Тропа, Другое. «Медведь» — отдельной кнопкой (#2095): из
 * подтверждённых `bear` строится медвежья зона геофенса
 * (lib/safety/bear-sightings), а «Животное» туда не попадает — медведь,
 * отмеченный как «животное», предупреждал бы только модератора. Кнопка сохранения честна о судьбе записи: онлайн —
 * «Отправить», без сети — «Сохранить — отправится, когда появится сеть».
 */

import { useModalDialog } from '@/hooks/use-modal-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PawPrint, Rabbit, Leaf, AlertTriangle, Footprints, MoreHorizontal, Camera, ImagePlus, MapPin, X, CheckCircle2 } from 'lucide-react';
import { shrinkPhoto } from '@/lib/images/shrink-photo';
import {
  queueTrailObservation, listTrailObservations, deleteTrailObservation,
  type TrailObservationDraft,
} from '@/lib/offline/db';
import {
  flushTrailObservations, installFieldQueuesFlush, sendWithoutDisk, discardTrailObservation,
  TRAIL_OBSERVATIONS, TRAIL_OBSERVATION_QUEUE_EVENT,
} from '@/lib/offline/field-queues';
import { QueueRefusals, type RefusalRow } from '@/components/field/QueueRefusals';
import { REPORT_TYPE_LABELS, TRAIL_CONDITION_GROUPS, isTrailCondition, optionsOf } from '@/lib/safety/report-type-labels';

const PHOTO_LIMIT = 3;
/** Полевая цель под палец в перчатке — не меньше 44 px, лучше больше. */
const TAP = 48;

const CATEGORIES = [
  { value: 'bear', label: 'Медведь', icon: PawPrint },
  { value: 'animal', label: 'Другое животное', icon: Rabbit },
  { value: 'plant', label: 'Растение', icon: Leaf },
  { value: 'hazard', label: 'Опасность', icon: AlertTriangle },
  { value: 'trail', label: 'Тропа', icon: Footprints },
  { value: 'other', label: 'Другое', icon: MoreHorizontal },
] as const;

/**
 * Очередь наблюдений: счётчик для бейджа — всё, что лежит на телефоне, и
 * ждущее сети, и не принятое сервером (его форма покажет списком).
 * Досыл ставится на всё приложение: старт и возврат сети.
 */
export function useTrailObservationQueue(): number {
  const [len, setLen] = useState(0);

  const refresh = useCallback(() => {
    void listTrailObservations().then(q => setLen(q.length)).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    installFieldQueuesFlush();
    window.addEventListener(TRAIL_OBSERVATION_QUEUE_EVENT, refresh);
    return () => window.removeEventListener(TRAIL_OBSERVATION_QUEUE_EVENT, refresh);
  }, [refresh]);

  return len;
}

function logDeleteFailure(what: string, err: unknown): void {
  console.error(`[очередь: наблюдения] ${what} не удалено с телефона:`, err instanceof Error ? err.message : String(err));
}

function categoryLabel(value: string): string {
  return CATEGORIES.find(c => c.value === value)?.label ?? REPORT_TYPE_LABELS[value] ?? 'Наблюдение';
}

function queuedAtLabel(ms: number): string {
  return new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

interface ObservationSheetProps {
  open: boolean;
  onClose: () => void;
  /** Текущий фикс с экрана маршрута; null — экран его ещё не поймал. */
  lat: number | null;
  lng: number | null;
}

type SendState = 'idle' | 'saving' | 'sent' | 'queued';

const DISCARD_CONFIRM = 'Удалить наблюдение с телефона? Сервер его не принял, и само оно не уйдёт.';

export function ObservationSheet({ open, onClose, lat, lng }: ObservationSheetProps) {
  const [category, setCategory] = useState<string>('animal');
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [state, setState] = useState<SendState>('idle');
  const [error, setError] = useState<string | null>(null);
  /** Отложенные сервером наблюдения: сами не уйдут, решает человек. */
  const [refusals, setRefusals] = useState<TrailObservationDraft[]>([]);
  /** Какое отложенное наблюдение сейчас исправляется в форме. */
  const [replacingId, setReplacingId] = useState<string | null>(null);
  /** Наблюдение ушло, а снимок к нему сервер не принял. */
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const reset = useCallback(() => {
    setCategory('animal');
    setText('');
    setPhotos([]);
    setState('idle');
    setError(null);
    setReplacingId(null);
    setPhotoNote(null);
  }, []);

  // Шторка с затемнением — модальная: фокус внутрь, Escape закрывает (не во
  // время сохранения), фокус возвращается на кнопку «Наблюдение»
  // (hooks/use-modal-dialog).
  const sheetRef = useRef<HTMLDivElement>(null);
  useModalDialog(sheetRef, onClose, () => state !== 'saving', open);

  const loadRefusals = useCallback(() => {
    void listTrailObservations()
      .then(q => setRefusals(q.filter(i => i.rejected)))
      // Хранилище закрыто (приватный режим): очереди нет — откладывать нечего.
      .catch(() => setRefusals([]));
  }, []);

  useEffect(() => {
    if (!open) return;
    loadRefusals();
    window.addEventListener(TRAIL_OBSERVATION_QUEUE_EVENT, loadRefusals);
    return () => window.removeEventListener(TRAIL_OBSERVATION_QUEUE_EVENT, loadRefusals);
  }, [open, loadRefusals]);

  const editRefused = useCallback((item: TrailObservationDraft) => {
    setCategory(item.reportType);
    setText(item.text);
    setPhotos(item.photos);
    setReplacingId(item.id);
    setError(`Сервер не принял: ${item.rejected?.reason ?? 'причина не названа'}. Исправьте и отправьте снова.`);
  }, []);

  const discardRefused = useCallback((item: TrailObservationDraft) => {
    if (!window.confirm(DISCARD_CONFIRM)) return;
    void discardTrailObservation(item.id).catch((err: unknown) => {
      setError(`Удалить не вышло: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, []);

  const addPhotos = useCallback(async (files: FileList | null) => {
    if (!files) return;
    const room = PHOTO_LIMIT - photos.length;
    const added: string[] = [];
    for (const f of Array.from(files).slice(0, room)) {
      const b64 = await shrinkPhoto(f);
      if (b64) added.push(b64);
    }
    if (added.length > 0) setPhotos(p => [...p, ...added]);
  }, [photos.length]);

  const submit = useCallback(async () => {
    // Отметка состояния пути говорит сама за себя: без описания уходит её название.
    const condition = isTrailCondition(category);
    const trimmed = text.trim() || (condition ? categoryLabel(category) : '');
    if (trimmed.length < 3) {
      setError('Опишите наблюдение — хотя бы пару слов');
      return;
    }
    setError(null);
    setState('saving');

    const draft: TrailObservationDraft = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      reportType: category,
      text: trimmed,
      lat, lng,
      photos,
      queuedAt: Date.now(),
    };

    // Сначала на диск: наблюдение существует независимо от исхода отправки.
    let onDisk = true;
    try {
      await queueTrailObservation(draft);
    } catch {
      onDisk = false;
    }

    let left: TrailObservationDraft | null;
    if (onDisk) {
      // Исправленное отложенное заменяет прежнее: новое уже на диске, старое убираем.
      if (replacingId) await deleteTrailObservation(replacingId).catch((err: unknown) => logDeleteFailure('прежнее отложенное', err));
      window.dispatchEvent(new Event(TRAIL_OBSERVATION_QUEUE_EVENT));
      await flushTrailObservations();
      left = await listTrailObservations()
        .then(q => q.find(i => i.id === draft.id) ?? null)
        // Не прочитали очередь — наблюдение на диске, считаем, что ждёт.
        .catch(() => draft);
    } else {
      // Приватный режим или переполненный диск: очереди нет, шлём напрямую
      // тем же правилом — и честно скажем, если не вышло.
      left = await sendWithoutDisk(TRAIL_OBSERVATIONS, draft);
    }
    setReplacingId(null);

    if (left === null) {
      setState('sent');
    } else if (left.rejected?.part === 'record') {
      // Сервер не примет его таким никогда: форма остаётся заполненной.
      setReplacingId(onDisk ? draft.id : null);
      setError(`Сервер не принял наблюдение: ${left.rejected.reason}. Исправьте и отправьте снова.`);
      setState('idle');
    } else if (left.rejected?.part === 'photo') {
      // Наблюдение ушло, снимок — нет. Человек видит это сейчас — запись-уведомление не держим.
      if (onDisk) await deleteTrailObservation(draft.id).catch((err: unknown) => logDeleteFailure('уведомление о снимке', err));
      setPhotoNote(`Снимок сервер не принял: ${left.rejected.reason}`);
      setState('sent');
    } else if (onDisk) {
      setState('queued');
    } else if (left.sentReportId) {
      // Без диска: текст ушёл, снимки — нет. Повторять текст нельзя — задвоится.
      setPhotoNote('Снимки не ушли: связь оборвалась, а сохранить их на телефоне не вышло.');
      setState('sent');
    } else {
      setError('Сохранить на телефоне не вышло, и отправить сейчас тоже: наблюдение не сохранено. Не закрывайте форму и отправьте, когда появится связь.');
      setState('idle');
    }
    window.dispatchEvent(new Event(TRAIL_OBSERVATION_QUEUE_EVENT));
  }, [text, category, lat, lng, photos, replacingId]);

  if (!open) return null;

  const online = typeof navigator === 'undefined' || navigator.onLine;
  const refusalRows = refusals.filter(r => r.id !== replacingId).map((r): RefusalRow => ({
    id: r.id,
    title: `${categoryLabel(r.reportType)} · ${queuedAtLabel(r.queuedAt)}`,
    excerpt: r.text,
    reason: r.rejected?.part === 'photo'
      ? `наблюдение ушло, снимок не принят: ${r.rejected.reason}`
      : r.rejected?.reason ?? 'причина не названа',
    photos: r.photos,
    actions: r.rejected?.part === 'record'
      ? [
        { label: 'Исправить', onPress: () => editRefused(r) },
        { label: 'Удалить', onPress: () => discardRefused(r) },
      ]
      : [{ label: 'Удалить', onPress: () => discardRefused(r) }],
  }));

  return (
    <div ref={sheetRef} className="fixed inset-0 z-[1100] flex items-end" role="dialog" aria-modal="true" aria-label="Новое наблюдение">
      <button className="absolute inset-0 bg-black/50" onClick={onClose} aria-label="Закрыть" />
      <div
        className="relative w-full max-h-[85vh] overflow-y-auto rounded-t-2xl border-t p-5"
        style={{
          background: 'var(--bg-card)',
          borderColor: 'var(--border)',
          paddingBottom: 'calc(20px + env(safe-area-inset-bottom))',
        }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-playfair)' }}>
            Новое наблюдение
          </h2>
          <button
            onClick={() => { reset(); onClose(); }}
            className="flex items-center justify-center rounded-full"
            style={{ width: 44, height: 44, background: 'var(--bg-hover)' }}
            aria-label="Закрыть"
          >
            <X className="w-5 h-5 text-[var(--text-muted)]" />
          </button>
        </div>

        {state === 'sent' || state === 'queued' ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <CheckCircle2 className="w-10 h-10" style={{ color: 'var(--success)' }} />
            <p className="font-semibold text-[var(--text-primary)]">
              {state === 'sent' ? 'Наблюдение отправлено' : 'Сохранено на телефоне'}
            </p>
            <p className="text-sm text-[var(--text-secondary)] max-w-[36ch]">
              {state === 'sent'
                ? 'Появится в радаре после проверки модератором.'
                : 'Отправится само, когда появится сеть. Ничего не потеряется.'}
            </p>
            {state === 'sent' && photoNote ? (
              <p className="text-sm text-[var(--text-secondary)] max-w-[36ch]">
                {photoNote}
              </p>
            ) : null}
            <button onClick={() => { reset(); onClose(); }} className="ds-btn ds-btn-secondary mt-2 text-sm">
              Готово
            </button>
          </div>
        ) : (
          <>
            {/* Отложенные сервером: сами не уйдут — исправить или удалить */}
            {refusalRows.length > 0 && (
              <div className="mb-4">
                <QueueRefusals rows={refusalRows} />
              </div>
            )}

            {/* Фото: не блокирует наблюдение — можно отправить и без снимка */}
            <div className="flex gap-3 mb-4">
              <div className="flex flex-wrap gap-2 flex-1">
                {photos.map((p, i) => (
                  <div key={i} className="relative w-16 h-16 rounded-lg overflow-hidden bg-[var(--bg-hover)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`data:image/jpeg;base64,${p}`} alt={`Снимок ${i + 1}`} className="w-full h-full object-cover" />
                    <button
                      onClick={() => setPhotos(ph => ph.filter((_, j) => j !== i))}
                      className="absolute top-0.5 right-0.5 rounded-full bg-black/60 p-1"
                      aria-label="Убрать снимок"
                    >
                      <X className="w-3 h-3 text-white" />
                    </button>
                  </div>
                ))}
                {photos.length < PHOTO_LIMIT && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => cameraRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs"
                      style={{ width: 76, height: 64, borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      <Camera className="w-4 h-4" /> Камера
                    </button>
                    <button
                      onClick={() => galleryRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs"
                      style={{ width: 76, height: 64, borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      <ImagePlus className="w-4 h-4" /> Из галереи
                    </button>
                  </div>
                )}
              </div>
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={e => { void addPhotos(e.target.files); e.target.value = ''; }} />
              <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden"
                onChange={e => { void addPhotos(e.target.files); e.target.value = ''; }} />
            </div>

            {/* Категории */}
            <div className="flex flex-wrap gap-2 mb-4">
              {CATEGORIES.map(c => {
                const active = category === c.value;
                const Icon = c.icon;
                return (
                  <button
                    key={c.value}
                    onClick={() => setCategory(c.value)}
                    aria-pressed={active}
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors duration-200"
                    style={{
                      minHeight: 40,
                      background: active ? 'var(--accent)' : 'var(--bg-hover)',
                      color: active ? '#FFFFFF' : 'var(--text-secondary)',
                      border: active ? '1px solid transparent' : '1px solid var(--border)',
                    }}
                  >
                    <Icon className="w-4 h-4" /> {c.label}
                  </button>
                );
              })}
            </div>

            {/* Состояние пути: одна отметка — одно наблюдение (#5040) */}
            <fieldset className="mb-4 space-y-2" aria-label="Состояние пути">
              <legend className="text-sm font-medium text-[var(--text-primary)] mb-1.5">Состояние пути</legend>
              {TRAIL_CONDITION_GROUPS.map(g => (
                <div key={g.key} className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)] w-full">{g.title}</span>
                  {optionsOf(g).map(o => {
                    const active = category === o.value;
                    return (
                      <button
                        key={o.value}
                        onClick={() => setCategory(o.value)}
                        aria-pressed={active}
                        aria-label={`${g.title}: ${o.word}`}
                        className="inline-flex items-center rounded-full px-3.5 text-sm font-medium transition-colors duration-200"
                        style={{
                          minHeight: 40,
                          background: active ? 'var(--accent)' : 'var(--bg-hover)',
                          color: active ? 'var(--on-accent)' : 'var(--text-secondary)',
                          border: active ? '1px solid transparent' : '1px solid var(--border)',
                        }}
                      >
                        {o.word}
                      </button>
                    );
                  })}
                </div>
              ))}
            </fieldset>

            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">
              {isTrailCondition(category) ? 'Подробности, если есть' : 'Что заметили?'}
            </label>
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder={isTrailCondition(category) ? 'Необязательно: уйдёт отметка' : 'Короткое описание'}
              className="ds-input w-full text-sm resize-none mb-3"
            />

            {/* Координаты — от экрана маршрута, отдельной кнопки не нужно */}
            <p className="flex items-center gap-2 text-sm mb-4" style={{ color: lat != null ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
              <MapPin className="w-4 h-4 shrink-0" style={{ color: lat != null ? 'var(--ocean)' : 'var(--text-muted)' }} />
              {lat != null && lng != null
                ? `Координаты сохранены · ${lat.toFixed(4)}, ${lng.toFixed(4)}`
                : 'Без координат: GPS ещё не поймал точку — наблюдение уйдёт без привязки'}
            </p>

            {error && <p className="text-sm mb-3" style={{ color: 'var(--danger)' }}>{error}</p>}

            <button
              onClick={() => void submit()}
              disabled={state === 'saving'}
              className="ds-btn ds-btn-primary w-full justify-center text-sm disabled:opacity-60"
              style={{ minHeight: TAP }}
            >
              {state === 'saving'
                ? 'Сохраняю...'
                : online ? 'Отправить наблюдение' : 'Сохранить — отправится, когда появится сеть'}
            </button>
            <p className="text-xs text-center mt-2" style={{ color: 'var(--text-muted)' }}>
              Появится в радаре после проверки модератором.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
