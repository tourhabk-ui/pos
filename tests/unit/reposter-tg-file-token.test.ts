/**
 * Токен бота-репостера не уходит в MAX (проверка 11.12).
 *
 * Адрес файла у Bot API несёт токен бота: `<api>/file/bot<токен>/<путь>`. До
 * правки репостер отдавал этот адрес в MAX как адрес картинки, и сервер MAX
 * скачивал картинку вместе с токеном. Теперь файл скачивает наш сервер
 * (`downloadTelegramFile`), а в MAX уходят байты загрузкой (`uploadImage`).
 *
 * Судится поведение: что получили функции отправки в MAX, что ушло в клиент
 * MAX и что попало в лог — по вызовам вебхука, переноса старых постов и самой
 * отправки. Картинка не скачалась или не загрузилась в MAX — уходит одна
 * подпись, и в ней токена тоже нет.
 */
import { format } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const BOT = 'reposter-bot-under-test-7f3a';
const PIXEL = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
const CAPTION = 'Авачинский вулкан с приюта.';
const AI_LABEL = 'Иллюстрация создана ИИ';

vi.mock('@/lib/database', () => ({ query: async () => ({ rows: [], rowCount: 0 }) }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));

/** Что получили функции отправки в MAX: имя и аргументы. */
const maxCalls: Array<{ fn: string; args: unknown[] }> = [];
vi.mock('@/lib/notifications/max-channel', async (orig) => {
  const real = await orig<typeof import('@/lib/notifications/max-channel')>();
  return {
    ...real,
    maxPostToChannel: async (...args: unknown[]) => { maxCalls.push({ fn: 'text', args }); return textReply; },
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
        if (uploadThrows) throw uploadThrows;
        // Вложение собирает настоящий класс библиотеки из ответа сервера загрузки,
        // как в `Api.uploadImage`: пустой ответ даёт пустое вложение, а не выдуманный токен.
        const { ImageAttachment } = await import('@maxhub/max-bot-api');
        return new ImageAttachment(uploadAnswer as ConstructorParameters<typeof ImageAttachment>[0]);
      },
      sendMessageToChat: async (chatId: number, text: string, extra: unknown) => {
        sentToMax.push({ chatId, text, extra });
        if (sendThrows) throw sendThrows;
        if (sendThrowsOnText !== null && text === sendThrowsOnText) throw new Error('MAX API 502');
        return {};
      },
    },
  }),
  maxFetch: async () => new Response('{}'),
}));

let useRealPhoto = false;
/** Что ответит отправка одной подписи. */
let textReply: { ok: boolean; error?: string; skipped?: boolean } = { ok: true };
let uploadThrows: Error | null = null;
/** Что сервер загрузки MAX ответил с кодом ниже 400 — из этого библиотека собирает вложение. */
let uploadAnswer: Record<string, unknown> = { token: 'max-upload-token' };
let sendThrows: Error | null = null;
/** Что Telegram ответит на getFile и на скачивание файла. */
let getFileReply: Record<string, unknown> = { ok: true, result: { file_id: 'p', file_path: 'photos/file_7.jpg', file_size: PIXEL.length } };
let fileStatus = 200;
let fileThrows: Error | null = null;
let fileBody: Buffer = PIXEL;
let getFileThrows: Error | null = null;
/** Подпись поста, который перенос старых постов прочтёт из пересылки. */
let forwardedCaption: string | undefined = CAPTION;
type PhotoSize = { file_id: string; width: number; height: number };
/** Размеры фото в пересылке: Telegram отдаёт их от меньшего к большему. */
const TWO_SIZES: PhotoSize[] = [{ file_id: 'small', width: 1, height: 1 }, { file_id: 'p', width: 10, height: 10 }];
let forwardedPhoto: PhotoSize[] = TWO_SIZES;
/** Свой ответ пересылки по номеру поста — когда переносится несколько постов разом. */
let forwardedFor: ((messageId: number) => Record<string, unknown>) | null = null;
/** Свой ответ getFile по file_id. */
let getFileFor: ((fileId: string) => Record<string, unknown>) | null = null;
/** Текст сообщения, которое клиент MAX не подтверждает; остальные проходят. */
let sendThrowsOnText: string | null = null;
const fetched: string[] = [];

function installFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    fetched.push(u);
    // Настоящий fetch кладёт адрес запроса — с токеном — в `res.url`; ответ
    // подделки несёт его так же, иначе утечку через `res.url` тест не увидит.
    const reply = (body: BodyInit, init?: ResponseInit): Response => {
      const res = new Response(body, init);
      Object.defineProperty(res, 'url', { value: u });
      return res;
    };
    if (u.includes('/file/bot')) {
      if (fileThrows) throw fileThrows;
      return reply(fileStatus === 200 ? fileBody : '', { status: fileStatus });
    }
    if (u.endsWith('/forwardMessage')) {
      if (forwardedFor) {
        const asked = JSON.parse(String(init?.body)) as { message_id: number };
        return reply(JSON.stringify(forwardedFor(asked.message_id)));
      }
      return reply(JSON.stringify({ ok: true, result: { message_id: 900, photo: forwardedPhoto, caption: forwardedCaption } }));
    }
    if (u.endsWith('/deleteMessage')) return reply(JSON.stringify({ ok: true, result: true }));
    if (u.includes('/getFile')) {
      if (getFileThrows) throw getFileThrows;
      if (getFileFor) return reply(JSON.stringify(getFileFor(new URL(u).searchParams.get('file_id') ?? '')));
      return reply(JSON.stringify(getFileReply));
    }
    return reply(JSON.stringify({ ok: false, description: 'unexpected' }));
  }));
}

/**
 * Всё, что модуль написал в консоль, — тем же форматом, каким его печатает
 * Node (`util.format`): объект и ошибка видны целиком, а не `[object Object]`.
 */
const logs: string[] = [];
const CONSOLE_METHODS = ['error', 'warn', 'info', 'log', 'debug'] as const;

beforeEach(() => {
  logs.length = 0;
  for (const m of CONSOLE_METHODS) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { logs.push(format(...args)); });
  }
  maxCalls.length = 0;
  uploaded.length = 0;
  sentToMax.length = 0;
  fetched.length = 0;
  useRealPhoto = false;
  uploadThrows = null;
  uploadAnswer = { token: 'max-upload-token' };
  sendThrows = null;
  fileBody = PIXEL;
  getFileThrows = null;
  getFileReply = { ok: true, result: { file_id: 'p', file_path: 'photos/file_7.jpg', file_size: PIXEL.length } };
  fileStatus = 200;
  fileThrows = null;
  forwardedCaption = CAPTION;
  forwardedPhoto = TWO_SIZES;
  forwardedFor = null;
  getFileFor = null;
  sendThrowsOnText = null;
  textReply = { ok: true };
  vi.stubEnv('REPOSTER_TG_BOT_TOKEN', BOT);
  vi.stubEnv('REPOSTER_WEBHOOK_SECRET', 'test-secret');
  vi.stubEnv('MAX_BOT_TOKEN', 'max-test-token');
  vi.stubEnv('MAX_CHANNEL_ID', '-100');
  vi.stubEnv('TELEGRAM_API_BASE', '');
  installFetch();
});

// Токена и адреса Telegram нет ни в одной строке лога — в каждом случае файла.
afterEach(() => {
  const all = logs.join('\n');
  vi.restoreAllMocks();
  expect(all).not.toContain(BOT);
  expect(all).not.toContain('api.telegram.org');
});

