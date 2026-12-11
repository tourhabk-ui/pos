// @vitest-environment node
/**
 * Разметка Telegram HTML не рвётся срезом (05.09).
 *
 * Пост в ИИ-канал не ушёл: Bot API 400 «Can't find end tag corresponding to
 * start tag "blockquote"». Четыре отправителя резали текст вслепую
 * (`substring(0, 4096)` / `slice(0, 4000)`), и хвостовой закрывающий тег
 * отваливался. Один срез на всех — lib/notifications/telegram-html.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  repairTelegramHtml, telegramHtmlIssue, stripCodeFence, telegramVisibleLength, telegramOverflow, visibleEnd,
  telegramEntityCount, TELEGRAM_TEXT_LIMIT, TELEGRAM_CAPTION_LIMIT,
} from '@/lib/notifications/telegram-html';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
/** Длина так, как её считает Bot API: видимый текст после разбора разметки. */
const V = telegramVisibleLength;

describe('диагноз разметки', () => {
  it('сбалансированный пост — без замечаний', () => {
    expect(telegramHtmlIssue('<b>Заголовок</b>\n<a href="https://x">Читать →</a>\n<blockquote expandable>нюанс</blockquote>')).toBeNull();
  });

  it('незакрытый blockquote назван по имени', () => {
    expect(telegramHtmlIssue('<b>x</b> <blockquote expandable>оборвано')).toMatch(/не закрыт <blockquote>/);
  });

  it('закрывающий без пары и незнакомый тег тоже названы', () => {
    expect(telegramHtmlIssue('текст</b>')).toMatch(/без открывающего/);
    expect(telegramHtmlIssue('<div>x</div>')).toMatch(/<div> Telegram не знает/);
  });
});

