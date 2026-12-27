/**
 * Посадочная страница под поисковый запрос (lib/seo/query-landings).
 * Серверный компонент: данные приходят готовыми и упорядоченными.
 */
import type { ReactNode } from 'react';
import { landingClosure } from '@/lib/routes/closures';
import { ClosureNotice } from '@/components/routes/ClosureNotice';
import Link from 'next/link';
import { JsonLd } from '@/components/seo/JsonLd';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { tourPath } from '@/lib/tours/tour-url';
import { zhTourPath } from '@/lib/zh/pages';
import { zhFactHeading } from '@/lib/zh/entry';
import { siblingLandings, type LandingLang, type QueryLanding } from '@/lib/seo/query-landings';
import type { LandingTourRow } from '@/lib/seo/query-landings-data';

/**
 * Страницы-ответы о цене и сезоне (#3539): русская посадочная ведёт на них
 * из подвала, чтобы обход и человек доходили до них не только из меню.
 */
export const TRIP_GUIDE_LINKS = [
  { path: '/skolko-stoit-poezdka-na-kamchatku', label: 'Сколько стоит поездка на Камчатку' },
  { path: '/kogda-ehat-na-kamchatku', label: 'Когда ехать на Камчатку' },
] as const;
import { chronicleForTopic } from '@/lib/seo/query-landings-chronicle';
import { CHRONICLE_ARTICLES } from '@/lib/chronicle/articles';
import type { ParkListItem } from '@/lib/parks/list';
import { OFFER_ORDER_NOTE_TURNS } from '@/lib/tours/offer-order';
import { landingFaq } from '@/lib/seo/query-landing-faq';
import { fishingCalendarLine, fishingLead, landingDates, landingDuration, landingJsonLd, landingLead, landingPrice, landingSeason, type LandingSummary } from '@/lib/seo/query-landing-view';
import { CharterPriceList } from '@/components/transfers/CharterPriceList';
import { carrierPagePath, charterOrderPath, type CharterState } from '@/lib/transfers/charter-format';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

const UI: Record<LandingLang, {
  tours: string; unavailable: string; empty: string; order: string; operator: string; card: string;
  how: string; howText: string; cta: string; ai: string; aiText: string; faq: string; more: string; noPrice: string; chronicle: string; chronicleNote: string; chronicleAll: string; parks: string;
}> = {
  'zh-CN': {
    tours: '团队游', unavailable: '目录暂时不可用：数据库未响应。请稍后再试。', empty: '目前没有符合条件的已发布团队游。',
    order: OFFER_ORDER_NOTE_TURNS.zh, operator: '旅行社', card: '俄文原页（预订）',
    how: '如何预订', howText: '打开团队游的俄文原页，提交预订申请。申请由人工确认；无在线支付，款项直接付给旅行社。',
    cta: '提交选团申请', ai: 'AI 助手接入', aiText: 'AI 助手可通过 MCP 服务器查询本页同一数据库中的团队游：', faq: '常见问题', more: '更多页面', noPrice: '价格以旅行社确认为准',
    chronicle: '堪察加编年史', chronicleNote: '有出处的历史文章（俄文）：', chronicleAll: '全部文章（俄文）', parks: '相关自然公园与保护区（俄文页面）',
  },
  ru: {
    tours: 'Туры', unavailable: 'Список не загрузился: база не ответила. Попробуйте позже или откройте каталог.', empty: 'Сейчас нет опубликованных туров по этой теме.',
    order: OFFER_ORDER_NOTE_TURNS.ru, operator: 'Оператор', card: 'Карточка и заявка',
    how: 'Как проходит бронирование', howText: 'Откройте карточку тура и оставьте заявку. Её получает оператор, подтверждает человек. Онлайн-оплаты нет — оплата оператору напрямую.',
    cta: 'Оставить заявку на подбор тура', ai: 'Ведар для ИИ-ассистентов', aiText: 'Те же туры доступны ИИ-ассистентам через открытый MCP-сервер:', faq: 'Частые вопросы', more: 'Ещё по теме', noPrice: 'цена не указана',
    chronicle: 'Летопись Камчатки', chronicleNote: 'Статьи с источниками:', chronicleAll: 'Все статьи летописи', parks: 'Парки и заказники по теме',
  },
  en: {
    tours: 'Tours', unavailable: 'The list did not load: the database did not respond. Please try again later.', empty: 'No published tours on this topic right now.',
    order: OFFER_ORDER_NOTE_TURNS.en, operator: 'Operator', card: 'Tour card & request (Russian)',
    how: 'How booking works', howText: 'Open the tour card and send a request. The operator receives it and a person confirms it. No online payment — you pay the operator directly.',
    cta: 'Send a tour request', ai: 'For AI assistants', aiText: 'The same tours are available to AI assistants via an open MCP server:', faq: 'FAQ', more: 'See also', noPrice: 'price not specified',
    chronicle: 'Kamchatka Chronicle', chronicleNote: 'Sourced history articles (in Russian):', chronicleAll: 'All chronicle articles (in Russian)', parks: 'Related nature parks and reserves (pages in Russian)',
  },
};

