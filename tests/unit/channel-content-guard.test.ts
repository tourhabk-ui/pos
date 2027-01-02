import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ maxFetch: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.query(...a) }));
vi.mock('@/lib/max/max-fetch', async (orig) => ({
  ...(await orig<typeof import('@/lib/max/max-fetch')>()),
  maxFetch: (...a: unknown[]) => m.maxFetch(...a),
}));

import { postToAllChannels, postAdminText } from '@/lib/notifications/telegram-channel';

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

const tgText = () => sent.find((s) => s.url.includes('/sendMessage'));

import { guardGeneratedChannelPost } from '@/lib/notifications/channel-content-guard';
import { KUZMICH_CHANNEL_VOICE } from '@/lib/notifications/telegram-channel';
import { KUZMICH_SYSTEM } from '@/lib/kuzmich/core';

// Настоящие тексты из слепого теста 01.01.2027.
const META_POST = "Вот, держи. Сам бы так и объяснил знакомому на берегу.\n\n---\n\nСмотрю я на этого молодого мишку — стоит в мутной воде по колено, язык высунул, то ли рыбу ждёт, то ли просто жарко. Летом у реки зверь кормится, и мешать ему — себе дороже. Мой совет простой: встань ниже по течению, метрах в пятидесяти, и не шуми. Ветер держи на себя — тогда он тебя не учует. Не подходи ближе, даже если кажется, что ручной. Он не ручной, он занят. Смотри с берега, где трава густая, и уходи, если он поднял голову. Я так тридцать лет хожу и цел.\n\nhttps://vedarai.ru/routes\n\nФото: Сладченко Виктор Леонидович";
const MEMORY_POST = "Смотрю на этот кадр — снег на конусах, пепельный шлейф в закатном свете — и вспоминаю, как сам однажды вышел в лёгкой куртке «на полчаса». Недооценивают туристы ветер. На смотровой он бьёт в спину, а за гребнем разворачивается и сечёт лицо снежной крупой так, что швы куртки начинают гудеть. Мой совет простой: берите штормовку с капюшоном и запасной слой, даже если внизу тепло. И термос. Проверено на собственных ушах. Маршруты — тут: https://vedarai.ru/routes";
const WEATHER_POST = "Вот, гляжу на снимок — вулкан курит так, что не поймёшь, где пепел, где туча. И ведь красота эта обманчива. Главное правило: не верь утреннему солнцу. Выглянуло — не значит, что через час не залепит снегом по уши. Я всегда беру с собой запасную сухую рубаху и шапку, даже если иду до магазина. Ветер здесь меняет направление быстрее, чем ты успеешь застегнуть куртку. Одевайся слоями, как капуста. Снял — положил в рюкзак, а не оставил в машине. https://vedarai.ru/routes";
const BEACH_POST = "Смотрю на этот снимок — вороная лошадь идёт по чёрному песку, волна рядом шумит, солнце тёплое — и думаю: вот она, главная разница. На Камчатке ты не «смотришь достопримечательности», ты в них живёшь. Мой совет: не расписывай день по часам. Оставь запас — погода здесь решает сама, и лучший вид случается не по расписанию. А ещё возьми вторую пару носков: песок этот чёрный, липнет ко всему, и к вечеру ты сам как вулкан. Камчатка не терпит суеты.\n\nhttps://vedarai.ru/routes";
const META_BODY = META_POST.slice(META_POST.indexOf('Смотрю я'));
const CLEAN_META_BODY = META_BODY.replace(' Я так тридцать лет хожу и цел.', '');
const SAFETY = '<b>МЧС</b>\n\nМЧС объявило экстренное предупреждение: 2 января в Елизовском районе ожидается сильный ветер. В экстренной ситуации звоните 112.';

