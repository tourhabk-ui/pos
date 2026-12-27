import type { ReactNode } from 'react';
import Link from 'next/link';
import FaqSection from '@/components/faq/FaqSection';
import { formatRecordDate, recordDateIso } from '@/lib/seo/record-modified';
import {
  SAFETY_AUTHOR,
  SAFETY_FAQ,
  SAFETY_FAQ_HEADING,
  SAFETY_LEAD,
  SAFETY_LIVE_HEADING,
  SAFETY_LIVE_LEAD,
  SAFETY_PAGE_DATE,
  SAFETY_PAGE_H1,
  SAFETY_RELATED_HEADING,
  SAFETY_RELATED_INTRO,
  SAFETY_RELATED_LINKS,
  SAFETY_SECTIONS,
  SAFETY_SOURCES,
  SAFETY_SOURCES_HEADING,
  SAFETY_TEXT_LINKS,
} from '@/lib/seo/safety-page';

function linkedText(text: string): ReactNode {
  type Marker = (typeof SAFETY_TEXT_LINKS)[number];
  const hits: { start: number; end: number; link: Marker }[] = [];
  for (const link of SAFETY_TEXT_LINKS) {
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(link.text, from);
      if (start < 0) break;
      const end = start + link.text.length;
      const overlaps = hits.some((h) => start < h.end && end > h.start);
      if (!overlaps) hits.push({ start, end, link });
      from = end;
    }
  }
  hits.sort((a, b) => a.start - b.start);
  if (hits.length === 0) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  hits.forEach((h, i) => {
    if (h.start > cursor) parts.push(text.slice(cursor, h.start));
    const label = text.slice(h.start, h.end);
    if (h.link.external) {
      parts.push(
        <a
          key={`${h.link.href}-${i}`}
          href={h.link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
          style={{ color: 'var(--ocean)' }}
        >
          {label}
        </a>,
      );
    } else {
      parts.push(
        <Link key={`${h.link.href}-${i}`} href={h.link.href} className="underline" style={{ color: 'var(--ocean)' }}>
          {label}
        </Link>,
      );
    }
    cursor = h.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

export function SafetyIntro() {
  return (
    <header className="space-y-2 mb-3 md:space-y-3 md:mb-4">
      <h1 className="font-playfair text-xl leading-tight md:text-4xl font-bold text-[var(--text-primary)]">{SAFETY_PAGE_H1}</h1>
      <p data-lead-answer className="max-w-[90ch] text-[var(--text-secondary)] text-sm leading-snug md:text-base md:leading-relaxed">
        {linkedText(SAFETY_LEAD)}
      </p>
    </header>
  );
}

/** Строка редакции — в статье, ниже радара, чтобы на первом экране телефона сразу был радар. */
export function SafetyByline() {
  const reviewed = formatRecordDate(SAFETY_PAGE_DATE);
  if (!reviewed) return null;
  return (
    <p className="text-xs text-[var(--text-muted)] mb-6" data-record-modified="">
      {SAFETY_AUTHOR} · факты проверены{' '}
      <time dateTime={recordDateIso(SAFETY_PAGE_DATE) ?? undefined}>{reviewed}</time>
    </p>
  );
}

/**
 * Сводка рисков сразу после живой обстановки (27.12.2026): ответ ИИ на
 * «безопасно ли ехать на Камчатку» перечисляет риски и что делать.
 * Каждая строка повторяет факт из разделов ниже, новых утверждений нет.
 */
const SAFETY_RISK_ROWS: readonly { risk: string; what: string; href: string }[] = [
  { risk: 'Медведи', what: 'Встречаются на маршрутах и у населённых пунктов. Не приближайтесь, не бегите и не поворачивайтесь спиной, идите группой.', href: '#medvedi' },
  { risk: 'Вулканы и пепел', what: 'Коды опасности для авиации публикует KVERT; извержение или пепловый шлейф могут изменить рейсы и маршруты.', href: '#vulkany' },
  { risk: 'Землетрясения и цунами', what: 'Камчатка — сейсмоопасный регион, слабые толчки нередки. Угрозу цунами объявляют в экстренных предупреждениях ГУ МЧС по краю.', href: '#zemletryaseniya' },
  { risk: 'Погода', what: 'Погода часто меняет планы. Экстренные предупреждения публикует ГУ МЧС по краю.', href: '#pogoda' },
  { risk: 'Маршруты с риском', what: 'Горы, восхождения, сплавы и лес: уведомление в МЧС подают за 10 рабочих дней до начала маршрута.', href: '#mchs' },
  { risk: 'Связь', what: 'На удалённых территориях связь ограничена или отсутствует; вне зоны сотовой сети нужен спутниковый коммуникатор.', href: '#svyaz' },
];

export function SafetyRiskTable() {
  return (
    <section className="mb-8" aria-labelledby="safety-risks" data-safety-risks="">
      <h2 id="safety-risks" className="ds-h2 mb-3" style={{ fontFamily: 'var(--font-playfair)' }}>
        Какие риски учитывать на Камчатке?
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm md:text-base border-collapse">
          <thead>
            <tr>
              <th scope="col" className="text-left font-semibold p-2 border-b" style={{ borderColor: 'var(--border)' }}>Риск</th>
              <th scope="col" className="text-left font-semibold p-2 border-b" style={{ borderColor: 'var(--border)' }}>Что учитывать</th>
            </tr>
          </thead>
          <tbody>
            {SAFETY_RISK_ROWS.map((r) => (
              <tr key={r.href}>
                <th scope="row" className="text-left font-medium p-2 border-b align-top" style={{ borderColor: 'var(--border)' }}>
                  <a href={r.href} className="underline inline-flex items-center min-h-11 py-2 pr-1" style={{ color: 'var(--ocean)' }}>{r.risk}</a>
                </th>
                <td className="p-2 border-b align-top" style={{ color: 'var(--text-primary)', borderColor: 'var(--border)' }}>{r.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function SafetyAbout() {
  return (
    <div data-safety-about>
      <SafetyByline />
      <SafetyRiskTable />
      {/* Газетные колонки, а не сетка: разделы разной высоты, и в сетке под
          короткими оставались дыры (23.12). На телефоне — одна колонка. */}
      <div className="gap-x-10 lg:columns-2 2xl:columns-3 [&>*]:mb-8 [&>*]:break-inside-avoid lg:[&>*]:mb-12">
      {SAFETY_SECTIONS.map((section) => (
        <section key={section.id} id={section.id} className="space-y-3 scroll-mt-[120px]">
          <h2 className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>
            {section.heading}
          </h2>
          {section.paragraphs.map((p) => (
            <p key={p.slice(0, 48)} className="text-sm md:text-base leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {linkedText(p)}
            </p>
          ))}
        </section>
      ))}

      <FaqSection
        items={SAFETY_FAQ}
        heading={
          <h2 className="ds-h2 mb-3" style={{ fontFamily: 'var(--font-playfair)' }}>
            {SAFETY_FAQ_HEADING}
          </h2>
        }
      />

      <section className="space-y-3" aria-labelledby="safety-related">
        <h2 id="safety-related" className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>
          {SAFETY_RELATED_HEADING}
        </h2>
        <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {SAFETY_RELATED_INTRO}
        </p>
        <ul className="flex flex-col gap-2 text-sm">
          {SAFETY_RELATED_LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="underline" style={{ color: 'var(--ocean)' }}>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="safety-sources">
        <h2 id="safety-sources" className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>
          {SAFETY_SOURCES_HEADING}
        </h2>
        <ol className="flex flex-col gap-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {SAFETY_SOURCES.map((s, i) => (
            <li key={s.href ?? s.label}>
              {i + 1}.{' '}
              {s.href ? (
                <a href={s.href} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: 'var(--ocean)' }}>
                  {s.label}
                </a>
              ) : s.label}
            </li>
          ))}
        </ol>
      </section>
      </div>
    </div>
  );
}

export function SafetyLiveIntro() {
  return (
    <section className="mb-2" aria-labelledby="radar">
      <h2
        id="radar"
        className="text-xs font-medium tracking-wide mb-1"
        style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-playfair)' }}
      >
        {SAFETY_LIVE_HEADING}
      </h2>
      <p className="text-xs leading-snug md:text-sm" style={{ color: 'var(--text-secondary)' }}>
        {linkedText(SAFETY_LIVE_LEAD)}
      </p>
    </section>
  );
}
