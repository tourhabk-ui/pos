/**
 * Единые публичные профили организации (NAP): подвал и Organization JSON-LD
 * берут ссылки отсюда, чтобы канал в MAX и поддержка не расходились.
 *
 * Канал новостей на сайте — max.ru/id4101147649_biz (Telegram-канал
 * t.me/kamchatka_real с сайта убран: решение владельца 14.12 закрыть
 * Telegram-каналы с 01.01).
 * Поддержка — бот Кузьмича @kuzmichai_bot (решение владельца 17.11);
 * канал старого имени @kamchatourhub сюда не входит. Канал Дзена —
 * https://dzen.ru/id/6adbca4abefc9746e6422d74 (Сыщик 22.11).
 */
export const ORGANIZATION_PROFILES = {
  telegramChannel: 'https://t.me/kamchatka_real',
  telegramSupport: 'https://t.me/kuzmichai_bot',
  maxChannel: 'https://max.ru/id4101147649_biz',
  /**
   * Именная пригласительная ссылка «Сайт» канала MAX со счётчиком подписчиков —
   * только для кликабельных ссылок на канал на сайте (подвал, MaxPromoCard,
   * текст /o-kuzmiche), чтобы видеть переходы и подписки с сайта
   * (поручение владельца 21.12, «го»). Для поисковиков и ИИ (sameAs,
   * llms.txt, .well-known) и в постах остаётся публичный maxChannel.
   */
  maxChannelSiteInvite: 'https://max.ru/join/hEuIPbUbyUw2jjR-VuYOtlvCowXTeakuI_pX-5_1koU',
  maxBot: 'https://max.ru/id4101147649_bot',
  dzenChannel: 'https://dzen.ru/id/6adbca4abefc9746e6422d74',
  github: 'https://github.com/tourhabk-ui/pos',
  mcpExamples: 'https://github.com/tourhabk-ui/vedar-mcp-examples',
  mcpRegistry: 'https://registry.modelcontextprotocol.io/v0.1/servers?search=ru.vedarai%2Fmcp',
} as const;

/** sameAs организации: канал MAX, репозиторий, реестр MCP и боты Кузьмича. */
export const ORGANIZATION_SAME_AS: readonly string[] = [
  ORGANIZATION_PROFILES.github,
  ORGANIZATION_PROFILES.mcpRegistry,
  ORGANIZATION_PROFILES.mcpExamples,
  ORGANIZATION_PROFILES.telegramSupport,
  ORGANIZATION_PROFILES.maxChannel,
  ORGANIZATION_PROFILES.maxBot,
  ORGANIZATION_PROFILES.dzenChannel,
];
