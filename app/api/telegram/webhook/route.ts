/**
 * POST /api/telegram/webhook
 *
 * Обработчик @kuzmichai_bot.
 *
 * Команды (публичные):
 *   /start     — приветствие
 *   /help      — список команд
 *   /route     — случайный маршрут из каталога
 *   /sezon     — AI-совет на текущий сезон
 *   /weather   — погода в Петропавловске-Камчатском
 *   /tip       — случайный совет путешественнику
 *   /operators — список партнёров
 *   <текст>    — Кузьмич: общий мозг lib/kuzmich/core (aiChat) с историей,
 *                инструментами, блоком 112 и чисткой телефонов и почт
 *
 * Admin:
 *   TELEGRAM_CHAT_ID — консоль (/stats, /post, статус заявки), если этот чат
 *   не забрала привязка администратора.
 *   Привязка из админки (adt_, lib/telegram/admin-link) — кабинет чтения
 *   с теми же кнопками, что в MAX. Контакты туристов сюда не отдаются.
 *   /stats              — статистика платформы
 *   /leads              — последние 5 заявок
 *   /digest             — AI дайджест платформы (лиды, брони, рекомендации)
 *   /agent <text>       — прямой запрос к PlatformAgent (любой intent)
 *   /post operator slug — публикация оператора в канал
 *   /post route uuid    — публикация маршрута в канал
 *   /post sezon         — AI генерирует сезонный пост в канал
 *
 * Безопасность: X-Telegram-Bot-Api-Secret-Token
 */

import { NextRequest, NextResponse } from 'next/server';
import { adminChatYieldsToPartner } from '@/lib/roles/admin-partner-chat';
import { repairTelegramHtml, splitTelegramHtmlReport, TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';
import { z } from 'zod';
import { telegramService } from '@/lib/notifications/telegram';
import {
  WIZARD_BUTTON, WIZARD_START, decodeWizard, isWizardPayload, wizardScreen, wizardStale,
  type WizardButton, type WizardScreen,
} from '@/lib/chat/trip-wizard';
import { TG_PHONE_REFUSAL_BUTTONS, TG_PHONE_REFUSAL_TEXT, hasPhone, maskPhones } from '@/lib/telegram/phone-guard';
import {
  LEAD_ASK_TRIP_TEXT, LEAD_CONSENT_OFFER_TTL_MS, LEAD_CONSENT_PRIVATE_ONLY_TEXT, LEAD_CONSENT_REOFFER_TEXT,
  LEAD_CONSENT_STALE_TEXT, LEAD_DECLINED_TEXT,
  leadConsentButtons, leadConsentPrompt, leadConsentRecord, parseLeadConsentPress,
} from '@/lib/telegram/lead-consent';
import { verifyWebhookSecret, refuseUnconfiguredWebhook } from '@/lib/telegram/webhook-secret';
import { isRepeatedTelegramUpdate } from '@/lib/telegram/update-dedup';
import { admitInbound, markInboundDone, claimStaleTelegram } from '@/lib/chat/inbound-seen';
import { verifyCronSecret } from '@/lib/auth/cron';
import { enqueueTelegramChat, telegramChatKey, webhookAwaitsHandler } from '@/lib/telegram/update-lane';
import { emphasizeTripDays, sanitizeForTelegram } from '@/lib/telegram/kuzmich-format';
import { matchTouristButton, touristReplyMarkup, touristRentalText, TOURIST_ASK_TEXT, type TouristButton } from '@/lib/telegram/tourist-keyboard';
import { chatHasRequests } from '@/lib/requests/chat-links';
import { isMyTripAsk, myTripMessage } from '@/lib/requests/my-trip';
import { isMyTripCancelPayload, isMyTripDatePayload } from '@/lib/requests/my-trip-ask';
import { isReschedulePress } from '@/lib/requests/reschedule/rules';
import { MCHS_CHAT_BUTTON, mchsTouristLinks, mchsTouristText } from '@/lib/safety/mchs-chat';
import { catalogFacts, loadShowcaseTours } from '@/lib/telegram/tourist-tours';
import { touristOperatorsList } from '@/lib/telegram/operators-list';
import { telegramWatchRedirect } from '@/lib/kuzmich/watch-flow';
import { query } from '@/lib/database';
import { callAIWithModelDirect } from '@/lib/ai/providers';
import { takeMessengerSlot } from '@/lib/kuzmich/messenger-chat-guard';
import { getModelForAgent } from '@/lib/ai/agent-models';
import { collapseRepeatedReply, requestButton, telegramOfferLinks } from '@/lib/kuzmich/answer-quality';
import { KUZMICH_SYSTEM, aiChat, getHistory, type ReplyFn } from '@/lib/kuzmich/core';
import { formatLiveSourceLine } from '@/lib/kuzmich/live-source-line';
import { detectEmergency, withSosBlock } from '@/lib/safety/sos-detector';
import { stripTags } from '@/lib/html/text';
import { logSwallowedFailure, logUndelivered } from '@/lib/observability/swallowed';
import {
  postRouteToChannel,
  postOperatorToChannel,
  postSezonToChannel,
  postFriendToChannel,
} from '@/lib/notifications/telegram-channel';
import { PlatformAgent } from '@/lib/agents/platform-agent';
import { classifyIntentByKeywords } from '@/lib/agents/intent-classifier';
import { verifyConnectToken } from '@/lib/telegram/connect-token';
import { PARTNER_ROLES } from '@/lib/auth/role-routes';
import { partnerLinkArgFromText, partnerTokenFromStart, verifyPartnerLinkToken } from '@/lib/partners/channel-link';
import { PARTNER_EMAIL_BIND_CLOSED, findPartnerByChat } from '@/lib/kuzmich/operator-chat';
import { parseStartContext } from '@/lib/kuzmich/start-context';
import { entryAfterRemember, entryFailed, entryTelegramHtml, rememberEntry, startContextEntry } from '@/lib/kuzmich/start-context-entry';
import { deleteBookingFlow } from '@/lib/kuzmich/core';
import { bindPartnerChannel, badLinkReplyText, boundMenuExtras, boundMenuRow, channelBoundText } from '@/lib/partners/bind-channel';
import { bindCodeMissedText, bindCodeRenewUrl, consumeBindCode, normalizeBindCode } from '@/lib/partners/bind-code';
import { parseRentalCabinetPress, telegramCabinetMarkup, type CabinetButton } from '@/lib/rental/cabinet-bar';
import { isRentalPilotSlug } from '@/lib/rental/operator-pilot';
import { tryRentalCabinetTelegramMessage, tryRentalCabinetTelegramPress } from '@/lib/rental/cabinet-telegram';
import { menuRows, type MenuButton } from '@/lib/roles/chat-menu';
import { adminMenu, parseRoleMenuPress } from '@/lib/roles/role-menu';
import { roleMenuScreen } from '@/lib/roles/role-screen';
import { tryRoleMenuTelegramMessage, tryRoleMenuTelegramPress } from '@/lib/roles/role-telegram';
import { cabinetPressEdits, isCabinetPayload } from '@/lib/chat-cabinet/payload';
import { telegramCabinetKeyboard } from '@/lib/chat-cabinet/render';
import type { CabinetScreen } from '@/lib/chat-cabinet/screens';
import { operatorReplyMarkup } from '@/lib/telegram/operator-desk';
import { GUIDE_INPUT_PLACEHOLDER, guideReplyMarkup, type ReplyKeyboardMarkup } from '@/lib/telegram/guide-desk';
import { isOperatorDeskPayload, operatorDeskPress } from '@/lib/telegram/operator-desk-press';
import { pressRefusalText, unwrapPress } from '@/lib/chat-cabinet/signed-payload';
import { armChatWait, captureChatText, pressDraft, type ChatReply } from '@/lib/requests/request-chat-service';
import { isChatPressPayload, parseChatPress, parseDraftPress } from '@/lib/requests/request-chat';
import { captureConvText, isConvPayload, pressConv } from '@/lib/chat/conversation-reply';
import { isOwnerPressPayload } from '@/lib/bookings/chat-owner-press';
import { roleChatCommands, setOperatorChatCommands, setRoleChatCommands } from '@/lib/telegram/role-commands';
import { handleMemberStart } from '@/lib/operators/member-channel';
import { resolveTelegramBotUsername } from '@/lib/telegram/bot-username';
import { statusTokenFromStart, touristBindReplyText } from '@/lib/seat-requests/core';
import { bindTouristChat } from '@/lib/seat-requests/service';
import { sendWelcomeMessage } from '@/lib/telegram/welcome';
import { createTicket, getUserOpenTickets, addTicketMessage } from '@/lib/support/ticket.service';
import { categorizeSupport, CATEGORY_LABELS, RESIDENT_INTRO } from '@/lib/support/categorize';
import { leadProcessor } from '@/lib/services/operators/lead-processor.service';
import { groupMonitor } from '@/lib/telegram/group-monitor';
import { createLead } from '@/lib/leads/create';
import { getPublicBaseUrl, isTechnicalHost } from '@/lib/config';
import { applyLeadStatus, LEAD_STATUS_ACTIONS } from '@/lib/leads/status-action';
import { leadVerifyReplyText, leadVerifyTokenFromStart } from '@/lib/leads/contact-verify';
import { verifyLeadContact } from '@/lib/leads/contact-verify-service';
import {
  handleTelegramAdminTurn,
  TELEGRAM_ADMIN_DENY,
  TELEGRAM_ADMIN_UNCHECKED,
  telegramAdminCallbackGate,
} from '@/lib/telegram/admin-chat';

export const dynamic = 'force-dynamic';

/** Роли, чей Telegram пишется и в карточку партнёра; transfer_operator — устаревшее имя перевозчика. */
const PARTNER_CHAT_ROLES: ReadonlySet<string> = new Set([...PARTNER_ROLES, 'transfer_operator']);

// Пользователи в процессе оформления заявки через /start lead. Запись
// появляется только после кнопки «Согласен» (слово владельца 06.12,
// lib/telegram/lead-consent): consentAt — время нажатия, оно и уходит в заявку.
const pendingLeadFlow = new Map<string, { firstName: string; startedAt: number; consentAt: number }>();
// Чаты, которым бот показал текст согласия, и когда (ревью безопасности
// #4204): «Согласен» засчитывается только там, где текст правда показан.
// Нажатие «Согласен» показ расходует: новая заявка — новый показ.
const leadConsentOffered = new Map<string, number>();
setInterval(() => {
  const now = Date.now();
  const cutoff = now - 30 * 60 * 1000;
  for (const [k, v] of pendingLeadFlow) {
    if (v.startedAt < cutoff) pendingLeadFlow.delete(k);
  }
  for (const [k, at] of leadConsentOffered) {
    if (now - at > LEAD_CONSENT_OFFER_TTL_MS) leadConsentOffered.delete(k);
  }
}, 5 * 60 * 1000);

const KUZMICH_TG_SUFFIX =
  '\n\nРЕЖИМ: Telegram-чат. Ответ 70-120 слов. HTML-теги: <b>жирный</b>, <i>курсив</i>. Без markdown-звёздочек.';

// ── Zod-схемы ─────────────────────────────────────────────────────────────────

const TelegramUserSchema = z.object({
  id: z.number(),
  username: z.string().optional(),
  first_name: z.string().optional(),
});

const TelegramChatSchema = z.object({
  id: z.number(),
  type: z.string().optional(),
});

const TelegramUpdateSchema = z.object({
  update_id: z.number(),
  message: z.object({
    message_id: z.number().optional(),
    from: TelegramUserSchema.optional(),
    chat: TelegramChatSchema.optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
  }).optional(),
  callback_query: z.object({
    id: z.string(),
    from: TelegramUserSchema,
    // message_id — чтобы кабинет в чате правил сообщение с кнопкой, а не слал новое.
    message: z.object({ message_id: z.number().optional(), chat: TelegramChatSchema.optional() }).optional(),
    data: z.string().optional(),
  }).optional(),
});

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from: { id: number; username?: string; first_name?: string };
    chat: { id: number; type: string };
    text?: string;
    caption?: string;
  };
  callback_query?: {
    id: string;
    from: { id: number; username?: string; first_name?: string };
    message?: { message_id?: number; chat: { id: number; type?: string } };
    data?: string;
  };
}

interface RouteRow { id: string; title: string; category: string; description: string | null }
/** Список заявок для Telegram: ПД не читаются — их здесь не показывают. */
interface LeadRow { id: string; route_title: string | null; created_at: string; status: string }
interface StatsRow {
  bookings_today: string; bookings_30d: string;
  leads_today: string;    leads_30d: string;
  total_users: string;    active_tours: string;
  views_today: string;    views_30d: string;
}
interface TopPageRow { path: string; cnt: string; }

// ── Утилиты ───────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isAdmin(userId: number): boolean {
  const adminId = process.env.TELEGRAM_CHAT_ID;
  return !!adminId && adminId === String(userId);
}

/** Ответ переписки по заявке: действия — кнопками, ссылки отбрасываются (их тут нет). */
async function sendChatReplyTg(chatId: string, reply: ChatReply): Promise<void> {
  const rows = reply.buttons
    .filter((b): b is { text: string; payload: string } => 'payload' in b)
    .map((b) => [{ text: b.text, payload: b.payload }]);
  if (rows.length) await sendRoleRows(chatId, reply.text, rows);
  else await sendHTML(chatId, reply.text);
}

