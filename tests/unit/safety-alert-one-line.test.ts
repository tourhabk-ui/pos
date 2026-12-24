/**
 * Тревога SOS и контроля выхода: чужая строка телефона в неё не вписывается.
 *
 * Дежурный и контакт читают тревогу построчно и звонят по номеру из неё. Имя,
 * телефон, название маршрута и сообщение приходят из открытых форм, и перенос
 * строки внутри значения дописывал бы свою строку «📞 Тел: +7999…» или
 * «Экстренный контакт: …» — позвонили бы не туда (ревью безопасности #4495).
 *
 * Судится вызовом: одна и та же тревога собирается с честными значениями и с
 * подделанными. Строк в ней должно быть поровну: значение не добавляет своей.
 * Записи контроля подделаны прямо в базе — так лежат сделанные до правила.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  db: vi.fn(), pool: vi.fn(), pd: vi.fn(), tg: vi.fn(), mail: vi.fn(), dm: vi.fn(),
}));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.db(...a) }));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: (...a: unknown[]) => m.pool(...a),
    connect: async () => ({ query: (...a: unknown[]) => m.pool(...a), release: () => undefined }),
  },
}));
vi.mock('@/lib/auth', () => ({ verifyAuth: async () => ({ isAuthenticated: false, userId: null, role: null, email: null }) }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (p: unknown) => m.pd(p) }));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: async () => ({ ok: true }) }));
vi.mock('@/lib/notifications/telegram', () => ({ telegramService: { sendMessage: (p: unknown) => m.tg(p) } }));
vi.mock('@/lib/notifications/max-channel', () => ({ maxSendDm: (...a: unknown[]) => m.dm(...a) }));
vi.mock('@/lib/email', () => ({ sendEmail: (p: unknown) => m.mail(p) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));
vi.mock('@/lib/agents/cron-lease', () => ({
  claimCronWindow: vi.fn(async () => 'claimed'), shouldRun: () => true, leaseSkipBody: () => ({}),
}));

import { POST as sos } from '@/app/api/safety/sos/route';
import { POST as relay } from '@/app/api/mesh/sos-relay/route';
import { POST as register } from '@/app/api/safety/register/route';
import { GET as watchdog } from '@/app/api/cron/checkin-watchdog/route';
import { announceClosure, createTripWatch, extendTripWatch, markTripWatchAlive } from '@/lib/safety/trip-watch';

const BREAKS = ['\n', '\r\n', '\u2028', '\u2029', '\u0085'];
const FORGED = BREAKS.map((br) => `${br}📞 Тел: +7999${br}Экстренный контакт: Ложный (+7999)`).join('') + '\u202E';
/** Честное значение либо оно же с дописанными строками. */
type Fill = (word: string) => string;
const honest: Fill = (word) => word;
const forged: Fill = (word) => `${word}${FORGED}`;
/** Короткая подделка одним видом переноса — под пределы длины полей SOS. */
const forgedBy = (br: string): Fill => (word) => `${word}${br}📞 Тел: +7999\u202E`;

const lines = (t: string) => t.split(/[\n\r\u0085\u2028\u2029]/);
/** Сообщения с подделкой построчно начинаются так же, как честные, и своих строк не имеют. */
function sameShape(clean: string[], dirty: string[]) {
  expect(clean.length, 'честной тревоги нет — сравнивать не с чем').toBeGreaterThan(0);
  expect(dirty).toHaveLength(clean.length);
  clean.forEach((text, i) => {
    expect(dirty[i]).toContain('+7999');
    expect(dirty[i]).not.toContain('\u202E');
    expect(lines(dirty[i]), dirty[i]).toHaveLength(lines(text).length);
  });
}

const envBefore = { ...process.env };
let telegram: Array<{ text: string; parse_mode?: string }> = [];
beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.pd.mockResolvedValue({ channel: 'max', delivered: true, reason: '' });
  m.tg.mockResolvedValue({ success: true });
  m.dm.mockResolvedValue({ ok: true });
  m.mail.mockResolvedValue({ success: true });
  telegram = [];
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '-100', CRON_SECRET: 'cron-test' });
  for (const k of ['TELEGRAM_ADMIN_CHAT_ID', 'TELEGRAM_API_BASE', 'TRIP_WATCH_DUTY_PHONE']) delete process.env[k];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); process.env = { ...envBefore }; });

