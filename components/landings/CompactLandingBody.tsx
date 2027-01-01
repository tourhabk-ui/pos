/**
 * Компактное тело посадочной (флаг `compact` в lib/landings/design; пока только
 * /kamchatka-s-detmi). Тот же текст и те же H2/id, что в общем шаблоне:
 * «Коротко» — два предложения и остаток в details, длинные разделы — details
 * со строкой-итогом (первое жирное предложение раздела), безопасность детей
 * поднята выше и не свёрнута, таблица семейных туров — две строки. Содержимое
 * свёрнутых блоков остаётся в серверном HTML, display:none нигде нет.
 */
import Link from 'next/link';
import { Phone } from 'lucide-react';
import { EmergencyAction } from '@/components/shared/EmergencyAction';
import type { ReactNode } from 'react';
import type { Block } from '@/lib/articles/markdown';
import { LandingBody } from '@/components/landings/LandingBody';
import { renderLandingInline as ri } from '@/components/landings/LandingInline';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import type { LandingCallout, LandingFigure } from '@/lib/landings/design';
import {
  CAN_GO_H2,
  FAMILY_H2,
  SAFETY_H2,
  SOURCES_H2,
  isFoldedSection,
  splitAfterSentences,
  splitSections,
  type Section,
} from '@/lib/landings/compact';

interface Common {
  ids: Map<Block, string>;
  callouts: readonly LandingCallout[];
  figures: readonly LandingFigure[];
  openQa: Block | null;
}

function Plain({ blocks, c, startInSources }: { blocks: Block[]; c: Common; startInSources?: boolean }) {
  if (blocks.length === 0) return null;
  return <LandingBody blocks={blocks} ids={c.ids} callouts={c.callouts} figures={c.figures} openQa={c.openQa} startInSources={startInSources} />;
}

function H2({ s, c, k }: { s: Section; c: Common; k: string }) {
  return <h2 id={c.ids.get(s.h2)} className="ds-h2 landing-h2" style={{ fontFamily: 'var(--font-playfair)' }}>{ri(s.h2.c, k)}</h2>;
}

/** «Коротко»: два предложения видны, остальное — в details.mini. */
export function CompactLead({ block, toc }: { block: Extract<Block, { t: 'p' }>; toc: ReactNode }) {
  const { head, rest } = splitAfterSentences(block.c, 2);
  return (
    <>
      <div className="landing-lead" aria-label="Краткий ответ" data-landing-lead="" data-lead-answer="">
        <p className="text-[var(--text-primary)] leading-relaxed">{ri(head, 'lead')}</p>
        {rest.length > 0 && (
          <details className="landing-mini">
            <summary>Ещё: каталог и условия для детей</summary>
            <p className="text-[var(--text-primary)] leading-relaxed">{ri(rest, 'lead-rest')}</p>
          </details>
        )}
      </div>
      {toc}
    </>
  );
}

/** Оглавление лентой чипов: те же пункты и те же якоря, что в общем шаблоне. */
export function CompactToc({ items }: { items: Array<{ id: string; label: string }> }) {
  return (
    <nav className="landing-toc landing-toc--chips" aria-label="Оглавление" data-landing-toc="">
      <p className="landing-toc-title">На этой странице</p>
      <ol>
        {items.map((it) => <li key={it.id}><a className="landing-toc-link" href={`#${it.id}`}>{it.label}</a></li>)}
      </ol>
    </nav>
  );
}

const BYSTRAYA = 'splav-bystraya';
/** Обложка тура «Сплав по реке Быстрая»: тот же кадр, что на его карточке. */
const BYSTRAYA_COVER = '/api/images/s3/photos/tours/bystraya-rafting/01-river-volcanoes.jpg';

