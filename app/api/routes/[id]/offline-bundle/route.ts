import { query } from '@/lib/database';
import { lonToTile, latToTile, TILE_HOST } from '@/lib/offline/tiles';
import { planCorridor, estimateTilesMb, CORRIDOR_ZOOMS, type TrackPoint } from '@/lib/offline/route-corridor';
import { extractTrackpoints } from '@/lib/routes/track';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { alertLineIsTitleSql } from '@/lib/safety/alert-line';
import { OFFLINE_BUNDLE_ROUTE_SQL, OFFLINE_BUNDLE_WAYPOINTS_SQL, offlineBundleWaypoints } from '@/lib/offline/bundle-sql';

// AUTH: Public — данные маршрута публичные, тайлы публичные
export const dynamic = 'force-dynamic';

// Прямоугольник остался ЗАПАСНЫМ вариантом — для точек-сущностей без трека
// (гора, озеро): там коридору неоткуда взяться, и квадрат вокруг координаты
// честен. Основной путь — коридор по треку, см. lib/offline/route-corridor.
const ZOOMS = [10, 11, 12]; // 7-9 уже pre-cached глобально по всей Камчатке
const MAX_TILES = 2000;      // защита от огромных bbox
const PAD_LAT = 0.135;       // ~15 км отступ
const PAD_LNG = 0.18;

