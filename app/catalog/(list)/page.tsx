/**
 * Список лежит в группе `(list)` намеренно. Файл загрузки раздела
 * оборачивает и ВЛОЖЕННЫЕ адреса: пока он стоял в корне раздела, карточка под
 * ним отдавала скелет со статусом 200 раньше, чем успевала сказать «не
 * найдено» или «переехало», — 404 и 308 карточек становились soft-404 и
 * meta-refresh (аудит SEO 29.09, Н2). `loading.tsx` в корень `app/catalog/`
 * не возвращать.
 *
 * С 07.12 скелета у списка нет и в группе (решение владельца, путь А плана
 * Firecrawl): первый HTML сразу со списком туров. Отклик на нажатие «Туры»
 * даёт таб-бар — вкладка подсвечивается сразу и сверху идёт полоса 2 px
 * (components/shared/BottomNav.tsx, Эскиз 07.12).
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Header } from '@/components/layout/Header';
import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { toCatalogTour } from '@/lib/search/catalog-facets';
import BottomNav from '@/components/shared/BottomNav';
import { CatalogFooter } from '@/components/marketplace/CatalogFooter';
import { CompareBar } from '@/components/tours/CompareBar';
import KuzmichContacts from '@/components/shared/KuzmichContacts';
import {
  queryMarketplaceToursForPage,
  queryCatalogSummaryForPage,
  type MarketplaceToursResult,
  type CatalogSummary,
} from '@/lib/search';
import { parseMarketplaceSearchParams, buildToursItemListJsonLd } from '@/lib/tours/marketplace-page';
import { defaultOgImages } from '@/lib/seo/og-image';
import { catalogQueryRobotsMeta, catalogPageParam } from '@/lib/seo/catalog-query-robots';
import { redirect, permanentRedirect } from 'next/navigation';
import Link from 'next/link';
import { CATALOG_PAGE_SIZE } from '@/lib/tours/marketplace-constants';
import { catalogHreflang } from '@/lib/zh/pages';
import { plural } from '@/lib/home/data-freshness';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { loadOpenDateYears } from '@/lib/tours/nearest-free-date';
import { LandingContent } from '@/components/landings/LandingContent';
import { landingBySlug } from '@/lib/landings/landings';
import { faqFromBlocks, parseArticleMarkdown } from '@/lib/articles/markdown';
import { loadPublicTours } from '@/lib/landings/tours';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { landingWithAccessNow } from '@/lib/safety/access-now-load';
import { pageContainer } from '@/lib/layout/page-width';

export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

const CATALOG_TITLE = 'Туры на Камчатку от местных операторов: даты и заявка';

type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Номер страницы каталога из адреса. Параметр читается без фильтров: страница
 * выдачи — продолжение общего списка (ссылки пагинации `/catalog?page=N`),
 * а фильтры из адреса, как и прежде, применяет клиент после монтирования.
 */
function requestedPage(sp: RawSearchParams | undefined): number {
  const raw = sp?.page;
  const v = Array.isArray(raw) ? raw[0] : raw;
  const n = parseInt(v ?? '1', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
/**
 * Адрес страницы N с остальными параметрами исходного адреса. Фильтры сервер
 * не применяет, но и не стирает: их применит клиент после монтирования.
 * Раньше переход за последнюю страницу вёл на голый /catalog, и
 * /catalog?activity_type=fishing&page=99 терял фильтр (Bugbot #4326).
 */
function catalogPageHref(sp: RawSearchParams | undefined, n: number): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp ?? {})) {
    if (k === 'page' || v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) p.append(k, one);
  }
  if (n > 1) p.set('page', String(n));
  const q = p.toString();
  return '/catalog' + (q ? '?' + q : '');
}

const CATALOG_DESCRIPTION =
  'Туры на Камчатку от местных операторов: вулканы, рыбалка, медведи, источники. Программа и свободные даты до заявки, без комиссии; место в списке не продаётся.';

/**
 * Год в заголовке — из данных, а не числом в коде (владелец 11.11: «туры на
 * Камчатку 2026? там же есть и 2027»). «2026» стоял здесь литералом и в
 * ноябре звал в кончившийся сезон, хотя у туров открыты даты и на 2027.
 * Годы — те, на которые у туров витрины есть свободная дата
 * (`loadOpenDateYears`); не прочитались или дат нет — без года.
 *
 * С 30.11 (Сыщик, план 6 запросов; правило «не ставить 2027 в title», цены
 * в title не пишутся) годы и слово «цены» ушли из title и description: title
 * был 70 знаков и резался выдачей. Годы остаются только в словах поиска.
 */