describe('срез под потолок закрывает то, что открыл', () => {
  const para = 'слово '.repeat(50).trim();

  it('длинный пост с blockquote в хвосте — влезает и сбалансирован', () => {
    const text = `<b>AI-дайджест</b>\n${'абзац '.repeat(900)}\n<blockquote expandable>${para}</blockquote>`;
    expect(text.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    const out = repairTelegramHtml(text);
    expect(V(out)).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(telegramHtmlIssue(out)).toBeNull();
    expect(out.endsWith('</blockquote>') || !out.includes('<blockquote')).toBe(true);
  });

  it('срез не попадает внутрь тега', () => {
    // Потолок у самой ссылки: перед ней, в её тексте и сразу за ней.
    for (let pad = 4084; pad <= 4096; pad++) {
      const head = 'x'.repeat(pad);
      const text = `${head} <a href="https://vedarai.ru/very/long/path">ссылка</a> хвост`;
      const out = repairTelegramHtml(text);
      expect(V(out), String(pad)).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(out).not.toMatch(/<a href="[^"]*$/);
      expect(out).not.toMatch(/<a(?![^<]*>)/);
      expect(telegramHtmlIssue(out)).toBeNull();
    }
  });

  it('срез в тексте длинной ссылки не оставляет обломка «<a» (11.12)', () => {
    // Последний пробел перед срезом стоял внутри `<a href=…>`, и срез по нему
    // оставлял `<a` без `>`: Bot API отклонял такую разметку, а вторая починка
    // показывала читателю «<a…» текстом.
    const linkText = 'x'.repeat(400);
    let cutInLink = 0;
    for (const limit of [TELEGRAM_CAPTION_LIMIT, TELEGRAM_TEXT_LIMIT]) {
      for (let words = 0; words < 40; words++) {
        const head = 'Слово '.repeat(Math.floor((limit - 600) / 6) + words * 3);
        const text = `${head}Подробнее: <a href="https://vedarai.ru/t/1">${linkText}</a>`;
        const out = repairTelegramHtml(text, limit);
        expect(V(out)).toBeLessThanOrEqual(limit);
        expect(telegramHtmlIssue(out), `${limit}/${words}: ${out.slice(-30)}`).toBeNull();
        expect(repairTelegramHtml(out, limit)).not.toContain('&lt;a');
        if (out.endsWith('Подробнее:…')) cutInLink++;
      }
    }
    // Сцена в самом деле резала внутри ссылки, а не мимо неё.
    expect(cutInLink).toBeGreaterThan(10);
  });

  it('текст в пределе не режется ради закрывающих тегов: предел Bot API — после разбора разметки', () => {
    // Bot API считает предел по тексту без тегов («characters after entities
    // parsing»): закрывающие теги, которые допишет починка, видимого текста не
    // удлиняют. Правка 11.12 сперва резала такой текст по длине с тегами и
    // теряла до 51 видимого знака — независимая проверка это опровергла.
    for (const limit of [TELEGRAM_CAPTION_LIMIT, TELEGRAM_TEXT_LIMIT]) {
      for (const open of ['<b>', '<b><i>', '<blockquote expandable>']) {
        for (let len = limit - 30; len <= limit; len++) {
          const text = `${open}${'а'.repeat(len - open.length)}`;
          const out = repairTelegramHtml(text, limit);
          expect(out.startsWith(text), `${limit} ${open} ${len}`).toBe(true);
          expect(out).not.toContain('…');
          expect(out.replace(/<[^>]+>/g, '').length).toBeLessThanOrEqual(limit);
          expect(telegramHtmlIssue(out)).toBeNull();
        }
      }
    }
  });

  it('текст, который влезает после починки, не режется', () => {
    // Лишние закрывающие теги починка выбрасывает: длина ДО починки больше
    // предела, а отправится текст короче. Резать его незачем.
    const text = `${'а'.repeat(1000)}${'</b>'.repeat(10)}`;
    expect(text.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT);
    expect(repairTelegramHtml(text, TELEGRAM_CAPTION_LIMIT)).toBe('а'.repeat(1000));
  });

  it('срез без пробелов рядом не рвёт ни сущность, ни эмодзи', () => {
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (const prefix of ['', 'а', 'аа', 'ааа']) {
      const ent = repairTelegramHtml(`${prefix}${'&lt;'.repeat(1100)}`, TELEGRAM_CAPTION_LIMIT);
      expect(ent, JSON.stringify(prefix)).toMatch(/(&lt;)+…$/);
      expect(V(ent)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      const emoji = repairTelegramHtml(`${prefix}${'\u{1F600}'.repeat(600)}`, TELEGRAM_CAPTION_LIMIT);
      expect(lone.test(emoji), JSON.stringify(prefix)).toBe(false);
    }
  });

  it('короткий, но несбалансированный текст чинится без среза', () => {
    const out = repairTelegramHtml('<b>жирный <i>курсив</b> хвост');
    expect(telegramHtmlIssue(out)).toBeNull();
    expect(out).not.toMatch(/…$/);
  });

  it('лишний закрывающий выбрасывается, текст остаётся', () => {
    const out = repairTelegramHtml('привет</b> мир');
    expect(out).toBe('привет мир');
  });

  it('голый < в тексте экранируется — Bot API читает его как начало тега', () => {
    // Эта строка стояла здесь как «текст не тронут» и пинила поведение,
    // которое прод отверг 06.09: `Bot API 400: can't parse entities: Unclosed
    // start tag at byte offset 381`. Теги в том посте были сбалансированы —
    // ломал разбор голый `<` внутри текста. Документация Bot API требует
    // экранировать `<`, `>` и `&` в тексте; мы экранируем `<` и одинокий `&`.
    expect(repairTelegramHtml('Просто текст. 1 < 2 и 3 > 4.')).toBe('Просто текст. 1 &lt; 2 и 3 > 4.');
  });

  it('текст без угловых скобок не трогается вовсе', () => {
    expect(repairTelegramHtml('Просто текст про туры.')).toBe('Просто текст про туры.');
  });
});

describe('слепых срезов у отправителей больше нет', () => {
  const senders = [
    'lib/agents/scout-digest.ts',
    'lib/agents/scout-innovator.ts',
    'lib/agents/scout-ai-features.ts',
  ];
  for (const f of senders) {
    it(`${f}: text режется через repairTelegramHtml`, () => {
      const src = read(f);
      expect(src).not.toMatch(/text:\s*text\.(?:substring|slice)\(0,\s*4\d{3}\)/);
      expect(src).toMatch(/repairTelegramHtml\(text, /);
    });
  }
});

describe('случай ИИ-канала 06.09: Unclosed start tag', () => {
  it('теги остаются тегами, а текст вокруг экранируется', () => {
    const got = repairTelegramHtml('<b>Итог</b>: если x < 5, берём Claude & Co.');
    expect(got).toBe('<b>Итог</b>: если x &lt; 5, берём Claude &amp; Co.');
  });

  it('готовая сущность не экранируется второй раз', () => {
    // Иначе `&amp;` стало бы `&amp;amp;` — то самое двойное экранирование,
    // от которого в репозитории стоит отдельный сторож.
    expect(repairTelegramHtml('Иванов &amp; Ко, тире &#8212; тут')).toBe('Иванов &amp; Ко, тире &#8212; тут');
  });

  it('диагноз называет голый < , а не молчит', () => {
    expect(telegramHtmlIssue('текст с < внутри')).toMatch(/голый </);
    expect(telegramHtmlIssue('<b>всё хорошо</b>')).toBeNull();
  });

  it('ссылка с параметрами переживает экранирование', () => {
    const got = repairTelegramHtml('<a href="https://vedarai.ru/a?x=1&y=2">тур</a>');
    expect(got).toBe('<a href="https://vedarai.ru/a?x=1&y=2">тур</a>');
    expect(telegramHtmlIssue(got)).toBeNull();
  });
});

describe('markdown-ограждение не уходит в канал (06.09)', () => {
  it('строка ``` в конце выпуска снимается', () => {
    // Видно глазами в канале: выпуск заканчивался строкой из трёх backtick.
    // Telegram HTML о markdown не знает и печатает их как есть.
    const got = repairTelegramHtml('<b>Дайджест</b>\n- Пункт\n```');
    expect(got).toBe('<b>Дайджест</b>\n- Пункт');
  });

  it('открывающее ограждение с языком — тоже', () => {
    expect(stripCodeFence('```html\n<b>Итог</b>\n```')).toBe('<b>Итог</b>');
  });

  it('backtick посреди фразы остаётся: это текст, а не ограждение', () => {
    const line = 'Модель ответила ``` внутри строки — так и было';
    expect(stripCodeFence(line)).toBe(line);
  });

  it('на месте ограждения не остаётся дыры из пустых строк', () => {
    expect(stripCodeFence('<b>A</b>\n\n```\n\n<b>B</b>')).toBe('<b>A</b>\n\n<b>B</b>');
  });
});

describe('подпись к фото режется тем же правилом, что и текст (07.09)', () => {
  const SENDERS = [
    'lib/notifications/telegram-channel.ts',
    'app/api/telegram/webhook/route.ts',
  ];

  it('слепого среза подписи не осталось ни у одного отправителя', () => {
    // `caption.slice(0, 1024)` рвал теги и оставлял голый `<` — Bot API на
    // такую подпись отвечает 400, и пост, у которого фото ЕСТЬ, уходил голым
    // текстом. Ровно тот дефект, что дважды ронял пост в ИИ-канал, — просто
    // на другом отправителе, и потому пережил обе прошлые починки.
    const offenders = SENDERS.filter((f) => {
      const src = readFileSync(join(process.cwd(), f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
      return /caption\s*\.\s*slice\(/.test(src);
    });
    expect(offenders, `слепой срез подписи вернулся: ${offenders.join(', ')}`).toEqual([]);
  });

  it('каждый отправитель зовёт общий срез с лимитом подписи', () => {
    for (const f of SENDERS) {
      const src = readFileSync(join(process.cwd(), f), 'utf8');
      expect(src, f).toMatch(/repairTelegramHtml\(caption, TELEGRAM_CAPTION_LIMIT\)/);
    }
  });

  it('лимит подписи вчетверо меньше лимита сообщения', () => {
    expect(TELEGRAM_CAPTION_LIMIT).toBe(1024);
    expect(TELEGRAM_TEXT_LIMIT).toBe(4096);
  });

  it('длинная подпись с тегами остаётся валидной и влезает', () => {
    const long = `<b>Тур</b> ${'слово '.repeat(400)}<a href="https://vedarai.ru/t/1">Подробности</a>`;
    const got = repairTelegramHtml(long, TELEGRAM_CAPTION_LIMIT);
    expect(V(got)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(telegramHtmlIssue(got)).toBeNull();
  });

  it('голый < в подписи экранируется — иначе Bot API 400', () => {
    const got = repairTelegramHtml('<b>Тур</b>: группа < 10 человек', TELEGRAM_CAPTION_LIMIT);
    expect(got).toContain('&lt; 10');
    expect(telegramHtmlIssue(got)).toBeNull();
  });
});

describe('предел меряется так, как его меряет Bot API: видимым текстом (11.12)', () => {
  it('тег — ноль знаков, сущность Bot API — знак, в который она разберётся', () => {
    expect(V('<b>жирный</b> <a href="https://vedarai.ru/t/1">ссылка</a>')).toBe(13);
    expect(V('R&amp;D &lt;5 &gt;3 &quot;')).toBe(11);
    expect(V('&#8212;&#x2014;')).toBe(2);
    // Знак вне BMP — две единицы UTF-16: мера не меньше счёта Telegram.
    expect(V('&#x1F30B;')).toBe(2);
    expect(V('\u{1F30B}')).toBe(2);
  });

  it('незнакомое имя и число вне Unicode Bot API не разбирает — они считаются как текст', () => {
    expect(V('&nbsp;')).toBe(6);
    expect(V('&#0;')).toBe(4);
    expect(V('&#xD800;')).toBe(8);
    expect(V('&#x110000;')).toBe(10);
    expect(V('a & b')).toBe(5);
    // Разбор HTML в Bot API (tdlib) читает шестнадцатеричное только со
    // строчной `x` и не разбирает код от 0x10FFFF (проверка 11.12).
    expect(V('&#X2014;')).toBe(8);
    expect(V('&#x10FFFF;')).toBe(10);
    expect(V('&#1114111;')).toBe(10);
    expect(V('&#x10FFFE;')).toBe(2);
  });

  it('то, что Bot API читает текстом, не недосчитывается: подпись с ними режется, а не уходит длиннее предела', () => {
    for (const tail of [' &#X2014;'.repeat(12), '&#x10FFFF;'.repeat(10), ' &#1114111;'.repeat(10)]) {
      const text = `${'а'.repeat(1000)}${tail}`;
      const out = repairTelegramHtml(text, TELEGRAM_CAPTION_LIMIT);
      expect(V(text)).toBe(text.length);
      expect(out).not.toBe(text);
      expect(V(out)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      expect(telegramOverflow(text, TELEGRAM_CAPTION_LIMIT)).toBe(text.length - TELEGRAM_CAPTION_LIMIT);
    }
  });

  it('имя сущности не находит свойств объекта: «&valueOf;» и «&toString;» — текст, подпись режется (ревью безопасности 11.12)', () => {
    // Таблица имён была обычным объектом: «valueOf» и «toString» находили
    // унаследованные функции, мера становилась строкой, и срез отдавал текст
    // длиннее предела.
    for (const name of ['valueOf', 'toString', 'constructor', 'hasOwnProperty', '__proto__', 'isPrototypeOf']) {
      const entity = `&${name};`;
      expect(V(entity), name).toBe(entity.length);
      const text = `${entity} ${'а'.repeat(1100)}`;
      const out = repairTelegramHtml(text, TELEGRAM_CAPTION_LIMIT);
      expect(V(out), name).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
      // Длинное имя (`&constructor;`) экранируется в `&amp;…` — тот же текст.
      expect(out.replace(/^&amp;/, '&').startsWith(entity), name).toBe(true);
      expect(telegramOverflow(text, TELEGRAM_CAPTION_LIMIT), name).toBe(text.length - TELEGRAM_CAPTION_LIMIT);
    }
  });

  it('видимая длина не больше сырой, а предел у позиции — граница тега или сущности', () => {
    const text = '<b>a&amp;b</b> <i>&lt;c&gt;</i> <a href="https://e.x/u">d</a>';
    expect(V(text)).toBeLessThanOrEqual(text.length);
    for (let budget = 0; budget <= V(text); budget++) {
      const end = visibleEnd(text, budget);
      expect(V(text.slice(0, end))).toBeLessThanOrEqual(budget);
      expect(text.slice(0, end)).not.toMatch(/<[^>]*$|&[a-z#0-9]*$/i);
    }
  });

  it('подпись со ссылками, которая влезает видимым текстом, уходит целиком', () => {
    const link = (i: number) => `<a href="https://vedarai.ru/tours/${'t'.repeat(120)}-${i}">тур ${i}</a>`;
    const text = `${'слово '.repeat(150).trim()}\n${[1, 2, 3].map(link).join(' · ')}`;
    expect(text.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT);
    expect(V(text)).toBeLessThanOrEqual(TELEGRAM_CAPTION_LIMIT);
    expect(repairTelegramHtml(text, TELEGRAM_CAPTION_LIMIT)).toBe(text);
    expect(telegramOverflow(text, TELEGRAM_CAPTION_LIMIT)).toBe(0);
  });

  it('одинокие «&» вырастают в «&amp;», но видимый текст от этого не растёт — среза нет', () => {
    const text = 'R & D '.repeat(160).trim();
    const out = repairTelegramHtml(text, TELEGRAM_CAPTION_LIMIT);
    expect(out.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT);
    expect(out).not.toContain('…');
    expect(V(out)).toBe(text.length);
  });

  it('срез без запаса: место оставлено только под «…»', () => {
    for (const limit of [TELEGRAM_CAPTION_LIMIT, TELEGRAM_TEXT_LIMIT]) {
      const solid = repairTelegramHtml(`<b>${'а'.repeat(limit + 50)}</b>`, limit);
      expect(V(solid)).toBe(limit);
      expect(solid.endsWith('…</b>')).toBe(true);
      const words = repairTelegramHtml(`<i>${'слово '.repeat(limit)}</i>`, limit);
      expect(V(words)).toBeLessThanOrEqual(limit);
      expect(V(words)).toBeGreaterThan(limit - 8);
      expect(telegramOverflow(`<b>${'а'.repeat(limit + 50)}</b>`, limit)).toBe(50);
    }
  });

  it('срез не уносит за собой открывающий тег: «…» не становится ссылкой или жирным', () => {
    for (const limit of [TELEGRAM_CAPTION_LIMIT, TELEGRAM_TEXT_LIMIT]) {
      for (const open of ['<a href="https://vedarai.ru/t/1">', '<b>', '<b><i>']) {
        const out = repairTelegramHtml(`${'а'.repeat(limit - 1)}${open}ссылка дальше`, limit);
        expect(out, `${limit} ${open}`).toBe(`${'а'.repeat(limit - 1)}…`);
      }
    }
  });

  it('случайная разметка: срез в пределе, разметка цела, влезающее не режется', () => {
    let seed = 20261211;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed % n;
    };
    const atoms = [
      'слово ', 'x', ' ', '\n', '<b>', '</b>', '<i>', '</i>', '<a href="https://vedarai.ru/p?a=1&amp;b=2">', '</a>',
      '<blockquote expandable>', '</blockquote>', '&amp;', '&lt;', '&gt;', '&quot;', '&nbsp;', '&#8212;', '&#x1F30B;',
      '&', '<', ' < ', '\u{1F600}', '<code>', '</code>', '<pre>', '</pre>',
    ];
    for (let c = 0; c < 300; c++) {
      const limit = [50, 300, TELEGRAM_CAPTION_LIMIT][c % 3];
      const n = rnd(limit / 2) + limit / 4;
      let text = '';
      for (let i = 0; i < n; i++) text += atoms[rnd(atoms.length)];
      const whole = repairTelegramHtml(text, Number.POSITIVE_INFINITY);
      const out = repairTelegramHtml(text, limit);
      expect(V(out), `${c}`).toBeLessThanOrEqual(limit);
      expect(telegramHtmlIssue(out), `${c}: ${out.slice(-40)}`).toBeNull();
      if (V(whole) <= limit) expect(out, `${c}`).toBe(whole);
      expect(telegramOverflow(text, limit)).toBe(Math.max(0, V(whole) - limit));
    }
  });
});

describe('счёт сущностей оформления (пятая проверка 11.12)', () => {
  it('сущность — тег Telegram с видимым текстом внутри, как её сделает разбор Bot API', () => {
    const cases: Array<[string, number]> = [
      ['<b>a</b>', 1],
      ['<b>&amp;</b>', 1],
      ['<b><i>a</i></b> <a href="https://x">b</a>', 3],
      // Пустой тег сущности не даёт — и вложенный пустой тоже.
      ['<b></b>', 0],
      ['<b><i></i></b>a', 0],
      // code в самом начале pre — язык этого pre, а не вторая сущность.
      ['<pre><code class="language-bash">npm i</code></pre>', 1],
      ['<pre><code>npm i</code></pre>', 1],
      ['<pre>a <code>b</code></pre>', 2],
      ['<code>x</code> <b>y</b> <pre>z</pre><i>w</i>', 4],
      // Оформление внутри pre и code считается: blockquote внутри снимает сам
      // pre, а цитата и жирный остаются — Telegram даст 2, мера не меньше
      // (шестая проверка 11.12).
      ['<pre>a<blockquote><b>1</b>.</blockquote></pre>', 3],
      ['<code><b>x</b></code>', 2],
      // Незнакомый тег — не сущность (такое сообщение Bot API не примет вовсе).
      ['a<br>b<p>c</p>', 0],
      // Незакрытый — как закроет починка: до конца текста; пустой хвост — ноль.
      ['<b>x', 1],
      ['x<b>', 0],
      // Пробелы в самом конце починка срезает до того, как закрыть тег (ревью 11.12).
      ['x<b>  \n', 0],
      ['x<b> y ', 1],
      // Лишний закрывающий не считается; перекрёстные — как их закроет починка.
      ['</i>x', 0],
      ['<b>x<i>y</b>z</i>', 2],
    ];
    for (const [html, n] of cases) expect(telegramEntityCount(html), html).toBe(n);
  });

  it('счёт совпадает с тем, что уйдёт после починки', () => {
    for (const html of ['<b>x<i>y</b>z</i>', 'a < b <b>c', '<pre><code class="language-ts">x</code></pre><b></b>', '<a href="u">x', 'x<b> \n']) {
      expect(telegramEntityCount(html), html).toBe(telegramEntityCount(repairTelegramHtml(html, Number.POSITIVE_INFINITY)));
    }
  });
});
