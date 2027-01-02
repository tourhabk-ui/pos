/**
 * Страница статьи.
 *
 * Текст пришёл из справочника маршрутов, где лежал заметкой источника. Здесь
 * он показывается тем, что он есть: статьёй. Ни карты, ни кнопки «в путь» —
 * идти тут некуда, и предлагать это было бы обманом.
 */
import { LANDING_CANONICAL } from '@/lib/landings/landings';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { pageContainer } from '@/lib/layout/page-width';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { getArticle, listArticleLinks, type ArticleLink } from '@/lib/articles/queries';
import { circularNext } from '@/lib/seo/circular-links';
import { articleTopicOgImages, defaultOgImages } from '@/lib/seo/og-image';
import { metaDescription } from '@/lib/seo/meta-description';
import { isArticleIndexable, NOINDEX_FOLLOW } from '@/lib/articles/noindex';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import { RecordModified } from '@/components/seo/RecordModified';
import { formatRecordDate, recordDateIso, webPageModifiedJsonLd } from '@/lib/seo/record-modified';
import { brandedTitle } from '@/lib/seo/title-fit';
import { parseArticleMarkdown, faqFromBlocks } from '@/lib/articles/markdown';
import { articleJsonLd } from '@/lib/articles/article-jsonld';
import { articleHref } from '@/lib/articles/article-redirects';
import { ArticleMarkdown } from '@/components/articles/ArticleMarkdown';
import { ARTICLE_TOURS_AFTER_SECTION, loadArticleTours } from '@/lib/articles/article-tours';
import { TopicTours } from '@/components/tours/TopicTours';
import { landingTopicTour } from '@/lib/tours/topic-tour';
import { OFFER_ORDER_NOTE_TURNS_SHORT_RU } from '@/lib/tours/offer-order';
import { ZH_WINTER_GUIDE, zhGuideHreflang } from '@/lib/zh/guides';

export const dynamic = 'force-dynamic';

/**
 * Сколько статей предлагать дальше. Перепись 14.10 (прогон 10): на каждую из
 * 27 статей вела одна ссылка — с оглавления. Следующие по кругу дают каждой
 * ровно READ_NEXT входящих (lib/seo/circular-links).
 */
const READ_NEXT = 4;

/** Соседи по оглавлению. Не прочитались — блока нет, причина в логе (§4.0). */
async function readNext(slug: string): Promise<ArticleLink[]> {
  try {
    return circularNext(await listArticleLinks(), (a) => a.slug === slug, READ_NEXT);
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[articles/page] соседние статьи не прочитаны:', slug, `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return [];
  }
}

interface Props { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const article = await getArticle(slug);
  if (!article) return { title: 'Статья не найдена' };

  // Переписанная статья (миграция 1471) несёт свои заголовок и описание
  // сниппета. Прежняя — по предложению или слову, а не slice(0, 160) посреди
  // слова (lib/seo/meta-description).
  const description = article.metaDescription ?? metaDescription(article.body);
  const title = article.metaTitle ?? article.title;
  const ownOg = articleTopicOgImages(article.slug);
  const canonicalPath = LANDING_CANONICAL[`/articles/${article.slug}`] ?? `/articles/${article.slug}`;
  // /articles/zima ↔ /zh/kamchatka-zimoj, только если канон остаётся на самой статье.
  const languages =
    article.slug === 'zima' && canonicalPath === '/articles/zima'
      ? zhGuideHreflang(ZH_WINTER_GUIDE, 'https://vedarai.ru')
      : undefined;
  return {
    title: article.metaTitle ? brandedTitle(article.metaTitle) : article.title,
    description: description || `${article.title}: материал о Камчатке.`,
    // Статья-двойник хаба объявляет канонической посадочную (LANDING_CANONICAL).
    alternates: { canonical: `https://vedarai.ru${canonicalPath}`, ...(languages ? { languages } : {}) },
    // Копия чужого текста — вне индекса, ссылки проходят (lib/articles/noindex,
    // аудит 20.11): slug в списке или источник — kamchatkaland.ru.
    ...(isArticleIndexable(article.slug, article.sourceUrl) ? {} : { robots: NOINDEX_FOLLOW }),
    openGraph: {
      images: ownOg ?? defaultOgImages(),
      title,
      description: description || undefined,
      url: `https://vedarai.ru/articles/${article.slug}`,
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'article',
    },
    ...(ownOg ? {
      twitter: {
        card: 'summary_large_image' as const,
        title,
        description: description || undefined,
        images: ownOg.map((i) => i.url),
      },
    } : {}),
  };
}

