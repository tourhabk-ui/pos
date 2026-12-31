/**
 * Тело посадочной страницы Сыщика (lib/landings): текст до блока туров, блок
 * туров из базы (или свой блок страницы — «План по дням» у /plans), текст
 * после, перелинковка месяцев и разметка Article + FAQPage. Дата правки — дата ревизии текста из исходника (`date`); видимая строка
 * «Редакция Ведар · факты проверены …» и dateModified совпадают.
 *
 * Оформление (ТЗ Сыщика 21.11, lib/landings/design): «Коротко» в рамке,
 * оглавление с якорями, цветные блоки, фото в тексте, карточки туров с
 * обложкой, FAQ в <details>, блок «Спросите Кузьмича». Всё — в HTML сервера.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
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
import { AVACHA_SUMMIT_SLUGS, isPropuskHeliTour, tourBlockHeading, tourBlockNote, type LandingBlockTour } from '@/lib/landings/tours';
import { landingDesign, landingOgImagePath, reviewedTourCover } from '@/lib/landings/design';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { landingDates, landingDuration, landingPrice, landingSeason } from '@/lib/seo/query-landing-view';
import { plural } from '@/lib/home/data-freshness';
import { tourPath } from '@/lib/tours/tour-url';
import { OFFER_ORDER_NOTE_TURNS } from '@/lib/tours/offer-order';
import { photoSrc } from '@/lib/images/variant';
import { slugify } from '@/lib/text/slugify';
import { operatorPausedOnTourBlocks } from '@/lib/operators/site-pause';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';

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

function tourCover(t: LandingBlockTour, ownIfUnreviewed = false): string | null {
  if (operatorPausedOnTourBlocks(t.operator_slug)) return null;
  const reviewed = reviewedTourCover(t.slug, t.cover);
  // UX-ревью #4357: своё фото тура из базы, если оно есть (только своё, чужое не подставляем).
  if (!reviewed && ownIfUnreviewed && t.cover && isOwnImageUrl(t.cover)) return t.cover.trim();
  return reviewed;
}

function TourCover({ src, eager }: { src: string | null; eager?: boolean }) {
  if (!src) {
    return <span className="landing-tour-cover landing-tour-cover--plain" aria-hidden="true" />;
  }
  // Одна копия 640, как у карточек каталога и главной. Со всеми размерами телефон
  // с плотным экраном брал 1280: две обложки весили 615 КБ вместо 167 (замер 31.12).
  return (
    <img
      className="landing-tour-cover"
      src={photoSrc(src, 640)}
      alt=""
      width={640}
      height={400}
      {...(eager ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })}
      decoding="async"
      style={{ objectPosition: tourPhotoPosition(src) }}
    />
  );
}

export function LandingTours({ landing, tours, compact = false }: { landing: Landing; tours: LandingBlockTour[] | null; compact?: boolean }) {
  if (landing.tours.kind === 'none') return null;
  // Без героя первая обложка — LCP (/chto-vzyat-s-soboj-na-kamchatku и ещё три). Остальные и страницы с героем — lazy, как 23.11.
  const hideMissing = landingDesign(landing.slug).hideMissingTourCover === true;
  const firstCoverId = tours && !landingDesign(landing.slug).hero
    ? tours.find((t) => tourCover(t))?.id
    : undefined;
  return (
    <section className="space-y-3" aria-labelledby="landing-tours" data-landing-tours>
      <h2 id="landing-tours" className="ds-h2 landing-h2" style={{ fontFamily: 'var(--font-playfair)' }}>{tourBlockHeading(landing.tours, landing.slug)}</h2>
      {tours === null ? (
        <p className="ds-card p-4 text-sm" style={{ color: 'var(--warning)' }}>
          Туры сейчас не загрузились. Полный список — в <Link className="underline" href="/catalog">каталоге</Link>.
        </p>
      ) : tours.length === 0 ? (
        <p className="ds-card p-4 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Подходящих туров на витрине сейчас нет. Все туры — в <Link className="underline" href="/catalog">каталоге</Link>.
        </p>
      ) : (
        <>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{tourBlockNote(landing.tours)}</p>
          {/* Правило порядка — словами на странице (CLAUDE.md §0): блок идёт кругом компаний (#3988). */}
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }} data-landing-order-note>
            {landing.slug === 'propusk-ustoj-m-vilyuchinskij-pereval'
              ? 'Сначала наземные выезды к Вилючинскому перевалу, затем вертолётные облёты.'
              : OFFER_ORDER_NOTE_TURNS.ru}
          </p>
          {(() => {
            const renderCard = (t: LandingBlockTour) => {
              const cover = tourCover(t, hideMissing);
              const noImage = hideMissing && !cover;
              return (
                <li key={t.id} className={`landing-tour-card text-sm${noImage ? ' landing-tour-card--noimage' : ''}`} data-landing-tour={t.id}>
                  <Link className="landing-tour-link" href={tourPath(t)}>
                    {!noImage && <TourCover src={cover} eager={firstCoverId === t.id} />}
                    <span className="landing-tour-title">{t.title}</span>
                  </Link>
                  <div className="landing-tour-meta">
                    {landing.slug === 'propusk-ustoj-m-vilyuchinskij-pereval' && isPropuskHeliTour(t) && (
                      <p>
                        <span
                          data-heli-badge=""
                          className="inline-block rounded-full border border-[var(--border)] bg-[var(--bg-primary)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                        >
                          Вертолёт · без проезда по дороге
                        </span>
                      </p>
                    )}
                    {cover && (
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        Фото: <OperatorNameLink name={t.operator_name} slug={t.operator_slug} isPublic={t.operator_public} />
                      </p>
                    )}
                    <p style={{ color: 'var(--text-secondary)' }}>
                      Оператор: <OperatorNameLink name={t.operator_name} slug={t.operator_slug} isPublic={t.operator_public} />
                    </p>
                    <p style={{ color: 'var(--text-primary)' }}>
                      {[landingPrice(t, 'ru') ?? 'цена по запросу', landingDuration(t, 'ru'), landingSeason(t, 'ru'), landingDates(t, 'ru')].filter(Boolean).join(' · ')}
                    </p>
                    {compact && <p className="landing-tour-age text-xs" data-landing-age="">возраст не указан — спросите оператора</p>}
                  </div>
                </li>
              );
            };
            if (landing.slug === 'voshozhdenie-na-avachinskij-vulkan') {
              const summitSet = new Set<string>(AVACHA_SUMMIT_SLUGS);
              const summit = tours.filter((t) => t.slug && summitSet.has(t.slug));
              const other = tours.filter((t) => !t.slug || !summitSet.has(t.slug));
              return (
                <div className="space-y-4">
                  {summit.length > 0 && (
                    <div className="space-y-2" data-avachinsky-tours-group="summit">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">Восхождение на вершину</h3>
                      <ul className="landing-tours">{summit.map(renderCard)}</ul>
                    </div>
                  )}
                  {other.length > 0 && (
                    <div className="space-y-2" data-avachinsky-tours-group="other">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">Перевал, вездеходы и облёты</h3>
                      <ul className="landing-tours">{other.map(renderCard)}</ul>
                    </div>
                  )}
                </div>
              );
            }
            return (
              <ul className={compact ? 'landing-tours landing-tours--rail' : 'landing-tours'}>
                {tours.map(renderCard)}
              </ul>
            );
          })()}
          <Link className="underline text-sm" style={{ color: 'var(--ocean)' }} href="/catalog">Все туры в каталоге</Link>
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

