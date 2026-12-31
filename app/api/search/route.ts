/**
 * GET /api/search
 * Унифицированный поиск: туры + маршруты + места + инструменты.
 * Используется GlobalSearchModal (Ctrl+K, лупа в шапке).
 *
 * Туры — ПЕРВЫМИ (аудит П7, 24.09). До этого роут не знал `operator_tours`
 * вовсе: на «рыбалка» при семи рыболовных турах в продаже поиск отвечал
 * «Ничего не найдено». Туры берутся через движок ПОИСК
 * (`lib/search/tour-query-match` → `queryMarketplaceTours`), своего SQL здесь
 * нет и заводить нельзя — иначе «живой тур» опять определялся бы двумя
 * условиями в двух местах.
 *
 * Два источника — туры и география — падают НЕЗАВИСИМО, и отказ каждого
 * называется в ответе полем `unavailable` (§4.0): «туров нет» и «туры не
 * искались» — разные ответы. Отказ обоих — 500, а не пустой успех.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/lib/database';
import { semanticSearch } from '@/lib/ai/embeddings';
import { noteSemanticSearchOff, semanticSearchEnabled } from '@/lib/ai/semantic-search-state';
import { parksSearchQuery, placesSearchQuery, routesSearchQuery } from '@/lib/search/geo-query';
import { findToursForQuery, tourPriceFrom } from '@/lib/search/tour-query-match';
import { activityLabel } from '@/lib/tours/labels';
import { isOldName, oldNameWords } from '@/lib/history/words';
import { tourPath } from '@/lib/tours/tour-url';
import { swapLayout, translitToRu } from '@/lib/search/keyboard';
import { parkKindLabel } from '@/lib/parks/park-kind';

export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  q:     z.string().max(120).min(1),
  limit: z.coerce.number().int().min(1).max(20).default(8),
  /** `1` — искать только как набрано, раскладку не менять (#4932). */
  as_typed: z.literal('1').optional(),
});

const LOCATION_LABELS: Record<string, string> = {
  volcano: 'Вулкан', lake: 'Озеро', hot_spring: 'Источник',
  mountain: 'Гора', geyser: 'Гейзер', valley: 'Долина',
  coast: 'Побережье', river: 'Река', forest: 'Лес', pass: 'Перевал',
};

const CATEGORY_LABELS: Record<string, string> = {
  vulkani: 'Вулканы', morskie_progulki: 'Море', medvedi: 'Медведи',
  snegohod: 'Снегоход', rybalka: 'Рыбалка', trekking: 'Треккинг',
  geyzery: 'Гейзеры', termalnye_istochniki: 'Термы', splav: 'Сплав',
  vertoletnye_tury: 'Вертолёт', dzhip: 'Джип', eco: 'Эко',
};

const STATIC_TOOLS = [
  { id: 'equipment', title: 'Чек-лист снаряжения', subtitle: 'Список вещей по паспорту маршрута', href: '/tools/equipment' },
  { id: 'safety-tool', title: 'Анализатор безопасности', subtitle: 'Обстановка у места или маршрута на сегодня', href: '/tools/safety' },
  { id: 'ai-assistant', title: 'Спросить Кузьмича', subtitle: 'AI-ассистент по Камчатке', href: '/ai-assistant' },
];

const STATIC_PAGES = [
  { id: 'map', title: 'Карта Камчатки', subtitle: 'Интерактивная карта маршрутов', href: '/map' },
  { id: 'safety', title: 'Безопасность', subtitle: 'Статус вулканов и МЧС', href: '/safety' },
  { id: 'routes', title: 'Все маршруты', subtitle: 'Каталог маршрутов', href: '/routes' },
  { id: 'catalog', title: 'Туры', subtitle: 'Все туры в продаже', href: '/catalog' },
];

const staticMatches = <T extends { title: string; subtitle: string }>(items: readonly T[], q: string): T[] => {
  const lq = q.toLowerCase();
  return items.filter((i) => i.title.toLowerCase().includes(lq) || i.subtitle.toLowerCase().includes(lq));
};

/** Как прошёл поиск по смыслу у ОДНОГО прочтения запроса: у каждого своё. */
interface SenseNote { down: string | null; routesBySense: boolean }

type Settled = [
  PromiseSettledResult<readonly unknown[]>,
  PromiseSettledResult<{ placesResult: { rows: unknown[] }; routeRows: unknown[]; parksResult: { rows: unknown[] }; failed: readonly string[]; sense: SenseNote }>,
];
/** Найденное по словам. «Похожее по смыслу» есть и у бессмыслицы — прочтения оно не судит. */
const countFound = ([tours, geo]: Settled): number =>
  (tours.status === 'fulfilled' ? tours.value.length : 0)
  + (geo.status === 'fulfilled'
    ? geo.value.placesResult.rows.length + (geo.value.sense.routesBySense ? 0 : geo.value.routeRows.length) + geo.value.parksResult.rows.length
    : 0);
