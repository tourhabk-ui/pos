/**
 * Тело посадочной страницы Сыщика (lib/landings): текст до блока туров, блок
 * туров из базы (или свой блок страницы — «План по дням» у /plans), текст
 * после, перелинковка месяцев и разметка Article + FAQPage. Дата правки — дата ревизии текста из исходника (`date`); видимая строка
 * «Редакция Ведар · факты проверены …» и dateModified совпадают.
 *
 * Оформление (ТЗ Сыщика 21.11, lib/landings/design): «Коротко» в рамке,
 * оглавление с якорями, цветные блоки, фото в тексте, строки туров
 * (components/tours/TopicTours), FAQ в <details>, блок «Спросите Кузьмича». Всё — в HTML сервера.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { JsonLd } from '@/components/seo/JsonLd';
import { LandingBody, SOURCES_RE, isLeadBlock } from '@/components/landings/LandingBody';
import { LandingFigureView } from '@/components/landings/LandingMedia';
import { CompactAfter, CompactBefore, CompactToc } from '@/components/landings/CompactLandingBody';
import { WideLanding } from '@/components/landings/WideLanding';
import { liftSafety } from '@/lib/landings/compact';
import { formatRecordDate, recordDateIso } from '@/lib/seo/record-modified';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import type { LandingLiveData } from '@/lib/landings/live-data-note';
import { parseArticleMarkdown, faqFromBlocks, type Block } from '@/lib/articles/markdown';
import { articleJsonLd } from '@/lib/articles/article-jsonld';
import { isMonthLanding, monthLinks, MONTHS_HUB, relatedLandings, guideAnchor, type Landing } from '@/lib/landings/landings';
import { RelatedLandings } from '@/components/landings/KamchatkaGuide';
import { applyContextualLinks } from '@/lib/landings/contextual-links';
import { AVACHA_SUMMIT_SLUGS, isPropuskHeliTour, landingOrderNote, tourBlockHeading, tourBlockNote, type LandingBlockTour } from '@/lib/landings/tours';
import { landingDesign, landingOgImagePath } from '@/lib/landings/design';
import { TopicToursList } from '@/components/tours/TopicTours';
import { landingTopicTour, moreToursLabel, type TopicTour } from '@/lib/tours/topic-tour';
import { plural } from '@/lib/home/data-freshness';
import { slugify } from '@/lib/text/slugify';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

/** Ссылка на Кузьмича в Telegram (слово владельца: вести на бота). */
export const KUZMICH_TG = 'https://t.me/kuzmichai_bot';

export function landingJsonLd(landing: Landing): Record<string, unknown> {
  const blocks = [...parseArticleMarkdown(landing.before), ...parseArticleMarkdown(landing.after)];
  const d = landingDesign(landing.slug);
  const hero = d.hero ?? d.afterLeadPhoto ?? null;
  return articleJsonLd({
    url: `${SITE}${landing.path}`,
    site: SITE,
    headline: landing.h1,
    description: landing.description,
    datePublished: landing.date,
    dateModified: landing.dateModified ?? landing.date,
    faq: faqFromBlocks(blocks),
    image: hero ? landingOgImagePath(hero) : null,
  });
}

/**
 * id заголовков H2: транслит текста (тот же, что у слагов сайта), без
 * повторов; «landing-tours» занят блоком туров. Стабильны между выкладками,
 * пока не меняется текст заголовка.
 */
export function headingIds(blocks: readonly Block[]): Map<Block, string> {
  const used = new Set<string>(['landing-tours']);
  const ids = new Map<Block, string>();
  for (const b of blocks) {
    if (b.t !== 'h2') continue;
    const base = slugify(b.text) || 'razdel';
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    ids.set(b, id);
  }
  return ids;
}

export function LandingToc({ items }: { items: Array<{ id: string; label: string }> }) {
  return (
    <nav className="landing-toc" aria-label="Оглавление" data-landing-toc="">
      <p className="landing-toc-title">На этой странице</p>
      <ol>
        {items.map((it) => <li key={it.id}><a className="landing-toc-link" href={`#${it.id}`}>{it.label}</a></li>)}
      </ol>
    </nav>
  );
}

/** «Спросите Кузьмича» — статичный блок, без виджета чата. */
export function LandingKuzmich() {
  return (
    <aside className="landing-kuzmich" aria-labelledby="landing-kuzmich" data-landing-kuzmich="">
      <img src="/images/brand/bear-128.webp" alt="" width={48} height={48} loading="lazy" decoding="async" />
      <div>
        <h2 id="landing-kuzmich" className="landing-kuzmich-title">Спросите Кузьмича</h2>
        <p><Link href="/kuzmich" className="underline" style={{ color: 'var(--ocean)' }}>Кузьмич</Link> — ИИ-помощник Ведара. Спросите про сезон, дорогу и что взять с собой: он отвечает по данным платформы.</p>
        <a className="landing-btn" href={KUZMICH_TG} rel="noopener noreferrer" target="_blank">Написать в Telegram @kuzmichai_bot</a>
      </div>
    </aside>
  );
}

