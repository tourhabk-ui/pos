/**
 * Метка в ссылках на Ведар из ответа Кузьмича (#4237, третья часть; слово
 * владельца 11.12 «4237»). Правила — вызовом на граничных текстах: что
 * метится, что остаётся как было и почему.
 *
 * Сквозной путь (ссылка → трекер визита → форма → заявка → «Откуда») судит
 * tests/unit/lead-visit-source.test.tsx, поверхности (Telegram и MAX метят,
 * сайт и виджет — нет, история без метки) — tests/unit/kuzmich-guards-all-surfaces.test.ts,
 * A2A (агенту с меткой, журнал без неё) — tests/unit/a2a-dialog-log.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { AI_LINK_SOURCE, aiLinkWords, markAiLink, markAiLinks } from '@/lib/leads/ai-link-mark';
import { sanitizeForTelegram } from '@/lib/telegram/kuzmich-format';

const T = (s: string) => markAiLinks(s, 'telegram');

describe('что метится', () => {
  it('адрес Ведара в тексте — один параметр с каналом; знак конца фразы остаётся после адреса', () => {
    expect(T('Карточка: https://vedarai.ru/catalog/tours/avacha-1.')).toBe('Карточка: https://vedarai.ru/catalog/tours/avacha-1?utm_source=kuzmich-telegram.');
    expect(T('Смотри https://vedarai.ru/places/12, там погода')).toBe('Смотри https://vedarai.ru/places/12?utm_source=kuzmich-telegram, там погода');
    expect(T('Сайт: https://vedarai.ru!')).toBe('Сайт: https://vedarai.ru/?utm_source=kuzmich-telegram!');
    expect(T('Сайт: https://vedarai.ru.')).toBe('Сайт: https://vedarai.ru/?utm_source=kuzmich-telegram.');
  });

  it('каждый канал — своя метка', () => {
    expect(markAiLinks('https://vedarai.ru/sos', 'max')).toBe('https://vedarai.ru/sos?utm_source=kuzmich-max');
    expect(markAiLinks('https://vedarai.ru/sos', 'a2a')).toBe('https://vedarai.ru/sos?utm_source=kuzmich-a2a');
    expect(Object.values(AI_LINK_SOURCE)).toEqual(['kuzmich-telegram', 'kuzmich-max', 'kuzmich-a2a']);
  });

  it('якорь остаётся после метки: форма заявки на карточке тура открывается как прежде', () => {
    expect(T('https://vedarai.ru/catalog/tours/x#booking')).toBe('https://vedarai.ru/catalog/tours/x?utm_source=kuzmich-telegram#booking');
  });

  it('www., http и регистр хоста — тоже Ведар', () => {
    expect(T('https://www.vedarai.ru/routes/5')).toBe('https://www.vedarai.ru/routes/5?utm_source=kuzmich-telegram');
    expect(T('http://vedarai.ru/routes/5')).toBe('http://vedarai.ru/routes/5?utm_source=kuzmich-telegram');
    expect(T('https://VedarAI.ru/routes/5')).toBe('https://VedarAI.ru/routes/5?utm_source=kuzmich-telegram');
  });

  it('разметка вокруг адреса в адрес не входит: ссылка HTML, Markdown, скобки, кавычки', () => {
    expect(T('<a href="https://vedarai.ru/places/1">Перевал</a>')).toBe('<a href="https://vedarai.ru/places/1?utm_source=kuzmich-telegram">Перевал</a>');
    expect(T('[Перевал](https://vedarai.ru/places/1)')).toBe('[Перевал](https://vedarai.ru/places/1?utm_source=kuzmich-telegram)');
    expect(T('(https://vedarai.ru/places/1)')).toBe('(https://vedarai.ru/places/1?utm_source=kuzmich-telegram)');
    expect(T('«https://vedarai.ru/places/1»')).toBe('«https://vedarai.ru/places/1?utm_source=kuzmich-telegram»');
  });

  // Bugbot #4282: звёздочки выделения попадали в адрес, метка вставала после
  // них, и Telegram, превращая «**…**» в <b>, отрывал метку от ссылки.
  it('выделение Markdown вокруг адреса в адрес не входит: Telegram получает ссылку с меткой внутри выделения', () => {
    expect(T('**https://vedarai.ru/places/1**')).toBe('**https://vedarai.ru/places/1?utm_source=kuzmich-telegram**');
    expect(sanitizeForTelegram(T('Смотри **https://vedarai.ru/places/1** сегодня')))
      .toBe('Смотри <b>https://vedarai.ru/places/1?utm_source=kuzmich-telegram</b> сегодня');
    expect(T('_https://vedarai.ru/places/1_')).toBe('_https://vedarai.ru/places/1?utm_source=kuzmich-telegram_');
  });

  it('вопрос сразу после адреса: «?» — знак фразы, метка встаёт перед ним', () => {
    expect(T('Смотрели https://vedarai.ru/catalog/tours/x?')).toBe('Смотрели https://vedarai.ru/catalog/tours/x?utm_source=kuzmich-telegram?');
  });

  it('несколько адресов — каждый', () => {
    expect(T('https://vedarai.ru/a и https://vedarai.ru/b.')).toBe('https://vedarai.ru/a?utm_source=kuzmich-telegram и https://vedarai.ru/b?utm_source=kuzmich-telegram.');
  });

  it('в метке нет «&»: Telegram и MAX читают его в HTML как начало сущности', () => {
    expect(T('https://vedarai.ru/places/1 https://vedarai.ru/catalog?type=volcano')).not.toContain('&');
  });
});

describe('что остаётся как было', () => {
  it('адрес с параметрами: метка добавила бы «&» или второй источник', () => {
    expect(T('https://vedarai.ru/catalog?type=volcano')).toBe('https://vedarai.ru/catalog?type=volcano');
    expect(T('https://vedarai.ru/places/1?utm_source=kuzmich-max')).toBe('https://vedarai.ru/places/1?utm_source=kuzmich-max');
  });

  it('переход MCP и /api/: у перехода своя подписанная метка, /api/ — не страница', () => {
    expect(T('https://vedarai.ru/mcp/h/abc')).toBe('https://vedarai.ru/mcp/h/abc');
    expect(T('https://vedarai.ru/api/places/1/pdf')).toBe('https://vedarai.ru/api/places/1/pdf');
  });

  it('чужие сайты и похожие имена — не Ведар', () => {
    for (const s of ['https://notvedarai.ru/x', 'https://vedarai.ru.evil.example/x', 'https://vedarai.russia.example/x', 'https://t.me/vedar', 'https://forms.mchs.gov.ru/x']) {
      expect(T(s)).toBe(s);
    }
    expect(markAiLink('https://vedarai.ru:8443/x', 'telegram')).toBe('https://vedarai.ru:8443/x');
  });

  it('схема, приклеенная к слову, — не начало адреса', () => {
    expect(T('xhttps://vedarai.ru/a')).toBe('xhttps://vedarai.ru/a');
  });

  it('текст без адресов — без изменений', () => {
    expect(T('Звоните 112. Сайт Ведара — vedarai.ru.')).toBe('Звоните 112. Сайт Ведара — vedarai.ru.');
  });
});

describe('метка словами', () => {
  it('своя метка — словами, чужая и пустая — null', () => {
    expect(aiLinkWords('kuzmich-telegram')).toBe('от Кузьмича в Telegram');
    expect(aiLinkWords('kuzmich-max')).toBe('от Кузьмича в MAX');
    expect(aiLinkWords('kuzmich-a2a')).toBe('от Кузьмича через ИИ-агента по A2A');
    expect(aiLinkWords('dzen')).toBeNull();
    expect(aiLinkWords('toString')).toBeNull();
    expect(aiLinkWords('')).toBeNull();
    expect(aiLinkWords(undefined)).toBeNull();
  });
});
