// @vitest-environment node
/**
 * Сообщение очереди заявок без адресата (lib/leads/followup-notice) на
 * свободном вводе публичной формы — проверка 11.12.
 *
 * `source_data` заявки пишет кто угодно и какой угодно длины, а сообщение о
 * заявке собирается из него. Здесь судится вызовом, что сообщение:
 *  - собирается из значений любой формы и не длиннее предела мессенджера;
 *  - не отдаёт маске строку длиннее своего предела: маска на длинной латинице
 *    и цифрах квадратична (значение в 80 000 знаков — 19 секунд процессора);
 *  - не показывает компании больше, чем карточка не взятой заявки в кабинете
 *    (`hideUnclaimedContact`): та же маска на каждое значение и те же убранные
 *    ключи с именами.
 * Маска подменена обёрткой над настоящей: она считает, что ей дали, и
 * исполняет настоящее правило.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const maskInputs: number[] = [];
vi.mock('@/lib/security/pii-redact', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/security/pii-redact')>();
  return {
    ...actual,
    redactChatPD: (text: string | null | undefined, names?: ReadonlyArray<string | null | undefined>) => {
      maskInputs.push(text?.length ?? 0);
      return actual.redactChatPD(text, names);
    },
  };
});

import { NOTICE_CUT_LINE, adminEscalationAlert, operatorQueueNotice } from '@/lib/leads/followup-notice';
import { CONTACT_HIDDEN_NOTE, hideUnclaimedContact } from '@/lib/leads/unclaimed-contact';
import { redactChatPD } from '@/lib/security/pii-redact';
import { tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';
import { planLeadLines, type PlanForLead } from '@/lib/planner/plan-for-lead';
import { TELEGRAM_TEXT_LIMIT } from '@/lib/notifications/telegram-html';

beforeEach(() => { maskInputs.length = 0; });

const CABINET = 'https://vedarai.ru/hub/operator/leads/l-1';
const OWNER = { kind: 'owner', partnerId: 'P-OWN', claimUnowned: true } as const;
const NAME = 'Мария Соколова';
const PHONE = '+79140001122';
const lead = (source_data: unknown) => ({ id: 'l-1', name: NAME, phone: PHONE, source_data });

/** Все три текста очереди по одной заявке: компании, менеджеру в MAX, менеджеру в Telegram. */
function texts(source_data: unknown): { operator: string; text: string; stub: string } {
  const alert = adminEscalationAlert(lead(source_data), 'no_operators', { notified: 2, sentUnconfirmed: 0, undelivered: 1 }, CABINET);
  return { operator: operatorQueueNotice(lead(source_data)), text: String(alert.text), stub: String(alert.stub) };
}

/** Одинокая половина суррогатной пары: такой текст мессенджер не принимает. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** План из планировщика: как его пишет форма /planner. */
const PLAN = {
  v: 1, party: { adults: 2, children: [6] }, budget_tier: 'comfort', trip_origin: 'pkc',
  arrival: '2027-07-10', departure: '2027-07-12',
  days: [
    { day: 1, date: '2027-07-10', type: 'activity', title: 'Авачинский вулкан', zone: 'avacha',
      tour: { id: '12', operator: 'Оператор Первый', price: 13000, unit: 'person' } },
    { day: 2, date: '2027-07-11', type: 'activity', title: 'Халактырский пляж', zone: 'avacha' },
  ],
  estimate: { people: 3, total: [39000, 39000], per_person: [13000, 13000], from_tours: [39000, 39000], lines: [], unpriced: [] },
  lodging: [{
    accommodation_id: 'a1', name: 'Гостевой дом Кутха', zone: 'avacha',
    check_in: '2027-07-10', check_out: '2027-07-12', nights: 2, price_note: 'цену на группу назовёт хозяин',
  }],
};
const PLANNER_SOURCE = {
  source: 'trip_planner', interests: ['volcano', 'ocean'], arrival: '2027-07-10', departure: '2027-07-12', trip_days: 3,
  party: { adults: 2, children: [6] }, wishes: { seasickness: true }, plan: PLAN,
};

