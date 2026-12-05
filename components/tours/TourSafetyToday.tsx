import React from 'react';
import { publicExternalHref } from '@/lib/seo/public-external-href';
import type { SafetyItem, SafetyRow, SafetyTone, TourSafetyToday as TourSafetyTodayData } from '@/lib/tours/tour-safety-today';

/**
 * Блок «Безопасность маршрута сегодня» на странице тура (слово владельца
 * 04.12, страница тура; макет Эскиза, условия Сыщика).
 *
 * Серверный компонент: данные приходят готовыми из `loadTourSafetyToday`,
 * разметка целиком в серверном HTML — без запросов из браузера и без
 * `display:none` из скрипта. Не сворачивается: погода, вулканы и закрытия
 * на виду. В JSON-LD страницы блок не входит (страница его не передаёт в
 * `buildTourStructuredData`).
 *
 * У каждой строки — источник и время по Камчатке; нет данных — «нет данных»
 * и что именно не узнали. Красная метка «ЗАКРЫТ» — только у закрытия парка;
 * янтарный — действующие предупреждения; остальное нейтрально. Сплошной фон,
 * без стекла и размытия (§5).
 */

/** «05.12.2026, 12:05» по Камчатке — одинаково при любом поясе сервера. */
export function kamchatkaFull(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: 'Asia/Kamchatka', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

const TONE: Record<SafetyTone, { bg: string; border: string }> = {
  closed: { bg: 'rgba(192, 57, 43, 0.08)', border: 'rgba(192, 57, 43, 0.35)' },
  warning: { bg: 'color-mix(in srgb, var(--warning) 10%, var(--bg-card))', border: 'color-mix(in srgb, var(--warning) 35%, transparent)' },
  info: { bg: 'var(--bg-card)', border: 'var(--border)' },
  nodata: { bg: 'var(--bg-card)', border: 'var(--border)' },
};

function Stamp({ item }: { item: SafetyItem }) {
  // Ссылка — только http(s): `publicExternalHref` схему не проверяет, а здесь
  // это новый сток href (ссылки источников пишет админ и зашитые ленты).
  const safe = item.href && /^https?:\/\//i.test(item.href.trim()) ? item.href.trim() : undefined;
  const href = safe ? publicExternalHref(safe) : undefined;
  return (
    <p className="mt-1 text-xs leading-snug text-[var(--text-secondary)]" data-safety-source>
      Источник:{' '}
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{item.source}</a> : item.source}
      {' · '}
      {item.at ? <>{item.atLabel} {kamchatkaFull(item.at)} (Камчатка)</> : <>время: не записано ({item.atLabel})</>}
    </p>
  );
}

function Row({ row }: { row: SafetyRow }) {
  const tone = TONE[row.tone];
  return (
    <li
      data-safety-row={row.key}
      data-safety-tone={row.tone}
      className="rounded-xl px-4 py-3"
      style={{ background: tone.bg, border: `1px solid ${tone.border}` }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {row.tone === 'closed' && (
          <span
            className="inline-flex items-center rounded px-2 py-0.5 text-xs font-bold uppercase tracking-wide"
            style={{ background: '#B03A2E', color: '#fff' }}
          >
            Закрыт
          </span>
        )}
        <span className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">{row.label}</span>
      </div>
      {row.items.map((it, i) => (
        <div key={i} className={i > 0 ? 'mt-2 pt-2 border-t border-[var(--border)]' : 'mt-1.5'}>
          <p className="text-sm leading-relaxed text-[var(--text-primary)]">{it.text}</p>
          {it.note && <p className="mt-0.5 text-xs leading-snug text-[var(--text-secondary)]">{it.note}</p>}
          <Stamp item={it} />
        </div>
      ))}
    </li>
  );
}

export default function TourSafetyToday({ data }: { data: TourSafetyTodayData }) {
  const anyNoData = data.rows.some((r) => r.tone === 'nodata');
  return (
    <section data-testid="tour-safety-today" aria-labelledby="tour-safety-today-h2" id="safety-today" className="scroll-mt-24">
      <h2
        id="tour-safety-today-h2"
        className="mb-3 text-[var(--text-primary)]"
        style={{ fontFamily: 'var(--font-playfair)', fontWeight: 700, fontSize: 'clamp(20px,2.6vw,26px)', letterSpacing: '-0.02em' }}
      >
        Безопасность маршрута сегодня
      </h2>
      <ul className="space-y-2.5 list-none p-0 m-0">
        {data.rows.map((r) => <Row key={r.key} row={r} />)}
      </ul>
      <p className="mt-2.5 text-xs leading-snug text-[var(--text-secondary)]">
        Это обстановка на сегодня, а не прогноз на даты тура: допуск на маршрут в день выезда подтверждает оператор.
        {anyNoData && ' Если данных нет, это не значит «безопасно»: в беде — кнопка SOS в шапке сайта, 112 — звонком вручную.'}
      </p>
    </section>
  );
}