/** Текст сетевой ошибки, который несёт адрес запроса с токеном. */
function failedFetch(path: string): TypeError {
  return new TypeError(`fetch failed: https://api.telegram.org/${path.replace('<BOT>', BOT)}`);
}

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
  it('file_id уходит в getFile кодированным; файл без размера в getFile больше 20 МБ не принимается', async () => {
    const { downloadTelegramFile, TG_FILE_MAX_BYTES } = await import('@/lib/notifications/tg-file');
    await downloadTelegramFile(BOT, 'a&b=c');
    expect(fetched[0]).toContain('file_id=a%26b%3Dc');
    getFileReply = { ok: true, result: { file_path: 'photos/big.jpg' } };
    fileBody = Buffer.alloc(TG_FILE_MAX_BYTES + 1);
    const r = await downloadTelegramFile(BOT, 'p');
    // Сравнивается строка, а не объект: при поломке в ответе был бы буфер в
    // 20 МБ, и его разбор по байтам уронил бы прогон без имени проверки.
    expect(r.ok ? `скачано ${r.bytes.length} байт` : r.reason).toBe('файл больше 20 МБ');
  });

  it.each([
    ['размер назван в getFile', true],
    ['размера в getFile нет', false],
  ] as const)('предел — 20 МБ, не меньше: картинка ровно в 20 МБ скачивается целиком (%s)', async (_name, declared) => {
    // Остальные удачные загрузки в этом файле — 8 байт: предел мог бы сжаться
    // до килобайт, и обычное фото поста ушло бы одной подписью со словами
    // «файл больше 20 МБ». Размер здесь — числом, а не константой модуля:
    // вместе с константой сжался бы и сам тест.
    const body = Buffer.alloc(20 * 1024 * 1024, 0x5a);
    fileBody = body;
    getFileReply = { ok: true, result: { file_path: 'photos/file_7.jpg', ...(declared ? { file_size: body.length } : {}) } };
    const { downloadTelegramFile } = await import('@/lib/notifications/tg-file');
    const r = await downloadTelegramFile(BOT, 'p');
    expect(r.ok ? `скачано ${r.bytes.length} байт` : r.reason).toBe('скачано 20971520 байт');
  });

  it('скачивает байты нашим сервером; токен — только в запросах к Bot API', async () => {
    const { downloadTelegramFile } = await import('@/lib/notifications/tg-file');
    const r = await downloadTelegramFile(BOT, 'p');
    expect(r.ok).toBe(true);
    expect(r.ok && r.bytes.equals(PIXEL)).toBe(true);
    // Файл берётся по пути, который назвал getFile, а не по file_id.
    expect(fetched).toEqual([
      `https://api.telegram.org/bot${BOT}/getFile?file_id=p`,
      `https://api.telegram.org/file/bot${BOT}/photos/file_7.jpg`,
    ]);
  });

  it('адрес Bot API — из TELEGRAM_API_BASE: и getFile, и сам файл идут через заданный адрес', async () => {
    // Адрес ретранслятора Bot API задаётся переменной окружения. Запрос мимо
    // него оттуда, где api.telegram.org недоступен, оставил бы каждый пост без
    // картинки — и ни один тест этого не заметил бы.
    vi.stubEnv('TELEGRAM_API_BASE', 'https://tg-relay.test');
    const { downloadTelegramFile } = await import('@/lib/notifications/tg-file');
    const r = await downloadTelegramFile(BOT, 'p');
    expect(r.ok && r.bytes.equals(PIXEL)).toBe(true);
    expect(fetched).toEqual([
      `https://tg-relay.test/bot${BOT}/getFile?file_id=p`,
      `https://tg-relay.test/file/bot${BOT}/photos/file_7.jpg`,
    ]);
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
    fileThrows = failedFetch('file/bot<BOT>/photos/file_7.jpg');
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    fileThrows = null;
    getFileThrows = failedFetch('bot<BOT>/getFile?file_id=p');
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    getFileThrows = null;
    fileBody = Buffer.alloc(0);
    reasons.push(await downloadTelegramFile(BOT, 'p').then((r) => (r.ok ? '' : r.reason)));
    reasons.push(await downloadTelegramFile('', 'p').then((r) => (r.ok ? '' : r.reason)));
    expect(reasons).toEqual([
      'Telegram не отдал файл: Bad Request: file is too big',
      'файл больше 20 МБ',
      'файл не скачался: HTTP 404',
      'файл не скачался: TypeError',
      'Telegram не ответил на getFile: TypeError',
      'файл пустой',
      'токен бота не задан',
    ]);
    for (const r of reasons) {
      expect(r).not.toContain(BOT);
      expect(r).not.toContain('/file/bot');
    }
  });
});

