/**
 * Тело переписанной статьи (lib/articles/markdown). Без хуков и без
 * dangerouslySetInnerHTML: всё — элементы React, текст экранируется.
 * Ссылки на свой сайт — next/link с относительным путём, чужие — новой
 * вкладкой с noopener. Сноска [n] ведёт к пункту n списка «Источники».
 */
import { Fragment, type ReactNode } from 'react';
import Link from 'next/link';
import { inlineText, type Block, type Inline } from '@/lib/articles/markdown';
import { ArticleTableScroll } from './ArticleTableScroll';
import { FootnoteRef } from './FootnoteRef';
import { HotSpringCards } from './HotSpringCards';
import { WinterClothesList, WinterMonthCards } from './WinterArticleBlocks';

/** Сводный список горячих источников (миграция 1597): чуть больше воздуха между пунктами. */
function roomyList(prev: Block | undefined): boolean {
  return prev?.t === 'h2' && prev.text === 'Какие горячие источники Камчатки выбрать?';
}

function isLeadBlock(b: Block): boolean {
  if (b.t !== 'p') return false;
  const first = b.c[0];
  return first?.t === 'strong' && /^коротко\.?$/i.test(inlineText(first.c));
}

function renderInline(nodes: Inline[], keyBase: string): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyBase}.${i}`;
    switch (n.t) {
      case 'text': return n.v;
      case 'strong': return <strong key={key}>{renderInline(n.c, key)}</strong>;
      case 'em': return <em key={key}>{renderInline(n.c, key)}</em>;
      case 'ref':
        return <FootnoteRef key={key} n={n.n} />;
      case 'link':
        // У разделов статьи нет id: ссылка внутрь страницы никуда бы не вела.
        if (n.href.startsWith('#')) return <span key={key}>{renderInline(n.c, key)}</span>;
        return n.href.startsWith('/')
          ? <Link key={key} href={n.href} className="text-[var(--ocean)] underline underline-offset-2">{renderInline(n.c, key)}</Link>
          : (
            <a key={key} href={n.href} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)] underline underline-offset-2 break-words">
              {renderInline(n.c, key)}
            </a>
          );
    }
  });
}


/**
 * Таблица средних температур /articles/zima (миграция 1596): три колонки должны
 * помещаться на экранах 320 и 390 px без горизонтальной прокрутки. Заголовок
 * «Петропавловск-Камчатский» получает <wbr> после дефиса — само название не
 * меняется. Другие таблицы статей этой правкой не затрагиваются.
 */
const FIT_TABLE_HEADER = 'Петропавловск-Камчатский';

function isFitTable(b: Extract<Block, { t: 'table' }>): boolean {
  return b.head.some((c) => inlineText(c) === FIT_TABLE_HEADER);
}

function withHyphenBreaks(nodes: ReactNode[]): ReactNode[] {
  return nodes.flatMap((node, i) => {
    if (typeof node !== 'string' || !node.includes('-')) return [node];
    const parts = node.split('-');
    const out: ReactNode[] = [];
    parts.forEach((part, j) => {
      if (j > 0) {
        out.push('-');
        out.push(<wbr key={`wbr-${i}-${j}`} />);
      }
      if (part) out.push(part);
    });
    return out;
  });
}

/**
 * Перед каким блоком стоит вставка: конец раздела номер `section`. Раздел
 * последний или сразу за ним источники — вставка всё равно до них.
 * Разделов нет — null, места для вставки в тексте нет.
 */
export function insetIndex(blocks: readonly Block[], section: number): number | null {
  const starts = blocks.flatMap((b, i) => (b.t === 'h2' ? [i] : []));
  if (starts.length < 2) return null;
  return starts[Math.min(section, starts.length - 1)];
}

export function ArticleMarkdown({ blocks, inset, slug }: {
  blocks: Block[];
  /** Вставка между разделами (туры по теме). */
  inset?: { afterSection: number; node: ReactNode };
  /** Slug статьи: включает блоки очереди SEO-GEO №15 и №17. */
  slug?: string;
}) {
  // Нумерованный список сразу после «## Источники» — якоря для сносок [n].
  let inSources = false;
  const insetAt = inset ? insetIndex(blocks, inset.afterSection) : null;
  const renderBlock = (b: Block, i: number): ReactNode => {
    const k = `b${i}`;
    switch (b.t) {
      case 'h2':
        inSources = /^источники$/i.test(b.text);
        return <h2 key={k} className="ds-h2 pt-4" style={{ fontFamily: 'var(--font-playfair)' }}>{renderInline(b.c, k)}</h2>;
      case 'h3':
        return <h3 key={k} className="text-lg font-semibold pt-2">{renderInline(b.c, k)}</h3>;
      case 'p':
        return (
          <p
            key={k}
            className="text-[var(--text-primary)] leading-relaxed"
            {...(isLeadBlock(b) ? { 'data-lead-answer': '' } : {})}
          >
            {renderInline(b.c, k)}
          </p>
        );
      case 'ul':
        // №15: список из 8 источников заменяется карточками. Заголовок и абзац после списка не трогаются.
        if (roomyList(blocks[i - 1]) && (slug === undefined || slug === 'goryachie-istochniki')) {
          return <HotSpringCards key={k} />;
        }
        return (
          <ul key={k} className={`list-disc pl-6 ${roomyList(blocks[i - 1]) ? 'space-y-2.5' : 'space-y-1'} text-[var(--text-primary)] leading-relaxed`}>
            {b.items.map((it, j) => <li key={j}>{renderInline(it, `${k}.${j}`)}</li>)}
          </ul>
        );
      case 'ol':
        return (
          <ol key={k} className={`list-decimal pl-6 space-y-1 leading-relaxed ${inSources ? 'text-sm text-[var(--text-secondary)] break-words [overflow-wrap:anywhere]' : 'text-[var(--text-primary)]'}`}>
            {b.items.map((it, j) => (
              <li key={j} id={inSources ? `source-${j + 1}` : undefined}>{renderInline(it, `${k}.${j}`)}</li>
            ))}
          </ol>
        );
      case 'table': {
        const fit = isFitTable(b);
        return (
          <ArticleTableScroll key={k} fit={fit}>
              {b.head.length > 0 && (
                <thead>
                  <tr>{b.head.map((c, j) => <th key={j} className="text-left font-semibold border-b border-[var(--border)] py-2 pr-3">{fit ? withHyphenBreaks(renderInline(c, `${k}.h${j}`)) : renderInline(c, `${k}.h${j}`)}</th>)}</tr>
                </thead>
              )}
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>{r.map((c, x) => <td key={x} className="border-b border-[var(--border)] py-2 pr-3 align-top">{renderInline(c, `${k}.${j}.${x}`)}</td>)}</tr>
                ))}
              </tbody>
          </ArticleTableScroll>
        );
      }
      case 'qa':
        return (
          <div key={k}>
            <h3 className="font-semibold text-[var(--text-primary)] mb-1">{renderInline(b.q, `${k}.q`)}</h3>
            {b.a.map((p, j) => <p key={j} className="text-[var(--text-primary)] leading-relaxed">{renderInline(p, `${k}.a${j}`)}</p>)}
          </div>
        );
    }
  };
  return (
    <div className="space-y-4">
      {blocks.map((b, i) => {
        const before = slug === 'zima' && b.t === 'h2'
          ? b.text === 'Что делать на Камчатке зимой?'
            ? <WinterMonthCards key={`b${i}.months`} />
            : b.text === 'Какие риски у зимней поездки?'
              ? <WinterClothesList key={`b${i}.clothes`} />
              : null
          : null;
        const body = renderBlock(b, i);
        if (i === insetAt) {
          return (
            <Fragment key={`b${i}.inset`}>
              {before}
              <div className="py-4">{inset?.node}</div>
              {body}
            </Fragment>
          );
        }
        if (before) return <Fragment key={`b${i}.before`}>{before}{body}</Fragment>;
        return body;
      })}
    </div>
  );
}
