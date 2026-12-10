/**
 * Пометка «Иллюстрация создана ИИ» на постах каналов (решение владельца 10.12,
 * вариант 1 по умолчанию).
 *
 * Правило: пометка стоит там и только там, где картинка модели на деле ушла.
 * Судится вызовом — что ушло в Telegram (тело запроса Bot API) и что в MAX
 * (тело запроса к MAX), а не текстом исходника.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn(async (_sql: unknown, _params?: unknown) => ({ rows: [], rowCount: 0 }));
vi.mock('@/lib/database', () => ({ query: (sql: unknown, params?: unknown) => queryMock(sql, params) }));

/** Обложка, которую вернёт resolveCoverImage в этом тесте. */
let cover: { url: string; source: string; prompt?: string } = {
  url: 'https://image.pollinations.ai/prompt/kamchatka?seed=1', source: 'pollinations',
};
const coverCalls: unknown[][] = [];
vi.mock('@/lib/notifications/cover-image', () => ({
  resolveCoverImage: async (...args: unknown[]) => { coverCalls.push(args); return cover; },
}));

vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callAIWithModelDirect: async () => (
    '<b>Перевалы закрыты после метели</b>\n\nСпасатели просят не выходить на маршруты до конца недели. '
    + 'Проверьте прогноз перед выходом и оставьте маршрут близким. Экстренный номер — 112.'
  ),
  callAIQuality: async () => (
    '<b>Авиакомпании добавили рейсы на Камчатку</b>\n\nЛетом прибавится прямых рейсов из Москвы и Новосибирска. '
    + 'Билеты уже в продаже.\n\n#Путешествия #Туризм #Камчатка'
  ),
}));

// Судья фактов не зовёт модель: тест про картинку, а не про проверку фактов.
vi.mock('@/lib/agents/fact-check', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/fact-check')>()),
  unsourcedPercents: () => [],
  unsupportedClaims: async () => [],
}));

/** Что ушло в канал MAX (maxChannelPost → maxFetch): текст и картинка. */
interface MaxSent { text: string; image: string | null }
const maxSent: MaxSent[] = [];
vi.mock('@/lib/max/max-fetch', () => ({
  maxFetch: async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { text: string; attachments?: Array<{ payload: { url: string } }> };
    maxSent.push({ text: body.text, image: body.attachments?.[0]?.payload.url ?? null });
    return new Response(JSON.stringify({ message: { body: { mid: 'm1' } } }));
  },
}));

/** Что ушло в канал MAX репостером. */
const reposted: Array<{ kind: 'text' | 'photo'; text: string }> = [];
vi.mock('@/lib/notifications/max-channel', () => ({
  maxPostToChannel: async (text: string) => { reposted.push({ kind: 'text', text }); return { ok: true }; },
  maxPostPhotoToChannel: async (_url: string, caption: string) => { reposted.push({ kind: 'photo', text: caption }); return { ok: true }; },
}));

/** Что ушло в Telegram: метод Bot API и подпись или текст. */
interface TgSent { method: string; text: string; photo: string | null }
const tgSent: TgSent[] = [];
/** Telegram откажет в sendPhoto для этих адресов картинок (по имени файла). */
let tgRefusePhotoFrom: string[] = [];
/** Последний адрес, скачанный для загрузки в sendPhoto. */
let lastFetchedPhoto: string | null = null;
/** Эти картинки не скачиваются для загрузки (по части адреса). */
let fetchFailFrom: string[] = [];
/** Эти методы Bot API Telegram отвергает. */
let tgRefuseMethods: string[] = [];

function readTgBody(method: string, body: unknown): TgSent {
  if (body instanceof FormData) {
    const caption = body.get('caption');
    const media = body.get('media');
    const photo = body.get('photo');
    const text = typeof caption === 'string'
      ? caption
      : typeof media === 'string'
        ? (JSON.parse(media) as Array<{ caption?: string }>).map((m) => m.caption ?? '').filter(Boolean).join('\n')
        : '';
    return { method, text, photo: photo instanceof Blob ? lastFetchedPhoto : null };
  }
  const json = JSON.parse(String(body)) as { text?: string; caption?: string; photo?: string; media?: Array<{ caption?: string }> };
  return {
    method,
    text: json.caption ?? json.text ?? (json.media ?? []).map((m) => m.caption ?? '').filter(Boolean).join('\n'),
    photo: json.photo ?? null,
  };
}