export function LandingContent({ landing, tours, showH1 = true, beforeLead, afterLead, middle, withJsonLd = true, kuzmich = false, wide = false, liveModifiedAt, factsCheckedAt, liveData }: {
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
  const showTours = !middle && landing.tours.kind !== 'none';
  // Блок туров сразу под «Коротко» (design.toursAfterLead): «голова» — всё до первого H2
  // и в ней есть «Коротко»; иначе порядок прежний. H2 и id заголовков не меняются.
  const firstH2 = before.findIndex((b) => b.t === 'h2');
  const laterTours = showTours && !design.compact && typeof design.toursAfterH2 === 'number';
  const headBlocks = showTours && !design.compact && (design.toursAfterLead || laterTours) && firstH2 > 0 ? before.slice(0, firstH2) : null;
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
  return (
    <article className="landing-article space-y-6" data-landing={landing.slug} {...(design.compact ? { 'data-compact': '' } : {})}>
      {head}
      {beforeLead}
      {design.compact
        ? <CompactBefore blocks={before} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} toc={toc} />
        : (
          <>
            {lead && <LandingBody blocks={lead} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} />}
            {lead && afterLead}
            {lead && design.afterLeadPhoto && <LandingFigureView figure={design.afterLeadPhoto} />}
            {lead && !flow && <LandingTours landing={landing} tours={tours} />}
            {flow
              ? <LandingBody blocks={flowHead} ids={ids} callouts={callouts} figures={figures} afterLead={toc} openQa={firstQa} />
              : <LandingBody blocks={rest} ids={ids} callouts={callouts} figures={figures} afterLead={!lead && afterLead ? <>{afterLead}{toc}</> : toc} openQa={firstQa} />}
            {flow && <LandingTours landing={landing} tours={tours} />}
          </>
        )}
      {!lead && (middle ?? <LandingTours landing={landing} tours={tours} compact={!!design.compact} />)}
      {flow && flowTail.length > 0 && (
        <LandingBody blocks={flowTail} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} beforeSources={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
      )}
      {!flow && after.length > 0 && (design.compact
        ? <CompactAfter blocks={after} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} kuzmich={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
        : <LandingBody blocks={after} ids={ids} callouts={callouts} figures={figures} openQa={firstQa} beforeSources={kuzmich && hasSources ? <LandingKuzmich /> : undefined} />
      )}
      {kuzmich && !hasSources && <LandingKuzmich />}
      {isMonthLanding(landing) && <MonthsNav current={landing.path} />}
      <RelatedLandings landing={landing} />
    </article>
  );
}