async function sendHTML(chatId: string, text: string): Promise<void> {
  await telegramService.sendMessage({ chatId, text, parseMode: 'HTML' });
}

/**
 * Клавиатура туриста этого чата: «Моя поездка» — после первой заявки
 * (#2970, слово владельца 10.11). Отказ чтения — клавиатура без кнопки.
 */
async function touristMarkupFor(chatId: string | number): Promise<ReturnType<typeof touristReplyMarkup>> {
  return touristReplyMarkup((await chatHasRequests('telegram', chatId)) === true);
}

/** Личка туриста: та же HTML-отправка и постоянная клавиатура. Кабинету её не ставим. */
async function sendTourist(chatId: string, text: string): Promise<void> {
  await telegramService.sendMessage({
    chatId,
    text: repairTelegramHtml(text),
    parseMode: 'HTML',
    replyMarkup: await touristMarkupFor(chatId),
  });
}

/**
 * Ответ кабинета проката: та же строка кнопок под текстом.
 *
 * Свободная реплика кабинета — ответ модели, и в нём бывает голый `<`.
 * Прежняя отправка слала текст как есть и не смотрела на ответ Bot API:
 * 400 «can't parse entities» глотался, прокатчик не получал ничего.
 * Тот же разбор, что у ответа туриста: сначала HTML, который Bot API
 * примет; не принял — второй раз без тегов. Кнопки остаются на обеих
 * попытках. Не принят и второй — отказ в лог (§4.0).
 */
async function sendHtmlKeyboard(
  chatId: string,
  text: string,
  replyMarkup: { inline_keyboard: Array<Array<{ text: string; callback_data: string } | { text: string; url: string }>> },
  logLabel: string,
): Promise<void> {
  const clean = sanitizeForTelegram(text);
  const html = await telegramService.sendMessage({
    chatId, text: repairTelegramHtml(clean), parseMode: 'HTML', replyMarkup,
  });
  if (html.success) return;
  const plain = await telegramService.sendMessage({
    chatId, text: repairTelegramHtml(esc(stripTags(clean))), parseMode: 'HTML', replyMarkup,
  });
  if (!plain.success) {
    console.error(`[telegram/webhook] ${logLabel} не доставлен`, { html: html.error, plain: plain.error });
  }
}

/** Показать чату текст согласия на заявку с кнопками и запомнить показ (lib/telegram/lead-consent). */
async function offerLeadConsent(chatId: string, firstName: string | undefined): Promise<void> {
  leadConsentOffered.set(chatId, Date.now());
  await sendHtmlKeyboard(chatId, leadConsentPrompt(firstName), leadConsentButtons(), 'согласие на заявку');
}

async function sendRentalCabinet(chatId: string, text: string, buttons: CabinetButton[][] = []): Promise<void> {
  await sendHtmlKeyboard(chatId, text, telegramCabinetMarkup(buttons), 'ответ кабинета');
}

/**
 * Экран кабинета в чате (lib/chat-cabinet). Кнопка самого экрана (`cb:`)
 * правит это же сообщение; вкладка строки меню, слово и команда — новое
 * (строка меню стоит и под уведомлениями, их не правят). Правка не принята —
 * новым сообщением. Имён и телефонов на экранах Telegram нет — замок в
 * сервисе кабинета.
 */
async function sendCabinetTelegram(chatId: string, screen: CabinetScreen, editMessageId: number | null = null): Promise<void> {
  const replyMarkup = telegramCabinetKeyboard(screen.rows);
  const text = repairTelegramHtml(sanitizeForTelegram(screen.text));
  if (editMessageId !== null) {
    const edited = await telegramService.editMessageText({ chatId, messageId: editMessageId, text, parseMode: 'HTML', replyMarkup });
    if (edited.success) return;
    console.error('[telegram/webhook] правка экрана кабинета не принята — отправляю новым сообщением', edited.error);
  }
  const html = await telegramService.sendMessage({ chatId, text, parseMode: 'HTML', replyMarkup });
  if (html.success) return;
  const plain = await telegramService.sendMessage({
    chatId, text: repairTelegramHtml(esc(stripTags(sanitizeForTelegram(screen.text)))), parseMode: 'HTML', replyMarkup,
  });
  if (!plain.success) {
    console.error('[telegram/webhook] экран кабинета не доставлен', { html: html.error, plain: plain.error });
  }
}

function roleKeyboard(buttons: MenuButton[][]): { inline_keyboard: Array<Array<{ text: string; callback_data: string } | { text: string; url: string }>> } {
  return { inline_keyboard: buttons.map((row) => row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.payload }))) };
}

async function sendRoleRows(chatId: string, text: string, buttons: MenuButton[][]): Promise<void> {
  await sendHtmlKeyboard(chatId, text, roleKeyboard(buttons), 'ответ меню роли');
}

/** Кнопки мастера «Спланировать поездку» → строки меню (ссылка или нажатие). */
function wizardRows(buttons: WizardButton[][]): MenuButton[][] {
  return buttons.map((row) => row.map((b) => ({ text: b.text, payload: b.payload ?? '', ...(b.url ? { url: b.url } : {}) })));
}

/**
 * Экран мастера: правкой нажатого сообщения (шаги не копятся в чате), не
 * принята — новым сообщением.
 */
async function sendWizardTg(chatId: string, screen: WizardScreen, editMessageId: number | null): Promise<void> {
  const replyMarkup = roleKeyboard(wizardRows(screen.buttons));
  if (editMessageId !== null) {
    try {
      const edited = await telegramService.editMessageText({ chatId, messageId: editMessageId, text: screen.text, parseMode: 'HTML', replyMarkup });
      if (edited.success) return;
    } catch (err) {
      logSwallowedFailure('telegram/webhook', 'правка шага «Спланировать поездку»', err);
    }
  }
  await sendHtmlKeyboard(chatId, screen.text, replyMarkup, 'шаг «Спланировать поездку»');
}

/**
 * Постоянные кнопки телефона: туроператора (по умолчанию) или гида
 * (lib/telegram/guide-desk). Пустой inline их не заменяет.
 */
async function sendOperatorKeyboard(chatId: string, text: string, markup: ReplyKeyboardMarkup = operatorReplyMarkup()): Promise<void> {
  const clean = sanitizeForTelegram(text);
  const html = await telegramService.sendMessage({
    chatId,
    text: repairTelegramHtml(clean),
    parseMode: 'HTML',
    replyMarkup: markup,
  });
  if (html.success) return;
  const plain = await telegramService.sendMessage({
    chatId,
    text: repairTelegramHtml(esc(stripTags(clean))),
    parseMode: 'HTML',
    replyMarkup: markup,
  });
  if (!plain.success) {
    console.error('[telegram/webhook] постоянная клавиатура не доставлена', { html: html.error, plain: plain.error });
  }
}

/** Ряды подписей → постоянная клавиатура (гид); нет рядов — клавиатура туроператора. */
function persistentMarkup(rows?: string[][]): ReplyKeyboardMarkup {
  if (!rows) return operatorReplyMarkup();
  return { ...operatorReplyMarkup(), keyboard: rows.map((row) => row.map((text) => ({ text }))), input_field_placeholder: GUIDE_INPUT_PLACEHOLDER };
}

async function sendRenewCode(chatId: string, text: string): Promise<void> {
  await telegramService.sendMessage({
    chatId,
    text: repairTelegramHtml(sanitizeForTelegram(text)),
    parseMode: 'HTML',
    replyMarkup: { inline_keyboard: [[{ text: 'Получить новый', url: bindCodeRenewUrl() }]] },
  });
}

async function replyOperatorBound(
  chatId: string,
  numericChatId: number,
  bound: Awaited<ReturnType<typeof bindPartnerChannel>>,
): Promise<void> {
  const text = channelBoundText('telegram', bound);
  if (bound.ok && isRentalPilotSlug(bound.slug)) {
    await sendRentalCabinet(chatId, text);
    return;
  }
  if (bound.ok && bound.category === 'operator') {
    await sendOperatorKeyboard(chatId, text);
    void setOperatorChatCommands(numericChatId);
    return;
  }
  // Гид — постоянная клавиатура кабинета (lib/telegram/guide-desk) и те же
  // команды чата. Нет строки (кабинет в этом чате у другой карточки) — без
  // кнопок: они не сработали бы.
  const row = boundMenuRow(bound);
  if (row && bound.ok) {
    await sendOperatorKeyboard(chatId, text, guideReplyMarkup({
      partnerId: bound.partnerId, category: 'guide', slug: bound.slug, sellsTours: bound.sellsTours === true,
    }));
    void setRoleChatCommands(numericChatId, roleChatCommands([...row, ...boundMenuExtras(bound)]));
    return;
  }
  await sendHTML(chatId, text);
}

// ── Поиск пользователя по Telegram ID ────────────────────────────────────────

interface LinkedUser {
  id: string;
  name: string;
  role: string;
  email: string;
}

async function getUserByTelegramId(telegramId: number): Promise<LinkedUser | null> {
  try {
    const res = await query<LinkedUser>(
      `SELECT id, name, role, email FROM users WHERE telegram_id = $1 LIMIT 1`,
      [telegramId]
    );
    return res.rows[0] ?? null;
  } catch { return null; }
}

// ── Определение обращений в поддержку ─────────────────────────────────────────

const SUPPORT_TRIGGERS = [
  'помогите', 'помощь', 'поддержка', 'жалоба', 'обращение',
  'проблема', 'не работает', 'ошибка', 'баг', 'сломалось',
  'оператор не отвечает', 'деньги не пришли', 'возврат', 'верните',
  'не подтвердил', 'обманул', 'неправильно', 'недоволен', 'претензия',
  'не могу войти', 'заблокировали', 'что делать', 'куда обратиться',
];

function isSupportRequest(text: string): boolean {
  // Точные подписи кнопок кабинета тикет не создают. «Помощь» — справка;
  // обращение пишет только кнопка «Написать в поддержку».
  const exact = text.trim().toLowerCase().replace(/ё/g, 'е').replace(/[.!?…]+$/g, '').replace(/\s+/g, ' ');
  if (exact === 'помощь' || exact === 'справка') return false;
  const lower = text.toLowerCase();
  return SUPPORT_TRIGGERS.some(trigger => lower.includes(trigger));
}

// ── Кузьмич: общий мозг (аудит 15.10, TG-BRAIN) ──────────────────────────────
//
// До 15.10 этот вебхук — живой вход Telegram — отвечал туристу своей копией
// Кузьмича: одиночный вызов модели с сырым текстом и историей из
// chat_sessions. Без инструментов (обстановка и безопасность места — только
// из них), без серверного блока 112 на «мы заблудились», без чистки
// телефонов и почт перед зарубежной моделью и без сторожей утверждений о
// безопасности и доставке. У веба, MAX и второго входа /api/telegram/kuzmich
// всё это было через lib/kuzmich/core — и политика конфиденциальности
// обещала чистку для Telegram тоже. Теперь все три места, где вебхук давал
// слово Кузьмичу (личка, упоминание в группе, /sezon), идут в aiChat.
//
// aiChat, а не processMessage: processMessage добавляет к нему бронь в чате —
// спрашивает имя и телефон и повторяет их в подтверждении. Политика
// конфиденциальности (разд. 5) обещает, что Telegram несёт только служебные
// сообщения без ПД, и по той же причине контроль выхода здесь не ставится
// (lib/kuzmich/watch-flow). Включить бронь в чате Telegram — решение
// владельца, а не побочный эффект этой правки. Контроль выхода и
// slash-команды вебхук и так разбирает раньше.

/**
 * История Кузьмича в Telegram — tg_conversations под режимом 'tourist', как у
 * второго входа: chat_id тот же (бот один). Прежняя история вебхука
 * (chat_sessions, 'tg_<chatId>') перенесена туда миграцией, разговор не
 * обрывается на выкате.
 */
const KUZMICH_TG_MODE = 'tourist';

/**
 * Ответ Кузьмича в чат. Тот же разбор разметки, что у второго входа
 * (lib/telegram/kuzmich-format): модель пишет то звёздочками, то эмодзи.
 * Голый `<` и длина сверх 4096 — repairTelegramHtml: прежний sendHTML слал
 * ответ модели как есть, и Bot API на такой ответ отвечал 400 — турист не
 * получал ничего, а отказ не попадал никуда. Не принят HTML — второй раз
 * простым текстом; не принят и он — отказ в лог (§4.0).
 */