import { AI_IMAGE_LABEL, AI_IMAGE_LABEL_HTML, aiImageLabelOverflow, coverMadeByAi, fitBodyWithTail, imageUrlMadeByAi, stripAiImageLabel, withAiImageLabel, withAiImageLabelMax } from '@/lib/notifications/ai-image-label';
import { withAiChannelFooter } from '@/lib/notifications/ai-channel-footer';
import { repairTelegramHtml, TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';
import { postAINewsToChannel, postToAllChannels, postSafetyToChannel, postTravelNewsToChannel, tgPostPhoto } from '@/lib/notifications/telegram-channel';
import { publishManualChannelPost } from '@/lib/notifications/manual-channel-post';
import { POST as reposterWebhook } from '@/app/api/bots/reposter/webhook/route';

const POLL = 'https://image.pollinations.ai/prompt/kamchatka%20volcano?width=1280&height=720&seed=7&nologo=true';
const REAL = 'https://vedarai.ru/images/places/avacha.jpg';
const REAL_2 = 'https://vedarai.ru/images/places/koryaksky.jpg';
const TEXT =
  'Авачинский вулкан открыт для восхождения. Выход с приюта в шесть утра, '
  + 'подъём занимает около шести часов. Регистрация в МЧС обязательна до выхода.';

beforeEach(() => {
  maxSent.length = 0;
  reposted.length = 0;
  tgSent.length = 0;
  coverCalls.length = 0;
  tgRefusePhotoFrom = [];
  lastFetchedPhoto = null;
  fetchFailFrom = [];
  tgRefuseMethods = [];
  cover = { url: POLL, source: 'pollinations' };
  queryMock.mockClear();
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
  vi.stubEnv('TELEGRAM_CHANNEL_ID', '@kamchatka_real');
  vi.stubEnv('TELEGRAM_AI_CHANNEL_ID', '@vedar_ai');
  vi.stubEnv('MAX_BOT_TOKEN', 'max-test-token');
  vi.stubEnv('MAX_CHANNEL_ID', '-100');
  vi.stubEnv('MAX_CHANNEL_LINK', '');
  vi.stubEnv('TELEGRAM_CHANNEL_LINK', '');
  vi.stubEnv('REPOSTER_WEBHOOK_SECRET', 'test-secret');
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    if (u.includes('aif.ru')) return new Response('', { status: 503 });
    if (!u.includes('/bot')) {
      if (fetchFailFrom.some((p) => u.includes(p))) return new Response('', { status: 404 });
      lastFetchedPhoto = u;
      return new Response(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'content-type': 'image/jpeg' } });
    }
    const method = u.slice(u.lastIndexOf('/') + 1);
    if (method === 'getFile') return new Response(JSON.stringify({ ok: false, description: 'file is too big' }));
    const sent = readTgBody(method, init?.body);
    if (tgRefuseMethods.includes(method)) {
      return new Response(JSON.stringify({ ok: false, description: 'Bad Request: group send failed' }));
    }
    if (method === 'sendPhoto' && tgRefusePhotoFrom.some((p) => (sent.photo ?? '').includes(p))) {
      return new Response(JSON.stringify({ ok: false, description: 'Bad Request: wrong file identifier' }));
    }
    tgSent.push(sent);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 77, chat: { id: -1005551230, type: 'channel' } } }));
  }));
});

const labeled = (s: string) => s.includes(AI_IMAGE_LABEL);

