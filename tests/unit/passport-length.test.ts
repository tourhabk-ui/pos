// @vitest-environment node
/**
 * Длина маршрута по паспорту против карточки (слово владельца 28.12 «проверим
 * все паспорта и маршруты в таком случае»). Куски текста — из распознанных
 * паспортов visitkamchatka.ru (проба probe-url 1043), не придуманы.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import { judgeCardLength, readPassportFacts, readPassportLength } from '@/lib/routes/passport-length';
import { GET } from '@/app/api/cron/passport-length-census/route';
import { MANUAL_ENDPOINTS } from '@/lib/agents/cron-schedulers';

const FOOT = 'Радиальный маршрут – путь следования, начало и окончание которого происходят в одном географическом пункте пребывания. Километраж при прохождении радиальных маршрутов учитывается только от начала маршрута и до его крайней точки, обратный путь в километраж не входит.';
const TOPOLOVOE = `| 1.3 | Тип маршрута^{2} | Радиальный |\n| 1.4 | Протяженность маршрута | 8 - 14 км |\n\n${FOOT}`;
const BER = `| 1.3 | Тип маршрута^{2} | Линейный |\n| 1.4 | Протяженность маршрута | 170 км |\n\n${FOOT}`;
const PIONER = '| 1.5 | Тип маршрута^{2} | радиальный |\n| 1.8 | Протяженность маршрута (географические координаты) | 12 км (в обе стороны) |';
const LIMAN = 'Характер маршрута: радиальный.\nПротяжённость маршрута: 18 км (9 км в одну сторону).';
const ZAMOK = '| 1.5 | Протяженность маршрута | 12,5 км (в одну сторону) |';

describe('что говорит паспорт', () => {
  it('сноска бланка: у радиального маршрута число — путь туда', () => {
    expect(readPassportLength(TOPOLOVOE)).toMatchObject({ oneWayKm: [8, 14], totalKm: [], sideFrom: 'footnote' });
  });
  it('та же сноска у линейного маршрута ничего не меняет: пути назад нет', () => {
    expect(readPassportLength(BER)).toMatchObject({ oneWayKm: [], plainKm: [170], sideFrom: null });
  });
  it('сторона в самой строке длины', () => {
    expect(readPassportLength(PIONER)).toMatchObject({ totalKm: [12], oneWayKm: [], sideFrom: 'row' });
    expect(readPassportLength(LIMAN)).toMatchObject({ totalKm: [18], oneWayKm: [9], sideFrom: 'row' });
    expect(readPassportLength(ZAMOK)).toMatchObject({ oneWayKm: [12.5], sideFrom: 'row' });
  });
  it('метры — не километры, диапазон — обе границы', () => {
    expect(readPassportLength('| 4 | Протяженность маршрута координаты по Google карте | 50 метров |').plainKm).toEqual([0.05]);
    expect(readPassportLength('**Протяженность радиальных маршрутов:** от 5 до 12 км.').plainKm).toEqual([5, 12]);
  });
  it('числа в строке нет или строки нет — длина не прочитана, а не ноль', () => {
    for (const md of ['| 1.8 | Протяженность маршрута (географические координаты) | км (в одну сторону) |', 'Текст без длины']) {
      expect(judgeCardLength(readPassportLength(md), 5, null)).toBe('unreadable');
    }
  });
});

describe('сезон, время и вид — строкой паспорта', () => {
  it('бланк-таблица и бланк заповедника', () => {
    expect(readPassportFacts([
      '| 1.2 | Сезонность^{1} | Время года | Зима-весна |', '| 1.3 | Тип маршрута^{2} | Радиальный |',
      '| 1.5 | Предполагаемое время прохождения маршрута | Часов | 3-4 (на снегоходе) |',
      '| 1.6 | Способ передвижения на маршруте | На снегоходе, на лыжах |',
    ].join('\n'))).toEqual({ type: 'Радиальный', season: 'Время года Зима-весна', time: 'Часов 3-4 (на снегоходе)', mode: 'На снегоходе, на лыжах' });
    expect(readPassportFacts('**Характер маршрута:** линейный.\n**Продолжительность маршрута:** 3 дня, 2 ночи;\n- маршрут действует с июля по сентябрь;'))
      .toEqual({ type: 'линейный.', season: 'с июля по сентябрь;', time: '3 дня, 2 ночи;', mode: null });
  });
});

describe('приговор карточке', () => {
  const p = (md: string) => readPassportLength(md);
  it('путь туда без пометки читается как вся дорога', () => {
    expect(judgeCardLength(p(TOPOLOVOE), 14, null)).toBe('side_missing');
    expect(judgeCardLength(p(LIMAN), 9, null)).toBe('side_missing');
    expect(judgeCardLength(p(TOPOLOVOE), 14, 'в одну сторону')).toBe('ok');
  });
  it('пометка спорит с паспортом', () => {
    expect(judgeCardLength(p(TOPOLOVOE), 14, 'в обе стороны')).toBe('side_wrong');
    expect(judgeCardLength(p(PIONER), 12, 'в одну сторону')).toBe('side_wrong');
  });
  it('на карточке посчитан полный путь — верно', () => {
    expect(judgeCardLength(p(LIMAN), 18, null)).toBe('ok');
    expect(judgeCardLength(p(ZAMOK), 25, 'в обе стороны')).toBe('ok');
  });
  it('обе стороны в одной строке — судит человек, а не «сошлось»', () => {
    const kuth = p('Характер маршрута: радиальный.\nПротяженность маршрута: 8 км (водная часть); 7 км пешая часть - в одну сторону. 30 км в две стороны.');
    for (const km of [7, 8, 30]) expect(judgeCardLength(kuth, km, null)).toBe('side_unclear');
    expect(judgeCardLength(kuth, null, null)).toBe('card_empty');
  });
  it('другое число и пустая карточка — разные исходы', () => {
    expect(judgeCardLength(p(BER), 60, null)).toBe('length_differs');
    expect(judgeCardLength(p(BER), null, null)).toBe('card_empty');
  });
});

describe('перепись', () => {
  const row = (o: Record<string, unknown>) => ({
    route_id: 'r', slug: 's', title: 'Т', distance_km: '14.00', distance_note: null, duration_hours: '4.00',
    season: 'winter', route_type: null, description: 'Путь идёт долиной. До озера 14 км.', pdf_url: 'https://visitkamchatka.ru/a.pdf', markdown: TOPOLOVOE, ...o,
  });
  const call = (secret: string) => GET(new NextRequest('https://vedarai.ru/api/cron/passport-length-census', {
    headers: { authorization: `Bearer ${secret}` },
  }));
  beforeEach(() => { vi.stubEnv('CRON_SECRET', 'sekret-1604'); query.mockReset(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('спорные — первыми, нераспознанный паспорт назван непроверенным, а не «сошлось»', async () => {
    query.mockResolvedValue({ rows: [
      row({ slug: 'ok', distance_note: 'в одну сторону' }),
      row({ slug: 'spor' }),
      row({ slug: 'ne-prochitan', markdown: null }),
      row({ slug: 'bez-pasporta', markdown: null, pdf_url: null }),
    ] });
    const body = await (await call('sekret-1604')).json();
    expect(body.items.map((i: { slug: string }) => i.slug)).toEqual(['spor', 'ok']);
    expect(body.by_verdict).toMatchObject({ ok: 1, side_missing: 1, length_differs: 0 });
    expect(body.items[0]).toMatchObject({ card: { km: 14, season: 'winter', type: null }, passport: { type: 'Радиальный', season: null } });
    expect(body.items[0].text_km).toEqual(['До озера 14 км.']);
    expect(body).toMatchObject({ routes_total: 4, passports_read: 2, not_read_total: 1, no_passport_total: 1 });
    expect(body.not_read[0].slug).toBe('ne-prochitan');
  });
  it('без ключа — 401 и ни одного запроса; отказ базы — 500, а не пустой список', async () => {
    expect((await call('chuzhoy')).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockRejectedValue(Object.assign(new Error('нет колонки'), { code: '42703' }));
    const res = await call('sekret-1604');
    expect(res.status).toBe(500);
    expect((await res.json()).items).toBeUndefined();
    expect(log.mock.calls[0]).toContain('42703');
  });
  it('объявлена ручной и только читающей', () => {
    expect(MANUAL_ENDPOINTS['passport-length-census']?.writes).toBe(false);
  });
});

describe('миграция 1604', () => {
  const sql = readFileSync(join(process.cwd(), 'migrations/1604_passport_one_way_length.sql'), 'utf-8');
  it('ставит сторону только там, где число паспортное, а пометки нет', () => {
    expect(sql).toMatch(/kr\.distance_km = w\.km\s+AND COALESCE\(btrim\(kr\.distance_note\), ''\) = ''/);
    expect(sql).not.toMatch(/SET distance_km/);
  });
  it('кольцевые Красная сопка и Крокур не тронуты: их бланк спорит сам с собой', () => {
    expect(sql).not.toMatch(/05f7588b|01b58c2e/);
  });
});
