/**
 * Напоминание о туре не уходит туристу заглушкой водопада (аудит 29.11).
 *
 * `callAIFast` при отказе всех провайдеров не бросает, а возвращает строку
 * «Сервис временно недоступен.» (AI_FAST_UNAVAILABLE). Роут проверял ответ
 * только на пустоту — и эта строка ушла бы туристу накануне тура вместо
 * напоминания. Здесь: заглушка не отправляется ни в Telegram, ни в MAX, бронь
 * не отмечается «напомнили», прогон честно краснеет; обычный ответ модели
 * уходит без изменений.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

const callAIFast = vi.fn();
vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callAIFast: (...a: unknown[]) => callAIFast(...a),
}));

const sendMessageToChat = vi.fn(async () => undefined);
vi.mock('@/lib/max/max-fetch', () => ({
  maxBot: () => ({ api: { sendMessageToChat: (...a: unknown[]) => sendMessageToChat(...(a as [])) } }),
}));

const recordCronRun = vi.fn();
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => recordCronRun(...a) }));
vi.mock('@/lib/weather/tour-reminder-weather', () => ({ fetchWeatherForReminder: async () => '' }));
vi.mock('@/lib/trips/situation-read', () => ({ readStoredSituations: async () => [] }));
vi.mock('@/lib/ai/usage-context', () => ({
  withSpendAgent: (_id: string, fn: () => unknown) => fn(),
}));

const { AI_FAST_UNAVAILABLE } = await import('@/lib/ai/providers');
const { GET } = await import('@/app/api/cron/tour-reminder/route');

const booking = (platform: 'telegram' | 'max') => ({
  id: 7, tour_id: 3, tourist_name: 'Турист', booking_date: '2026-11-30', participants: 2,
  tour_title: 'Авачинский', activity_type: 'hiking', location_name: 'Авача', difficulty: 'medium',
  tg_chat_id: 111, platform,
});

const call = () =>
  GET(new Request('http://localhost/api/cron/tour-reminder', {
    headers: { authorization: 'Bearer s3cret' },
  }) as never);

/** Тело всех POST в Telegram за прогон. */
function telegramTexts(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes('/sendMessage'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).text as string);
}

describe('tour-reminder: заглушка водопада туристу не уходит', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.CRON_SECRET = 's3cret';
    process.env.TELEGRAM_BOT_TOKEN = 'tg-test';
    process.env.MAX_BOT_TOKEN = 'max-test';
    query.mockReset();
    callAIFast.mockReset();
    sendMessageToChat.mockClear();
    recordCronRun.mockReset();
    // МЧС-лента и Telegram — через fetch; наружу ничего не уходит.
    fetchMock = vi.fn(async (url: string) =>
      String(url).includes('mchs.gov.ru')
        ? new Response('', { status: 404 })
        : new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  for (const stub of [AI_FAST_UNAVAILABLE, 'Извините, сервис временно недоступен. Попробуйте позже.']) {
    for (const platform of ['telegram', 'max'] as const) {
      it(`«${stub.slice(0, 26)}…» → ${platform}: не отправлено, бронь не отмечена, прогон failed`, async () => {
        query.mockResolvedValueOnce({ rows: [booking(platform)] });
        callAIFast.mockResolvedValueOnce(stub);

        const res = await call();
        const body = await res.json();

        expect(telegramTexts(fetchMock)).toEqual([]);
        expect(sendMessageToChat).not.toHaveBeenCalled();
        expect(query.mock.calls.some(([sql]) => /reminder_sent_24h = true/.test(String(sql)))).toBe(false);
        expect(body).toMatchObject({ sent: 0, failed: 1 });
        expect(recordCronRun.mock.calls.at(-1)?.[2]).toBe('failed');
      });
    }
  }

  it('обычный ответ модели уходит как есть и бронь отмечается', async () => {
    const text = 'Завтра тур «Авачинский». Возьмите тёплую куртку.';
    query.mockResolvedValueOnce({ rows: [booking('telegram')] });
    query.mockResolvedValueOnce({ rows: [] }); // UPDATE reminder_sent_24h
    callAIFast.mockResolvedValueOnce(text);

    const body = await (await call()).json();

    expect(telegramTexts(fetchMock)).toEqual([text]);
    expect(query.mock.calls.some(([sql]) => /reminder_sent_24h = true/.test(String(sql)))).toBe(true);
    expect(body).toMatchObject({ sent: 1, failed: 0 });
  });
});
