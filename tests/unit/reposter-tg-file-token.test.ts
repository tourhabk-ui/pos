/**
 * Токен бота-репостера не уходит в MAX (проверка 11.12).
 *
 * Адрес файла у Bot API несёт токен бота: `<api>/file/bot<токен>/<путь>`. До
 * правки репостер отдавал этот адрес в MAX как адрес картинки, и сервер MAX
 * скачивал картинку вместе с токеном. Теперь файл скачивает наш сервер
 * (`downloadTelegramFile`), а в MAX уходят байты загрузкой (`uploadImage`).
 *
 * Судится поведение: что получили функции отправки в MAX и что ушло в клиент
 * MAX — по вызовам вебхука, переноса старых постов и самой отправки.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const BOT = 'reposter-bot-under-test-7f3a';
const PIXEL = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

vi.mock('@/lib/database', () => ({ query: async () => ({ rows: [], rowCount: 0 }) }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));

/** Что получили функции отправки в MAX: имя и аргументы. */
const maxCalls: Array<{ fn: string; args: unknown[] }> = [];
vi.mock('@/lib/notifications/max-channel', async (orig) => {
  const real = await orig<typeof import('@/lib/notifications/max-channel')>();
  return {
    ...real,
    maxPostToChannel: async (...args: unknown[]) => { maxCalls.push({ fn: 'text', args }); return { ok: true }; },
    maxPostPhotoToChannel: async (...args: unknown[]) => {
      maxCalls.push({ fn: 'photo', args });
      return useRealPhoto ? (real.maxPostPhotoToChannel as (...a: unknown[]) => Promise<unknown>)(...args) : { ok: true };
    },
  };
});

/** Клиент MAX: что загружено и что отправлено. */
const uploaded: unknown[] = [];
const sentToMax: Array<{ chatId: number; text: string; extra: unknown }> = [];
vi.mock('@/lib/max/max-fetch', () => ({
  maxBot: () => ({
    api: {
      uploadImage: async (opts: unknown) => {
        uploaded.push(opts);
        return { toJson: () => ({ type: 'image', payload: { token: 'max-upload-token' } }) };
      },
      sendMessageToChat: async (chatId: number, text: string, extra: unknown) => {
        sentToMax.push({ chatId, text, extra });
        return {};
      },
    },
  }),
  maxFetch: async () => new Response('{}'),
}));

let useRealPhoto = false;
/** Что Telegram ответит на getFile и на скачивание файла. */
let getFileReply: Record<string, unknown> = { ok: true, result: { file_id: 'p', file_path: 'photos/file_7.jpg', file_size: PIXEL.length } };
let fileStatus = 200;
let fileThrows: Error | null = null;
const fetched: string[] = [];

function installFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
    const u = String(url);
    fetched.push(u);
    if (u.includes('/file/bot')) {
      if (fileThrows) throw fileThrows;
      return new Response(fileStatus === 200 ? PIXEL : '', { status: fileStatus });
    }
    if (u.endsWith('/forwardMessage')) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 900, photo: [{ file_id: 'p', width: 10, height: 10 }], caption: 'Авачинский вулкан с приюта.' } }));
    }
    if (u.endsWith('/deleteMessage')) return new Response(JSON.stringify({ ok: true, result: true }));
    if (u.includes('/getFile')) return new Response(JSON.stringify(getFileReply));
    return new Response(JSON.stringify({ ok: false, description: 'unexpected' }));
  }));
}

beforeEach(() => {
  maxCalls.length = 0;
  uploaded.length = 0;
  sentToMax.length = 0;
  fetched.length = 0;
  useRealPhoto = false;
  getFileReply = { ok: true, result: { file_id: 'p', file_path: 'photos/file_7.jpg', file_size: PIXEL.length } };
  fileStatus = 200;
  fileThrows = null;
  vi.stubEnv('REPOSTER_TG_BOT_TOKEN', BOT);
  vi.stubEnv('REPOSTER_WEBHOOK_SECRET', 'test-secret');
  vi.stubEnv('MAX_BOT_TOKEN', 'max-test-token');
  vi.stubEnv('MAX_CHANNEL_ID', '-100');
  vi.stubEnv('TELEGRAM_API_BASE', '');
  installFetch();
});

/** Всё, что ушло в MAX, одной строкой: аргументы отправки, загрузки и сообщений. */
function everythingSentToMax(): string {
  const plain = (v: unknown): unknown => (Buffer.isBuffer(v) ? `<${v.length} байт>` : v);
  return JSON.stringify([
    maxCalls.map((c) => c.args.map(plain)),
    uploaded.map((o) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, plain(v)])) : o)),
    sentToMax,
  ]);
}

