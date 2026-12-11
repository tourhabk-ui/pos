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
  splitTelegramHtmlReport, telegramHtmlIssue, telegramVisibleLength, TELEGRAM_MAX_PARTS, TELEGRAM_TEXT_LIMIT,
} from '@/lib/notifications/telegram-html';
import { MAX_TEXT_LIMIT, splitMaxText } from '@/lib/max/split-text';

/**
 * Разбивка с сырой мерой целого текста. Сторожа ниже судят саму разбивку на
 * части, а части меряются сырой длиной; мера адресата для целого текста —
 * отдельный блок «целый текст меряется мерой адресата».
 */
const raw = (html: string): number => html.length;
const split = (text: string, limit: number = TELEGRAM_TEXT_LIMIT, maxParts: number = TELEGRAM_MAX_PARTS) =>
  splitTelegramHtmlReport(text, limit, maxParts, raw);

const words = (n: number) => Array.from({ length: n }, (_, i) => `слово${i}`).join(' ');
/** Видимые знаки без пробелов и «…»: сверка, что текст дошёл целиком и по порядку. */
const seen = (s: string) => s.replace(/<[^>]+>/g, '').replace(/…/g, '').replace(/\s+/g, '');

describe('разбивка выпуска на сообщения', () => {
  it('короткий текст остаётся ОДНИМ сообщением и не получает подписи частей', () => {
    const r = split('<b>Дайджест</b>\nкороткий', 4000);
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
    const r = split(src, 500, 100);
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
    const r = split(src, 400);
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
    const r = split(src, 400);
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
      const r = split(src, 4096);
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
    const r = split(src, 4096);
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
      const r = split(src, 4096);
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
      const r = split(src, 4096);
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
    const r = split(src, 4096);
    expect(r.parts).toEqual(['а'.repeat(4000)]);
    expect(r.droppedChars).toBe(0);
  });

  it('закрывающий тег после среза последней части не даёт «…» и потерянных знаков', () => {
    // Потолок частей — 2: вторая часть последняя. Её срез ложится внутрь
    // закрывающего `</a>`; хвост без текста уходит в неё же, а не числится
    // «не поместившимся» с многоточием.
    const src = `<a href="https://example.org/a">${'ж'.repeat(7998)}</a>`;
    const r = split(src, 4096, 2);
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
      const r = split(`${long}${'ж'.repeat(n)}</a>${empty}`, 4096);
      expect(r.droppedChars).toBe(0);
      for (const p of r.parts) expect(p.length, String(n)).toBeLessThanOrEqual(4096);
    }
  });

  it('место под текст меньше сущности: разбивка всё равно идёт вперёд', () => {
    // Срез у начала `&amp;`, начатой до части, дал бы пустую часть, и
    // разбивка встала бы на месте до потолка частей — весь текст потерян.
    const r = split('&amp;'.repeat(40), 66, 5);
    expect(r.parts.every((p) => p.length > 0)).toBe(true);
    expect(r.droppedChars).toBeLessThan(200);
  });

  describe('тег, который не влезает в часть со своим первым словом, разворачивается (11.12)', () => {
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
      const r = split(src, 4096);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 4096);
      expect(r.parts.flatMap(words)).toEqual(words(src));
    });

    it('ссылка почти в часть: переоткрытая, она не оставляет следующим частям по пять знаков', () => {
      const src = `<a href="https://example.org/${'p'.repeat(3996)}">${'Авачинский '.repeat(4)}Ключевская</a> сопка 112 маршрут`;
      const r = split(src, 4096);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 4096);
      expect(r.parts.flatMap(words)).toEqual(words(src));
    });

    it('малый потолок: обычная ссылка не даёт части без текста', () => {
      for (let n = 1; n < 40; n++) {
        const src = `<a href="https://example.org/${'p'.repeat(50)}">${'Авачинский '.repeat(n)}Ключевская</a> сопка 112 маршрут`;
        const r = split(src, 150, 100);
        expect(r.droppedChars, String(n)).toBe(0);
        sane(r.parts, 150);
        expect(r.parts.flatMap(words), String(n)).toEqual(words(src));
      }
    });

    it('развёрнутая ссылка не уносит закрывающий тег снаружи: жирное остаётся жирным', () => {
      const src = `<b>Начало ${'слово '.repeat(20)}<a href="https://example.org/${'q'.repeat(400)}">ссылка</a> конец</b> после`;
      const r = split(src, 300, 100);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 300);
      expect(r.parts.flatMap(words)).toEqual(words(src));
      const tail = r.parts.find((p) => p.includes('конец'))!;
      expect(tail).toMatch(/<b>[^<]*конец<\/b>/);
      expect(tail).toMatch(/<\/b> после$/);
    });

    it('слово после тега меряется с первого видимого знака, а не с пробела и не с соседнего тега', () => {
      // Тег оставляет части три знака: пробел сразу за ним или пробел внутри
      // `<span class=…>` границей слова не считаются — иначе ссылка осталась
      // бы, а «Авачинский» разорвался бы между частями.
      const near = `<a href="https://example.org/${'p'.repeat(3998)}">`;
      for (const src of [
        `${near} ${'Авачинский '.repeat(4)}Ключевская</a> сопка 112 маршрут`,
        `<a href="https://example.org/${'p'.repeat(3974)}"><span class="tg-spoiler">${'Авачинский '.repeat(4)}</span>Ключевская</a> сопка`,
      ]) {
        const r = split(src, 4096);
        expect(r.droppedChars).toBe(0);
        sane(r.parts, 4096);
        expect(r.parts.flatMap(words)).toEqual(words(src));
      }
    });

    it('незакрытый развёрнутый тег не уносит закрывающий тега снаружи', () => {
      // `</b>` закрывает и `<b>`, и незакрытую ссылку внутри; пара ссылки —
      // никакой закрывающий, и «после» не становится жирным.
      const src = `<b>Начало ${'слово '.repeat(20)}<a href="https://example.org/${'q'.repeat(400)}">статья конец</b> после ${'хвост '.repeat(30)}`;
      const r = split(src, 300, 100);
      expect(r.droppedChars).toBe(0);
      sane(r.parts, 300);
      expect(r.parts.flatMap(words)).toEqual(words(src));
      const tail = r.parts.find((p) => p.includes('конец'))!;
      expect(tail).toMatch(/конец<\/b> после/);
    });

    it('у развёрнутого тега выбрасывается его закрывающий, а не первый попавшийся того же имени', () => {
      const big = `<span class="tg-spoiler" title="${'q'.repeat(300)}">`;
      const filler = 'слово '.repeat(20);
      // Большой внутри такого же: снаружи остаётся спойлером до своего конца.
      const inner = `<span class="tg-spoiler">${filler}${big}внутри</span> снаружи</span> после`;
      // Большой снаружи, такой же внутри: «остаток» не становится спойлером.
      const outer = `${filler}${big}<span class="tg-spoiler">скрыто</span> остаток</span> после`;
      for (const [src, hidden, open] of [[inner, 'снаружи', 'после'], [outer, 'скрыто', 'остаток']] as const) {
        const r = split(src, 300, 100);
        expect(r.droppedChars).toBe(0);
        sane(r.parts, 300);
        expect(r.parts.flatMap(words)).toEqual(words(src));
        const text = r.parts.join('\n');
        expect(text, hidden).toMatch(new RegExp(`<span class="tg-spoiler">[^<]*${hidden}[^<]*</span>`));
        expect(text, open).not.toMatch(new RegExp(`<span class="tg-spoiler">[^<]*${open}`));
      }
    });
  });

  describe('ссылка, которая влезает в часть, доходит с адресом (третья проверка 11.12)', () => {
    // Правило «тег длиннее половины части разворачивается» снимало адрес и с
    // ссылок, которые влезали в часть целиком: main их доставлял.
    const url = (n: number) => `https://news.example.org/rss/articles/${'C'.repeat(n)}`;
    const visible = (p: string) => p.replace(/<[^>]+>/g, '').replace(/…/g, '');
    const words = (s: string) => visible(s).split(/\s+/).filter(Boolean);
    const body = 'Новость дня. '.repeat(300);
    const cases: Array<[string, string, number, number]> = [
      ['ссылка в начале, текст чуть длиннее предела', `<a href="${url(2100)}">Источник</a> ${'Новость дня. '.repeat(150)}`, 4096, 2100],
      ['ссылка попала в начало второй части', `${body}\n\n<a href="${url(2300)}">Источник</a> ${'Хвост выпуска. '.repeat(200)}`, 4096, 2300],
      ['то же при пределе 4000', `${body}\n\n<a href="${url(2300)}">Источник</a> ${'Хвост выпуска. '.repeat(200)}`, 4000, 2300],
      ['предел 500, обычная ссылка', `${'Слово '.repeat(70)}\n\n<a href="${url(180)}">Источник</a> ${'хвост '.repeat(60)}`, 500, 180],
      ['ссылка — последнее в выпуске', `${body}\n\n<a href="${url(2300)}">Источник</a>`, 4096, 2300],
    ];
    for (const [title, src, limit, n] of cases) {
      it(title, () => {
        const r = split(src, limit);
        expect(r.droppedChars).toBe(0);
        expect(r.parts.join('')).toContain(`<a href="${url(n)}">Источник</a>`);
        for (const p of r.parts) {
          expect(telegramHtmlIssue(p)).toBeNull();
          expect(p.length).toBeLessThanOrEqual(limit);
        }
        expect(r.parts.flatMap(words)).toEqual(words(src));
      });
    }
  });

  it('текст ссылки на две части: короткий хвост переоткрывается с адресом, длинный не голодает', () => {
    const href = (n: number) => `https://news.example.org/rss/articles/${'C'.repeat(n)}`;
    const visible = (p: string) => p.replace(/<[^>]+>/g, '').replace(/…/g, '');
    const words = (s: string) => visible(s).split(/\s+/).filter(Boolean);
    // Хвост влезает и с переоткрытой ссылкой — она переоткрывается целиком,
    // как на main.
    const short = `<a href="${href(2100)}">${'Новость дня. '.repeat(160)}</a>`;
    const a = split(short, 4096);
    expect(a.parts).toHaveLength(2);
    for (const p of a.parts) expect(p.startsWith(`<a href="${href(2100)}">`)).toBe(true);
    expect(a.parts.flatMap(words)).toEqual(words(short));
    // Хвост в девять тысяч знаков: переоткрытая ссылка оставила бы частям по
    // полторы тысячи, и выпуск упёрся бы в потолок частей. Адрес — в первой
    // части, текст доходит весь.
    const long = `<a href="${href(2500)}">${'Новость дня. '.repeat(800)}</a> конец`;
    const b = split(long, 4096);
    expect(b.droppedChars).toBe(0);
    expect(b.parts[0]!.startsWith(`<a href="${href(2500)}">`)).toBe(true);
    for (const p of b.parts) {
      expect(telegramHtmlIssue(p)).toBeNull();
      expect(p.length).toBeLessThanOrEqual(4096);
    }
    expect(b.parts.flatMap(words)).toEqual(words(long));
    // Внутри жирного: не переоткрывается только длинная ссылка, жирное
    // остаётся во всех частях.
    const bold = `<b>${long}</b>`;
    const c = split(bold, 4096);
    expect(c.droppedChars).toBe(0);
    expect(c.parts.length).toBeGreaterThan(1);
    for (const p of c.parts) expect(p.startsWith('<b>')).toBe(true);
    expect(c.parts.flatMap(words)).toEqual(words(bold));
  });

  it('длинный переоткрытый тег перед остатком в один знак сбрасывается: часть не выходит за потолок (четвёртая проверка 11.12)', () => {
    // Остаток в один знак проходил проверку «влезает» (`> max(1, …)`), место
    // части зажималось до одного знака, и часть выходила тегом в 5000 знаков
    // плюс этот знак.
    const tagRun = (lead: string) => `${'слово '.repeat(10)}${lead}<a href="https://e.x/${'u'.repeat(5000)}">y`;
    for (const [src, limit] of [
      [tagRun('</b>'), 4096], [tagRun('<b>z</b><i>'), 4096], [tagRun('</b>'), 4000], [tagRun('</b>'), 100],
    ] as const) {
      const r = split(src, limit, 5);
      for (const p of r.parts) {
        expect(p.length, `${limit}: ${r.parts.map((x) => x.length).join(',')}`).toBeLessThanOrEqual(limit);
        expect(telegramHtmlIssue(p)).toBeNull();
      }
      expect(r.droppedChars).toBe(0);
      expect(r.parts.map(seen).join('')).toBe(seen(src));
    }
  });

  it('остаток, который влезает в место части, не теряет адрес ссылки: закрывающий не считается дважды (четвёртая проверка 11.12)', () => {
    // Проверка «остаток не влезает» вычитала из места закрывающий переоткрытого
    // тега, хотя запас части его уже покрывает, а в остатке он стоит свой.
    // Последняя часть, которая влезала с адресом, теряла его.
    const open = `<a href="https://news.example.org/rss/articles/${'C'.repeat(2100)}">`;
    let checked = 0;
    for (const closed of [true, false]) {
      for (let n = 3750; n <= 3775; n++) {
        const text = 'слово '.repeat(1000).slice(0, n).replace(/\s+$/, '');
        const src = closed ? `${open}${text}</a>` : `${open}${text}`;
        const r = split(src, 4096);
        for (const p of r.parts) {
          expect(p.length).toBeLessThanOrEqual(4096);
          expect(telegramHtmlIssue(p)).toBeNull();
        }
        expect(r.parts.map(seen).join('')).toBe(seen(src));
        if (r.parts.length !== 2) continue;
        // Остаток второй части в исходнике — её текст и закрывающий `</a>`,
        // если он есть. Влезает он в место за переоткрытой ссылкой (запас
        // части — 64 знака) — адрес в части остаётся.
        const rest = r.parts[1].replace(/<[^>]+>/g, '').length + (closed ? 4 : 0);
        if (open.length + rest <= 4096 - 64) {
          checked++;
          expect(r.parts[1].startsWith(open), `${closed} ${n}: ${r.parts.map((x) => x.length).join(',')}`).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('длинный ряд тегов без текста: текст доходит, часть в пределе, работа линейная (третья проверка 11.12)', () => {
    // Проход без новой части (разворот тега, кусок из одних тегов) стоил
    // работы по всему тексту: 13 тыс. незакрытых `<b>` разбивались 9 секунд,
    // а часть с ними выходила в 9 тыс. знаков.
    const visible = (p: string) => p.replace(/<[^>]+>/g, '').replace(/…/g, '');
    const words = (s: string) => visible(s).split(/\s+/).filter(Boolean);
    const cases: Array<[string, number]> = [
      ['<b>'.repeat(13_333) + ' текст выпуска', 4096],
      ['<b></b>'.repeat(14_285) + ' текст выпуска', 4096],
      ['</b>'.repeat(25_000) + ' текст выпуска', 4096],
      [('<i>' + '</b>'.repeat(50) + '<b>').repeat(1500) + ' текст выпуска', 4096],
      ['<b>'.repeat(10_000) + ' текст', 50],
      ['</b>'.repeat(10_000) + ' текст', 50],
      ['<b></b>'.repeat(5_000) + ' текст', 50],
    ];
    const t0 = performance.now();
    for (const [src, limit] of cases) {
      const r = split(src, limit, 5);
      const label = `${src.slice(0, 12)}… ${src.length}/${limit}`;
      expect(r.droppedChars, label).toBe(0);
      // При пределе 50 в части один знак — слова рвутся, сверяются знаки.
      expect(r.parts.flatMap(words).join(''), label).toBe(words(src).join(''));
      for (const p of r.parts) {
        expect(telegramHtmlIssue(p), label).toBeNull();
        expect(p.length, label).toBeLessThanOrEqual(Math.max(limit, 64));
      }
    }
    // Квадратичная разбивка тратила на эти входы десятки секунд.
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('те же входы с мерой Telegram: целое по видимому тексту не ведёт в квадратичную проверку разметки (проверка 11.12)', () => {
    // Видимого текста у ряда пустых тегов почти нет, и целое «влезает» при
    // любой сырой длине — проверка разметки тогда идёт по всему входу. Поиск
    // голого «<» перебирал теги на каждый «<»: 80 тыс. пустых `<b></b>`
    // разбирались полминуты.
    const cases: Array<[string, number]> = [
      ['<b>'.repeat(13_333) + ' текст выпуска', 4096],
      ['<b></b>'.repeat(80_000) + ' текст выпуска', 4096],
      ['</b>'.repeat(25_000) + ' текст выпуска', 4096],
      [('<i>' + '</b>'.repeat(50) + '<b>').repeat(1500) + ' текст выпуска', 4096],
      ['<b>'.repeat(10_000) + ' текст', 50],
      ['<b></b>'.repeat(20_000) + ' текст', 50],
    ];
    const t0 = performance.now();
    for (const [src, limit] of cases) {
      const r = splitTelegramHtmlReport(src, limit, 5);
      const label = `${src.slice(0, 12)}… ${src.length}/${limit}`;
      expect(r.droppedChars, label).toBe(0);
      expect(seen(r.parts.join('')), label).toBe(seen(src));
      for (const p of r.parts) {
        expect(telegramHtmlIssue(p), label).toBeNull();
        expect(telegramVisibleLength(p), label).toBeLessThanOrEqual(Math.max(limit, 64));
      }
    }
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('место под текст в один знак: сущность и эмодзи уходят в часть целиком', () => {
    // Потолок 50 меньше запаса частей (64): места под текст — один знак.
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (const unit of ['&amp;', '&#8212;', '🌋']) {
      const src = `а${unit.repeat(30)}`;
      const r = split(src, 50, 100);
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
      const r = split(src, 80, 100);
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
      const r = split(src, 4096);
      expect(r.droppedChars, head).toBe(0);
      for (const p of r.parts) {
        expect(lone.test(p), `${head}: ${JSON.stringify(p.slice(-12))}`).toBe(false);
        expect(telegramHtmlIssue(p)).toBeNull();
      }
      expect(r.parts.join('').split('🌋').length - 1, head).toBe(2500);
    }
  });

  it('текст длиннее потолка частей — остаток ОБЪЯВЛЯЕТСЯ числом, а не гасится', () => {
    const r = split(words(20000), 300, 2);
    expect(r.parts).toHaveLength(2);
    // «Не поместилось» обязано быть состоянием, а не тишиной (§4.0).
    expect(r.droppedChars).toBeGreaterThan(0);
    expect(r.parts[1]).toContain('…');
  });

  it('последняя часть, за которой одни теги, — без «…» и без остатка (ревью 11.12)', () => {
    // Ссылка без подписи в конце длиннее части: в слияние не входит. Текст
    // доставлен весь, и потолок частей результата не меняет.
    for (const tail of [
      ` <a href="https://example.org/${'x'.repeat(300)}"></a>`,
      ` ${'<b></b>'.repeat(60)}`,
    ]) {
      const src = `${words(30)}${tail}`;
      const atCap = splitTelegramHtmlReport(src, 200, 2);
      expect(atCap).toEqual(splitTelegramHtmlReport(src, 200, 5));
      expect(atCap.droppedChars).toBe(0);
      expect(atCap.parts.join('')).not.toContain('…');
      expect(seen(atCap.parts.join(''))).toBe(seen(words(30)));
    }
    // Текст за срезом остался — «…» и остаток по-прежнему объявлены.
    const cut = splitTelegramHtmlReport(`${words(60)} <a href="https://example.org/${'x'.repeat(300)}"></a>`, 200, 2);
    expect(cut.droppedChars).toBeGreaterThan(0);
    expect(cut.parts[1]).toContain('…');
  });

  it('потолок частей задан и разумен — двадцать сообщений подряд это флуд, а не доставка', () => {
    expect(TELEGRAM_MAX_PARTS).toBeGreaterThan(1);
    expect(TELEGRAM_MAX_PARTS).toBeLessThanOrEqual(10);
  });
});

describe('целый текст меряется мерой адресата (11.12)', () => {
  // Выпуск из 12 новостей, у каждой ссылка с адресом в 300 знаков. Видимого
  // текста меньше 4096, сырого HTML — больше: Bot API считает предел видимым
  // текстом («characters after entities parsing»), и такой выпуск уходит
  // одним сообщением, а не дробится на части по сырой длине.
  const news = Array.from({ length: 12 }, (_, i) =>
    `<b>${i + 1}.</b> <a href="https://e.x/${String(i).padStart(2, '0')}${'u'.repeat(300)}">Новость номер ${i + 1}</a> — ${'текст новости '.repeat(16).trim()}`,
  ).join('\n\n');
  const V = telegramVisibleLength;

  it('видимый текст в пределе, сырой — нет: Telegram получает одну часть, как есть', () => {
    expect(news.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    expect(V(news)).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(splitTelegramHtmlReport(news)).toEqual({ parts: [news], droppedChars: 0 });
  });

  it('сломанная разметка целиком не уходит: части чинятся и каждая в пределе', () => {
    const broken = `<b>${news}`;
    const r = splitTelegramHtmlReport(broken);
    expect(r.parts.length).toBeGreaterThan(1);
    for (const p of r.parts) {
      expect(p.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(telegramHtmlIssue(p)).toBeNull();
    }
    expect(seen(r.parts.join(''))).toBe(seen(broken));
  });

  it('видимый текст сверх предела — части, каждая в пределе обеими мерами', () => {
    const long = `${news}\n\n${news}`;
    expect(V(long)).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    const r = splitTelegramHtmlReport(long);
    expect(r.parts.length).toBeGreaterThan(1);
    expect(r.droppedChars).toBe(0);
    for (const p of r.parts) {
      expect(p.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(V(p)).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(telegramHtmlIssue(p)).toBeNull();
    }
    expect(seen(r.parts.join(''))).toBe(seen(long));
  });

  it('текст из одних тегов длиннее предела частей не даёт: Bot API не примет сообщение без текста (вторая проверка 11.12)', () => {
    for (const empty of [
      '<b></b>\n'.repeat(700),
      Array.from({ length: 300 }, (_, i) => `<a href="https://e.x/${i}"></a>`).join(' '),
      // Сущностей меньше сотни: пустой текст отсекается своим правилом.
      Array.from({ length: 30 }, (_, i) => `<a href="https://e.x/${'u'.repeat(200)}-${i}"></a>`).join(' '),
    ]) {
      expect(empty.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
      expect(splitTelegramHtmlReport(empty)).toEqual({ parts: [], droppedChars: 0 });
    }
  });

  it('больше сотни сущностей одним сообщением не уходит: части, как до 11.12 (вторая проверка 11.12)', () => {
    // Telegram применяет около сотни сущностей на сообщение; хвост ссылок
    // дошёл бы словами без адресов. Видимого текста здесь мало, сырого — больше
    // предела: без правила это ушло бы одним сообщением.
    const links = (n: number) => Array.from({ length: n }, (_, i) =>
      `<a href="https://vedarai.ru/places/${'p'.repeat(40)}-${i}">м${i}</a>`).join(' · ');
    const many = links(150);
    expect(many.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    expect(V(many)).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    const r = splitTelegramHtmlReport(many);
    expect(r.parts.length).toBeGreaterThan(1);
    expect(r.droppedChars).toBe(0);
    for (const p of r.parts) {
      expect(p.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect((p.match(/<a /g) ?? []).length).toBeLessThanOrEqual(100);
    }
    const sent = r.parts.join(' ');
    for (const i of [0, 99, 100, 149]) expect(sent).toContain(`-${i}">м${i}</a>`);
    // Сотня — ещё одно сообщение: видимая мера своё выигрывает.
    const hundred = links(100);
    expect(hundred.length).toBeGreaterThan(TELEGRAM_TEXT_LIMIT);
    expect(splitTelegramHtmlReport(hundred)).toEqual({ parts: [hundred], droppedChars: 0 });
  });

  it('MAX меряется сырой длиной: как MAX считает предел, не проверено, и тот же выпуск режется на части', () => {
    expect(V(news)).toBeLessThanOrEqual(MAX_TEXT_LIMIT);
    const r = splitMaxText(news);
    expect(r.parts.length).toBeGreaterThan(1);
    for (const p of r.parts) expect(p.length).toBeLessThanOrEqual(MAX_TEXT_LIMIT);
    expect(seen(r.parts.join(''))).toBe(seen(news));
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