/**
 * Перевозчики под заказ — для посадочной о трансфере: машина целиком, цена за
 * машину (CLAUDE.md §14). Прайс — та же вёрстка, что на /transfers и странице
 * перевозчика (CharterPriceList); отказ базы — «не загрузился», не «пусто».
 */
/** У трансфера туров нет: вопросы с ответом из туров ему не нужны. */
function transferOrTours(l: QueryLanding, tours: LandingTourRow[] | null): LandingTourRow[] | null {
  return l.topic === 'transfer' ? null : tours;
}

function CarriersSection({ charter }: { charter: CharterState | null }) {
  const carriers = charter && charter.state === 'ok' ? charter.carriers : null;
  return (
    <section className="space-y-3" aria-labelledby="landing-carriers" data-landing-carriers>
      <h2 id="landing-carriers" className="ds-h2">Перевозчики под заказ{carriers ? ` (${carriers.length})` : ''}</h2>
      {carriers === null ? (
        <p className="ds-card p-4 text-sm" style={{ color: 'var(--warning)' }}>Список не загрузился: база не ответила. Попробуйте позже или откройте <Link className="underline" href="/transfers">/transfers</Link>.</p>
      ) : carriers.length === 0 ? (
        <p className="ds-card p-4 text-sm" style={{ color: 'var(--text-secondary)' }}>Сейчас ни один перевозчик не публикует прайс на Ведаре.</p>
      ) : (
        <ul className="space-y-3">
          {carriers.map((c) => (
            <li key={c.slug} className="ds-card p-4 text-sm space-y-2" data-landing-carrier={c.slug}>
              <Link className="underline font-semibold" style={{ color: 'var(--ocean)' }} href={carrierPagePath(c.slug)}>{c.name}</Link>
              {c.shortDescription && <p style={{ color: 'var(--text-secondary)' }}>{c.shortDescription}</p>}
              <CharterPriceList carrier={c} orderSlug={c.slug} />
              <Link className="ds-btn ds-btn-primary" href={charterOrderPath(c.slug)} prefetch={false}>Заявка на машину</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function QueryLandingView({ landing, tours, parks = [], charter = null, summary = null, guide = null, closureNow }: {
  landing: QueryLanding; tours: LandingTourRow[] | null; parks?: ParkListItem[] | null; charter?: CharterState | null;
  /** Числа страницы из её туров (landingSummary); нет — первой строки из базы нет. */
  summary?: LandingSummary | null;
  /** Живая строка о сегодняшнем дне для плашки закрытия (closureWithNow). */
  closureNow?: string;
  /** Гид над витриной (хаб Сыщика, lib/landings) — после шапки и ссылок «По теме». */
  guide?: ReactNode;
}) {
  const fishing = landing.key === 'ru-fishing';
  const lead = fishing ? fishingLead(landing, summary) : landingLead(landing, summary);
  const calendar = fishing && summary ? fishingCalendarLine(summary) : null;
  const closure = landingClosure(landing.key);
  // Вопросы с ответом из туров страницы — и на экране, и в разметке одни.
  const faq = landingFaq(landing, transferOrTours(landing, tours), summary?.nearest ?? null);
  const ui = UI[landing.lang];
  const zh = landing.lang === 'zh-CN';
  const transfer = landing.topic === 'transfer';
  const chronicle = chronicleForTopic(landing.topic);
  const carriers = charter && charter.state === 'ok' ? charter.carriers : null;
  return (
    <main className="ds-page" lang={landing.lang} data-landing={landing.key}>
      <JsonLd data={landingJsonLd(landing, transfer ? null : tours, SITE, carriers, faq)} />
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
        <header className="space-y-3">
          <h1 className="font-playfair text-3xl sm:text-4xl font-bold" style={{ color: 'var(--text-primary)' }}>{landing.h1}</h1>
          {lead && <p className="text-base" style={{ color: 'var(--text-primary)' }} data-landing-lead>{lead}</p>}
          {calendar && <p className="text-base" style={{ color: 'var(--text-primary)' }} data-landing-calendar>{calendar}</p>}
          {fishing ? (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {landing.intro}{' '}
              Подробнее — <Link className="underline" style={{ color: 'var(--ocean)' }} href="/fish">виды рыбы, сезоны и правила</Link>
              {' '}и{' '}
              <Link className="underline" style={{ color: 'var(--ocean)' }} href="/hub/fishing">рыболовные туры с датами</Link>.
            </p>
          ) : (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{landing.intro}</p>
          )}
        </header>

        {closure && <ClosureNotice closure={closureNow ? { ...closure, now: closureNow } : closure} />}

        {landing.related && landing.related.length > 0 && (
          <nav className="ds-card p-4 text-sm" aria-label="По теме" data-landing-related>
            <ul className="space-y-1">
              {landing.related.map((r) => (
                <li key={r.href}><Link className="underline" style={{ color: 'var(--ocean)' }} href={r.href}>{r.label}</Link></li>
              ))}
            </ul>
          </nav>
        )}

        {guide}

        {transfer ? <CarriersSection charter={charter} /> : (
        <section className="space-y-3" aria-labelledby="landing-tours">
          <h2 id="landing-tours" className="ds-h2">{ui.tours}{tours ? ` (${tours.length})` : ''}</h2>
          {tours === null ? (
            <p className="ds-card p-4 text-sm" style={{ color: 'var(--warning)' }}>{ui.unavailable} <Link className="underline" href="/catalog">/catalog</Link></p>
          ) : tours.length === 0 ? (
            <p className="ds-card p-4 text-sm" style={{ color: 'var(--text-secondary)' }}>{ui.empty}</p>
          ) : (
            <>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{ui.order}</p>
              <ul className="space-y-2">
                {tours.map((t) => (
                  <li key={t.id} className="ds-card p-4 text-sm space-y-1" data-landing-tour={t.id}>
                    {zh ? (
                      <>
                        <Link className="underline font-semibold" style={{ color: 'var(--ocean)' }} href={zhTourPath(t)}>{t.title_zh ?? zhFactHeading(t)}</Link>
                        <p style={{ color: 'var(--text-secondary)' }}>俄文原名：<span lang="ru">{t.title}</span></p>
                      </>
                    ) : (
                      <Link className="underline font-semibold" style={{ color: 'var(--ocean)' }} href={tourPath(t)} lang="ru">{t.title}</Link>
                    )}
                    <p style={{ color: 'var(--text-secondary)' }}>
                      {ui.operator}: <span lang="ru"><OperatorNameLink name={t.operator_name} slug={t.operator_slug} isPublic={t.operator_public} /></span>
                    </p>
                    <p style={{ color: 'var(--text-primary)' }}>
                      {[landingPrice(t, landing.lang) ?? ui.noPrice, landingDuration(t, landing.lang), landingSeason(t, landing.lang), landingDates(t, landing.lang)].filter(Boolean).join(' · ')}
                    </p>
                    <Link className="underline" style={{ color: 'var(--ocean)' }} href={tourPath(t)}>{ui.card}</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        )}

        {!transfer && (
        <section className="space-y-3">
          <h2 className="ds-h2">{ui.how}</h2>
          <div className="ds-card p-4 text-sm space-y-3" style={{ color: 'var(--text-primary)' }}>
            <p>{ui.howText}</p>
            <Link className="ds-btn ds-btn-primary" href="/request" data-landing-cta>{ui.cta}</Link>
          </div>
        </section>
        )}

        <section className="space-y-3">
          <h2 className="ds-h2">{ui.ai}</h2>
          <p className="ds-card p-4 text-sm" style={{ color: 'var(--text-primary)' }}>
            {transfer ? 'Тот же прайс перевозчиков доступен ИИ-ассистентам через открытый MCP-сервер:' : ui.aiText} <code>{SITE}/api/mcp</code>{' · '}
            <Link className="underline" style={{ color: 'var(--ocean)' }} href={zh ? '/zh#connect' : '/mcp'}>{zh ? '接入说明' : landing.lang === 'ru' ? 'как подключить' : 'how to connect'}</Link>
          </p>
        </section>

        {parks && parks.length > 0 && (
          <section className="space-y-3" data-landing-parks>
            <h2 className="ds-h2">{ui.parks}</h2>
            <ul className="ds-card p-4 text-sm list-disc list-inside space-y-1">
              {parks.map((p) => (
                <li key={p.slug}><Link className="underline" style={{ color: 'var(--ocean)' }} href={`/park/${p.slug}`} lang="ru">{p.displayName}</Link></li>
              ))}
            </ul>
          </section>
        )}

        {!transfer && (
        <section className="space-y-3" data-landing-chronicle>
          <h2 className="ds-h2">{ui.chronicle}</h2>
          <div className="ds-card p-4 text-sm space-y-2" style={{ color: 'var(--text-primary)' }}>
            <p>{ui.chronicleNote}</p>
            {chronicle.length > 0 && (
              <ul className="list-disc list-inside space-y-1">
                {chronicle.map((a) => (
                  <li key={a.slug}><Link className="underline" style={{ color: 'var(--ocean)' }} href={`/letopis/${a.slug}`} lang="ru">{a.title}</Link></li>
                ))}
              </ul>
            )}
            <Link className="underline" style={{ color: 'var(--ocean)' }} href="/letopis">{ui.chronicleAll} ({CHRONICLE_ARTICLES.length})</Link>
          </div>
        </section>
        )}

        <section className="space-y-3">
          <h2 className="ds-h2">{ui.faq}</h2>
          <dl className="space-y-3">
            {faq.map((f) => (
              <div key={f.q} className="ds-card p-4 text-sm">
                <dt className="font-semibold" style={{ color: 'var(--text-primary)' }}>{f.q}</dt>
                <dd style={{ color: 'var(--text-secondary)' }}>{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        {fishing && (
          <section className="space-y-2 text-sm" data-fishing-see-also>
            <h2 className="ds-h2">Смотрите также</h2>
            <ul className="space-y-1">
              <li><Link className="underline" style={{ color: 'var(--ocean)' }} href="/hub/fishing">Рыболовные туры с датами</Link></li>
              <li><Link className="underline" style={{ color: 'var(--ocean)' }} href="/fish">Виды рыбы, сезоны и правила</Link></li>
            </ul>
          </section>
        )}

        <footer className="text-sm space-x-3" style={{ color: 'var(--text-secondary)' }}>
          <span>{ui.more}:</span>
          {siblingLandings(landing).map((s) => <Link key={s.key} className="underline" href={s.path}>{s.h1}</Link>)}
          {landing.lang === 'ru' && TRIP_GUIDE_LINKS.map((g) => <Link key={g.path} className="underline" href={g.path}>{g.label}</Link>)}
          <Link className="underline" href={zh ? '/zh' : '/catalog'}>{zh ? 'Vedar 中文首页' : landing.lang === 'ru' ? 'Каталог туров' : 'Full catalog (Russian)'}</Link>
        </footer>
      </div>
    </main>
  );
}
