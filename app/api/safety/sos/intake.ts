/**
 * Разбор тела SOS: негодное поле не отвергает сигнал.
 *
 * До 23.12 тело судилось одной схемой, и одно поле решало за весь сигнал. Два
 * номера в поле «телефон» (39 знаков при пределе 30) давали 400: ни строки в
 * базе, ни тревоги. Человек видел «Сохранено — отправим при появлении сети», а
 * офлайн-очередь слала тот же отвергнутый сигнал снова и снова.
 *
 * Теперь поле судится само за себя: годное берётся, длинное обрезается с «…»,
 * негодное не берётся и называется дежурному вместе с тем, что пришло. Дежурный
 * решит, что это было; выдуманной координаты или номера он не увидит (§4.0).
 *
 * Файл лежит рядом с роутом, чтобы быть в той же защищённой зоне (§7).
 */
import { z } from 'zod';
import { oneLine } from '@/lib/security/one-line';

/** Обрезать с «…», не разрывая знак из двух половин: дежурный видит, что это не всё. */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** Число вместо строки — тоже ответ: телефон могли прислать без кавычек. */
const text = z.union([z.string(), z.number()]).transform(String);
/** Короткое значение — одной строкой: своей строки в тревоге оно не создаёт. */
const line = (max: number) => text.transform((v) => clip(oneLine(v), max));

/**
 * Пределы — чтобы тревога помещалась в одно сообщение Telegram (4096 знаков):
 * длиннее он не принимает вовсе. Точность — в границах колонки numeric(10,2).
 */
const FIELDS = {
  latitude:       z.number().min(-90).max(90),
  longitude:      z.number().min(-180).max(180),
  lat:            z.number().min(-90).max(90),
  lng:            z.number().min(-180).max(180),
  accuracy:       z.number().min(0).max(99_999_999),
  // Сообщение остаётся таким, каким его написал человек. Нулевой байт
  // PostgreSQL не хранит: с ним не записался бы весь сигнал.
  message:        text.transform((v) => clip(v.split('\0').join(''), 2000)),
  emergency_type: line(120),
  sessionId:      line(200),
  tourist_name:   line(120),
  tourist_phone:  line(200),
  // Поля mesh-ретрансляции — проставляются узлом-ретранслятором
  source:         z.enum(['direct', 'mesh_relay']),
  relayed_by:     line(64),
} as const;

type Field = keyof typeof FIELDS;

const LABELS: Record<Field | 'body', string> = {
  latitude: 'широта', longitude: 'долгота', lat: 'широта', lng: 'долгота',
  accuracy: 'точность', message: 'сообщение', emergency_type: 'тип', sessionId: 'сессия',
  tourist_name: 'имя', tourist_phone: 'телефон', source: 'источник', relayed_by: 'узел',
  body: 'тело сигнала',
};

export interface LostField {
  field: Field | 'body';
  /** Какое поле не разобрано — словами. */
  label: string;
  /** Что пришло вместо него — коротко. Одной строкой и без разметки его делает сборщик тревоги. */
  raw: string;
}

export type SosSignal = { [K in Field]: z.output<(typeof FIELDS)[K]> | null };

function lost(field: Field | 'body', value: unknown, max = 60): LostField {
  const plain = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  return { field, label: LABELS[field], raw: plain ? clip(String(value), max) : 'не текст и не число' };
}

/** Поля, которыми человек говорит о себе и о беде: не прочитали такое — содержание в сигнале всё равно было. */
const ABOUT_PERSON: ReadonlySet<Field | 'body'> = new Set([
  'latitude', 'longitude', 'lat', 'lng', 'message', 'emergency_type', 'tourist_name', 'tourist_phone',
]);
export const lostContent = (missed: LostField[]): boolean => missed.some((l) => ABOUT_PERSON.has(l.field));

/** Широта и долгота одного места; половины может не быть. */
export interface SosPoint { lat: number | null; lng: number | null }

/** Разобрать тело сигнала. Не бросает и не отказывает ни при каком теле. */
export function readSosSignal(body: unknown): { signal: SosSignal; point: SosPoint; lost: LostField[] } {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  const fields = (isObject ? body : {}) as Record<string, unknown>;
  const missed: LostField[] = isObject || body == null ? [] : [lost('body', body, 200)];

  // null и отсутствие — «не указано», а не ошибка: /sos шлёт null при отказе
  // GPS и пустых полях (#4333).
  const read = <K extends Field>(key: K): SosSignal[K] => {
    const value = fields[key];
    if (value == null) return null;
    const parsed = FIELDS[key].safeParse(value);
    if (parsed.success) return parsed.data as SosSignal[K];
    missed.push(lost(key, value));
    return null;
  };

  const signal: SosSignal = {
    latitude: read('latitude'), longitude: read('longitude'), lat: read('lat'), lng: read('lng'),
    accuracy: read('accuracy'), message: read('message'), emergency_type: read('emergency_type'),
    sessionId: read('sessionId'), tourist_name: read('tourist_name'), tourist_phone: read('tourist_phone'),
    source: read('source'), relayed_by: read('relayed_by'),
  };

  // Приём знает два соглашения: latitude/longitude и lat/lng. Точка — только из
  // одного: широта из одного и долгота из другого могли бы указать место, где
  // человека нет. Лишняя половина точкой не становится, но дежурный её видит.
  const pairs = [
    { lat: signal.latitude, lng: signal.longitude, names: ['latitude', 'longitude'] as const },
    { lat: signal.lat, lng: signal.lng, names: ['lat', 'lng'] as const },
  ];
  const whole = pairs.find((p) => p.lat !== null && p.lng !== null);
  const point = whole ?? pairs.find((p) => p.lat !== null || p.lng !== null) ?? pairs[0];
  if (!whole) {
    for (const p of pairs) {
      if (p === point) continue;
      if (p.lat !== null) missed.push(lost(p.names[0], p.lat));
      if (p.lng !== null) missed.push(lost(p.names[1], p.lng));
    }
  }
  return { signal, point: { lat: point.lat, lng: point.lng }, lost: missed };
}
