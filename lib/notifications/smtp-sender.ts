/**
 * Адрес отправителя из настройки сервера. Кавычки вокруг всего значения
 * (`SMTP_FROM="flo@…"`, записанное вместе с ними) снимаются здесь: nodemailer до
 * 10-й версии снимал их молча, а 11-я отказывает каждому письму — «Invalid sender».
 */
export function smtpSender(fallback: string): string;
export function smtpSender(fallback?: string): string | undefined;
export function smtpSender(fallback?: string): string | undefined {
  const raw = process.env.SMTP_FROM?.trim() ?? '';
  const inner = /^(["'])((?:(?!\1).)*)\1$/.exec(raw)?.[2].trim() ?? raw;
  return inner || fallback;
}
