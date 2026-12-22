/**
 * Письмо тревоги доходит целым и чужих команд серверу не несёт (аудит 10.2026, Д1-1).
 *
 * Письмо контакту собирается из полей открытой формы контроля выхода. Здесь —
 * настоящий разговор `sendEmail` с SMTP-сервером на локальном порту: судится то,
 * что сервер услышал как команды, и то, что прочтёт почтовая программа.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { sendEmail } from '@/lib/email';

let server: Server;
let commands: string[] = [];
let mails: string[] = [];
const envBefore = { ...process.env };

/** Сервер разбирает поток строками, как настоящий: после точки на своей строке снова ждёт команду. */
function smtpServer(): Server {
  return createServer((socket) => {
    let buffer = '';
    let data: string[] | null = null;
    let logins = 0;
    socket.write('220 test\r\n');
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (data) {
          if (line === '.') { mails.push(data.join('\r\n')); data = null; socket.write('250 ok\r\n'); }
          else data.push(line.startsWith('..') ? line.slice(1) : line);
          continue;
        }
        if (logins > 0) { logins -= 1; socket.write(logins > 0 ? '334 more\r\n' : '235 ok\r\n'); continue; }
        commands.push(line);
        if (line === 'AUTH LOGIN') { logins = 2; socket.write('334 user\r\n'); }
        else if (line === 'DATA') { data = []; socket.write('354 go\r\n'); }
        else socket.write('250 ok\r\n');
      }
    });
  });
}

/** Что увидит человек: заголовки разобраны, тело раскодировано по объявленной кодировке. */
function readMail(raw: string) {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const headers = head.replace(/\r\n[ \t]+/g, ' ').split('\r\n').map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()] as const);
  const get = (name: string) => headers.filter(([n]) => n === name).map(([, v]) => v);
  const word = (v: string) => v.replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_m, enc: string, t: string) => decode(enc.toLowerCase() === 'b' ? 'base64' : 'quoted-printable', t.replace(/_/g, ' ')));
  return { names: headers.map(([n]) => n), get, subject: word(get('subject')[0] ?? ''), text: decode(get('content-transfer-encoding')[0] ?? '7bit', rest.join('\r\n\r\n')) };
}
function decode(encoding: string, body: string): string {
  if (encoding === 'base64') return Buffer.from(body, 'base64').toString('utf8');
  if (encoding !== 'quoted-printable') return body;
  const bytes = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}

beforeEach(async () => {
  commands = []; mails = [];
  server = smtpServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String((server.address() as AddressInfo).port), SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'noreply@example.test',
  });
});
afterEach(async () => { process.env = { ...envBefore }; await new Promise((done) => server.close(done)); });

const LINK = 'https://vedarai.ru/return?id=3fa85f64-5717-4562-b3fc-2c963f66afa6';
const HONEST = ['EHLO vedarai.ru', 'AUTH LOGIN', 'MAIL FROM:<noreply@example.test>', 'RCPT TO:<c@example.test>', 'DATA'];
/** Команды до «QUIT»: сокет закрывается сразу после неё, и дойти она не обязана. */
const heard = () => commands.filter((c) => c !== 'QUIT');

describe('письмо контакту', () => {
  it('ссылка с номером контроля доходит целой, русский текст и тема читаются', async () => {
    const text = `Турист Иван не вернулся.\nОтметьте возвращение:\n${LINK}\nЕсли контакт не удался — звоните 112.`;
    expect(await sendEmail({ to: 'c@example.test', subject: 'Ведар: турист Иван не вернулся к сроку', text })).toEqual({ success: true });
    const mail = readMail(mails[0]);
    expect(mail.text.replace(/\r\n/g, '\n').trim()).toBe(text);
    expect(mail.subject).toBe('Ведар: турист Иван не вернулся к сроку');
    expect(mail.get('to')).toEqual(['c@example.test']);
    expect(mail.get('from')).toEqual(['noreply@example.test']);
    expect(heard()).toEqual(HONEST);
  });

  it('латинское письмо со ссылкой — тоже целое: «=3f» не становится знаком', async () => {
    await sendEmail({ to: 'c@example.test', subject: 'Vedar', text: `Mark the return: ${LINK}` });
    expect(readMail(mails[0]).text.trim()).toBe(`Mark the return: ${LINK}`);
  });

  it('перенос в теме своего заголовка не дописывает', async () => {
    await sendEmail({ to: 'c@example.test', subject: 'Ведар: турист Иван\r\nBcc: victim@example.test\nReply-To: evil@example.test', text: 'x' });
    const mail = readMail(mails[0]);
    expect(mail.names).not.toContain('bcc');
    expect(mail.names).not.toContain('reply-to');
    expect(mail.names.filter((n) => n === 'subject')).toHaveLength(1);
    expect(mail.subject).toContain('Иван Bcc: victim@example.test');
  });

  it('точка на своей строке письма не кончает: чужих команд сервер не слышит', async () => {
    const text = 'Маршрут «Мост\r\n.\r\nMAIL FROM:<evil@example.test>\r\nRCPT TO:<victim@example.test>\r\nDATA\r\nSubject: x\r\n\r\nspam\r\n.\r\n»';
    const plain = 'Route\n.\nMAIL FROM:<evil@example.test>\nRCPT TO:<victim@example.test>\n..two dots';
    for (const body of [text, plain]) {
      commands = []; mails = [];
      expect(await sendEmail({ to: 'c@example.test', subject: 'x', text: body })).toEqual({ success: true });
      expect(heard()).toEqual(HONEST);
      expect(mails).toHaveLength(1);
      expect(readMail(mails[0]).text.replace(/\r\n/g, '\n').trim()).toBe(body.replace(/\r\n/g, '\n').trim());
    }
  });

  it('адрес с переносом, скобкой или вторым получателем — отказ с причиной, к серверу не идём', async () => {
    for (const to of ['c@example.test>\r\nRCPT TO:<victim@example.test', 'c@example.test\r\nBcc: v@example.test', 'c@example.test, v@example.test', 'нет адреса', '']) {
      expect(await sendEmail({ to, subject: 'x', text: 'x' }), JSON.stringify(to)).toMatchObject({ success: false, error: expect.stringContaining('Адрес') });
    }
    expect(commands).toEqual([]);
  });

  it('почта не настроена — так и сказано', async () => {
    delete process.env.SMTP_PASS;
    expect(await sendEmail({ to: 'c@example.test', subject: 'x', text: 'x' })).toEqual({ success: false, error: 'SMTP не настроен' });
  });
});
