import React from 'react';
import type { Metadata } from 'next';
import { OfficialSeasonNote } from '@/components/fish/OfficialSeasonNote';
import { FISH_TEXT_REVISION, SALMON_FISH_IDS } from '@/lib/fish/fish-sources';
import { BreadcrumbJsonLd } from '@/components/seo/JsonLd';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Sparkles, ArrowDown, ArrowLeft } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { plural } from '@/lib/home/data-freshness';
import { TopicTours } from '@/components/tours/TopicTours';
import { fishingTopicTour, moreToursLabel } from '@/lib/tours/topic-tour';
import { OFFER_ORDER_NOTE_SHORT_RU } from '@/lib/tours/offer-order';
import { getFishingTours } from '@/lib/fish/fishing-tours';
import { fishingToursForSpecies, troutTours } from '@/lib/fish/species-tours';
import { FISH_SPECIES, FISH_BY_ID, formatSeasonMonths, getActiveSpecies } from '@/lib/fish-species';
import DescriptionWithFishLinks from '@/components/shared/DescriptionWithFishLinks';
import { FishGuide } from '@/components/fish/FishGuide';
import { FishAbout } from '@/components/fish/FishAbout';
import { FishThumb } from '@/components/fish/FishThumb';
import { SpeciesRules } from '@/components/fish/SpeciesRules';
import { MONTH_PREPOSITIONAL, kamchatkaMonth } from '@/lib/fish/kamchatka-now';
import '../fish-topic.css';
import { DEFAULT_OG_IMAGE, defaultOgImages } from '@/lib/seo/og-image';
import { fishMetaDescription, fishSearchMeta } from '@/lib/seo/fish-description';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { pageContainer } from '@/lib/layout/page-width';
import { photoSrc } from '@/lib/images/variant';

// Рендер на запросе. Прежде generateStaticParams + revalidate = 3600: двенадцать
// карточек собирались на сборке Docker без базы, и блок туров на рыбалку
// пропадал у каждой до первой перегенерации (аудит 01.10). Справочник видов —
// константа, а туры живые; сборка их знать не может.
// Сторож: tests/unit/no-build-time-db.test.ts.
export const dynamic = 'force-dynamic';

const MONTH_SHORT = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
  'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

interface Props { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const species = FISH_BY_ID[id];
  if (!species) return { title: 'Вид не найден' };

  const search = fishSearchMeta(id);
  const title = search?.title ?? `${species.name} на Камчатке — ${species.nameLatin}`;
  // Сезон — первым и в пределах выдачи (аудит vedarai.ru 01.10), если нет
  // точечного сниппета под запрос Search Console.
  const desc = search?.description ?? fishMetaDescription(species);

  return {
    title,
    description: desc,
    keywords: [
      species.name, `${species.name} Камчатка`, `рыбалка на ${species.name.toLowerCase()}`,
      species.nameLatin, 'рыбалка Камчатка', 'рыболовные туры',
    ],
    alternates: { canonical: `https://vedarai.ru/fish/${id}` },
    openGraph: {
      images: defaultOgImages(),
      title,
      description: desc,
      url: `https://vedarai.ru/fish/${id}`,
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: desc,
    },
  };
}

/** Все рыболовные туры витрины: их немного, отбор по виду идёт после чтения. */
const ALL_FISHING_TOURS = 100;

