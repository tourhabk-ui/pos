/**
 * Голос в MAX и предел чата (защита Ведара, PT-7): расшифровка —
 * платный вызов модели (callGeminiTranscribe), поэтому допуск смотрится ДО неё.
 * Над минутным пределом и когда исчерпан потолок беды — не скачивать, не
 * расшифровывать, не говорить «Слушаю...», отказ с 112 и SOS.
 * Над обычным суточным пределом, пока жив потолок беды: расшифровать, засчитать
 * в потолок беды; если текст — беда, идёт в модель (слот уже занят); если нет —
 * отказ с 112 и SOS без модели. В пределах обычного дня — как раньше, место
 * место в минутном и дневном счёте занимает уже `admitMessengerVoice` (синхронно,
 * до первого await); aiChat второй слот не берёт (`messengerSlotTaken`).
 * Там же: под отказом (предел чата, стоп расходов) MAX не дописывает «Хотите
 * оформить заявку?». Вход — вызовом POST /api/max/kuzmich; подменены транспорт MAX, пул, модель
 * расшифровки и processMessage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  maxSend: vi.fn(),
  maxSendUser: vi.fn(),
  pool: vi.fn(),
  processMessage: vi.fn(),
  transcribe: vi.fn(),
  findPartner: vi.fn(),
}));

vi.mock('@/lib/max/max-fetch', () => ({
  maxBot: () => ({ api: { sendMessageToChat: m.maxSend, sendMessageToUser: m.maxSendUser, answerOnCallback: vi.fn() } }),
}));
vi.mock('@/lib/chat/inbound-seen', () => ({
  isRepeatedInbound: async (_s: string, _k: string, repeat: () => boolean) => repeat(),
  admitInbound: async (_s: string, _k: string, repeat: () => boolean) => (repeat() ? 'repeat' : 'unknown'),
  markInboundDone: async () => undefined,
}));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: m.pool, connect: async () => ({ query: m.pool, release: () => undefined }) },
}));
vi.mock('@/lib/requests/request-chat-service', () => ({
  captureChatText: async () => null,
  armChatWait: async () => ({ text: '', buttons: [] }),
  bindGuestChat: async () => [],
}));
vi.mock('@/lib/chat/conversation-reply', () => ({
  captureConvText: async () => null,
  isConvPayload: (p: string) => p.startsWith('cv:'),
  pressConv: async () => ({ text: '', buttons: [] }),
}));
vi.mock('@/lib/max/admin-link', () => ({
  findMaxAdmin: async () => ({ outcome: 'none' }),
  handleAdminStart: async () => false,
}));
vi.mock('@/lib/kuzmich/core', () => ({
  hasLiveBookingFlow: vi.fn(async () => false),
  processMessage: m.processMessage, cleanupPending: vi.fn(), saveMsg: vi.fn(), getHistory: vi.fn(async () => []),
}));
vi.mock('@/lib/kuzmich/operator-chat', () => ({
  PARTNER_EMAIL_BIND_CLOSED: 'привязка по почте закрыта',
  findPartnerByChat: m.findPartner,
  processPartnerMessage: vi.fn(),
}));
vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callGeminiTranscribe: m.transcribe,
}));

const max = await import('@/app/api/max/kuzmich/route');
const { clearMaxMessageDedup } = await import('@/lib/max/update-dedup');
import {
  takeMessengerSlot, admitMessengerVoice, resetMessengerChatGuardForTests, MESSENGER_DAY_LIMIT_TEXT, MESSENGER_REST_TEXT,
  MESSENGER_PER_MINUTE, MESSENGER_PER_DAY, MESSENGER_DISTRESS_PER_DAY,
  MESSENGER_VOICE_REFUSED_PREFIX, MESSENGER_MINUTE_LIMIT_TEXT, messengerRestText,
} from '@/lib/kuzmich/messenger-chat-guard';
import { configureDailySpendGateForTests } from '@/lib/ai/daily-spend-gate';

const KEY = 'test-webhook-key-voice-limit';
const CHAT = 5_501;
const URL_OK = `http://localhost/api/max/kuzmich?s=${KEY}`;

let midSeq = 0;
const voice = () => ({
  update_type: 'message_created',
  timestamp: 1,
  message: {
    sender: { user_id: CHAT, name: 'Анна' },
    recipient: { chat_id: CHAT, chat_type: 'dialog' },
    body: { mid: `voice-${++midSeq}`, seq: 1, text: null, attachments: [{ type: 'audio', payload: { url: 'https://i.oneme.max.ru/a.ogg' } }] },
  },
});
const sendVoice = () => max.POST(new NextRequest(URL_OK, { method: 'POST', body: JSON.stringify(voice()) }));
const replies = () => m.maxSend.mock.calls.filter((c) => c[0] === CHAT).map((c) => String(c[1]));

beforeEach(() => {
  clearMaxMessageDedup();
  resetMessengerChatGuardForTests();
  for (const f of [m.maxSend, m.maxSendUser, m.pool, m.processMessage, m.transcribe, m.findPartner]) f.mockReset();
  m.maxSend.mockResolvedValue({});
  m.maxSendUser.mockResolvedValue({});
  m.pool.mockResolvedValue({ rows: [], rowCount: 0 });
  m.findPartner.mockResolvedValue({ outcome: 'none' });
  m.transcribe.mockResolvedValue({ ok: true, text: 'какая погода завтра' });
  vi.stubEnv('MAX_BOT_TOKEN', 'test-token');
  vi.stubEnv('MAX_WEBHOOK_SECRET', KEY);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/ogg' } })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('голос в MAX: предел чата до расшифровки', () => {
  it('над минутным пределом — ни скачивания, ни расшифровки, ни «Слушаю...»; отказ с 112 и SOS', async () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot('max', CHAT, 'привет');
    await sendVoice();
    expect(m.transcribe).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(m.processMessage).not.toHaveBeenCalled();
    const out = replies();
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(MESSENGER_VOICE_REFUSED_PREFIX + MESSENGER_MINUTE_LIMIT_TEXT);
    expect(out[0]).toMatch(/(?<!\d)112(?!\d)/);
    expect(out[0]).toContain('vedarai.ru/sos');
    expect(out.join('\n')).not.toContain('Слушаю');
  });

  it('в пределах — расшифровка, «Слушаю...» и processMessage по тексту, как раньше', async () => {
    await sendVoice();
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    expect(replies()[0]).toBe('Слушаю...');
    expect(m.processMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: CHAT, text: 'какая погода завтра', platform: 'max', messengerSlotTaken: true,
    }));
  });

  it('допуск в пределах обычного дня сразу занимает минутное место: 10-й проходит, 11-й — отказ', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) {
      expect(admitMessengerVoice('max', CHAT)).toEqual({ allowed: true, reservedDistress: false });
    }
    expect(admitMessengerVoice('max', CHAT).allowed).toBe(false);
    expect(takeMessengerSlot('max', CHAT, 'привет').allowed).toBe(false);
  });
});

const textMsg = (text: string) => ({
  update_type: 'message_created',
  timestamp: 1,
  message: {
    sender: { user_id: CHAT, name: 'Анна' },
    recipient: { chat_id: CHAT, chat_type: 'dialog' },
    body: { mid: `text-${++midSeq}`, seq: 1, text },
  },
});

describe('MAX: под отказом нет «Хотите оформить заявку?»', () => {
  const ask = async (answer: string) => {
    m.processMessage.mockImplementation(async (o: { chatId: number; reply: (id: number, t: string) => Promise<void> }) => { await o.reply(o.chatId, answer); });
    await max.POST(new NextRequest(URL_OK, { method: 'POST', body: JSON.stringify(textMsg('Расскажи про тур на вулкан')) }));
    return m.maxSend.mock.calls.map((c) => JSON.stringify(c)).join('\n');
  };

  it('отказ по суточному пределу и стоп расходов — без кнопок брони', async () => {
    for (const refusal of [MESSENGER_DAY_LIMIT_TEXT, MESSENGER_REST_TEXT]) {
      m.maxSend.mockClear();
      const out = await ask(refusal);
      expect(out).toContain('112');
      expect(out).not.toContain('Хотите оформить заявку');
      expect(m.maxSend.mock.calls.length + m.maxSendUser.mock.calls.length).toBeGreaterThan(0);
    }
  });

  it('контроль: обычный ответ про тур кнопку брони по-прежнему получает', async () => {
    const out = await ask('Есть тур на Авачинский вулкан на субботу.');
    expect(out).toContain('Хотите оформить заявку');
  });
});

/** Заполняет обычный суточный предел, не упираясь в минутный: по сообщению раз в 61 с. */
function fillRegularDay(chatId: number = CHAT): void {
  const start = Date.parse('2026-12-02T10:00:00Z');
  for (let i = 0; i < MESSENGER_PER_DAY; i++) {
    vi.setSystemTime(new Date(start + i * 61_000));
    expect(takeMessengerSlot('max', chatId, 'привет').allowed).toBe(true);
  }
  vi.setSystemTime(new Date(start + MESSENGER_PER_DAY * 61_000));
}

