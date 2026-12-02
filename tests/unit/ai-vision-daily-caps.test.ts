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
 * Судится вызовом роута и правила фото Кузьмича с подменёнными зрением,
 * входом и стопом.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  callVision: vi.fn(),
  requireAuth: vi.fn(),
  stopped: vi.fn(),
}));

vi.mock('@/lib/ai/providers', () => ({ callVision: mocks.callVision }));
vi.mock('@/lib/kuzmich/place-info-tool', () => ({ placeInfoForKuzmich: async () => null }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: mocks.requireAuth }));
vi.mock('@/lib/ai/daily-spend-gate', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/daily-spend-gate')>();
  return { ...real, isDailyLlmBudgetStopped: mocks.stopped };
});

import { POST } from '@/app/api/ai/vision/route';
import {
  VISION_DAILY_STOP_TEXT, VISION_PER_DAY, VISION_PER_SENDER_PER_DAY, VISION_SENDER_LIMIT_TEXT,
  resetVisionDailyCounters, takeVisionSlot,
} from '@/lib/ai/vision-daily-cap';
import { PHOTO_NOT_SEEN_LIMIT_NOTE, describeKuzmichPhoto } from '@/lib/kuzmich/photo-vision';
import { DailyBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { MAX_IMAGE_BASE64_CHARS } from '@/lib/ai/anon-chat-guard';

const IMAGE = 'A'.repeat(400);
let ipSeq = 0;
/** Свой адрес у каждого запроса: минутный предел с адреса здесь не судится. */
const freshIp = (): string => `10.1.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

async function send(userId: string | null, body: unknown = { image: IMAGE }) {
  mocks.requireAuth.mockResolvedValueOnce(
    userId === null
      ? NextResponse.json({ success: false, error: 'Требуется аутентификация' }, { status: 401 })
      : { userId, role: 'tourist', email: 'x@example.test' },
  );
  const res = await POST(new NextRequest('http://localhost/api/ai/vision', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshIp() },
    body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() as { analysis?: string; error?: string; dailyStop?: boolean } };
}

beforeEach(() => {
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

  it('потолок процесса держит, сколько бы аккаунтов ни было', async () => {
    // Каждый аккаунт шлёт по одному снимку: потолок аккаунта не задет ни у кого.
    for (let i = 0; i < VISION_PER_DAY; i++) expect((await send(`bot-${i}`)).status, `аккаунт ${i + 1}`).toBe(200);
    mocks.callVision.mockClear();

    const over = await send('bot-new');
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: VISION_DAILY_STOP_TEXT, dailyStop: true });
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('потолок аккаунта ниже потолка процесса — иначе он ничего не держит', () => {
    expect(VISION_PER_SENDER_PER_DAY).toBeLessThan(VISION_PER_DAY);
    expect(VISION_PER_SENDER_PER_DAY).toBeGreaterThan(0);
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
    expect((await send('user-1')).status).toBe(200);
  });

  it('снимок больше, чем принимает чат Кузьмича, — 400 до вызова модели', async () => {
    const res = await send('user-1', { image: 'A'.repeat(MAX_IMAGE_BASE64_CHARS + 1) });
    expect(res.status).toBe(400);
    expect(mocks.callVision).not.toHaveBeenCalled();
    expect((await send('user-1', { image: 'A'.repeat(MAX_IMAGE_BASE64_CHARS) })).status).toBe(200);
  });

  it('общий счётчик процесса тоже обнуляется на новые сутки', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T03:00:00Z'));
    for (let i = 0; i < VISION_PER_DAY; i++) await send(`bot-${i}`);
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
    const text = await describeKuzmichPhoto('b64', 'image/jpeg', 'user:u-1');
    expect(text).toContain('озеро в горах');
    expect(mocks.callVision).toHaveBeenCalledTimes(1);
  });

  it('потолок отправителя: двадцать первый снимок не рассматривается, зрение не зовётся, модели сказано об этом прямо', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) await describeKuzmichPhoto('b64', 'image/jpeg', 'max:777');
    mocks.callVision.mockClear();
    const text = await describeKuzmichPhoto('b64', 'image/jpeg', 'max:777');
    expect(text).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(text).toMatch(/НЕ рассмотрен/);
    expect(text).toMatch(/ничего не утверждай/);
    expect(mocks.callVision).not.toHaveBeenCalled();
    // Другой человек — проходит.
    expect(await describeKuzmichPhoto('b64', 'image/jpeg', 'max:778')).toContain('озеро в горах');
  });

  it('обход закрыт: исчерпал потолок в /api/ai/vision — фото в чате под тем же аккаунтом тоже не рассматривается', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect((await send('user-9')).status).toBe(200);
    mocks.callVision.mockClear();
    expect(await describeKuzmichPhoto('b64', 'image/jpeg', 'user:user-9')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('и наоборот: исчерпал потолок фото в чате — /api/ai/vision отвечает 429', async () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) await describeKuzmichPhoto('b64', 'image/jpeg', 'user:user-10');
    mocks.callVision.mockClear();
    const res = await send('user-10');
    expect(res.status).toBe(429);
    expect(res.body.error).toBe(VISION_SENDER_LIMIT_TEXT);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('потолок процесса общий: много отправителей в чате исчерпали его — закрыты обе двери', async () => {
    for (let i = 0; i < VISION_PER_DAY; i++) await describeKuzmichPhoto('b64', 'image/jpeg', `ip:10.9.${i >> 8}.${i & 255}`);
    mocks.callVision.mockClear();
    expect(await describeKuzmichPhoto('b64', 'image/jpeg', 'user:fresh')).toBe(PHOTO_NOT_SEEN_LIMIT_NOTE);
    const res = await send('fresh-account');
    expect(res.status).toBe(429);
    expect(res.body.error).toBe(VISION_DAILY_STOP_TEXT);
    expect(mocks.callVision).not.toHaveBeenCalled();
  });

  it('счёт — по отправителю с родом: аккаунт и чат мессенджера с одним номером — разные люди', () => {
    for (let i = 0; i < VISION_PER_SENDER_PER_DAY; i++) expect(takeVisionSlot('user:42')).toBe('ok');
    expect(takeVisionSlot('user:42')).toBe('sender');
    expect(takeVisionSlot('max:42')).toBe('ok');
    expect(takeVisionSlot('wa:42')).toBe('ok');
  });
});
