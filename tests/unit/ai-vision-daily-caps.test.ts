// @vitest-environment node
/**
 * Суточные потолки платного вызова зрения — один счёт на все двери, через
 * которые человек шлёт снимок (проверка пишущих маршрутов 02.12,
 * lib/ai/vision-daily-cap).
 *
 * До этого дня двери держали только пределы частоты с адреса: любой вошедший
 * аккаунт (вход выдаётся сразу после регистрации) мог слать снимки сутки
 * напролёт, и каждый был платным вызовом модели. Первая редакция поставила
 * потолок только в /api/ai/vision — ревью безопасности показало, что тот же
 * вызов достижим фото в чате Кузьмича, мимо потолка. Теперь счёт общий.
 *
 * Читатель диффа нашёл ещё два слабых места: общий потолок выбирали десять
 * гостей или десять свежих аккаунтов — и зрение выключалось всем, в том числе
 * в мессенджерах; а место тратил и снимок, который до модели не дойдёт. Теперь
 * у гостей и у аккаунтов сайта свои доли, а нечитаемый снимок место не берёт.
 *
 * Судится вызовом роута и правила фото Кузьмича с подменёнными зрением,
 * входом и стопом. Снимки собраны по байтам: очистка метаданных настоящая.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  callVision: vi.fn(),
  requireAuth: vi.fn(),
  stopped: vi.fn(),
  /** Ответ счёта, навязанный сценой; null — отвечает настоящий счёт. */
  forcedSlot: null as null | 'ok' | 'site' | 'share' | 'sender',
}));

vi.mock('@/lib/ai/providers', () => ({ callVision: mocks.callVision }));
vi.mock('@/lib/kuzmich/place-info-tool', () => ({ placeInfoForKuzmich: async () => null }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: mocks.requireAuth }));
// Счёт настоящий; сцена «каждая дверь держит каждый отказ» навязывает ему ответ.
vi.mock('@/lib/ai/vision-daily-cap', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/vision-daily-cap')>();
  return { ...real, takeVisionSlot: (sender: Parameters<typeof real.takeVisionSlot>[0]) => mocks.forcedSlot ?? real.takeVisionSlot(sender) };
});
vi.mock('@/lib/ai/daily-spend-gate', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/daily-spend-gate')>();
  return { ...real, isDailyLlmBudgetStopped: mocks.stopped };
});

