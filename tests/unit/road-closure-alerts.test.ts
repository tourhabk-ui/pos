/**
 * tests/unit/road-closure-alerts.test.ts
 *
 * Дорожные ограничения (пропущенный кейс: пропуска к Вилючинскому перевалу,
 * закрытие проезда к Вачкажцу):
 * - классификатор МЧС/новостей ловит закрытия проезда и пропускной режим
 *   (road_closure), не ловит нейтральные новости;
 * - зоны: Вачкажец/Сокоч -> western+avachinsky;
 * - POST /api/admin/external-alerts — ручной алерт с manual-external_id,
 *   дубль -> 409, не-админ не проходит;
 * - DELETE — гашение (срок = «сейчас» в стенном UTC), не физическое удаление;
 * - PATCH /api/admin/places/[id]/status — первый писатель
 *   is_open/alert_message (UPSERT в location_real_time_status).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { NextRequest, NextResponse } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/database', () => ({
  query: (...args: unknown[]) => queryMock(...args),
}));

const ledgerMock = vi.fn(async () => ({ ok: true, id: 1 }));
vi.mock('@/lib/safety/ledger', () => ({
  appendSafetyEvent: (...args: unknown[]) => ledgerMock(...(args as [])),
}));

const requireAdminMock = vi.fn();
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: (...args: unknown[]) => requireAdminMock(...args),
}));

import { classifyMchsItem, detectRoadRestriction } from '@/lib/services/safety/seismic-parser';
import { GET as getAlerts, POST as postAlert } from '@/app/api/admin/external-alerts/route';
import { DELETE as deleteAlert } from '@/app/api/admin/external-alerts/[id]/route';
import { PATCH as patchPlaceStatus } from '@/app/api/admin/places/[id]/status/route';

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }) as unknown as NextRequest;
}

beforeEach(() => {
  queryMock.mockReset();
  requireAdminMock.mockReset();
  requireAdminMock.mockResolvedValue({ userId: 'admin-1', email: 'a@x.ru', role: 'admin' });
});

describe('классификатор road_closure', () => {
  it('«закрыт проезд к горному массиву» -> road_closure severity 2', () => {
    const event = classifyMchsItem(
      'news-1',
      'Доступ к Вачкажцу временно ограничен',
      'С 8:00 20 июля до 18:00 27 июля будет закрыт проезд к горному массиву Вачкажец по привычному турмаршруту. Объезд через поля со стороны посёлка Сокоч.',
      new Date().toISOString(),
      'https://kamgov.ru/news/1',
    );

    expect(event).not.toBeNull();
    expect(event!.alert_type).toBe('road_closure');
    expect(event!.severity).toBe(2);
    // Вачкажец/Сокоч — западное направление, зона western в списке
    expect(event!.affected_zones).toContain('western');
  });

  it('«проезд по пропускам» -> road_closure severity 1 (ограничение, не закрытие)', () => {
    const road = detectRoadRestriction(
      'с 15 июля проезд от термального к вилючинскому перевалу будет осуществляться строго по пропускам'.toLowerCase()
    );
    expect(road).not.toBeNull();
    expect(road!.severity).toBe(1);
  });

  // Лента 26.11 (#3858): новость об открытии стояла закрытием второго уровня и
  // становилась причиной «Не сегодня» у маршрута-зимника вместо самого закрытия.
  it('«открыли часть закрытого ранее» — ограничение, не закрытие', () => {
    const event = classifyMchsItem(
      'news-reopen',
      'На Камчатке открыли часть закрытого ранее автозимника «Анавгай — Палана»',
      'Движение для легкового транспорта на участке до Тигиля возобновлено, дальше движение ограничено.',
      new Date().toISOString(),
      'https://visitkamchatka.ru/news/1',
    );
    expect(event?.alert_type).toBe('road_closure');
    expect(event?.severity).toBe(1);
  });

  it('закрытие сегодня рядом с закрытием «ранее» — по-прежнему второй уровень', () => {
    expect(detectRoadRestriction('Открыли часть закрытого ранее автозимника, остальная часть движения закрыта')?.severity).toBe(2);
    expect(detectRoadRestriction('Ранее перекрытая дорога открыта, проезд по пропускам')?.severity).toBe(1);
    expect(detectRoadRestriction('Ранее была закрыта дорога на Мутновку, теперь движение ограничено')?.severity).toBe(1);
    // Обычное закрытие не тронуто.
    expect(detectRoadRestriction('Временно закрыт проезд для легкового транспорта на участке автозимника')?.severity).toBe(2);
  });

  // Пост 10.12 об открытии зимнего маршрута на Авачинский перевал: «сроки
  // открытия и закрытия могут быть скорректированы» дали строке закрытие дороги
  // второго уровня, и открытие встало первой опасностью в ленте края.
  const PARK_OPENING = 'На Авачинский перевал можно на автомобиле! Напоминаем, Сеть природных парков «Вулканы Камчатки» '
    + 'открыла новый маршрут «На Авачинский перевал и экструзию Верблюд: зимний на колёсной технике». Проезд доступен '
    + 'на автомобильном транспорте, оборудованном шинами низкого давления. Также напомним, что маршрут доступен для '
    + 'снегоходчиков и лыжников. Маршрут открывается ежегодно, однако, сроки открытия и закрытия могут быть скорректированы '
    + 'в зависимости от погодных условий и обстоятельств, угрожающих безопасности туристов. Напомним, Авачинский перевал '
    + 'является зоной свободного посещения, что не требует получения разрешения.';

  it('объявление парка об открытии маршрута — не закрытие дороги: «сроки открытия и закрытия» — сроки', () => {
    expect(detectRoadRestriction(PARK_OPENING.toLowerCase())).toBeNull();
    expect(classifyMchsItem('park-open', 'На Авачинский перевал можно на автомобиле!', PARK_OPENING,
      new Date().toISOString(), 'https://kamgov.ru/news/park-open')).toBeNull();
    // Открытие названо любым из оборотов, пара — в любом порядке и со «сроками» или «датами».
    expect(detectRoadRestriction('Парк открыл маршрут на перевал. Даты закрытия и открытия маршрута в зависимости от погоды')).toBeNull();
    expect(detectRoadRestriction('Маршрут на перевал открыт. Сроки закрытия и открытия маршрута зависят от снега')).toBeNull();
    expect(detectRoadRestriction('На Авачинский перевал можно на автомобиле. Сроки открытия и закрытия маршрута могут быть скорректированы')).toBeNull();
    // «не» — отдельным словом: «в сезоне открыли» — открытие, хотя слово кончается на «не».
    expect(detectRoadRestriction('В сезоне открыли маршрут на перевал. Сроки открытия и закрытия маршрута могут быть скорректированы')).toBeNull();
  });

  it('настоящее закрытие рядом со «сроками открытия и закрытия» и закрытие по часам — по-прежнему закрытие', () => {
    // Закрытие сегодня в том же тексте не прячется.
    expect(detectRoadRestriction('Проезд к Авачинскому перевалу закрыт. Сроки открытия и закрытия зимника зависят от погоды')?.severity).toBe(2);
    expect(classifyMchsItem('park-open-closed', 'Зимник закрыт', `${PARK_OPENING} Дорога на перевал закрыта до улучшения погоды.`,
      new Date().toISOString(), 'https://kamgov.ru/news/mixed')).toMatchObject({ alert_type: 'road_closure', severity: 2 });
    // Пара без «сроков» — закрытие по часам, а не сроки.
    expect(detectRoadRestriction('Движение на переправе на время работ: закрытие и открытие по часам')?.severity).toBe(2);
    // Новость об открытии с ограничением или с рассказом о прошлом закрытии — не чистое открытие:
    // пара остаётся, как на main. Лишнее предупреждение дешевле пропущенного закрытия.
    expect(detectRoadRestriction('Зимник открыли для легковых. Сроки открытия и закрытия зимника уточняются, движение ограничено для грузовиков')?.severity).toBe(2);
    expect(detectRoadRestriction(`${PARK_OPENING} В прошлом сезоне парк закрыл маршрут 20 апреля.`.toLowerCase())?.severity).toBe(2);
    // Слово вне словаря чистой новости оставляет пару, даже если само оно безобидно:
    // «объявят» — будущее, а будущее в той же новости бывает и «откроют после расчистки».
    expect(detectRoadRestriction('Парк открыл маршрут на перевал. Даты закрытия и открытия маршрута объявят дополнительно')?.severity).toBe(2);
  });

  // Проверка 10.12: парк ставит ту же цитату и в новости о ЗАКРЫТИИ, а слов
  // «невозможен», «закрывается», «прекращено», «запрещён» правила закрытия не
  // знают — такую новость ловило лишь слово «закрытия» из пары. Без названного
  // открытия пара не вырезается, и закрытие остаётся в ленте.
  const PARK_QUOTE = '«Маршрут открывается ежегодно, однако, сроки открытия и закрытия могут быть скорректированы '
    + 'в зависимости от погодных условий», — сказали в парке.';
  it.each([
    ['проезд временно невозможен', `Из-за сильной метели проезд по маршруту «На Авачинский перевал и экструзию Верблюд» временно невозможен. ${PARK_QUOTE}`],
    ['маршрут закрывается в конце сезона', `С 1 июня маршрут «На Авачинский перевал и экструзию Верблюд» для транспорта на шинах низкого давления закрывается. ${PARK_QUOTE}`],
    ['доступ запрещён', 'Доступ на Авачинский перевал временно запрещён. Сроки открытия и закрытия зимнего маршрута могут быть скорректированы.'],
    ['движение будет прекращено', 'С 20:00 движение по Авачинскому перевалу будет прекращено из-за метели. Сроки открытия и закрытия перевала зависят от погодных условий.'],
    ['парк закрыл маршрут', 'Природный парк «Вулканы Камчатки» закрыл маршрут на Авачинский перевал для колёсной техники. Сроки открытия и закрытия маршрута зависят от погоды'],
    ['маршрут ещё не открыт', 'Парк пока не открыл маршрут на перевал. Сроки открытия и закрытия маршрута зависят от снега'],
    ['маршрут не открыт', 'Маршрут на перевал пока не открыт. Сроки открытия и закрытия маршрута зависят от снега'],
    ['открытие в будущем', 'Парк откроет маршрут на перевал 15 декабря. Сроки открытия и закрытия маршрута могут измениться'],
    ['«будет открыт»', 'Маршрут на перевал будет открыт 15 декабря. Сроки открытия и закрытия маршрута могут измениться'],
    ['«не будет открыт»', 'Маршрут на перевал не будет открыт до весны. Сроки открытия и закрытия маршрута зависят от снега'],
    ['«открыл бы»', 'Парк открыл бы маршрут на перевал, но снег не лёг. Сроки открытия и закрытия маршрута зависят от снега'],
  ])('закрытие рядом с цитатой парка без открытия — закрытие: %s', (_name, text) => {
    expect(detectRoadRestriction(text.toLowerCase())?.severity).toBe(2);
    expect(classifyMchsItem('park-closing', text.slice(0, 60), text, new Date().toISOString(), 'https://kamgov.ru/news/park-closing'))
      .toMatchObject({ alert_type: 'road_closure', severity: 2 });
  });

  it.each([
    ['на перевале открыли пункт обогрева', 'На перевале открыли пункт обогрева. Сроки открытия и закрытия проезда через перевал зависят от погоды'],
    ['у дороги открыли стоянку', 'Рядом открыли новую стоянку у дороги на перевал. Сроки открытия и закрытия дороги зависят от погоды'],
    ['визит-центр у начала маршрута', 'Парк открыл визит-центр у начала маршрута на перевал. Сроки открытия и закрытия маршрута зависят от снега'],
    ['сезон охоты вдоль дороги', 'Открылся сезон охоты вдоль дороги на Мильково. Сроки открытия и закрытия дороги зависят от погоды'],
    ['«был открыт»', 'Маршрут на перевал был открыт до снегопада. Сроки открытия и закрытия маршрута зависят от погоды'],
    ['вопрос', 'Маршрут на перевал открыт? Сроки открытия и закрытия маршрута зависят от погоды'],
    ['открыли и снова закрыли', 'Утром парк открыл маршрут на перевал, днём его снова закрыли из-за метели. Сроки открытия и закрытия маршрута зависят от погоды'],
    ['открыли и вновь перекрыли', 'Трассу открыли в 8 утра, в 14 часов её вновь перекрыли. Сроки открытия и закрытия проезда по трассе зависят от погоды'],
    ['открыли и прекратили движение', 'Косу открыли для проезда, но движение вновь прекратили из-за нагона. Даты открытия и закрытия косы зависят от приливов'],
    ['открыт один, другой невозможен', 'Парк открыл маршрут на Авачинский перевал, а проезд на Мутновку невозможен. Сроки открытия и закрытия маршрутов зависят от погоды'],
    ['прошлое в той же фразе, закрытие сегодня', 'В прошлом году маршрут открыли в декабре, а в этом его закрыли до весны. Сроки открытия и закрытия маршрута зависят от снега'],
  ])('открыто другое или в том же тексте закрытие — пара остаётся, закрытие: %s', (_name, text) => {
    expect(detectRoadRestriction(text.toLowerCase())?.severity).toBe(2);
    expect(classifyMchsItem('open-and-close', text.slice(0, 60), text, new Date().toISOString(), 'https://kamgov.ru/news/open-and-close'))
      .toMatchObject({ alert_type: 'road_closure', severity: 2 });
  });

  it('каждое слово закрытия рядом с открытием оставляет пару в тексте', () => {
    for (const closing of [
      'вход на маршрут закрывается в 18:00', 'проезд к Мутновскому закроют вечером', 'проезд по косе приостановлен',
      'проезд на Мутновку запрещён', 'подъезд к Горелому недоступен', 'переправа через Камчатку не работает',
      'дорогу на Мутновку перекрыли', 'дорогу на Мутновку закрыли', 'движение на Мутновку прекращено',
    ]) {
      const text = `Парк открыл маршрут на перевал, ${closing}. Сроки открытия и закрытия маршрута зависят от погоды`;
      expect(detectRoadRestriction(text.toLowerCase())?.severity, closing).toBe(2);
    }
  });

  it('тексты без «сроков открытия и закрытия» судятся, как раньше: авиарейс, рекорд и маршрутка — не закрытие дороги', () => {
    for (const text of [
      'Авиакомпания «Аврора» закрыла маршрут Петропавловск-Камчатский — Магадан. Рейсы прекращаются с 1 января.',
      'Камчатский спортсмен перекрыл рекорд прохождения маршрута «Вулканы Камчатки» на 20 минут.',
      'В Елизове закрыли маршрутку № 102 до аэропорта: перевозчик отказался от рейсов.',
      'Парк не закрыл маршрут на Авачинский перевал, несмотря на снегопад: инспекторы расчищают подъезд.',
      'Сеть природных парков открыла новый маршрут на Авачинский перевал. Напомним, в апреле парк закрыл маршрут для колёсной техники.',
    ]) expect(detectRoadRestriction(text.toLowerCase()), text).toBeNull();
  });

  it('нейтральная новость не классифицируется как road_closure', () => {
    const event = classifyMchsItem(
      'news-2',
      'На Камчатке открыли новую экотропу',
      'Туристы смогут пройти по маршруту вдоль реки. Дорога к тропе благоустроена.',
      new Date().toISOString(),
      'https://kamgov.ru/news/2',
    );
    expect(event).toBeNull();
  });
});

/** Срок — от сегодня: записанная датой строка однажды прошла бы, и роут честно ответил бы 400. */
const IN_A_MONTH = new Date(Date.now() + 30 * 86_400_000).toISOString();

