import type { Metadata } from 'next';
import { OfficialSeasonNote } from '@/components/fish/OfficialSeasonNote';
import { FISH_TEXT_REVISION, SALMON_FISH_IDS } from '@/lib/fish/fish-sources';
import { BreadcrumbJsonLd } from '@/components/seo/JsonLd';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Sparkles, ArrowLeft } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { FishingToursBlock } from '@/components/fish/FishingToursBlock';
import { getFishingTours } from '@/lib/fish/fishing-tours';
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

// Рендер на запросе. Прежде generateStaticParams + revalidate = 3600: двенадцать
// карточек собирались на сборке Docker без базы, и блок туров на рыбалку
// пропадал у каждой до первой перегенерации (аудит 01.10). Справочник видов —
// константа, а туры живые; сборка их знать не может.
// Сторож: tests/unit/no-build-time-db.test.ts.
export const dynamic = 'force-dynamic';

const MONTH_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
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

export default async function FishDetailPage({ params }: Props) {
  const { id } = await params;
  const species = FISH_BY_ID[id];
  if (!species) notFound();

  const tours = await getFishingTours();

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: `${species.name} на Камчатке — ${species.nameLatin}`,
    description: species.shortDesc,
    url: `https://vedarai.ru/fish/${id}`,
    inLanguage: 'ru',
    about: { '@type': 'Thing', name: species.name, alternateName: species.nameLatin },
    // Обязательные поля Article (Сыщик 21.11, §4.6): дата — ревизия текста
    // справочника, как lastmod в sitemap; картинка — своя, иначе og:image.
    '@id': `https://vedarai.ru/fish/${id}#article`,
    datePublished: FISH_TEXT_REVISION,
    dateModified: FISH_TEXT_REVISION,
    author: { '@id': 'https://vedarai.ru/#organization' },
    publisher: { '@id': 'https://vedarai.ru/#organization' },
    image: `https://vedarai.ru${species.image?.src ?? DEFAULT_OG_IMAGE}`,
  };

  // Other species (exclude current)
  const others = FISH_SPECIES.filter(f => f.id !== id).slice(0, 6);
  const month = kamchatkaMonth();
  const inSeasonNow = species.seasonMonths.includes(month);
  const catchingNow = getActiveSpecies(month).filter(f => f.id !== id);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }} />
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru' },
        { name: 'Рыбы Камчатки', url: 'https://vedarai.ru/fish' },
        { name: species.name, url: `https://vedarai.ru/fish/${id}` },
      ]} />
      <Header />
      <main className="pt-16 pb-16 fish-topic">

        {/* Hero banner */}
        <div
          className="w-full py-14 px-4"
          style={{ background: `linear-gradient(135deg, ${species.color}12 0%, ${species.color}06 100%)` }}
        >
          <div className="max-w-4xl mx-auto">
            <Link
              href="/fish"
              className="inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)] hover:text-[var(--accent)] mb-6 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Все рыбы Камчатки
            </Link>

            <div className="flex items-start gap-5">
              <FishThumb
                species={species}
                size={42}
                className="w-16 h-16 rounded-lg flex items-center justify-center flex-shrink-0"
              />
              <div>
                <h1
                  className="text-4xl md:text-5xl font-bold text-[var(--text-primary)] leading-tight"
                  style={{ fontFamily: 'var(--font-playfair)' }}
                >
                  {species.name}
                </h1>
                <p className="text-[var(--text-muted)] italic text-lg mt-1">{species.nameLatin}</p>
              </div>
            </div>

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

            {/* Season bar */}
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
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-4 mt-10 space-y-10">

          {/* Описание. Упомянутые виды кликабельны (владелец 07.08: «лосось»
              перечисляет чавычу-нерку-кижуча — а страницы описаний у нас есть,
              открытие логично). Текущий вид исключён — сам на себя не ссылаемся. */}
          <section>
            {species.image && (
              <figure className="mb-6 rounded-lg overflow-hidden bg-[var(--bg-card)] border border-[var(--border)]">
                {/* eslint-disable-next-line @next/next/no-img-element -- images.unoptimized, статичный файл из public */}
                <img
                  src={species.image.src}
                  alt={species.image.alt}
                  width={1000}
                  height={500}
                  loading="eager"
                  className="w-full h-auto"
                />
              </figure>
            )}
            <DescriptionWithFishLinks
              paragraphs={[species.shortDesc]}
              excludeId={species.id}
              className="text-lg text-[var(--text-secondary)] leading-relaxed"
            />
          </section>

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

          <FishingToursBlock tours={tours} variant="rail" />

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