/** Пост канала с фото — в вебхук; `null` — пост без подписи. */
async function postPhotoToWebhook(caption: string | null = CAPTION): Promise<Response> {
  const { POST } = await import('@/app/api/bots/reposter/webhook/route');
  return POST(new NextRequest('http://localhost/api/bots/reposter/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' },
    body: JSON.stringify({
      update_id: 1,
      channel_post: {
        message_id: 5, chat: { id: -1005551230, type: 'channel' }, date: 1,
        photo: [{ file_id: 'small', width: 1, height: 1 }, { file_id: 'p', width: 10, height: 10 }],
        caption: caption ?? undefined,
      },
    }),
  }));
}

/** Перенос старых постов: без аргументов — один пост с номером 1. */
async function postPhotoToBulk(fromId = 1, toId = fromId): Promise<Response> {
  const { POST } = await import('@/app/api/bots/reposter/bulk/route');
  return POST(new NextRequest('http://localhost/api/bots/reposter/bulk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source_chat_id: '@kamchatka_real', dump_chat_id: 42, from_id: fromId, to_id: toId }),
  }));
}

/**
 * Вызов маршрута с перехватом лога. Возвращает ответ, лог одной строкой и всё,
 * что ушло наружу: в MAX, в лог и в ответ. Токена и адреса Telegram нет нигде.
 */
async function run(call: () => Promise<Response>): Promise<{ status: number; body: unknown; logged: string }> {
  const res = await call();
  const body: unknown = await res.json();
  const logged = logs.join('\n');
  for (const out of [everythingSentToMax(), logged, JSON.stringify(body)]) {
    expect(out).not.toContain(BOT);
    expect(out).not.toContain('api.telegram.org');
  }
  return { status: res.status, body, logged };
}

/** Что ушло в MAX одной подписью (без картинки). */
function textSent(): string[] {
  return maxCalls.filter((c) => c.fn === 'text').map((c) => String(c.args[0]));
}

