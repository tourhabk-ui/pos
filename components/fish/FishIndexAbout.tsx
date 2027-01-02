import type { ReactNode } from 'react';
import Link from 'next/link';
import { FAQJsonLd } from '@/components/seo/JsonLd';
import { OfficialSeasonNote } from '@/components/fish/OfficialSeasonNote';
import { formatRecordDate, recordDateIso } from '@/lib/seo/record-modified';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import { FISH_SPECIES } from '@/lib/fish-species';
import { fishBaseUrl } from '@/lib/fish/fish-sources';
import { iceParagraphFromSections, splitIceParagraph } from '@/lib/fish/ice-paragraph';
import { linkedText } from '@/components/fish/linked-text';
import {
  buildFishFaq,
  FISH_AUTHOR,
  FISH_FAQ_HEADING,
  FISH_KICKER,
  FISH_LEAD,
  FISH_KING_SALMON_ANSWER,
  FISH_PAGE_H1,
  FISH_RELATED_HEADING,
  FISH_RELATED_INTRO,
  FISH_RELATED_LINKS,
  FISH_SECTIONS,
  FISH_SOURCES,
  FISH_SOURCES_HEADING,
} from '@/lib/seo/fish-page';

export { linkedText };

const FOLD_SUMMARIES: Record<string, string> = {
  'kakuyu-rybu': '15 видов: лососи — с июня по октябрь, зимой — голец, треска, навага и микижа (подлёдно). Сроки по месяцам — в списке ниже.',
  'gde-lovit': 'Реки Быстрая (на машине, ≈160 км), Жупанова, Колпакова, Опала (вертолётом); море — из Авачинской бухты.',
  'koryushka-podledka': 'С декабря по апрель — подлёдный лов. Корюшка вне участков — без путёвки, по суточной норме и правилам снастей.',
  'otpustil': 'Чаще всего на Камчатке рыбачат по принципу «поймал — отпустил».',
  'gid': 'Новичкам региональный портал советует обратиться к профессиональному гиду.',
  'snasti': 'Набор зависит от вида рыбы и от того, ловите вы в реке, в море или из-подо льда.',
  'kak-dobratsya': 'Быстрая — на машине, дальние реки — вертолётом, море — катером из Авачинской бухты.',
};

function SectionBlock({
  id,
  heading,
  paragraphs,
  fold,
  extra,
}: (typeof FISH_SECTIONS)[number] & { fold?: { summary: string }; extra?: ReactNode }) {
  const body = (
    <>
      {paragraphs.map((p) => (
        <p key={p.slice(0, 48)} className="text-[var(--text-secondary)] leading-relaxed max-w-2xl">
          {linkedText(p)}
        </p>
      ))}
      {extra}
    </>
  );

  if (fold) {
    return (
      <section id={id} className={id === 'kakuyu-rybu' ? 'mt-4 scroll-mt-[calc(var(--header-bottom,64px)+8px)]' : id === 'gde-lovit' ? 'mt-4 scroll-mt-[76px]' : 'mt-4'}>
        <details className="fish-fold">
          <summary>
            <h2 style={{ fontFamily: 'var(--font-playfair)' }}>{heading}</h2>
            <span className="fish-sum">{fold.summary}</span>
            <span className="fish-tg" aria-hidden="true" />
          </summary>
          <div className="fish-body">{body}</div>
        </details>
      </section>
    );
  }

  return (
    <section id={id} className={id === 'gde-lovit' ? 'space-y-3 scroll-mt-[76px]' : 'space-y-3'}>
      <h2 className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>
        {heading}
      </h2>
      {body}
    </section>
  );
}

export function FishIndexIntro({ reviewedDate = kamchatkaDate(new Date()) }: { reviewedDate?: string } = {}) {
  const reviewed = formatRecordDate(reviewedDate);
  return (
    <header className="mb-6">
      <p className="text-xs font-semibold text-[var(--accent)] uppercase tracking-widest mb-2">
        {FISH_KICKER}
      </p>
      <h1
        className="ds-h1 mb-3"
        style={{ fontFamily: 'var(--font-playfair)' }}
      >
        {FISH_PAGE_H1}
      </h1>
      <div className="landing-lead max-w-2xl" aria-label="Краткий ответ" data-landing-lead="">
        <p className="text-[var(--text-primary)] leading-relaxed" data-lead-answer>
          <strong>Коротко.</strong> {linkedText(FISH_LEAD)}
        </p>
      </div>
      {reviewed && (
        <p className="text-xs text-[var(--text-secondary)] mt-3" data-record-modified="">
          {FISH_AUTHOR} · факты проверены{' '}
          <time dateTime={recordDateIso(reviewedDate) ?? undefined}>{reviewed}</time>
        </p>
      )}
    </header>
  );
}