describe('чья картинка — модели', () => {
  it('у каждого источника обложки свой ответ: оба источника рисует модель', () => {
    expect(coverMadeByAi('qwen-image')).toBe(true);
    expect(coverMadeByAi('pollinations')).toBe(true);
    // Источника, которого тип не знает, модель не рисовала — ответа «да» он не получит.
    expect(coverMadeByAi('real' as never)).toBe(false);
  });

  it('адрес Pollinations — картинка модели, свой снимок и чужой похожий хост — нет', () => {
    expect(imageUrlMadeByAi(POLL)).toBe(true);
    expect(imageUrlMadeByAi('https://IMAGE.POLLINATIONS.AI./prompt/x')).toBe(true);
    expect(imageUrlMadeByAi('https://cdn.image.pollinations.ai/prompt/x')).toBe(true);
    // Другие адреса той же модели (ревью 10.12): ссылка-приглашение уводит на
    // картинку, новый хост API отдаёт её же.
    expect(imageUrlMadeByAi('https://pollinations.ai/p/kamchatka-volcano')).toBe(true);
    expect(imageUrlMadeByAi('https://gen.pollinations.ai/image/kamchatka')).toBe(true);
    expect(imageUrlMadeByAi(REAL)).toBe(false);
    expect(imageUrlMadeByAi('https://image.pollinations.ai.example.com/prompt/x')).toBe(false);
    expect(imageUrlMadeByAi('https://pollinations.ai.example.com/p/x')).toBe(false);
    expect(imageUrlMadeByAi('https://notpollinations.ai/p/x')).toBe(false);
    expect(imageUrlMadeByAi('/images/places/avacha.jpg')).toBe(false);
    expect(imageUrlMadeByAi(null)).toBe(false);
    expect(imageUrlMadeByAi('')).toBe(false);
  });
});

