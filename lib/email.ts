/**
 * lib/email.ts
 * Отправка email через SMTP (Timeweb Mail).
 */

import nodemailer from 'nodemailer';
import { smtpSender } from '@/lib/notifications/smtp-sender';

export interface EmailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Один адрес без пробелов, переносов и угловых скобок: ими дописывают команду серверу. */
const SENDABLE_ADDRESS = /^[^\s<>,;"]+@[^\s<>,;"]+$/;

/** Собирает письмо и никуда не шлёт: отправка — ниже, транспорт прежний. */
const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

/**
 * Письмо целиком, готовое для DATA.
 *
 * До 22.12 оно склеивалось вручную и держалось на честности данных. Тема шла в
 * заголовок как есть, а в неё попадает имя руководителя из открытой формы
 * контроля выхода: перенос строки дописывал свой заголовок. Строка из одной
 * точки кончала письмо, и дальше сервер читал чужие команды. Тело называлось
 * quoted-printable, но не кодировалось: в ссылке `return?id=3fa8…` почтовая
 * программа читала `=3f` как код знака, и ссылка приходила контакту битой
 * (docs/ARCHITECTURE_AUDIT_2026-10.md, Д1-1).
 *
 * Заголовки и тело кодирует nodemailer, переносы в теме убирает он же. Точку в
 * начале строки удваиваем сами: это правило SMTP, а не письма (RFC 5321, 4.5.2).
 */
async function composeMessage(from: string, opts: EmailOptions): Promise<string> {
  const { message } = await composer.sendMail({
    from, to: opts.to, subject: opts.subject, text: opts.text, html: opts.html,
  });
  return message.toString().replace(/^\./gm, '..');
}

export async function sendEmail(opts: EmailOptions): Promise<{ success: boolean; error?: string }> {
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587');
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = smtpSender('noreply@tourhab.ru');

  if (!host || !user || !pass) {
    return { success: false, error: 'SMTP не настроен' };
  }

  // Адрес уходит и в команду серверу (RCPT TO), а не только в заголовок.
  if (!SENDABLE_ADDRESS.test(opts.to)) {
    return { success: false, error: 'Адрес получателя записан не по форме' };
  }

  let message: string;
  try {
    message = await composeMessage(from, opts);
  } catch (err) {
    return { success: false, error: `Письмо не собрано: ${err instanceof Error ? err.message : 'нет причины'}` };
  }

  // SMTP через raw TCP — используем node:net
  // Для production лучше добавить nodemailer, но для MVP хватит
  try {
    const { Socket } = await import('net');
    const socket = new Socket();
    const state: Record<string, boolean> = {};

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve({ success: false, error: 'SMTP timeout' });
      }, 10000);

      socket.connect(port, host, () => {
        // Ждём приветствие сервера
      });

      let buffer = '';

      socket.on('data', (data: Buffer) => {
        buffer += data.toString();
        const lines = buffer.split('\r\n');
        buffer = lines.pop() || '';

        const lastLine = lines[lines.length - 1] || '';
        const code = parseInt(lastLine.slice(0, 3));

        if (code === 220 && !state['_ehlo_sent']) {
          state['_ehlo_sent'] = true;
          socket.write('EHLO vedarai.ru\r\n');
        } else if (code === 250 && !state['_auth_sent']) {
          state['_auth_sent'] = true;
          socket.write('AUTH LOGIN\r\n');
        } else if (code === 334 && !state['_user_sent']) {
          state['_user_sent'] = true;
          socket.write(Buffer.from(user).toString('base64') + '\r\n');
        } else if (code === 334 && !state['_pass_sent']) {
          state['_pass_sent'] = true;
          socket.write(Buffer.from(pass).toString('base64') + '\r\n');
        } else if (code === 235 && !state['_mail_sent']) {
          state['_mail_sent'] = true;
          socket.write(`MAIL FROM:<${from}>\r\n`);
        } else if (code === 250 && !state['_rcpt_sent']) {
          state['_rcpt_sent'] = true;
          socket.write(`RCPT TO:<${opts.to}>\r\n`);
        } else if (code === 250 && !state['_data_sent']) {
          state['_data_sent'] = true;
          socket.write('DATA\r\n');
        } else if (code === 354 && !state['_body_sent']) {
          state['_body_sent'] = true;
          socket.write(message + '\r\n.\r\n');
        } else if (code === 250 && state['_body_sent']) {
          clearTimeout(timeout);
          socket.write('QUIT\r\n');
          socket.destroy();
          resolve({ success: true });
        } else if (code >= 400) {
          clearTimeout(timeout);
          socket.destroy();
          resolve({ success: false, error: `SMTP error: ${lastLine}` });
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        resolve({ success: false, error: err.message });
      });
    });
  } catch {
    return { success: false, error: 'SMTP connection failed' };
  }
}