describe('downloadTelegramFile', () => {
  it('скачивает байты нашим сервером; токен — только в запросах к Bot API', async () => {
    const { downloadTelegramFile } = await import('@/lib/notifications/tg-file');
    const r = await downloadTelegramFile(BOT, 'p');
    expect(r.ok).toBe(true);
    expect(r.ok && r.bytes.equals(PIXEL)).toBe(true);
    expect(fetched).toHaveLength(2);
    for (const u of fetched) expect(u.startsWith('https://api.telegram.org/')).toBe(true);
  });

  it('отказ называет причину без адреса и токена', async () => {
    const { downloadTelegramFile } = await import('@/lib/notifications/tg-file');
    const reasons: string[] = [];
    getFileReply = { ok: false, description: 'Bad Request: file is too big' };
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    getFileReply = { ok: true, result: { file_path: 'photos/big.jpg', file_size: 21 * 1024 * 1024 } };
    fetched.length = 0;
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    // Файл больше 20 МБ не скачивается вовсе.
    expect(fetched.some((u) => u.includes('/file/bot'))).toBe(false);
    getFileReply = { ok: true, result: { file_path: 'photos/file_7.jpg' } };
    fileStatus = 404;
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    fileStatus = 200;
    // Текст сетевой ошибки может нести адрес запроса — он в причину не идёт.
    fileThrows = new TypeError(`fetch failed: https://api.telegram.org/file/bot${BOT}/photos/file_7.jpg`);
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    expect(reasons).toEqual([
      'Telegram не отдал файл: Bad Request: file is too big',
      'файл больше 20 МБ',
      'файл не скачался: HTTP 404',
      'файл не скачался: TypeError',
    ]);
    for (const r of reasons) {
      expect(r).not.toContain(BOT);
      expect(r).not.toContain('/file/bot');
    }
  });
});

describe('репостер', () => {
  it('вебхук: в MAX уходят байты картинки, адреса с токеном нет нигде', async () => {
    const { POST } = await import('@/app/api/bots/reposter/webhook/route');
    useRealPhoto = true;
    const res = await POST(new NextRequest('http://localhost/api/bots/reposter/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' },
      body: JSON.stringify({
        update_id: 1,
        channel_post: {
          message_id: 5, chat: { id: -1005551230, type: 'channel' }, date: 1,
          photo: [{ file_id: 'small', width: 1, height: 1 }, { file_id: 'p', width: 10, height: 10 }],
          caption: 'Авачинский вулкан с приюта.',
        },
      }),
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
    const photo = maxCalls.find((c) => c.fn === 'photo');
    expect(photo).toBeDefined();
    expect(Buffer.isBuffer(photo!.args[0]) && (photo!.args[0] as Buffer).equals(PIXEL)).toBe(true);
    // Клиент MAX получил загрузку байтов и сообщение с вложением по токену загрузки.
    expect(uploaded).toHaveLength(1);
    expect(Buffer.isBuffer((uploaded[0] as { source: unknown }).source)).toBe(true);
    expect(sentToMax).toHaveLength(1);
    expect(sentToMax[0].extra).toMatchObject({ attachments: [{ type: 'image', payload: { token: 'max-upload-token' } }] });
    const all = everythingSentToMax();
    expect(all).not.toContain(BOT);
    expect(all).not.toContain('api.telegram.org');
  });

  it('вебхук: файл не скачался — уходит одна подпись, в логе причина без токена', async () => {
    const { POST } = await import('@/app/api/bots/reposter/webhook/route');
    getFileReply = { ok: false, description: 'Bad Request: invalid file_id' };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await POST(new NextRequest('http://localhost/api/bots/reposter/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' },
        body: JSON.stringify({
          update_id: 2,
          channel_post: {
            message_id: 6, chat: { id: -1005551230, type: 'channel' }, date: 1,
            photo: [{ file_id: 'p', width: 10, height: 10 }], caption: 'Авачинский вулкан с приюта.',
          },
        }),
      }));
      expect(res.status).toBe(200);
      expect(maxCalls.map((c) => c.fn)).toEqual(['text']);
      const logged = errors.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(logged).toContain('invalid file_id');
      expect(logged).not.toContain(BOT);
    } finally {
      errors.mockRestore();
    }
  });

  it('перенос старых постов: в MAX уходят байты картинки, адреса с токеном нет', async () => {
    const { POST } = await import('@/app/api/bots/reposter/bulk/route');
    const res = await POST(new NextRequest('http://localhost/api/bots/reposter/bulk', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_chat_id: '@kamchatka_real', dump_chat_id: 42, from_id: 1, to_id: 1 }),
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, stats: { processed: 1, errors: 0 } });
    const photo = maxCalls.find((c) => c.fn === 'photo');
    expect(Buffer.isBuffer(photo?.args[0]) && (photo!.args[0] as Buffer).equals(PIXEL)).toBe(true);
    const all = everythingSentToMax();
    expect(all).not.toContain(BOT);
    expect(all).not.toContain('api.telegram.org');
  });
});
