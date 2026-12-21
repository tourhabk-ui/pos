/**
 * Канал MAX: отказ MAX не считается отправленным постом, а служебная вводная
 * модели («Вот текст для поста:», 19.12.2026 06:40 КМЧ) до канала не доходит.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn(async () => ({ rows: [], rowCount: 0 }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...(a as [])) }));

let maxReply: () => Response = () => new Response(JSON.stringify({ message: { body: { mid: 'm1' } } }));
const maxBodies: Array<{ text: string }> = [];
vi.mock('@/lib/max/max-fetch', () => ({
  maxFetch: async (_url: unknown, init?: { body?: unknown }) => {
    maxBodies.push(JSON.parse(String(init?.body)) as { text: string });
    return maxReply();
  },
}));

import { maxChannelPost } from '@/lib/notifications/telegram-channel';

const POST = 'Смотрю на этот снимок — вороная лошадь идёт по чёрному песку.\n\nhttps://vedarai.ru/routes';

beforeEach(() => {
  maxBodies.length = 0;
  queryMock.mockClear();
  vi.stubEnv('MAX_BOT_TOKEN', 'test-token');
  vi.stubEnv('MAX_CHANNEL_ID', '-72338356401519');
  maxReply = () => new Response(JSON.stringify({ message: { body: { mid: 'm1' } } }));
});

describe('maxChannelPost — ответ MAX', () => {
  it('объект сообщения в ответе — пост отправлен', async () => {
    expect(await maxChannelPost(POST)).toEqual({ ok: true });
  });

  it('отказ {code, message: строка} — это отказ, а не успех', async () => {
    maxReply = () => new Response(
      JSON.stringify({ code: 'chat.denied', message: 'Insufficient access rights' }),
      { status: 403 },
    );
    const r = await maxChannelPost(POST);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('chat.denied');
    expect(r.error).toContain('Insufficient access rights');
    expect(queryMock.mock.calls.some((c) => String((c as unknown[])[0]).includes('ai_actions_log'))).toBe(true);
  });

  it('HTTP 200 без объекта сообщения — не успех', async () => {
    maxReply = () => new Response(JSON.stringify({ success: false, message: 'nope', code: 'x.y' }));
    expect((await maxChannelPost(POST)).ok).toBe(false);
  });
});

describe('maxChannelPost — вводная модели', () => {
  it('строка «Вот текст для поста:» снимается перед отправкой', async () => {
    await maxChannelPost(`Вот текст для поста:\n\n${POST}`);
    expect(maxBodies[0]?.text).toBe(POST);
  });

  it('живое начало «Вот она…» остаётся', async () => {
    const live = 'Вот она, медведица с четырьмя медвежатами.\n\nТекст.';
    await maxChannelPost(live);
    expect(maxBodies[0]?.text).toBe(live);
  });
});