export default async function ArticlePage({ params }: Props) {
  const { slug } = await params;
  const article = await getArticle(slug);
  if (!article) notFound();
  const [next, themed] = await Promise.all([readNext(article.slug), loadArticleTours(article.slug)]);
  const tours = themed && (
    <TopicTours
      id="tury"
      heading={themed.heading}
      tours={themed.tours.map(landingTopicTour)}
      orderNote={OFFER_ORDER_NOTE_TURNS_SHORT_RU}
      allHref="/catalog"
      allLabel="Все туры в каталоге"
    />
  );

  const url = `https://vedarai.ru/articles/${article.slug}`;
  // Переписанная статья (rewritten_at, миграция 1471) — markdown: разделы,
  // списки, таблицы, сноски. Прежняя — абзацы по пустым строкам: текст пришёл
  // из скрейпа, разметки в нём нет.
  const blocks = article.rewrittenAt ? parseArticleMarkdown(article.body ?? '') : null;
  const paragraphs = blocks ? [] : (article.body ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Разметка: переписанная — Article (+ FAQPage из «Частых вопросов»), даты
  // только из записи; прежняя — узел WebPage с датой правки (lib/seo/record-modified).
  const ownOg = articleTopicOgImages(article.slug);
  const pageLd = blocks
    ? articleJsonLd({
        url,
        site: 'https://vedarai.ru',
        headline: article.title,
        description: article.metaDescription,
        datePublished: article.rewrittenAt,
        dateModified: article.updatedAt,
        faq: faqFromBlocks(blocks),
        image: ownOg?.[0]?.url,
      })
    : webPageModifiedJsonLd({ url, name: article.title, dateModified: article.updatedAt });

  return (
    <>
      {pageLd && <JsonLd data={pageLd} />}
      {!blocks && ownOg?.[0] && (
        <JsonLd data={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          url,
          name: article.title,
          image: ownOg[0].url,
        }} />
      )}
      {/* Хлебные крошки (Сыщик 21.11, §4.7). */}
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru' },
        { name: 'Статьи о Камчатке', url: 'https://vedarai.ru/articles' },
        { name: article.title, url },
      ]} />
      <Header />
      <main className="ds-page pt-20 pb-16">
      {/* Чтение (lib/layout/page-width, 14.11): статья стояла у левого края окна без полей. */}
      <div className={pageContainer('reading')}>
        <Link
          href="/articles"
          className="inline-flex items-center gap-1 text-sm text-[var(--ocean)] mb-6 transition-all duration-200 hover:opacity-80"
        >
          <ArrowLeft className="w-4 h-4" /> Все статьи
        </Link>

        <article>
          {article.topic && (
            <p className="text-xs font-semibold text-[var(--accent)] uppercase tracking-widest mb-2">
              {article.topic}
            </p>
          )}
          <h1 className="ds-h1 mb-6" style={{ fontFamily: 'var(--font-playfair)' }}>
            {article.title}
          </h1>
          {article.slug === 'goryachie-istochniki' && formatRecordDate(article.rewrittenAt) && (
            <p className="text-xs text-[var(--text-muted)] mb-4" data-record-modified="">
              Редакция Ведар · факты проверены{' '}
              <time dateTime={recordDateIso(article.rewrittenAt) ?? undefined}>{formatRecordDate(article.rewrittenAt)}</time>
            </p>
          )}

          {blocks ? (
            <ArticleMarkdown blocks={blocks} slug={article.slug} inset={tours ? { afterSection: ARTICLE_TOURS_AFTER_SECTION, node: tours } : undefined} />
          ) : paragraphs.length === 0 ? (
            // Текста нет — так и сказано. Пустая страница читалась бы как сбой.
            <p className="text-[var(--text-secondary)]">
              Текст статьи не сохранился при переносе.
            </p>
          ) : (
            <div className="space-y-4">
              {paragraphs.map((p, i) => (
                <p key={i} className="text-[var(--text-primary)] leading-relaxed">{p}</p>
              ))}
              {tours && <div className="pt-4">{tours}</div>}
            </div>
          )}

          {/* Первоисточник называется: текст не наш, и приписывать его себе нельзя. */}
          {article.sourceUrl && (
            <p className="mt-8 pt-4 border-t border-[var(--border)] text-sm text-[var(--text-muted)]">
              Источник:{' '}
              <a
                href={article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 text-[var(--ocean)]"
              >
                {article.sourceName || new URL(article.sourceUrl).hostname}
                <ExternalLink className="w-3 h-3" />
              </a>
            </p>
          )}
          {article.slug === 'zima' && (
            <p className="mt-6 text-sm text-[var(--text-secondary)]">
              Зимний подлёдный лов корюшки и наваги, сроки сезона и нормы вылова — в разделе{' '}
              <Link href="/fish#koryushka-podledka" className="text-[var(--ocean)] underline underline-offset-2 hover:no-underline">
                «Рыбалка на Камчатке: корюшка и подлёдный лов»
              </Link>
              .
            </p>
          )}
          <RecordModified value={article.updatedAt} className="mt-4 text-xs text-[var(--text-muted)]" />
        </article>

        {next.length > 0 && (
          <nav aria-labelledby="read-next" className="mt-12">
            <h2 id="read-next" className="ds-h2 mb-4">Читайте дальше</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {next.map((a) => (
                <li key={a.slug}>
                  <Link
                    href={articleHref(a.slug)}
                    className="ds-card block h-full p-4 transition-all duration-200 hover:bg-[var(--bg-hover)]"
                  >
                    {a.topic && (
                      <span className="block text-xs font-semibold text-[var(--accent)] uppercase tracking-widest mb-1">
                        {a.topic}
                      </span>
                    )}
                    <span className="font-medium text-[var(--text-primary)]">{a.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      </main>
      <LandingCrossLink path={`/articles/${slug}`} />
    </>
  );
}