describe('служебные строки модели и начальные разделители', () => {
  it('снимает «Вот, держи. Сам бы так и объяснил…» и разделитель из опубликованного поста', () => {
    const r = guardGeneratedChannelPost(META_POST);
    expect(r.text).toBe(META_BODY);
    expect(r.removed.join(' ')).toContain('Вот, держи. Сам бы так и объяснил знакомому на берегу.');
    expect(r.issue).toContain('Я так тридцать лет хожу и цел.');
  });

  it.each([
    'Вот, держи.\n\n',
    '<b>Вот, держи.</b>\n\n',
    'Сам бы так и объяснил знакомому на берегу.\n',
    '---\n',
    '***\n___\n———\n<hr>\n',
    'Вот текст для поста:\n---\n',
    '---\nВот текст для поста:\n**\n',
  ])('снимает начало %j', (prefix) => {
    const r = guardGeneratedChannelPost(prefix + SAFETY);
    expect(r.text).toBe(SAFETY);
    expect(r.issue).toBeNull();
  });

  it('снимает служебные фразы, стоящие в одной строке с началом поста', () => {
    expect(guardGeneratedChannelPost('Вот, держи. Сам бы так и объяснил знакомому на берегу. ' + CLEAN_META_BODY).text)
      .toBe(CLEAN_META_BODY);
  });

  it('снимает служебную реплику в конце', () => {
    expect(guardGeneratedChannelPost(CLEAN_META_BODY + '\n\nСам бы так и объяснил знакомому на берегу.').text)
      .toBe(CLEAN_META_BODY);
  });

  it('не публикует пост, в котором остались только служебные строки', () => {
    expect(guardGeneratedChannelPost('Вот, держи. Сам бы так и объяснил знакомому на берегу.\n\n---').issue).not.toBeNull();
  });
});

describe('выдуманный личный опыт от первого лица', () => {
  it.each([
    [META_BODY, 'Я так тридцать лет хожу и цел.'],
    [MEMORY_POST, 'вспоминаю, как сам однажды вышел'],
    [WEATHER_POST, 'Я всегда беру с собой запасную сухую рубаху'],
    ['Тридцать лет. Я тридцать лет хожу на Авачинский и знаю эту тропу.', 'Я тридцать лет хожу'],
    ['Однажды я поехал «на пару часов» и вернулся с волосами, как пыльный веник.', 'Однажды я поехал'],
    ['Проверено на собственных ушах.', 'Проверено на собственных ушах.'],
  ])('отклоняет пост', (text, expected) => {
    expect(guardGeneratedChannelPost(text).issue).toContain(expected);
  });

  it('отклонённый пост с предупреждением не переписывается по частям', () => {
    const text = SAFETY + ' Я так тридцать лет хожу и цел.';
    const r = guardGeneratedChannelPost(text);
    expect(r.text).toBe(text);
    expect(r.issue).not.toBeNull();
  });
});

describe('обычный текст остаётся без изменений', () => {
  it.each([
    SAFETY,
    CLEAN_META_BODY,
    BEACH_POST,
    'Вот она, медведица с четырьмя медвежатами, идёт вдоль воды по гальке.\n\n---\n\nДальше текст поста.',
    'Держите дистанцию до медведя и не кормите животных. Мой совет: смотрите с берега.',
    'Я советую взять запасную сухую одежду. Я не рекомендую выходить на маршрут в такую погоду.',
    'Я бы так сказал: в сентябре берите тёплую куртку. Если пришёл первым, сам решай, ждать ли группу.',
    'Медведь этот не просто так в мелкой воде стоит: он ждёт, когда рыба сама под брюхо ткнётся.',
    '- Первый пункт правил безопасности.\n- Второй пункт правил безопасности.',
    '',
  ])('сохраняет %j', (text) => {
    const r = guardGeneratedChannelPost(text);
    expect(r).toEqual({ text, removed: [], issue: null });
  });
});