describe('значения любой формы сообщение не роняют', () => {
  const KEYS = ['interests', 'group_over_seats', 'participants', 'date', 'arrival', 'departure', 'date_from', 'date_to', 'trip_days', 'party', 'wishes', 'plan'];
  const deep = (n: number): unknown => (n === 0 ? 'дно' : { next: deep(n - 1), list: [deep(Math.min(n - 1, 2))] });
  const VALUES: unknown[] = [
    'строка', 5, -1, 1.5, true, false, null, [], {}, [null, 5, 'x', {}, []], { a: { b: { c: 'd' } } },
    'x'.repeat(5000), Array.from({ length: 2000 }, (_, i) => `v${i}`), deep(40),
    { v: 1, party: 'вдвоём', days: 'три', estimate: 5 },
    { v: 1, party: { adults: 'два', children: 'нет' }, days: [null, 5, 'x', {}], estimate: { from_tours: 'x', unpriced: 5 }, lodging: 'x', transfers: 7 },
    { adults: 2, children: [null, 'шесть', 6] },
  ];

  it('ни одно сочетание ключа и значения не бросает исключение; текст не длиннее предела мессенджера', () => {
    let built = 0;
    for (const key of KEYS) {
      for (const value of VALUES) {
        const sd = { ...PLANNER_SOURCE, [key]: value };
        const t = texts(sd);
        for (const body of [t.operator, t.text, t.stub]) {
          expect(typeof body).toBe('string');
          expect(body.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
          expect(LONE_SURROGATE.test(body)).toBe(false);
        }
        built += 1;
      }
    }
    expect(built).toBe(KEYS.length * VALUES.length);
  });

  it.each([null, undefined, 'строка', 5, [], [PLANNER_SOURCE]])('`source_data` не объектом (%j) — сообщение без строк заявки, а не исключение', (sd) => {
    const t = texts(sd);
    expect(t.operator.split('\n')).toEqual([
      '<b>Заявка ждёт ответа — её пока никто не взял</b>', '',
      'Заявку видят и другие компании на Ведаре.', CONTACT_HIDDEN_NOTE,
    ]);
    expect(t.text).toContain(`<b>Имя:</b> ${NAME}`);
    expect(t.stub).toContain('Заявка <code>l-1</code>.');
  });
});

describe('длина сообщения и цена маски', () => {
  /** Заявка, где каждое читаемое поле — на десятки тысяч знаков, а дней в плане сотни. */
  const huge = (ch: string) => ({
    interests: Array.from({ length: 300 }, () => ch.repeat(80_000 / 300)),
    group_over_seats: true, participants: 14, date: ch.repeat(20_000),
    arrival: '2027-07-10', departure: '2027-07-12',
    plan: {
      ...PLAN,
      days: Array.from({ length: 400 }, (_, i) => ({
        day: i + 1, date: '2027-07-10', type: 'activity', title: ch.repeat(10_000), zone: 'avacha',
        tour: { id: String(i), operator: ch.repeat(10_000), price: 13000, unit: 'person' },
      })),
      lodging: Array.from({ length: 200 }, () => ({ ...PLAN.lodging[0], name: ch.repeat(10_000), price_note: ch.repeat(10_000) })),
    },
  });

  it.each([
    ['латиница', 'a'], ['цифры', '7'], ['амперсанды', '&'], ['угловые скобки', '<'], ['кириллица', 'я'],
  ])('значения на десятки тысяч знаков (%s): текст в пределе, хвост заменён строкой про кабинет', (_label, ch) => {
    const t = texts(huge(ch));
    for (const body of [t.operator, t.text, t.stub]) {
      expect(body.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(body).toContain(NOTICE_CUT_LINE);
    }
    // Хвост сообщения компании на месте: что заявку видят другие и что контакты — после взятия.
    expect(t.operator.split('\n').slice(-2)).toEqual(['Заявку видят и другие компании на Ведаре.', CONTACT_HIDDEN_NOTE]);
    // Менеджеру — имя, телефон и номер заявки не вытеснены строками заявки.
    expect(t.text).toContain(`<b>Телефон:</b> ${PHONE}`);
    expect(t.text.endsWith('<code>l-1</code>')).toBe(true);
  });

  it('маска не получает строку длиннее 240 знаков с многоточием, и значений на маску — не больше предела', () => {
    texts(huge('a'));
    expect(maskInputs.length).toBeGreaterThan(0);
    expect(Math.max(...maskInputs)).toBeLessThanOrEqual(241);
    // Три текста по заявке: значений на каждый — не больше 3000, строк — не больше 14.
    expect(maskInputs.length).toBeLessThanOrEqual(3 * (3000 + 14));
  });

  it('обычная заявка из планировщика не обрезается', () => {
    const t = texts(PLANNER_SOURCE);
    for (const body of [t.operator, t.text, t.stub]) expect(body).not.toContain(NOTICE_CUT_LINE);
    expect(t.operator).toContain('Даты: 10.07.2027 — 12.07.2027 (3 дн.)');
    expect(t.operator).toContain('День 1 (10.07): «Авачинский вулкан» (ID12), Оператор Первый');
  });

  it('строк поездки больше двенадцати — сообщение говорит, что остальное в кабинете, а не обрывает план молча', () => {
    const days = Array.from({ length: 14 }, (_, i) => ({ ...PLAN.days[1], day: i + 1, date: `2027-07-${String(10 + i).padStart(2, '0')}` }));
    const t = texts({ ...PLANNER_SOURCE, plan: { ...PLAN, days } });
    for (const body of [t.operator, t.stub, t.text]) {
      const lines = body.split('\n');
      // Двенадцать строк поездки: даты, пожелания, группа, цены — и восемь дней из четырнадцати.
      expect(lines.filter((l) => /^День \d+/.test(l))).toHaveLength(8);
      expect(lines).toContain(NOTICE_CUT_LINE);
      expect(lines.filter((l) => l === NOTICE_CUT_LINE)).toHaveLength(1);
      // Строка стоит сразу за последней вошедшей строкой плана.
      expect(lines[lines.indexOf(NOTICE_CUT_LINE) - 1]).toMatch(/^День 8 /);
    }
  });

  it('длинное значение обрезается с многоточием, а не пропадает', () => {
    const t = texts({ interests: ['вулканы ' + 'и ещё '.repeat(100)] });
    const line = t.operator.split('\n').find((l) => l.startsWith('<b>Интересы:</b>'))!;
    expect(line.startsWith('<b>Интересы:</b> вулканы и ещё')).toBe(true);
    expect(line.endsWith('…')).toBe(true);
    expect(line.length).toBeLessThanOrEqual('<b>Интересы:</b> '.length + 201);
  });

  it('обрезка не оставляет половину суррогатной пары — ни в значении, ни в строке', () => {
    for (let pad = 190; pad <= 245; pad++) {
      const t = texts({ interests: ['я'.repeat(pad) + '😀😀😀', 'вулканы'] });
      for (const body of [t.operator, t.text, t.stub]) expect(LONE_SURROGATE.test(body)).toBe(false);
    }
    // Имя и телефон в сообщении менеджеру — тоже укороченные и целые.
    const alert = adminEscalationAlert(
      { id: 'l-1', name: 'я'.repeat(199) + '😀', phone: '7'.repeat(5000), source_data: null },
      'no_operators', { notified: 0, sentUnconfirmed: 0, undelivered: 0 }, CABINET,
    );
    expect(LONE_SURROGATE.test(String(alert.text))).toBe(false);
    expect(String(alert.text).length).toBeLessThan(1200);
  });
});

describe('счёт получивших менеджеру — только числом очереди', () => {
  it.each([
    ['телефон', 79991112233], ['дробное', 2.5], ['отрицательное', -3], ['NaN', Number.NaN], ['строка', '3' as unknown as number],
  ])('%s вместо числа не печатается как записано', (_label, bad) => {
    const alert = adminEscalationAlert(lead(null), 'no_operators', { notified: bad, sentUnconfirmed: bad, undelivered: bad }, CABINET);
    for (const body of [String(alert.text), String(alert.stub)]) {
      expect(body).not.toMatch(/получили компаний|Не дошло компаниям|79991112233|2\.5|NaN/);
      expect(body).toContain('Компаний с подключённым чатом для этой заявки не нашлось.');
    }
  });
});

describe('сообщение компании не показывает больше, чем карточка не взятой заявки', () => {
  /** То, что человек вписал в свободные поля: имена и контакты, которые карточка прячет. */
  const HOSTILE = {
    source: 'trip_planner',
    // Имя по концу текста: правило маски видит его, только пока за значением ничего не стоит.
    interests: ['вулканы. Спасибо, Ольга', 'рыбалка', 'звоните +7 914 555-66-77'],
    contact_name: 'Пётр Секретов',
    arrival: '2027-07-10', departure: '2027-07-12', trip_days: 3,
    party: { adults: 2, children: [6] },
    wishes: { seasickness: true },
    plan: {
      ...PLAN,
      days: [
        { ...PLAN.days[0], title: 'Авачинский вулкан. С уважением, Зинаида' },
        { ...PLAN.days[1], title: 'Пляж, пишите lena@example.com' },
      ],
      lodging: [{ ...PLAN.lodging[0], name: 'Дом Тамары Ивановны' }],
    },
  };
  const SECRETS = ['Ольга', 'Зинаида', 'Тамары', 'Ивановны', 'Секретов', '555-66-77', 'lena@example.com', 'Мария', 'Соколова', '9140001122'];

  /** Строки поездки, которые рисует карточка кабинета у не взятой заявки (`LeadTripFacts`). */
  function cardLines(source_data: unknown): string[] {
    const row = hideUnclaimedContact(OWNER, { operator_id: null, name: NAME, phone: PHONE, source_data });
    return tripRequestLines(tripFactsOf(row.source_data));
  }

  it('то, чего нет в карточке, нет и в сообщении компании и в заглушке менеджеру', () => {
    const row = hideUnclaimedContact(OWNER, { operator_id: null, name: NAME, phone: PHONE, source_data: HOSTILE });
    const card = JSON.stringify(row) + cardLines(HOSTILE).join('\n');
    // Сама карточка эти значения прячет — иначе сверять не с чем.
    for (const secret of SECRETS) expect(card, `карточка показывает «${secret}»`).not.toContain(secret);
    const t = texts(HOSTILE);
    for (const secret of SECRETS) {
      expect(t.operator, `компании ушло «${secret}»`).not.toContain(secret);
      expect(t.stub, `в заглушку Telegram ушло «${secret}»`).not.toContain(secret);
    }
    // А то, что просят, в сообщении есть.
    expect(t.operator).toContain('вулканы');
    expect(t.operator).toContain('рыбалка');
    expect(t.operator).toContain('Жильё: 10.07–12.07 (2 ночи), цену на группу назовёт хозяин');
  });

  it('контакт на границе обрезки не проходит обрубком: телефон, почта и фамилия у двухсотого знака', () => {
    // Значение обрезается до маски. Срез, разрезавший телефон пополам,
    // оставлял «+7 914 123-45-…» — обрубок маска не узнаёт, а карточка, где
    // значение маскируется целиком, показывает «[телефон]» (ревью 11.12).
    const pad = (n: number) => 'Хотим на вулкан и к океану, '.repeat(10).slice(0, n);
    const cases: Array<[string, string, RegExp]> = [
      ['телефон', ' +7 914 123-45-67', /914|123|45-/],
      ['телефон в скобках', ' 8 (914) 123-45-67', /914|123|45-/],
      ['номер сплошь', ' 89141234567', /891|914/],
      ['почта', ' ivan.petrov@example.com', /ivan|petrov|example/],
      ['имя из заявки', ` ${NAME}`, /Мари|Соко/],
    ];
    for (const [label, contact, leak] of cases) {
      // Граница среза проходит по контакту в каждом его знаке.
      for (let at = 200 - contact.length - 2; at <= 201; at++) {
        const value = pad(at) + contact;
        const sd = {
          interests: [value],
          plan: { ...PLAN, days: [{ ...PLAN.days[0], title: value }, PLAN.days[1]] },
        };
        const t = texts(sd);
        for (const [where, body] of [['компании', t.operator], ['в заглушку Telegram', t.stub]] as const) {
          expect(body, `${label}, срез у ${at}: ${where}`).not.toMatch(leak);
        }
        // Карточка не взятой заявки контакт тоже прячет — сверка не пустая.
        const card = JSON.stringify(hideUnclaimedContact(OWNER, { operator_id: null, name: NAME, phone: PHONE, source_data: sd }).source_data);
        expect(card, `${label}, карточка у ${at}`).not.toMatch(leak);
      }
    }
    // Короткое значение обрезка не трогает: маска видит контакт целиком.
    expect(texts({ interests: [pad(20) + ' +7 914 123-45-67'] }).operator).toContain('[телефон]');
  });

  it('номер с невидимым знаком внутри компания до взятия заявки не видит (ревью #4495)', () => {
    const { operator, stub } = texts({ interests: ['+7 914\u202E123-45-67', 'iv\u200Ban@example.ru'], dates_text: 'в июле, +7 914\u0007123-45-67' });
    for (const body of [operator, stub]) {
      expect(body).not.toMatch(/123-45-67|example\.ru/);
      expect(body).toContain('[телефон]');
    }
  });

  it('короткое имя на границе строки не проходит обрубком: его прячет маска значения, до сборки строки', () => {
    // Строка сообщения режется на пределе длины уже после маски значений.
    // Второй слой — маска готовой строки — разрезанное имя не узнаёт, а части
    // короче трёх знаков не прячет вовсе (ревью 11.12).
    const SHORT = 'Ян Ли';
    const pad = (n: number) => 'Хотим на вулкан и к океану, '.repeat(10).slice(0, n);
    for (let at = 0; at <= 120; at++) {
      const sd = { interests: [pad(150), `${pad(at)} ${SHORT} вечером`] };
      const short = { id: 'l-1', name: SHORT, phone: PHONE, source_data: sd };
      const operator = operatorQueueNotice(short);
      const stub = String(adminEscalationAlert(short, 'no_operators', { notified: 0, sentUnconfirmed: 0, undelivered: 0 }, CABINET).stub);
      for (const [where, body] of [['компании', operator], ['в заглушку Telegram', stub]] as const) {
        expect(body, `${where}, имя с ${at}`).not.toMatch(/Ян|Ли/);
      }
    }
  });

  it('имя и телефон в сообщении менеджеру — текстом, а не разметкой: MAX читает его как HTML', () => {
    const alert = adminEscalationAlert(
      { id: 'l-1', name: '<b>Анна</b> & <a href="x">', phone: '+7 <i>914</i>', source_data: null },
      'no_operators', { notified: 0, sentUnconfirmed: 0, undelivered: 0 }, CABINET,
    );
    expect(alert.text).toContain('<b>Имя:</b> &lt;b&gt;Анна&lt;/b&gt; &amp; &lt;a href=');
    expect(alert.text).toContain('<b>Телефон:</b> +7 &lt;i&gt;914&lt;/i&gt;');
    expect(alert.text).not.toMatch(/<b>Анна|<a href|<i>914/);
  });

  it.each([
    ['заявка из планировщика', PLANNER_SOURCE],
    ['имена и контакты в свободных полях', HOSTILE],
  ])('строки поездки в сообщении — те же, что рисует карточка (%s)', (_label, sd) => {
    const card = cardLines(sd);
    expect(card.length).toBeGreaterThan(3);
    expect(card.length).toBeLessThanOrEqual(12);
    // Вторым слоем сообщение пропускает готовую строку сквозь ту же маску.
    const allowed = card.map((line) => redactChatPD(line, [NAME]));
    for (const body of [operatorQueueNotice(lead(sd)), String(adminEscalationAlert(lead(sd), 'no_operators', { notified: 0, sentUnconfirmed: 0, undelivered: 0 }, CABINET).stub)]) {
      const tripLines = body.split('\n').map(unescape)
        .filter((line) => /^(Даты|Группа|Пожелания из анкеты|Цены туров|Цен туров|День \d+|Жильё|Трансфер|План):?/.test(line));
      expect(tripLines).toEqual(allowed);
    }
  });

  it('менеджеру в MAX заявка уходит как записана: он отвечает человеку сам', () => {
    const t = texts(HOSTILE);
    expect(t.text).toContain('вулканы. Спасибо, Ольга');
    expect(t.text).toContain('Жильё: «Дом Тамары Ивановны», 10.07–12.07');
    expect(t.text).toContain(`<b>Имя:</b> ${NAME}`);
  });
});

describe('жильё в плане без названия', () => {
  const plan = (name: unknown): PlanForLead => ({ ...PLAN, lodging: [{ ...PLAN.lodging[0], name }] }) as unknown as PlanForLead;
  const lodgingLine = (name: unknown) => planLeadLines(plan(name)).find((l) => l.startsWith('Жильё'))!;

  it('название есть — в кавычках, как раньше', () => {
    expect(lodgingLine('Гостевой дом Кутха')).toBe('Жильё: «Гостевой дом Кутха», 10.07–12.07 (2 ночи), цену на группу назовёт хозяин');
  });

  it.each([undefined, null, '', '   ', 5, {}])('названия нет (%j) — строка без кавычек и без «undefined»', (name) => {
    expect(lodgingLine(name)).toBe('Жильё: 10.07–12.07 (2 ночи), цену на группу назовёт хозяин');
  });

  it('карточка не взятой заявки: маска убирает ключ `name`, а строка жилья остаётся читаемой', () => {
    const row = hideUnclaimedContact(OWNER, { operator_id: null, name: NAME, phone: PHONE, source_data: PLANNER_SOURCE });
    const lines = tripRequestLines(tripFactsOf(row.source_data));
    expect(lines.join('\n')).not.toMatch(/undefined|«»/);
    expect(lines).toContain('Жильё: 10.07–12.07 (2 ночи), цену на группу назовёт хозяин');
  });
});