describe('POST /api/admin/external-alerts', () => {
  const VALID_BODY = {
    title: 'Вилючинский перевал: проезд по пропускам',
    description: 'Окна проезда 07-08, 13-14, 19-20',
    alertType: 'road_closure',
    severity: 1,
    affectedZones: ['avachinsky'],
    expiresAt: IN_A_MONTH,
    sourceUrl: 'https://www.ustoym.ru',
  };

  it('создаёт ручной алерт с manual-external_id', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 42 }] });

    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', VALID_BODY));
    expect(res.status).toBe(201);

    const [sql, params] = queryMock.mock.calls[0];
    expect(String(sql)).toContain('INSERT INTO external_alerts');
    expect(String(sql)).toContain('ON CONFLICT (external_id) DO NOTHING');
    expect(String((params as unknown[])[7])).toMatch(/^manual-/);
  });

  it('дубль external_id -> 409', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', VALID_BODY));
    expect(res.status).toBe(409);
  });

  it('expiresAt в прошлом -> 400', async () => {
    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', {
      ...VALID_BODY, expiresAt: '2020-01-01T00:00:00+00:00',
    }));
    expect(res.status).toBe(400);
  });

  it('не-админ не проходит', async () => {
    requireAdminMock.mockResolvedValue(NextResponse.json({ success: false }, { status: 403 }));

    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', VALID_BODY));
    expect(res.status).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/external-alerts — закрытие парка руками (29.10)', () => {
  const PARK_BODY = {
    title: 'Закрыты маршруты парков «Налычево» и «Ключевской»',
    description: 'Сводка Минтура 29.10',
    alertType: 'park_closure',
    severity: 2,
    affectedParks: ['nalychevo', 'klyuchevskoy'],
    expiresAt: IN_A_MONTH,
  };

  it('парки сверяются со справочником, зоны пустые, affected_parks уходит в строку', async () => {
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve(/FROM parks/.test(sql)
        ? { rows: [{ slug: 'nalychevo' }, { slug: 'klyuchevskoy' }] }
        : { rows: [{ id: 7 }] }));

    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', PARK_BODY));
    expect(res.status).toBe(201);
    const insert = queryMock.mock.calls.find(([sql]) => /INSERT INTO external_alerts/.test(String(sql)))!;
    const params = insert[1] as unknown[];
    expect(String(insert[0])).toContain('affected_parks');
    expect(params[0]).toBe('park_closure');
    expect(params[4]).toEqual([]);
    expect(params[10]).toEqual(['nalychevo', 'klyuchevskoy']);
  });

  it('парка нет в справочнике → 400 с именем парка, вставки нет', async () => {
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve(/FROM parks/.test(sql) ? { rows: [{ slug: 'nalychevo' }] } : { rows: [{ id: 7 }] }));

    const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', {
      ...PARK_BODY, affectedParks: ['nalychevo', 'narnia'],
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/narnia/);
    expect(queryMock.mock.calls.some(([sql]) => /INSERT INTO external_alerts/.test(String(sql)))).toBe(false);
  });

  it('закрытие парка без парков → 400; парки у дорожной тревоги → 400; дорожная без зон → 400', async () => {
    for (const body of [
      { ...PARK_BODY, affectedParks: [] },
      { ...VALID_BODY_ROAD, affectedParks: ['nalychevo'] },
      { ...VALID_BODY_ROAD, affectedZones: [] },
    ]) {
      const res = await postAlert(jsonReq('http://localhost/api/admin/external-alerts', 'POST', body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(queryMock.mock.calls.some(([sql]) => /INSERT INTO external_alerts/.test(String(sql)))).toBe(false);
  });
});

const VALID_BODY_ROAD = {
  title: 'Вилючинский перевал: проезд по пропускам',
  alertType: 'road_closure',
  severity: 1,
  affectedZones: ['avachinsky'],
  expiresAt: IN_A_MONTH,
};

describe('DELETE /api/admin/external-alerts/[id]', () => {
  it('гасит алерт (срок = «сейчас»), не удаляет строку', async () => {
    // Первые два запроса — отклонение сводки об открытии парка и открытия
    // маршрута (#4266): строка не они.
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 42 }] });

    const res = await deleteAlert(
      jsonReq('http://localhost/api/admin/external-alerts/42', 'DELETE'),
      { params: Promise.resolve({ id: '42' }) }
    );
    expect(res.status).toBe(200);

    const [sql] = queryMock.mock.calls[2];
    expect(String(sql)).toContain(`SET expires_at = ${UTC_WALL_NOW_SQL}`);
    expect(String(sql)).not.toContain('DELETE FROM');
    // Снято человеком — помечено (миграция 1394): истёкшее само закрытие парка
    // становится «статус не известен», а снятое админом — нет.
    expect(String(sql)).toMatch(/ended_by = 'admin'/);
  });

  it('сводку об открытии парка (рождается истёкшей) DELETE отклоняет, а не ищет живой', async () => {
    // Ревью 06.11: ложное открытие гасило закрытие, а DELETE брал только
    // живые строки. Возврат закрытий по журналу — на настоящем PostgreSQL
    // (tests/integration/alert-place-scope.pg.test.ts).
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: '77', parks: ['nalychevo'] }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await deleteAlert(
      jsonReq('http://localhost/api/admin/external-alerts/77', 'DELETE'),
      { params: Promise.resolve({ id: '77' }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { message: string };
    expect(body.message).toMatch(/^Сводка об открытии отклонена/);
    const [sql, params] = queryMock.mock.calls[0];
    expect(String(sql)).toMatch(/SET ended_by = 'admin'/);
    expect(String(sql)).toMatch(/alert_type = 'park_reopening'/);
    expect(params).toEqual(['77']);
    // Живую строку с этим id второй путь не искал.
    expect(queryMock.mock.calls.some(([s]) => /expires_at > /.test(String(s)) && /RETURNING id$/m.test(String(s)))).toBe(false);
  });

  it('открытие маршрута парка (рождается истёкшим, #4266) DELETE отклоняет, а не ищет живой', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '88', locations: ['c0000000-0000-4000-8000-000000000002'] }] });
    const res = await deleteAlert(
      jsonReq('http://localhost/api/admin/external-alerts/88', 'DELETE'),
      { params: Promise.resolve({ id: '88' }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { message: string };
    expect(body.message).toMatch(/^Открытие маршрута отклонено/);
    const [sql, params] = queryMock.mock.calls[1];
    expect(String(sql)).toMatch(/SET ended_by = 'admin'/);
    expect(params).toEqual(['88', 'park_route_opening']);
    expect(queryMock.mock.calls).toHaveLength(2);
  });

  it('отказ базы не глушится: 500 и SQLSTATE в логе', async () => {
    queryMock.mockRejectedValue(Object.assign(new Error('column "ended_by" does not exist'), { code: '42703' }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await deleteAlert(
      jsonReq('http://localhost/api/admin/external-alerts/42', 'DELETE'),
      { params: Promise.resolve({ id: '42' }) }
    );
    expect(res.status).toBe(500);
    expect(err.mock.calls.some((c) => c.includes('42703'))).toBe(true);
    err.mockRestore();
  });

  it('уже погашенный/несуществующий -> 404', async () => {
    queryMock.mockResolvedValue({ rows: [] });

    const res = await deleteAlert(
      jsonReq('http://localhost/api/admin/external-alerts/999', 'DELETE'),
      { params: Promise.resolve({ id: '999' }) }
    );
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/admin/places/[id]/status', () => {
  it('пишет alert_message через UPSERT в location_real_time_status', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: [{ ark_id: 'ark-1', name: 'Вачкажец' }] });
      if (sql.includes('INSERT INTO location_real_time_status')) {
        return Promise.resolve({ rows: [{ agent_route_id: 'ark-1', is_open: true, alert_message: 'Проезд закрыт' }] });
      }
      throw new Error('unexpected SQL: ' + sql);
    });

    const res = await patchPlaceStatus(
      jsonReq('http://localhost/api/admin/places/p-1/status', 'PATCH', {
        alertMessage: 'Проезд закрыт 20-27 июля, объезд через Сокоч',
        alertExpiresAt: '2026-07-27T18:00:00+12:00',
      }),
      { params: Promise.resolve({ id: 'p-1' }) }
    );
    expect(res.status).toBe(200);

    const [upsertSql] = queryMock.mock.calls.find(([sql]) => String(sql).includes('location_real_time_status'))!;
    expect(upsertSql).toContain('ON CONFLICT (agent_route_id) DO UPDATE');
    expect(upsertSql).toContain('alert_message');
  });

  it('место не найдено -> 404', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('FROM places')) return Promise.resolve({ rows: [] });
      throw new Error('unexpected SQL: ' + sql);
    });

    const res = await patchPlaceStatus(
      jsonReq('http://localhost/api/admin/places/nope/status', 'PATCH', { isOpen: false }),
      { params: Promise.resolve({ id: 'nope' }) }
    );
    expect(res.status).toBe(404);
  });

  it('пустое тело -> 400', async () => {
    const res = await patchPlaceStatus(
      jsonReq('http://localhost/api/admin/places/p-1/status', 'PATCH', {}),
      { params: Promise.resolve({ id: 'p-1' }) }
    );
    expect(res.status).toBe(400);
  });
});
