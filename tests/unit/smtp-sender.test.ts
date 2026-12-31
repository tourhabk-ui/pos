/**
 * Отправитель из настройки сервера проходит настоящую почтовую библиотеку.
 * nodemailer 11 отказывает адресу, взятому в кавычки целиком, а 10-я их снимала:
 * обновление молча остановило бы все письма (31.12).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { smtpSender } from '@/lib/notifications/smtp-sender';

afterEach(() => vi.unstubAllEnvs());

const compose = (from: string | undefined) =>
  nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from, to: 'a@ya.ru', subject: 'Тема', text: 'Текст' });

describe('адрес отправителя', () => {
  it.each([
    ['голый', 'flo@vedarai.ru'],
    ['с именем', 'Ведар <flo@vedarai.ru>'],
    ['имя в кавычках', '"Ведар" <flo@vedarai.ru>'],
    ['весь в двойных кавычках', '"flo@vedarai.ru"'],
    ['весь в одинарных кавычках', "'flo@vedarai.ru'"],
    ['с именем и весь в кавычках', '"Ведар <flo@vedarai.ru>"'],
    ['имя в двойных, всё в одинарных (ревью #4952)', `'"Ведар" <flo@vedarai.ru>'`],
    ['апостроф внутри двойных', `"Vedar's <flo@vedarai.ru>"`],
    ['с пробелами', ' flo@vedarai.ru '],
  ])('%s — письмо собирается от нужного адреса', async (_n, value) => {
    vi.stubEnv('SMTP_FROM', value);
    expect((await compose(smtpSender('x@x.ru'))).envelope.from).toBe('flo@vedarai.ru');
  });

  it('настройки нет или она пуста — запасной адрес', () => {
    for (const v of ['', '  ', '""']) {
      vi.stubEnv('SMTP_FROM', v);
      expect(smtpSender('x@x.ru')).toBe('x@x.ru');
      expect(smtpSender()).toBeUndefined();
    }
  });
});