export async function generateMetadata(
  props: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {},
): Promise<Metadata> {
  const open = await loadOpenDateYears();
  const title = CATALOG_TITLE;
  // С 07.12: /catalog с любым query — noindex, follow (временно, пока нет
  // серверного фильтра по виду; lib/seo/catalog-query-robots.ts). Читает
  // searchParams только метадата: CatalogPage ниже их не ждёт.
  const sp = await props.searchParams;
  const robotsMeta = catalogQueryRobotsMeta(sp);
  // Страница N (одинокий ?page=N): свой адрес, своё имя и canonical на себя;
  // иначе поисковик считал бы вторую страницу дублем первой и выбросил
  // вместе с ссылками на её туры (аудит 01.10, та же беда у /places).
  const pageNo = catalogPageParam(sp);
  const paged = pageNo !== null && pageNo > 1 && robotsMeta.robots === undefined;
  const pagedUrl = paged ? SITE + '/catalog?page=' + pageNo : null;
  // hreflang страницы N называет её же адрес: ru и x-default на /catalog
  // спорили бы с canonical /catalog?page=N (Bugbot #4326). Китайской пары у
  // страницы N нет: /zh/catalog называет ru-парой /catalog, поэтому zh-CN
  // здесь не объявляется — иначе связка языков невзаимна.
  const languages = pagedUrl
    ? { ru: pagedUrl, 'x-default': pagedUrl }
    : catalogHreflang(SITE);
  // Сыщик 13.12: к основному title страниц 2–4 добавлено « — страница N», без дублей.
  const pageTitle = pagedUrl ? title + ' — страница ' + pageNo : title;
  return {
    ...robotsMeta,
    title: pageTitle,
    description: CATALOG_DESCRIPTION,
    keywords: [
      'туры Камчатка',
      ...(open ?? []).map((y) => `туры Камчатка ${y}`),
      'рыбалка Камчатка тур',
      'бронирование туров Камчатка',
      'рыболовные туры Камчатка',
      'восхождение на вулканы Камчатка',
      'термальные источники тур',
    ],
    alternates: {
      canonical: pagedUrl ?? `${SITE}/catalog`,
      languages,
    },
    openGraph: {
      images: defaultOgImages(),
      title: pageTitle,
      description: 'Туры по Камчатке: программа, цена и условия на виду, потом заявка оператору.',
      type: 'website',
      url: pagedUrl ?? `${SITE}/catalog`,
    },
    twitter: {
      card: 'summary_large_image',
      title: pageTitle,
      description: 'Каталог реальных туров от операторов Камчатки с прозрачными условиями.',
    },
  };
}

/**
 * Сервер НЕ читает `searchParams` (аудит 02.10): ожидание этого промиса
 * само по себе делает страницу потоковой — в первом HTML пустой каркас с
 * `<template>`, а туры приезжают отдельным куском, который робот без JS не
 * собирает. Сервер рендерит список по умолчанию, фильтры из адреса применяет
 * клиент после монтирования (`MarketplaceClient`).
 *
 * Скелет `loading.tsx` группы (list) снят 07.12 по решению владельца (путь А
 * плана Firecrawl): из-за него список уезжал вторым куском. Теперь /catalog,
 * как /operators, отдаёт список в первом HTML. Сторож:
 * tests/unit/list-pages-not-streamed.test.ts.
 */
/** Раздел вопросов в тексте хаба (lib/landings/texts-hubs). */
const FAQ_HEADING = '## Частые вопросы\n\n';
const CHOOSE_GUIDE = landingBySlug('kakie-tury-vybrat-na-kamchatke');

