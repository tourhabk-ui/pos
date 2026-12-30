/**
 * Bugbot, PR #4449 — служебная вводная модели и три места, где она мешала:
 *  1. подпись с пометкой «Иллюстрация создана ИИ» и подпись AI-новости
 *     ужимались под 1024 ДО снятия вводной и теряли хвост;
 *  2. короткий остаток проходил ворота длины за счёт вводной;
 *  3. пост администратора из MAX публиковался не тем текстом, что в превью.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ maxFetch: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.query(...a) }));
vi.mock('@/lib/max/max-fetch', async (orig) => ({
  ...(await orig<typeof import('@/lib/max/max-fetch')>()),
  maxFetch: (...a: unknown[]) => m.maxFetch(...a),
}));

import { postToAllChannels, postAdminText, tgPostPhoto } from '@/lib/notifications/telegram-channel';
import { withAiImageLabel } from '@/lib/notifications/ai-image-label';
import { TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';

const PIXEL = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
type Sent = { url: string; caption?: string; text?: string };
let sent: Sent[] = [];

function capture(url: string, body: unknown): Sent {
  if (body instanceof FormData) {
    return { url, caption: String(body.get('caption') ?? '') };
  }
  const j = typeof body === 'string' ? JSON.parse(body) as Record<string, unknown> : {};
  return { url, caption: typeof j.caption === 'string' ? j.caption : undefined, text: typeof j.text === 'string' ? j.text : undefined };
}

beforeEach(() => {
  // Каналы Telegram закрыты с 01.01.2027 по Камчатке (telegram-channels-guard): отправку судим датой до срока.
  vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
  sent = [];
  m.query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  m.maxFetch.mockReset().mockImplementation(async (_u: unknown, init?: { body?: unknown }) => {
    const j = JSON.parse(String(init?.body)) as { text?: string };
    sent.push({ url: 'max', text: j.text });
    return new Response(JSON.stringify({ message: { body: { mid: 'x' } } }));
  });
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-tg');
  vi.stubEnv('TELEGRAM_CHANNEL_ID', '-1001');
  vi.stubEnv('TELEGRAM_API_BASE', 'https://tg.test');
  vi.stubEnv('MAX_BOT_TOKEN', 'test-max');
  vi.stubEnv('MAX_CHANNEL_ID', '-2');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: unknown }) => {
    const u = String(url);
    if (!u.includes('/bot')) {
      return {
        ok: true, status: 200,
        headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/jpeg' : null) },
        arrayBuffer: async () => PIXEL.buffer.slice(0),
      };
    }
    sent.push(capture(u, init?.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7, chat: { id: -1001 } } }));
  }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tgPhoto = () => sent.find((s) => s.url.includes('/sendPhoto'));
const tgText = () => sent.find((s) => s.url.includes('/sendMessage'));

/** Тело, которое вместе с пометкой почти заполняет 1024, а с вводной — уже нет. */
function bodyNearLimit(): string {
  const words: string[] = [];
  const s = 'Хвост поста.';
  while (true) {
    const next = 'Слово ' + words.join(' ');
    const labeled = withAiImageLabel(next + ' ' + s, TELEGRAM_CAPTION_LIMIT);
    if (labeled.length > TELEGRAM_CAPTION_LIMIT - 2 || !labeled.startsWith(next)) break;
    words.push('слово');
  }
  return words.join(' ') + ' ' + s;
}

describe('1. подпись ужимается уже без вводной', () => {
  it('подпись с пометкой сохраняет хвост, если без вводной она помещается', async () => {
    const body = bodyNearLimit();
    const labeled = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    expect(labeled).toContain('Хвост поста.');
    const withPreamble = 'Вот текст для поста:\n\n' + body;
    // Прежний порядок: подгонка с вводной резала хвост.
    expect(withAiImageLabel(withPreamble, TELEGRAM_CAPTION_LIMIT)).not.toContain('Хвост поста.');

    await postToAllChannels({
      channelId: '-1001', postType: 'safety', text: withPreamble,
      photoUrl: 'https://image.pollinations.ai/prompt/bear', photoByAi: true,
    });
    const cap = tgPhoto()?.caption ?? '';
    expect(cap).not.toContain('Вот текст для поста');
    expect(cap).toContain('Хвост поста.');
    expect(cap).toContain('Иллюстрация создана ИИ');
  });

  it('tgPostPhoto напрямую: подпись альбома без вводной не теряет хвост при откате на одно фото', async () => {
    const body = bodyNearLimit();
    await tgPostPhoto('-1001', 'https://vedarai.ru/images/a.jpg', 'Вот текст для поста:\n\n' + body);
    const cap = tgPhoto()?.caption ?? '';
    expect(cap.startsWith('Вот текст')).toBe(false);
  });
});

describe('2. длина меряется после снятия вводной', () => {
  it('короткий остаток не публикуется, хотя с вводной длина проходила', async () => {
    const text = 'Вот текст для поста:\n\nКороткий пост.';
    expect(text.length).toBeGreaterThanOrEqual(30);
    const r = await postToAllChannels({ channelId: '-1001', postType: 'kuzmich_tip', text });
    expect(r.ok).toBe(false);
    expect(r.checkRefused).toContain('короткий');
    expect(sent).toHaveLength(0);
  });

  it('нормальный пост с вводной уходит без неё', async () => {
    const body = 'Авачинский вулкан открыт для восхождения, регистрация в МЧС обязательна для всех групп.';
    const r = await postToAllChannels({ channelId: '-1001', postType: 'kuzmich_tip', text: 'Вот текст для поста:\n\n' + body });
    expect(r.ok).toBe(true);
    expect(tgText()?.text).toBe(body);
  });
});

describe('3. пост администратора — слово в слово, как в превью', () => {
  it('первая строка «Пост для канала:» администратора не снимается', async () => {
    const html = 'Пост для канала:\nОткрыли даты на Горелый: 12 и 14 декабря, группа до 6 человек.';
    const r = await postAdminText(html);
    expect(r.kind).toBe('sent');
    expect(tgText()?.text).toBe(html);
    const max = sent.find((s) => s.url === 'max');
    expect(max?.text).toBe(html);
  });
});