describe('репостер', () => {
  it('вебхук: в MAX уходят байты картинки, адреса с токеном нет нигде', async () => {
    useRealPhoto = true;
    const r = await run(postPhotoToWebhook);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true });
    const photo = maxCalls.find((c) => c.fn === 'photo');
    expect(photo).toBeDefined();
    expect(Buffer.isBuffer(photo!.args[0]) && (photo!.args[0] as Buffer).equals(PIXEL)).toBe(true);
    // Клиент MAX получил загрузку байтов и сообщение с вложением по токену загрузки.
    expect(uploaded).toHaveLength(1);
    // В MAX загружены именно скачанные байты, и подпись ушла вместе с картинкой.
    const source = (uploaded[0] as { source: unknown }).source;
    expect(Buffer.isBuffer(source) && source.equals(PIXEL)).toBe(true);
    expect(sentToMax[0].text).toBe(CAPTION);
    expect(sentToMax).toHaveLength(1);
    expect(sentToMax[0].extra).toMatchObject({ attachments: [{ type: 'image', payload: { token: 'max-upload-token' } }] });
    expect(textSent()).toEqual([]);
    // Подтверждённый пост не пишет в лог ни «не подтвердил», ни «мог дойти».
    expect(r.logged).toBe('');
    // У Telegram запрошен самый большой размер фото, и токеном бота-репостера.
    // На чужой токен и на не тот file_id Telegram отвечает отказом, и каждый
    // пост ушёл бы одной подписью; маленький размер ушёл бы миниатюрой.
    expect(fetched).toEqual([
      `https://api.telegram.org/bot${BOT}/getFile?file_id=p`,
      `https://api.telegram.org/file/bot${BOT}/photos/file_7.jpg`,
    ]);
  });

  it('вебхук: файл не скачался — уходит одна подпись, в логе причина без токена', async () => {
    getFileReply = { ok: false, description: 'Bad Request: invalid file_id' };
    const r = await run(postPhotoToWebhook);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true });
    expect(maxCalls.map((c) => c.fn)).toEqual(['text']);
    expect(textSent()).toEqual([CAPTION]);
    expect(r.logged).toContain('не скачалось из Telegram: Telegram не отдал файл: Bad Request: invalid file_id');
    expect(r.logged).toContain('В MAX ушла одна подпись');
  });

  it('вебхук: сетевая ошибка с адресом и токеном в тексте — в лог и в MAX не идёт', async () => {
    getFileThrows = failedFetch('bot<BOT>/getFile?file_id=p');
    const r = await run(postPhotoToWebhook);
    expect(textSent()).toEqual([CAPTION]);
    expect(r.logged).toContain('Telegram не ответил на getFile: TypeError');
  });

  it('вебхук: картинка не загрузилась в MAX — сообщения нет, уходит одна подпись', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    const r = await run(postPhotoToWebhook);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true });
    // Загрузка была, сообщения с картинкой — нет, подпись ушла одна.
    expect(uploaded).toHaveLength(1);
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo', 'text']);
    expect(textSent()).toEqual([CAPTION]);
    expect(r.logged).toContain('картинка не загрузилась в MAX: 499: Network error');
    expect(r.logged).toContain('В MAX ушла одна подпись');
  });

  it('вебхук: картинка загрузилась, сообщение не подтверждено — подпись вторым постом не шлётся', async () => {
    useRealPhoto = true;
    sendThrows = new Error('MAX API 502');
    const r = await run(postPhotoToWebhook);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, error: 'MAX API 502' });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo']);
    expect(r.logged).toContain('MAX не подтвердил пост с фото: MAX API 502');
    expect(r.logged).toContain('пост мог дойти');
  });

  it('перенос старых постов: в MAX уходят байты картинки, адреса с токеном нет', async () => {
    const r = await run(postPhotoToBulk);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 1, errors: 0, photosNotSent: 0 } });
    const photo = maxCalls.find((c) => c.fn === 'photo');
    expect(Buffer.isBuffer(photo?.args[0]) && (photo!.args[0] as Buffer).equals(PIXEL)).toBe(true);
    // Подпись старого поста уходит вместе с картинкой, а не теряется.
    expect(photo?.args[1]).toBe(CAPTION);
    expect(textSent()).toEqual([]);
    expect(r.logged).toBe('');
    // У Telegram запрошен самый большой размер фото из пересылки, токеном бота-репостера.
    expect(fetched).toContain(`https://api.telegram.org/bot${BOT}/getFile?file_id=p`);
    expect(fetched).toContain(`https://api.telegram.org/file/bot${BOT}/photos/file_7.jpg`);
    expect(fetched.filter((u) => u.includes('/getFile'))).toHaveLength(1);
  });

  it('перенос старых постов: файл не скачался — одна подпись, причина в логе без токена', async () => {
    fileThrows = failedFetch('file/bot<BOT>/photos/file_7.jpg');
    const r = await run(postPhotoToBulk);
    // Подпись дошла, картинка — нет: это видно в ответе, а не только в логе.
    expect(r.body).toMatchObject({ success: true, stats: { processed: 1, errors: 0, photosNotSent: 1 } });
    expect(maxCalls.map((c) => c.fn)).toEqual(['text']);
    expect(textSent()).toEqual([CAPTION]);
    expect(r.logged).toContain('пост 1: фото не скачалось из Telegram: файл не скачался: TypeError');
  });

  it('перенос старых постов: картинка не загрузилась в MAX — одна подпись', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 1, errors: 0, photosNotSent: 1 } });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo', 'text']);
    expect(textSent()).toEqual([CAPTION]);
    expect(r.logged).toContain('пост 1: картинка не загрузилась в MAX: 499: Network error');
  });

  it('вебхук: картинка не загрузилась, подпись — одна пометка ИИ: в MAX ничего, лог и ответ это говорят', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    const r = await run(() => postPhotoToWebhook(AI_LABEL));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo']);
    expect(sentToMax).toEqual([]);
    expect(r.logged).toContain('Подписи нет — в MAX ничего не ушло');
    expect(r.logged).not.toContain('подпись.');
  });

  it('вебхук: файл не скачался, подписи нет — в MAX ничего, лог не говорит про подпись', async () => {
    getFileReply = { ok: false, description: 'Bad Request: invalid file_id' };
    const r = await run(() => postPhotoToWebhook(null));
    expect(r.body).toMatchObject({ ok: false });
    expect(maxCalls).toEqual([]);
    // Лог называет, почему картинки нет, а не только то, что в MAX ничего не ушло.
    expect(r.logged).toContain(
      'фото поста не скачалось из Telegram: Telegram не отдал файл: Bad Request: invalid file_id. Подписи нет — в MAX ничего не ушло.',
    );
    expect(r.logged).not.toContain('подпись.');
  });

  it('перенос старых постов: картинка загрузилась, сообщение не подтверждено — подпись вторым постом не шлётся', async () => {
    useRealPhoto = true;
    sendThrows = new Error('MAX API 502');
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 0, errors: 1, photosNotSent: 0 } });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo']);
  });

  it('перенос старых постов: картинка не загрузилась — подпись уходит без пометки ИИ', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    forwardedCaption = `${CAPTION}\n\n${AI_LABEL}`;
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 1, photosNotSent: 1 } });
    expect(textSent()).toEqual([CAPTION]);
  });

  it('перенос старых постов: картинка не загрузилась, подписи нет — ошибка, а не пропуск', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    forwardedCaption = undefined;
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 0, skipped: 0, errors: 1, photosNotSent: 1 } });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo']);
    expect(sentToMax).toEqual([]);
    expect(r.logged).toContain('пост 1: картинка не загрузилась в MAX: 499: Network error. Подписи нет — в MAX ничего не ушло.');
  });

  it('вебхук: картинки нет и подпись MAX не подтвердил — ответ ok: false, лог говорит, что не дошло ничего', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    textReply = { ok: false, error: 'MAX API 503' };
    const r = await run(postPhotoToWebhook);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, error: 'MAX API 503' });
    expect(r.logged).toContain('картинка не загрузилась в MAX: 499: Network error. Подпись MAX тоже не подтвердил: MAX API 503. '
      + 'Если MAX не ответил, подпись могла дойти');
    expect(r.logged).not.toContain('ушла одна подпись');
  });

  it('вебхук: картинка не скачалась и канал MAX не настроен — лог не говорит, что подпись ушла', async () => {
    getFileReply = { ok: false, description: 'Bad Request: invalid file_id' };
    textReply = { ok: false, skipped: true, error: 'MAX_CHANNEL_ID not set' };
    const r = await run(postPhotoToWebhook);
    expect(r.body).toMatchObject({ ok: false });
    expect(r.logged).toContain('Подпись не отправлена: MAX_CHANNEL_ID not set.');
    expect(r.logged).not.toContain('ушла одна подпись');
  });

  it('перенос старых постов: картинки нет и подпись MAX не подтвердил — ошибка, а не перенесённый пост', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    textReply = { ok: false, error: 'MAX API 503' };
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 0, errors: 1, photosNotSent: 1 } });
    expect(r.logged).toContain('пост 1: картинка не загрузилась в MAX: 499: Network error. Подпись MAX тоже не подтвердил: MAX API 503. '
      + 'Если MAX не ответил, подпись могла дойти');
  });

  it('вебхук: картинка скачалась, канал MAX не настроен — пропуск, а не «пост мог дойти»', async () => {
    useRealPhoto = true;
    vi.stubEnv('MAX_CHANNEL_ID', '');
    const r = await run(postPhotoToWebhook);
    expect(r.body).toMatchObject({ ok: false, skipped: true, error: 'MAX_CHANNEL_ID not set' });
    expect(uploaded).toEqual([]);
    expect(sentToMax).toEqual([]);
    expect(r.logged).toBe('');
  });

  it('бот MAX не настроен: вебхук — пропуск без «пост мог дойти», перенос считает пропуск, а не ошибку', async () => {
    useRealPhoto = true;
    vi.stubEnv('MAX_BOT_TOKEN', '');
    const w = await run(postPhotoToWebhook);
    expect(w.body).toEqual({ ok: false, skipped: true, error: 'MAX_BOT_TOKEN not set' });
    expect(uploaded).toEqual([]);
    expect(w.logged).toBe('');
    const b = await run(postPhotoToBulk);
    expect(b.body).toMatchObject({ success: true, stats: { processed: 0, skipped: 1, errors: 0, photosNotSent: 0 } });
    expect(uploaded).toEqual([]);
    expect(sentToMax).toEqual([]);
  });

  it('перенос старых постов: картинка не загрузилась, подпись — одна пометка ИИ: в MAX ничего, лог не говорит про подпись', async () => {
    useRealPhoto = true;
    uploadThrows = new Error('499: Network error');
    forwardedCaption = AI_LABEL;
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 0, skipped: 0, errors: 1, photosNotSent: 1 } });
    expect(maxCalls.map((c) => c.fn)).toEqual(['photo']);
    expect(sentToMax).toEqual([]);
    expect(r.logged).toContain('пост 1: картинка не загрузилась в MAX: 499: Network error. Подписи нет — в MAX ничего не ушло.');
    expect(r.logged).not.toContain('Подпись MAX');
  });

  // Ответ сервера загрузки с кодом ниже 400 библиотека MAX принимает за успех,
  // даже когда картинки в нём нет: страница шлюза и пустое тело дают `{ token: undefined }`,
  // `{}` и объект ошибки — вложение без токена, адреса и размеров.
  it.each([
    ['страница шлюза или пустое тело', { token: undefined }],
    ['пустой объект', {}],
    ['объект ошибки', { error_code: 'upload.failed' }],
    ['пустой список размеров', { photos: {} }],
    ['размеров нет', { photos: null }],
  ])('сервер загрузки MAX ответил без картинки (%s) — пустое вложение не шлётся, уходит одна подпись', async (_name, answer) => {
    useRealPhoto = true;
    uploadAnswer = answer;
    const w = await run(() => postPhotoToWebhook(`${CAPTION}\n\n${AI_LABEL}`));
    expect(w.body).toMatchObject({ ok: true });
    expect(uploaded).toHaveLength(1);
    expect(sentToMax).toEqual([]);
    expect(textSent()).toEqual([CAPTION]);
    expect(w.logged).toContain('картинка не загрузилась в MAX: сервер загрузки не вернул картинку. В MAX ушла одна подпись.');

    maxCalls.length = 0;
    const b = await run(postPhotoToBulk);
    expect(b.body).toMatchObject({ success: true, stats: { processed: 1, errors: 0, photosNotSent: 1 } });
    expect(sentToMax).toEqual([]);
    expect(textSent()).toEqual([CAPTION]);
    expect(b.logged).toContain('пост 1: картинка не загрузилась в MAX: сервер загрузки не вернул картинку. В MAX ушла одна подпись.');
  });

  // Картинка в ответе загрузки бывает не только токеном. Что лежит внутри
  // размера, код не судит: строгая проверка отсекла бы настоящие картинки.
  it.each([
    ['размеры с токеном', { photos: { abc: { token: 'max-photo-token' } } }],
    ['размеры строкой', { photos: { abc: 'max-photo-token' } }],
    ['адрес', { url: 'https://i.oneme.ru/i?r=abc' }],
  ])('сервер загрузки MAX вернул картинку не токеном (%s) — пост уходит с картинкой', async (_name, answer) => {
    useRealPhoto = true;
    uploadAnswer = answer;
    const r = await run(postPhotoToWebhook);
    expect(r.body).toMatchObject({ ok: true });
    expect(sentToMax).toHaveLength(1);
    expect(sentToMax[0].extra).toEqual({ attachments: [{ type: 'image', payload: answer }], format: 'html' });
    expect(textSent()).toEqual([]);
    expect(r.logged).toBe('');

    const b = await run(postPhotoToBulk);
    expect(b.body).toMatchObject({ success: true, stats: { processed: 1, errors: 0, photosNotSent: 0 } });
    expect(sentToMax).toHaveLength(2);
    expect(textSent()).toEqual([]);
  });

  it('перенос старых постов: файл не скачался, подписи нет — ошибка, а не пропуск', async () => {
    getFileReply = { ok: false, description: 'Bad Request: invalid file_id' };
    forwardedCaption = undefined;
    const r = await run(postPhotoToBulk);
    expect(r.body).toMatchObject({ success: true, stats: { processed: 0, skipped: 0, errors: 1, photosNotSent: 1 } });
    expect(maxCalls).toEqual([]);
    expect(r.logged).toContain('пост 1: фото не скачалось из Telegram: Telegram не отдал файл: Bad Request: invalid file_id. Подписи нет — в MAX ничего не ушло.');
  });

  // Telegram хранит фото в нескольких размерах, от меньшего к большему: у
  // маленькой картинки размер один, у обычной — три и больше. В остальных
  // случаях переноса размеров два, а на двух «последний» и «второй» совпадают,
  // и пост с одним размером не проверяется вовсе.
  it.each([
    ['один размер', [{ file_id: 'only', width: 90, height: 90 }], 'only'],
    ['три размера', [
      { file_id: 's', width: 90, height: 60 }, { file_id: 'm', width: 320, height: 213 }, { file_id: 'l', width: 1280, height: 853 },
    ], 'l'],
  ])('перенос старых постов: у фото %s — пост уходит с картинкой, у Telegram запрошен самый большой', async (_name, photo, largest) => {
    useRealPhoto = true;
    forwardedPhoto = photo;
    const r = await run(postPhotoToBulk);
    expect(r.body).toEqual({ success: true, stats: { processed: 1, skipped: 0, errors: 0, photosNotSent: 0, total: 1 } });
    expect(fetched.filter((u) => u.includes('/getFile'))).toEqual([`https://api.telegram.org/bot${BOT}/getFile?file_id=${largest}`]);
    expect(uploaded).toHaveLength(1);
    expect(sentToMax).toHaveLength(1);
    expect(sentToMax[0].text).toBe(CAPTION);
    expect(sentToMax[0].extra).toMatchObject({ attachments: [{ type: 'image', payload: { token: 'max-upload-token' } }] });
    expect(textSent()).toEqual([]);
    expect(r.logged).toBe('');
  });

  // Остальные случаи переносят один пост с номером 1: счётчик, ставший флагом,
  // и лог с номером начала или конца диапазона на одном посте не видны.
  it('перенос старых постов: несколько постов за вызов — счёт по каждому посту, лог называет номер своего поста', async () => {
    useRealPhoto = true;
    // 5 — фото не скачалось, подпись есть; 6 — фото дошло; 7 — фото не
    // скачалось, подписи нет; 8 и 9 — сообщения нет; 10 — картинка загружена,
    // MAX сообщение не подтвердил; 11 и 12 — стикеры, такой тип не переносится.
    forwardedFor = (id) => {
      if (id === 8 || id === 9) return { ok: false, description: 'Bad Request: message to forward not found' };
      if (id === 11 || id === 12) return { ok: true, result: { message_id: 900 + id, sticker: { file_id: `st${id}` } } };
      return {
        ok: true,
        result: {
          message_id: 900 + id,
          photo: [{ file_id: `small${id}`, width: 1, height: 1 }, { file_id: `p${id}`, width: 10, height: 10 }],
          caption: id === 7 ? undefined : `Пост ${id}.`,
        },
      };
    };
    getFileFor = (fileId) => (fileId === 'p5' || fileId === 'p7'
      ? { ok: false, description: 'Bad Request: invalid file_id' }
      : { ok: true, result: { file_path: 'photos/file_7.jpg', file_size: PIXEL.length } });
    sendThrowsOnText = 'Пост 10.';
    const r = await run(() => postPhotoToBulk(5, 12));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ success: true, stats: { processed: 2, skipped: 4, errors: 2, photosNotSent: 2, total: 8 } });
    // Подпись поста 5 ушла одна; посты 6 и 10 ушли в клиент MAX с картинкой.
    expect(textSent()).toEqual(['Пост 5.']);
    expect(sentToMax.map((m) => m.text)).toEqual(['Пост 6.', 'Пост 10.']);
    expect(logs.filter((l) => l.startsWith('[reposter/bulk]'))).toEqual([
      '[reposter/bulk] пост 5: фото не скачалось из Telegram: Telegram не отдал файл: Bad Request: invalid file_id. В MAX ушла одна подпись.',
      '[reposter/bulk] пост 7: фото не скачалось из Telegram: Telegram не отдал файл: Bad Request: invalid file_id. Подписи нет — в MAX ничего не ушло.',
    ]);
  });
});
