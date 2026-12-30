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
/** На каком по счёту тексте (с нуля) MAX откажет репостеру; skipped — MAX не настроен. */
let repostRefuse: { at: number; skipped?: boolean } | null = null;
vi.mock('@/lib/notifications/max-channel', () => ({
  maxPostToChannel: async (text: string) => {
    if (repostRefuse && repostRefuse.at === reposted.length) {
      return repostRefuse.skipped
        ? { ok: false, skipped: true, error: 'MAX_CHANNEL_ID not set' }
        : { ok: false, error: 'MAX API 429' };
    }
    reposted.push({ kind: 'text', text });
    return { ok: true };
  },
  maxPostPhotoToChannel: async (_url: string, caption: string) => { reposted.push({ kind: 'photo', text: caption }); return { ok: true }; },
}));

/** Что ушло в Telegram: метод Bot API, подпись или текст, кадры альбома. */
interface TgSent { method: string; text: string; photo: string | null; frames: string[] }
const tgSent: TgSent[] = [];
/** Telegram откажет в sendPhoto для этих адресов картинок (по имени файла). */
let tgRefusePhotoFrom: string[] = [];
/** Последний адрес, скачанный для загрузки в sendPhoto. */
let lastFetchedPhoto: string | null = null;
/** Все адреса картинок, скачанные для загрузки, по порядку. */
const fetchedPhotos: string[] = [];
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
    // Альбом загрузкой: кадр — имя приложенного файла (attach://p0, p1, …).
    const frames = typeof media === 'string'
      ? (JSON.parse(media) as Array<{ media: string }>).map((m) => {
        const file = body.get(m.media.replace('attach://', ''));
        return file instanceof File ? file.name : '';
      })
      : [];
    return { method, text, photo: photo instanceof Blob ? lastFetchedPhoto : null, frames };
  }
  const json = JSON.parse(String(body)) as { text?: string; caption?: string; photo?: string; media?: Array<{ caption?: string; media?: string }> };
  return {
    method,
    text: json.caption ?? json.text ?? (json.media ?? []).map((m) => m.caption ?? '').filter(Boolean).join('\n'),
    photo: json.photo ?? null,
    frames: (json.media ?? []).map((m) => m.media ?? ''),
  };
}