const answered = (r: Settled): boolean =>
  r[0].status === 'fulfilled' && r[1].status === 'fulfilled' && r[1].value.failed.length === 0;

/** Общая причина для клиента; подробность отказа модели пишется только в лог. */
const SEMANTIC_UNAVAILABLE_REASON = 'поиск по смыслу временно недоступен — маршруты найдены по совпадению слов';

export async function GET(request: NextRequest) {
  const parsed = QuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Неверные параметры' }, { status: 400 });
  }

  const { q: asked, limit } = parsed.data;
  const perType = Math.ceil(limit / 2);
  // Флаг SEMANTIC_SEARCH выключен (аудит 15.10, A21) — модель не трогаем,
  // маршруты ищутся ILIKE, и ответ говорит об этом полем degraded: решение
  // владельца выглядит для клиента так же, как отказ, но называется иначе.
  const semanticOn = semanticSearchEnabled();

  // Маршруты: сначала семантика (embeddings — «где увидеть медведей» находит
  // релевантное, а не только совпадение букв), при ошибке/пустоте — ILIKE.
  // Порядок сохраняется по убыванию схожести.
  async function findRoutes(q: string, sense: SenseNote): Promise<Array<Record<string, unknown>>> {
    if (q.length >= 3 && !semanticOn) noteSemanticSearchOff('search');
    if (q.length >= 3 && semanticOn) {
      try {
        const hits = await semanticSearch(q, perType * 3);
        if (hits.length > 0) {
          const { rows } = await query(
            `SELECT id, title, category, kind
             FROM agent_route_knowledge
             WHERE id = ANY($1::uuid[]) AND is_visible = TRUE`,
            [hits.map(h => h.id)]
          );
          const byId = Object.fromEntries(rows.map(r => [r.id as string, r]));
          const semanticRoutes = hits
            .filter(h => byId[h.id] && (byId[h.id].kind as string) === 'route')
            .slice(0, perType)
            .map(h => byId[h.id]);
          if (semanticRoutes.length > 0) { sense.routesBySense = true; return semanticRoutes; }
        }
      } catch (err) {
        // Семантика недоступна → ILIKE ниже. Причина — в лог и в ответ, не в
        // пустоту: до 04.09 этот catch молчал, и отказ модели был неотличим
        // от «по смыслу ничего не нашлось».
        sense.down = (err instanceof Error ? err.message : String(err)).slice(0, 160);
        console.error('[search] семантический поиск недоступен, идёт ILIKE:', sense.down);
      }
    }
    // id — в пространстве VIEW agent_route_knowledge (COALESCE(ark_id, id)),
    // не голый kamchatka_routes.id: href строится из этого id и ведёт на
    // /routes/[id], который ищет по VIEW. Голый id у маршрута с заполненным
    // ark_id там не находился — 404 из глобального поиска (Ctrl+K). Тот же
    // разбор и та же формула уже стоят в /api/routes/search/route.ts —
    // здесь просто не были применены.
    // У kamchatka_routes НЕТ колонки location_type (её не заводит ни одна
    // миграция; VIEW agent_route_knowledge отдаёт NULL::varchar). До 04.11 она
    // стояла здесь в SELECT, и каждый ILIKE-запрос падал
    // `column "location_type" does not exist`, а вместе с ним — места.
    // Подпись маршрута берётся из category, иначе «Маршрут».
    // Без семантики — по словам запроса (lib/search/geo-query, 05.11).
    const routesQ = routesSearchQuery(q, perType);
    const { rows } = await query(routesQ.sql, routesQ.params);
    return rows;
  }

  // Туры — отдельной веткой: их отказ не должен ронять места, и наоборот.
  async function findTours(q: string): Promise<Array<{ id: string; type: 'tour'; title: string; subtitle: string; href: string }>> {
    const tours = await findToursForQuery(q, limit);
    return tours.map(t => {
      const price = tourPriceFrom(t.base_price);
      const kind = activityLabel(t.activity_type);
      return {
        id: `tour-${String(t.id)}`,
        type: 'tour' as const,
        title: t.title,
        // Цена — только настоящая; нет её — подпись без цены, не «от 0 ₽».
        subtitle: [price, kind].filter(Boolean).join(' · ') || 'Тур',
        href: tourPath(t),
      };
    });
  }

  // Места, маршруты и парки падают НЕЗАВИСИМО (04.11): раньше Promise.all
  // ронял всю географию из-за одного запроса маршрутов, и места пропадали
  // из выдачи, хотя их запрос отвечал. Отказ одной части называется в
  // `unavailable` ('places' | 'routes'), отказ обеих — прежним 'geo'.
  async function findGeo(q: string, sense: SenseNote) {
    const placesQ = placesSearchQuery(q, perType);
    const parksQ = parksSearchQuery(q);
    const [placesSettled, routesSettled, parksResult] = await Promise.allSettled([
      // Места — по имени И по псевдонимам («Авачинский вулкан» находит
      // «Вулкан Авачинский»), по каждому слову запроса, только видимые и не
      // слитые (lib/search/geo-query, 05.11).
      query(placesQ.sql, placesQ.params),
      findRoutes(q, sense),
      // Парки — справочник маленький (единицы строк), ошибка не роняет поиск
      query(parksQ.sql, parksQ.params).catch((err: unknown) => {
        console.error('[search] парки недоступны:', err instanceof Error ? err.message : String(err));
        return { rows: [] as Array<Record<string, unknown>> };
      }),
    ]);
    // Обе причины — в лог ДО решения бросать: при двойном отказе наружу уходит
    // одна (мест), и причина маршрутов иначе не попала бы никуда (§4.0).
    const failed: Array<'places' | 'routes'> = [];
    if (placesSettled.status === 'rejected') {
      failed.push('places');
      console.error('[search] места недоступны:', placesSettled.reason instanceof Error ? placesSettled.reason.message : String(placesSettled.reason));
    }
    if (routesSettled.status === 'rejected') {
      failed.push('routes');
      console.error('[search] маршруты недоступны:', routesSettled.reason instanceof Error ? routesSettled.reason.message : String(routesSettled.reason));
    }
    if (placesSettled.status === 'rejected' && routesSettled.status === 'rejected') {
      throw placesSettled.reason;
    }
    return {
      placesResult: placesSettled.status === 'fulfilled' ? placesSettled.value : { rows: [] as Array<Record<string, unknown>> },
      routeRows: routesSettled.status === 'fulfilled' ? routesSettled.value : [] as Array<Record<string, unknown>>,
      // Парки ловят свою ошибку сами — rejected здесь не бывает.
      parksResult: parksResult.status === 'fulfilled' ? parksResult.value : { rows: [] as Array<Record<string, unknown>> },
      failed,
      sense,
    };
  }

  const searchAs = async (text: string) => {
    const sense: SenseNote = { down: null, routesBySense: false };
    return { sense, settled: await Promise.allSettled([findTours(text), findGeo(text, sense)]) };
  };
  // Маршруты пришли по смыслу — их названий по словам никто не искал: без этой
  // проверки точное название маршрута сошло бы за «не нашлось».
  const foundByWords = async (text: string, r: Settled): Promise<boolean> => {
    if (countFound(r) > 0) return true;
    if (r[1].status !== 'fulfilled' || !r[1].value.sense.routesBySense) return false;
    const byWords = routesSearchQuery(text, 1);
    try {
      return (await query(byWords.sql, byWords.params)).rows.length > 0;
    } catch (err) {
      // Не проверили — прочтение не меняем: показанное уже найдено по запросу.
      console.error('[search] маршруты по словам не проверились:', err instanceof Error ? err.message : String(err));
      return text === asked;
    }
  };
  let q = asked;
  let { settled, sense } = await searchAs(asked);
  // Как набрано не нашлось ничего и всё ответило — читаем в другой раскладке,
  // затем латиницу русскими буквами (#4932). Отказ источника — не «не нашлось»;
  // страница или инструмент по запросу — уже находка («карта»).
  let reading: { kind: 'layout'; typed: 'en' | 'ru'; text: string } | { kind: 'translit'; text: string } | null = null;
  const ownPages = staticMatches([...STATIC_TOOLS, ...STATIC_PAGES], asked).length > 0;
  if (!parsed.data.as_typed && !ownPages && answered(settled) && !(await foundByWords(asked, settled))) {
    const layout = swapLayout(asked);
    const ru = translitToRu(asked);
    for (const next of [layout && { kind: 'layout' as const, ...layout }, ru && { kind: 'translit' as const, text: ru }]) {
      if (!next) continue;
      const again = await searchAs(next.text);
      if (await foundByWords(next.text, again.settled)) { ({ settled, sense } = again); reading = next; q = next.text; break; }
    }
  }
  const [toursSettled, geoSettled] = settled;
  const unavailable: Array<'tours' | 'geo' | 'places' | 'routes'> = [];
  if (toursSettled.status === 'rejected') {
    unavailable.push('tours');
    console.error('[search] туры недоступны:', toursSettled.reason instanceof Error ? toursSettled.reason.message : String(toursSettled.reason));
  }
  if (geoSettled.status === 'rejected') {
    unavailable.push('geo');
    console.error('[search] места и маршруты недоступны:', geoSettled.reason instanceof Error ? geoSettled.reason.message : String(geoSettled.reason));
  }

  try {
    if (toursSettled.status === 'rejected' && geoSettled.status === 'rejected') {
      throw toursSettled.reason;
    }
    const tourItems = toursSettled.status === 'fulfilled' ? toursSettled.value : [];
    const { placesResult, routeRows, parksResult } = geoSettled.status === 'fulfilled'
      ? geoSettled.value
      : { placesResult: { rows: [] as Array<Record<string, unknown>> }, routeRows: [] as Array<Record<string, unknown>>, parksResult: { rows: [] as Array<Record<string, unknown>> } };
    if (geoSettled.status === 'fulfilled') unavailable.push(...geoSettled.value.failed);

    // Семантика могла не сработать (нет модели, нет эмбеддингов, упала БД) —
    // тогда маршруты найдены ILIKE, и ответ ОБЯЗАН это сказать (§4.0):
    // «нашли ноль по смыслу» и «смысл не искали» — разные ответы туристу.
    const semanticDown = sense.down;
    const matchingTools = staticMatches(STATIC_TOOLS, q);
    const matchingPages = staticMatches(STATIC_PAGES, q);

    const results = [
      ...tourItems,
      ...routeRows.map(r => ({
        id: `route-${r.id as string}`,
        type: 'route' as const,
        title: r.title as string,
        subtitle: CATEGORY_LABELS[r.category as string] ?? 'Маршрут',
        href: `/routes/${r.id as string}`,
      })),
      ...placesResult.rows.map(r => ({
        id: `place-${r.id as string}`,
        type: 'place' as const,
        title: r.title as string,
        // Нашли по старому имени (#4784) — так и сказано, с годом книги.
        subtitle: [LOCATION_LABELS[r.location_type as string] ?? 'Место', isOldName(r.old_name) ? oldNameWords(r.old_name) : null]
          .filter(Boolean).join(' · '),
        href: `/places/${r.id as string}`,
      })),
      ...parksResult.rows.map(r => ({
        id: `park-${r.slug as string}`,
        type: 'park' as const,
        title: r.display_name as string,
        // Род — по имени справочника, как на странице парка (14.10): «Природный
        // парк» стоял подписью и у заповедника, и у памятника природы, и у
        // национального парка.
        subtitle: parkKindLabel(r.display_name as string),
        href: `/park/${r.slug as string}`,
      })),
      ...matchingTools.map(t => ({ ...t, type: 'tool' as const })),
      ...matchingPages.map(p => ({ ...p, type: 'page' as const })),
    ];

    const response = NextResponse.json({
      success: true,
      data: results,
      // Прочитано не так, как набрано: клиент говорит об этом словами.
      ...(reading ? { reading } : {}),
      // Третье состояние: маршруты найдены без семантики. Клиент решает сам,
      // показать ли «поиск по смыслу временно недоступен».
      // 'disabled' — не сбой, а флаг SEMANTIC_SEARCH (A21): кэшируется как
      // обычный ответ, флаг за жизнь процесса не меняется.
      // Причина отказа — только в лог: внутренний текст ошибки (пути файлов,
      // имена библиотек) наружу не отдаётся, клиенту — общая формулировка.
      ...(semanticDown
        ? { degraded: { semantic: 'unavailable' as const, reason: SEMANTIC_UNAVAILABLE_REASON } }
        : !semanticOn
          ? { degraded: { semantic: 'disabled' as const, reason: 'поиск по смыслу выключен флагом SEMANTIC_SEARCH — маршруты найдены по совпадению слов' } }
          : {}),
      // Какой источник не ответил: 'tours' | 'geo' (места и маршруты разом) |
      // 'places' | 'routes' (одна часть географии). Клиент обязан сказать
      // это словами, а не показать пустоту как «ничего не найдено».
      ...(unavailable.length > 0 ? { unavailable } : {}),
    });
    // Деградированный ответ не кэшируется: иначе минутный сбой модели
    // раздавался бы всем ещё полминуты после того, как она ожила.
    response.headers.set('Cache-Control', semanticDown || unavailable.length > 0 ? 'no-store' : 'public, s-maxage=10, stale-while-revalidate=30');
    return response;
  } catch (err) {
    console.error('[search] отказ поиска:', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ success: false, error: 'Ошибка поиска' }, { status: 500 });
  }
}
