/**
 * Стоп публикаций в Telegram-каналы Ведара с 01.01.2027.
 *
 * ФАС: с 01.01.2027 реклама в Telegram и YouTube — нарушение закона «О рекламе».
 * Владелец 14.12: «да с 01.01 закрываем тг каналы». С 2027-01-01T00:00 по
 * Камчатке (2026-12-31T12:00Z), а раньше — при TELEGRAM_CHANNELS_DISABLED=1,
 * любая публикация в публичные каналы (TELEGRAM_CHANNEL_ID @kamchatka_real,
 * TELEGRAM_AI_CHANNEL_ID @ai_hub_money) не уходит: no-op с записью в лог.
 *
 * Служебные пути не трогаются: бот Кузьмича, коды подтверждения, уведомления
 * о заявках, ПД-свободная копия заявок админу, SOS и тревоги в админ-чаты
 * (TELEGRAM_CHAT_ID, TELEGRAM_OWNER_ID) — их адресаты не каналы.
 * Каналы MAX и ВК не трогаются.
 */

/** 2027-01-01T00:00:00+12:00 (Asia/Kamchatka). */
export const TELEGRAM_CHANNELS_OFF_AT_MS = Date.UTC(2026, 11, 31, 12, 0, 0);

export const TELEGRAM_CHANNELS_OFF_REASON =
  'публикации в Telegram-каналы остановлены с 01.01.2027 (решение владельца 14.12)';

export function telegramChannelsDisabled(now: number = Date.now()): boolean {
  if (process.env.TELEGRAM_CHANNELS_DISABLED === '1') return true;
  return now >= TELEGRAM_CHANNELS_OFF_AT_MS;
}

function normChat(v: unknown): string {
  return String(v ?? '').trim().replace(/^@/, '').toLowerCase();
}

/** Адресат — публичный Telegram-канал Ведара (по env или по известному имени). */
export function isVedarTelegramChannel(chatId: unknown): boolean {
  const id = normChat(chatId);
  if (!id) return false;
  const known = [
    process.env.TELEGRAM_CHANNEL_ID,
    process.env.TELEGRAM_AI_CHANNEL_ID,
    '@kamchatka_real',
    '@ai_hub_money',
  ].map(normChat).filter(Boolean);
  // Служебные адресаты никогда не считаются каналом, даже при кривом env.
  const service = [process.env.TELEGRAM_CHAT_ID, process.env.TELEGRAM_OWNER_ID]
    .map(normChat).filter(Boolean);
  if (service.includes(id)) return false;
  return known.includes(id);
}

/** true — отправку в канал надо погасить. Пишет строку в лог. */
export function blockTelegramChannelPost(chatId: unknown, where: string, now: number = Date.now()): boolean {
  if (!telegramChannelsDisabled(now)) return false;
  if (!isVedarTelegramChannel(chatId)) return false;
  console.error(`[telegram-channels-off] ${TELEGRAM_CHANNELS_OFF_REASON}: ${where}, адресат ${String(chatId)} — не отправлено`);
  return true;
}

const PUBLISH_METHODS = /\/(sendMessage|sendPhoto|sendVideo|sendMediaGroup|sendAnimation|sendDocument|sendAudio|sendVoice|copyMessage|copyMessages|forwardMessage|forwardMessages)(\?|$)/i;

async function chatIdOf(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const q = new URL(url, 'https://api.telegram.org').searchParams.get('chat_id');
    if (q) return q;
    const body = init?.body;
    if (typeof body === 'string') {
      try { return (JSON.parse(body) as { chat_id?: unknown }).chat_id; } catch {
        return new URLSearchParams(body).get('chat_id');
      }
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) return body.get('chat_id');
    if (body instanceof URLSearchParams) return body.get('chat_id');
    if (typeof Request !== 'undefined' && input instanceof Request && !body) {
      const text = await input.clone().text();
      try { return (JSON.parse(text) as { chat_id?: unknown }).chat_id; } catch {
        return new URLSearchParams(text).get('chat_id');
      }
    }
  } catch (err) {
    // Не разобрали адресата — не мешаем отправке, но говорим об этом.
    console.error('[telegram-channels-off] не удалось прочитать адресата запроса:', err instanceof Error ? err.message : String(err));
  }
  return undefined;
}

const GUARD_MARK = Symbol.for('vedar.telegramChannelsFetchGuard');

/**
 * Страховка для прямых fetch к Bot API в обход общих публикаторов
 * (команды админ-бота /testchannels и /post agents живут в файлах зоны §7,
 * которые этот PR не трогает). Гасит только публикацию в каналы Ведара,
 * когда стоп включён; всё остальное идёт как было.
 */
export function installTelegramChannelsFetchGuard(): void {
  const g = globalThis as unknown as Record<symbol, unknown> & { fetch: typeof fetch };
  if (g[GUARD_MARK] || typeof g.fetch !== 'function') return;
  const original = g.fetch.bind(globalThis);
  const wrapped: typeof fetch = async (input, init) => {
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
      if (typeof url === 'string' && url.includes('/bot') && PUBLISH_METHODS.test(url) && telegramChannelsDisabled()) {
        const chatId = await chatIdOf(input, init);
        if (chatId !== undefined && chatId !== null && blockTelegramChannelPost(chatId, 'прямой вызов Bot API')) {
          return new Response(
            JSON.stringify({ ok: false, error_code: 403, description: TELEGRAM_CHANNELS_OFF_REASON }),
            { status: 403, headers: { 'content-type': 'application/json' } },
          );
        }
      }
    } catch (err) {
      // Страховка не должна ломать отправку.
      console.error('[telegram-channels-off] проверка запроса упала, отправка идёт как есть:', err instanceof Error ? err.message : String(err));
    }
    return original(input as RequestInfo, init);
  };
  g.fetch = wrapped;
  g[GUARD_MARK] = true;
}
