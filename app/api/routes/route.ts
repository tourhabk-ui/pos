/**
 * GET /api/routes
 * Публичный каталог маршрутов из agent_route_knowledge.
 * Поддерживает: поиск, фильтрацию по категории, пагинацию, geo-фильтр.
 *
 * Query-логика вынесена в lib/routes/catalog-query.ts — общий data-слой с
 * SSR-рендером app/routes/page.tsx (шаг 3 аудита 11.07), чтобы листинг и API
 * не разъехались. Здесь остаётся только HTTP-обёртка.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CatalogQuerySchema, queryCatalog } from '@/lib/routes/catalog-query';
import { queryCatalogWithRouteParty } from '@/lib/search/routes-party-query';
import { parseRoutePartyFilter } from '@/lib/search/routes-party';
import { clipAtWord } from '@/lib/text/clip-at-word';
import { loadTop16Routes } from '@/lib/routes/top16-routes';
import { loadPlaceAliases } from '@/lib/places/aliases';
import { MCHS_TOP16_PARAM, MCHS_TOP16_PLACES } from '@/lib/mchs-top16';

/**
 * `brief=1` — только первая строка описания, до 200 знаков (аудит 01.10).
 * Карта берёт 1500 мест разом, а показывает из описания первую строку в
 * попапе (до 120 знаков); полный текст панель места дозапрашивает сама.
 * Целые описания весили 653 КБ на каждое открытие /map. Без параметра ответ
 * прежний: каталог читают ещё шесть экранов.
 */
const BRIEF_DESCRIPTION_MAX = 200;

export const dynamic = 'force-dynamic';

/**
 * `top16=1` — отдельный список, а не фильтр каталога: по одному маршруту к
 * каждому месту Топ-16 МЧС, у которого маршрут есть (lib/routes/top16-routes).
 * Прочие параметры при нём не действуют; без него ответ прежний.
 */
async function top16Response(): Promise<NextResponse> {
  const data = await loadTop16Routes();
  const response = NextResponse.json({ success: true, data, meta: { total: data.length, places: MCHS_TOP16_PLACES.length } });
  response.headers.set('Cache-Control', 'private, no-cache');
  return response;
}

export async function GET(request: NextRequest) {
  if (new URL(request.url).searchParams.get(MCHS_TOP16_PARAM) === '1') {
    try {
      return await top16Response();
    } catch (error) {
      const e = error as Error & { code?: string };
      console.error('[/api/routes] список Топ-16 МЧС не собрался', { sqlstate: e?.code, message: e?.message, release: process.env.RELEASE_SHA ?? null });
      return NextResponse.json({ success: false, error: 'Не удалось загрузить маршруты. Повторите позже.' }, { status: 503 });
    }
  }
  const parsed = CatalogQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Неверные параметры запроса' }, { status: 400 });
  }

  try {
    const brief = new URL(request.url).searchParams.get('brief') === '1';
    const [{ items, meta }, aliases] = await Promise.all([
      queryCatalogWithRouteParty(parsed.data, parseRoutePartyFilter(new URL(request.url).searchParams)),
      // Другие имена — для поиска на карте (#4932): «Авачинская сопка».
      brief ? loadPlaceAliases() : null,
    ]);
    const data = brief
      ? items.map((it) => ({ ...it, aliases: aliases?.get(it.id) ?? null, description: clipAtWord((it.description ?? '').split('\n')[0], BRIEF_DESCRIPTION_MAX) }))
      : items;
    const response = NextResponse.json({ success: true, data, meta });
    response.headers.set('Cache-Control', 'private, no-cache');
    return response;
  } catch (error) {
    /**
     * Наружу — нейтральный текст, в лог — доказательство.
     *
     * Прежнее «Ошибка базы данных. Проверьте DATABASE_URL в env.» уходило
     * туристу в браузер и было неправдой: подключение живо, падал конкретный
     * запрос. Этот совет всю ночь 15–16.08 уводил в сторону — искали
     * переменную окружения, а причиной была неоднозначная колонка. Публичный
     * текст не должен ставить диагноз, тем более чужой.
     *
     * В лог — то, чем чинят: SQLSTATE (род поломки называется однозначно, в
     * отличие от текста), форма запроса (какая ветка каталога) и релиз.
     * Без формы запроса ошибка не воспроизводится: 16.08 диагностика
     * проверяла `kind=place`, а падал `kind=route&has_waypoints=true`.
     */
    const e = error as Error & { code?: string; detail?: string; position?: string };
    console.error('[/api/routes] запрос каталога упал', {
      sqlstate: e?.code,
      message: e?.message,
      detail: e?.detail,
      position: e?.position,
      request: parsed.data,
      release: process.env.RELEASE_SHA ?? null,
    });
    return NextResponse.json(
      { success: false, error: 'Не удалось загрузить каталог. Повторите позже.' },
      { status: 503 }
    );
  }
}
