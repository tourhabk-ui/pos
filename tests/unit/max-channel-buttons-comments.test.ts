/**
 * MAX, 21.12.2026: кнопки под постами канала и комментарии канала.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn(async () => ({ rows: [], rowCount: 0 }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...(a as [])) }));

type Body = { text: string; attachments?: Array<{ type: string; payload?: unknown }> };
const maxBodies: Body[] = [];
const maxCalls: Array<{ url: string; method: string; body?: unknown }> = [];
let rejectKeyboard = false;
let rejectAll = false;
/** Ответ MAX на первый запрос задерживается, пока тест его не отпустит. */
let holdFirst: Promise<boolean> | null = null;
vi.mock('@/lib/max/max-fetch', () => ({
  maxFetch: async (url: unknown, init?: { body?: unknown; method?: string }) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    maxCalls.push({ url: String(url), method: init?.method ?? 'GET', body });
    if (body && typeof body === 'object' && 'format' in (body as object)) maxBodies.push(body as Body);
    if (holdFirst) {
      const hold = holdFirst;
      holdFirst = null;
      if (!(await hold)) return new Response('{}', { status: 502 });
    }
    if (rejectAll) return new Response(JSON.stringify({ code: 'internal', message: 'boom' }), { status: 500 });
    const hasKb = Array.isArray((body as Body | undefined)?.attachments)
      && (body as Body).attachments!.some((a) => a.type === 'inline_keyboard');
    if (rejectKeyboard && hasKb) {
      return new Response(JSON.stringify({ code: 'proto.payload', message: 'bad keyboard' }), { status: 400 });
    }
    return new Response(JSON.stringify({ message: { body: { mid: 'm1' } }, success: true }));
  },
  maxBot: () => ({ api: {} }),
}));

const aiChatMock = vi.fn(async (opts: { reply: (id: number, msg: string) => Promise<void> }) => {
  await opts.reply(0, '<b>На Авачинский</b> лучше идти с гидом. Проверьте сводку МЧС.');
});
vi.mock('@/lib/kuzmich/core', () => ({ aiChat: (o: unknown) => aiChatMock(o as never) }));

import { maxChannelPost } from '@/lib/notifications/telegram-channel';
import { maxChannelPostKeyboard, maxChannelButtonsEnabled } from '@/lib/max/channel-keyboard';
import {
  COMMENT_EMERGENCY_REPLY, decideComment, isCourtesyOnly, isSpamComment, isTouristQuestion, parseMaxComment, tidyCommentReply,
} from '@/lib/max/channel-comments';
import { COMMENT_ANSWERS_PER_HOUR, EMERGENCY_REPEAT_MS, handleMaxCommentUpdate, resetCommentAnswerSlots } from '@/lib/max/channel-comment-handler';
import { clearMaxMessageDedup } from '@/lib/max/update-dedup';
import { MAX_BOT_UPDATE_TYPES } from '@/lib/max/update-types';

const kb = (b: Body) => b.attachments?.find((a) => a.type === 'inline_keyboard');