async function sendKuzmichReply(
  chatId: number,
  text: string,
  replyMarkup?: { inline_keyboard: Array<Array<{ text: string; url: string }>> } | ReturnType<typeof touristReplyMarkup>,
): Promise<void> {
  const clean = emphasizeTripDays(sanitizeForTelegram(text.replace(/TourHab/g, 'Ведар')));
  // Длинный ответ — частями (#3199, K8). Прежде он резался до 4096 знаков с
  // «…», и пропадал именно хвост: поправка к «всё спокойно», предупреждения
  // МЧС, строка про регистрацию и 112, смета и ID плана.
  const { parts, droppedChars } = splitTelegramHtmlReport(clean);
  if (droppedChars > 0) {
    console.error('[telegram/webhook] ответ Кузьмича длиннее пяти сообщений — хвост не отправлен', { droppedChars });
  }
  for (let i = 0; i < parts.length; i++) {
    // Клавиатура — под последней частью: кнопки остаются под концом ответа.
    const markup = i === parts.length - 1 ? replyMarkup : undefined;
    const part = parts[i]!;
    const html = await telegramService.sendMessage({ chatId: String(chatId), text: part, parseMode: 'HTML', replyMarkup: markup });
    if (html.success) continue;
    // Теги не приняты — та же часть без тегов; сущности (&lt;, &amp;) остаются верными.
    const plain = await telegramService.sendMessage({
      chatId: String(chatId), text: repairTelegramHtml(stripTags(part)), parseMode: 'HTML', replyMarkup: markup,
    });
    if (!plain.success) {
      console.error('[telegram/webhook] ответ Кузьмича не доставлен', { part: i + 1, of: parts.length, html: html.error, plain: plain.error });
      return;
    }
  }
}

/** Мозг не ответил вовсе (исключение) — человек узнаёт об этом, а не ждёт. */
const KUZMICH_FAILED_TEXT = 'Не получилось ответить — сбой на нашей стороне. Повторите через минуту. В беде — 112.';

/**
 * Свободный текст → aiChat (lib/kuzmich/core): инструменты, граница ПД
 * (redactUserTurns в цикле и на запасном пути), сторожа утверждений, блок 112
 * и замер ответа (surface telegram — его пишет aiChat, второго здесь нет).
 *
 * Блок 112 ставится и здесь, поверх core: aiChat ставит его только тому
 * ответу, который собрал сам. Если мозг упал исключением, человек получает
 * KUZMICH_FAILED_TEXT — и на «мы заблудились» он обязан нести блок тоже.
 * Второй раз блок не встаёт: withSosBlock видит в ответе 112 и МЧС.
 */
async function answerByKuzmich(opts: {
  chatId: number;
  text: string;
  userId: number | null;
  /** Личка туриста: клавиатура. Кабинет и группа — без неё. */
  tourist?: boolean;
}): Promise<void> {
  const touristMarkup = opts.tourist ? await touristMarkupFor(opts.chatId) : undefined;
  // Один ответ на сообщение. Список туров, пауза проката и цена прошлого
  // варианта собираются в aiChat (resolveCommercialTurn) и сюда не дописываются
  // второй раз: раньше пауза ставилась и текстом, и просьбой модели сказать то же.
  const reply: ReplyFn = (id, answer) => {
    // Текст одного сообщения: повтор паузы и цена без ссылки сюда не доходят.
    // Кабинет проката идёт другим отправителем и эту функцию не зовёт.
    const shown = telegramOfferLinks(collapseRepeatedReply(answer));
    const body = withSosBlock(shown, opts.text).text;
    const offer = requestButton(body);
    // Кнопка ведёт на форму, которая создаёт заявку. Клавиатуру туриста
    // на этом сообщении не заменяем второй ссылкой: пауза проката кнопки не получает.
    const markup = offer
      ? { inline_keyboard: [[{ text: offer.text, url: offer.url }]] }
      : touristMarkup;
    return sendKuzmichReply(id, body, markup);
  };
  try {
    await aiChat({
      chatId: opts.chatId, text: opts.text, mode: KUZMICH_TG_MODE, reply,
      // Имя не пишется: историю читают по роли и тексту, имя в ней не
      // читает никто — хранить его незачем (минимизация ПД, 152-ФЗ).
      userId: opts.userId, userName: null, platform: 'tg',
    });
  } catch (err) {
    logSwallowedFailure('telegram/webhook', 'ответ Кузьмича', err);
    await reply(opts.chatId, KUZMICH_FAILED_TEXT);
  }
}

async function answerTouristButton(chatId: string, button: TouristButton): Promise<void> {
  if (button === WIZARD_BUTTON) {
    await sendWizardTg(chatId, wizardScreen(WIZARD_START, Date.now()), null);
    return;
  }
  if (button === 'Погода') {
    await sendTourist(chatId, await getWeather());
    return;
  }
  if (button === 'Операторы') {
    await sendTourist(chatId, await touristOperatorsList());
    return;
  }
  if (button === 'Аренда авто') {
    await sendTourist(chatId, touristRentalText());
    return;
  }
  if (button === 'Задать вопрос') {
    await sendTourist(chatId, TOURIST_ASK_TEXT);
    return;
  }
  if (button === MCHS_CHAT_BUTTON) {
    // Правило, срок и ссылки — готовым текстом, без модели и без вопросов
    // человеку (lib/safety/mchs-chat). Клавиатура туриста стоит постоянно и
    // от ссылок под сообщением не пропадает.
    const sent = await telegramService.sendMessage({
      chatId,
      text: repairTelegramHtml(mchsTouristText()),
      parseMode: 'HTML',
      replyMarkup: { inline_keyboard: [mchsTouristLinks(getPublicBaseUrl())] },
    });
    if (!sent.success) console.error('[telegram/webhook] ответ «Регистрация в МЧС» не доставлен:', sent.error);
    return;
  }
  const facts = catalogFacts('подобрать тур', await loadShowcaseTours('подобрать тур'));
  if (facts.html) await sendTourist(chatId, facts.html);
  else await sendTourist(chatId, 'В каталоге Ведара сейчас нет живого тура. Название и цену я не выдумываю.');
  if (facts.inline) {
    await telegramService.sendMessage({
      chatId,
      text: 'Карточки — по кнопкам. Цена на кнопке из каталога.',
      parseMode: 'HTML',
      replyMarkup: facts.inline,
    });
  }
}

// ── Случайный маршрут ─────────────────────────────────────────────────────────

async function getRandomRoute(): Promise<RouteRow | null> {
  try {
    const res = await query<RouteRow>(
      `SELECT id::text, title, category, description FROM agent_route_knowledge
       WHERE is_visible = TRUE ORDER BY RANDOM() LIMIT 1`
    );
    return res.rows[0] ?? null;
  } catch { return null; }
}

// ── Погода (wttr.in, без API-ключа) ──────────────────────────────────────────

interface WttrCurrent {
  temp_C: string;
  FeelsLikeC: string;
  humidity: string;
  windspeedKmph: string;
  weatherDesc: Array<{ value: string }>;
  lang_ru?: Array<{ value: string }>;
}

async function getWeather(): Promise<string> {
  try {
    const res = await fetch(
      'https://wttr.in/Petropavlovsk-Kamchatsky?format=j1&lang=ru',
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) throw new Error('wttr.in unavailable');
    const data = await res.json() as { current_condition: WttrCurrent[] };
    const at = new Date().toISOString();
    const c = data.current_condition[0];
    const desc = c.lang_ru?.[0]?.value ?? c.weatherDesc[0]?.value ?? '';
    const t = parseInt(c.temp_C);
    const f = parseInt(c.FeelsLikeC);
    const sign = (n: number) => n > 0 ? `+${n}` : String(n);
    return [
      '🌤 <b>Петропавловск-Камчатский</b>',
      '',
      `🌡 <b>${sign(t)}°C</b>  (ощущается ${sign(f)}°C)`,
      desc ? `☁️ ${esc(desc)}` : '',
      `💨 Ветер: ${c.windspeedKmph} км/ч`,
      `💧 Влажность: ${c.humidity}%`,
      // Та же строка, что под ответом Кузьмича (#5032): откуда данные и когда получены.
      `\n${formatLiveSourceLine([{ kind: 'weather', source: 'wttr.in', verb: 'received', at }])}`,
    ].filter(Boolean).join('\n');
  } catch (err) {
    logSwallowedFailure('telegram/webhook', 'погода города', err);
    const failed = formatLiveSourceLine([{ kind: 'weather', source: 'wttr.in', verb: 'received', at: null, unavailable: true }]);
    return `Погода временно недоступна. Зайди позже.\n${failed}`;
  }
}

// ── Admin: статистика ─────────────────────────────────────────────────────────

async function getStats(): Promise<string> {
  try {
    const [statsRes, topRes] = await Promise.all([
      query<StatsRow>(`
        SELECT
          (SELECT COUNT(*)::text FROM operator_bookings WHERE created_at >= CURRENT_DATE)             AS bookings_today,
          (SELECT COUNT(*)::text FROM operator_bookings WHERE created_at >= NOW()-INTERVAL '30 days') AS bookings_30d,
          (SELECT COUNT(*)::text FROM leads    WHERE created_at >= CURRENT_DATE)             AS leads_today,
          (SELECT COUNT(*)::text FROM leads    WHERE created_at >= NOW()-INTERVAL '30 days') AS leads_30d,
          (SELECT COUNT(*)::text FROM users)                                                 AS total_users,
          (SELECT COUNT(*)::text FROM operator_tours WHERE is_active = TRUE)                          AS active_tours,
          (SELECT COUNT(*)::text FROM page_views WHERE created_at >= CURRENT_DATE)           AS views_today,
          (SELECT COUNT(*)::text FROM page_views WHERE created_at >= NOW()-INTERVAL '30 days') AS views_30d
      `),
      query<TopPageRow>(`
        SELECT path, COUNT(*)::text AS cnt
        FROM page_views
        WHERE created_at >= NOW() - INTERVAL '7 days'
        GROUP BY path ORDER BY cnt::int DESC LIMIT 5
      `),
    ]);
    const s = statsRes.rows[0];
    const today = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const lines = [
      `<b>Статистика TourHab</b>  <i>${today}</i>`,
      '',
      `👁 Просмотры сегодня: <b>${s.views_today}</b>   за 30 дней: <b>${s.views_30d}</b>`,
      `📦 Брони сегодня: <b>${s.bookings_today}</b>   за 30 дней: <b>${s.bookings_30d}</b>`,
      `📋 Лиды сегодня:  <b>${s.leads_today}</b>   за 30 дней: <b>${s.leads_30d}</b>`,
      '',
      `👥 Пользователей: <b>${s.total_users}</b>`,
      `🗺 Активных туров: <b>${s.active_tours}</b>`,
    ];
    if (topRes.rows.length) {
      lines.push('', '<b>Топ страниц за 7 дней:</b>');
      topRes.rows.forEach((r, i) => {
        lines.push(`${i + 1}. <code>${esc(r.path)}</code> — ${r.cnt}`);
      });
    }
    return lines.join('\n');
  } catch {
    return 'Не удалось загрузить статистику.';
  }
}

// ── Admin: последние лиды ─────────────────────────────────────────────────────

const STATUS_LABEL: Record<string, string> = {
  new: 'Новый',
  contacted: 'Позвонили',
  qualified: 'Квалифицирован',
  converted: 'Сделка',
  lost: 'Отказ',
};

