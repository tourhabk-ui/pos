// @vitest-environment node
/**
 * /api/ai/vision: суточные потолки платного вызова зрения (проверка пишущих
 * маршрутов 02.12).
 *
 * До этого дня дверь держали только 10 запросов в минуту с адреса: любой
 * вошедший аккаунт (вход выдаётся сразу после регистрации) мог слать снимки
 * сутки напролёт, и каждый был платным вызовом модели. Теперь до вызова стоят
 * общий стоп расходов на ИИ, потолок аккаунта и потолок процесса.
 *
 * Судится вызовом роута с подменёнными зрением, входом и стопом.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  callVision: vi.fn(),
  requireAuth: vi.fn(),
  stopped: vi.fn(),
}));

vi.mock('@/lib/ai/providers', () => ({ callVision: mocks.callVision }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: mocks.requireAuth }));
vi.mock('@/lib/ai/daily-spend-gate', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/daily-spend-gate')>();
  return { ...real, isDailyLlmBudgetStopped: mocks.stopped };
});

import {
  POST, VISION_ACCOUNT_LIMIT_TEXT, VISION_DAILY_STOP_TEXT, VISION_PER_ACCOUNT_PER_DAY, VISION_PER_DAY,
  resetVisionDailyCounters,
} from '@/app/api/ai/vision/route';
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
    for (let i = 0; i < VISION_PER_ACCOUNT_PER_DAY; i++) expect((await send('user-1')).status, `запрос ${i + 1}`).toBe(200);
  });

  it('потолок аккаунта: после предела — 429 со своим текстом; другой аккаунт проходит', async () => {
    for (let i = 0; i < VISION_PER_ACCOUNT_PER_DAY; i++) expect((await send('user-1')).status, `запрос ${i + 1}`).toBe(200);
    mocks.callVision.mockClear();

    const over = await send('user-1');
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(VISION_ACCOUNT_LIMIT_TEXT);
    expect(over.body.error).toContain(String(VISION_PER_ACCOUNT_PER_DAY));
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
    expect(VISION_PER_ACCOUNT_PER_DAY).toBeLessThan(VISION_PER_DAY);
    expect(VISION_PER_ACCOUNT_PER_DAY).toBeGreaterThan(0);
  });

  it('новые камчатские сутки — счёт с нуля', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 11:00 UTC — 23:00 по Камчатке того же дня.
    vi.setSystemTime(new Date('2031-07-10T11:00:00Z'));
    for (let i = 0; i < VISION_PER_ACCOUNT_PER_DAY; i++) await send('user-1');
    expect((await send('user-1')).status).toBe(429);

    // 11:59 UTC — те же камчатские сутки: предел держит.
    vi.setSystemTime(new Date('2031-07-10T11:59:00Z'));
    expect((await send('user-1')).status).toBe(429);

    // 12:01 UTC — на Камчатке уже следующий день.
    vi.setSystemTime(new Date('2031-07-10T12:01:00Z'));
    expect((await send('user-1')).status).toBe(200);
  });

  it('кривой запрос место в потолке не тратит', async () => {
    for (let i = 0; i < VISION_PER_ACCOUNT_PER_DAY + 5; i++) {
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
