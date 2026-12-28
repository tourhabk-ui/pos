/**
 * Широкая раскладка посадочного текста — низ страницы туров (/catalog).
 *
 * Слово владельца 28.12: «нужна новая разметка страницы туров для десктоп».
 * На мониторе 1920 гид стоял лентой в 768 px, и две трети экрана пустовали.
 * С 1024 px слева липкая колонка «Коротко» и оглавление, справа разделы
 * карточками (с 1400 px — в две колонки). Строка при этом не длиннее ширины
 * чтения: лишнее место забирают колонки, а не текст.
 *
 * Слова, порядок разделов и id заголовков те же, что в обычной раскладке
 * (`LandingBody`); «Читайте также» стоит перед источниками, а не после. На
 * телефоне и планшете — прежняя лента: сетка живёт только в стилях
 * `.landing-wide` (app/globals.css).
 */
import type { ReactNode } from 'react';
import type { Block } from '@/lib/articles/markdown';
import { LandingBody, SOURCES_RE, isLeadBlock } from '@/components/landings/LandingBody';
import { splitSections } from '@/lib/landings/compact';
import type { LandingCallout, LandingFigure } from '@/lib/landings/design';

/** С такой длины таблица стоит на всю строку: в полширины её столбцы тесны, а соседняя карточка пустует. */
const TALL_TABLE_ROWS = 8;

/** Место раздела в сетке: длинная таблица и источники — вся строка, остальные — половина. */
export function wideSectionKind(title: string, body: readonly Block[]): 'sources' | 'table' | 'card' {
  if (SOURCES_RE.test(title)) return 'sources';
  return body.some((b) => b.t === 'table' && b.rows.length >= TALL_TABLE_ROWS) ? 'table' : 'card';
}

export function WideLanding({ slug, head, beforeLead, afterLead, toc, blocks, ids, callouts, figures, openQa, related }: {
  slug: string;
  head: ReactNode;
  beforeLead?: ReactNode;
  afterLead?: ReactNode;
  toc: ReactNode;
  blocks: Block[];
  ids: Map<Block, string>;
  callouts: readonly LandingCallout[];
  figures: readonly LandingFigure[];
  openQa: Block | null;
  related: ReactNode;
}) {
  const common = { ids, callouts, figures, openQa };
  const { pre, sections } = splitSections(blocks);
  const lead = pre.filter(isLeadBlock);
  const intro = pre.filter((b) => !isLeadBlock(b));
  const cards = sections.map((s) => ({ s, kind: wideSectionKind(s.h2.text, s.body) }));
  const card = ({ s, kind }: (typeof cards)[number]) => (
    <section key={ids.get(s.h2)} className="landing-wide-card" data-landing-card={kind} aria-labelledby={ids.get(s.h2)}>
      <LandingBody blocks={[s.h2, ...s.body]} startInSources={kind === 'sources'} {...common} />
    </section>
  );
  return (
    <article className="landing-article landing-wide" data-landing={slug} data-landing-wide="">
      <div className="landing-wide-side">
        {head}
        {beforeLead}
        {lead.length > 0 && <LandingBody blocks={lead} {...common} />}
        {afterLead}
        {toc}
      </div>
      <div className="landing-wide-main">
        {intro.length > 0 && <div className="landing-wide-full"><LandingBody blocks={intro} {...common} /></div>}
        {cards.filter((c) => c.kind !== 'sources').map(card)}
        <div className="landing-wide-related">{related}</div>
        {cards.filter((c) => c.kind === 'sources').map(card)}
      </div>
    </article>
  );
}