async function getLastLeads(): Promise<string> {
  try {
    const res = await query<LeadRow>(
      `SELECT id::text, route_title, created_at::text, status
       FROM leads ORDER BY created_at DESC LIMIT 5`
    );
    if (!res.rows.length) return 'Заявок пока нет.';
    // Имя и телефон в Telegram не показываются (решение владельца 23.08):
    // ПД туриста идут только в MAX и в кабинет. Здесь — очередь и её состояние.
    const lines = ['<b>Последние 5 заявок:</b>', ''];
    res.rows.forEach((l, i) => {
      const date = new Date(l.created_at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const statusLabel = STATUS_LABEL[l.status] ?? l.status;
      lines.push(`${i + 1}. <code>${l.id}</code>  [${statusLabel}]`);
      if (l.route_title) lines.push(`   ${esc(l.route_title)}`);
      lines.push(`   <i>${date}</i>`);
    });
    lines.push('', 'Имя и телефон — в MAX и в кабинете.');
    return lines.join('\n');
  } catch {
    return 'Не удалось загрузить лиды.';
  }
}

// ── Lead creation from bot ───────────────────────────────────────────────────

/**
 * Заявка не записалась — турист слышит это, а не «оператор свяжется» (§4.0).
 * До 16.11 отказ записи глотался пустым catch, и бот всё равно отвечал
 * «Спасибо! Оператор свяжется с вами в ближайшее время»: человек ждал звонка
 * по заявке, которой нет.
 */
const LEAD_NOT_SAVED_TEXT =
  'Заявку записать не удалось — сбой на нашей стороне. Напишите сюда ещё раз через несколько минут или оставьте заявку на сайте: https://vedarai.ru/contact';

// ── Создание лида из Telegram /start lead flow ────────────────────────────────
async function createLeadFromTelegramFlow(
  chatId: string,
  firstName: string,
  telegramUserId: number,
  telegramUsername: string | null,
  message: string,
  /** Блок 112 к ответу, если сообщение — о беде (тот же, что у Кузьмича). */
  withSos: (reply: string) => string,
  /** Когда человек нажал «Согласен» под текстом согласия (lib/telegram/lead-consent). */
  consentAt: number,
): Promise<void> {
  let leadId: string | null;
  try {
    leadId = await createLead({
      name: firstName,
      phone: telegramUsername ? `@${telegramUsername}` : `tg:${telegramUserId}`,
      comment: message,
      source_url: 'https://t.me/kuzmichai_bot',
      source_data: {
        source: 'telegram_lead_flow',
        telegram_user_id: telegramUserId,
        telegram_username: telegramUsername,
        chat_id: chatId,
      },
      telegram_chat_id: chatId,
      pd_consent: leadConsentRecord(new Date(consentAt)),
      // Контакт — сам аккаунт Telegram после «Согласен»: подтверждён мессенджером (1551).
      contact_verify: 'telegram',
    });
  } catch (err) {
    logSwallowedFailure('telegram/webhook', 'запись заявки после /start lead', err);
    leadId = null;
  }
  // «Заявка принята» — только по записанной. До 16.11 это сообщение уходило
  // до записи, а отказ записи глотался: человек ждал подборку «через 1–2
  // минуты», которой не было, и заявки тоже.
  if (!leadId) {
    await sendHTML(chatId, withSos(LEAD_NOT_SAVED_TEXT));
    return;
  }
  await sendHTML(chatId, withSos([
    '✅ <b>Заявка принята!</b>',
    '',
    'Анализирую запрос, подбираю туры.',
    'Пришлю предложение прямо сюда через 1–2 минуты.',
  ].join('\n')));

  // AI обработка — после завершения отвечаем туристу в ТГ
  try {
    const proposal = await leadProcessor.process(leadId);
    const lines = [
      `<b>${esc(proposal.headline)}</b>`,
      '',
      proposal.intent.activity_types.length > 0
        ? `Направление: ${proposal.intent.activity_types.join(', ')}`
        : '',
      (proposal.intent.group_size ?? 0) > 1 ? `Группа: ${proposal.intent.group_size} чел.` : '',
      proposal.intent.budget_rub ? `Бюджет: ~${(proposal.intent.budget_rub / 1000).toFixed(0)}к руб` : '',
      proposal.intent.desired_dates ? `Даты: ${esc(proposal.intent.desired_dates)}` : '',
      '',
      proposal.primary_tour
        ? `<b>Рекомендую:</b> ${esc(proposal.primary_tour.title)} — от ${proposal.primary_tour.price.toLocaleString('ru-RU')} руб/чел`
        : '',
      '',
      `<i>${esc(proposal.intent.qualification_notes)}</i>`,
      '',
      'Менеджер свяжется с вами в ближайшее время для уточнения деталей.',
    ].filter(Boolean).join('\n');

    await logUndelivered('telegram/webhook', `подборка туристу по заявке ${leadId}`, telegramService.sendMessage({ chatId, text: lines, parseMode: 'HTML' }));
  } catch (err) {
    // Подборку обещали «через 1–2 минуты» — молчание читалось бы как
    // «ещё жду». Заявка при этом записана, и админ о ней уже знает.
    logSwallowedFailure('telegram/webhook', `подборка по заявке ${leadId}`, err);
    await sendHTML(chatId, 'Подборку собрать не удалось. Заявка записана — её видит менеджер Ведара.');
  }
}

// ── Основной обработчик ───────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  // Сверка через общий lib/telegram/webhook-secret. Здесь стояла своя копия с
  // обычным `!==`: то же правило в третьем месте и без защиты от тайминга.
  // Копии правил в этом репозитории расходятся — за один сегодняшний день это
  // случилось со списком глаголов, со стилем линии и с типом ключа.
  const verdict = verifyWebhookSecret(
    request.headers.get('X-Telegram-Bot-Api-Secret-Token'),
    process.env.TELEGRAM_WEBHOOK_SECRET,
  );
  if (verdict === 'forbidden') {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  // Без секрета — отказ, а не работа «без проверки» (аудит 15.10, P3-03): ниже
  // админ-ветка верит from.id из тела, и без секрета её открывал любой, кто
  // знает числовой id владельца. Почему это не глушит бота — в шапке
  // refuseUnconfiguredWebhook.
  if (verdict === 'not_configured') {
    return refuseUnconfiguredWebhook('telegram/webhook', 'TELEGRAM_WEBHOOK_SECRET');
  }

  let update: TelegramUpdate;
  try {
    const json = await request.json();
    const parsed = TelegramUpdateSchema.safeParse(json);
    if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });
    update = parsed.data as TelegramUpdate;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  // Фото с подписью отвечается по подписи (проверка качества 24.10): схема
  // подписи не знала, и «помогите, мы заблудились» под снимком оставалось
  // без ответа вовсе. Сам снимок здесь не разбирается — только его подпись.
  // Подпись-команда («/post …» под снимком) командой не становится.
  if (update.message && !update.message.text && update.message.caption?.trim()
    && !update.message.caption.trim().startsWith('/')) {
    update.message.text = update.message.caption;
  }

  // Повтор того же апдейта (Bot API не дождался ответа) — не отвечать дважды.
  // Память процесса, затем база: повтор после перезапуска тоже узнаётся (#3433).
  // Сообщение лежит в строке до конца обработки: упадёт процесс — новый запуск
  // подберёт его сам (GET ниже). Нажатия не хранятся: заново не исполняются.
  const updateKey = String(update.update_id);
  const admitted = await admitInbound('telegram', updateKey, () => isRepeatedTelegramUpdate(update.update_id),
    update.message ? { payload: recoverablePayload(update) } : {});
  if (admitted === 'repeat') {
    return NextResponse.json({ ok: true });
  }

  // 200 сразу, ход — в очереди чата. Иначе Bot API присылает следующий
  // апдейт, пока модель ещё отвечает на предыдущий.
  const work = enqueueTelegramChat(telegramChatKey(update), () => deliverAndMark(update, updateKey, admitted === 'new'));
  if (webhookAwaitsHandler()) await work;
  return NextResponse.json({ ok: true });
}

/**
 * Что лежит в строке до конца обработки: номер, чат, отправитель по id и текст.
 * Имени и ника нет — подобранное после перезапуска сообщение отвечается без
 * обращения по имени, но имя туриста в базе не хранится (как и в истории).
 */
function recoverablePayload(update: TelegramUpdate): TelegramUpdate {
  // Схема допускает сообщение без from и chat (служебные апдейты) — тип строже схемы.
  const msg = update.message as Partial<NonNullable<TelegramUpdate['message']>>;
  return {
    update_id: update.update_id,
    message: {
      message_id: msg.message_id,
      ...(msg.from ? { from: { id: msg.from.id } } : {}),
      ...(msg.chat ? { chat: { id: msg.chat.id, type: msg.chat.type } } : {}),
      // Номер телефона в строку восстановления не кладём (pd-guard, 22.11).
      ...(msg.text !== undefined ? { text: maskPhones(msg.text) } : {}),
    } as NonNullable<TelegramUpdate['message']>,
  };
}

/**
 * Обработать апдейт и отметить «обработано» — успехом или ошибкой: заново не
 * исполняется то, что могло исполниться наполовину (#3433).
 */
async function deliverAndMark(update: TelegramUpdate, updateKey: string, takenHere: boolean): Promise<void> {
  try {
    await deliverTelegramUpdate(update);
  } catch (err) {
    console.error('[telegram/webhook] апдейт не обработан', err instanceof Error ? err.message : err);
  } finally {
    if (takenHere) await markInboundDone('telegram', updateKey);
  }
}

/**
 * GET (CRON_SECRET): подобрать сообщения, брошенные прежним запуском (#3433).
 * Telegram получил 200 до обработки и сам не повторит; упал процесс — без
 * этого подбора человек остался бы без ответа. Зовёт instrumentation при
 * старте (lib/chat/recover-on-start). Берётся только старше двух минут (при
 * выкате старый процесс ещё отвечает на своё), не старше 15 и один раз; три исхода: подобрано N / нечего / база не ответила (503).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!verifyCronSecret(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const claim = await claimStaleTelegram();
  if (!claim.ok) {
    return NextResponse.json({ ok: false, error: 'Не смог прочитать брошенные сообщения' }, { status: 503 });
  }
  let recovered = 0;
  for (const item of claim.items) {
    const parsed = TelegramUpdateSchema.safeParse(item.payload);
    if (!parsed.success) {
      console.error('[telegram/webhook] брошенное сообщение не той формы — снято без ответа');
      await markInboundDone('telegram', item.key);
      continue;
    }
    const update = parsed.data as TelegramUpdate;
    recovered += 1;
    const work = enqueueTelegramChat(telegramChatKey(update), () => deliverAndMark(update, item.key, true));
    if (webhookAwaitsHandler()) await work;
  }
  if (recovered > 0) console.error(`[telegram/webhook] подобрано сообщений после перезапуска: ${recovered}`);
  return NextResponse.json({ ok: true, recovered });
}

/**
 * Голос, геопозиция, стикер или снимок без подписи в личке: разобрать их
 * здесь нечем, но и молчать нельзя — в них может быть беда (проверка
 * качества 24.10: голосовое SOS не получало никакого ответа).
 */
const NON_TEXT_REPLY =
  'Здесь я читаю только текст — напишите словами. В беде — звоните 112: '
  + 'работает без SIM-карты и баланса. Кнопка SOS с координатами: vedarai.ru/sos';