export default async function CatalogPage(props: { searchParams?: Promise<RawSearchParams> } = {}) {
  const sp = await props.searchParams;
  const wanted = requestedPage(sp);
  const { filters, initialKey } = parseMarketplaceSearchParams({});

  // Отказ не глушится (§4.0): null — «не знаю», клиент дозапросит туры сам,
  // а в лог уходит имя запроса и SQLSTATE.
  const [toursRes, summaryRes, liveRes, guideRes] = await Promise.allSettled([
    queryMarketplaceToursForPage(filters),
    queryCatalogSummaryForPage(),
    loadPublicTours(),
    // Какие парки закрыты сейчас — живой фразой (метка region_now в тексте).
    landingWithAccessNow(CHOOSE_GUIDE),
  ]);
  let initial: MarketplaceToursResult | null = toursRes.status === 'fulfilled' ? toursRes.value : null;
  // Каталог больше потолка одного запроса (100): «Показать ещё» догружает
  // остальные, и у них появляются свои страницы. Сервер читает весь список,
  // иначе /catalog?page=N за потолком уводил бы на последнюю загруженную
  // страницу, и туры после сотого не открывались бы по ссылке (Bugbot #4326).
  let fullListFailed = false;
  if (initial && initial.tours.length < initial.total) {
    try {
      initial = await queryMarketplaceToursForPage({ ...filters, limit: initial.total, offset: 0 });
    } catch (e) {
      const err = e as { code?: string; message?: string } | undefined;
      console.error('[/catalog] SSR: продолжение списка не прочитано', { sqlstate: err?.code, message: err?.message });
      fullListFailed = true;
    }
  }
  // Продолжение списка не прочитано: короткий кусок не годится для страниц
  // дальше него — срез был бы пустым, а пагинация считалась бы по нему
  // (Bugbot #4326). Отдаём клиенту «список не прочитан»: он дочитает сам.
  // Но если запрошенная страница целиком лежит в уже загруженном куске,
  // кусок оставляем: иначе первый HTML был бы без ссылок на туры (Bugbot #4326).
  const partialList = fullListFailed && initial !== null && wanted * CATALOG_PAGE_SIZE <= initial.tours.length;
  if (fullListFailed && initial && !partialList) initial = null;
  const summary: CatalogSummary | null = summaryRes.status === 'fulfilled' ? summaryRes.value : null;
  for (const [name, r] of [['tours', toursRes], ['summary', summaryRes]] as const) {
    if (r.status === 'rejected') {
      const e = r.reason as { code?: string; message?: string } | undefined;
      console.error('[/catalog] SSR: запрос ' + name + ' не выполнен', { sqlstate: e?.code, message: e?.message });
    }
  }

  // Страница выдачи: 24 тура на страницу, номер больше последнего — на последнюю.
  // Тура нет вовсе (отказ чтения) — страница не переезжает: пустой ответ не повод
  // уводить адрес.
  // Число страниц — по всему каталогу (total), а не только по загруженному куску.
  const known = initial ? Math.max(initial.tours.length, initial.total) : 0;
  const pages = known > 0 ? Math.ceil(known / CATALOG_PAGE_SIZE) : 1;
  if (initial && wanted > pages) redirect(catalogPageHref(sp, pages));
  // /catalog?page=1 — дубль первой страницы: постоянный переезд на голый
  // /catalog (остальные параметры адреса сохраняются). Сыщик 13.12.
  if (wanted === 1 && catalogPageParam(sp) === 1) permanentRedirect(catalogPageHref(sp, 1));
  // Список не прочитан (initial = null): страницу не сжимаем до первой —
  // клиент дозапросит туры и без фильтров берёт страницу из initialPage,
  // иначе /catalog?page=N после временного отказа показал бы первую (Bugbot #4326).
  const page = initial ? Math.min(wanted, pages) : wanted;
  const pageTours = initial ? initial.tours.slice((page - 1) * CATALOG_PAGE_SIZE, page * CATALOG_PAGE_SIZE) : [];
  const structuredData = initial
    ? buildToursItemListJsonLd(pageTours, SITE, '/catalog', { offset: (page - 1) * CATALOG_PAGE_SIZE, page })
    : null;

  // Короткий FAQ под коммерческий запрос «туры на Камчатку» (аудит AI-видимости
  // 30.10). Число туров — из ответа БД, без него фраза без числа (§4.0).
  const total = initial?.total ?? 0;
  // Порядок бронирования — ссылкой на страницу, а не голым адресом с точкой в
  // конце (Эскиз 13.12: адрес в ответе не кликался, а точка прилипала к нему).
  const BOOKING_LEAD = 'Откройте тур и отправьте заявку на дату; порядок бронирования описан на странице';
  const BOOKING_PATH = '/bronirovanie-turov-kamchatka';
  const BOOKING_TITLE = 'Где забронировать тур на Камчатку';
  const faq: { question: string; answer: string; markdown?: string; node?: ReactNode }[] = [
    {
      question: 'Где купить тур на Камчатку?',
      answer: `В этом каталоге — ${total > 0 ? `${total} ${plural(total, 'тур', 'тура', 'туров')}` : 'туры'} местных операторов Камчатки с программой, ценой и датами. Выберите тур и отправьте заявку: оператор подтверждает её сам.`,
    },
    {
      question: 'Ведар Камчатка — турагентство?',
      answer: 'Нет. Ведар — бесплатный для туриста информационный портал. Тур выполняет местный оператор под своим именем.',
    },
    {
      question: 'Как забронировать тур?',
      // В разметку — то же предложение, адрес в конце без точки: в JSON-LD нет ссылок, только текст.
      answer: BOOKING_LEAD + ' «' + BOOKING_TITLE + '»: ' + SITE + BOOKING_PATH,
      markdown: `${BOOKING_LEAD} [«${BOOKING_TITLE}»](${BOOKING_PATH}).`,
      node: (
        <>
          {BOOKING_LEAD}{' '}
          <Link href={BOOKING_PATH} className="text-[var(--ocean)] underline underline-offset-2">«{BOOKING_TITLE}»</Link>.
        </>
      ),
    },
  ];
  // Блок вопросов на странице один (слово владельца 29.12). На первой странице
  // эти вопросы встают первыми в «Частые вопросы» хаба «Какие туры выбрать»; на
  // ?page=2.. и при непрочитанном хабе его нет, и они стоят своим блоком внизу.
  const guide = page === 1 && guideRes.status === 'fulfilled'
    ? landingWithLiveText(guideRes.value.landing, liveRes.status === 'fulfilled' ? liveRes.value : null, { total: initial?.total ?? null })
    : null;
  // О чём у хаба уже есть свой раздел («Как забронировать тур?»), второй раз не спрашиваем.
  const guideWithFaq = guide && guide.after.includes(FAQ_HEADING)
    ? { ...guide, after: guide.after.replace(FAQ_HEADING, () => FAQ_HEADING + faq.filter((f) => !guide.before.includes(f.question)).map((f) => `**${f.question}**\n${f.markdown ?? f.answer}\n\n`).join('')) }
    : null;
  // Разметка — ровно те вопросы, что видны на странице.
  const shownFaq = guideWithFaq
    ? faqFromBlocks(parseArticleMarkdown(guideWithFaq.after)).map(({ q, a }) => ({ question: q, answer: a }))
    : faq;
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: shownFaq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
  };

  return (
    <>
      {structuredData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(structuredData) }}
        />
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(faqJsonLd) }} />
      {/* Хлебные крошки (Сыщик 21.11, §4.7): «Туры» — как второй шаг у карточек туров. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная', item: SITE },
          { '@type': 'ListItem', position: 2, name: 'Туры', item: `${SITE}/catalog` },
        ],
      }) }} />
      {/* Плоская шапка --header-bg с «SOS · 112» (Эскиз 13.12, шаг 5; в стиле
          /places и карточки тура): вместо прежней шапки с шестью иконками. */}
      <Header flat />
      <MarketplaceClient
        key={page}
        initialPage={page}
        initialTours={(initial?.tours ?? []).map(toCatalogTour)}
        initialTotal={initial?.total ?? 0}
        initialDay={initial?.day ?? null}
        initialKey={initial === null ? null : initialKey}
        refetchInitial={partialList}
        summary={summary}
      />
      {/* Блок «Какие туры выбрать» (хаб Сыщика 21.11, lib/landings/texts-hubs) —
          под витриной, чтобы туры оставались первым экраном. Числа — из базы на
          запросе; «туров всего» — тот же total, что у списка и FAQ. */}
      {/* Длинный вводный SEO-текст — только на первой странице, на ?page=2..4 не дублируется (Сыщик 13.12). */}
      {guide && (
      <section aria-label="Какие туры выбрать на Камчатке" className={`${pageContainer('showcase')} pb-8`}>
        <LandingContent
          landing={guideWithFaq ?? guide}
          tours={null}
          showH1={false}
          withJsonLd={false}
          wide
        />
      </section>
      )}
      {!guideWithFaq && (
      <section aria-labelledby="catalog-faq" className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pb-6">
        <h2 id="catalog-faq" className="ds-h2 mb-3">Частые вопросы о турах на Камчатку</h2>
        <dl className="grid gap-3 max-w-3xl lg:max-w-none lg:grid-cols-3 lg:gap-6">
          {faq.map((f) => (
            <div key={f.question}>
              <dt className="font-medium text-[var(--text-primary)]">{f.question}</dt>
              <dd className="text-sm text-[var(--text-secondary)]">{f.node ?? f.answer}</dd>
            </div>
          ))}
        </dl>
      </section>
      )}
      <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pb-10">
        <KuzmichContacts labels />
      </div>
      <CatalogFooter />
      {/* Таб-бар с активным «Туры»: пункт объявлен activeOn для этих путей
          (BottomNav.tsx), а страницы его не рендерили — подсветка не
          срабатывала нигде (аудит П5, #56/#62/#98). На md+ он скрыт сам. */}
      <CompareBar />
      <BottomNav activePath="/catalog" />
    </>
  );
}