const AVACHA_SUMMIT_HEADING = 'Восхождение на вершину';
const AVACHA_OTHER_HEADING = 'Перевал, вездеходы и облёты';
const HELI_BADGE = 'Вертолёт · без проезда по дороге';

function landingRow(slug: string) {
  return (t: LandingBlockTour): TopicTour => ({
    ...landingTopicTour(t),
    ...(slug === 'propusk-ustoj-m-vilyuchinskij-pereval' && isPropuskHeliTour(t) ? { badge: HELI_BADGE } : {}),
  });
}

/** Блок «Туры по теме» посадочной: те же строки, что у статей и страниц рыб. Подходящих туров нет — блока нет. */
export function LandingTours({ landing, tours }: { landing: Landing; tours: LandingBlockTour[] | null }) {
  if (landing.tours.kind === 'none' || tours?.length === 0) return null;
  const fishing = landing.tours.kind === 'topic' && landing.tours.topic === 'fishing';
  const easy = landing.tours.kind === 'easy';
  // Авачинский: восхождение на вершину видно сразу, перевал и облёты — под раскрытием,
  // названным словами: прогулка к перевалу не должна читаться восхождением (19.12).
  const summitCount = landing.slug === 'voshozhdenie-na-avachinskij-vulkan' && tours
    ? tours.filter((t) => (AVACHA_SUMMIT_SLUGS as readonly string[]).includes(t.slug ?? '')).length
    : null;
  return (
    <section className="space-y-3" aria-labelledby="landing-tours" data-landing-tours>
      <h2 id="landing-tours" className="ds-h2 landing-h2" style={{ fontFamily: 'var(--font-playfair)' }}>{tourBlockHeading(landing.tours, landing.slug)}</h2>
      {tours === null ? (
        <p className="ds-card p-4 text-sm" style={{ color: 'var(--warning)' }}>
          Туры сейчас не загрузились. Полный список — в <Link className="underline" href="/catalog">каталоге</Link>.
        </p>
      ) : (
        <>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }} data-tours-note="">{tourBlockNote(landing.tours)}</p>
          <TopicToursList
            tours={tours.map(landingRow(landing.slug))}
            {...(summitCount !== null
              ? {
                  visible: summitCount || undefined,
                  visibleHeading: summitCount > 0 ? AVACHA_SUMMIT_HEADING : AVACHA_OTHER_HEADING,
                  moreLabel: (n: number) => moreToursLabel(n, { about: summitCount > 0 ? AVACHA_OTHER_HEADING.toLowerCase() : null }),
                }
              : { moreLabel: (n: number) => moreToursLabel(n, { easy }) })}
            orderNote={landingOrderNote(landing.slug)}
            allHref={fishing ? '/hub/fishing' : '/catalog'}
            allLabel={fishing ? 'Все рыболовные туры' : 'Все туры в каталоге'}
            eagerFirstCover={!landingDesign(landing.slug).hero}
          />
        </>
      )}
    </section>
  );
}

/** Перелинковка месяцев: двенадцать месяцев и хаб «Когда ехать». */
export function MonthsNav({ current }: { current?: string }) {
  return (
    <nav className="ds-card p-4 text-sm space-y-2" aria-label="Камчатка по месяцам" data-landing-months>
      <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Камчатка по месяцам</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {monthLinks().map((m) => (
          <li key={m.href}>
            {m.href === current
              ? <span aria-current="page" className="font-semibold">{m.label}</span>
              : <Link className="underline" style={{ color: 'var(--ocean)' }} href={m.href}>{m.label}</Link>}
          </li>
        ))}
      </ul>
      <Link className="underline" style={{ color: 'var(--ocean)' }} href={MONTHS_HUB.href}>{MONTHS_HUB.label}</Link>
    </nav>
  );
}

/** Одна строка вместо второй витрины: сколько туров по теме стоит ниже. */
export function ToursBelowLine({ count }: { count: number }) {
  return (
    <p className="text-sm" data-tours-below="">
      <a href="#landing-tours" className="inline-flex min-h-11 items-center text-[var(--accent)] underline-offset-2 hover:underline">
        {count} {plural(count, 'тур', 'тура', 'туров')} по теме — ниже на странице
      </a>
    </p>
  );
}