export default async function FishDetailPage({ params }: Props) {
  const { id } = await params;
  const species = FISH_BY_ID[id];
  if (!species) notFound();

  const isCompactHero = Boolean(species.factChips?.length);
  const month = kamchatkaMonth();
  const named = fishingToursForSpecies(await getFishingTours(ALL_FISHING_TOURS), species.id);
  // Форель: туры текущего сезона видны сразу, второй сезон — под раскрытием (макет 01.01.2027).
  const trout = species.id === 'forel' && named.length > 0 ? troutTours(named, month, OFFER_ORDER_NOTE_SHORT_RU) : null;
  const tours = trout?.tours ?? named;

  const search = fishSearchMeta(id);
  const h1Text = species.h1 ?? species.name;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: search?.title ?? `${species.name} на Камчатке — ${species.nameLatin}`,
    description: search?.description ?? species.shortDesc,
    url: `https://vedarai.ru/fish/${id}`,
    inLanguage: 'ru',
    about: { '@type': 'Thing', name: species.name, alternateName: species.nameLatin },
    // Обязательные поля Article (Сыщик 21.11, §4.6): дата — ревизия текста
    // справочника или дата обновления конкретной карточки; картинка — своя, иначе og:image.
    '@id': `https://vedarai.ru/fish/${id}#article`,
    datePublished: FISH_TEXT_REVISION,
    dateModified: species.dateModified ?? FISH_TEXT_REVISION,
    author: { '@id': 'https://vedarai.ru/#organization' },
    publisher: { '@id': 'https://vedarai.ru/#organization' },
    image: `https://vedarai.ru${species.image?.src ?? DEFAULT_OG_IMAGE}`,
  };

  const faqJsonLd = species.faq?.length
    ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: species.faq.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      }
    : null;

  // Другие виды: базовые 6 видов + дополнительные ссылки (relatedSpeciesIds) без вытеснения существующих.
  const baseOthers = FISH_SPECIES.filter((f) => f.id !== id).slice(0, 6);
  const baseIds = new Set(baseOthers.map((s) => s.id));
  const extraOthers = (species.relatedSpeciesIds ?? [])
    .map((relId) => FISH_BY_ID[relId])
    .filter((s): s is NonNullable<typeof s> => Boolean(s) && s.id !== id && !baseIds.has(s.id));
  const others = [...baseOthers, ...extraOthers];

  const inSeasonNow = species.seasonMonths.includes(month);
  const catchingNow = getActiveSpecies(month).filter(f => f.id !== id);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }} />
      {faqJsonLd && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(faqJsonLd) }} />
      )}
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru' },
        { name: 'Рыбалка на Камчатке', url: 'https://vedarai.ru/fish' },
        { name: species.name, url: `https://vedarai.ru/fish/${id}` },
      ]} />
      <Header />
      <main className="pt-16 pb-16 fish-topic">

        {/* Hero banner */}
        <div
          className={`w-full ${isCompactHero ? 'py-8 sm:py-12' : 'py-14'}`}
          style={{ background: `linear-gradient(135deg, ${species.color}12 0%, ${species.color}06 100%)` }}
        >
          <div className={pageContainer('card')}>
            <Link
              href="/fish"
              className="inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)] hover:text-[var(--accent)] mb-4 sm:mb-6 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Все рыбы Камчатки
            </Link>

            <div className="flex items-start gap-4 sm:gap-5">
              <FishThumb
                species={species}
                size={isCompactHero ? 36 : 42}
                className={`${isCompactHero ? 'w-12 h-12 sm:w-16 sm:h-16' : 'w-16 h-16'} rounded-lg flex items-center justify-center flex-shrink-0`}
              />
              <div className="min-w-0">
                <h1
                  className={`${isCompactHero ? 'text-3xl sm:text-4xl' : 'text-4xl md:text-5xl'} font-bold text-[var(--text-primary)] leading-tight`}
                  style={{ fontFamily: 'var(--font-playfair)' }}
                >
                  {h1Text}
                </h1>
                <p className={`text-[var(--text-muted)] italic ${isCompactHero ? 'text-sm sm:text-base' : 'text-lg'} mt-1`}>
                  {species.nameLatin}
                </p>
              </div>
            </div>

            {isCompactHero && (
              <>
                <p className="mt-4 max-w-2xl text-base text-[var(--text-secondary)] leading-relaxed" data-hero-lead="">
                  {species.heroLead ?? species.shortDesc}
                </p>
                <div className="fish-fact-chips mt-4" data-fact-chips="">
                  {species.factChips!.map((chip) => (
                    <span
                      key={chip.label}
                      className={`fish-fact-chip ${chip.tone === 'warn' ? 'fish-fact-chip-warn' : ''}`}
                    >
                      {chip.label}
                    </span>
                  ))}
                </div>
              </>
            )}

            {/* Прямой ответ на вопрос из выдачи — первым абзацем, с источником (Сыщик 21.11, GSC). */}
            {species.leadAnswer && (
              <p className="mt-6 max-w-2xl text-lg text-[var(--text-primary)] leading-relaxed" data-lead-answer>
                {species.leadAnswer.text}{' '}
                <a
                  href={species.leadAnswer.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-[var(--text-muted)] underline hover:text-[var(--accent)]"
                >
                  Источник: {species.leadAnswer.source.title}
                </a>
                {species.leadAnswer.moreSources?.map((s) => (
                  <span key={s.url}>
                    {'; '}
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-[var(--text-muted)] underline hover:text-[var(--accent)]"
                    >
                      {s.title}
                    </a>
                  </span>
                ))}
              </p>
            )}

            {/* Season bar / 6×2 calendar */}
            {isCompactHero ? (
              <div className="mt-6 fish-cal-card" data-season-calendar="6x2">
                <p className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-widest mb-2.5">
                  Календарь сезона по месяцам
                </p>
                <div className="fish-cal-grid" role="list" aria-label="Сезон ловли по месяцам">
                  {MONTH_SHORT.map((m, i) => {
                    const active = species.seasonMonths.includes(i + 1);
                    const isNow = i + 1 === month;
                    return (
                      <div
                        key={m}
                        role="listitem"
                        className={`fish-cal-cell ${active ? 'fish-cal-cell-active' : ''} ${isNow ? 'fish-cal-cell-now' : ''}`}
                        aria-current={isNow ? 'date' : undefined}
                      >
                        {m}
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-2.5 leading-snug" data-season-now={inSeasonNow ? 'in' : 'out'}>
                  <span className="font-semibold text-[var(--text-primary)]">
                    Активный сезон: {species.season.toLowerCase()}
                  </span>
                  {' · '}
                  {inSeasonNow ? 'сейчас в сезоне' : 'сейчас вне сезона'}
                </p>
                {trout?.calendarNote && (
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]" data-calendar-tours-note="">{trout.calendarNote}</p>
                )}
                {trout && (
                  <a href="#tury" className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[var(--accent)] underline-offset-2 hover:underline" data-calendar-tours-link="">
                    {trout.linkLabel}<ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
              </div>
            ) : (
              <div className="mt-8">
                <p className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-widest mb-2">
                  Сезон ловли
                </p>
                <div className="flex gap-1">
                  {MONTH_SHORT.map((m, i) => {
                    const active = species.seasonMonths.includes(i + 1);
                    return (
                      <div key={m} className="flex-1 text-center">
                        <div
                          className="h-2 rounded-full mb-1"
                          style={{
                            background: active ? species.color : 'var(--bg-hover)',
                            opacity: active ? 1 : 0.4,
                          }}
                        />
                        <span
                          className="text-xs font-medium block"
                          style={{ color: active ? species.color : 'var(--text-muted)' }}
                        >
                          {m}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3">
                  <span
                    className={`fish-tag ${inSeasonNow ? 'fish-tag-now' : 'fish-tag-warn'}`}
                    data-season-now={inSeasonNow ? 'in' : 'out'}
                  >
                    {inSeasonNow ? 'сейчас в сезоне' : 'сейчас вне сезона'}
                  </span>
                </p>
                <p className="text-sm text-[var(--text-secondary)] mt-2">
                  <span className="font-semibold text-[var(--text-primary)]">{species.season}</span>
                  {' — '}
                  {formatSeasonMonths(species.seasonMonths) === 'Круглый год'
                    ? 'доступна круглый год'
                    : `активный сезон: ${formatSeasonMonths(species.seasonMonths)}`}
                </p>
                {SALMON_FISH_IDS.has(species.id) && <OfficialSeasonNote />}
              </div>
            )}
          </div>
        </div>

        <div className={`${pageContainer('card')} mt-8 sm:mt-10 space-y-8 sm:space-y-10 lg:columns-2 lg:gap-10 lg:[&>*]:break-inside-avoid`}>

          {/* Какая форель водится на Камчатке — по проверенным источникам */}
          {species.speciesBreakdown && (
            <section aria-labelledby={`breakdown-${species.id}`} data-species-breakdown="">
              <h2
                id={`breakdown-${species.id}`}
                className="text-2xl font-bold text-[var(--text-primary)] mb-4"
                style={{ fontFamily: 'var(--font-playfair)' }}
              >
                {species.speciesBreakdown.heading}
              </h2>
              <div className="space-y-4">
                {species.speciesBreakdown.items.map((item) => (
                  <div key={item.title} className="ds-card p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base sm:text-lg font-bold text-[var(--text-primary)] leading-snug">
                          {item.title}
                        </h3>
                        <p className="text-xs italic text-[var(--text-muted)]">{item.latin}</p>
                      </div>
                      {item.badge && (
                        <span className={`fish-tag ${item.badge.tone === 'warn' ? 'fish-tag-warn' : ''}`}>
                          {item.badge.label}
                        </span>
                      )}
                    </div>
                    <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
                      {item.text}
                    </p>
                    {item.internalLink && (
                      <p className="pt-0.5">
                        <Link
                          href={item.internalLink.href}
                          className="inline-flex items-center text-sm font-semibold text-[var(--accent)] hover:underline"
                        >
                          {item.internalLink.label}
                        </Link>
                      </p>
                    )}
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                      Источники:{' '}
                      {item.sources.map((src, i) => (
                        <React.Fragment key={src.url}>
                          {i > 0 && ', '}
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline hover:text-[var(--accent)]"
                          >
                            {src.title}
                          </a>
                        </React.Fragment>
                      ))}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Описание. Если лид уже выведен в компактной шапке, не дублируем его. */}
          {(!isCompactHero || species.image) && (
            <section>
              {species.image && (
                <figure className="mb-6 rounded-lg overflow-hidden bg-[var(--bg-card)] border border-[var(--border)]">
                  {/* eslint-disable-next-line @next/next/no-img-element -- images.unoptimized, статичный файл из public */}
                  <img
                    src={photoSrc(species.image.src, 1280)}
                    alt={species.image.alt}
                    width={1000}
                    height={500}
                    loading="eager"
                    className="w-full h-auto"
                  />
                </figure>
              )}
              {!isCompactHero && (
                <DescriptionWithFishLinks
                  paragraphs={[species.shortDesc]}
                  excludeId={species.id}
                  className="text-lg text-[var(--text-secondary)] leading-relaxed"
                />
              )}
            </section>
          )}

          {/* Характеристики: три факта строками (макет Эскиза 05.12.2026) */}
          <section>
            <dl className="ds-card divide-y divide-[var(--border)] p-0" data-species-facts="">
              <div className="grid grid-cols-[88px_1fr] gap-2 px-4 py-3 text-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] pt-0.5">Рекорд</dt>
                <dd className="font-bold text-[var(--text-primary)]">{species.recordKg}</dd>
              </div>
              <div className="grid grid-cols-[88px_1fr] gap-2 px-4 py-3 text-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] pt-0.5">Место</dt>
                <dd className="text-[var(--text-primary)] leading-snug">{species.habitat}</dd>
              </div>
              <div className="grid grid-cols-[88px_1fr] gap-2 px-4 py-3 text-sm">
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] pt-0.5">Методы</dt>
                <dd className="flex flex-wrap gap-1">
                  {species.methods.map(m => (
                    <span key={m} className="text-xs px-2 py-0.5 rounded-full font-medium bg-[var(--bg-hover)] text-[var(--text-primary)]">{m}</span>
                  ))}
                </dd>
              </div>
              {/* Туры стоят ниже правил ловли; здесь — одна строка, чтобы о них знали. У форели ссылка — под календарём. */}
              {tours.length > 0 && !trout && (
                <div className="grid grid-cols-[88px_1fr] gap-2 px-4 py-1 text-sm items-center" data-fish-tours-line="">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Туры</dt>
                  <dd>
                    <a href="#tury" className="inline-flex min-h-11 items-center text-[var(--accent)] underline-offset-2 hover:underline">
                      {tours.length} {plural(tours.length, 'рыболовный тур', 'рыболовных тура', 'рыболовных туров')} — ниже на странице
                    </a>
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Подробный разбор вида — если записан (12.11, кета). */}
          <FishGuide species={species} />

          {/* Очерк о виде по источникам — если записан (21.11). */}
          <FishAbout species={species} />

          {/* Путёвка и правила — ниже «О виде»; лососям правила показывает OfficialSeasonNote в шапке. */}
          {!SALMON_FISH_IDS.has(species.id) && <SpeciesRules species={species} />}

          {/* Интересный факт */}
          <section
            className="rounded-xl p-5 flex gap-3"
            style={{ background: `${species.color}08`, border: `1px solid ${species.color}20` }}
          >
            <Sparkles className="w-5 h-5 mt-0.5 flex-shrink-0" style={{ color: species.color }} />
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest mb-1.5"
                style={{ color: species.color }}>
                Интересный факт
              </p>
              <DescriptionWithFishLinks
                paragraphs={[species.funFact]}
                excludeId={species.id}
                className="text-[var(--text-secondary)] leading-relaxed"
              />
            </div>
          </section>

          <TopicTours
            id="tury"
            heading="Туры на рыбалку"
            tours={tours.map(fishingTopicTour)}
            note={trout?.note}
            visible={trout?.visible}
            moreLabel={(n) => moreToursLabel(n, { about: trout?.hiddenAbout })}
            orderNote={trout?.orderNote ?? OFFER_ORDER_NOTE_SHORT_RU}
            allHref="/hub/fishing"
            allLabel="Все рыболовные туры"
          />

          {/* FAQ (нативные <details>/<summary>, весь текст в SSR HTML) */}
          {species.faq && species.faq.length > 0 && (
            <section aria-labelledby={`faq-${species.id}`} data-species-faq="">
              <h2
                id={`faq-${species.id}`}
                className="text-2xl font-bold text-[var(--text-primary)] mb-4"
                style={{ fontFamily: 'var(--font-playfair)' }}
              >
                Частые вопросы
              </h2>
              <div className="space-y-2.5">
                {species.faq.map((item) => (
                  <details key={item.question} className="fish-faq-item">
                    <summary>{item.question}</summary>
                    <div className="fish-faq-body">{item.answer}</div>
                  </details>
                ))}
              </div>
            </section>
          )}

          {catchingNow.length > 0 && (
            <section aria-label={`Что ловят сейчас, в ${MONTH_PREPOSITIONAL[month - 1]}`} data-catching-now="">
              <p className="mb-2 text-base font-bold text-[var(--text-primary)]">
                Что ловят сейчас, в {MONTH_PREPOSITIONAL[month - 1]}
              </p>
              <div className="fish-chips" style={{ flexWrap: 'wrap', overflow: 'visible' }}>
                {catchingNow.map(s => (
                  <Link key={s.id} href={`/fish/${s.id}`} className="fish-chip">{s.name}</Link>
                ))}
              </div>
            </section>
          )}

          {/* Другие виды */}
          <section>
            <h2 className="text-xl font-bold text-[var(--text-primary)] mb-4"
              style={{ fontFamily: 'var(--font-playfair)' }}>
              Другие виды
            </h2>
            <div className="fish-chips" style={{ flexWrap: 'wrap', overflow: 'visible' }}>
              {others.map(s => (
                <Link key={s.id} href={`/fish/${s.id}`} className="fish-chip" title={s.season}>
                  {s.name}
                </Link>
              ))}
            </div>
          </section>

        </div>
      </main>
    </>
  );
}