describe('голос над обычным суточным пределом: пока жив потолок беды — расшифровать', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    fillRegularDay();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('расшифровка — беда: расшифровать, засчитать в потолок беды, отдать в processMessage со слотом уже занятым', async () => {
    m.transcribe.mockResolvedValue({ ok: true, text: 'Мы заблудились у вулкана, помогите' });
    await sendVoice();
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(replies()[0]).toBe('Слушаю...');
    expect(m.processMessage).toHaveBeenCalledWith(expect.objectContaining({
      chatId: CHAT,
      text: 'Мы заблудились у вулкана, помогите',
      platform: 'max',
      messengerSlotTaken: true,
    }));
    // Второй слот не берётся: после этой одной расшифровки в потолке ещё есть место.
    const next = admitMessengerVoice('max', CHAT);
    expect(next).toEqual({ allowed: true, reservedDistress: true });
  });

  it('расшифровка — не беда: расшифровать, засчитать в потолок беды, отказ с 112 и SOS, без модели', async () => {
    m.transcribe.mockResolvedValue({ ok: true, text: 'какая погода завтра' });
    await sendVoice();
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    expect(m.processMessage).not.toHaveBeenCalled();
    const out = replies();
    expect(out).toContain('Слушаю...');
    expect(out).toContain(MESSENGER_DAY_LIMIT_TEXT);
    expect(out.join('\n')).toMatch(/(?<!\d)112(?!\d)/);
    expect(out.join('\n')).toContain('vedarai.ru/sos');
    expect(out.join('\n')).not.toContain('Голосовое не расшифровано');
    expect(out.join('\n')).not.toContain('Хотите оформить заявку');
    // Засчитано: голос занял 1 место, ещё 29 заполняют потолок 30, 31-е — отказ без расшифровки.
    for (let i = 0; i < MESSENGER_DISTRESS_PER_DAY - 1; i++) {
      vi.setSystemTime(new Date(Date.now() + 61_000));
      expect(admitMessengerVoice('max', CHAT)).toEqual({ allowed: true, reservedDistress: true });
    }
    vi.setSystemTime(new Date(Date.now() + 61_000));
    const last = admitMessengerVoice('max', CHAT);
    expect(last.allowed).toBe(false);
    if (!last.allowed) {
      expect(last.text).toBe(MESSENGER_VOICE_REFUSED_PREFIX + MESSENGER_DAY_LIMIT_TEXT);
    }
  });

  it('когда исчерпан и потолок беды — без расшифровки, отказ с 112 и SOS', async () => {
    const start = Date.now();
    for (let i = 0; i < MESSENGER_DISTRESS_PER_DAY; i++) {
      vi.setSystemTime(new Date(start + i * 61_000));
      expect(takeMessengerSlot('max', CHAT, 'SOS, заблудились').allowed).toBe(true);
    }
    vi.setSystemTime(new Date(start + MESSENGER_DISTRESS_PER_DAY * 61_000));
    await sendVoice();
    expect(m.transcribe).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(m.processMessage).not.toHaveBeenCalled();
    const out = replies();
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(MESSENGER_VOICE_REFUSED_PREFIX + MESSENGER_DAY_LIMIT_TEXT);
    expect(out[0]).toMatch(/(?<!\d)112(?!\d)/);
    expect(out[0]).toContain('vedarai.ru/sos');
    expect(out.join('\n')).not.toContain('Слушаю');
  });
});