/** Две строки вместо таблицы «Тур | Что на странице тура»: те же ссылки и те же слова. */
function FamilyRows({ table, k }: { table: Extract<Block, { t: 'table' }>; k: string }) {
  return (
    <ul className="landing-fam">
      {table.rows.map((r, i) => {
        const link = r[0]?.find((n) => n.t === 'link');
        const slug = link && link.t === 'link' ? link.href.split('/').pop() : '';
        const cover = slug === BYSTRAYA ? BYSTRAYA_COVER : null;
        return (
          <li key={i} className="landing-fam-row">
            {cover ? (
              <figure className="landing-fam-im">
                <img src={photoSrc(cover, 320)} srcSet={photoSrcSet(cover)} sizes="76px" alt="" width={76} height={76} loading="lazy" decoding="async" />
              </figure>
            ) : (
              <span className="landing-fam-im landing-fam-im--plain" aria-hidden="true" />
            )}
            <div>
              <p className="landing-fam-t">{ri(r[0] ?? [], `${k}.${i}.t`)}</p>
              <p className="landing-fam-d">{ri(r[1] ?? [], `${k}.${i}.d`)}</p>
              {cover && (
                <p className="landing-fam-cr">
                  Фото: <Link href="/operators/kamchatka-rafting">Камчатка Семейный Рафтинг</Link>
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Раздел-details: в summary H2 и первое (жирное) предложение, остальное внутри. */
function FoldSection({ s, c, k }: { s: Section; c: Common; k: string }) {
  const first = s.body[0];
  const lead = first && first.t === 'p' ? first : null;
  const rest = lead ? s.body.slice(1) : s.body;
  return (
    <details className="landing-fold" data-landing-fold="">
      <summary>
        <H2 s={s} c={c} k={k} />
        {lead && <span className="landing-fold-sum">{ri(lead.c, `${k}.sum`)}</span>}
        <span className="landing-fold-tg" aria-hidden="true" />
      </summary>
      <div className="landing-fold-body"><Plain blocks={rest} c={c} /></div>
    </details>
  );
}

function CanGoSection({ s, c, k }: { s: Section; c: Common; k: string }) {
  const first = s.body[0];
  const lead = first && first.t === 'p' ? first : null;
  const rest = lead ? s.body.slice(1) : s.body;
  return (
    <section className="space-y-3">
      <H2 s={s} c={c} k={k} />
      {lead && <p className="landing-p text-[var(--text-primary)] leading-relaxed">{ri(lead.c, `${k}.lead`)}</p>}
      {rest.length > 0 && (
        <details className="landing-mini">
          <summary>Пример и что уточнять у оператора</summary>
          <Plain blocks={rest} c={c} />
        </details>
      )}
    </section>
  );
}

function FamilySection({ s, c, k }: { s: Section; c: Common; k: string }) {
  const table = s.body.find((b): b is Extract<Block, { t: 'table' }> => b.t === 'table');
  const others = s.body.filter((b) => b !== table);
  return (
    <section className="space-y-3">
      <H2 s={s} c={c} k={k} />
      <Plain blocks={others} c={c} />
      {table && <FamilyRows table={table} k={`${k}.fam`} />}
    </section>
  );
}

function SafetySection({ s, c, k }: { s: Section; c: Common; k: string }) {
  return (
    <section className="landing-safety space-y-3" data-landing-safety="">
      <H2 s={s} c={c} k={k} />
      <Plain blocks={s.body} c={c} />
      <p className="landing-p text-[var(--text-primary)] leading-relaxed">
        При происшествии звоните 112.
      </p>
      <div className="flex flex-wrap items-center gap-3" data-landing-safety-sos="">
        <EmergencyAction
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg bg-[var(--danger)] px-4 text-sm font-bold text-[var(--on-danger)] shrink-0"
        >
          <Phone className="w-3.5 h-3.5" aria-hidden />
          112
        </EmergencyAction>
        <Link href="/emergency" className="text-[var(--ocean)] underline underline-offset-2">Экстренные номера</Link>
        <Link href="/safety" className="text-[var(--ocean)] underline underline-offset-2">Безопасность на маршрутах</Link>
      </div>
    </section>
  );
}

function SourcesSection({ s, c, k }: { s: Section; c: Common; k: string }) {
  const count = s.body.find((b) => b.t === 'ol');
  const n = count && count.t === 'ol' ? count.items.length : 0;
  return (
    <details className="landing-fold" data-landing-fold="" data-landing-sources-fold="">
      <summary>
        <H2 s={s} c={c} k={k} />
        {n > 0 && <span className="landing-fold-sum">{n} источников</span>}
        <span className="landing-fold-tg" aria-hidden="true" />
      </summary>
      <div className="landing-fold-body"><Plain blocks={s.body} c={c} startInSources /></div>
    </details>
  );
}

function renderSection(s: Section, c: Common, k: string, kuzmich?: ReactNode): ReactNode {
  const t = s.h2.text;
  if (SOURCES_H2.test(t)) return <div key={k}>{kuzmich}<SourcesSection s={s} c={c} k={k} /></div>;
  if (SAFETY_H2.test(t)) return <SafetySection key={k} s={s} c={c} k={k} />;
  if (FAMILY_H2.test(t)) return <FamilySection key={k} s={s} c={c} k={k} />;
  if (CAN_GO_H2.test(t)) return <CanGoSection key={k} s={s} c={c} k={k} />;
  if (isFoldedSection(t)) return <FoldSection key={k} s={s} c={c} k={k} />;
  return <Plain key={k} blocks={[s.h2, ...s.body]} c={c} />;
}

export function CompactBefore({ blocks, ids, callouts, figures, openQa, toc }: {
  blocks: Block[]; ids: Map<Block, string>; callouts: readonly LandingCallout[]; figures: readonly LandingFigure[];
  openQa: Block | null; toc: ReactNode;
}) {
  const c: Common = { ids, callouts, figures, openQa };
  const { pre, sections } = splitSections(blocks);
  const lead = pre.find((b): b is Extract<Block, { t: 'p' }> => b.t === 'p' && b.c[0]?.t === 'strong' && /^коротко\.?$/i.test(b.c[0].c.map((x) => (x.t === 'text' ? x.v : '')).join('')));
  const others = pre.filter((b) => b !== lead);
  return (
    <div className="landing-body space-y-4">
      {lead ? <CompactLead block={lead} toc={toc} /> : toc}
      <Plain blocks={others} c={c} />
      {sections.map((s, i) => renderSection(s, c, `cb${i}`))}
    </div>
  );
}

export function CompactAfter({ blocks, ids, callouts, figures, openQa, kuzmich }: {
  blocks: Block[]; ids: Map<Block, string>; callouts: readonly LandingCallout[]; figures: readonly LandingFigure[];
  openQa: Block | null; kuzmich?: ReactNode;
}) {
  const c: Common = { ids, callouts, figures, openQa };
  const { pre, sections } = splitSections(blocks);
  return (
    <div className="landing-body space-y-4">
      <Plain blocks={pre} c={c} />
      {sections.map((s, i) => renderSection(s, c, `ca${i}`, kuzmich))}
    </div>
  );
}
