/**
 * Сторож разбивки длинного выпуска на части.
 *
 * Владелец прислал дайджест 15.09, оборванный на полуслове: «Go-харнесс,
 * превращающий любой сай». Так и работало: текст резался под потолок Bot API,
 * ставилось «…», второго сообщения не было — хвост выпуска не доходил ВОВСЕ,
 * а прогон при этом писался `success` и `digest_sent: true`.
 *
 * Держит четыре вещи, которыми разбивка может соврать:
 *   — потерять текст молча;
 *   — отдать часть, которую Bot API не примет (разорванный тег);
 *   — переоткрыть тег, потеряв его атрибуты (`<a href>` перестаёт быть
 *     ссылкой, `<blockquote expandable>` — сворачиваться);
 *   — записать успех, когда ушла только первая часть.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  splitTelegramHtmlReport, telegramHtmlIssue, TELEGRAM_MAX_PARTS,
} from '@/lib/notifications/telegram-html';

const words = (n: number) => Array.from({ length: n }, (_, i) => `слово${i}`).join(' ');

describe('разбивка выпуска на сообщения', () => {
  it('короткий текст остаётся ОДНИМ сообщением и не получает подписи частей', () => {
    const r = splitTelegramHtmlReport('<b>Дайджест</b>\nкороткий', 4000);
    expect(r.parts).toHaveLength(1);
    expect(r.droppedChars).toBe(0);
    expect(r.parts[0]).toBe('<b>Дайджест</b>\nкороткий');
  });

  it('длинный текст доходит ЦЕЛИКОМ, а не обрывается на потолке', () => {
    const src = words(3000);
    // Потолок частей поднят намеренно: здесь проверяется САМА разбивка —
    // что текст переживает её целиком. Поведение на упёршемся потолке —
    // отдельная проверка ниже, и смешивать их значит не проверить ни то,
    // ни другое.
    const r = splitTelegramHtmlReport(src, 500, 100);
    expect(r.parts.length).toBeGreaterThan(1);
    expect(r.droppedChars).toBe(0);

    // Склеенные части содержат все слова исходника — ни одно не пропало.
    const joined = r.parts.join(' ');
    for (const w of ['слово0', 'слово1500', 'слово2999']) {
      expect(joined, `потеряно ${w}`).toContain(w);
    }
  });

  it('каждая часть влезает в потолок и принимается разборщиком Bot API', () => {
    const src = `<blockquote>${words(400)}</blockquote>\n<b>${words(400)}</b>`;
    const r = splitTelegramHtmlReport(src, 400);
    expect(r.parts.length).toBeGreaterThan(1);
    for (const p of r.parts) {
      expect(p.length).toBeLessThanOrEqual(400);
      // Разорванный на срезе тег — это `Bot API 400: can't parse entities`,
      // то есть не усечение, а неотправленное сообщение.
      expect(telegramHtmlIssue(p), `негодная разметка: ${p.slice(0, 80)}`).toBeNull();
    }
  });

  it('тег переоткрывается ЦЕЛИКОМ, с атрибутами', () => {
    // `<a href>`, переоткрытый как `<a>`, перестаёт быть ссылкой — часть
    // выпуска молча теряет адрес материала.
    const src = `<a href="https://example.com/very/long/path">${words(300)}</a>`;
    const r = splitTelegramHtmlReport(src, 400);
    expect(r.parts.length).toBeGreaterThan(1);
    expect(r.parts[1]).toContain('<a href="https://example.com/very/long/path">');
  });

  it('пробел внутри тега не становится местом разрыва (11.12)', () => {
    // Последний пробел перед срезом стоял внутри `<a href=…>`: часть кончалась
    // обломком `<a` (Bot API её отклонял), следующая начиналась с `href="…">`
    // текстом.
    const url = `https://example.org/${'p'.repeat(300)}`;
    let cutInLink = 0;
    for (let n = 0; n < 30; n++) {
      const src = `${'Новость дня. '.repeat(280 + n * 2)}Источник: <a href="https://example.org/a">${url}</a> ${'Хвост выпуска. '.repeat(100)}`;
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars).toBe(0);
      for (const p of r.parts) {
        expect(p.length).toBeLessThanOrEqual(4096);
        expect(telegramHtmlIssue(p), `${n}: ${p.slice(-30)}`).toBeNull();
        expect(p.startsWith('href=')).toBe(false);
      }
      // Ссылка дошла целиком и ссылкой.
      expect(r.parts.join('\n')).toContain(`<a href="https://example.org/a">${url}</a>`);
      if (r.parts[0].endsWith('Источник:')) cutInLink++;
    }
    expect(cutInLink).toBeGreaterThan(5);
  });

  it('ссылка без пробелов длиннее части режется по её тексту, а не теряется', () => {
    // Единственный пробел — внутри `<a href=…>` в начале части. Срез у начала
    // тега дал бы пустую часть, и выпуск встал бы на месте до потолка частей.
    const src = `<a href="https://example.org/a">${'ж'.repeat(6000)}</a>`;
    const r = splitTelegramHtmlReport(src, 4096);
    expect(r.droppedChars).toBe(0);
    expect(r.parts).toHaveLength(2);
    for (const p of r.parts) {
      expect(p.startsWith('<a href="https://example.org/a">ж')).toBe(true);
      expect(telegramHtmlIssue(p)).toBeNull();
    }
    expect(r.parts.join('').split('ж').length - 1).toBe(6000);
  });

  it('текст без пробелов режется между сущностями, а не внутри «&lt;»', () => {
    for (const prefix of ['', 'а', 'аа', 'ааа']) {
      const src = `${prefix}${'&lt;'.repeat(2000)}`;
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars).toBe(0);
      expect(r.parts.join(''), JSON.stringify(prefix)).toBe(src);
      for (const p of r.parts.slice(1)) expect(p, JSON.stringify(prefix)).toMatch(/^(&lt;)+$/);
    }
  });

  it('ни одна часть не выходит без текста: ни «<b></b>», ни одни закрывающие теги', () => {
    // Независимая проверка 11.12: срез у начала тега без текста перед ним
    // давал часть `<b></b>`, а срез у закрывающего `</a>` — последнюю часть
    // из одного переоткрытого и закрытого тега.
    const link = '<a href="https://example.org/a">';
    const visible = (p: string) => p.replace(/<[^>]+>/g, '').replace(/…$/, '').trim();
    const cases = [
      `${link}${'ж'.repeat(7998)}</a>`,
      `<b>${link}${'ж'.repeat(6000)}</a></b>`,
      `${'Новость дня. '.repeat(300)}\n\n<i>${link}${'ж'.repeat(5000)}</a></i>`,
    ];
    for (const src of cases) {
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars).toBe(0);
      for (const p of r.parts) {
        expect(visible(p).length, p.slice(0, 60)).toBeGreaterThan(0);
        expect(p.length).toBeLessThanOrEqual(4096);
        expect(telegramHtmlIssue(p)).toBeNull();
      }
      expect(r.parts.join('').split('ж').length - 1).toBe(src.split('ж').length - 1);
    }
  });

  it('хвост из тегов без текста не раздувает часть сверх потолка', () => {
    // После среза — пробел и ссылка без подписи с адресом в 3000 знаков.
    // Влить такой хвост в часть значило бы перелететь потолок; отправить
    // отдельно — послать часть без текста. Текст при этом весь дошёл.
    const src = `${'а'.repeat(4000)} <a href="https://example.org/${'p'.repeat(3000)}"></a>`;
    const r = splitTelegramHtmlReport(src, 4096);
    expect(r.parts).toEqual(['а'.repeat(4000)]);
    expect(r.droppedChars).toBe(0);
  });

  it('закрывающий тег после среза последней части не даёт «…» и потерянных знаков', () => {
    // Потолок частей — 2: вторая часть последняя. Её срез ложится внутрь
    // закрывающего `</a>`; хвост без текста уходит в неё же, а не числится
    // «не поместившимся» с многоточием.
    const src = `<a href="https://example.org/a">${'ж'.repeat(7998)}</a>`;
    const r = splitTelegramHtmlReport(src, 4096, 2);
    expect(r.parts).toHaveLength(2);
    expect(r.droppedChars).toBe(0);
    expect(r.parts[1]).not.toContain('…');
  });

  it('хвост без текста вливается в часть только вместе с переоткрытыми тегами в мере', () => {
    // Переоткрытая ссылка с адресом в 230 знаков стоит в начале второй части.
    // Хвост — пустая ссылка: без префикса он влез бы, с префиксом часть
    // перелетела бы потолок.
    const long = `<a href="https://example.org/${'p'.repeat(200)}">`;
    const empty = `<a href="https://example.org/${'q'.repeat(80)}"></a>`;
    for (let n = 7560; n <= 7600; n += 5) {
      const r = splitTelegramHtmlReport(`${long}${'ж'.repeat(n)}</a>${empty}`, 4096);
      expect(r.droppedChars).toBe(0);
      for (const p of r.parts) expect(p.length, String(n)).toBeLessThanOrEqual(4096);
    }
  });

  it('место под текст меньше сущности: разбивка всё равно идёт вперёд', () => {
    // Срез у начала `&amp;`, начатой до части, дал бы пустую часть, и
    // разбивка встала бы на месте до потолка частей — весь текст потерян.
    const r = splitTelegramHtmlReport('&amp;'.repeat(40), 66, 5);
    expect(r.parts.every((p) => p.length > 0)).toBe(true);
    expect(r.droppedChars).toBeLessThan(200);
  });

  describe('тег больше половины части разворачивается (вторая проверка 11.12)', () => {
    const visible = (p: string) => p.replace(/<[^>]+>/g, '').replace(/…/g, '');
    const words = (s: string) => visible(s).split(/\s+/).filter(Boolean);
    const sane = (parts: string[], limit: number) => {
      for (const p of parts) {
        expect(telegramHtmlIssue(p), p.slice(0, 60)).toBeNull();
        expect(p.length).toBeLessThanOrEqual(limit);
        expect(visible(p).trim().length, p.slice(0, 60)).toBeGreaterThan(0);
        expect(visible(p)).not.toContain('href=');
      }
    };

    it('ссылка длиннее части: ни обломка «<a href=…» без «>», ни адреса текстом, хвост дошёл', () => {
      // Срез внутри такого тега давал часть без «>» (Bot API отклонял её, и
      // дайджест вставал на ней), а хвост адреса уходил текстом в следующую.
      const src = `${'Новость дня. '.repeat(300)}Источник: <a href="https://example.org/${'p'.repeat(4100)}">статья</a> Хвост выпуска: звоните 112.`;
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 4096);
      expect(r.parts.flatMap(words)).toEqual(words(src));
    });

    it('ссылка почти в часть: переоткрытая, она не оставляет следующим частям по пять знаков', () => {
      const src = `<a href="https://example.org/${'p'.repeat(3996)}">${'Авачинский '.repeat(4)}Ключевская</a> сопка 112 маршрут`;
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 4096);
      expect(r.parts.flatMap(words)).toEqual(words(src));
    });

    it('малый потолок: обычная ссылка не даёт части без текста', () => {
      for (let n = 1; n < 40; n++) {
        const src = `<a href="https://example.org/${'p'.repeat(50)}">${'Авачинский '.repeat(n)}Ключевская</a> сопка 112 маршрут`;
        const r = splitTelegramHtmlReport(src, 150, 100);
        expect(r.droppedChars, String(n)).toBe(0);
        sane(r.parts, 150);
        expect(r.parts.flatMap(words), String(n)).toEqual(words(src));
      }
    });

    it('развёрнутая ссылка не уносит закрывающий тег снаружи: жирное остаётся жирным', () => {
      const src = `<b>Начало ${'слово '.repeat(20)}<a href="https://example.org/${'q'.repeat(400)}">ссылка</a> конец</b> после`;
      const r = splitTelegramHtmlReport(src, 300, 100);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 300);
      expect(r.parts.flatMap(words)).toEqual(words(src));
      const tail = r.parts.find((p) => p.includes('конец'))!;
      expect(tail).toMatch(/<b>[^<]*конец<\/b>/);
      expect(tail).toMatch(/<\/b> после$/);
    });

    it('у развёрнутого тега выбрасывается его закрывающий, а не первый попавшийся того же имени', () => {
      const big = `<span class="tg-spoiler" title="${'q'.repeat(300)}">`;
      const filler = 'слово '.repeat(20);
      // Большой внутри такого же: снаружи остаётся спойлером до своего конца.
      const inner = `<span class="tg-spoiler">${filler}${big}внутри</span> снаружи</span> после`;
      // Большой снаружи, такой же внутри: «остаток» не становится спойлером.
      const outer = `${filler}${big}<span class="tg-spoiler">скрыто</span> остаток</span> после`;
      for (const [src, hidden, open] of [[inner, 'снаружи', 'после'], [outer, 'скрыто', 'остаток']] as const) {
        const r = splitTelegramHtmlReport(src, 300, 100);
        expect(r.droppedChars).toBe(0);
        sane(r.parts, 300);
        expect(r.parts.flatMap(words)).toEqual(words(src));
        const text = r.parts.join('\n');
        expect(text, hidden).toMatch(new RegExp(`<span class="tg-spoiler">[^<]*${hidden}[^<]*</span>`));
        expect(text, open).not.toMatch(new RegExp(`<span class="tg-spoiler">[^<]*${open}`));
      }
    });
  });

  it('место под текст в один знак: сущность и эмодзи уходят в часть целиком', () => {
    // Потолок 50 меньше запаса частей (64): места под текст — один знак.
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (const unit of ['&amp;', '&#8212;', '🌋']) {
      const src = `а${unit.repeat(30)}`;
      const r = splitTelegramHtmlReport(src, 50, 100);
      expect(r.droppedChars, unit).toBe(0);
      expect(r.parts.join(''), unit).toBe(src);
      for (const p of r.parts.slice(1)) {
        expect(p, unit).toBe(unit);
        expect(lone.test(p)).toBe(false);
      }
    }
  });

  it('кусок из одного закрывающего тега не уходит частью без текста', () => {
    // Переоткрытый `<code>` закрывается перед блоком `<pre>`: часть
    // `<code></code>` Bot API не принял бы.
    for (let y = 20; y < 30; y++) {
      const src = `<code>${'y'.repeat(y)}</code>\n<pre>${'x'.repeat(30)}</pre>`;
      const r = splitTelegramHtmlReport(src, 80, 100);
      expect(r.droppedChars).toBe(0);
      for (const p of r.parts) {
        expect(p.replace(/<[^>]+>/g, '').trim().length, `${y}: ${p}`).toBeGreaterThan(0);
        expect(telegramHtmlIssue(p)).toBeNull();
        // Закрытый `<code>` не переоткрывается вокруг следующего блока.
        expect(p, `${y}: ${p}`).not.toContain('<code><pre>');
      }
      expect(r.parts.join('').split('y').length - 1).toBe(y);
      expect(r.parts.join('').split('x').length - 1).toBe(30);
    }
  });

  it('ряд эмодзи без пробелов не рвётся между половинами знака (вторая проверка 11.12)', () => {
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (const head of ['а', '<b>а', 'Итог: <blockquote expandable>', 'Итог: <a href="https://example.org/x">']) {
      const src = `${head}${'🌋'.repeat(2500)}${head.includes('<') ? `</${/<(\w+)[^<]*$/.exec(head)![1]}>` : ''}`;
      const r = splitTelegramHtmlReport(src, 4096);
      expect(r.droppedChars, head).toBe(0);
      for (const p of r.parts) {
        expect(lone.test(p), `${head}: ${JSON.stringify(p.slice(-12))}`).toBe(false);
        expect(telegramHtmlIssue(p)).toBeNull();
      }
      expect(r.parts.join('').split('🌋').length - 1, head).toBe(2500);
    }
  });

  it('текст длиннее потолка частей — остаток ОБЪЯВЛЯЕТСЯ числом, а не гасится', () => {
    const r = splitTelegramHtmlReport(words(20000), 300, 2);
    expect(r.parts).toHaveLength(2);
    // «Не поместилось» обязано быть состоянием, а не тишиной (§4.0).
    expect(r.droppedChars).toBeGreaterThan(0);
    expect(r.parts[1]).toContain('…');
  });

  it('потолок частей задан и разумен — двадцать сообщений подряд это флуд, а не доставка', () => {
    expect(TELEGRAM_MAX_PARTS).toBeGreaterThan(1);
    expect(TELEGRAM_MAX_PARTS).toBeLessThanOrEqual(10);
  });
});

describe('дайджест отправляет ВСЕ части', () => {
  const src = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf8');
  // Объяснения снимаются: разбор дефекта в шапке ЦИТИРУЕТ прежний вызов
  // `repairTelegramHtml(text, 4000)`, и поиск по коду попадал бы в рассказ о
  // том, как было, вместо того, как стало.
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const sender = code.slice(code.indexOf('async function tgSendTo'), code.indexOf('async function tgSendRich'));
  const aiSender = code.slice(code.indexOf('async function tgSendRich'), code.indexOf('async function tgSend(text'));

  it('отправитель разбивает, а не режет', () => {
    expect(sender).toContain('splitTelegramHtmlReport');
    // Обрезка под потолок в отправителе выпуска — это ровно тот дефект,
    // который здесь чинится.
    expect(sender).not.toMatch(/repairTelegramHtml\(text/);
  });

  it('успех — это все части: отправка останавливается на первой неудаче', () => {
    // Выпуск, дошедший наполовину, не доставлен. Записать его успехом значило
    // бы вернуть прежнюю немоту, только в журнал.
    expect(sender).toMatch(/if \(!ok\) return false;/);
  });

  it('части нумеруются, а одиночное сообщение — нет', () => {
    expect(sender).toMatch(/parts\.length > 1/);
    expect(sender).toContain('parts.length}</i>');
  });

  it('недосланный остаток попадает в причину, а не остаётся в тишине', () => {
    expect(sender).toMatch(/droppedChars > 0/);
    expect(sender).toContain('знаков не отправлено');
  });

  it('пост в ИИ-канал тоже разбивается, а не режется', () => {
    // Второй отправитель резал ровно так же. Сорок тысяч подписчиков делают
    // тихую потерю дороже, а не дешевле.
    expect(aiSender).toContain('splitTelegramHtmlReport');
    expect(aiSender).not.toMatch(/repairTelegramHtml\(text/);
  });

  it('обложка над первой частью, кнопки под последней', () => {
    // Обложка над каждой частью превратила бы один пост в ленту картинок;
    // кнопки посреди поста читаются как его конец.
    expect(aiSender).toMatch(/coverUrl && first/);
    expect(aiSender).toMatch(/buttons\?\.length && last/);
  });
});