import { POST } from '@/app/api/ai/vision/route';
import {
  VISION_ACCOUNTS_PER_DAY, VISION_BODY_TOO_LARGE_TEXT, VISION_DAILY_STOP_TEXT, VISION_GUESTS_PER_DAY,
  VISION_NOT_AN_IMAGE_TEXT, VISION_PER_DAY, VISION_PER_SENDER_PER_DAY, VISION_SENDER_LIMIT_TEXT,
  resetVisionDailyCounters, takeVisionSlot,
} from '@/lib/ai/vision-daily-cap';
import { PHOTO_NOT_SEEN_LIMIT_NOTE, describeKuzmichPhoto } from '@/lib/kuzmich/photo-vision';
import { DailyBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { MAX_IMAGE_BASE64_CHARS } from '@/lib/ai/anon-chat-guard';
import { VISION_PEOPLE_DOORS, type VisionPeopleDoor } from '../helpers/vision-people-doors';

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

/** PNG по байтам с данными изображения заданной длины: очистка метаданных его принимает. */
function png(dataBytes: number): string {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13, 1)),
    pngChunk('IDAT', Buffer.alloc(dataBytes, 7)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

/** Служебных байт у png() вокруг данных: подпись, IHDR, заголовки IDAT и IEND. */
const PNG_OVERHEAD = 8 + (12 + 13) + 12 + 12;
/** PNG, у которого base64 ровно такой длины (длина кратна четырём). */
const pngOfBase64Length = (chars: number): string => png((chars / 4) * 3 - PNG_OVERHEAD);

const IMAGE = png(256);
/** Не снимок: base64 от текста. Такой до модели не дойдёт — очистка метаданных откажет. */
const NOT_AN_IMAGE = Buffer.from('это не снимок, а просто длинный текст '.repeat(8), 'utf8').toString('base64');
let ipSeq = 0;
/** Свой адрес у каждого запроса: минутный предел с адреса здесь не судится. */
const freshIp = (): string => `10.1.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

async function sendRaw(userId: string | null, raw: string, headers: Record<string, string> = {}) {
  mocks.requireAuth.mockResolvedValueOnce(
    userId === null
      ? NextResponse.json({ success: false, error: 'Требуется аутентификация' }, { status: 401 })
      : { userId, role: 'tourist', email: 'x@example.test' },
  );
  const res = await POST(new NextRequest('http://localhost/api/ai/vision', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshIp(), ...headers },
    body: raw,
  }));
  return { status: res.status, body: await res.json() as { analysis?: string; error?: string; dailyStop?: boolean } };
}

const send = (userId: string | null, body: unknown = { image: IMAGE }) => sendRaw(userId, JSON.stringify(body));

beforeEach(() => {
  mocks.forcedSlot = null;
  resetVisionDailyCounters();
  mocks.callVision.mockReset().mockResolvedValue('На снимке вулкан.');
  mocks.requireAuth.mockReset();
  mocks.stopped.mockReset().mockResolvedValue(false);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('/api/ai/vision — суточные потолки', () => {
  it('вошедший получает разбор снимка', async () => {
    const res = await send('user-1');
    expect(res).toEqual({ status: 200, body: { analysis: 'На снимке вулкан.' } });
    expect(mocks.callVision).toHaveBeenCalledTimes(1);
  });

  it('без входа — 401, модель не зовётся', async () => {
    const res = await send(null);
    expect(res.status).toBe(401);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('общий стоп расходов закрыт — 429 словами, модель не зовётся, место аккаунта не тратится', async () => {
    mocks.stopped.mockResolvedValue(true);
    const res = await send('user-1');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: VISION_DAILY_STOP_TEXT, dailyStop: true });
    expect(mocks.callVision).not.toHaveBeenCalled();

    // Стоп открылся — у аккаунта все его места на месте.
    mocks.stopped.mockResolvedValue(false);
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-1')).status, `запрос ${i + 1}`).toBe(200);
  });

  it('потолок аккаунта: после предела — 429 со своим текстом; другой аккаунт проходит', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-1')).status, `запрос ${i + 1}`).toBe(200);
    mocks.callVision.mockClear();

    const over = await send('user-1');
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(VISION_SENDER_LIMIT_TEXT);
    expect(over.body.error).toContain(String(VISION_PER_SENDER_PER_DAY));
    expect(mocks.callVision).not.toHaveBeenCalled();

    expect((await send('user-2')).status).toBe(200);
  });

  it('доля аккаунтов сайта держит, сколько бы аккаунтов ни завели: свежий аккаунт сверх доли получает отказ', async () => {
    // Каждый аккаунт шлёт по одному снимку: потолок аккаунта не задет ни у кого.
    for (let i = 0; i < VISION_ACCOUNTS_PER_DAY; i++) expect((await send(`bot-${i}`)).status, `аккаунт ${i + 1}`).toBe(200);
    mocks.callVision.mockClear();

    const over = await send('bot-new');
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: VISION_DAILY_STOP_TEXT, dailyStop: true });
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('пределы вложены: отправитель меньше доли, доли вместе меньше общего потолка — мессенджерам всегда остаётся место', () => {
    expect(VISION_PER_SENDER_PER_DAY).toBeGreaterThan(0);
    expect(VISION_PER_SENDER_PER_DAY).toBeLessThan(VISION_GUESTS_PER_DAY);
    expect(VISION_PER_SENDER_PER_DAY).toBeLessThan(VISION_ACCOUNTS_PER_DAY);
    expect(VISION_GUESTS_PER_DAY + VISION_ACCOUNTS_PER_DAY).toBeLessThan(VISION_PER_DAY);
  });

  it('новые камчатские сутки — счёт с нуля', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 11:00 UTC — 23:00 по Камчатке того же дня.
    vi.setSystemTime(new Date('2031-07-10T11:00:00Z'));
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) await send('user-1');
    expect((await send('user-1')).status).toBe(429);

    // 11:59 UTC — те же камчатские сутки: предел держит.
    vi.setSystemTime(new Date('2031-07-10T11:59:00Z'));
    expect((await send('user-1')).status).toBe(429);

    // 12:01 UTC — на Камчатке уже следующий день.
    vi.setSystemTime(new Date('2031-07-10T12:01:00Z'));
    expect((await send('user-1')).status).toBe(200);
  });

  it('кривой запрос место в потолке не тратит', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY + 5; i++) {
      expect((await send('user-1', { image: 'короткий' })).status).toBe(400);
    }
    expect(mocks.callVision).not.toHaveBeenCalled();
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-1')).status, `снимок ${i + 1}`).toBe(200);
  });

  it('не снимок (до модели он не дойдёт) — 400 словами, модель не зовётся, место не тратится', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY + 5; i++) {
      const res = await send('user-1', { image: NOT_AN_IMAGE });
      expect(res.status, `запрос ${i + 1}`).toBe(400);
      expect(res.body.error).toBe(VISION_NOT_AN_IMAGE_TEXT);
    }
    expect(mocks.callVision).not.toHaveBeenCalled();
    // Все двадцать мест аккаунта целы.
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-1')).status, `снимок ${i + 1}`).toBe(200);
  });

  it('снимок больше, чем принимает чат Кузьмича, — 400 до вызова модели; ровно предельный проходит', async () => {
    const res = await send('user-1', { image: pngOfBase64Length(MAX_IMAGE_BASE64_CHARS + 4) });
    expect(res.status).toBe(400);
    expect(mocks.callVision).not.toHaveBeenCalled();
    expect((await send('user-1', { image: pngOfBase64Length(MAX_IMAGE_BASE64_CHARS) })).status).toBe(200);
  });

  it('тело больше предела не читается вовсе: 413 словами — и по заголовку длины, и без него', async () => {
    const huge = JSON.stringify({ image: 'A'.repeat(MAX_IMAGE_BASE64_CHARS + 64 * 1024) });
    const declared = await sendRaw('user-1', huge);
    expect(declared.status).toBe(413);
    expect(declared.body.error).toBe(VISION_BODY_TOO_LARGE_TEXT);
    // Заголовок длины занижен: тело обрывается на пределе при чтении.
    const lied = await sendRaw('user-1', huge, { 'content-length': '10' });
    expect(lied.status).toBe(413);
    expect(mocks.callVision).not.toHaveBeenCalled();
    expect((await send('user-1')).status).toBe(200);
  });

  it('тело не JSON — 400, а не «ошибка 500»', async () => {
    const res = await sendRaw('user-1', '{"image": ');
    expect(res.status).toBe(400);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('доля аккаунтов тоже обнуляется на новые сутки', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T03:00:00Z'));
    for (let i = 0; i < VISION_ACCOUNTS_PER_DAY; i++) await send(`bot-${i}`);
    expect((await send('bot-new')).status).toBe(429);
    vi.setSystemTime(new Date('2031-07-10T12:01:00Z'));
    expect((await send('bot-new')).status).toBe(200);
  });

  it('стоп закрылся уже внутри вызова — тот же отказ словами, а не «ошибка 500»', async () => {
    mocks.callVision.mockRejectedValue(new DailyBudgetStopped());
    const res = await send('user-1');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: VISION_DAILY_STOP_TEXT, dailyStop: true });
  });

  it('зрение не ответило — 502, как раньше', async () => {
    mocks.callVision.mockResolvedValueOnce(null);
    expect((await send('user-1')).status).toBe(502);
  });

  it('сбой на проде — 500 своими словами, текст ошибки клиенту не уходит, а в лог пишется', async () => {
    // До 02.12 аргументы safeMsg стояли наоборот, и именно на проде клиент
    // получал сырой текст ошибки. Вне прода тест этого не видел бы.
    vi.stubEnv('NODE_ENV', 'production');
    try {
      mocks.callVision.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1:443 secret-host'));
      const failed = await send('user-1');
      expect(failed.status).toBe(500);
      expect(failed.body.error).toBe('Ошибка анализа изображения');
      expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('secret-host');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('фото в чате Кузьмича — тот же счёт, что у /api/ai/vision', () => {
  const VISION_ANSWER = 'Место: не узнал\nВидно: озеро в горах.';

  beforeEach(() => { mocks.callVision.mockResolvedValue(VISION_ANSWER); });

  it('пока место есть, снимок рассматривается', async () => {
    const text = await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:u-1');
    expect(text).toContain('озеро в горах');
    expect(mocks.callVision).toHaveBeenCalledTimes(1);
  });

  it('потолок отправителя: двадцать первый снимок не рассматривается, зрение не зовётся, модели сказано об этом прямо', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:777');
    mocks.callVision.mockClear();
    const text = await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:777');
    expect(text).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(text).toMatch(/НЕ рассмотрен/);
    expect(text).toMatch(/ничего не утверждай/);
    expect(mocks.callVision).not.toHaveBeenCalled();
    // Другой человек — проходит.
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:778')).toContain('озеро в горах');
  });

  it('обход закрыт: исчерпал потолок в /api/ai/vision — фото в чате под тем же аккаунтом тоже не рассматривается', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-9')).status).toBe(200);
    mocks.callVision.mockClear();
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:user-9')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('и наоборот: исчерпал потолок фото в чате — /api/ai/vision отвечает 429', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:user-10');
    mocks.callVision.mockClear();
    const res = await send('user-10');
    expect(res.status).toBe(429);
    expect(res.body.error).toBe(VISION_SENDER_LIMIT_TEXT);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('потолок процесса общий: много чатов мессенджера исчерпали его — закрыты все двери', async () => {
    for (let i = 0; i < VISION_PER_DAY; i++) expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', `max:${1000 + i}`), `чат ${i + 1}`).toContain('озеро в горах');
    mocks.callVision.mockClear();
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:fresh')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'wa:fresh')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:fresh')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'ip:10.9.9.9')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    const res = await send('fresh-account');
    expect(res.status).toBe(429);
    expect(res.body.error).toBe(VISION_DAILY_STOP_TEXT);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('доля гостей сайта: сколько бы адресов ни было, сверх доли гость не рассматривается — а аккаунт и мессенджер проходят', async () => {
    for (let i = 0; i < VISION_GUESTS_PER_DAY; i++) {
      expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', `ip:10.9.${i >> 8}.${i & 255}`), `гость ${i + 1}`).toContain('озеро в горах');
    }
    mocks.callVision.mockClear();
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'ip:10.10.0.1')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(mocks.callVision).not.toHaveBeenCalled();
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:u-1')).toContain('озеро в горах');
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:777')).toContain('озеро в горах');
    expect((await send('u-2')).status).toBe(200);
  });

  it('гости и свежие аккаунты выбрали свои доли — мессенджеру остаётся его место, и ровно до общего потолка', () => {
    for (let i = 0; i < VISION_GUESTS_PER_DAY; i++) expect(takeVisionSlot(`ip:10.9.0.${i}`)).toBe('ok');
    for (let i = 0; i < VISION_ACCOUNTS_PER_DAY; i++) expect(takeVisionSlot(`user:bot-${i}`)).toBe('ok');
    expect(takeVisionSlot('ip:10.9.1.1')).toBe('share');
    expect(takeVisionSlot('user:bot-new')).toBe('share');
    const left = VISION_PER_DAY - VISION_GUESTS_PER_DAY - VISION_ACCOUNTS_PER_DAY;
    for (let i = 0; i < left; i++) expect(takeVisionSlot(`max:${i}`), `чат ${i + 1}`).toBe('ok');
    expect(takeVisionSlot('max:new')).toBe('site');
    expect(takeVisionSlot('wa:new')).toBe('site');
  });

  it('отказ по доле записи об отправителе не заводит: место своего потолка он не теряет', () => {
    for (let i = 0; i < VISION_GUESTS_PER_DAY; i++) takeVisionSlot(`ip:10.9.0.${i}`);
    // Сверх доли — сколько ни проси.
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY * 2; i++) expect(takeVisionSlot('ip:10.9.2.2')).toBe('share');
    // Отказы в общий счёт не пошли: мессенджерам доступен весь остаток.
    for (let i = 0; i < VISION_PER_DAY - VISION_GUESTS_PER_DAY; i++) expect(takeVisionSlot(`max:${i}`), `чат ${i + 1}`).toBe('ok');
    expect(takeVisionSlot('max:new')).toBe('site');
  });

  it('снимок, который до модели не дойдёт, место не тратит: зрение не зовётся, причина — в логе', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY + 5; i++) {
      expect(await describeKuzmichPhoto(NOT_AN_IMAGE, 'image/jpeg', 'max:777'), `снимок ${i + 1}`).toBeNull();
    }
    expect(mocks.callVision).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('формат снимка не JPEG');
    // Все двадцать мест чата целы.
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) {
      expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:777'), `снимок ${i + 1}`).toContain('озеро в горах');
    }
    expect(await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'max:777')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
  });

  it('счёт — по отправителю с родом: аккаунт и чат мессенджера с одним номером — разные люди', () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect(takeVisionSlot('user:42')).toBe('ok');
    expect(takeVisionSlot('user:42')).toBe('sender');
    expect(takeVisionSlot('max:42')).toBe('ok');
    expect(takeVisionSlot('wa:42')).toBe('ok');
  });
});

/**
 * Один вызов каждой двери человека. true — дверь отказала своим словами
 * (429 у роута, честная пометка модели у фото Кузьмича). Тип требует сцену
 * на каждую дверь общего списка: новая дверь без сцены не собирается.
 */
const DOOR_SCENES: Record<VisionPeopleDoor, () => Promise<boolean>> = {
  'app/api/ai/vision/route.ts': async () => (await send('user-door')).status === 429,
  'lib/kuzmich/photo-vision.ts': async () => (await describeKuzmichPhoto(IMAGE, 'image/jpeg', 'user:door')) === PHOTO_NOT_SEEN_LIMIT_NOTE,
};

describe('каждая дверь человека держит каждый отказ счёта — судится вызовом', () => {
  it('сцены — ровно на двери общего списка', () => {
    expect(Object.keys(DOOR_SCENES).sort()).toEqual([...VISION_PEOPLE_DOORS].sort());
  });

  for (const door of VISION_PEOPLE_DOORS) {
    for (const refusal of ['site', 'share', 'sender'] as const) {
      it(`${door}: счёт ответил «${refusal}» — отказ словами, платного вызова нет`, async () => {
        mocks.forcedSlot = refusal;
        expect(await DOOR_SCENES[door]()).toBe(true);
        expect(mocks.callVision).not.toHaveBeenCalled();
      });
    }

    it(`${door}: счёт ответил «ok» — снимок рассматривается (сцена отличает пускающую дверь)`, async () => {
      mocks.forcedSlot = 'ok';
      expect(await DOOR_SCENES[door]()).toBe(false);
      expect(mocks.callVision).toHaveBeenCalledTimes(1);
    });
  }
});