describe('публикация в Telegram и MAX', () => {
  it('оба канала получают один и тот же очищенный текст', async () => {
    const text = 'Вот, держи. Сам бы так и объяснил знакомому на берегу.\n\n---\n\n' + CLEAN_META_BODY;
    const r = await postToAllChannels({ channelId: '-1001', postType: 'kuzmich_tip', text, awaitMax: true });
    expect(r.ok).toBe(true);
    expect(tgText()?.text).toBe(CLEAN_META_BODY);
    expect(sent.find((s) => s.url === 'max')?.text).toBe(CLEAN_META_BODY);
  });

  it.each(['kuzmich_tip', 'sezon', 'friend', 'travel_news', 'safety'])('пост %s с выдуманным опытом не уходит ни в один канал', async (postType) => {
    const r = await postToAllChannels({ channelId: '-1001', postType, text: META_POST, awaitMax: true });
    expect(r.ok).toBe(false);
    expect(r.checkRefused).toContain('личный опыт');
    expect(sent).toHaveLength(0);
  });

  it('предупреждение МЧС и 112 доходят до обоих каналов без изменений', async () => {
    const r = await postToAllChannels({ channelId: '-1001', postType: 'safety', text: '---\n' + SAFETY, awaitMax: true });
    expect(r.ok).toBe(true);
    expect(tgText()?.text).toBe(SAFETY);
    expect(sent.find((s) => s.url === 'max')?.text).toBe(SAFETY);
  });

  it('текст администратора публикуется слово в слово', async () => {
    const r = await postAdminText(META_POST);
    expect(r.kind).toBe('sent');
    expect(tgText()?.text).toBe(META_POST);
    expect(sent.find((s) => s.url === 'max')?.text).toBe(META_POST);
  });

  it('текст оператора сохраняется: его личный опыт настоящий', async () => {
    const r = await postToAllChannels({ channelId: '-1001', postType: 'operator', text: META_POST, awaitMax: true });
    expect(r.ok).toBe(true);
    expect(tgText()?.text).toBe(META_POST);
  });
});

describe('промпты Кузьмича', () => {
  it.each([
    ['канал', KUZMICH_CHANNEL_VOICE],
    ['чат', KUZMICH_SYSTEM],
  ])('%s содержит правила слепого теста', (_name, prompt) => {
    for (const rule of ['натянутых поговорок и афоризмов', 'я тридцать лет хожу', 'сам однажды вышел',
      '«не X, а Y»', 'украшающих перечней из трёх', 'Длинное тире ставь редко',
      'сохраняя уровень опасности, дату и территорию', 'Источник упоминай один раз']) {
      expect(prompt).toContain(rule);
    }
    expect(prompt).not.toContain('Дай читателю увидеть и почувствовать');
  });
});

describe('замечания ревью: проверка не удаляет и не отклоняет полезный текст', () => {
  it('снимает только служебную фразу, сохраняя продолжение той же строки', () => {
    const r = guardGeneratedChannelPost('Сам бы так и объяснил знакомому на берегу. ' + CLEAN_META_BODY);
    expect(r.text).toBe(CLEAN_META_BODY);
    expect(r.issue).toBeNull();
    const last = CLEAN_META_BODY + '\n\nСам бы так и объяснил знакомому на берегу. Звоните 112 в экстренной ситуации.';
    expect(guardGeneratedChannelPost(last).text).toBe(last);
  });

  it.each([
    '<b>Вот, держи.</b> МЧС объявило экстренное предупреждение на 2 января в Елизовском районе.',
    '<b>Вот, держи.</b> <b>МЧС объявило экстренное предупреждение на 2 января.</b>',
    'Вот, держи. <b>МЧС объявило экстренное предупреждение на 2 января.</b>',
  ])('снимает служебную фразу рядом с HTML: %s', (text) => {
    const expected = text.replace(/^(?:<b>)?Вот, держи\.(?:<\/b>)?\s*/u, '');
    expect(guardGeneratedChannelPost(text)).toEqual({ text: expected, removed: expect.any(Array), issue: null });
  });

  it.each([
    'Я бы объяснил детям правила поведения у медведя до выхода на тропу.',
    'Держите! Не отпускайте поручень при переправе через горную реку.',
    'Держите: телефон и документы в сухом мешке, особенно на воде.',
    'Сама река была широкой после дождей, переправа закрыта.',
    'Местные рассказывают, как сам медведь ушёл от реки к лесу.',
    'Как сам перевал был закрыт, сообщило МЧС.',
  ])('сохраняет: %s', (text) => {
    expect(guardGeneratedChannelPost(text)).toEqual({ text, removed: [], issue: null });
  });
});