import { AI_IMAGE_LABEL, AI_IMAGE_LABEL_HTML, aiImageLabelOverflow, coverMadeByAi, fitBodyWithTail, imageUrlMadeByAi, stripAiImageLabel, withAiImageLabel, withAiImageLabelMax } from '@/lib/notifications/ai-image-label';
import { withAiChannelFooter } from '@/lib/notifications/ai-channel-footer';
import { repairTelegramHtml, telegramVisibleLength, TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';
import { postAINewsToChannel, postKuzmichTour, postToAllChannels, postSafetyToChannel, postTravelNewsToChannel, tgPostPhoto } from '@/lib/notifications/telegram-channel';
import { ALBUM_AI_FRAME_REFUSAL, publishManualChannelPost } from '@/lib/notifications/manual-channel-post';
import { POST as reposterWebhook } from '@/app/api/bots/reposter/webhook/route';
import { postTourToChannel } from '@/lib/notifications/tour-channel-post';

const POLL = 'https://image.pollinations.ai/prompt/kamchatka%20volcano?width=1280&height=720&seed=7&nologo=true';
const REAL = 'https://vedarai.ru/images/places/avacha.jpg';
const REAL_2 = 'https://vedarai.ru/images/places/koryaksky.jpg';
const TEXT =
  'Авачинский вулкан открыт для восхождения. Выход с приюта в шесть утра, '
  + 'подъём занимает около шести часов. Регистрация в МЧС обязательна до выхода.';

beforeEach(() => {
  // Каналы Telegram закрыты с 01.01.2027 по Камчатке (telegram-channels-guard): отправку судим датой до срока.
  vi.setSystemTime(new Date('2026-12-20T00:00:00Z'));
  maxSent.length = 0;
  reposted.length = 0;
  repostRefuse = null;
  tgSent.length = 0;
  coverCalls.length = 0;
  tgRefusePhotoFrom = [];
  lastFetchedPhoto = null;
  fetchedPhotos.length = 0;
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
      fetchedPhotos.push(u);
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
/** Длина подписи так, как её считает Bot API: видимый текст после разбора разметки. */
const V = telegramVisibleLength;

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
  const LIMIT = TELEGRAM_CAPTION_LIMIT;
  const BIG = Number.MAX_SAFE_INTEGER;
  /** Тело, которое после починки отправкой занимает ровно `len` видимых знаков. */
  const bodyOf = (head: string, len: number): string => {
    let body = head;
    while (V(repairTelegramHtml(body, BIG)) < len - 30) body += 'Спасатели просят не выходить. ';
    while (V(repairTelegramHtml(body, BIG)) < len) body += 'ж';
    return body;
  };
  const room = LIMIT - 2 - V(AI_IMAGE_LABEL_HTML);

  it('подпись, которая влезает видимым текстом, уходит целиком: ссылки и «&» в счёт не идут (11.12)', () => {
    // Сырой длиной HTML такая подпись длиннее 1024, видимым текстом — нет.
    // Telegram принимает её целиком; прежняя мера резала тело вместе со ссылками.
    const link = (i: number) => `<a href="https://vedarai.ru/routes/${'r'.repeat(100)}-${i}">маршрут ${i}</a>`;
    const body = `<b>Тропы открыты</b>\n\n${'Тропа &amp; ручей открыты. '.repeat(30).trim()}\n${link(1)} · ${link(2)}`;
    expect(body.length).toBeGreaterThan(LIMIT);
    expect(V(body) + 2 + V(AI_IMAGE_LABEL_HTML)).toBeLessThanOrEqual(LIMIT);
    expect(withAiImageLabel(body, LIMIT)).toBe(`${body}\n\n${AI_IMAGE_LABEL_HTML}`);
    expect(aiImageLabelOverflow(body, LIMIT)).toBe(0);
  });

  it('закрывающий тег без пары: «помещается» одной мерой и для отказа, и для среза', () => {
    // Починка не идемпотентна: выброшенный </i> оставляет лишний перевод
    // строки, и его сжимает только второй проход. Отказ мерил двумя проходами,
    // срез — одним: при «лишних знаков 0» текст владельца резался молча.
    const link = '<a href="https://vedarai.ru/news/klyuch">Читать на Ведаре</a>';
    let checkedWhole = 0;
    for (const lead of ['<b>Ключевской</b>\n\n</i>\n', '</b>  ', '']) {
      for (let len = 985; len <= 1010; len++) {
        const text = `${lead}${'ж'.repeat(len - V(lead) - V(link))}${link}`;
        const over = aiImageLabelOverflow(text, LIMIT);
        const sent = repairTelegramHtml(withAiImageLabel(text, LIMIT), LIMIT);
        expect(V(sent)).toBeLessThanOrEqual(LIMIT);
        expect(sent.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
        expect(sent.includes('Читать на Ведаре</a>'), `${JSON.stringify(lead)} ${len}: лишних ${over}`).toBe(over === 0);
        if (over === 0) checkedWhole++;
      }
    }
    expect(checkedWhole).toBeGreaterThan(10);
  });

  it('голый «<» и одинокие «&» в тексте не уводят срез: перелёт в 2 знака стоит слова, а не запаса починки', () => {
    for (const head of [
      '<b>Мороз на перевалах</b>\n\nНочью ниже -25 °C. ',
      '<b>Мороз на перевалах</b>\n\nНочью t < -25 °C. ',
      `<b>Связь</b>\n\n${'AT&T R&D '.repeat(8)}`,
    ]) {
      const body = bodyOf(head, room + 2);
      const out = withAiImageLabel(body, LIMIT);
      const kept = V(out) - 2 - V(AI_IMAGE_LABEL_HTML);
      expect(V(out), head).toBeLessThanOrEqual(LIMIT);
      // Теряется последнее слово (хвост из «ж», которым тело добито до длины)
      // и пробел перед «…», а не запас в десятки знаков.
      const lastWord = (/\S+$/.exec(body) ?? [''])[0].length;
      expect(lastWord).toBeLessThan(40);
      expect(kept, head).toBeGreaterThanOrEqual(room - lastWord - 2);
    }
  });

  it('незакрытый тег и перелёт в 1–8 знаков: тело теряет одно слово, а не строку (11.12)', () => {
    // Починка с пределом отдавала текст длиннее предела, если он влезал без
    // закрывающих тегов: 991 знак с `<b>` давали 995 при месте 993. Такой
    // «лучший» срез отбрасывал все честные кандидаты, и подпись ужималась
    // ещё на 64 знака — уходило около 72 видимых знаков вместо одного слова.
    const visible = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    for (const open of ['<b>', '<b><i>', '<blockquote>']) {
      for (let over = 1; over <= 8; over++) {
        const body = bodyOf(`<b>Сводка дня</b>\n\n${open}Паромная переправа отменена. `, room + over);
        const sent = repairTelegramHtml(withAiImageLabel(body, LIMIT), LIMIT);
        expect(V(sent)).toBeLessThanOrEqual(LIMIT);
        expect(sent.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
        const full = visible(repairTelegramHtml(body, BIG));
        const kept = visible(sent.slice(0, sent.lastIndexOf('\n\n'))).replace(/…$/, '');
        expect(full.length - kept.length, `${open} +${over}`).toBeLessThanOrEqual(over + 30);
      }
    }
  });

  it('глубокая вложенность и частые «&»: подпись теряет слово, а не сотни знаков (вторая проверка 11.12)', () => {
    // Шаг подбора вычитал перелёт починенного текста (где `&` — уже `&amp;`) из
    // позиции в сыром и с частыми `&` уводил срез на сотни знаков ниже места.
    // Прежде это прятал срез починкой, но с 48+ знаками закрывающих тегов он
    // сам не влезал и отбрасывался: подпись теряла до 134 видимых знаков.
    const tags = ['<blockquote expandable>', '<b>', '<i>', '<u>', '<s>', '<tg-spoiler>', '<strong>', '<em>'];
    for (let depth = 0; depth <= tags.length; depth++) {
      for (const word of ['Слово & ', 'R&D и M&A ', 'цена < 10 ', 'Слово ']) {
        const body = `${tags.slice(0, depth).join('')}${word.repeat(200)}ж`;
        const sent = repairTelegramHtml(withAiImageLabel(body, LIMIT), LIMIT);
        expect(sent.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
        expect(V(sent)).toBeLessThanOrEqual(LIMIT);
        expect(V(sent), `${depth} ${word}`).toBeGreaterThanOrEqual(LIMIT - 30);
      }
    }
    // Закрывающие без пары починка выбрасывает: сырой текст длиннее
    // починенного, и срез дальше места в сыром тексте ещё влезает.
    const stray = repairTelegramHtml(withAiImageLabel(`<b>Сводка</b> ${'Слово </i> '.repeat(200)}ж`, LIMIT), LIMIT);
    expect(stray.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(V(stray)).toBeGreaterThanOrEqual(LIMIT - 30);
  });

  it('срез в тексте длинной ссылки не оставляет в подписи «<a» (11.12)', () => {
    const linkText = 'x'.repeat(300);
    for (let n = 0; n < 40; n++) {
      const body = `<b>Сводка</b>\n\n${'Слово '.repeat(110 + n * 3)}Подробнее: <a href="https://vedarai.ru/t/1">${linkText}</a>`;
      const sent = repairTelegramHtml(withAiImageLabel(body, LIMIT), LIMIT);
      expect(V(sent)).toBeLessThanOrEqual(LIMIT);
      expect(sent.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
      expect(sent, String(n)).not.toContain('&lt;a');
      expect(sent).not.toMatch(/<a(?![^<]*>)/);
    }
  });

  it('срез не рвёт эмодзи: перед «…» нет половины суррогатной пары', () => {
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (const prefix of ['', 'а']) {
      const body = `${prefix}${'Камчатка '.repeat(50)}${'\u{1F600}'.repeat(300)}`;
      const out = withAiImageLabel(body, LIMIT);
      expect(V(out)).toBeLessThanOrEqual(LIMIT);
      expect(out.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
      expect(lone.test(out), JSON.stringify(prefix)).toBe(false);
    }
  });

  it('короткая подпись — тело целиком, пометка последней строкой', () => {
    expect(withAiImageLabel(TEXT, TELEGRAM_CAPTION_LIMIT)).toBe(`${TEXT}\n\n${AI_IMAGE_LABEL_HTML}`);
  });

  it('длинная подпись с & и < — после починки отправкой не длиннее 1024, пометка на месте', () => {
    const body = `<b>Сводка</b> ${'Тропа & ручей < 5 км, вода > 10 °C. '.repeat(60)}`;
    const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(V(asSent)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(asSent.startsWith('<b>Сводка</b>')).toBe(true);
  });

  it('незакрытый тег тела закрывается до пометки: пометка не становится жирной', () => {
    const out = fitBodyWithTail(`<b>${'Долина гейзеров открыта. '.repeat(80)}`, AI_IMAGE_LABEL_HTML, TELEGRAM_CAPTION_LIMIT);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(V(asSent)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent).toMatch(/<\/b>\n\n<i>Иллюстрация создана ИИ<\/i>$/);
  });

  it('закрывающие теги глубокой вложенности не выталкивают пометку за предел', () => {
    // Четыре вложенных цитаты: закрывающие теги — 52 знака. Видимого текста они
    // не удлиняют, и итог обязан влезть, не потеряв пометку.
    const deep = `<blockquote><blockquote><blockquote><blockquote><b>${'Вулкан проснулся, пепел к северу. '.repeat(60)}`;
    const out = withAiImageLabel(deep, TELEGRAM_CAPTION_LIMIT);
    expect(V(out)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(V(out)).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 40);
    expect(repairTelegramHtml(out, Number.MAX_SAFE_INTEGER)).toBe(out);
    expect(out.endsWith(`</blockquote>\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
  });

  it('подвал AI-канала: тело, пометка, подвал — в этом порядке и в пределе', () => {
    const body = `<b>Новая модель</b> ${'Модель обучена на 1 000 000 примеров & отвечает быстрее. '.repeat(40)}`;
    const out = withAiChannelFooter(body, TELEGRAM_CAPTION_LIMIT, repairTelegramHtml, AI_IMAGE_LABEL_HTML);
    const plain = withAiChannelFooter(body, TELEGRAM_CAPTION_LIMIT, repairTelegramHtml);
    const footer = plain.slice(plain.lastIndexOf('\n\n') + 2);
    const asSent = repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT);
    expect(V(asSent)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(asSent.endsWith(`${AI_IMAGE_LABEL_HTML}\n\n${footer}`)).toBe(true);
  });

  it('перелёт в несколько знаков стоит нескольких знаков, а не запаса починки: ссылка в конце остаётся', () => {
    // Ревью 10.12: подпись в 995 знаков со ссылкой в конце теряла 50–75 знаков
    // и ссылку целиком — тело резалось с запасом под теги починки.
    const link = '<a href="https://vedarai.ru/routes">Маршруты на Ведаре</a>';
    // Тело в 1004 видимых знака: с пометкой (24) не влезают четыре.
    let plain = '';
    while (plain.length + V(link) < 1004) plain += 'Тропа открыта. ';
    const body = `${plain.slice(0, 1004 - V(link) - 1).trimEnd()} ${link}`;
    expect(V(body)).toBeGreaterThan(1000);
    expect(repairTelegramHtml(body, TELEGRAM_CAPTION_LIMIT)).toBe(body);

    const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
    expect(V(out)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
    expect(out).toContain('<a href="https://vedarai.ru/routes">');
    // Тело теряет не больше, чем не влезло, плюс хвост до границы слова.
    expect(V(out)).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    expect(repairTelegramHtml(out, TELEGRAM_CAPTION_LIMIT)).toBe(out);
  });

  it('срез тела не попадает внутрь тега: ссылка уходит целиком или не уходит, обломка «<a» нет', () => {
    const link = '<a href="https://vedarai.ru/routes/kamchatka-avachinsky-volcano-climb-guide">Маршрут</a>';
    let plain = '';
    while (plain.length < 1020) plain += 'Тропа открыта. ';
    // Предел ложится перед ссылкой, в её тексте и сразу за ней.
    for (let len = 995; len <= 1012; len++) {
      const body = `${plain.slice(0, len - V(link) - 1).trimEnd()} ${link}`;
      const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
      expect(V(out), String(len)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(out).not.toContain('&lt;');
      expect(out).not.toMatch(/<a(?![^<]*>)/);
      expect(repairTelegramHtml(out, Number.MAX_SAFE_INTEGER)).toBe(out);
    }
  });

  it('срез сам не рвёт &…;: починке, которая не экранирует, обломок «&am» не приходит', () => {
    // Настоящая починка экранирует обломок, итог перелетает, и срез повторяется
    // короче. Здесь починка режет с тем же запасом, но не экранирует: тогда
    // целость сущности держит только сам срез.
    const keepAsIs = (t: string, limit: number): string => (t.length <= limit ? t : t.slice(0, Math.max(0, limit - 48)));
    for (let pad = 0; pad < 10; pad++) {
      const body = `${'Тропа открыта. '.repeat(40)}${'ж'.repeat(pad)}${'слово&amp;'.repeat(80)}`;
      const out = fitBodyWithTail(body, AI_IMAGE_LABEL_HTML, TELEGRAM_CAPTION_LIMIT, keepAsIs);
      expect(V(out)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(out).not.toMatch(/&(?:a|am|amp)…/);
      expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
      expect(V(out)).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    }
  });

  it('срез тела не попадает внутрь &…;: обломка вида «&am» нет', () => {
    // Хвост без пробелов длиннее 200 знаков: граница слова срез не спасает.
    // Сдвиг на 0–9 знаков ставит предел на каждую позицию внутри `&amp;`.
    for (let pad = 0; pad < 10; pad++) {
      const body = `${'Тропа открыта. '.repeat(40)}${'ж'.repeat(pad)}${'слово&amp;'.repeat(80)}`;
      const out = withAiImageLabel(body, TELEGRAM_CAPTION_LIMIT);
      expect(V(out)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(out).not.toMatch(/&amp;(?:a|am|amp)…/);
      expect(out.endsWith(`\n\n${AI_IMAGE_LABEL_HTML}`)).toBe(true);
      expect(V(out)).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT - 20);
    }
  });

  it('сколько знаков не помещается с пометкой: короткая подпись — ноль, длинная — перелёт', () => {
    expect(aiImageLabelOverflow(TEXT, TELEGRAM_CAPTION_LIMIT)).toBe(0);
    const label = 2 + V(AI_IMAGE_LABEL_HTML);
    expect(aiImageLabelOverflow('а'.repeat(1010), TELEGRAM_CAPTION_LIMIT)).toBe(1010 + label - TELEGRAM_CAPTION_LIMIT);
    expect(aiImageLabelOverflow('а'.repeat(TELEGRAM_CAPTION_LIMIT - label), TELEGRAM_CAPTION_LIMIT)).toBe(0);
    expect(aiImageLabelOverflow('а'.repeat(TELEGRAM_CAPTION_LIMIT - label + 1), TELEGRAM_CAPTION_LIMIT)).toBe(1);
    // `&` вырастает в `&amp;` при отправке, но Bot API считает его одним
    // знаком — перелёт меряется видимым текстом отправленного.
    expect(aiImageLabelOverflow('&'.repeat(1010), TELEGRAM_CAPTION_LIMIT)).toBe(1010 + label - TELEGRAM_CAPTION_LIMIT);
    // Ссылка — только её текст.
    const linked = `<a href="https://vedarai.ru/${'p'.repeat(500)}">${'а'.repeat(990)}</a>`;
    expect(aiImageLabelOverflow(linked, TELEGRAM_CAPTION_LIMIT)).toBe(0);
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

  const POLL_2 = 'https://image.pollinations.ai/prompt/kamchatka%20river?seed=8';

  it('картинка модели в альбом не идёт: альбом своих снимков без пометки, в MAX — свой снимок', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, REAL, REAL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].frames).toEqual(['avacha.jpg', 'koryaksky.jpg']);
    expect(fetchedPhotos.some((u) => imageUrlMadeByAi(u))).toBe(false);
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(maxSent[0].image).toBe(REAL);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('после картинки модели остался один свой снимок — одно фото без пометки и в Telegram, и в MAX', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].photo).toBe(REAL);
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(maxSent[0].image).toBe(REAL);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('свои снимки не скачались, альбом ушёл ссылками — без картинки модели и без пометки', async () => {
    fetchFailFrom = ['avacha', 'koryaksky'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [REAL, POLL, REAL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].frames).toEqual([REAL, REAL_2]);
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('одни картинки модели — одна картинка с пометкой и в Telegram, и в MAX', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, POLL_2] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].photo).toBe(POLL);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(maxSent[0].image).toBe(POLL);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('альбом из одной картинки модели — одиночное фото с пометкой', async () => {
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL] });
    await vi.waitFor(() => expect(maxSent).toHaveLength(1));
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].text.endsWith(AI_IMAGE_LABEL_HTML)).toBe(true);
    expect(labeled(maxSent[0].text)).toBe(true);
  });

  it('альбом не ушёл: первый свой снимок — без пометки; одна картинка модели не ушла — текст без пометки', async () => {
    tgRefuseMethods = ['sendMediaGroup'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, REAL, REAL_2] });
    expect(tgSent.map((s) => s.method)).toEqual(['sendPhoto']);
    expect(tgSent[0].photo).toBe(REAL);
    expect(labeled(tgSent[0].text)).toBe(false);

    tgSent.length = 0;
    tgRefusePhotoFrom = ['pollinations'];
    await postToAllChannels({ channelId: '@kamchatka_real', postType: 'test', text: TEXT, photoUrls: [POLL, POLL_2] });
    expect(tgSent.map((s) => s.method)).toEqual(['sendMessage']);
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

  it('картинка модели в photos — отказ словами, ничего не ушло ни в Telegram, ни в MAX', async () => {
    for (const photos of [[POLL, '/images/places/koryaksky.jpg'], ['/images/places/avacha.jpg', POLL]]) {
      const published = await publishManualChannelPost({ channel: 'travel', text: TEXT, toMax: true, photos });
      expect(published).toEqual({ ok: false, error: ALBUM_AI_FRAME_REFUSAL });
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(0);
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
    // 1010 видимых знаков: сам текст в подпись влезает, с пометкой (24) — нет.
    const text = `${'Долина гейзеров открыта для посещения. '.repeat(30)}`.slice(0, 1010);
    const published = await publishManualChannelPost({ channel: 'travel', text, toMax: true });
    expect(published.ok).toBe(false);
    expect(published.error).toContain('Иллюстрация создана ИИ');
    expect(published.error).toContain(`лишних знаков: ${aiImageLabelOverflow(text, TELEGRAM_CAPTION_LIMIT)}`);
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(0);

    const albumRefused = await publishManualChannelPost({
      channel: 'travel', text, toMax: true, photos: ['/images/places/avacha.jpg', POLL],
    });
    expect(albumRefused).toEqual({ ok: false, error: ALBUM_AI_FRAME_REFUSAL });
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

  it('альбом с «&» и ссылками уходит целиком: видимого текста меньше 1024, сырого HTML — больше', async () => {
    const link = (i: number) => `<a href="https://vedarai.ru/places/${'p'.repeat(150)}-${i}">место ${i}</a>`;
    const text = `${'Тропа & ручей открыты. '.repeat(35).trim()}\n${[1, 2, 3].map(link).join(' · ')}`;
    const asSent = repairTelegramHtml(text, Number.POSITIVE_INFINITY);
    expect(asSent.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT);
    expect(V(asSent)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    const published = await publishManualChannelPost({
      channel: 'travel', text, toMax: true, photos: ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'],
    });
    expect(published.ok).toBe(true);
    expect(tgSent[0].method).toBe('sendMediaGroup');
    expect(tgSent[0].text).toBe(asSent);
  });

  it('копия для MAX не помещается в сообщение MAX — отказ до отправки; без toMax пост уходит', async () => {
    // Видимого текста меньше 1024, а со ссылками HTML длиннее 4000: копия в
    // MAX уходит одним сообщением, и как MAX считает предел, не проверено.
    const link = (i: number) => `<a href="https://vedarai.ru/places/${'p'.repeat(700)}-${i}">место ${i}</a>`;
    const text = `${'Тропа открыта. '.repeat(30).trim()}\n${[1, 2, 3, 4, 5].map(link).join(' · ')}`;
    expect(V(text)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(withAiImageLabelMax(text).length).toBeGreaterThan(4000);
    const photos = ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'];
    // Пост с обложкой: пометка считается — нарисует ли обложку модель, до
    // отправки не известно. Альбом своих снимков пометки не получает.
    for (const [extra, copy, label] of [[{}, withAiImageLabelMax(text), true], [{ photos }, text, false]] as const) {
      const refused = await publishManualChannelPost({ channel: 'travel', text, toMax: true, ...extra });
      expect(refused.ok, JSON.stringify(extra)).toBe(false);
      expect(refused.error).toContain('не помещается в сообщение MAX');
      expect(refused.error).toContain(`лишних знаков: ${copy.length - 4000}`);
      expect(refused.error!.includes('Иллюстрация создана ИИ'), JSON.stringify(extra)).toBe(label);
    }
    // Повтор, который догнал бы только MAX, тоже не уходит: отказ раньше,
    // чем журнал повторов прочитан.
    queryMock.mockImplementationOnce(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 }));
    const dup = await publishManualChannelPost({ channel: 'travel', text, toMax: true, photos });
    expect(dup.ok).toBe(false);
    expect(queryMock).not.toHaveBeenCalled();
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(0);

    const tgOnly = await publishManualChannelPost({ channel: 'travel', text, photos });
    expect(tgOnly.ok).toBe(true);
    expect(tgSent[0].method).toBe('sendMediaGroup');
    expect(maxSent).toHaveLength(0);
  });

  it('альбом своих снимков: копия в MAX меряется без пометки ИИ — влезает, уходит целиком (вторая проверка 11.12)', async () => {
    // Сырого HTML меньше 4000, а с пометкой — больше: альбом пометки не
    // получает, и отказ был бы ложным. Пост с обложкой с тем же текстом
    // отказ получает: пометку на нём поставить могут.
    const link = (i: number) => `<a href="https://vedarai.ru/places/${'p'.repeat(700)}-${i}">место ${i}</a>`;
    const head = 'Тропа открыта. ';
    const base = `\n${[1, 2, 3, 4, 5].map(link).join(' · ')}`;
    const text = `${head.repeat(Math.floor((3990 - base.length) / head.length)).trim()}${base}`;
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(withAiImageLabelMax(text).length).toBeGreaterThan(4000);
    expect(V(text)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    const photos = ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'];
    const album = await publishManualChannelPost({ channel: 'travel', text, toMax: true, photos });
    expect(album.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(maxSent).toHaveLength(1);
    expect(maxSent[0].text).not.toContain('Иллюстрация создана ИИ');
    const cover = await publishManualChannelPost({ channel: 'travel', text, toMax: true });
    expect(cover.ok).toBe(false);
    expect(cover.error).toContain('пометкой «Иллюстрация создана ИИ»');
  });

  it('текст не помещается в подпись и без пометки — отказ с числом лишних знаков в любом виде поста', async () => {
    const text = `Долина гейзеров: ${'ж'.repeat(1013)}`;
    expect(text.length).toBe(1030);
    for (const extra of [
      {},
      { photos: ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'] },
      { video: '/media/geysers.mp4' },
    ]) {
      const published = await publishManualChannelPost({ channel: 'travel', text, toMax: true, ...extra });
      expect(published.ok, JSON.stringify(extra)).toBe(false);
      expect(published.error).toContain('не помещается в подпись');
      expect(published.error).toContain('лишних знаков: 6');
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(tgSent).toHaveLength(0);
    expect(maxSent).toHaveLength(0);
  });

  it('в подписи сущностей больше, чем Telegram применяет, — отказ до отправки; альбом без пометки держит сотню (ревью 11.12)', async () => {
    const links = (n: number) => Array.from({ length: n }, (_, i) => `<a href="https://vedarai.ru/t/${i + 1}">тур ${i + 1}</a>`).join(' ');
    const photos = ['/images/places/avacha.jpg', '/images/places/koryaksky.jpg'];
    const text = `Туры недели по Камчатке:\n${links(100)}`;
    expect(V(text)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    // С обложкой: сотня ссылок и курсив пометки — 101.
    const cover = await publishManualChannelPost({ channel: 'travel', text });
    expect(cover.ok).toBe(false);
    expect(cover.error).toContain('В подписи 100 элементов оформления');
    expect(cover.error).toContain('пометкой «Иллюстрация создана ИИ»');
    expect(cover.error).toContain('Лишних: 1.');
    // Альбом своих снимков пометки не получает: 101 ссылка — отказ, 100 — уходит.
    const over = await publishManualChannelPost({ channel: 'travel', text: `Туры недели по Камчатке:\n${links(101)}`, photos });
    expect(over.ok).toBe(false);
    expect(over.error).toContain('Лишних: 1.');
    expect(over.error).not.toContain('Иллюстрация создана ИИ');
    expect(tgSent).toHaveLength(0);
    const album = await publishManualChannelPost({ channel: 'travel', text, photos });
    expect(album.ok).toBe(true);
    expect(tgSent[0].method).toBe('sendMediaGroup');
    // Пустой тег и `<code>` с языком в начале `<pre>` сущностей не добавляют:
    // сотня ссылок с ними — не отказ (пятая проверка 11.12).
    // Мерится то, что уйдёт после починки: хвост «<b> </i> » она срежет до пустого тега.
    for (const extra of ['<b></b>', '<pre><code class="language-bash">npm i</code></pre>', ' <b> </i> ']) {
      const body = `Туры недели по Камчатке:\n${links(extra.includes('pre') ? 99 : 100)}\n${extra}`;
      const sent = await publishManualChannelPost({ channel: 'travel', text: body, photos });
      expect(sent.ok, extra).toBe(true);
    }
    // Оформление внутри pre считается: Telegram может его оставить (шестая проверка 11.12).
    const inPre = await publishManualChannelPost({ channel: 'travel', text: `Туры недели по Камчатке:\n${links(99)}\n<pre><b>npm</b> i</pre>`, photos });
    expect(inPre.ok).toBe(false);
    expect(inPre.error).toContain('Лишних: 1.');
  });

  it('текст, который помещается с пометкой, уходит целиком', async () => {
    const text = `${'Долина гейзеров открыта для посещения. '.repeat(30)}`.slice(0, 990).trimEnd();
    const published = await publishManualChannelPost({ channel: 'travel', text, toMax: true });
    expect(published.ok).toBe(true);
    expect(tgSent[0].text).toBe(`${text}\n\n${AI_IMAGE_LABEL_HTML}`);
  });
});

describe('пост о туре: только свои снимки (правило 1 модуля)', () => {
  const tourRow = (photos: string[]) => ({
    id: '42', slug: null, title: 'Восхождение на Авачинский', short_description: 'Подъём с приюта',
    base_price: 9000, price_unit: 'person', duration_hours: 10, multi_day_count: null, max_participants: 8,
    group_size_unlimited: false, difficulty: 'medium', activity_type: 'hiking', location: 'Авачинский перевал',
    photos, operator_name: 'Тестовый оператор', season_start: null, season_end: null, duration_type: null,
  });
  const serveTour = (photos: string[]) => {
    queryMock.mockImplementation(async (sql: unknown) => (
      String(sql).includes('FROM operator_tours') ? { rows: [tourRow(photos)] as never[], rowCount: 1 } : { rows: [], rowCount: 0 }
    ));
  };

  it('ссылка Pollinations в снимках тура в альбом не идёт, пометки нет: в MAX репостер получит одни свои кадры', async () => {
    serveTour([REAL, POLL, REAL_2]);
    const r = await postTourToChannel('42');
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    expect(r).toMatchObject({ ok: true, photos: 2 });
    expect(tgSent.map((x) => x.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].frames).toEqual(['avacha.jpg', 'koryaksky.jpg']);
    expect(fetchedPhotos.some((u) => imageUrlMadeByAi(u))).toBe(false);
    expect(labeled(tgSent[0].text)).toBe(false);
  });

  it('свои снимки после десятого не теряются: отбор по всему списку, обрезка до альбома — после', async () => {
    const polls = Array.from({ length: 10 }, (_, i) => POLL.replace('seed=7', `seed=${i}`));
    serveTour([...polls, REAL, REAL_2]);
    const r = await postTourToChannel('42');
    expect(r).toMatchObject({ ok: true, photos: 2 });
    expect(tgSent[0].frames).toEqual(['avacha.jpg', 'koryaksky.jpg']);
    expect(labeled(tgSent[0].text)).toBe(false);

    tgSent.length = 0;
    const own = Array.from({ length: 12 }, (_, i) => `https://vedarai.ru/images/tours/own${i}.jpg`);
    serveTour([...polls.slice(0, 3), ...own]);
    const full = await postTourToChannel('42');
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    expect(full).toMatchObject({ ok: true, photos: 10 });
    expect(tgSent[0].frames).toEqual(own.slice(0, 10).map((u) => u.split('/').pop()));
  });

  it('ежедневный пост о туре: свои снимки после десятого уходят альбомом без пометки и в MAX', async () => {
    const polls = Array.from({ length: 10 }, (_, i) => POLL.replace('seed=7', `seed=${i}`));
    queryMock.mockImplementation(async (sql: unknown) => (
      String(sql).includes('FROM operator_tours') ? { rows: [{ ...tourRow([...polls, REAL, REAL_2]), last_posted_at: null }] as never[], rowCount: 1 } : { rows: [], rowCount: 0 }
    ));
    const r = await postKuzmichTour();
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    expect(r.ok).toBe(true);
    expect(tgSent.map((x) => x.method)).toEqual(['sendMediaGroup']);
    expect(tgSent[0].frames).toEqual(['avacha.jpg', 'koryaksky.jpg']);
    expect(labeled(tgSent[0].text)).toBe(false);
    expect(maxSent).toHaveLength(1);
    expect(maxSent[0].image).toBe(REAL);
    expect(labeled(maxSent[0].text)).toBe(false);
  });

  it('ежедневный пост: тур с одними картинками модели в выбор не идёт, берётся тур со своими снимками', async () => {
    queryMock.mockImplementation(async (sql: unknown) => (
      String(sql).includes('FROM operator_tours')
        ? { rows: [{ ...tourRow([POLL, POLL.replace('seed=7', 'seed=8')]), id: '41', last_posted_at: null }, { ...tourRow([REAL]), last_posted_at: null }] as never[], rowCount: 2 }
        : { rows: [], rowCount: 0 }
    ));
    const r = await postKuzmichTour();
    expect(r).toMatchObject({ ok: true, tourId: 42 });
    expect(fetchedPhotos.some((u) => imageUrlMadeByAi(u))).toBe(false);
    expect(tgSent.map((x) => x.photo ?? null)).toEqual([REAL]);
    expect(labeled(tgSent[0].text)).toBe(false);

    tgSent.length = 0;
    queryMock.mockImplementation(async (sql: unknown) => (
      String(sql).includes('FROM operator_tours') ? { rows: [{ ...tourRow([POLL, POLL.replace('seed=7', 'seed=8')]), last_posted_at: null }] as never[], rowCount: 1 } : { rows: [], rowCount: 0 }
    ));
    const none = await postKuzmichTour();
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    expect(none.ok).toBe(false);
    expect(none.error).toContain('туров только с картинками модели в снимках: 1');
    expect(tgSent).toHaveLength(0);
  });

  it('у тура одни картинки модели — поста нет, причина названа', async () => {
    serveTour([POLL]);
    const r = await postTourToChannel('42');
    queryMock.mockReset();
    queryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    expect(r.ok).toBe(false);
    expect(r.error).toContain('только картинки модели');
    expect(tgSent).toHaveLength(0);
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

  it('текстовый пост длиннее 4000 уходит в MAX частями по порядку, короткий — как был', async () => {
    // Telegram держит в посте до 4096 видимых знаков, MAX — 4000.
    const long = `${'Тропа к водопаду открыта для всех. '.repeat(116)}Конец поста.`;
    expect(long.length).toBeGreaterThan(4000);
    expect(long.length).toBeLessThanOrEqual(4096);
    expect(await webhook({ text: long })).toBe(200);
    expect(reposted.length).toBeGreaterThan(1);
    for (const r of reposted) {
      expect(r.kind).toBe('text');
      expect(r.text.length).toBeLessThanOrEqual(4000);
    }
    const squash = (s: string) => s.replace(/\s+/g, '');
    expect(squash(reposted.map((r) => r.text).join(''))).toBe(squash(long));

    reposted.length = 0;
    expect(await webhook({ text: TEXT })).toBe(200);
    expect(reposted).toEqual([{ kind: 'text', text: TEXT }]);
  });

  it('часть длинного поста MAX не принял — дальше не шлётся, сбой с номером части в логе (ревью 11.12)', async () => {
    const long = `${'Тропа к водопаду открыта для всех. '.repeat(116)}Конец поста.`;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      repostRefuse = { at: 1 };
      expect(await webhook({ text: long })).toBe(200);
      expect(reposted).toHaveLength(1);
      const logged = errors.mock.calls.map((c) => c.map(String).join(' ')).filter((l) => l.includes('[reposter]'));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatch(/не подтвердил часть 2 из \d+: MAX API 429/);
      expect(logged[0]).toContain('Подтверждено частей до неё: 1');
      // Отказ без ответа MAX не значит «не дошла»: лог не утверждает, что не ушло.
      expect(logged[0]).not.toMatch(/не ушло|не принял/);

      // MAX не настроен — это не сбой поста: в лог не пишется, дальше не шлётся.
      errors.mockClear();
      reposted.length = 0;
      repostRefuse = { at: 0, skipped: true };
      expect(await webhook({ text: long })).toBe(200);
      expect(reposted).toHaveLength(0);
      expect(errors.mock.calls.filter((c) => String(c[0]).includes('[reposter]'))).toHaveLength(0);
    } finally {
      errors.mockRestore();
    }
  });
});