export function LandingContent({ landing, tours, showH1 = true, beforeLead, afterLead, middle, afterTours, withJsonLd = true, kuzmich = false, wide = false, liveModifiedAt, factsCheckedAt, liveData }: {
  landing: Landing;
  tours: LandingBlockTour[] | null;
  /** H1 страницы — у своей страницы посадочной; у апгрейда H1 рисует страница. */
  showH1?: boolean;
  /** Свой блок сразу под строкой свежести, до «Коротко.» (например, живой статус KVERT). */
  beforeLead?: ReactNode;
  /** Свой блок сразу после «Коротко.», до блока туров (например, сетка параметров маршрута). */
  afterLead?: ReactNode;
  /** Свой блок на месте блока туров (у /plans — «План по дням»). */
  middle?: ReactNode;
  /** Сразу после туров Ведара, если они есть (Tripster на странице места, #4991). */
  afterTours?: ReactNode;
  /** false — у страницы своя разметка FAQPage (/catalog, витрина рыбалки): без дубля. */
  withJsonLd?: boolean;
  /** Блок «Спросите Кузьмича» перед источниками (у своей страницы посадочной). */
  kuzmich?: boolean;
  /** На компьютере — во всю ширину: «Коротко» и оглавление слева, разделы карточками (низ /catalog). */
  wide?: boolean;
  /** Живая дата обновления (например, последний опрос KVERT) для dateModified и видимой строки свежести. */
  liveModifiedAt?: string | null;
  /** День ручной сверки фактов, если он позже даты текста; видимая строка — только по нему. */
  factsCheckedAt?: string | null;
  /** Когда обновились живые данные страницы и какие; null — источник не ответил, подписи нет. */
  liveData?: LandingLiveData | null;
}) {
  const design = landingDesign(landing.slug);
  const reservedAnchors = relatedLandings(landing, 5).map(guideAnchor);
  const linked = applyContextualLinks(
    parseArticleMarkdown(landing.before),
    landing.after.trim() ? parseArticleMarkdown(landing.after) : [],
    { currentPath: landing.path, reservedAnchors },
  );
  const lifted = design.compact ? liftSafety(linked.before, linked.after) : linked;
  const before = lifted.before;
  const after = lifted.after;
  const ids = headingIds([...before, ...after]);
  // Подходящих туров нет — нет ни блока, ни пункта оглавления; null — «не загрузились», блок это говорит.
  const showTours = !middle && landing.tours.kind !== 'none' && tours?.length !== 0;
  // Блок туров сразу под «Коротко» (design.toursAfterLead): «голова» — всё до первого H2
  // и в ней есть «Коротко»; иначе порядок прежний. H2 и id заголовков не меняются.
  const firstH2 = before.findIndex((b) => b.t === 'h2');
  const laterTours = showTours && !design.compact && typeof design.toursAfterH2 === 'number';
  const splitLead = (showTours && (design.toursAfterLead || laterTours)) || Boolean(design.afterLeadPhoto);
  const headBlocks = splitLead && !design.compact && firstH2 > 0 ? before.slice(0, firstH2) : null;
  const toursFirst = headBlocks !== null && headBlocks.some(isLeadBlock);
  const lead = toursFirst ? headBlocks : null;
  const rest = toursFirst ? before.slice(firstH2) : before;
  const h2 = (bs: Block[]) => bs.flatMap((b) => (b.t === 'h2' && ids.has(b) ? [{ id: ids.get(b)!, label: b.text }] : []));
  const toursItem = showTours ? [{ id: 'landing-tours', label: tourBlockHeading(landing.tours, landing.slug) }] : [];
  // Разделы до и после блока туров (design.toursAfterH2): считаем H2 подряд по rest + after.
  const flow = laterTours && lead ? [...rest, ...after] : null;
  let splitAt = -1;
  if (flow) {
    let seen = 0;
    for (let i = 0; i < flow.length; i += 1) {
      if (flow[i].t === 'h2') {
        seen += 1;
        if (seen > (design.toursAfterH2 ?? 0)) { splitAt = i; break; }
      }
    }
    if (splitAt === -1) splitAt = flow.length;
  }
  const flowHead = flow ? flow.slice(0, splitAt) : [];
  const flowTail = flow ? flow.slice(splitAt) : [];
  const tocItems = flow
    ? [...h2(flowHead), ...toursItem, ...h2(flowTail)]
    : toursFirst
      ? [...toursItem, ...h2(rest), ...h2(after)]
      : [...h2(before), ...toursItem, ...h2(after)];
  const tocNav = tocItems.length >= 3
    ? (design.compact ? <CompactToc items={tocItems} /> : <LandingToc items={tocItems} />)
    : null;
  // Блок туров стоит ниже текста — о нём говорит одна строка сразу под «Коротко»
  // (слово владельца 27.12: туры в тематических статьях, но ненавязчиво).
  const toursBelow = showTours && (!toursFirst || flow) ? (tours?.length ?? 0) : 0;
  const toc = toursBelow > 0 ? <><ToursBelowLine count={toursBelow} />{tocNav}</> : tocNav;
  const firstQa = [...before, ...after].find((b) => b.t === 'qa') ?? null;
  const hasSources = after.some((b) => b.t === 'h2' && SOURCES_RE.test(b.text));
  const callouts = design.callouts ?? [];
  const figures = design.figures ?? [];
  // Разметка, H1 и строка свежести — одни на обычную и широкую раскладку.
  const head = (() => {
    const effectiveLive = liveModifiedAt
      ? (latestSnapshotIso(recordDateIso(liveModifiedAt), recordDateIso(landing.dateModified ?? landing.date)) ?? landing.dateModified ?? landing.date)
      : null;
    // «Факты проверены» — только день ручной сверки. Свежая погода или сводка
    // МЧС текст страницы не сверяют: у них своя подпись рядом (§0).
    const shownDate = factsCheckedAt ?? landing.date;
    const liveShown = liveData ? formatRecordDate(liveData.at) : null;
    return (
      <>
        {withJsonLd && <JsonLd data={landingJsonLd(effectiveLive ? { ...landing, dateModified: effectiveLive } : landing)} />}
        {showH1 && (
          <h1 className="font-playfair text-3xl sm:text-4xl font-bold" style={{ color: 'var(--text-primary)' }}>{landing.h1}</h1>
        )}
        {formatRecordDate(shownDate) && (
          <p className="text-xs text-[var(--text-muted)]" data-record-modified="">
            Редакция Ведар · факты проверены{' '}
            <time dateTime={recordDateIso(shownDate) ?? undefined}>{formatRecordDate(shownDate)}</time>
            {liveData && liveShown && (
              <span data-live-updated="">
                {' '}· {liveData.label}{' '}
                <time dateTime={recordDateIso(liveData.at) ?? undefined}>{liveShown}</time>
              </span>
            )}
          </p>
        )}
      </>
    );
  })();
  // Широкая раскладка — только у текста без своих вставок: блок туров и живые
  // блоки страницы стоят в колонке чтения, им место между разделами.
  if (wide && !showTours && !middle && !design.compact && !kuzmich) {
    return (
      <WideLanding
        slug={landing.slug} head={head} beforeLead={beforeLead} afterLead={afterLead} toc={toc}
        blocks={[...before, ...after]} ids={ids} callouts={callouts} figures={figures} openQa={firstQa}
        related={<>{isMonthLanding(landing) && <MonthsNav current={landing.path} />}<RelatedLandings landing={landing} /></>}
      />
    );
  }
  // Tripster и прочие вставки — сразу после туров, и только если туры есть (#4991).
  const topicTours = (
    <>
      <LandingTours landing={landing} tours={tours} />
      {tours && tours.length > 0 ? afterTours : null}
    </>
  );
  return (
    <article className="landing-article space-y-6" data-landing={landing.slug} {...(design.compact ? { 'data-compact': '' } : {})}>
      {head}
      {beforeLead}
      {design.compact
        ? <CompactBefore blocks={before} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} toc={toc} />
        : (
          <>
            {lead && <LandingBody slug={landing.slug} blocks={lead} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} />}
            {lead && afterLead}
            {lead && design.afterLeadPhoto && <LandingFigureView figure={design.afterLeadPhoto} />}
            {lead && !flow && topicTours}
            {flow
              ? <LandingBody slug={landing.slug} blocks={flowHead} ids={ids} callouts={callouts} figures={figures} afterLead={toc} openQa={firstQa} />
              : <LandingBody slug={landing.slug} blocks={rest} ids={ids} callouts={callouts} figures={figures} afterLead={!lead && afterLead ? <>{afterLead}{toc}</> : toc} openQa={firstQa} />}
            {flow && topicTours}
          </>
        )}
      {!lead && (middle ?? topicTours)}
      {flow && flowTail.length > 0 && (
        <LandingBody slug={landing.slug} blocks={flowTail} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} beforeSources={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
      )}
      {!flow && after.length > 0 && (design.compact
        ? <CompactAfter blocks={after} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} kuzmich={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
        : <LandingBody slug={landing.slug} blocks={after} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} beforeSources={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
      )}
      {kuzmich && !hasSources && <LandingKuzmich />}
      {isMonthLanding(landing) && <MonthsNav current={landing.path} />}
      <RelatedLandings landing={landing} />
    </article>
  );
}
