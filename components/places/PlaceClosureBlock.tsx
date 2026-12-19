import React from 'react';
import { publicExternalHref } from '@/lib/seo/public-external-href';
import type { PlaceDayNotice as Notice } from '@/lib/places/place-status-view';
import { PlaceDayNoticeDetails, PlaceDisclosureChevron, PLACE_DISCLOSURE_SUMMARY_CLASS } from './PlaceDayNotice';

/**
 * Блок закрытия места (макет Эскиза v2 04-place-stalo, слово владельца 12.12).
 *
 * Сплошной, без стекла и прозрачности: белая (`--bg-card`) плита, красная
 * полоса слева. Рисуется только при закрытии КОНКРЕТНО этого места:
 *  - проверенное закрытие из lib/routes/closures (`closed: true`) — с датой
 *    сверки и первоисточниками;
 *  - закрытие, которое поставил человек в статусе места (`is_open = false`),
 *    — с временем пересчёта и ссылкой на сводку.
 * Метка — строчными, без капса (сторож place-card-speaks-human: капс читается
 * как прибор); её вес — жирность и цвет.
 * Статус без запрета (`tone="notice"`) — та же раскладка, но без красного:
 * красный цвет здесь значит «закрыто», и ничего больше.
 *
 * Свёрнутый вид (макет Эскиза 19.12, слово владельца 19.12 «блок опасности
 * нужно компактней свернуть и дубль маршрут закрыт» … «на всех карточках»):
 * повторные подписи «Маршрут закрыт» и «Статус места» убраны; на виду —
 * заголовок, первая фраза текста (у статуса вулкана — главная фраза сводки)
 * и, если был отдельный блок дня, его заголовок. Остальной текст, дата
 * проверки, источники и подробности дня — под нативным <details>
 * «Подробности и источники», поэтому всё остаётся в серверном HTML.
 */
export interface PlaceClosureSource { label: string; url: string }

/** Подписи, повторяющие заголовок блока, — убраны по слову владельца 19.12. */
const REPEATED_LABELS = new Set(['Маршрут закрыт', 'Статус места']);

/** Первая фраза текста и остаток. */
export function splitFirstSentence(text: string): { first: string; rest: string } {
  const m = /^[\s\S]*?[.!?](?=\s|$)/.exec(text.trim());
  if (!m || m[0].length === text.trim().length) return { first: text.trim(), rest: '' };
  return { first: m[0], rest: text.trim().slice(m[0].length).trim() };
}

/**
 * Главная фраза статуса вулкана для свёрнутого вида: предложение сводки
 * «…советуют не приближаться…» и следующее за ним, в формулировке макета
 * Эскиза. Если такого предложения нет — первая фраза текста.
 */
export function noticeLeadSentence(text: string): string {
  // Точка внутри даты (19.11.2026) фразу не заканчивает.
  // Без lookbehind: Safari < 16.4 не разбирает его (сторож client-regex-no-lookbehind).
  // Знак конца фразы помечается разделителем, который затем режет строку, — результат
  // тот же, что у прежнего разбиения по пробелам после знака конца фразы.
  const sentences = text.trim().replace(/([.!?])\s+/g, '$1\u0000').split('\u0000').map((s) => s.trim()).filter(Boolean);
  const i = sentences.findIndex((s) => /советуют не приближаться/.test(s));
  if (i < 0) return splitFirstSentence(text).first;
  let lead = sentences[i].replace(/^По сводке[\s\S]*?\s(?=[Тт]уристам)/, '');
  lead = lead.replace(/\sпо-прежнему\s/, ' ');
  lead = lead.replace(/,\s+а\s+(маршруты)/, (_, w: string) => '. ' + w.charAt(0).toUpperCase() + w.slice(1));
  return lead.charAt(0).toUpperCase() + lead.slice(1);
}

export default function PlaceClosureBlock({
  label,
  title,
  text,
  asOf,
  sources,
  tone = 'closed',
  dayNotice = null,
  dayAsOf = null,
}: {
  label: string;
  title: string;
  text: string;
  /** Подпись даты: «Проверено на 21.11.2026» / «Сводки пересчитаны 13.12, 11:18». */
  asOf: string;
  sources: ReadonlyArray<PlaceClosureSource>;
  tone?: 'closed' | 'notice';
  /** Блок дня места, перенесённый внутрь этого блока (свёрнутый вид 19.12). */
  dayNotice?: Notice | null;
  dayAsOf?: string | null;
}) {
  const closed = tone === 'closed';
  const showLabel = !REPEATED_LABELS.has(label.trim());

  let lead: string;
  let restInDetails: string;
  if (tone === 'notice') {
    // Полный исходный текст статуса целиком уходит под раскрытие.
    lead = noticeLeadSentence(text);
    restInDetails = text;
  } else {
    const split = splitFirstSentence(text);
    lead = split.first;
    restInDetails = split.rest;
  }

  return (
    <section
      role={closed ? 'alert' : undefined}
      data-place-closure={tone}
      data-place-collapsed=""
      className="rounded-xl px-3 pb-1.5 pt-2.5"
      style={{
        background: 'var(--bg-card)',
        border: `1px solid ${closed ? '#FECACA' : 'var(--border)'}`,
        borderLeft: `5px solid ${closed ? '#C8102E' : 'var(--warning)'}`,
      }}
    >
      {showLabel && (
        <p className="text-[13px] font-bold" style={{ color: closed ? '#B91C1C' : 'var(--text-secondary)' }}>
          {label}
        </p>
      )}
      <p className={(showLabel ? 'mt-1 ' : '') + 'text-sm font-semibold leading-snug text-[var(--text-primary)]'}>{title}</p>
      <p className="mt-0.5 text-sm leading-relaxed text-[var(--text-primary)]" data-place-closure-lead>{lead}</p>
      {dayNotice && (
        <p
          className="mt-1.5 text-sm font-semibold leading-snug text-[var(--text-primary)]"
          data-place-day-notice={dayNotice.tone}
          data-place-day-notice-merged=""
        >
          {dayNotice.title}
        </p>
      )}
      <details className="group/disc">
        <summary className={PLACE_DISCLOSURE_SUMMARY_CLASS + ' w-full justify-end gap-2 whitespace-nowrap text-xs font-medium'}>
          Подробности и источники
          <PlaceDisclosureChevron />
        </summary>
        <div className="w-full pb-2" data-place-closure-details>
          {restInDetails && (
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">{restInDetails}</p>
          )}
          <p className="mt-2 text-[12.5px] leading-snug text-[var(--text-muted)]">
            {asOf}
            {sources.length > 0 && <> · Источники:{' '}</>}
            {sources.map((s, i) => {
              const ext = /^https?:/.test(s.url) ? publicExternalHref(s.url) : null;
              return (
                <React.Fragment key={s.url + i}>
                  {i > 0 && ', '}
                  {ext ? (
                    <a href={ext} target="_blank" rel="noopener noreferrer" className="underline">{s.label}</a>
                  ) : s.url.startsWith('/') ? (
                    <a href={s.url} className="underline">{s.label}</a>
                  ) : s.label}
                </React.Fragment>
              );
            })}
          </p>
          {dayNotice && (
            <div className="mt-1" data-place-day-notice-details>
              <PlaceDayNoticeDetails notice={dayNotice} asOf={dayAsOf} />
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