async function deliverTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (update.message && !update.message.text?.trim() && update.message.chat?.type === 'private') {
    await sendHTML(String(update.message.chat.id), NON_TEXT_REPLY);
    return;
  }

  // ── Текстовые сообщения ───────────────────────────────────────────────────
  if (update.message?.text && update.message.chat) {
    const chatId  = String(update.message.chat.id);
    const fromId  = update.message.from?.id ?? 0;
    let text      = update.message.text.trim();
    const admin   = isAdmin(fromId);

    // ── Группы и супергруппы: тихий мониторинг ─────────────────────────────
    const chatType = (update.message.chat as { type?: string }).type ?? 'private';
    if (chatType === 'group' || chatType === 'supergroup') {
      const groupTitle = (update.message.chat as { title?: string }).title ?? 'Группа';
      const fromName   = update.message.from?.first_name ?? 'Участник';

      // Собираем разведку асинхронно — не блокируем ответ Telegram
      groupMonitor.processMessage(chatId, groupTitle, fromName, text);

      // Отвечаем только если прямо @упомянули бота
      const botUser = (await resolveTelegramBotUsername()).name;
      const mentioned = text.toLowerCase().includes(`@${botUser.toLowerCase()}`);
      if (mentioned) {
        // Номер в группе не уходит ни в модель, ни в историю (pd-guard, 22.11).
        const cleanQ = maskPhones(text.replace(new RegExp(`@${botUser}`, 'gi'), '').trim());
        // Тот же мозг, что в личке (TG-BRAIN): «@бот мы заблудились» в
        // группе — такое же сообщение о беде. aiChat, а не processMessage:
        // бронь в чате спросила бы имя и телефон на виду у всей группы.
        await answerByKuzmich({
          chatId: update.message.chat.id,
          text: cleanQ || 'Привет! Чем помочь?',
          userId: update.message.from?.id ?? null,
        });
      }

      return;
    }

    // /start lv_{ключ} или тот же код текстом — турист подтверждает контакт
    // заявки с формы (1551, правило владельца 11.12, «да» 14.12). Только в
    // личном чате и раньше прочих веток: код не уходит ни Кузьмичу, ни в
    // черновик ответа.
    if (chatType === 'private') {
      const verifyKey = leadVerifyTokenFromStart(text);
      if (verifyKey !== null) {
        await sendHTML(chatId, leadVerifyReplyText(await verifyLeadContact(verifyKey, 'telegram')));
        return;
      }
    }

    // Ответ клиенту по заявке (30.10): чат ждёт текст после «Ответить
    // клиенту» — текст становится черновиком с предпросмотром. Не ждёт — null,
    // и сообщение идёт дальше обычным путём.
    if (chatType === 'private') {
      const drafted = await captureChatText(update.message.chat.id, text, 'telegram');
      if (drafted) {
        await sendChatReplyTg(chatId, drafted);
        return;
      }
      // Ответ туристу в чате Ведара — тот же черновик с маской ПД.
      const convDraft = await captureConvText(update.message.chat.id, text, 'telegram');
      if (convDraft) {
        await sendChatReplyTg(chatId, convDraft);
        return;
      }
    }

    // Администратор по привязке из админки (adt_, миграция 1330). Личный чат:
    // группы уже вышли выше и таблицу привязки не спрашивают. Чужой /start
    // (op_, link_, lead) ход не забирает. Владелец консоли TELEGRAM_CHAT_ID
    // остаётся на ней и с привязкой: /leads, /post, /digest у кабинета чтения
    // нет, и после «Старт» по adt_ они отвечали «Не понял команду» (проверка
    // каналов 25.10). Сама ссылка adt_ доходит и до него — так её гасят.
    if (chatType === 'private' && fromId > 0 && (!admin || /^\/start\s+\S/.test(text))) {
      const turn = await handleTelegramAdminTurn({
        text,
        fromId,
        nowMs: Date.now(),
        yieldToPartner: (t) => adminChatYieldsToPartner('telegram', update.message!.chat.id, t),
        reply: async (body, buttons) => {
          if (buttons?.length) await sendRoleRows(chatId, body, buttons);
          else await sendHTML(chatId, body);
        },
      });
      if (turn === 'handled') return;
      if (turn === 'tourist') {
        await answerByKuzmich({
          chatId: update.message.chat.id,
          text,
          userId: update.message.from?.id ?? null,
          tourist: true,
        });
        return;
      }
    }

    // /start [link_{token}] — привязка аккаунта или приветствие.
    // Голое «op_…» в личке — тот же код, что аргумент /start: клиент мог
    // отдать его обычным сообщением. В группе (уже вышла выше) чат не пишем.
    const typedLink = chatType === 'private' ? partnerLinkArgFromText(text) : null;
    if (text.startsWith('/start') || typedLink !== null) {
      const arg = typedLink ?? text.slice('/start'.length).trim();
      // Личный чат: кто открыл ссылку — для входа на сайт через Telegram (1336).
      // В личном чате id чата равен id человека; иначе владелец не пишется.
      const linkOpener = chatType === 'private' && fromId > 0 && update.message.chat.id === fromId ? fromId : null;

      // /start ABC123 — код из кабинета туроператора. Пишет чат в карточку
      // партнёра, не в users.telegram_id: администратор в «Войти как»
      // не получает командный центр.
      if (normalizeBindCode(arg)) {
        const consumed = await consumeBindCode(arg, 'telegram', update.message.chat.id);
        if (!consumed.ok) {
          console.error(`[telegram-webhook] код привязки не подошёл: ${consumed.reason}`);
          const missed = consumed.reason === 'db_error'
            ? 'Не удалось проверить код — база не ответила. Попробуйте через несколько минут.'
            : bindCodeMissedText();
          await sendRenewCode(chatId, missed);
          return;
        }
        const byCode = await bindPartnerChannel(consumed.partnerId, 'telegram', update.message.chat.id, linkOpener);
        if (!byCode.ok) {
          console.error(`[telegram-webhook] код принят, карточка не записана: ${byCode.reason}`);
          await sendRenewCode(chatId, 'Не удалось сохранить привязку. Нажмите «Получить новый».');
          return;
        }
        await replyOperatorBound(chatId, update.message.chat.id, byCode);
        return;
      }

      // /start op_{token} — оператор подключает этот чат к получению заявок
      // (ссылку выдал администратор, lib/partners/channel-link). Пишется в
      // карточку ПАРТНЁРА, а не человека: у импортированных операторов
      // аккаунта на платформе нет.
      const partnerToken = partnerTokenFromStart(arg);
      if (partnerToken !== null) {
        const check = verifyPartnerLinkToken(partnerToken);
        if (!check.ok) {
          console.error(`[telegram-webhook] ссылка привязки оператора отклонена: ${check.reason}`);
          if (check.reason === 'expired') {
            await sendHtmlKeyboard(
              chatId,
              badLinkReplyText(check.reason),
              { inline_keyboard: [[{ text: 'Получить новую ссылку', url: bindCodeRenewUrl() }]] },
              'partner-link-expired',
            );
          } else {
            await sendHTML(chatId, badLinkReplyText(check.reason));
          }
          return;
        }
        const bound = await bindPartnerChannel(check.partnerId, 'telegram', update.message.chat.id, linkOpener);
        await replyOperatorBound(chatId, update.message.chat.id, bound);
        return;
      }

      // /start om_{token} — менеджер команды оператора подключает этот чат к
      // уведомлениям кабинета (CRM 2г-4). Пишется в ЕГО строку команды, а не в
      // карточку партнёра: чат кабинета остаётся за владельцем.
      if (await handleMemberStart(arg, 'telegram', update.message.chat.id, (t) => sendHTML(chatId, t))) {
        return;
      }

      // /start sr_{ключ статуса} — турист хочет получить ответ оператора на
      // запрос мест сюда (lib/seat-requests). Ответ уже есть — уходит сразу.
      const seatToken = statusTokenFromStart(arg);
      if (seatToken !== null) {
        const bound = await bindTouristChat(seatToken, 'telegram', update.message.chat.id);
        await sendHTML(chatId, touristBindReplyText(bound));
        return;
      }

      // /start link_{token} — привязка email-аккаунта к Telegram
      if (arg.startsWith('link_')) {
        const token = arg.slice('link_'.length);
        const userId = verifyConnectToken(token);

        if (!userId) {
          await sendHTML(chatId, [
            '<b>Ссылка недействительна или истекла.</b>',
            '',
            'Получи новую в личном кабинете: Профиль → Подключить Telegram.',
          ].join('\n'));
          return;
        }

        // Связываем telegram_id с аккаунтом
        const linkRes = await query<{ name: string; role: string }>(
          `UPDATE users SET telegram_id = $1, telegram_username = $2
           WHERE id = $3 AND (telegram_id IS NULL OR telegram_id = $1)
           RETURNING name, role`,
          [update.message.from.id, update.message.from.username ?? null, userId]
        );

        if (!linkRes.rows[0]) {
          await sendHTML(chatId, 'Аккаунт уже привязан к другому Telegram. Обратись в поддержку.');
          return;
        }

        const { name, role } = linkRes.rows[0];

        // Партнёр любой из шести ролей — адрес и в карточку партнёра. До
        // 09.10 только оператор и гид: у жилья, проката, перевозчика и агента
        // чат ложился лишь в users.telegram_id, и уведомления, читающие
        // колонку партнёра (бронь жилья, аренда), его не видели, хотя
        // reachForPartner считал партнёра подключённым (CRM 1в-3).
        if (PARTNER_CHAT_ROLES.has(role)) {
          await query(
            `UPDATE partners SET telegram_chat_id = $1 WHERE user_id = $2`,
            [update.message.from.id, userId]
          ).catch((err: unknown) => {
            const code = (err as { code?: string })?.code ?? 'нет SQLSTATE';
            console.error('[telegram/link] чат не записан в карточку партнёра, SQLSTATE', code);
          });
        }

        // Отправляем персональное приветствие
        void sendWelcomeMessage(userId, {
          telegramId: update.message.from.id,
          name,
          role,
          isNewUser: false,
        });

        return;
      }

      // /start lead — турист хочет оставить заявку. Сначала согласие на
      // данные кнопкой (слово владельца 06.12): до «Согласен» заявка не
      // пишется, и описание поездки идёт обычным вопросом Кузьмичу.
      if (arg === 'lead') {
        pendingLeadFlow.delete(chatId);
        await offerLeadConsent(chatId, update.message?.from?.first_name);
        return;
      }

      // /start без параметра — у привязанного прокатчика это кабинет, не меню туриста.
      if (!admin && await tryRentalCabinetTelegramMessage({
        chatId: update.message.chat.id,
        text: '/start',
        fromName: update.message.from?.first_name ?? null,
        send: (body, buttons) => sendRentalCabinet(chatId, body, buttons),
      })) {
        return;
      }
      if (!admin && await tryRoleMenuTelegramMessage({
        chatId: update.message.chat.id,
        text: '/start',
        fromName: update.message.from?.first_name ?? null,
        chatType,
        send: (body, buttons) => sendRoleRows(chatId, body, buttons),
        sendPersistent: (body, rows) => sendOperatorKeyboard(chatId, body, persistentMarkup(rows)),
        sendCabinet: (screen) => sendCabinetTelegram(chatId, screen),
      })) {
        return;
      }

      // Вход по ссылке тура или компании (слово владельца 05.12: мессенджеры —
      // функция экосистемы Ведара; lib/kuzmich/start-context-entry). Только
      // личный чат и не консоль владельца; стоит после всех разборщиков
      // аргумента (вход, привязка, коды кабинета, lead) и после кабинетов —
      // их параметры он не берёт (белый список parseStartContext). Сначала
      // снимается начатый сценарий lead: иначе следующий вопрос о туре стал бы
      // лидом с именем профиля. Привязку чата прочитать не удалось — «не смог
      // проверить», без записи. Заявки здесь нет: имя и телефон в Telegram не
      // принимаются, кнопки ведут на форму тура и в MAX.
      const startContext = chatType === 'private' && !admin ? parseStartContext(arg) : null;
      if (startContext) {
        pendingLeadFlow.delete(chatId);
        const tgChat = update.message.chat.id;
        // Черновик заявки того же чата (его ведёт второй вход бота) — тоже снять.
        await deleteBookingFlow(tgChat, KUZMICH_TG_MODE, new Map());
        const binding = await findPartnerByChat('telegram', tgChat);
        const found = binding.outcome === 'unavailable' ? entryFailed() : await startContextEntry(startContext, 'telegram');
        // История — до отправки: сверх предела вместо приветствия уходит отказ.
        const remembered = found.remember
          ? await rememberEntry({ channel: 'telegram', chatId: tgChat, mode: KUZMICH_TG_MODE, userId: fromId > 0 ? fromId : null, text: found.text })
          : null;
        const entry = entryAfterRemember(found, remembered);
        const rows = entry.buttons.flatMap((b) => (b.kind === 'link' ? [[{ text: b.text, url: b.url }]] : []));
        await sendKuzmichReply(tgChat, entryTelegramHtml(entry.text, telegramOfferLinks), rows.length ? { inline_keyboard: rows } : undefined);
        return;
      }

      // /start без параметра — проверяем знаем ли мы этого пользователя
      const linkedUser = await getUserByTelegramId(fromId);

      if (linkedUser) {
        const firstName = linkedUser.name.split(' ')[0];
        const roleLabel: Record<string, string> = {
          tourist: 'Рад снова видеть тебя',
          operator: 'Кабинет оператора',
          guide: 'Кабинет гида',
          agent: 'Кабинет агента',
          admin: 'Командный центр',
        };
        const greeting = [
          `<b>${roleLabel[linkedUser.role] ?? 'Привет'}, ${esc(firstName)}!</b>`,
          '',
          'Твой личный канал на Ведаре активен. Команды:',
          '/help — всё что я умею',
          '/route — случайный маршрут',
          '/weather — погода сейчас',
          '',
          'Или просто спроси — отвечу.',
        ].join('\n');
        if (!admin && linkedUser.role === 'tourist') await sendTourist(chatId, greeting);
        else await sendHTML(chatId, greeting);
      } else {
        const greeting = [
          '<b>Привет! Я — Кузьмич.</b>',
          '',
          'Помогаю спланировать поездку по Камчатке на Ведаре: маршрут, сезон, погода и туры из каталога.',
          '',
          'Кнопки внизу: подобрать тур, погода, аренда авто, операторы. Или пишите своими словами.',
          '',
          'Уже есть аккаунт на <a href="https://vedarai.ru">vedarai.ru</a>? Привяжите Telegram в профиле.',
        ].join('\n');
        if (admin) await sendHTML(chatId, greeting);
        else await sendTourist(chatId, greeting);
      }
      return;
    }

    // /login — одноразовая ссылка входа на сайт (5 минут) для привязанной
    // учётной записи: туриста, оператора, гида. Роли admin и учётным записям
    // с двухфакторной проверкой не выдаётся — им обычный вход
    // (lib/auth/magic-link.ts). Группы сюда не доходят: выше ранний выход.
    if (text.startsWith('/login')) {
      const linkedUser = await getUserByTelegramId(fromId);
      if (!linkedUser) {
        await sendHTML(chatId, [
          '<b>Аккаунт не привязан.</b>',
          '',
          'Зарегистрируйся на <a href="https://vedarai.ru">vedarai.ru</a>',
          'и привяжи Telegram в разделе Профиль.',
        ].join('\n'));
        return;
      }

      const { magicLinkAllowed, signMagicToken, MAGIC_LINK_REFUSED_TEXT } = await import('@/lib/auth/magic-link');
      // Не прочиталось — ссылку не выдаём: решение «можно» без данных было бы угадыванием.
      const gate = await query<{ mfa_enabled: boolean | null; preferences: unknown }>(
        'SELECT mfa_enabled, preferences FROM users WHERE id = $1', [linkedUser.id],
      ).then((r) => r.rows[0] ?? null).catch(() => null);
      if (!gate || !magicLinkAllowed({ role: linkedUser.role, mfa_enabled: gate.mfa_enabled, preferences: gate.preferences })) {
        await sendHTML(chatId, esc(MAGIC_LINK_REFUSED_TEXT));
        return;
      }
      const magicToken = await signMagicToken(linkedUser.id);

      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';
      const link = `${siteUrl}/api/auth/magic?token=${magicToken}`;

      await sendHTML(chatId, [
        `<b>Привет, ${linkedUser.name.split(' ')[0]}!</b>`,
        '',
        'Нажми кнопку ниже — войдёшь без пароля.',
        '<i>Ссылка действует 5 минут и срабатывает один раз.</i>',
        '',
        `<a href="${link}">Войти в систему →</a>`,
      ].join('\n'));
      return;
    }

    // Команды кабинета туроператора и гида (/bookings) — раньше туристской справки.
    const deskHead = text.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!admin && (deskHead === '/help' || deskHead === '/requests' || deskHead === '/tours' || deskHead === '/seats'
      || deskHead === '/bookings' || deskHead === '/tasks' || deskHead === '/today' || deskHead === '/clients')) {
      if (await tryRoleMenuTelegramMessage({
        chatId: update.message.chat.id,
        text,
        fromName: update.message.from?.first_name ?? null,
        chatType,
        send: (body, buttons) => sendRoleRows(chatId, body, buttons),
        sendPersistent: (body, rows) => sendOperatorKeyboard(chatId, body, persistentMarkup(rows)),
        sendCabinet: (screen) => sendCabinetTelegram(chatId, screen),
      })) {
        return;
      }
    }

    // /help
    if (text.startsWith('/help')) {
      const adminBlock = admin
        ? '\n<b>Админ:</b>\n/stats — статистика\n/leads — последние заявки\n/groups — мониторинг групп\n/digest — AI дайджест\n/agent &lt;текст&gt; — PlatformAgent\n/post operator &lt;slug&gt;\n/post route &lt;uuid&gt;\n/post sezon — AI-пост в канал'
        : '';
      const helpText = [
        '<b>Команды Кузьмича:</b>',
        '',
        '/route — случайный маршрут из каталога',
        '/weather — погода в Петропавловске',
        '/tip — случайный совет',
        '/operators — список партнёров',
        '/sezon — совет по сезону',
        adminBlock,
        '',
        'Или просто напиши вопрос — отвечу как местный.',
        '',
        '<a href="https://vedarai.ru/routes">Все маршруты →</a>',
      ].filter(s => s !== '').join('\n');
      if (admin) await sendRoleRows(chatId, helpText, menuRows(adminMenu()));
      else await sendHTML(chatId, helpText);
      return;
    }

    // /weather
    if (text.startsWith('/weather')) {
      const weather = await getWeather();
      await sendHTML(chatId, weather);
      return;
    }

    // /tip
    if (text.startsWith('/tip')) {
      // Прямой вызов модели мимо aiChat: предел чата (PT-7) ставится здесь же.
      const slot = takeMessengerSlot('tg', chatId, text);
      if (!slot.allowed) {
        await sendHTML(chatId, slot.text);
        return;
      }
      const tip = await callAIWithModelDirect([
        { role: 'system', content: KUZMICH_SYSTEM + KUZMICH_TG_SUFFIX },
        { role: 'user', content: 'Дай один конкретный практический совет туристу, который едет на Камчатку первый раз. Не общие слова — что-то реально полезное из личного опыта.' },
      ], getModelForAgent('kuzmich'));
      await sendHTML(chatId, tip);
      return;
    }

    // /operators
    if (text.startsWith('/operators')) {
      const list = await touristOperatorsList();
      await sendHTML(chatId, list);
      return;
    }

    // /route
    if (text.startsWith('/route')) {
      const route = await getRandomRoute();
      if (!route) {
        await sendHTML(chatId, 'Маршруты загружаются. Загляни сам: <a href="https://vedarai.ru/routes">vedarai.ru/routes</a>');
      } else {
        const desc = route.description ? route.description.slice(0, 220).trimEnd() + '…' : '';
        await sendHTML(chatId, [
          `<b>${esc(route.title)}</b>`,
          '',
          desc,
          '',
          `<a href="https://vedarai.ru/routes/${route.id}">Подробнее на Ведаре →</a>`,
        ].filter(Boolean).join('\n'));
      }
      return;
    }

    // /sezon
    if (text.startsWith('/sezon')) {
      const month = new Date().toLocaleString('ru-RU', { month: 'long' });
      // Вопрос свой, но история разговора — туриста, и в ней бывают его
      // телефон и почта: тот же мозг и та же граница ПД (TG-BRAIN).
      await answerByKuzmich({
        chatId: update.message.chat.id,
        text: `Сейчас ${month}. Один конкретный совет: что стоит делать туристу на Камчатке прямо сейчас?`,
        userId: update.message.from?.id ?? null,
      });
      return;
    }

    // ── Admin-команды ─────────────────────────────────────────────────────────

    // /stats
    if (text.startsWith('/stats')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      const stats = await getStats();
      await sendHTML(chatId, stats);
      return;
    }

    // /leads
    if (text.startsWith('/leads')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      const leads = await getLastLeads();
      await sendHTML(chatId, leads);
      return;
    }

    // /groups — мониторинг Telegram-групп (только admin)
    if (text.startsWith('/groups')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      const groups = await groupMonitor.getMonitoredGroups();
      if (!groups.length) {
        await sendHTML(chatId, 'Группы ещё не добавлены.\n\nДобавь бота в туристическую группу в Telegram — он начнёт собирать разведку автоматически.\n\n<i>Не забудь отключить privacy mode в BotFather: /setprivacy → Disabled</i>');
        return;
      }
      const lines = ['<b>Мониторируемые группы:</b>', ''];
      for (const g of groups) {
        const lastAct = new Date(g.lastActivityAt).toLocaleDateString('ru-RU');
        lines.push(`📡 <b>${esc(g.title)}</b>`);
        lines.push(`   Сообщений: ${g.totalMessages}  ·  Активность: ${lastAct}`);
        lines.push(`   ID: <code>${g.id}</code>`);
        lines.push('');
      }
      const recent = await groupMonitor.getRecentIntel(5);
      if (recent.length > 0) {
        lines.push('<b>Последние находки:</b>', '');
        for (const r of recent) {
          const d = new Date(r.date).toLocaleDateString('ru-RU');
          lines.push(`📌 <b>${esc(r.group)}</b>  <i>${d}</i>  (${r.messages} сообщ.)`);
          if (r.intel.key_insights?.length) {
            r.intel.key_insights.slice(0, 2).forEach(i => lines.push(`   • ${esc(i)}`));
          }
          if (r.intel.hot_signals?.length) {
            r.intel.hot_signals.slice(0, 1).forEach(s => lines.push(`   🔥 ${esc(s)}`));
          }
          lines.push('');
        }
      }
      await sendHTML(chatId, lines.join('\n'));
      return;
    }

    // /digest — AI дайджест платформы (только admin)
    if (text.startsWith('/digest')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      await sendHTML(chatId, 'Формирую дайджест...');
      try {
        const digestText = await PlatformAgent.digest();
        await sendHTML(chatId, digestText);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await sendHTML(chatId, `Ошибка дайджеста: <code>${esc(msg)}</code>`);
      }
      return;
    }

    // /agent <text> — прямой вызов PlatformAgent (только admin)
    if (text.startsWith('/agent')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      const agentMsg = text.slice('/agent'.length).trim();
      if (!agentMsg) {
        await sendHTML(chatId, 'Использование: <code>/agent &lt;запрос&gt;</code>\nПример: <code>/agent мои туры</code>');
        return;
      }
      await sendHTML(chatId, 'Обрабатываю...');
      try {
        const result = await PlatformAgent.dispatch({ message: agentMsg, role: 'admin' });
        const header = `<i>intent: ${result.intent} | ${result.duration_ms}ms</i>\n\n`;
        await sendHTML(chatId, header + result.response);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await sendHTML(chatId, `Ошибка агента: <code>${esc(msg)}</code>`);
      }
      return;
    }

    // /migrate — применить миграцию (только admin)
    if (text.startsWith('/migrate')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      try {
        await query(`
          ALTER TABLE leads
            ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new'
              CHECK (status IN ('new','contacted','qualified','converted','lost')),
            ADD COLUMN IF NOT EXISTS notes TEXT,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        `);
        await query(`CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status, created_at DESC)`);
        await sendHTML(chatId, '✅ Migration 043 applied: leads.status + notes + updated_at');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await sendHTML(chatId, `❌ Migration error: <code>${esc(msg)}</code>`);
      }
      return;
    }

    // /diag — диагностика env vars (только admin)
    if (text.startsWith('/diag')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b>');
        return;
      }
      const vars = [
        ['TELEGRAM_BOT_TOKEN',      process.env.TELEGRAM_BOT_TOKEN],
        ['TELEGRAM_CHAT_ID',        process.env.TELEGRAM_CHAT_ID],
        ['TELEGRAM_CHANNEL_ID',     process.env.TELEGRAM_CHANNEL_ID],
        ['TELEGRAM_LEADS_CHAT_ID',  process.env.TELEGRAM_LEADS_CHAT_ID],
        ['ANTHROPIC_API_KEY',       process.env.ANTHROPIC_API_KEY],
        ['OPENROUTER_API_KEY',      process.env.OPENROUTER_API_KEY],
      ];
      const lines = ['<b>Env vars (✅ = задан, ❌ = не задан):</b>', ''];
      for (const [name, val] of vars) {
        const ok = val && val.trim().length > 0;
        const preview = ok ? ` <code>${String(val).slice(0, 6)}…</code>` : '';
        lines.push(`${ok ? '✅' : '❌'} <code>${name}</code>${preview}`);
      }
      await sendHTML(chatId, lines.join('\n'));
      return;
    }

    // /post
    if (text.startsWith('/post')) {
      if (!admin) {
        await sendHTML(chatId, '<b>Нет прав.</b> Команда только для администратора.');
        return;
      }
      const parts = text.split(/\s+/);
      const kind = parts[1];
      const arg  = parts[2];

      // /post sezon
      if (kind === 'sezon') {
        await sendHTML(chatId, 'Генерирую сезонный пост…');
        const result = await postSezonToChannel();
        await sendHTML(chatId, result.ok ? 'Сезонный пост опубликован.' : `Ошибка: ${result.error}`);
        return;
      }

      // /post friend <slug>
      if (kind === 'friend') {
        if (!arg) {
          await sendHTML(chatId, 'Используй: <code>/post friend soulful</code>');
          return;
        }
        await sendHTML(chatId, `Генерирую пост про друзей (${arg})…`);
        const result = await postFriendToChannel(arg);
        await sendHTML(chatId, result.ok ? 'Пост опубликован.' : `Ошибка: ${result.error ?? 'неизвестная'}`);
        return;
      }

      // /post agents — диаграмма + пост про агентную оркестрацию в @ai_hub_money
      if (kind === 'agents') {
        await sendHTML(chatId, 'Публикую пост про агентов в AI-канал…');
        const token = process.env.TELEGRAM_BOT_TOKEN;
        const channel = process.env.TELEGRAM_AI_CHANNEL_ID?.trim();
        if (!token || !channel) {
          await sendHTML(chatId, 'TELEGRAM_BOT_TOKEN или TELEGRAM_AI_CHANNEL_ID не задан');
          return;
        }
        const base = (process.env.NEXT_PUBLIC_SITE_URL
          // Предикат общий (lib/config): регулярка без якоря считала внутренним
          // любой адрес, где подстрока встретилась хоть в query-параметре.
          // Порядок кандидатов оставлен свой: здесь SITE_URL старше APP_URL.
          || (process.env.NEXT_PUBLIC_APP_URL && !isTechnicalHost(process.env.NEXT_PUBLIC_APP_URL) ? process.env.NEXT_PUBLIC_APP_URL : null)
          || 'https://vedarai.ru').replace(/\/$/, '');
        const photoUrl = `${base}/images/social/agent-orchestration.png`;
        const caption = [
          '<b>20+ AI-агентов в одном проде: спорят, учатся, оркеструются</b>',
          '',
          'Большинство пишет один вызов LLM и зовёт это «агентом». У нас агенты работают командой. Четыре паттерна.',
          '',
          '<b>Состязательность:</b> лид разбирают трое — Bull (сигналы покупки), Bear (риски), Arbiter (взвешивает, даёт вероятность). Спор бьёт один промпт.',
          '',
          '<b>Общий мозг:</b> агенты пишут в общую память, утренний брифинг раздаёт всем. Scout находит пробел → issue → другой агент реализует.',
          '',
          '<b>Само-эволюция:</b> growth находит баг → evolution чинит → feedback выводит правило на будущее.',
          '',
          '<b>Оркестрация:</b> детерминированные пайплайны, guardrails: tsc+тесты, human-in-the-loop.',
          '',
          'Главный риск — не тупость, а уверенная выдумка. Деризкинг с нуля: факты безопасности только из БД, иначе честное «не знаю».',
        ].join('\n');
        const buttons = [
          [{ text: 'CLAUDE.md — конституция агентов', url: 'https://github.com/tourhabk-ui/pos/blob/main/CLAUDE.md' }],
          [{ text: 'Канал Ведара в MAX', url: 'https://max.ru/join/hEuIPbUbyUw2jjR-VuYOtoHGyzXYwbMoOZJFLausWdc' }],
        ];
        try {
          const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendPhoto`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: channel,
              photo: photoUrl,
              // Тот же срез, что у прочих отправителей: слепой slice рвал теги
              // и оставлял голый `<`, а Bot API на такую подпись отвечает 400.
              caption: repairTelegramHtml(caption, TELEGRAM_CAPTION_LIMIT),
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard: buttons },
            }),
            signal: AbortSignal.timeout(15000),
          });
          const data = await res.json() as { ok: boolean; description?: string };
          await sendHTML(chatId, data.ok ? 'Пост опубликован в AI-канал.' : `Ошибка: ${data.description ?? 'unknown'}\nURL: ${photoUrl}`);
        } catch (e) {
          await sendHTML(chatId, `Сбой: ${e instanceof Error ? e.message : 'fetch error'}`);
        }
        return;
      }

      if (!kind || !arg) {
        await sendHTML(chatId, [
          '<b>/post — публикация в канал</b>',
          '',
          '<code>/post operator kamchatskaya-rybalka</code>',
          '<code>/post route &lt;uuid&gt;</code>',
          '<code>/post sezon</code>  — AI сезонный пост',
          '<code>/post friend soulful</code>  — пост про друзей',
          '<code>/post agents</code>  — пост про агентную оркестрацию (AI-канал)',
        ].join('\n'));
        return;
      }

      let result: { ok: boolean; error?: string };
      if (kind === 'operator') {
        result = await postOperatorToChannel(arg);
      } else if (kind === 'route') {
        result = await postRouteToChannel(arg);
      } else {
        await sendHTML(chatId, 'Используй: <code>operator</code>, <code>route</code>, <code>sezon</code> или <code>friend</code>.');
        return;
      }
      await sendHTML(chatId, result.ok ? '✅ Пост опубликован.' : `❌ Ошибка: ${result.error ?? 'неизвестная'}`);
      return;
    }

    // Контроль выхода в Telegram не ставится: он собирает телефоны, а
    // политика конфиденциальности (разд. 5) обещает, что их здесь нет. На
    // разговор о нём — куда идти (lib/kuzmich/watch-flow.ts). Раньше эвристики
    // телефона ниже: «сообщите маме +7 914 …» иначе стало бы заявкой на тур.
    const watchRedirect = telegramWatchRedirect(text);
    if (watchRedirect) {
      await sendHTML(chatId, watchRedirect);
      return;
    }

    // «/partner почта» — привязка по почте закрыта (09.10). Второй вход и MAX
    // отвечают, как подключиться; живой вход молчал: текст с «/» дальше не
    // идёт никуда (проверка каналов 25.10).
    if (chatType === 'private' && /^\/partner(\s|@|$)/i.test(text)) {
      await sendHTML(chatId, PARTNER_EMAIL_BIND_CLOSED);
      return;
    }

    // Кабинет прокатчика — до мозга туриста. Просьба туриста в этом чате
    // остаётся Кузьмичу (boundChatLane внутри). Админский чат не перехватываем.
    if (!admin && !text.startsWith('/') && await tryRentalCabinetTelegramMessage({
      chatId: update.message.chat.id,
      text,
      fromName: update.message.from?.first_name ?? null,
      send: (body, buttons) => sendRentalCabinet(chatId, body, buttons),
    })) {
      return;
    }
    if (!admin && !text.startsWith('/') && await tryRoleMenuTelegramMessage({
      chatId: update.message.chat.id,
      text,
      fromName: update.message.from?.first_name ?? null,
      chatType,
      send: (body, buttons) => sendRoleRows(chatId, body, buttons),
      sendCabinet: (screen) => sendCabinetTelegram(chatId, screen),
    })) {
      return;
    }

    // Любой обычный текст → проверяю телефон или AI Кузьмич
    if (!text.startsWith('/')) {
      // Блок 112 — на каждом ответе туристу в этой ветке (аудит 15.10,
      // TG-BRAIN), а не только на ответе модели: «помогите, мы заблудились»
      // уходило в тикет поддержки со «сроком ответа до 2 часов» без единого
      // слова о 112. Шаблоны ниже не меняются — блок встаёт впереди и только
      // при признаках беды (lib/safety/sos-detector).
      const emergency = detectEmergency(text).detected;
      // Телефон в Telegram не принимается (решение владельца 22.11, pd-guard):
      // номер не сохраняется и дальше не идёт — ни в заявку, ни в историю, ни
      // в модель. Сообщение о беде идёт Кузьмичу с номером под маской.
      if (!admin && hasPhone(text)) {
        if (!emergency) {
          await sendHtmlKeyboard(chatId, esc(TG_PHONE_REFUSAL_TEXT), { inline_keyboard: TG_PHONE_REFUSAL_BUTTONS }, 'отказ: телефон в Telegram');
          return;
        }
        text = maskPhones(text);
      }
      const withSos = (reply: string): string => withSosBlock(reply, text).text;

      // Кнопка клавиатуры — не текст заявки. Клавиатура остаётся на экране
      // после /start lead (ссылка сайта ?start=lead), и «Подобрать тур»
      // иначе записывался описанием поездки.
      // «Моя поездка» (#2970): заявки ЭТОГО чата по связи 1416, без поиска
      // по телефону и имени. Беда в тексте сюда не доходит: фраза — целиком.
      // Под списком — «Изменить дату» у заявок на тур (шаг 3): инлайн-кнопки
      // встают под этим сообщением, постоянная клавиатура туриста остаётся.
      if (!admin && isMyTripAsk(text)) {
        const trip = await myTripMessage('telegram', chatId);
        if (trip.buttons.length) await sendRoleRows(String(chatId), esc(trip.text), trip.buttons.map((b) => [b]));
        else await sendTourist(chatId, esc(trip.text));
        return;
      }
      const button = !admin ? matchTouristButton(text) : null;
      if (button) {
        await answerTouristButton(chatId, button);
        return;
      }

      // Пользователь в процессе оформления заявки через /start lead
      const pendingLead = pendingLeadFlow.get(chatId);
      if (pendingLead) {
        pendingLeadFlow.delete(chatId);
        // «Заявка принята» отправляет сама запись — только по записанной.
        void createLeadFromTelegramFlow(
          chatId, pendingLead.firstName, fromId,
          update.message?.from?.username ?? null, text, withSos, pendingLead.consentAt,
        ).catch((err) => logSwallowedFailure('telegram/webhook', 'заявка после /start lead', err));
        return;
      }

      // Поддержка: обращение в тикет-систему
      if (isSupportRequest(text)) {
        const linkedUser = await getUserByTelegramId(fromId);

        if (linkedUser) {
          // Проверяем открытые тикеты
          const openTickets = await getUserOpenTickets(linkedUser.id);

          if (openTickets.length > 0) {
            // Добавляем сообщение к существующему тикету
            const ticket = openTickets[0];
            await addTicketMessage(ticket.id, { role: 'user', text });
            await sendHTML(chatId, withSos([
              `<b>Тикет #${ticket.id.slice(0, 8)} обновлён</b>`,
              '',
              `Категория: ${CATEGORY_LABELS[ticket.category]}`,
              `Статус: рассматривается Резидентом ${ticket.assignedAgent ?? 'Admin'}`,
              '',
              'Ответим в ближайшее время.',
            ].join('\n')));
          } else {
            // Создаём новый тикет
            const { category, resident } = categorizeSupport(text);
            const ticket = await createTicket({
              userId:       linkedUser.id,
              channel:      'telegram',
              subject:      text.slice(0, 100),
              firstMessage: text,
            });
            await sendHTML(chatId, withSos([
              '<b>Обращение принято!</b>',
              '',
              `Тикет: <code>#${ticket.id.slice(0, 8)}</code>`,
              `Категория: ${CATEGORY_LABELS[category]}`,
              '',
              RESIDENT_INTRO[resident] ?? `Назначен Резидент ${resident}.`,
              '',
              'Срок ответа: до 2 часов в рабочее время.',
              'Продолжай писать здесь — я передам ответ.',
            ].join('\n')));
          }
          return;
        } else if (!emergency) {
          // Незарегистрированный пользователь — направляем к регистрации.
          // В беде — не направляем: «зарегистрируйтесь» первым сообщением
          // человеку, который заблудился, только отодвигает ответ Кузьмича с
          // блоком 112 ниже (TG-BRAIN).
          await sendHTML(chatId, [
            'Для обращения в поддержку нужен аккаунт на Ведаре.',
            '',
            'Зарегистрируйся на <a href="https://vedarai.ru/auth/register">vedarai.ru</a> и привяжи Telegram в профиле.',
            'Или опиши проблему — помогу решить здесь.',
          ].join('\n'));
          // Не возвращаем — пусть Кузьмич тоже ответит
        }
      }

      // Admin free-form → keyword-only intent dispatch (без AI-классификации)
      if (admin) {
        const keywordIntent = classifyIntentByKeywords(text, 'admin');
        if (keywordIntent !== 'unknown') {
          try {
            const agentResult = await PlatformAgent.dispatch({ message: text, role: 'admin' });
            await sendHTML(chatId, withSos(agentResult.response));
            return;
          } catch (err) {
            // На ошибке агента отвечает Кузьмич; отказ агента — в лог.
            logSwallowedFailure('telegram/webhook', 'PlatformAgent по свободному тексту админа', err);
          }
        }
      }

      // Regular AI chat — общий мозг Кузьмича (TG-BRAIN)
      await answerByKuzmich({
        chatId: update.message.chat.id,
        text,
        userId: update.message.from?.id ?? null,
        tourist: !admin,
      });
      return;
    }
  }

  // ── callback_query (кнопки лидов + бронирования) ────────────────────────
  if (update.callback_query) {
    const cq             = update.callback_query;
    const senderChatId   = cq.from.id;
    const callbackChatId = String(cq.message?.chat?.id ?? senderChatId);
    // Подпись и срок кнопок-записей (lib/chat-cabinet/signed-payload): хвост
    // снимается до разбора, устаревшая или подделанная кнопка ничего не пишет.
    const press          = unwrapPress(cq.data ?? '');
    if (!press.ok) {
      await telegramService.answerCallback(cq.id);
      await sendHTML(callbackChatId, pressRefusalText(press.reason));
      return;
    }
    const data           = press.payload;

    // Согласие на заявку после /start lead (слово владельца 06.12,
    // lib/telegram/lead-consent). Только личный чат: в нём id чата — id
    // человека, нажавшего кнопку, и заявка будет его.
    const leadPress = parseLeadConsentPress(data);
    if (leadPress) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private' || pressChat.id !== cq.from.id) {
        await sendHTML(callbackChatId, LEAD_CONSENT_PRIVATE_ONLY_TEXT);
        return;
      }
      const leadChat = String(pressChat.id);
      if (leadPress.kind === 'no') {
        // «Не надо» снимает и уже данное согласие: заявка не пишется.
        pendingLeadFlow.delete(leadChat);
        await sendHTML(leadChat, LEAD_DECLINED_TEXT);
        return;
      }
      // Заявка уже ждёт описания: согласие дано под нынешним текстом. Повторное
      // «Согласен» (двойное нажатие) и кнопка под прежним текстом его не
      // трогают — время остаётся от первого нажатия, показ не заводится, бот
      // повторяет просьбу (ревью Bugbot #4204). Снимает только «Не надо».
      if (pendingLeadFlow.has(leadChat)) {
        await sendHTML(leadChat, LEAD_ASK_TRIP_TEXT);
        return;
      }
      if (leadPress.kind === 'stale') {
        // Кнопка под прежним текстом согласием на новый не считается.
        await sendHTML(leadChat, LEAD_CONSENT_STALE_TEXT);
        await offerLeadConsent(leadChat, cq.from.first_name);
        return;
      }
      const now = Date.now();
      const offeredAt = leadConsentOffered.get(leadChat);
      if (offeredAt === undefined || now - offeredAt > LEAD_CONSENT_OFFER_TTL_MS) {
        // Этому чату текст не показан (или показан давно) — согласием это
        // нажатие не считается: показать текст и ждать нажатия под ним.
        await sendHTML(leadChat, LEAD_CONSENT_REOFFER_TEXT);
        await offerLeadConsent(leadChat, cq.from.first_name);
        return;
      }
      leadConsentOffered.delete(leadChat);
      pendingLeadFlow.set(leadChat, { firstName: cq.from.first_name?.trim() || 'Путешественник', startedAt: now, consentAt: now });
      await sendHTML(leadChat, LEAD_ASK_TRIP_TEXT);
      return;
    }

    // «Спланировать поездку» (22.11): шаги кнопками и сборка плана без модели
    // (lib/chat/trip-wizard). Только личный чат; в данных кнопки — коды, без ПД.
    if (isWizardPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') return;
      const wizChat = String(pressChat.id);
      const mid = typeof cq.message?.message_id === 'number' ? cq.message.message_id : null;
      const now = Date.now();
      const state = decodeWizard(data);
      if (!state || wizardStale(state, now)) {
        await sendWizardTg(wizChat, { text: 'Эта кнопка устарела — начнём заново.', buttons: wizardScreen(WIZARD_START, now).buttons }, mid);
        return;
      }
      if (state.step < 5) {
        await sendWizardTg(wizChat, wizardScreen(state, now), mid);
        return;
      }
      const { runWizardPlan, wizardBuildAllowed, WIZARD_BUSY_TEXT } = await import('@/lib/chat/trip-wizard-run');
      if (!wizardBuildAllowed('telegram', pressChat.id, now)) {
        await sendHTML(wizChat, WIZARD_BUSY_TEXT);
        return;
      }
      if (mid !== null) {
        await Promise.resolve(telegramService.editMessageText({ chatId: wizChat, messageId: mid, text: 'Собираю план по дням…', parseMode: 'HTML', replyMarkup: { inline_keyboard: [] } }))
          .catch((err) => logSwallowedFailure('telegram/webhook', 'правка «Собираю план»', err));
      }
      // План встаёт на место «Собираю план…» (сбой правки — новым сообщением).
      await sendWizardTg(wizChat, await runWizardPlan(state), mid);
      return;
    }

    // Ответ клиенту по заявке из Telegram адресата (30.10, с маской ПД):
    // «Ответить клиенту» → текст → предпросмотр → «Отправить». Только личный
    // чат из сообщения с кнопкой; право чата на заявку и черновик проверяет
    // lib/requests/request-chat-service. Клиентская сторона из Telegram не пишет.
    if (isConvPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') {
        await sendHTML(callbackChatId, 'Ответ туристу идёт в личном диалоге с ботом. Здесь ничего не отправлено.');
        return;
      }
      await sendChatReplyTg(String(pressChat.id), await pressConv(data, pressChat.id, 'telegram'));
      return;
    }

    if (isChatPressPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') {
        await sendHTML(callbackChatId, 'Переписка по заявке идёт в личном диалоге с ботом. Здесь ничего не отправлено.');
        return;
      }
      const reply = parseDraftPress(data)
        ? await pressDraft(data, pressChat.id, 'telegram')
        : await (async () => {
          const p = parseChatPress(data);
          if (!p || p.side !== 'owner') return { text: 'Кнопка не распознана — ничего не отправлено.', buttons: [] };
          return armChatWait('owner', p.target, pressChat.id, 'telegram');
        })();
      await sendChatReplyTg(String(pressChat.id), reply);
      return;
    }

    // «Изменить дату» под «Моей поездкой» (#2970, шаг 3): свободные даты тура
    // кнопками и выбор даты. Только личный чат; право — связь этого чата с
    // заявкой ключом новой заявки (lib/requests/my-trip-date).
    if (isMyTripDatePayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') {
        await sendHTML(callbackChatId, 'Дату заявки меняют в личном диалоге с ботом. Здесь ничего не изменено.');
        return;
      }
      const { pressMyTripDate } = await import('@/lib/requests/my-trip-date');
      await sendChatReplyTg(String(pressChat.id), await pressMyTripDate(data, 'telegram', pressChat.id));
      return;
    }

    // «Отменить заявку» под «Моей поездкой» (1427): вопрос и «Да». Только личный
    // чат; право — связь этого чата с заявкой ключом новой заявки
    // (lib/requests/my-trip-cancel).
    if (isMyTripCancelPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') {
        await sendHTML(callbackChatId, 'Заявку отменяют в личном диалоге с ботом. Здесь ничего не изменено.');
        return;
      }
      const { pressMyTripCancel } = await import('@/lib/requests/my-trip-cancel');
      await sendChatReplyTg(String(pressChat.id), await pressMyTripCancel(data, 'telegram', pressChat.id));
      return;
    }

    // Ответ туриста на предложение перенести выезд (#5013): только личный чат, право — чат получателя.
    if (isReschedulePress(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat || pressChat.type !== 'private') {
        await sendHTML(callbackChatId, 'На предложение отвечают в личном диалоге с ботом. Здесь ничего не изменено.');
        return;
      }
      const { pressReschedule } = await import('@/lib/requests/reschedule/answers');
      await sendChatReplyTg(String(pressChat.id), await pressReschedule({ payload: data, channel: 'telegram', chatId: pressChat.id }));
      return;
    }

    if (isOperatorDeskPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const privateDesk = (cq.message?.chat?.type ?? 'private') === 'private';
      if (!privateDesk) {
        await sendHTML(callbackChatId, 'Кнопки кабинета работают в личном диалоге.');
        return;
      }
      const desk = await operatorDeskPress({
        channel: 'telegram',
        chatId: cq.message?.chat?.id ?? senderChatId,
        payload: data,
        dialog: true, // выше уже отсеяно: только личный диалог
      });
      if (desk) await sendRoleRows(callbackChatId, desk.text, desk.buttons);
      return;
    }

    // Бронь и заявка своего тура кнопкой (гид, 29.10): вопрос `bk:` / `ld:`,
    // затем «Да» / «Не надо» `oc:`. Чат — только из сообщения с кнопкой, и
    // только личный: без сообщения право не проверить. Остальное проверяет
    // lib/bookings/chat-owner-action (карточка чата, аккаунт, человек
    // привязки, владение бронью и заявкой). Вебхук заверен секретом (webhook-secret).
    if (isOwnerPressPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat) {
        console.error('[telegram/webhook] кнопка брони без сообщения — не применена');
        await sendHTML(String(senderChatId), 'Это нажатие не засчитано: сообщение с кнопкой не найдено. Бронь и заявка не изменены — откройте «Брони» или «Входящие» ещё раз.');
        return;
      }
      const { handleOwnerPress } = await import('@/lib/bookings/chat-owner-action');
      const reply = await handleOwnerPress({
        channel: 'telegram',
        chatId: pressChat.id,
        privateChat: pressChat.type === 'private',
        presserId: senderChatId,
        payload: data,
      });
      await sendRoleRows(String(pressChat.id), reply.text, reply.buttons);
      return;
    }

    // Кабинет в чате (30.10): экран правит сообщение с кнопкой. Чат — только
    // из сообщения с кнопкой; личный чат, карточку и владение задачей и
    // клиентом проверяет lib/chat-cabinet. Вебхук заверен секретом.
    if (isCabinetPayload(data)) {
      await telegramService.answerCallback(cq.id);
      const pressChat = cq.message?.chat;
      if (!pressChat) {
        console.error('[telegram/webhook] кнопка кабинета без сообщения — не выполнена');
        await sendHTML(String(senderChatId), 'Это нажатие не засчитано: сообщение с кнопкой не найдено. Ничего не открыто и не записано — нажмите «Входящие» под любым сообщением бота.');
        return;
      }
      const { handleCabinetPress } = await import('@/lib/chat-cabinet/service');
      const screen = await handleCabinetPress({
        channel: 'telegram', chatId: pressChat.id, privateChat: pressChat.type === 'private', payload: data,
      });
      const editId = cabinetPressEdits(data) && typeof cq.message?.message_id === 'number' ? cq.message.message_id : null;
      await sendCabinetTelegram(String(pressChat.id), screen, editId);
      return;
    }

    // Ответ хозяина жилья на заявку одной кнопкой (`sa:`, lib/stay/owner-answer,
    // 30.10) из карточки кабинета в чате: тот же разбор, что в MAX; чат
    // партнёра — из привязки. Без ПД: в ответе ни имени, ни телефона гостя.
    if (data.startsWith('sa:')) {
      await telegramService.answerCallback(cq.id);
      const { handleStayAnswerPress } = await import('@/lib/stay/owner-answer-flow');
      const { findPartnerByChat } = await import('@/lib/kuzmich/operator-chat');
      const lookup = await findPartnerByChat('telegram', cq.message?.chat?.id ?? senderChatId);
      await handleStayAnswerPress({
        lookup, payload: data, editMid: null, originalText: null, via: 'telegram',
        send: async (body) => { await sendHTML(callbackChatId, body); },
      });
      return;
    }

    if (parseRentalCabinetPress(data) || data.startsWith('rr:') || data.startsWith('rc:')) {
      await telegramService.answerCallback(cq.id);
      await tryRentalCabinetTelegramPress({
        chatId: cq.message?.chat?.id ?? senderChatId,
        payload: data,
        send: (body, buttons) => sendRentalCabinet(callbackChatId, body, buttons),
        // Перевозчик (не пилот проката) — ответ без строки кабинета проката.
        sendBare: (body) => sendHTML(callbackChatId, body),
      });
      return;
    }

    const rolePress = parseRoleMenuPress(data);
    if (rolePress) {
      await telegramService.answerCallback(cq.id);
      const privateChat = (cq.message?.chat?.type ?? 'private') === 'private';
      if (!privateChat) {
        await sendHTML(callbackChatId, 'Кнопки кабинета работают в личном диалоге.');
        return;
      }
      if (rolePress.role === 'admin') {
        const gate = await telegramAdminCallbackGate(senderChatId, isAdmin(senderChatId));
        if (gate === 'unchecked') {
          await sendHTML(callbackChatId, TELEGRAM_ADMIN_UNCHECKED);
          return;
        }
        if (gate === 'deny') {
          await sendHTML(callbackChatId, TELEGRAM_ADMIN_DENY);
          return;
        }
        const screen = await roleMenuScreen({
          role: 'admin', action: rolePress.action, channel: 'telegram', partner: null, nowMs: Date.now(),
        });
        await sendRoleRows(callbackChatId, screen.text, menuRows(adminMenu()));
        return;
      }
      await tryRoleMenuTelegramPress({
        chatId: cq.message?.chat?.id ?? senderChatId,
        payload: data,
        send: (body, buttons) => sendRoleRows(callbackChatId, body, buttons),
        sendCabinet: (screen) => sendCabinetTelegram(callbackChatId, screen),
        // Вид чата проверен выше; кнопки брони — только из сообщения в личном чате.
        privateChat: cq.message?.chat?.type === 'private',
      });
      return;
    }

    // ── Admin quick-action кнопки (из дайджеста) ──────────────────────────
    if (data.startsWith('admin:') && isAdmin(senderChatId)) {
      await telegramService.answerCallback(cq.id);
      const action = data.slice('admin:'.length);

      if (action === 'leads') {
        const leadsText = await getLastLeads();
        await sendHTML(callbackChatId, leadsText);
      } else if (action === 'stats') {
        const statsText = await getStats();
        await sendHTML(callbackChatId, statsText);
      } else if (action === 'bookings') {
        try {
          // Имя и телефон гостя не читаются: это Telegram (решение владельца
          // 23.08). Здесь — очередь броней и их состояние.
          const r = await query<{
            id: string; tour_title: string | null;
            booking_date: string; booking_status: string;
          }>(
            `SELECT ob.id::text, ot.title as tour_title,
                    ob.booking_date::text, ob.booking_status
             FROM operator_bookings ob
             LEFT JOIN operator_tours ot ON ot.id = ob.operator_tour_id
             ORDER BY ob.created_at DESC LIMIT 8`
          );
          if (!r.rows.length) {
            await sendHTML(callbackChatId, 'Бронирований пока нет.');
          } else {
            const lines = ['<b>Последние бронирования:</b>', ''];
            r.rows.forEach((b, i) => {
              const date = b.booking_date ? new Date(b.booking_date).toLocaleDateString('ru-RU') : '—';
              lines.push(`${i + 1}. <code>${esc(b.id)}</code>  [${b.booking_status}]`);
              if (b.tour_title) lines.push(`   ${esc(b.tour_title)}  ${date}`);
            });
            lines.push('', 'Имя и телефон гостя — в MAX и в кабинете.');
            await sendHTML(callbackChatId, lines.join('\n'));
          }
        } catch {
          await sendHTML(callbackChatId, 'Не удалось загрузить бронирования.');
        }
      } else if (action === 'help') {
        await sendHTML(callbackChatId, [
          '<b>Команды Кузьмича (admin):</b>',
          '',
          '/stats — статистика платформы',
          '/leads — последние заявки',
          '/digest — AI-дайджест сейчас',
          '/agent &lt;текст&gt; — PlatformAgent',
          '/post sezon | operator &lt;slug&gt; | route &lt;id&gt;',
          '/diag — диагностика env',
          '',
          'Или просто напиши запрос — Кузьмич поймёт.',
          'Примеры: "покажи лиды за сегодня", "сколько пользователей"',
        ].join('\n'));
      }
      return;
    }

    // ── Кнопки статуса лида (только admin) ────────────────────────────────
    // Карта действий — общая с MAX-вебхуком (lib/leads/status-action.ts):
    // две копии разошлись бы молча.
    const leadPrefix = Object.keys(LEAD_STATUS_ACTIONS).find(p => data.startsWith(p + ':'));
    if (leadPrefix) {
      if (!isAdmin(senderChatId)) {
        await telegramService.answerCallback(cq.id, 'Нет прав');
        return;
      }
      const leadId = data.slice(leadPrefix.length + 1);
      const res = await applyLeadStatus(leadPrefix, leadId);
      if (res.outcome === 'updated') {
        // Имя туриста в подтверждение не подставляем: это Telegram.
        await telegramService.answerCallback(cq.id, res.label);
        await sendHTML(callbackChatId, `Заявка <code>${leadId}</code> — статус: <b>${res.label}</b>`);
      } else if (res.outcome === 'not_found') {
        await telegramService.answerCallback(cq.id, 'Лид не найден');
      } else if (res.outcome === 'cancelled_by_client') {
        await telegramService.answerCallback(cq.id, 'Заявку отменил клиент');
        await sendHTML(callbackChatId, `Заявку <code>${leadId}</code> отменил клиент — статус не изменён.`);
      } else {
        await telegramService.answerCallback(cq.id, 'Не удалось изменить статус');
        await sendHTML(callbackChatId, `Статус заявки <code>${leadId}</code> не изменён: ${res.reason}`);
      }
      return;
    }

    // Кнопок confirm_/cancel_ не шлёт никто (заявка оператору уходит со
    // ссылкой «Открыть бронь»), а ловец ждал UUID при числовых id броней и
    // пускал любого партнёра с Telegram к ЛЮБОЙ брони. Снят 25.09 (§10.09:
    // обработчик без производителя). Подтверждение — кабинет оператора.
    await telegramService.answerCallback(cq.id);

    return;
  }

  return;
}