beforeEach(() => {
  maxBodies.length = 0;
  maxCalls.length = 0;
  rejectKeyboard = false;
  rejectAll = false;
  aiChatMock.mockClear();
  resetCommentAnswerSlots();
  clearMaxMessageDedup();
  vi.stubEnv('MAX_BOT_TOKEN', 'test-token');
  vi.stubEnv('MAX_CHANNEL_ID', '-72338356401519');
  vi.stubEnv('MAX_CHANNEL_POST_BUTTONS', '');
  vi.stubEnv('MAX_CHANNEL_COMMENTS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('кнопки под постом MAX-канала', () => {
  it('схема: open_app с payload channel и ссылка на Кузьмича, по одной кнопке в ряду', () => {
    expect(maxChannelPostKeyboard()).toEqual({
      type: 'inline_keyboard',
      payload: {
        buttons: [
          [{ type: 'open_app', text: 'Открыть мини-приложение', web_app: 'id4101147649_bot', payload: 'channel' }],
          [{ type: 'link', text: 'Спросить Кузьмича', url: 'https://max.ru/id4101147649_bot' }],
        ],
      },
    });
  });

  it('maxChannelPost отправляет пост с клавиатурой', async () => {
    expect(await maxChannelPost('Пост о вулканах')).toEqual({ ok: true });
    expect(maxBodies).toHaveLength(1);
    expect(kb(maxBodies[0])).toBeTruthy();
  });

  it('фото поста остаётся рядом с клавиатурой', async () => {
    await maxChannelPost('Пост', 'https://vedarai.ru/images/a.jpg');
    const types = maxBodies[0].attachments?.map((a) => a.type);
    expect(types).toEqual(['image', 'inline_keyboard']);
  });

  it('MAX отказал посту с кнопками — один повтор без кнопок, пост выходит', async () => {
    rejectKeyboard = true;
    expect(await maxChannelPost('Пост')).toEqual({ ok: true });
    expect(maxBodies).toHaveLength(2);
    expect(kb(maxBodies[0])).toBeTruthy();
    expect(kb(maxBodies[1])).toBeFalsy();
  });

  it('отказ кнопкам с повтором без них — не отказ в журнале; окончательный отказ — в журнале (Bugbot #4452)', async () => {
    const journal = () => queryMock.mock.calls.filter((c) => JSON.stringify(c).includes('max_post_failed'));
    rejectKeyboard = true;
    expect(await maxChannelPost('Пост')).toEqual({ ok: true });
    expect(journal()).toHaveLength(0);
    queryMock.mockClear();
    // Окончательный отказ (MAX отвечает 500 на любую попытку) — в журнале ровно одна запись.
    rejectAll = true;
    expect((await maxChannelPost('Пост')).ok).toBe(false);
    expect(journal()).toHaveLength(1);
    rejectAll = false;
  });

  it('MAX_CHANNEL_POST_BUTTONS=off — пост без кнопок', async () => {
    vi.stubEnv('MAX_CHANNEL_POST_BUTTONS', 'off');
    expect(maxChannelButtonsEnabled()).toBe(false);
    await maxChannelPost('Пост');
    expect(maxBodies).toHaveLength(1);
    expect(kb(maxBodies[0])).toBeFalsy();
  });
});

const comment = (text: string, sender: Record<string, unknown> | null = { user_id: 555, name: 'Гость', is_bot: false }, mid = 'c1') => ({
  update_type: 'comment_created',
  timestamp: Date.now(),
  message: {
    sender,
    recipient: { chat_id: -72338356401519, chat_type: 'channel', post_id: 'mid.post1' },
    body: { mid, seq: 1, text },
  },
});

describe('классификация комментариев', () => {
  it('разбор апдейта comment_created', () => {
    expect(parseMaxComment(comment('Как добраться до Авачи?'))).toMatchObject({
      postId: 'mid.post1', commentId: 'c1', senderId: 555, senderIsBot: false, senderMissing: false,
    });
    expect(parseMaxComment({ update_type: 'comment_created' })).toBeNull();
  });

  it('боты и канал игнорируются даже с вопросом', () => {
    const bot = parseMaxComment(comment('Как добраться до Авачи?', { user_id: 1, is_bot: true }))!;
    expect(decideComment(bot)).toEqual({ action: 'ignore', reason: 'bot_or_channel' });
    const channel = parseMaxComment(comment('Как добраться до Авачи?', null))!;
    expect(decideComment(channel)).toEqual({ action: 'ignore', reason: 'bot_or_channel' });
  });

  it('вежливость и эмодзи — молчим', () => {
    for (const t of ['Спасибо!', 'спасибо большое', 'ок', 'Ок.', '👍', '🔥🔥', 'Благодарю за ответ', '']) {
      expect(isCourtesyOnly(t), t).toBe(true);
    }
    expect(isCourtesyOnly('Спасибо, а когда открывают маршрут?')).toBe(false);
  });

  it('спам распознаётся', () => {
    for (const t of ['Лучшее казино онлайн', 'Заработок на крипте от 1000$', 'Подписывайтесь t.me/spam_channel']) {
      expect(isSpamComment(t), t).toBe(true);
    }
    expect(isSpamComment('Как погода на Аваче?')).toBe(false);
    // Вопрос туриста про оплату — не спам (Bugbot #4452).
    expect(isSpamComment('Можно ли оплатить тур криптой или картой?')).toBe(false);
    expect(isSpamComment('Подскажите наш канал t.me/kamchatka_real, там погода?')).toBe(false);
  });

  it('вопрос туриста', () => {
    expect(isTouristQuestion('Как добраться до Авачинского вулкана?')).toBe(true);
    expect(isTouristQuestion('Подскажите, какая погода на выходных в горах')).toBe(true);
    expect(isTouristQuestion('Какой красивый закат')).toBe(false);
    expect(isTouristQuestion('Был там вчера, всё понравилось')).toBe(false);
  });

  it('ответ чистится от HTML и режется по пределу', () => {
    expect(tidyCommentReply('<b>Да</b>&amp;нет')).toBe('Да &нет');
    expect(tidyCommentReply('')).toBeNull();
    const long = tidyCommentReply('Предложение. '.repeat(100))!;
    expect(long.length).toBeLessThanOrEqual(600);
  });
});

describe('обработка comment_created', () => {
  const posts = () => maxCalls.filter((c) => c.method === 'POST');
  const deletes = () => maxCalls.filter((c) => c.method === 'DELETE');

  it('вопрос туриста — ответ Кузьмича в ветку комментария', async () => {
    expect(await handleMaxCommentUpdate(comment('Как подняться на Авачинский вулкан?'), true)).toBe('answered');
    expect(aiChatMock).toHaveBeenCalledTimes(1);
    expect(posts()).toHaveLength(1);
    expect(posts()[0].url).toBe('https://platform-api2.max.ru/messages/mid.post1/comments');
    expect(posts()[0].body).toEqual({
      text: 'На Авачинский лучше идти с гидом. Проверьте сводку МЧС.',
      link: { type: 'reply', mid: 'c1' },
    });
    expect((aiChatMock.mock.calls[0][0] as { persist?: boolean }).persist).toBe(false);
  });

  it('Кузьмич упал — безопасный ответ', async () => {
    aiChatMock.mockRejectedValueOnce(new Error('model down'));
    expect(await handleMaxCommentUpdate(comment('Какая погода завтра на Мутновском?', undefined, 'c2'), true)).toBe('answered');
    expect(String((posts()[0].body as { text: string }).text)).toMatch(/Кузьмич/);
  });

  it('спам удаляется', async () => {
    expect(await handleMaxCommentUpdate(comment('Казино онлайн, бонус', undefined, 'c3'), true)).toBe('deleted');
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0].url).toBe('https://platform-api2.max.ru/messages/mid.post1/comments?comment_id=c3');
    expect(posts()).toHaveLength(0);
  });

  it('бот, вежливость, мнение — ничего не отправляется', async () => {
    expect(await handleMaxCommentUpdate(comment('Как добраться до Авачи?', { user_id: 9, is_bot: true }, 'c4'), true)).toBe('ignored');
    expect(await handleMaxCommentUpdate(comment('Спасибо!', undefined, 'c5'), true)).toBe('ignored');
    expect(await handleMaxCommentUpdate(comment('👍', undefined, 'c6'), true)).toBe('ignored');
    expect(await handleMaxCommentUpdate(comment('Очень красивые фото вулкана', undefined, 'c7'), true)).toBe('ignored');
    expect(maxCalls).toHaveLength(0);
    expect(aiChatMock).not.toHaveBeenCalled();
  });

  it('повтор того же комментария второй раз не отвечается', async () => {
    await handleMaxCommentUpdate(comment('Где посмотреть медведей на Курильском озере?', undefined, 'c8'), true);
    expect(await handleMaxCommentUpdate(comment('Где посмотреть медведей на Курильском озере?', undefined, 'c8'), true)).toBe('ignored');
    expect(posts()).toHaveLength(1);
  });

  it('комментарий в чужом канале или без MAX_CHANNEL_ID — ничего', async () => {
    const other = comment('Казино онлайн', undefined, 'c20');
    other.message.recipient.chat_id = -111;
    expect(await handleMaxCommentUpdate(other, true)).toBe('ignored');
    vi.stubEnv('MAX_CHANNEL_ID', '');
    expect(await handleMaxCommentUpdate(comment('Казино онлайн', undefined, 'c21'), true)).toBe('ignored');
    expect(maxCalls).toHaveLength(0);
  });

  it('незаверенный апдейт и выключатель — ничего', async () => {
    expect(await handleMaxCommentUpdate(comment('Как добраться до Авачи?', undefined, 'c9'), false)).toBe('ignored');
    vi.stubEnv('MAX_CHANNEL_COMMENTS', 'off');
    expect(await handleMaxCommentUpdate(comment('Казино', undefined, 'c10'), true)).toBe('ignored');
    expect(maxCalls).toHaveLength(0);
  });

  const from = (user_id: number) => ({ user_id, name: 'Гость', is_bot: false });
  const texts = () => posts().map((p) => (p.body as { text: string }).text);

  it('беда не вопросом — тоже 112, без модели; спам и бот со словом «sos» — нет', async () => {
    for (const [i, t] of ['Помогите, заблудились на Авачинском', 'sos', 'упал в трещину, помогите'].entries()) {
      expect(await handleMaxCommentUpdate(comment(t, from(700 + i), `e${i}`), true), t).toBe('answered');
    }
    expect(texts()).toEqual(Array(3).fill(COMMENT_EMERGENCY_REPLY));
    expect(aiChatMock).not.toHaveBeenCalled();
    expect(await handleMaxCommentUpdate(comment('Казино онлайн, sos', from(710), 'e10'), true)).toBe('deleted');
    expect(await handleMaxCommentUpdate(comment('sos', { user_id: 711, is_bot: true }, 'e11'), true)).toBe('ignored');
    // Рассказ и просьба о туре бедой не считаются.
    expect(await handleMaxCommentUpdate(comment('Чуть не умер от восторга', from(712), 'e12'), true)).toBe('ignored');
    expect(posts()).toHaveLength(3);
  });

  it('один человек «sos» подряд — один ответ 112 за десять минут; другой человек свой получает', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      expect(await handleMaxCommentUpdate(comment('sos', from(720), 'f1'), true)).toBe('answered');
      for (let i = 2; i < 8; i += 1) expect(await handleMaxCommentUpdate(comment(`sos ${i}`, from(720), `f${i}`), true)).toBe('limited');
      expect(await handleMaxCommentUpdate(comment('sos', from(721), 'f20'), true)).toBe('answered');
      vi.setSystemTime(Date.now() + EMERGENCY_REPEAT_MS);
      expect(await handleMaxCommentUpdate(comment('sos опять', from(720), 'f21'), true)).toBe('answered');
      expect(posts()).toHaveLength(3);
    } finally { vi.useRealTimers(); }
  });

  it('ответ 112 не вышел — следующий комментарий того же человека его получает', async () => {
    rejectAll = true;
    expect(await handleMaxCommentUpdate(comment('sos', from(730), 'g1'), true)).toBe('answer_failed');
    rejectAll = false;
    expect(await handleMaxCommentUpdate(comment('sos', from(730), 'g2'), true)).toBe('answered');
  });

  it.each([
    [false, ['answer_failed', 'answered', 'limited'], 2],
    [true, ['answered', 'limited', 'limited'], 1],
  ] as const)('три «sos» разом, первый ответ вышел: %s — ответ 112 один и он дошёл', async (sent, outcomes, tries) => {
    let release: (v: boolean) => void = () => {};
    holdFirst = new Promise((r) => { release = r; });
    const all = [1, 2, 3].map((i) => handleMaxCommentUpdate(comment(`sos ${i}`, from(740), `k${i}`), true));
    // Второй и третий не решают за первый: пока он в пути, их исхода нет.
    expect(await Promise.race([all[1], new Promise((r) => { setTimeout(() => r('ждёт'), 30); })])).toBe('ждёт');
    release(sent);
    expect((await Promise.all(all)).sort()).toEqual([...outcomes]);
    expect(posts()).toHaveLength(tries);
  });

  it('часовой предел вопросов исчерпан — беда всё равно получает 112', async () => {
    for (let i = 0; i < COMMENT_ANSWERS_PER_HOUR; i += 1) await handleMaxCommentUpdate(comment('Как добраться до Авачи?', from(800 + i), `h${i}`), true);
    expect(await handleMaxCommentUpdate(comment('Как добраться до Авачи?', from(850), 'h50'), true)).toBe('limited');
    expect(await handleMaxCommentUpdate(comment('Помогите, заблудились', from(851), 'h51'), true)).toBe('answered');
    expect(texts().at(-1)).toBe(COMMENT_EMERGENCY_REPLY);
  });

  it('comment_edited и comment_removed ничего не делают', async () => {
    expect(await handleMaxCommentUpdate({ ...comment('Как добраться до Авачи?', undefined, 'c11'), update_type: 'comment_edited' }, true)).toBe('ignored');
    expect(await handleMaxCommentUpdate({ update_type: 'comment_removed', message_id: 'c11' }, true)).toBe('ignored');
    expect(maxCalls).toHaveLength(0);
  });

  it('подписка бота включает события комментариев', () => {
    expect(MAX_BOT_UPDATE_TYPES).toEqual(expect.arrayContaining(['comment_created', 'comment_edited', 'comment_removed']));
  });
});