/**
 * Справка «Чавыча — королевский лосось»: раньше стояла в шапке под лидом и
 * отодвигала живой блок «На сегодня». По решению Эскиза (26.12.2026) вынесена
 * ниже <FishToday />, прямо над <FishSpeciesRows />.
 */
export function FishKingSalmonNote() {
  return (
    <details className="fish-mini mt-4 max-w-2xl">
      <summary>Чавыча — королевский лосось (king salmon)</summary>
      <p className="text-[var(--text-primary)] leading-relaxed mt-1" data-king-salmon-answer>
        {linkedText(FISH_KING_SALMON_ANSWER)}
      </p>
    </details>
  );
}

export function FishIndexFirstSection() {
  const first = FISH_SECTIONS[0];
  if (!first) return null;
  return (
    <SectionBlock
      {...first}
      fold={{ summary: FOLD_SUMMARIES[first.id] ?? '' }}
      extra={<OfficialSeasonNote />}
    />
  );
}

/**
 * Остальные разделы, FAQ и «Читайте также». Сетка видов и справка о сроках
 * остаются прямыми детьми витрины, чтобы сохранить ширину и поля страницы.
 * Путёвка вынесена выше туров и здесь не повторяется.
 */
export default function FishIndexAbout({
  tours,
}: {
  tours?: ReadonlyArray<Pick<FishingTour, 'base_price' | 'duration_hours' | 'multi_day_count'>>;
} = {}) {
  const faq = buildFishFaq(tours);
  const iceRaw = iceParagraphFromSections();
  const ice = iceRaw ? splitIceParagraph(iceRaw) : null;
  const rest = FISH_SECTIONS.filter((s) => s.id !== 'kakuyu-rybu' && s.id !== 'putevka');

  return (
    <div className="space-y-6 mt-10" data-fish-about>
      {rest.map((section) => {
        let paragraphs = section.paragraphs as readonly string[];
        if (section.id === 'koryushka-podledka' && ice) {
          paragraphs = [
            ...section.paragraphs.filter((p) => p !== iceRaw),
            ice.rest,
          ];
        }
        return (
          <SectionBlock
            key={section.id}
            {...section}
            paragraphs={paragraphs}
            fold={{ summary: FOLD_SUMMARIES[section.id] ?? '' }}
          />
        );
      })}

      <section id="faq" className="mt-4" aria-labelledby="h-faq" data-testid="faq-section">
        <h2 id="h-faq" className="ds-h2 mb-3" style={{ fontFamily: 'var(--font-playfair)' }}>
          {FISH_FAQ_HEADING}
        </h2>
        <div className="fish-faq-stack">
          {faq.map((item) => (
            <details key={item.question} className="fish-fold">
              <summary>
                <h3>{item.question}</h3>
                <span className="fish-tg" aria-hidden="true" />
              </summary>
              <div className="fish-body">
                <p className="text-sm leading-relaxed">{linkedText(item.answer)}</p>
              </div>
            </details>
          ))}
        </div>
        <FAQJsonLd questions={faq.map(({ question, answer }) => ({ question, answer }))} />
      </section>

      <section className="space-y-3" aria-labelledby="fish-related">
        <h2 id="fish-related" className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>
          {FISH_RELATED_HEADING}
        </h2>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          {FISH_RELATED_INTRO}
        </p>
        <div className="fish-links2">
          {FISH_RELATED_LINKS.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

export function FishIndexSources() {
  return (
    <section className="mt-12 text-sm text-[var(--text-secondary)]" aria-labelledby="fish-sources" data-fish-sources="">
      <details className="fish-fold">
        <summary>
          <h2 id="fish-sources" style={{ fontSize: 16 }}>{FISH_SOURCES_HEADING}</h2>
          <span className="fish-sum">{FISH_SOURCES.length} источников и латинские названия видов по FishBase</span>
          <span className="fish-tg" aria-hidden="true" />
        </summary>
        <div className="fish-body">
          <ol className="flex flex-col gap-2" style={{ paddingLeft: 20 }}>
            {FISH_SOURCES.map((s, i) => (
              <li key={s.href}>
                {i + 1}.{' '}
                <a href={s.href} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--accent)]">
                  {s.label}
                </a>
              </li>
            ))}
          </ol>
          <p className="mt-4 mb-2">Латинские названия видов — по карточкам FishBase:</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {FISH_SPECIES.map((f) => {
              const url = fishBaseUrl(f.nameLatin);
              return url ? (
                <li key={f.id}>
                  <a href={url} className="underline hover:text-[var(--accent)]" rel="noopener noreferrer" target="_blank">{f.name} — <i>{f.nameLatin}</i></a>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      </details>
    </section>
  );
}
