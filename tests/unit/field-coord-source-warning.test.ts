/**
 * Экран «На маршруте» обязан знать происхождение координаты цели.
 *
 * Повод (10.09-11.09): за два дня в поле нашлись пять неверных координат
 * (Голубые озёра, Овальное, Смотровая у Авачинского, Лежбище сивучей,
 * Озеро Котельное) — приложение вело человека к точному азимуту и
 * «~5 мин», посчитанным от неверной точки. Прибор не врал; врала точка,
 * а прибор об этом молчал.
 *
 * Правило 10.09 (§4 CLAUDE.md, «Объявленный исход без источника»): у
 * связки должны быть и производитель, и потребитель, и сторож, который
 * их держит вместе. Здесь:
 *   производитель — SELECT p.coord_source в /api/routes/[id];
 *   потребитель   — статус-строка экрана «На маршруте», которая проверяет
 *                    coordIsTrustworthy и предупреждает, если не 'surveyed';
 *   сторож        — этот файл.
 *
 * Без сторожа связка рвётся молча: кто-нибудь один раз перепишет SELECT
 * без coord_source (или уберёт ветку статус-строки при рефакторинге) — и
 * предупреждение исчезнет навсегда, а тишина будет выглядеть как «всё
 * подтверждено».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fieldWaypointsFromRoute } from '@/lib/on-route/field-waypoints';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
// Сборка карточки — lib/routes/route-detail (SEO 10.10); роут её только зовёт.
const API_ROUTE = read('app/api/routes/[id]/route.ts') + read('lib/routes/route-detail.ts');
const FIELD_CLIENT = read('app/planning/_PlanningClient.tsx');

describe('/api/routes/[id] — coord_source доходит до ответа', () => {
  it('SELECT читает p.coord_source', () => {
    expect(API_ROUTE).toMatch(/p\.coord_source/);
  });

  it('waypoints[] отдают coordSource, а не молчат о нём', () => {
    expect(API_ROUTE).toMatch(/coordSource:\s*.*w\.coord_source/);
  });
});

describe('экран «На маршруте» — не полагается молча на неподтверждённую координату', () => {
  it('SavedWaypoint несёт coordSource (не молча теряет поле API)', () => {
    expect(FIELD_CLIENT).toMatch(/coordSource\?:\s*CoordSource/);
  });

  it('обе точки входа (живой fetch и превью) прокидывают coordSource из ответа', () => {
    // Проверяется, что оба входа ПРОКИДЫВАЮТ coordSource, а не форма, которой
    // они это делают. 14.09 форма сменилась: `as CoordSource` был не проверкой,
    // а обещанием — колонка в базе свободный текст, и незнакомая строка
    // (`osm_organic_930` у Синичкина, миграция 930) проезжала в
    // coordSourceLabel и выходила оттуда undefined. Человек в поле читал
    // «Координата точки: undefined». Теперь на границе стоит asCoordSource;
    // прежняя редакция этой проверки покраснела бы на правке, которая её
    // собственный смысл усиливает.
    // С 31.12 точки обоих входов собирает одна функция — и проверяется она.
    const [w] = fieldWaypointsFromRoute({ waypoints: [{ lat: 53, lng: 158, position: 0, placeName: 'X', coordSource: 'geocoded' }] });
    expect(w.coordSource).toBe('geocoded');
    expect(FIELD_CLIENT.match(/fieldWaypointsFromRoute\(data\)/g)).toHaveLength(2);
  });

  it('статус-строка проверяет coordIsTrustworthy у цели и предупреждает явно', () => {
    expect(FIELD_CLIENT).toMatch(/coordIsTrustworthy\(targetCoordSource\)/);
    // Предупреждение называет источник (coordSourceLabel), а не абстрактное
    // «что-то не так» — честный ответ конкретнее общего.
    expect(FIELD_CLIENT).toMatch(/coordSourceLabel\(targetCoordSource\)/);
  });

  it('отсутствие coordSource (точка не из places) не считается подтверждением', () => {
    // `if (targetCoordSource && ...)` — а не truthy-проверка одного null:
    // undefined обязан пропускать проверку молча, а не читаться как «плохо»
    // и не как «хорошо». Ищем именно охранное условие перед вызовом.
    expect(FIELD_CLIENT).toMatch(/if \(targetCoordSource && !coordIsTrustworthy\(targetCoordSource\)\)/);
  });
});