function tilesForBbox(n: number, s: number, e: number, w: number): string[] {
  const urls: string[] = [];
  for (const z of ZOOMS) {
    for (let x = lonToTile(w, z); x <= lonToTile(e, z); x++) {
      for (let y = latToTile(n, z); y <= latToTile(s, z); y++) {
        urls.push(`https://${TILE_HOST}/${z}/${x}/${y}.png`);
      }
    }
  }
  return urls;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ error: 'номер маршрута записан неверно' }, { status: 400 });
  }

  // Сначала сама строка: в адресе номер карточки, а точки и предупреждения
  // привязаны к номеру строки (lib/offline/bundle-sql.ts).
  const routeRes = await query(OFFLINE_BUNDLE_ROUTE_SQL, [id.toLowerCase()]);
  const rowId = (routeRes.rows[0]?.id as string | undefined) ?? id;

  const [wpRes, alertRes] = await Promise.all([
    // Точки — с расстоянием до медпомощи у места (lib/offline/bundle-sql.ts).
    query(OFFLINE_BUNDLE_WAYPOINTS_SQL, [rowId]),
    // Действующие предупреждения по точкам маршрута.
    //
    // До этого офлайн-пакет нёс карту, трек, снаряжение и телефон МЧС — но
    // ни одного слова об обстановке. Турист скачивал маршрут перед выходом и
    // уносил в поле всё, кроме знания о пожаре, закрытой дороге или пеплопаде.
    // Именно там, где связи нет, это знание и нужно.
    //
    // Берём через точки маршрута: у алерта зона, у точки — своя строка статуса,
    // связь уже посчитана кроном safety-ingest. DISTINCT — один и тот же алерт
    // висит на нескольких точках маршрута. Строка места может нести дописанную
    // опасность (#3607): сравнение — правилом alertLineIsTitle, не равенством.
    query(
      `SELECT DISTINCT ea.alert_type, ea.severity, ea.title, ea.expires_at::text
         FROM route_waypoints rw
         JOIN places p            ON p.id = rw.place_id
         JOIN location_real_time_status lrs ON lrs.agent_route_id = p.ark_id
         JOIN external_alerts ea  ON EXISTS (SELECT 1 FROM unnest(lrs.active_alerts) AS line WHERE ${alertLineIsTitleSql('line', 'ea.title')})
        WHERE rw.route_id = $1
          AND ea.expires_at > ${UTC_WALL_NOW_SQL}
        ORDER BY ea.severity DESC
        LIMIT 20`,
      [rowId],
    ),
  ]);

  let r = routeRes.rows[0];

  // Страница /routes/[id] показывает и точки-сущности из agent_route_knowledge
  // (горные массивы, озёра и т.п.), которых нет в v_kamchatka_routes_api.
  // Для них офлайн-пакет — тайлы вокруг координат точки, без waypoints.
  if (!r) {
    const arkRes = await query(
      `SELECT id, title, description, lat, lng,
              NULL AS difficulty, NULL AS distance_km, NULL AS elevation_gain_m,
              NULL AS duration_hours, NULL AS season,
              NULL AS hazards, NULL AS equipment,
              FALSE AS mchs_registration_required, NULL AS mchs_phone, NULL AS park_name,
              NULL AS geometry
       FROM agent_route_knowledge
       WHERE id = $1 AND is_visible = TRUE AND lat IS NOT NULL AND lng IS NOT NULL`,
      [id],
    );
    r = arkRes.rows[0];
  }

  if (!r) return Response.json({ error: 'маршрут не найден' }, { status: 404 });

  const track: TrackPoint[] = extractTrackpoints(
    r.geometry as Parameters<typeof extractTrackpoints>[0],
    r.payload as Record<string, unknown> | null,
  ).map((p): TrackPoint => [p.lat, p.lng]);

  const lats: number[] = [];
  const lngs: number[] = [];
  if (r.lat) lats.push(Number(r.lat));
  if (r.lng) lngs.push(Number(r.lng));
  for (const wp of wpRes.rows) {
    lats.push(Number(wp.lat));
    lngs.push(Number(wp.lng));
  }

  // Линия есть, а точек нет — рамка по линии, а не отказ.
  if (lats.length === 0 && track.length >= 2) {
    for (const [la, ln] of track) { lats.push(la); lngs.push(ln); }
  }
  if (lats.length === 0) return Response.json({ error: 'нет ни линии, ни точек с координатами' }, { status: 422 });

  const bbox = {
    north: Math.max(...lats) + PAD_LAT,
    south: Math.min(...lats) - PAD_LAT,
    east:  Math.max(...lngs) + PAD_LNG,
    west:  Math.min(...lngs) - PAD_LNG,
  };

  /**
   * Коридор по треку — основной путь.
   *
   * Прямоугольник вокруг точек качал не ту карту: у маршрута с одной точкой
   * трек уходил за край скачанного, у длинного — три четверти пакета уходило
   * на море и тундру. Вдобавок потолок в 2000 тайлов срезал ХВОСТ списка, а
   * список шёл от грубых зумов к детальным: первым отваливался единственный
   * зум, по которому можно идти ногами. Молча.
   *
   * Коридор решает всё три: вчетверо меньше веса, детализация до 15 зума и
   * отказ, названный вслух.
   */
  const corridor = track.length >= 2 ? planCorridor(track) : null;

  // Рамка маршрута по линии И точкам, без полей (24.09): по ней экран выбирает
  // клетки своих пакетов карты для офлайна. `bbox` выше собран только по
  // точкам — у маршрута, чья линия уходит от точек, клетка с хвостом трека
  // не попала бы в закачку.
  const allLats = [...lats, ...track.map(([la]) => la)];
  const allLngs = [...lngs, ...track.map(([, ln]) => ln)];
  const routeBounds = {
    south: Math.min(...allLats), north: Math.max(...allLats),
    west: Math.min(...allLngs), east: Math.max(...allLngs),
  };
  const tileUrls = corridor
    ? corridor.urls
    : tilesForBbox(bbox.north, bbox.south, bbox.east, bbox.west).slice(0, MAX_TILES);

  return Response.json({
    route: {
      // Под тем номером, под которым просили: им телефон подписывает
      // сохранённую карту и факты маршрута.
      id, title: r.title, description: r.description,
      lat: r.lat, lng: r.lng, difficulty: r.difficulty,
      distance_km: r.distance_km, elevation_gain_m: r.elevation_gain_m,
      duration_hours: r.duration_hours, season: r.season,
      hazards: r.hazards, equipment: r.equipment,
      mchs_registration_required: r.mchs_registration_required,
      mchs_phone: r.mchs_phone, park_name: r.park_name,
    },
    waypoints: offlineBundleWaypoints(wpRes.rows),
    alerts: alertRes.rows.map(a => ({
      type:     a.alert_type,
      severity: Number(a.severity),
      title:    a.title,
      until:    a.expires_at,
    })),
    // Момент сборки пакета. Офлайн-данные стареют молча: без отметки турист
    // на третий день не отличит вчерашнюю обстановку от сегодняшней и решит,
    // что «предупреждений нет». Пусть решает, глядя на дату.
    built_at: new Date().toISOString(),
    bbox,
    route_bounds: routeBounds,
    tile_urls: tileUrls,
    tile_count: tileUrls.length,
    zoom_levels: corridor ? corridor.zooms : ZOOMS,
    // Чем покрыта карта — коридором по треку или квадратом вокруг точки.
    // Экран говорит это человеку: «полоса 2 км вдоль маршрута» и «квадрат
    // вокруг места» — разные обещания, и путать их нельзя.
    tile_coverage: corridor ? 'corridor' : 'bbox',
    corridor_buffer_km: corridor ? corridor.bufferKm : null,
    // Обещанный вес — до скачивания, чтобы человек решал, ждать или выходить.
    // На пути без коридора здесь стоял null: клиент превращал его в ноль, и
    // кнопка предлагала «Сохранить карту · 0 МБ» перед закачкой на десятки
    // мегабайт (квадрат режется по MAX_TILES=2000). Считаем по тому же
    // списку тайлов, что и отдаём, — обещание и работа из одного источника.
    estimate_mb: corridor ? corridor.estimateMb : estimateTilesMb(tileUrls),
    // Отказ называем вслух: молчаливый срез — это карта, на которую человек
    // рассчитывал и которой не будет.
    dropped_zooms: corridor ? corridor.droppedZooms : [],
    max_zoom: corridor ? Math.max(...corridor.zooms) : Math.max(...ZOOMS),
    all_zooms: CORRIDOR_ZOOMS,
  });
}