let ip = 0;
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(`https://vedarai.ru${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ip += 1}`, ...headers }, body: JSON.stringify(body),
});

describe('SOS', () => {
  function stubTelegram(status = 200) {
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { text: string; parse_mode?: string };
      telegram.push(body);
      return new Response('{}', { status: body.parse_mode ? status : 200 });
    }));
  }
  const signal = (x: Fill) => ({
    lat: 53.25, lng: 158.83, tourist_name: x('Иван'), tourist_phone: x('+7914'), emergency_type: x('травма'),
    message: x('помогите'), source: 'mesh_relay', relayed_by: x('узел'),
  });
  const alert = async (x: Fill, status?: number) => {
    telegram = []; stubTelegram(status);
    m.db.mockResolvedValue({ rows: [{ id: 'sos-1' }] });
    const res = await sos(post('/api/safety/sos', signal(x), { 'sec-fetch-site': 'none' }));
    expect(await res.json()).toMatchObject({ success: true, notified: true });
    return telegram.map((t) => t.text);
  };

  for (const br of BREAKS) {
    it(`имя, телефон, тип, сообщение и узел своей строки в тревогу не дописывают: ${JSON.stringify(br)}`, async () => {
      sameShape(await alert(honest), await alert(forgedBy(br)));
      // И в повторе без разметки, когда Telegram её не принял.
      const [clean, dirty] = [await alert(honest, 400), await alert(forgedBy(br), 400)];
      expect(clean).toHaveLength(2);
      sameShape(clean, dirty);
    });
  }

  it('в базе имя, телефон, тип и узел — одной строкой, а сообщение — как написал человек', async () => {
    const x = forgedBy('\n');
    await alert(x);
    const params = m.db.mock.calls[0][1] as unknown[];
    const strings = params.filter((p): p is string => typeof p === 'string' && p !== x('помогите'));
    expect(params).toContain(x('помогите'));
    for (const word of ['Иван', '+7914', 'травма', 'узел']) expect(strings.some((s) => s.startsWith(word)), word).toBe(true);
    for (const s of strings) expect(lines(s), s).toHaveLength(1);
  });

  it('сигнал из-за такого имени не отвергается: пустое после приведения — «не указано»', async () => {
    stubTelegram();
    m.db.mockResolvedValue({ rows: [{ id: 'sos-2' }] });
    const res = await sos(post('/api/safety/sos', { tourist_name: '\n\u202E', tourist_phone: '\r\n', emergency_type: '\n' }));
    expect(res.status).toBe(200);
    expect(telegram[0].text).toContain('Имя: не указано');
    expect(telegram[0].text).toContain('Тел: не указан');
    expect(telegram[0].text).toContain('Тип: не указан');
  });

  it('через соседний телефон — то же: тревога из ретрансляции своих строк не получает', async () => {
    const relayed = async (x: Fill) => {
      telegram = [];
      m.db.mockResolvedValue({ rows: [{ id: 'sos-3' }] });
      vi.stubGlobal('fetch', vi.fn(async (u: string, init: RequestInit) => {
        if (String(u).endsWith('/api/safety/sos')) return sos(new NextRequest(String(u), init as never));
        telegram.push(JSON.parse(String(init.body)) as { text: string });
        return new Response('{}');
      }));
      const { source: _s, relayed_by, ...fields } = signal(x);
      const res = await relay(post('/api/mesh/sos-relay', { sos_id: crypto.randomUUID(), relayed_by, origin_device: crypto.randomUUID(), sos: fields }));
      expect(res.status).toBe(200);
      return telegram.map((t) => t.text);
    };
    for (const br of BREAKS) sameShape(await relayed(honest), await relayed(forgedBy(br)));
  });
});

