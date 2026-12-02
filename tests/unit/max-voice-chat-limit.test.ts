/**
 * Голос в MAX и предел чата (защита Ведара, PT-7): расшифровка —
 * платный вызов модели (callGeminiTranscribe), поэтому предел смотрится ДО неё.
 * Над пределом: не скачивать, не расшифровывать, не говорить «Слушаю...»,
 * ответить отказом с 112 и SOS. В пределах — как раньше, и место занимает
 * только aiChat по тексту (`peekMessengerSlot` его не занимает).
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
  takeMessengerSlot, peekMessengerSlot, resetMessengerChatGuardForTests, MESSENGER_DAY_LIMIT_TEXT, MESSENGER_REST_TEXT,
  MESSENGER_PER_MINUTE, MESSENGER_VOICE_REFUSED_PREFIX, MESSENGER_MINUTE_LIMIT_TEXT,
} from '@/lib/kuzmich/messenger-chat-guard';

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
    expect(m.processMessage).toHaveBeenCalledWith(expect.objectContaining({ chatId: CHAT, text: 'какая погода завтра', platform: 'max' }));
  });

  it('проверка голоса место не занимает: десять голосовых подряд, а предел занят только aiChat', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE * 3; i++) expect(peekMessengerSlot('max', CHAT).allowed).toBe(true);
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) expect(takeMessengerSlot('max', CHAT, 'привет').allowed).toBe(true);
    expect(peekMessengerSlot('max', CHAT).allowed).toBe(false);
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
