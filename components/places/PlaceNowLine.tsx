'use client';

/**
 * Строка погоды и предупреждений под шапкой действий (PR 2).
 *
 * Температура — прогноз для координат, не замер на месте: рядом слово
 * «прогноз». Нет ответа сети — нет числа. Стекло и blur не используем.
 * Предупреждение — только закрыто / опасно / есть предупреждение;
 * «всё спокойно» одной строкой не обещаем.
 *
 * PR 3: предупреждение — отдельная одна строка «⚠ … · подробнее» со ссылкой на
 * раздел «Безопасность и связь», где полный текст и причины остаются как были.
 * Слова «закрыто» и «опасно» не смягчаем до «предупреждение».
 */
import { useEffect, useState } from 'react';
import { CloudSun } from 'lucide-react';
import { parseWeatherNow, type WeatherNow } from '@/lib/weather/now-temperature';
import { placeDayStatus, type PlaceDayLevel } from '@/lib/safety/place-day-status';
import type { PlaceRealtime } from './types';
import { nowLineWarning, PLACE_SAFETY_ANCHOR } from './place-now-line';

const WARNING_TONE: Record<Exclude<PlaceDayLevel, 'green' | 'unknown'>, string> = {
  closed: 'text-[var(--danger)]',
  red: 'text-[var(--danger)]',
  yellow: 'text-[var(--warning)]',
};

export default function PlaceNowLine({
  lat,
  lng,
  realtime,
}: {
  lat: number;
  lng: number;
  realtime?: PlaceRealtime | null;
}) {
  const [now, setNow] = useState<WeatherNow | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/weather?lat=${lat}&lng=${lng}`)
      .then((r) => r.json())
      .then((d: unknown) => { if (alive) setNow(parseWeatherNow(d)); })
      .catch(() => { if (alive) setNow(null); });
    return () => { alive = false; };
  }, [lat, lng]);

  const level = realtime
    ? placeDayStatus({
        status: realtime.status,
        isOpen: realtime.isOpen,
        updatedAt: realtime.updatedAt,
        reason: realtime.reason,
        outsideKraiSources: Boolean(realtime.outsideKraiSources),
      }).level
    : 'unknown';
  const warning = nowLineWarning(level);
  if (!now && !warning) return null;

  const title = `Температура сейчас по прогнозу погоды для координат места, а не замер на месте`;
  const tone = warning && (level === 'closed' || level === 'red' || level === 'yellow')
    ? WARNING_TONE[level]
    : '';

  return (
    <div className="flex flex-col gap-1.5 text-sm text-[var(--text-primary)]">
      {now && (
        <span title={title} className="inline-flex items-center gap-1">
          <CloudSun className="h-4 w-4 text-[var(--ocean)]" aria-hidden />
          <span className="font-semibold">{now.temp}°</span>
          <span className="text-xs text-[var(--text-muted)]">прогноз</span>
        </span>
      )}
      {warning && (
        <a
          href={`#${PLACE_SAFETY_ANCHOR}`}
          data-now-warning
          className={`inline-flex min-h-11 w-fit items-center gap-1.5 font-semibold ${tone}`}
        >
          <span aria-hidden>⚠</span>
          <span>{warning}</span>
          <span aria-hidden>·</span>
          <span className="underline underline-offset-2">подробнее</span>
        </a>
      )}
    </div>
  );
}
