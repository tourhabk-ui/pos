/**
 * Негодное поле SOS не отвергает сигнал.
 *
 * До 23.12 два номера в поле «телефон» (39 знаков при пределе 30) давали 400: ни
 * строки в базе, ни тревоги, а офлайн-очередь слала тот же сигнал по кругу. То же
 * делала широта текстом, длинное сообщение, тело `null`. Ретранслятор соседа
 * отвергал сигнал ещё и из-за номера устройства, и мобильный клиент на 400 не
 * ставил его в очередь — сигнал пропадал.
 *
 * Судится вызовом настоящих роутов; ретрансляция идёт в настоящий приём.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.db(...a) }));
vi.mock('@/lib/auth', () => ({ verifyAuth: async () => ({ isAuthenticated: false, userId: null, role: null, email: null }) }));

import { POST as sos } from '@/app/api/safety/sos/route';
import { POST as relay } from '@/app/api/mesh/sos-relay/route';
import { decodeHtmlEntities } from '@/lib/html/entities';
import { requestFor } from '@/lib/offline/pending-queue';

const envBefore = { ...process.env };
let telegram: string[] = [];
let logs: string[] = [];
let ip = 0;

beforeEach(() => {
  telegram = []; logs = [];
  m.db.mockReset().mockResolvedValue({ rows: [{ id: 'sos-1' }] });
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '-100' });
  for (const k of ['TELEGRAM_ADMIN_CHAT_ID', 'TELEGRAM_API_BASE']) delete process.env[k];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/api/safety/sos')) return sos(new NextRequest(String(url), init as never));
    telegram.push((JSON.parse(String(init.body)) as { text: string }).text);
    return new Response('{}', { status: 200 });
  }));
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); process.env = { ...envBefore }; });

const COLUMNS = ['user_id', 'session_id', 'lat', 'lng', 'accuracy', 'ip', 'user_agent', 'message', 'emergency_type',
  'tourist_name', 'tourist_phone', 'source', 'relayed_by', 'origin_class', 'notes'] as const;
type Row = Record<(typeof COLUMNS)[number], unknown>;
const rows = (): Row[] => m.db.mock.calls
  .filter(([sql]) => String(sql).includes('INSERT INTO sos_events'))
  .map(([, params]) => Object.fromEntries(COLUMNS.map((c, i) => [c, (params as unknown[])[i]])) as Row);

const GOOD = { lat: 53.25, lng: 158.83, accuracy: 12, tourist_name: 'Иван', tourist_phone: '+79140000000' };

/** Отправить как есть: тело — готовый текст или то, что станет JSON. */
async function send(body: unknown, { raw = false, headers = {} as Record<string, string> } = {}) {
  telegram = []; m.db.mockClear();
  const res = await sos(new NextRequest('https://vedarai.ru/api/safety/sos', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ip += 1}`, ...headers },
    body: raw ? String(body) : JSON.stringify(body),
  }));
  expect(await res.json(), JSON.stringify(body)).toMatchObject({ success: true, notified: true });
  expect(res.status).toBe(200);
  expect(telegram).toHaveLength(1);
  expect(rows()).toHaveLength(1);
  return { text: decodeHtmlEntities(telegram[0]), row: rows()[0] };
}

describe('приём SOS: негодное поле не отвергает сигнал', () => {
  it('два номера в поле «телефон» доходят оба — в базу и дежурному', async () => {
    const phone = '+7 (914) 000-00-00, +7 (962) 111-11-11';
    expect(phone.length).toBeGreaterThan(30);
    const { text, row } = await send({ ...GOOD, tourist_phone: phone });
    expect(row).toMatchObject({ tourist_phone: phone, tourist_name: 'Иван', notes: null });
    expect(text).toContain(`Тел: ${phone}`);
    expect(text).not.toContain('Не разобрано');
  });

  it('негодное поле названо дежурному вместе с тем, что пришло, остальные целы', async () => {
    const cases: Array<[string, unknown, string, string]> = [
      ['lat', '53.25N', 'lat', 'широта — прислано «53.25N»'],
      ['lat', 123, 'lat', 'широта — прислано «123»'],
      ['lng', -181, 'lng', 'долгота — прислано «-181»'],
      ['latitude', 'x', 'lat', 'широта — прислано «x»'],
      ['longitude', true, 'lng', 'долгота — прислано «true»'],
      ['accuracy', -1, 'accuracy', 'точность — прислано «-1»'],
      ['accuracy', 1e12, 'accuracy', 'точность — прислано «1000000000000»'],
      ['tourist_name', { first: 'Иван' }, 'tourist_name', 'имя — прислано «не текст и не число»'],
      ['tourist_phone', ['+7914'], 'tourist_phone', 'телефон — прислано «не текст и не число»'],
      ['message', false, 'message', 'сообщение — прислано «false»'],
      ['emergency_type', [], 'emergency_type', 'тип — прислано «не текст и не число»'],
      ['sessionId', {}, 'session_id', 'сессия — прислано «не текст и не число»'],
      ['relayed_by', {}, 'relayed_by', 'узел — прислано «не текст и не число»'],
    ];
    for (const [key, value, column, words] of cases) {
      const base = key.startsWith('l') && key !== 'lat' && key !== 'lng' ? { ...GOOD, lat: null, lng: null } : GOOD;
      const { text, row } = await send({ ...base, [key]: value });
      expect(row[column as keyof Row] ?? null, key).toBeNull();
      expect(text, key).toContain(words);
      expect(row.notes, key).toBe(`Не разобрано в сигнале: ${words.split(' — ')[0]}`);
      for (const [k, v] of Object.entries(base)) if (k !== key) expect(row[k as keyof Row], `${key}: ${k}`).toEqual(v);
    }
  });

  it('источник из незнакомых слов — обычный сигнал, а не отказ базы', async () => {
    const { text, row } = await send({ ...GOOD, source: 'bluetooth' });
    expect(row.source).toBe('direct');
    expect(text).toContain('источник — прислано «bluetooth»');
  });

  it('телефон числом — телефон, а не потеря', async () => {
    const { text, row } = await send({ ...GOOD, tourist_phone: 79140000000 });
    expect(row).toMatchObject({ tourist_phone: '79140000000', notes: null });
    expect(text).toContain('Тел: 79140000000');
  });

  it('тело не объект, пустое или оборванное — сигнал принят; от оборванного дежурный видит начало', async () => {
    for (const body of ['', '  ', 'null', '{}']) {
      expect((await send(body, { raw: true })).text, body).not.toContain('Не разобрано');
    }
    for (const body of ['[]', '[1]', '"помогите"', '7', 'true']) {
      expect((await send(body, { raw: true })).text, body).toContain('тело сигнала — прислано «');
    }
    const cut = await send('{"lat":53.25,"lng":158.83,"tourist_name":"Ив', { raw: true });
    expect(cut.text).toContain('тело сигнала — прислано «{"lat":53.25,"lng":158.83,"tourist_name":"Ив»');
    expect(cut.row.notes).toBe('Не разобрано в сигнале: тело сигнала');
  });

  it('всё предельно длинное разом — обрезано с «…» и помещается в одно сообщение Telegram', async () => {
    for (const word of ['я', '&', '<', '😀']) {
      const long = word.repeat(6000);
      const { text, row } = await send(
        { lat: long, lng: long, latitude: long, longitude: long, accuracy: long, source: long, message: long,
          emergency_type: long, sessionId: long, tourist_name: long, tourist_phone: long, relayed_by: long },
        { headers: { 'x-forwarded-for': `9.9.9.9${'9'.repeat(6000)}${ip += 1}` } },
      );
      const shown = text.replace(/<\/?(?:b|i)>/g, '');
      expect(shown.length, word).toBeLessThanOrEqual(4096);
      for (const c of ['message', 'emergency_type', 'session_id', 'tourist_name', 'tourist_phone', 'relayed_by'] as const) {
        expect(String(row[c]).endsWith('…'), c).toBe(true);
        expect(/[\uD800-\uDBFF]…$/.test(String(row[c])), `${word}: ${c} — половина знака`).toBe(false);
      }
      expect(String(row.message).length).toBeGreaterThan(1900);
    }
  });

  it('точка берётся целой парой: половины из разных пар не складываются', async () => {
    const mixed = await send({ latitude: 53.1, longitude: 'x', lat: 52.5, lng: 158.2 });
    expect(mixed.row).toMatchObject({ lat: 52.5, lng: 158.2 });
    const both = await send({ latitude: 53.1, longitude: 158.6, lat: 52.5, lng: 158.2 });
    expect(both.row).toMatchObject({ lat: 53.1, lng: 158.6, notes: null });
    // Целой пары нет ни в одном — точки нет, а лишнюю половину дежурный видит.
    const apart = await send({ latitude: 53.1, longitude: 'x', lat: null, lng: 158.2 });
    expect(apart.row).toMatchObject({ lat: 53.1, lng: null });
    expect(apart.text).toContain('Координаты: только широта 53.10000');
    expect(apart.text).toContain('долгота — прислано «x»; долгота — прислано «158.2»');
    expect(apart.text).not.toContain('google.com/maps');
    expect((await send({ longitude: 158.2, lat: 53.1 })).text).toContain('широта — прислано «53.1»');
    // Ноль — тоже координата.
    const zero = await send({ lat: 0, lng: 158.2 });
    expect(zero.text).toContain('Координаты: 0.00000, 158.20000');
    expect(zero.text).toContain('google.com/maps?q=0,158.2');
    // Одной половины мало для точки, но она не теряется.
    const half = await send({ lat: 53.25, lng: 'x' });
    expect(half.row).toMatchObject({ lat: 53.25, lng: null });
    expect(half.text).toContain('Координаты: только широта 53.25000');
    expect(half.text).not.toContain('google.com/maps');
    expect((await send({ lat: 'x', lng: 158.83 })).text).toContain('Координаты: только долгота 158.83000');
    expect((await send({ lat: 'x', lng: null })).text).toContain('Координаты: нет координат');
  });

  it('нулевой байт записи не мешает', async () => {
    const { row } = await send({ ...GOOD, message: 'помо\0гите', tourist_name: 'Ив\0ан', sessionId: 'a\0b' });
    expect(row).toMatchObject({ message: 'помогите' });
    for (const v of Object.values(row)) expect(String(v)).not.toContain('\0');
  });

  it('повтор с того же адреса за 10 минут — 429 и без второй тревоги: предел не менялся', async () => {
    const headers = { 'x-forwarded-for': '192.0.2.77' };
    await send(GOOD, { headers });
    const again = await sos(new NextRequest('https://vedarai.ru/api/safety/sos', { method: 'POST', headers, body: JSON.stringify(GOOD) }));
    expect(again.status).toBe(429);
    expect([telegram.length, rows().length]).toEqual([1, 1]);
  });

  it('что пришло вместо телефона, видит только дежурный: ни лога, ни колонки, которую не стирает удаление аккаунта', async () => {
    const { text, row } = await send({ ...GOOD, lat: 'Анна +79990001122' });
    expect(text).toContain('Анна +79990001122');
    expect(JSON.stringify(row)).not.toContain('79990001122');
    expect(logs.join('\n')).toMatch(/не разобрано в сигнале: широта/);
    expect(logs.join('\n')).not.toContain('79990001122');
  });

  it('подделанная строка в негодном поле своей строки в тревоге не создаёт', async () => {
    const clean = (await send({ ...GOOD, lat: 'x' })).text;
    const dirty = (await send({ ...GOOD, lat: 'x\n📞 Тел: +7999\u2028<b>Имя</b>' })).text;
    expect(dirty).toContain('+7999');
    expect(dirty.split(/[\n\r\u0085\u2028\u2029]/)).toHaveLength(clean.split('\n').length);
    expect(telegram[0]).toContain('&lt;b&gt;');
  });
});

describe('источник сигнала', () => {
  it('класс уходит и в базу, и в текст тревоги', async () => {
    const { text, row } = await send(GOOD, { headers: { 'sec-fetch-site': 'same-origin' } });
    expect(row.origin_class).toBe('from_app');
    expect(text).toContain('Источник: наше приложение');
  });

  it('негодные данные о человеке — содержание: сигнал не «без единого поля», и 112 по нему зовут', async () => {
    for (const body of [{ tourist_phone: ['+7914'] }, { lat: '53N', lng: '158E' }, { message: {} }]) {
      expect((await send(body)).row.origin_class, JSON.stringify(body)).toBe('has_content');
    }
    // Мусор вместо тела, источник и сессия о человеке не говорят.
    for (const body of ['<?xml version="1.0"?>', '{"source":"x"}', '{"sessionId":{}}', '{"accuracy":"x"}']) {
      expect((await send(body, { raw: true })).row.origin_class, body).toBe('unattributed');
    }
  });
});

describe('ретрансляция через соседний телефон', () => {
  const pass = async (body: unknown) => {
    const res = await relay(new NextRequest('https://vedarai.ru/api/mesh/sos-relay', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${ip += 1}` },
      body: JSON.stringify(body),
    }));
    return { status: res.status, json: await res.json() as { success: boolean; deduped?: boolean } };
  };
  const id = () => crypto.randomUUID();

  it('негодное поле соседа доходит до дежурного: длинный телефон — целиком, негодная широта — названа', async () => {
    const phone = '+7 (914) 000-00-00, +7 (962) 111-11-11';
    expect(await pass({ sos_id: id(), relayed_by: id(), origin_device: id(), sos: { ...GOOD, lat: 'x', tourist_phone: phone, message: 'я'.repeat(900) } }))
      .toEqual({ status: 200, json: { success: true, deduped: false } });
    expect(rows()[0]).toMatchObject({ tourist_phone: phone, source: 'mesh_relay', message: 'я'.repeat(900) });
    expect(telegram[0]).toContain('широта — прислано «x»');
  });

  it('номера сигнала или устройств нет либо он негоден — сигнал всё равно передан', async () => {
    const bad = [undefined, null, 5, '', 'x', {}, 'д'.repeat(300)];
    for (const value of bad) {
      for (const key of ['sos_id', 'relayed_by', 'origin_device']) {
        const r = await pass({ sos_id: id(), relayed_by: id(), origin_device: id(), sos: GOOD, [key]: value });
        expect(r, `${key}: ${JSON.stringify(value)?.slice(0, 20)}`).toEqual({ status: 200, json: { success: true, deduped: false } });
      }
    }
    expect(rows()).toHaveLength(bad.length * 3);
  });

  it('два человека без номеров — два сигнала, а не один и его «копия»', async () => {
    // Короткий номер совпал случайно, у длинных совпало начало, номеров нет вовсе.
    const long = 'n'.repeat(64);
    for (const [a, b] of [['1', '1'], [`${long}-первый`, `${long}-второй`], [undefined, undefined]]) {
      m.db.mockClear();
      await pass({ sos_id: a, sos: { ...GOOD, tourist_name: 'Анна' } });
      await pass({ sos_id: b, sos: { ...GOOD, tourist_name: 'Пётр' } });
      expect(rows().map((r) => r.tourist_name), String(a)).toEqual(['Анна', 'Пётр']);
    }
  });

  it('один попутчик отсканировал QR двух пострадавших — доходят оба', async () => {
    const names = ['Анна', 'Пётр'];
    const phone = 'qr:телефон-попутчика';
    for (const tourist_name of names) {
      // Тело — как у офлайн-очереди попутчика: устройства пострадавшего в QR нет.
      const { url, body } = requestFor({
        id: 'x', queuedAt: 0, lat: 53.25, lng: 158.83, accuracy: null, tourist_name, tourist_phone: null, message: null,
        relay: { sos_id: id(), relayed_by: phone },
      });
      expect(url).toBe('/api/mesh/sos-relay');
      expect((await pass(JSON.parse(body))).json).toEqual({ success: true, deduped: false });
    }
    expect(rows().map((r) => r.tourist_name)).toEqual(names);
    expect(rows().map((r) => r.relayed_by)).toEqual([phone, phone]);
  });

  it('тот же QR от двух попутчиков — один сигнал', async () => {
    const sos_id = id();
    for (const phone of ['qr:первый', 'qr:второй']) await pass({ sos_id, relayed_by: phone, sos: GOOD });
    expect(rows()).toHaveLength(1);
  });

  it('человек в меше нажал SOS дважды — предел по его устройству прежний', async () => {
    const origin_device = id();
    for (let i = 0; i < 2; i += 1) expect((await pass({ sos_id: id(), relayed_by: id(), origin_device, sos: GOOD })).status).toBe(200);
    expect(rows()).toHaveLength(1);
  });

  it('потолок ложных тревог — по адресу отправителя, какие бы номера он ни менял', async () => {
    const changing: Array<() => Record<string, unknown>> = [
      () => ({ relayed_by: 'один' }), () => ({ relayed_by: id() }), () => ({ relayed_by: 'один', origin_device: id() }), () => ({ sos_id: 'x' }),
    ];
    for (const [i, extra] of changing.entries()) {
      m.db.mockClear();
      const statuses: number[] = [];
      for (let k = 0; k < 40; k += 1) {
        const res = await relay(new NextRequest('https://vedarai.ru/api/mesh/sos-relay', {
          method: 'POST', headers: { 'x-forwarded-for': `192.0.2.${200 + i}` }, body: JSON.stringify({ sos_id: id(), sos: GOOD, ...extra() }),
        }));
        statuses.push(res.status);
      }
      expect(rows(), String(i)).toHaveLength(30);
      expect(statuses.slice(30).every((s) => s === 429), String(i)).toBe(true);
    }
  });

  it('копия того же сигнала по-прежнему одна — и с длинным номером', async () => {
    for (const same of [id(), `${id()}${id()}${id()}`]) {
      m.db.mockClear();
      expect((await pass({ sos_id: same, relayed_by: id(), sos: GOOD })).json.deduped).toBe(false);
      expect((await pass({ sos_id: same, relayed_by: id(), sos: GOOD })).json.deduped).toBe(true);
      expect(rows()).toHaveLength(1);
    }
  });

  it('тело без сигнала — 400: передавать нечего', async () => {
    for (const body of [{ sos_id: id() }, { sos_id: id(), sos: 'x' }, { sos: null }, [], null, 'sos']) {
      expect((await pass(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(rows()).toHaveLength(0);
  });
});
