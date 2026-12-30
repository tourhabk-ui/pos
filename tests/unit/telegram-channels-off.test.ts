/**
 * Стоп публикаций в Telegram-каналы с 01.01.2027 (владелец 14.12:
 * «да с 01.01 закрываем тг каналы»). Служебные пути — бот, админ-чат,
 * заявки, SOS — не блокируются.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [] })) }));

import {
  telegramChannelsDisabled,
  isVedarTelegramChannel,
  blockTelegramChannelPost,
  installTelegramChannelsFetchGuard,
  TELEGRAM_CHANNELS_OFF_AT_MS,
} from '@/lib/notifications/telegram-channels-guard';
import { tgPostPhoto, tgPostMediaGroup, tgPostVideo } from '@/lib/notifications/telegram-channel';

const BEFORE = Date.UTC(2026, 11, 31, 11, 59, 59); // 31.12.2026 23:59:59 Камчатка
const AFTER = Date.UTC(2026, 11, 31, 12, 0, 0);    // 01.01.2027 00:00:00 Камчатка

let calls: string[] = [];

function stubFetch() {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: unknown }) => {
    const u = String(url);
    if (!u.includes('/bot')) {
      return { ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer };
    }
    let chat: unknown;
    const raw = init?.body;
    if (typeof raw === 'string') chat = (JSON.parse(raw) as { chat_id?: unknown }).chat_id;
    else if (raw instanceof FormData) chat = raw.get('chat_id');
    calls.push(`${u.split('/').pop()}|${String(chat)}`);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: 1 } } }), { status: 200 });
  }));
}

beforeEach(() => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
  vi.stubEnv('TELEGRAM_CHANNEL_ID', '@kamchatka_real');
  vi.stubEnv('TELEGRAM_AI_CHANNEL_ID', '@ai_hub_money');
  vi.stubEnv('TELEGRAM_CHAT_ID', '-100999000');
  vi.stubEnv('TELEGRAM_CHANNELS_DISABLED', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  stubFetch();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('дата отключения', () => {
  it('порог — 01.01.2027 00:00 по Камчатке', () => {
    expect(TELEGRAM_CHANNELS_OFF_AT_MS).toBe(Date.parse('2027-01-01T00:00:00+12:00'));
    expect(telegramChannelsDisabled(BEFORE)).toBe(false);
    expect(telegramChannelsDisabled(AFTER)).toBe(true);
  });

  it('TELEGRAM_CHANNELS_DISABLED=1 выключает раньше срока', () => {
    vi.stubEnv('TELEGRAM_CHANNELS_DISABLED', '1');
    expect(telegramChannelsDisabled(BEFORE)).toBe(true);
  });

  it('каналы узнаются по env и по имени, служебный чат — нет', () => {
    expect(isVedarTelegramChannel('@kamchatka_real')).toBe(true);
    expect(isVedarTelegramChannel('ai_hub_money')).toBe(true);
    expect(isVedarTelegramChannel('-100999000')).toBe(false);
    expect(isVedarTelegramChannel('123456')).toBe(false);
    vi.stubEnv('TELEGRAM_CHANNEL_ID', '-1001112223334');
    expect(isVedarTelegramChannel(-1001112223334)).toBe(true);
  });
});

describe('публикаторы каналов', () => {
  it('до срока пост в канал уходит', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE);
    await tgPostPhoto('@kamchatka_real', 'https://vedarai.ru/a.jpg', 'текст');
    expect(calls.some((c) => c.endsWith('|@kamchatka_real'))).toBe(true);
  });

  it('после срока фото, альбом и видео в каналы не уходят, в логе причина', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AFTER);
    const a = await tgPostPhoto('@kamchatka_real', 'https://vedarai.ru/a.jpg', 'текст');
    const b = await tgPostMediaGroup('@kamchatka_real', ['https://vedarai.ru/a.jpg', 'https://vedarai.ru/b.jpg'], 'текст');
    const c = await tgPostVideo('@ai_hub_money', 'https://vedarai.ru/v.mp4', 'текст');
    expect(calls.filter((c) => c.includes('kamchatka_real') || c.includes('ai_hub_money'))).toEqual([]);
    expect(a.ok && b.ok && c.ok).toBe(true);
    const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((x) => String(x[0]));
    expect(logged.some((l) => l.includes('[telegram-channels-off]'))).toBe(true);
  });

  it('по флагу окружения выключено и до срока', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE);
    vi.stubEnv('TELEGRAM_CHANNELS_DISABLED', '1');
    await tgPostPhoto('@kamchatka_real', 'https://vedarai.ru/a.jpg', 'текст');
    expect(calls.filter((c) => c.includes('send'))).toEqual([]);
  });

  it('ручной пост, которому после срока некуда идти, — отказ, а не «ok»', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AFTER);
    const { publishManualChannelPost, ManualChannelPostSchema } = await import('@/lib/notifications/manual-channel-post');
    const text = 'Открыли даты на Горелый: 12 и 14 января, группа до 6 человек, сбор в 7:00.';
    // У последнего поста MAX — единственный адрес, и он не настроен (Bugbot, #4875).
    vi.stubEnv('MAX_CHANNEL_ID', '');
    for (const post of [{ channel: 'ai', text }, { channel: 'travel', text, video: 'https://vedarai.ru/v.mp4' }, { channel: 'travel', text, toMax: true }]) {
      const r = await publishManualChannelPost(ManualChannelPostSchema.parse(post));
      expect(r.ok).toBe(false);
      expect(r.error).toContain('Не отправлено никуда');
    }
    expect(calls.filter((c) => c.includes('send'))).toEqual([]);
  });

  it('служебные адресаты не блокируются и после срока: админ-чат, личка бота', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AFTER);
    expect(blockTelegramChannelPost('-100999000', 'test')).toBe(false);
    expect(blockTelegramChannelPost('555000111', 'kuzmich')).toBe(false);
    await tgPostPhoto('-100999000', 'https://vedarai.ru/a.jpg', 'служебное');
    expect(calls.some((c) => c.endsWith('|-100999000'))).toBe(true);
  });
});

describe('страховка для прямых вызовов Bot API', () => {
  it('после срока гасит публикацию в канал и пропускает бота, админ-чат и SOS', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AFTER);
    installTelegramChannelsFetchGuard();
    const post = (chat: string, method = 'sendMessage') => fetch(`https://api.telegram.org/botT/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: 'x' }),
    });
    const blocked = await post('@ai_hub_money', 'sendPhoto');
    expect(blocked.status).toBe(403);
    await post('-100999000');
    await post('555000111');
    await post('@kamchatka_real');
    expect(calls).toEqual(['sendMessage|-100999000', 'sendMessage|555000111']);
  });

  it('до срока ничего не гасит', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE);
    installTelegramChannelsFetchGuard();
    await fetch('https://api.telegram.org/botT/sendMessage', {
      method: 'POST', body: JSON.stringify({ chat_id: '@kamchatka_real', text: 'x' }),
    });
    expect(calls).toEqual(['sendMessage|@kamchatka_real']);
  });
});

describe('служебные модули не знают о стопе каналов', () => {
  it('SOS, заявки и уведомления админу не импортируют ограничитель', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    for (const f of [
      'app/api/safety/sos/route.ts',
      'lib/notifications/pd-alert.ts',
      'lib/notifications/tg-send.ts',
      'lib/notifications/telegram.ts',
      'lib/telegram/admin-notify.ts',
    ]) {
      if (!existsSync(f)) continue;
      expect(readFileSync(f, 'utf8')).not.toContain('telegram-channels-guard');
    }
  });
});
