/**
 * Письма: значения экранируются, тема не принимает чужих заголовков.
 *
 * Находка судьи эволюции 08.09 (issue #1428): в одном из почтовых сервисов
 * маршрут, имя водителя, телефон и суммы подставлялись в HTML и в
 * `href="tel:"` БЕЗ экранирования. Значения приходят из брони, то есть в
 * конечном счёте от человека, а письмо читает другой человек.
 *
 * Экранирование заведено ОДНО на платформу (`lib/text/escape-html.ts`): в
 * репозитории уже семнадцать своих `esc`/`escapeHtml`, и они не одинаковы —
 * часть закрывает только `& < >`. Правило, написанное семнадцать раз, это
 * семнадцать правил (§12).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml, telHref, safeSubject } from '@/lib/text/escape-html';
import { emailService } from '@/lib/notifications/email-service';

describe('общее экранирование', () => {
  it('закрывает угловые скобки и кавычки', () => {
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(escapeHtml('a"b\'c&d')).toBe('a&quot;b&#39;c&amp;d');
  });

  it('амперсанд обрабатывается первым — иначе двойное экранирование', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('null и undefined — пустая строка, а не «null»', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('телефон в href оставляет только цифры и разделители', () => {
    expect(telHref('+7 (999) 123-45-67')).toBe('+7 (999) 123-45-67');
    // «javascript:alert(1)» после чистки букв даёт «(1)» — на телефон не
    // похоже, значит ссылки не будет вовсе.
    expect(telHref('javascript:alert(1)')).toBe('');
    // Остаток «+7999» — четыре цифры, на телефон тоже не похоже.
    expect(telHref('+7999"onmouseover="x')).toBe('');
    expect(telHref('84152123456')).toBe('84152123456');
  });

  it('тема письма теряет переводы строки — ими дописывают свои заголовки', () => {
    expect(safeSubject('Бронь\r\nBcc: chuzhoy@example.com')).toBe('Бронь Bcc: chuzhoy@example.com');
    // Но не превращается в HTML-мусор: тема — заголовок, а не разметка.
    expect(safeSubject('Маршрут <Авача>')).toBe('Маршрут <Авача>');
  });
});

/**
 * Письма заявок — вызовом живого сервиса (lib/notifications/email-service.ts).
 *
 * До 30.12 этот блок читал исходник `lib/notifications/email.ts` — второго
 * почтового сервиса, которого не звал никто. Сторож зеленел, а письма людям
 * собирал другой файл, и его не проверял никто. Мёртвый файл удалён.
 */
const sent = vi.hoisted(() => [] as Array<{ subject: string; html: string }>);
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: async (m: { subject: string; html: string }) => { sent.push(m); return { messageId: 'x' }; },
    }),
  },
}));

const EVIL = `<img src=x onerror="alert(1)">'&`;
const EVIL_TITLE = `Авача ${EVIL}\r\nBcc: chuzhoy@example.com`;
const BOOKING = {
  bookingId: '0f8fad5b-d9cb-469f-a165-70867728950e', touristName: EVIL, touristEmail: 'gost@example.com',
  tourTitle: EVIL_TITLE, date: new Date('2027-07-01T00:00:00Z'), participants: 2, totalAmount: 1000,
  specialRequests: EVIL,
};

describe('письма заявок', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv('SMTP_USER', 'robot@example.com');
    vi.stubEnv('SMTP_PASS', 'x');
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([
    ['туристу: заявка отправлена', () => emailService.sendBookingConfirmation(BOOKING)],
    ['оператору: новая заявка', () => emailService.sendOperatorNewBooking({ ...BOOKING, operatorEmail: 'op@example.com' })],
    ['туристу: заявка отменена, есть возврат', () => emailService.sendBookingCancellation({ ...BOOKING, refundAmount: 500, refundPercent: 50, refundReason: EVIL })],
    ['туристу: заявка отменена, возврата нет', () => emailService.sendBookingCancellation({ ...BOOKING, refundAmount: 0, refundPercent: 0, refundReason: EVIL })],
  ])('%s — чужое значение не становится разметкой, тема — чужим заголовком', async (_name, send) => {
    expect(await send()).toMatchObject({ success: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].html).not.toContain('<img');
    expect(sent[0].html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;');
    expect(sent[0].subject).not.toMatch(/[\r\n]/);
    // Выдуманный контакт в письме хуже отсутствующего (09.09); псевдоиконки
    // в теме режут спам-фильтры (владелец 10.09).
    expect(sent[0].html).not.toMatch(/\+7\s*\(X{3}\)|X{3}-X{2}-X{2}/i);
    expect(sent[0].subject).not.toMatch(/\[[✓✗]\]/);
  });

  it('почта не настроена — так и сказано, до сервера не доходим', async () => {
    vi.stubEnv('SMTP_PASS', '');
    vi.resetModules();
    const fresh = (await import('@/lib/notifications/email-service')).emailService;
    expect(await fresh.sendBookingConfirmation(BOOKING)).toEqual({ success: false, error: 'Email service not configured' });
    expect(sent).toHaveLength(0);
  });
});

describe('прочие находки судьи', () => {
  it('отладочный вывод лидов не идёт в проде', () => {
    const SRC = readFileSync(join(process.cwd(), 'lib/analytics/lead-tracking.ts'), 'utf8');
    expect(SRC).toMatch(/NODE_ENV !== 'production'/);
  });
});