describe('подпись с пометкой влезает в предел Telegram', () => {
  it('короткая подпись — тело целиком, пометка последней строкой', () => {
    expect(withAiImageLabel(TEXT, TELEGRAM_CAPTION_LIMIT)).toBe(`${TEXT}\n\n${AI_IMAGE_LABEL_HTML}`);
  });

  it('длинная подпись с & и < — после починки отправкой не длиннее 1024, пометка на месте', () => {
    const body = `<b>Сводка</b> ${'Тропа & ручей < 5 км, вода > 10 °C. '.repeat(60)}`;
    const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(asSent.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(asSent.startsWith('<b>Сводка</b>')).toBe(true);
  });

  it('незакрытый тег тела закрывается до пометки: пометка не становится жирной', () => {
    const out = fitBodyWithTail(`<b>${'Долина гейзеров открыта. '.repeat(80)}`, AI_IMAGE_LABEL_HTML, TELEGRAM_CAPTION_LIMIT);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(asSent.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent).toMatch(/<\/b>\n\n<i>Иллюстрация создана ИИ<\/i>$/);
  });

  it('закрывающие теги глубокой вложенности не влезли в запас починки — тело ужимается ещё раз', () => {
    // Четыре вложенных цитаты: закрывающие теги — 52 знака, а запас починки — 48.
    // Первая обрезка выходит за предел; итог обязан в него вернуться, не потеряв пометку.
    const deep = `<blockquote><blockquote><blockquote><blockquote><b>${'Вулкан проснулся, пепел к северу. '.repeat(60)}`;
    const out = withAiImageLabel(deep, TELEGRAM_CAPTION_LIMIT);
    expect(out.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(repairTelegramHtml(out, Number.MAX_SAFE_INTEGER)).toBe(out);
    expect(out.endsWith(`</blockquote>\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
  });

  it('подвал AI-канала: тело, пометка, подвал — в этом порядке и в пределе', () => {
    const body = `<b>Новая модель</b> ${'Модель обучена на 1 000 000 примеров & отвечает быстрее. '.repeat(40)}`;
    const out = withAiChannelFooter(body, TELEGRAM_CAPTION_LIMIT, repairTelegramHtml, AI_IMAGE_LABEL_HTML);
    const plain = withAiChannelFooter(body, TELEGRAM_CAPTION_LIMIT, repairTelegramHtml);
    const footer = plain.slice(plain.lastIndexOf('\n\n') + 2);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(asSent.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent.endsWith(`${AI_IMAGE_LABEL_HTML}\n\n${footer}`)).toBe(true);
  });

  it('перелёт в несколько знаков стоит нескольких знаков, а не запаса починки: ссылка в конце остаётся', () => {
    // Ревью 10.12: подпись в 995 знаков со ссылкой в конце теряла 50–75 знаков
    // и ссылку целиком — тело резалось с запасом под теги починки.
    const link = '<a href="https://vedarai.ru/routes">Маршруты на Ведаре</a>';
    let body = '';
    while (body.length + link.length < 995) body += 'Тропа открыта. ';
    body = `${body.slice(0, 995 - link.length - 1).trimEnd()} ${link}`;
    expect(body.length).toBeGreaterThan(990);
    expect(repairTelegramHtml(body, TELEGRAM_CAPTION_LIMIT)).toBe(body);

    const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    expect(out.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
    expect(out).toContain('<a href="https://vedarai.ru/routes">');
    // Тело теряет не больше, чем не влезло, плюс хвост до границы слова.
    expect(out.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    expect(repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT)).toBe(out);
  });

  it('срез тела не попадает внутрь тега: ссылка уходит целиком или не уходит, обломка «<a» нет', () => {
    const link = '<a href="https://vedarai.ru/routes/kamchatka-avachinsky-volcano-climb-guide">Маршрут</a>';
    let body = '';
    while (body.length < 960) body += 'Тропа открыта. ';
    body = `${body.slice(0, 1000 - link.length - 1).trimEnd()} ${link}`;
    const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    expect(out.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(out).not.toContain('&lt;');
    expect(repairTelegramHtml(out, Number.MAX_SAFE_INTEGER)).toBe(out);
  });

  it('срез сам не рвёт &…;: починке, которая не экранирует, обломок «&am» не приходит', () => {
    // Настоящая починка экранирует обломок, итог перелетает, и срез повторяется
    // короче. Здесь починка режет с тем же запасом, но не экранирует: тогда
    // целость сущности держит только сам срез.
    const keepAsIs = (t: string, limit: number): string => (t.length <= limit ? t : t.slice(0, Math.max(0, limit - 48)));
    for (let pad = 0; pad < 10; pad++) {
      const body = `${'Тропа открыта. '.repeat(40)}${'ж'.repeat(pad)}${'слово&amp;'.repeat(60)}`;
      const out = fitBodyWithTail(body, AI_IMAGE_LABEL_HTML, TELEGRAM_CAPTION_LIMIT, keepAsIs);
      expect(out.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(out).not.toMatch(/&(?:a|am|amp)…/);
      expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
      expect(out.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    }
  });

  it('срез тела не попадает внутрь &…;: обломка вида «&am» нет', () => {
    // Хвост без пробелов длиннее 200 знаков: граница слова срез не спасает.
    // Сдвиг на 0–9 знаков ставит предел на каждую позицию внутри `&amp;`.
    for (let pad = 0; pad < 10; pad++) {
      const body = `${'Тропа открыта. '.repeat(40)}${'ж'.repeat(pad)}${'слово&amp;'.repeat(60)}`;
      const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
      expect(out.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(out).not.toMatch(/&amp;(?:a|am|amp)…/);
      expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
      expect(out.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    }
  });

  it('сколько знаков не помещается с пометкой: короткая подпись — ноль, длинная — перелёт', () => {
    expect(aiImageLabelOverflow(TEXT, TELEGRAM_CAPTION_LIMIT)).toBe(0);
    const body = 'а'.repeat(1000);
    expect(aiImageLabelOverflow(body, TELEGRAM_CAPTION_LIMIT)).toBe(1000 + 2 + AI_IMAGE_LABEL_HTML.length - TELEGRAM_CAPTION_LIMIT);
    expect(aiImageLabelOverflow('а'.repeat(TELEGRAM_CAPTION_LIMIT - 2 - AI_IMAGE_LABEL_HTML.length), TELEGRAM_CAPTION_LIMIT)).toBe(0);
    // `&` вырастает в `&amp;` при отправке — перелёт меряется по отправленному.
    expect(aiImageLabelOverflow('&'.repeat(200), TELEGRAM_CAPTION_LIMIT)).toBe(200 * 5 + 2 + AI_IMAGE_LABEL_HTML.length - TELEGRAM_CAPTION_LIMIT);
  });

  it('MAX предела подписи нет: пометка дописывается целиком', () => {
    expect(withAiImageLabelMax(`${TEXT}\n`)).toBe(`${TEXT}\n\n${AI_IMAGE_LABEL_HTML}`);
  });
});

describe('снять пометку с подписи без картинки', () => {
  it('строка пометки уходит — и текстом, и в теге; лишних пустых строк нет', () => {
    expect(stripAiImageLabel(`${TEXT}\n\n${AI_IMAGE_LABEL}`)).toBe(TEXT);
    expect(stripAiImageLabel(`${TEXT}\n\n${AI_IMAGE_LABEL_HTML}\n\nПодвал`)).toBe(`${TEXT}\n\nПодвал`);
  });

  it('пометка внутри фразы — не пометка; текст без пометки не меняется', () => {
    const quoted = `Подпись «${AI_IMAGE_LABEL}» ставит канал под рисунком модели.`;
    expect(stripAiImageLabel(quoted)).toBe(quoted);
    expect(stripAiImageLabel(`${TEXT}\n\n\n`)).toBe(`${TEXT}\n\n\n`);
  });
});

describe('пост во все каналы: пометка там, где ушла картинка модели', () => {
  it('картинка Pollinations — пометка и в Telegram, и в MAX', async () => {
    const r = await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: POLL });
    expect(r.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(POLL);
    expect(maxSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
  });

  it('слово публикатора «модель» — пометка и при своём адресе картинки', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: REAL, photoByAi: true });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(labeled(tgSent[0].text)).toBe(true);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('адрес Pollinations сильнее слова «не модель»', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: POLL, photoByAi: false });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(labeled(tgSent[0].text)).toBe(true);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('настоящий снимок — пометки нет нигде', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: REAL });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('Telegram не взял картинку модели — куратор-фото уходит без пометки; MAX с картинкой модели — с пометкой', async () => {
    tgRefusePhotoFrom = ['pollinations'];
    const r = await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: POLL, fallbackPhotoUrl: REAL });
    expect(r.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent).toHaveLength(1);
    expect(tgSent[0].method).toBe('sendPhoto');
    expect(tgSent[0].photo).toBe(REAL);
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(maxSent[0].image).toBe(POLL);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('Telegram откатился на текст — текст без пометки', async () => {
    tgRefusePhotoFrom = ['pollinations', 'koryaksky'];
    const r = await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrl: POLL, fallbackPhotoUrl: REAL_2 });
    expect(r.photo).toBe('text_only');
    expect(tgSent.map((s) => s.method)).toEqual(['sendMessage']);
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('альбом настоящих снимков — пометки нет ни в Telegram, ни в MAX', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, REAL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.length).toBeGreaterThan(0);
    expect(tgSent.some((s) => labeled(s.text))).toBe(false);
    expect(maxSent[0].image).toBe(REAL);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('альбом с картинкой модели первым кадром — пометка и в Telegram, и в MAX', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, REAL] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(POLL);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('картинка модели вторым кадром — пометка в Telegram; в MAX ушёл настоящий снимок — без неё', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(labeled(tgSent[0].text)).toBe(true);
    expect(maxSent[0].image).toBe(REAL);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('кадр модели не скачался, альбом ушёл без него — в Telegram пометки нет', async () => {
    fetchFailFrom = ['pollinations'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL, REAL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('кадр модели не скачался, альбом ушёл ссылками целиком — пометка есть', async () => {
    fetchFailFrom = ['pollinations', 'koryaksky'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL, REAL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
  });

  it('альбом из одной картинки модели — одиночное фото с пометкой', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('альбом не ушёл: одиночное фото модели — с пометкой, откат на текст — без неё', async () => {
    tgRefuseMethods = ['sendMediaGroup'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, REAL] });
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);

    tgSent.length = 0;
    tgRefusePhotoFrom = ['pollinations'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, REAL] });
    expect(tgSent.map((s) => s.method)).toEqual(['sendMessage']);
    expect(labeled(tgSent[0].text)).toBe(false);

    tgSent.length = 0;
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL] });
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('текстовый пост — пометки нет', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMessage']);
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(labeled(maxSent[0].text)).toBe(false);
  });
});

describe('одна картинка в Telegram: пометка только при первой попытке', () => {
  it('ушла картинка модели — с пометкой; откат на другое фото — исходная подпись', async () => {
    const labeledCaption = withAiImageLabel(TEXT, TELEGRAM_CAPTION_LIMIT);
    await tgPostPhoto('@kamchatka_real', POLL, TEXT, undefined, REAL, { aiLabeledCaption: labeledCaption });
    expect(tgSent[0].text).toBe(labeledCaption);

    tgSent.length = 0;
    tgRefusePhotoFrom = ['pollinations'];
    await tgPostPhoto('@kamchatka_real', POLL, TEXT, undefined, REAL, { aiLabeledCaption: labeledCaption });
    expect(tgSent).toHaveLength(1);
    expect(tgSent[0].text).toBe(TEXT);
  });
});

describe('пост о безопасности: картинка модели помечена', () => {
  it('обложка Pollinations — пометка в Telegram и MAX; картинка заказана без умного пути', async () => {
    const r = await postSafetyToChannel();
    expect(r.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(coverCalls).toHaveLength(1);
    expect(coverCalls[0][3]).toMatchObject({ skipSmartImage: true });
    expect(tgSent[0].method).toBe('sendPhoto');
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(POLL);
    expect(labeled(maxSent[0].text)).toBe(true);
  });
});

const FINDING = {
  domain: 'travel_industry' as const,
  summary: 'Авиакомпании добавили летние рейсы на Камчатку из Москвы и Новосибирска.',
  signals: [{ title: 'Новые рейсы на Камчатку', url: 'https://example.org/news', snippet: 'Летом прибавится прямых рейсов из Москвы и Новосибирска.', source: 'test' }],
  urgency: 'notable' as const,
  action_items: [],
};
const QWEN = 'https://dashscope-result.oss.aliyuncs.com/cover.png';

describe('новости туризма: обложка модели помечена по её источнику', () => {
  it('обложка Qwen-Image со своим адресом — пометка в Telegram и MAX', async () => {
    cover = { url: QWEN, source: 'qwen-image' };
    const r = await postTravelNewsToChannel(FINDING);
    expect(r.ok, r.error).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent[0].method).toBe('sendPhoto');
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(QWEN);
    expect(labeled(maxSent[0].text)).toBe(true);
  });
});

describe('AI-канал: пометка между телом и подвалом, откат на текст — без неё', () => {
  it('обложка модели ушла — пометка перед подвалом', async () => {
    cover = { url: QWEN, source: 'qwen-image' };
    const r = await postAINewsToChannel({ ...FINDING, domain: 'ai_tech' }, { skipLLM: true });
    expect(r.ok, r.error).toBe(true);
    expect(tgSent).toHaveLength(1);
    expect(tgSent[0].method).toBe('sendPhoto');
    const plain = withAiChannelFooter('x', TELEGRAM_CAPTION_LIMIT, repairTelegramHtml);
    const footer = plain.slice(plain.indexOf('\n\n') + 2);
    expect(tgSent[0].text.endsWith(`${AI_IMAGE_LABEL_HTML}\n\n${footer}`)).toBe(true);
    expect(tgSent[0].text.length).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
  });

  it('Telegram не взял обложку — текст без пометки, подвал на месте', async () => {
    cover = { url: QWEN, source: 'qwen-image' };
    tgRefusePhotoFrom = ['dashscope'];
    await postAINewsToChannel({ ...FINDING, domain: 'ai_tech' }, { skipLLM: true });
    expect(tgSent.map((s) => s.method)).toEqual(['sendMessage']);
    expect(labeled(tgSent[0].text)).toBe(false);
    const plain = withAiChannelFooter('x', TELEGRAM_CAPTION_LIMIT, repairTelegramHtml);
    expect(tgSent[0].text.endsWith(plain.slice(plain.indexOf('\n\n') + 2))).toBe(true);
  });
});

describe('ручной пост', () => {
  it('обложка модели — пометка в Telegram и в MAX', async () => {
    cover = { url: 'https://dashscope-result.oss.aliyuncs.com/cover.png', source: 'qwen-image' };
    const published = await publishManualChannelPost({ channel: 'travel', text: TEXT, toMax: true });
    expect(published.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent[0].method).toBe('sendPhoto');
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
  });

  it('альбом своих снимков — пометки нет', async () => {
    const published = await publishManualChannelPost({
      channel: 'travel', text: TEXT, toMax: true, photos: ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'],
    });
    expect(published.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.some((s) => labeled(s.text))).toBe(false);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('кадр модели первым в альбоме — пометка в Telegram и в MAX', async () => {
    const published = await publishManualChannelPost({
      channel: 'travel', text: TEXT, toMax: true, photos: [POLL, '/images/places/koryaksky.jpg'],
    });
    expect(published.ok).toBe(true);
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent[0].method).toBe('sendMediaGroup');
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(POLL);
    expect(maxSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
  });

  it('повтор поста догоняет MAX: кадр модели первым в альбоме — с пометкой', async () => {
    // Telegram уже публиковал этот пост, MAX — нет: уходит только MAX.
    queryMock.mockImplementationOnce(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 }));
    const published = await publishManualChannelPost({
      channel: 'travel', text: TEXT, toMax: true, photos: [POLL, '/images/places/koryaksky.jpg'],
    });
    expect(published).toMatchObject({ ok: true, duplicate: true });
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(1);
    expect(maxSent[0].image).toBe(POLL);
    expect(maxSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
  });

  it('текст с пометкой не помещается — отказ с числом лишних знаков, ничего не ушло', async () => {
    const text = `${'Долина гейзеров открыта для посещения. '.repeat(30)}`.slice(0, 1000);
    const published = await publishManualChannelPost({ channel: 'travel', text, toMax: true });
    expect(published.ok).toBe(false);
    expect(published.error).toContain('Иллюстрация создана ИИ');
    expect(published.error).toContain(`лишних знаков: ${aiImageLabelOverflow(text, TELEGRAM_CAPTION_LIMIT)}`);
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(0);

    const albumRefused = await publishManualChannelPost({
      channel: 'travel', text, toMax: true, photos: ['/images/places/avacha.jpg', POLL],
    });
    expect(albumRefused.ok).toBe(false);
    expect(albumRefused.error).toContain('уберите картинку модели из photos');
    expect(tgSent).toHaveLength(0);
  });

  it('длинный текст без картинки модели не отказывается: альбом своих снимков уходит', async () => {
    const text = `${'Долина гейзеров открыта для посещения. '.repeat(30)}`.slice(0, 1000);
    const published = await publishManualChannelPost({
      channel: 'travel', text, toMax: true, photos: ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'],
    });
    expect(published.ok).toBe(true);
    expect(tgSent[0].method).toBe('sendMediaGroup');
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('текст, который помещается с пометкой, уходит целиком', async () => {
    const text = `${'Долина гейзеров открыта для посещения. '.repeat(30)}`.slice(0, 990).trimEnd();
    const published = await publishManualChannelPost({ channel: 'travel', text, toMax: true });
    expect(published.ok).toBe(true);
    expect(tgSent[0].text).toBe(`${text}\n\n${AI_IMAGE_LABEL_HTML}`);
  });
});

describe('репостер', () => {
  async function webhook(post: Record<string, unknown>): Promise<number> {
    const res = await reposterWebhook(new NextRequest('http://localhost/api/bots/reposter/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-secret' },
      body: JSON.stringify({ update_id: 1, channel_post: { message_id: 5, chat: { id: -1005551230, type: 'channel' }, date: 1, ...post } }),
    }));
    return res.status;
  }

  it('файл картинки не получен — в MAX уходит подпись без пометки', async () => {
    const status = await webhook({
      photo: [{ file_id: 'p', file_unique_id: 'p', width: 10, height: 10 }],
      caption: `${TEXT}\n\n${AI_IMAGE_LABEL}`,
    });
    expect(status).toBe(200);
    expect(reposted).toHaveLength(1);
    expect(reposted[0].kind).toBe('text');
    expect(labeled(reposted[0].text)).toBe(false);
    expect(reposted[0].text).toContain('Авачинский вулкан открыт');
  });
});