describe('голос в пределах обычного дня: слот до await, неудача тоже считается', () => {
  it('неудачная расшифровка — отказ с 112 и SOS, слот уже занят, processMessage не зовётся', async () => {
    m.transcribe.mockResolvedValue({ ok: false, reason: 'unintelligible' });
    await sendVoice();
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    expect(m.processMessage).not.toHaveBeenCalled();
    const out = replies().join('\n');
    expect(out).toContain('Слушаю...');
    expect(out).toContain('Не разобрал голосовое');
    expect(out).toMatch(/(?<!\d)112(?!\d)/);
    expect(out).toContain('vedarai.ru/sos');
    // Слот занят допуском: ещё 9 в эту минуту, 11-й — отказ без расшифровки.
    for (let i = 0; i < MESSENGER_PER_MINUTE - 1; i++) {
      expect(takeMessengerSlot('max', CHAT, 'привет').allowed).toBe(true);
    }
    m.transcribe.mockClear();
    m.maxSend.mockClear();
    await sendVoice();
    expect(m.transcribe).not.toHaveBeenCalled();
    expect(replies().join('\n')).toContain(MESSENGER_VOICE_REFUSED_PREFIX);
  });

  it('гонка: на последнем минутном месте из пяти параллельных голосовых расшифровывается одно', async () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE - 1; i++) takeMessengerSlot('max', CHAT, 'привет');
    m.transcribe.mockResolvedValue({ ok: true, text: 'какая погода завтра' });
    await Promise.all([sendVoice(), sendVoice(), sendVoice(), sendVoice(), sendVoice()]);
    expect(m.transcribe).toHaveBeenCalledTimes(1);
    const denied = replies().filter((t) => t.includes(MESSENGER_VOICE_REFUSED_PREFIX));
    expect(denied).toHaveLength(4);
  });
});

describe('голос на стопе расходов: без расшифровки, сразу messengerRestText', () => {
  beforeEach(() => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
    configureDailySpendGateForTests({ readSpendToday: async () => 5.01, budgetUsd: () => 5 });
  });
  afterEach(() => {
    configureDailySpendGateForTests(null);
  });

  it('до «Слушаю...» и без callGeminiTranscribe — 112 и SOS', async () => {
    await sendVoice();
    expect(m.transcribe).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(m.processMessage).not.toHaveBeenCalled();
    const out = replies();
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(messengerRestText(''));
    expect(out[0]).toContain(MESSENGER_REST_TEXT);
    expect(out[0]).toMatch(/(?<!\d)112(?!\d)/);
    expect(out[0]).toContain('vedarai.ru/sos');
    expect(out.join('\n')).not.toContain('Слушаю');
  });
});