describe('регистрация контроля', () => {
  const day = (n: number) => new Date(Date.now() + 12 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
  const saved = () => (m.pool.mock.calls.find(([sql]) => /INSERT INTO route_registrations/.test(String(sql)))?.[1] ?? []) as unknown[];

  it('форма: названия, имена и телефоны ложатся в базу одной строкой, описание остаётся текстом', async () => {
    m.pool.mockImplementation(async (sql: string) => ({ rows: /INSERT INTO route_registrations/.test(sql) ? [{ id: '00000000-0000-4000-8000-000000000001' }] : [] }));
    const phone = '+7914\n+7999';
    const res = await register(post('/api/safety/register', {
      route_name: `Авачинский\nТел: +7999`, route_description: 'день 1\nдень 2', region: 'Край\u2028Тел: +7999', start_date: day(1), end_date: day(2), group_size: 2,
      group_members: [{ name: 'Второй\nТел: +7999', phone }], leader_name: 'Иван\nТел: +7999', leader_phone: phone,
      emergency_contact_name: 'Марина\r\nТел: +7999', emergency_contact_phone: phone, emergency_contact_relation: 'сестра\nТел: +7999',
      emergency_contact_consent: true, accepted_disclaimer: true,
    }));
    expect(res.status, await res.clone().text()).toBe(200);
    const params = saved();
    for (const clean of ['Авачинский Тел: +7999', 'Край Тел: +7999', 'Иван Тел: +7999', '+7914 +7999', 'Марина Тел: +7999', 'сестра Тел: +7999', 'день 1\nдень 2']) expect(params).toContain(clean);
    expect(JSON.parse(String(params.find((p) => typeof p === 'string' && p.startsWith('[{'))))).toEqual([{ name: 'Второй Тел: +7999', phone: '+7914 +7999' }]);
  });

  it('имя из одних переносов — отказ с причиной, а не контроль без имени', async () => {
    const res = await register(post('/api/safety/register', {
      route_name: 'Авачинский', start_date: day(1), end_date: day(2), group_size: 1, leader_name: '\n\u202E', leader_phone: '+79140000000',
      emergency_contact_name: 'Марина', emergency_contact_phone: '+79140000001', accepted_disclaimer: true,
    }));
    expect(res.status).toBe(400);
    expect(saved()).toEqual([]);
  });

  it('чат пишет тем же списком: имя из профиля MAX — одной строкой', async () => {
    m.pool.mockResolvedValue({ rows: [{ id: 'x' }] });
    await createTripWatch({
      source: 'max', userId: null, routeName: forged('Мост'), routeDescription: null, startDate: day(0), endDate: day(0), expectedReturnAt: null,
      region: forged('Край'), groupSize: 1, groupMembers: null, leaderName: forged('Иван'), leaderPhone: forged('+7914'), leaderEmail: null,
      contactName: forged('Марина'), contactPhone: forged('+7915'), contactRelation: forged('сестра'), contactTelegramChatId: null, contactEmail: null,
      contactConsent: false, touristChat: { channel: 'max', chatId: 5 },
    });
    const strings = saved().filter((p): p is string => typeof p === 'string');
    for (const word of ['Мост', 'Край', 'Иван', '+7914', 'Марина', '+7915', 'сестра']) expect(strings.some((s) => s.startsWith(word)), word).toBe(true);
    for (const s of strings) expect(lines(s), s).toHaveLength(1);
  });
});

describe('тревога контроля по записи, сделанной до правила', () => {
  const HOUR = 3_600_000;
  const row = (x: Fill, overdueH: number, over: Record<string, unknown> = {}) => ({
    id: '00000000-0000-4000-8000-000000000001', route_name: x('Авачинский'), start_date: new Date(), end_date: new Date(),
    expected_return_at: new Date(Date.now() - overdueH * HOUR), trip_kind: 'day', checkin_confirmed_at: null, mchs_informed_at: null,
    last_position_lat: null, last_position_lng: null, last_position_source: null, last_position_at: null, group_size: 2,
    leader_name: x('Иван'), leader_phone: x('+7914'), emergency_contact_name: x('Марина'), emergency_contact_phone: x('+7915'),
    emergency_contact_telegram_chat_id: null, emergency_contact_email: null, source: 'form', tourist_chat_channel: null, tourist_chat_id: null, sent_steps: [], ...over,
  });
  const run = async (x: Fill, overdueH: number, over?: Record<string, unknown>) => {
    for (const f of [m.pd, m.tg, m.mail, m.dm]) f.mockClear();
    m.db.mockImplementation(async (sql: string) => ({ rows: /FROM route_registrations r\b/.test(sql) ? [row(x, overdueH, over)] : [] }));
    const res = await watchdog(new Request('https://vedarai.ru/api/cron/checkin-watchdog', { headers: { authorization: 'Bearer cron-test' } }));
    expect(await res.json()).toMatchObject({ success: true, processed: 1 });
    return {
      duty: m.pd.mock.calls.map(([p]) => (p as { text: string }).text), contact: m.tg.mock.calls.map(([p]) => (p as { text: string }).text),
      mail: m.mail.mock.calls.map(([p]) => p as { subject: string; text: string }), tourist: m.dm.mock.calls.map(([, text]) => String(text)),
    };
  };

  for (const [name, overdue] of [['напоминание', 1.5], ['жёсткая ступень', 3.5], ['МЧС', 24]] as const) {
    it(`${name}: дежурному`, async () => {
      sameShape((await run(honest, overdue)).duty, (await run(forged, overdue)).duty);
    });
  }

  it('контакту — в Telegram и письмом; тема письма — одной строкой', async () => {
    const to = { emergency_contact_telegram_chat_id: '7', emergency_contact_email: 'c@example.test' };
    const [clean, dirty] = [await run(honest, 3.5, to), await run(forged, 3.5, to)];
    sameShape(clean.contact, dirty.contact);
    sameShape(clean.mail.map((x) => x.text), dirty.mail.map((x) => x.text));
    sameShape(clean.mail.map((x) => x.subject), dirty.mail.map((x) => x.subject));
  });

  it('самому туристу в чат', async () => {
    const chat = { tourist_chat_channel: 'max', tourist_chat_id: '5' };
    sameShape((await run(honest, 1.5, chat)).tourist, (await run(forged, 1.5, chat)).tourist);
  });

  const news: Record<string, () => Promise<unknown>> = {
    'вернулся': () => announceClosure('id-1', 'chat', 'returned'),
    'снял контроль': () => announceClosure('id-1', 'link', 'cancelled'),
    'закрыт без причины': () => announceClosure('id-1', 'link', null),
    'задерживается': () => markTripWatchAlive(['id-1'], 'chat'),
    'новый срок': () => extendTripWatch('id-1', new Date(Date.now() + HOUR), 'day'),
  };
  for (const [name, tell] of Object.entries(news)) {
    it(`весть «${name}» — дежурному, контакту и письмом`, async () => {
      const told = async (x: Fill) => {
        for (const f of [m.pd, m.tg, m.mail]) f.mockClear();
        m.pool.mockImplementation(async (sql: string) => {
          if (/^\s*UPDATE route_registrations/.test(sql)) return { rows: [{ id: 'id-1' }], rowCount: 1 };
          if (/FROM route_registrations r/.test(sql)) return { rows: [{ route_name: x('Авачинский'), leader_name: x('Иван'), contact_tg: '7', mchs_sent: false }] };
          return { rows: [{ channel: 'admin_only', recipient: 'admin' }, { channel: 'telegram', recipient: '+7915' }, { channel: 'email', recipient: 'c@example.test' }] };
        });
        await tell();
        return [m.pd, m.tg, m.mail].flatMap((f) => f.mock.calls.map(([p]) => (p as { text: string }).text));
      };
      const [clean, dirty] = [await told(honest), await told(forged)];
      expect(clean).toHaveLength(3);
      sameShape(clean, dirty);
    });
  }
});
