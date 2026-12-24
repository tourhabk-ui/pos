/**
 * Раздел статей — оглавление.
 *
 * Построен как справочник рыб (`/fish`) по решению владельца 11.08: «нужно
 * сделать раздел статьи так же как с видами рыб, это было бы логичней».
 *
 * Содержимое пришло из справочника МАРШРУТОВ, где двадцать шесть заметок
 * («Флора Камчатки», «Растения Камчатки», «Экологические проблемы Камчатки»)
 * лежали видимыми — то есть предлагались туристу как то, по чему можно пойти.
 * Текст не мусор; мусором его делала неправильная полка.
 */
import { pageContainer } from '@/lib/layout/page-width';
import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen, ArrowRight } from 'lucide-react';
import { KamchatkaGuide } from '@/components/landings/KamchatkaGuide';
import { Header } from '@/components/layout/Header';
import { listArticles, listArticleLinks, groupByTopic, type Article } from '@/lib/articles/queries';
import { parseArticleMarkdown, shortAnswer } from '@/lib/articles/markdown';
import { articlesHubIndexable, isArticleIndexable, NOINDEX_FOLLOW } from '@/lib/articles/noindex';
import { defaultOgImages } from '@/lib/seo/og-image';

export const dynamic = 'force-dynamic';

const HUB_METADATA: Metadata = {
  // Интент хаба — СПРАВОЧНИК о крае. Новости сезона и обстановки — в /blog
  // (срез 02.10: два хаба делили один запрос).
  title: 'Справочник о Камчатке: природа, рельеф, реки, сезоны',
  description:
    'Справочные статьи о Камчатке: флора и фауна, рельеф, реки и водопады, посёлки, сезоны, экология — что знать до выхода на маршрут. Новости сезона — в блоге.',
  keywords: [
    'статьи о Камчатке', 'природа Камчатки', 'флора Камчатки', 'растения Камчатки',
    'рельеф Камчатки', 'водопады Камчатки', 'зима на Камчатке', 'экология Камчатки',
  ],
  alternates: { canonical: 'https://vedarai.ru/articles' },
  openGraph: {
    images: defaultOgImages(),
    title: 'Статьи о Камчатке',
    description: 'Природа, край, сезоны — справочные материалы о полуострове.',
    url: 'https://vedarai.ru/articles',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
};

/**
 * Оглавление закрыто от индекса, пока все статьи — копии источника
 * (lib/articles/noindex, аудит 20.11): тело страницы — их выдержки. Первая
 * переписанная статья открывает и оглавление. Список не прочитался — robots
 * не трогаем.
 */
export async function generateMetadata(): Promise<Metadata> {
  try {
    const links = await listArticleLinks();
    if (!articlesHubIndexable(links)) return { ...HUB_METADATA, robots: NOINDEX_FOLLOW };
  } catch (e) {
    console.error('[articles] список для robots не прочитан:', e instanceof Error ? e.message : e);
  }
  return HUB_METADATA;
}

/**
 * Анонс карточки: только у статей, которые мы готовы отдать в индекс. У копий
 * (noindex-список или источник kamchatkaland.ru, lib/articles/noindex) анонса нет — название и ссылка: иначе чужой текст
 * попал бы в индекс через хаб, когда хаб снова станет index (замечание
 * Сыщика 21.11).
 */
function teaser(a: Article): string {
  if (!isArticleIndexable(a.slug, a.sourceUrl)) return '';
  // Переписанная статья (миграция 1471) — выдержка из НОВОГО текста:
  // описание сниппета или короткий ответ; markdown в выдержку не попадает.
  if (a.rewrittenAt) {
    return a.metaDescription ?? excerpt(shortAnswer(parseArticleMarkdown(a.body ?? '')));
  }
  return excerpt(a.body);
}

/** Первые предложения текста — чтобы по карточке было понятно, о чём статья. */
function excerpt(body: string | null, limit = 160): string {
  const text = (body ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export default async function ArticlesIndexPage() {
  const articles = await listArticles();
  const groups = groupByTopic(articles);

  return (
    <>
      <Header />
      <main className="ds-page pt-20 pb-16">
      <div className={pageContainer('showcase')}>
        <div className="mb-10">
          <p className="text-xs font-semibold text-[var(--accent)] uppercase tracking-widest mb-2">
            Справочник
          </p>
          <h1 className="ds-h1 mb-3" style={{ fontFamily: 'var(--font-playfair)' }}>
            Статьи о Камчатке
          </h1>
          <p className="text-[var(--text-secondary)] max-w-xl">
            Природа, край и сезоны полуострова — то, что стоит прочитать до выхода на маршрут.
            Что меняется прямо сейчас — в{' '}
            <Link href="/blog" className="underline underline-offset-4 hover:text-[var(--accent)]">новостях сезона</Link>.
          </p>
        </div>

        {/* Пусто — так и сказано. Молчаливая страница читалась бы как поломка. */}
        {articles.length === 0 ? (
          <div className="ds-card p-8 text-center">
            <BookOpen className="w-8 h-8 mx-auto mb-3 text-[var(--text-muted)]" />
            <p className="text-[var(--text-secondary)]">Статей пока нет.</p>
          </div>
        ) : (
          <div className="space-y-10">
            {groups.map((group) => (
              <section key={group.topic}>
                <h2 className="ds-h2 mb-4" style={{ fontFamily: 'var(--font-playfair)' }}>
                  {group.topic}
                </h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {group.items.map((a) => {
                    const lead = teaser(a);
                    return (
                    <Link
                      key={a.slug}
                      href={`/articles/${a.slug}`}
                      className="ds-card p-5 block transition-all duration-200 hover:bg-[var(--bg-hover)]"
                    >
                      <h3 className="text-lg font-bold text-[var(--text-primary)] mb-2">
                        {a.title}
                      </h3>
                      {lead && (
                        <p className="text-sm text-[var(--text-secondary)] mb-3">{lead}</p>
                      )}
                      <span className="inline-flex items-center gap-1 text-sm text-[var(--ocean)]">
                        Читать <ArrowRight className="w-4 h-4" />
                      </span>
                    </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

      </div>
      </main>
      <div className="ds-page px-4 pb-16">
        <KamchatkaGuide variant="index" />
      </div>
    </>
  );
}
