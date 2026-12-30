// @vitest-environment node
/**
 * Наблюдение за Telegram-каналами партнёров: правила (слово владельца 25.12
 * «дать задание кто у нас отслеживает партнеров», #4580).
 *
 * Повод: 25.12 «Местечко Камчатка» объявило в канале набор на два облёта по
 * 60 000 ₽, у нас один из туров стоял по 55 000 ₽, а наблюдение читало только
 * сайты. Здесь — что считается постом про туры, три исхода чтения и слова
 * владельцу и в задачу. Прогон на настоящей базе —
 * tests/integration/partner-site-watch.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  BASELINE_FRESH_HOURS, CHANNEL_FOOTER, channelBaselineMessage, channelEvent, channelIssues, channelOwnerMessages,
  channelRef, hasSignal, judgePost, postSignals, postTextHash,
  type ChannelReport, type LoudPost,
} from '@/lib/partners/channel-watch';
import { partnerIssueMarker } from '@/lib/partners/site-watch';

const TOURS = [
  'Облёт Корякского и Авачинского с Налычевскими источниками',
  'Облёт вулканов Вилючинский, Мутновский и Горелый',
  'Морская прогулка в бухту Русская',
];
// Пересказ объявления 25.12 своими словами: суть та же — два облёта, цена, даты.
const AD = 'Набираем группы на январские праздники!\nВертолётный облёт Корякского и Авачинского вулканов с купанием в Налычево — 60 000 ₽ с человека.\n'
  + 'Облёт Вилючинского, Мутновского и Горелого — 60 000 ₽.\nВ стоимость входит трансфер, питание, разрешение, гид. Вылеты 3 и 5 января.';

describe('адрес канала из карточки партнёра', () => {
  it('полная ссылка, без схемы, с «s/», собака — имя канала', () => {
    expect(channelRef('https://t.me/mestechko_kamchatka')).toEqual({ name: 'mestechko_kamchatka' });
    expect(channelRef('t.me/KamFishing_41')).toEqual({ name: 'KamFishing_41' });
    expect(channelRef('https://t.me/s/virtustur?before=10')).toEqual({ name: 'virtustur' });
    expect(channelRef('@laguna_expedition')).toEqual({ name: 'laguna_expedition' });
    expect(channelRef('https://t.me/virtustur/123')).toEqual({ name: 'virtustur' });
  });
  it('ссылка-приглашение — закрытый канал: не читается и названа', () => {
    expect(channelRef('https://t.me/+GCy5EVOotCE1NDMy')).toEqual({ skip: 'private' });
    expect(channelRef('https://t.me/joinchat/AAAAAE')).toEqual({ skip: 'private' });
  });
  it('пусто — записи нет; мусор — «не разбирается», а не имя', () => {
    expect(channelRef('')).toBeNull();
    expect(channelRef(null)).toBeNull();
    expect(channelRef('наш канал в телеграме')).toEqual({ skip: 'unreadable' });
    expect(channelRef('https://vk.com/club1')).toEqual({ skip: 'unreadable' });
    expect(channelRef('https://t.me/ab')).toEqual({ skip: 'unreadable' });
  });
});

describe('что в посте относится к турам', () => {
  it('объявление 25.12: цена, дата и оба облёта — в падежах поста; морская прогулка не названа', () => {
    const s = postSignals(AD, TOURS);
    expect(s.price).toBe(true);
    expect(s.date).toBe(true);
    expect(s.tours).toEqual(TOURS.slice(0, 2));
  });
  it('цена: рубли знаком и словом, «тыс», «цена 60000»; номер телефона и год ценой не считаются', () => {
    for (const t of ['60 000 ₽', '60000 руб.', 'от 55 тыс', 'Цена: 60000', 'стоимость тура — 45000']) {
      expect(postSignals(t, []).price, t).toBe(true);
    }
    for (const t of ['Звоните +7 914 000-00-00', 'Сезон 2027 открыт', 'Нас уже 1500 подписчиков']) {
      expect(postSignals(t, []).price, t).toBe(false);
    }
  });
  it('дата: день с месяцем и «03.01»; время вылета и «2,5 часа» датой не считаются', () => {
    for (const t of ['вылет 3 января', 'с 2 по 8 января', 'ждём 03.01', '03.01.2027']) {
      expect(postSignals(t, []).date, t).toBe(true);
    }
    for (const t of ['вылет в 10.30', 'сбор за 2,5 часа', 'версия 1.2.3', 'высота 2.741 км']) {
      expect(postSignals(t, []).date, t).toBe(false);
    }
  });
  it('тур не узнаётся по общим словам: «тур на вулканы Камчатки» не называет ни одного', () => {
    expect(postSignals('Лучший тур на вулканы Камчатки, поездка на весь день', TOURS).tours).toEqual([]);
    // Одно отличительное слово из нескольких — мало.
    expect(postSignals('Мутновский сегодня в облаках', TOURS).tours).toEqual([]);
  });
  // Пост «Лагуны» 957 от 30.12 (#4894): по словам назывались два чужих тура.
  const LAG = [
    { title: 'Часовая прогулка на вездеходе Sever Truck', url: 'https://laguna-expedition.ru/tours/38058-chasovaya-progulka' },
    { title: 'Два вулкана (Авачинский перевал) в снегоходной нарте', url: 'https://laguna-expedition.ru/tours/43834-dva-vulkana-avachinskij-pereval' },
    { title: 'Конная прогулка', url: null },
  ];
  const lagPost = (link: string) => `Часовая прогулка в нарте за снегоходом. Взрослый — 4500 ₽.\nПодробности: ${link}`;
  const lag = (link: string) => postSignals(lagPost(link), LAG.map((t) => t.title), LAG);

  it('ссылка на страницу тура, которого у нас нет, — назван адрес, а не похожие по словам туры', () => {
    for (const link of ['laguna-expedition.ru/tours/43835-chasovaya-progulka-v-narte-za-snegokhodom', 'https://www.laguna-expedition.ru/tours/43835-drugie-slova/?utm=tg.']) {
      expect(lag(link), link).toEqual({ price: true, date: false, tours: [], missing: ['https://laguna-expedition.ru/tours/43835'] });
    }
    expect(hasSignal(postSignals('laguna-expedition.ru/tours/43835-x', [], LAG))).toBe(true);
  });
  it('ссылка на наш тур называет его, даже когда слова в адресе на сайте сменились', () => {
    expect(lag('laguna-expedition.ru/tours/38058-novye-slova!')).toEqual({ price: true, date: false, tours: [LAG[0]!.title] });
  });
  it('тур, названный в посте целиком, остаётся и рядом со ссылкой на другой', () => {
    expect(postSignals('Конная прогулка — 6 500 ₽, а ещё laguna-expedition.ru/tours/43835-x', LAG.map((t) => t.title), LAG).tours).toEqual(['Конная прогулка']);
  });
  it('чужой сайт, другой раздел, битая ссылка — не «тура у нас нет»; похожие туры ищутся по словам, как прежде', () => {
    for (const link of ['example.com/tours/43835-x', 'laguna-expedition.ru/aktsii/ekskursiya-nedeli', 'laguna-expedition.ru/blog/12-statya', 'https://', 'http://[/1.2', '03.01/04.01']) {
      expect(lag(link).missing, link).toBeUndefined();
      expect(lag(link).tours, link).toEqual([LAG[0]!.title, LAG[1]!.title].filter((t) => postSignals(lagPost(link), [t]).tours.length > 0));
      expect(lag(link).tours.length, link).toBeGreaterThan(0);
    }
  });
  it('пост без цены, даты и тура сигналов не несёт', () => {
    const s = postSignals('Доброе утро! Сегодня красивый рассвет над океаном.', TOURS);
    expect(hasSignal(s)).toBe(false);
  });
});

describe('судьба поста', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  const signals = postSignals(AD, TOURS);
  const quiet = postSignals('Доброе утро!', TOURS);
  it('новый пост про туры — «new»; без сигналов — «quiet»', () => {
    expect(judgePost({ text: AD, datetime: '2026-12-25T01:00:00+00:00', knownHash: null, baseline: false, now, signals })).toBe('new');
    expect(judgePost({ text: 'Доброе утро!', datetime: '2026-12-25T01:00:00+00:00', knownHash: null, baseline: false, now, signals: quiet })).toBe('quiet');
  });
  it('первое чтение канала: свежий пост судится как новый, давний — точка отсчёта', () => {
    const fresh = new Date(now.getTime() - (BASELINE_FRESH_HOURS - 1) * 3_600_000).toISOString();
    const stale = new Date(now.getTime() - (BASELINE_FRESH_HOURS + 1) * 3_600_000).toISOString();
    expect(judgePost({ text: AD, datetime: fresh, knownHash: null, baseline: true, now, signals })).toBe('new');
    expect(judgePost({ text: AD, datetime: stale, knownHash: null, baseline: true, now, signals })).toBe('old');
    // Дата не разбирается — свежесть не доказана: точка отсчёта, а не новость.
    expect(judgePost({ text: AD, datetime: 'вчера', knownHash: null, baseline: true, now, signals })).toBe('old');
  });
  it('уже виденный пост: тот же текст — ничего; исправленный с ценой — «edited»', () => {
    expect(judgePost({ text: AD, datetime: '2026-12-25T01:00:00+00:00', knownHash: postTextHash(AD), baseline: false, now, signals })).toBeNull();
    expect(judgePost({ text: AD, datetime: '2026-12-25T01:00:00+00:00', knownHash: postTextHash(AD.replace('60 000', '55 000')), baseline: false, now, signals })).toBe('edited');
  });
  it('пост про туры, о котором владельцу не сказано, сообщается снова (ревью #4582)', () => {
    const same = { text: AD, datetime: '2026-12-25T01:00:00+00:00', knownHash: postTextHash(AD), baseline: false, now, signals };
    expect(judgePost({ ...same, pending: 'new' })).toBe('new');
    expect(judgePost({ ...same, pending: 'edited' })).toBe('edited');
    expect(judgePost({ ...same, pending: null })).toBeNull();
  });
});

describe('три исхода чтения канала', () => {
  const ok = { ok: true };
  const bad = { ok: false };
  it('есть посты про туры / таких нет / первое чтение', () => {
    expect(channelEvent({ ok: true, loud: 2, firstOk: false }, ok, ok)).toBe('posts');
    expect(channelEvent({ ok: true, loud: 0, firstOk: false }, ok, ok)).toBe('none');
    expect(channelEvent({ ok: true, loud: 0, firstOk: true }, null, null)).toBe('baseline');
  });
  it('не прочитан: первый раз молча, второй подряд — владельцу, третий — снова молча', () => {
    expect(channelEvent({ ok: false, loud: 0, firstOk: false }, ok, ok)).toBe('failed');
    expect(channelEvent({ ok: false, loud: 0, firstOk: true }, null, null)).toBe('failed');
    expect(channelEvent({ ok: false, loud: 0, firstOk: false }, bad, ok)).toBe('failing');
    expect(channelEvent({ ok: false, loud: 0, firstOk: true }, bad, null)).toBe('failing');
    expect(channelEvent({ ok: false, loud: 0, firstOk: false }, bad, bad)).toBe('failed');
  });
});

const post = (over: Partial<LoudPost> = {}): LoudPost => ({
  url: 'https://t.me/mestechko_kamchatka/321', text: AD, datetime: '2026-12-24T22:00:00+00:00', event: 'new',
  signals: postSignals(AD, TOURS), ...over,
});
const report = (over: Partial<ChannelReport> = {}): ChannelReport => ({
  partnerId: 'p-1', partnerName: 'Местечко Камчатка', channel: 'mestechko_kamchatka', event: 'posts',
  started: false, resumed: false, posts: [post()], failure: null, ...over,
});

describe('сообщение владельцу', () => {
  it('новый пост: партнёр, ссылка, день по Камчатке, что нашлось, туры и текст поста', () => {
    const [m, ...rest] = channelOwnerMessages([report()]);
    expect(rest).toEqual([]);
    expect(m).toContain('Каналы партнёров: постов про туры — 1');
    expect(m).toContain('<b>Местечко Камчатка</b> — новый пост · 25.12');
    expect(m).toContain('https://t.me/mestechko_kamchatka/321');
    expect(m).toContain('в посте: цена, дата');
    expect(m).toContain(`похоже на наши туры: «${TOURS[0]}», «${TOURS[1]}»`);
    expect(m).toContain('60 000 ₽ с человека');
    expect(m).toContain('<blockquote>Набираем группы');
    expect(m.endsWith(CHANNEL_FOOTER)).toBe(true);
    expect(CHANNEL_FOOTER).toContain('туры не правит');
  });
  it('разметка из поста и имени партнёра не исполняется', () => {
    const [m] = channelOwnerMessages([report({ partnerName: 'ООО <b>Х</b>', posts: [post({ text: '<a href="x">60 000 ₽</a>' })] })]);
    expect(m).toContain('ООО &lt;b&gt;Х&lt;/b&gt;');
    expect(m).toContain('&lt;a href=');
  });
  it('канал не читается второй день — названо с причиной; первый отказ и тихий день — молчание', () => {
    const [m] = channelOwnerMessages([report({ event: 'failing', posts: [], failure: 't.me ответил 404' })]);
    expect(m).toContain('канал не читается второй день');
    expect(m).toContain('t.me ответил 404');
    expect(channelOwnerMessages([report({ event: 'failed', posts: [], failure: 'сеть' })])).toEqual([]);
    expect(channelOwnerMessages([report({ event: 'none', posts: [] })])).toEqual([]);
  });
  it('канал вернулся после двух отказов — сказано', () => {
    expect(channelOwnerMessages([report({ event: 'none', posts: [], resumed: true })])[0]).toContain('канал снова читается');
  });
  it('много постов — несколько сообщений, каждое в пределе Telegram; ни один пост не потерян', () => {
    const posts = Array.from({ length: 12 }, (_, i) => post({ url: `https://t.me/mestechko_kamchatka/${400 + i}`, text: `${AD}\n${'подробности '.repeat(60)}` }));
    const messages = channelOwnerMessages([report({ posts })]);
    expect(messages.length).toBeGreaterThan(1);
    for (const m of messages) expect(m.length).toBeLessThanOrEqual(4096);
    for (const p of posts) expect(messages.some((m) => m.includes(p.url))).toBe(true);
  });
  it('пост из одних «&»: обрезка не оставляет половину мнемоника (ревью безопасности #4582)', () => {
    const messages = channelOwnerMessages([report({ posts: [post({ text: `60 000 ₽ ${'&'.repeat(699)}` })] })]);
    for (const m of messages) {
      expect(m.length).toBeLessThanOrEqual(4096);
      expect(m.replace(/&(?:amp|lt|gt|quot|#39);/g, '')).not.toContain('&');
    }
  });
  it('начало наблюдения: каналы списком, закрытый канал назван «не читаю»', () => {
    const closed = [{ partnerId: 'p-9', partnerName: 'Сплав Тест', reason: 'private' as const }];
    const m = channelBaselineMessage([report({ event: 'baseline', started: true, posts: [] })], closed);
    expect(m).toContain('Каналы партнёров: наблюдение начато');
    expect(m).toContain('Местечко Камчатка — t.me/mestechko_kamchatka');
    expect(m).toContain('Сплав Тест — канал записан ссылкой-приглашением');
    // Закрытый канал записали в карточку уже после начала наблюдения — сказано и без новых каналов.
    const late = channelBaselineMessage([], closed);
    expect(late).toContain('есть каналы, которые не читаются');
    expect(late).toContain('Сплав Тест — канал записан ссылкой-приглашением');
    expect(late).not.toContain('наблюдение начато');
    expect(channelBaselineMessage([], [])).toBeNull();
  });
});

describe('задача в GitHub', () => {
  it('партнёр, ссылка на пост и чек-лист — без текста поста', () => {
    const [i, ...rest] = channelIssues([report()], '2026-12-25');
    expect(rest).toEqual([]);
    expect(i.key).toBe('p-1');
    expect(i.title).toBe('Канал партнёра «Местечко Камчатка»: сверить карточки туров');
    expect(i.body.startsWith(partnerIssueMarker('p-1'))).toBe(true);
    expect(i.body).toContain('https://t.me/mestechko_kamchatka/321 — новый; в посте: цена, дата');
    expect(i.body).toContain(`- [ ] Сверить карточки туров партнёра с постом — цена, даты, состав: «${TOURS[0]}», «${TOURS[1]}».`);
    expect(i.body).toContain('Наблюдение туры не правит');
    // Текста поста в публичной задаче нет.
    expect(i.body).not.toContain('60 000');
    expect(i.body).not.toContain('Набираем группы');
  });
  it('пост о туре, которого у нас нет: владельцу и в задаче — его адрес; сверять чужие карточки не просим', () => {
    const signals = { price: true, date: false, tours: [], missing: ['https://laguna-expedition.ru/tours/43835'] };
    const [m] = channelOwnerMessages([report({ posts: [post({ signals })] })]);
    expect(m).toContain('тура по ссылке на витрине Ведара нет: https://laguna-expedition.ru/tours/43835');
    expect(m).not.toContain('похоже на наши туры');
    const [i] = channelIssues([report({ posts: [post({ signals })] })], '2026-12-30');
    expect(i.body).toContain('- [ ] Решить, заводить ли карточку тура: https://laguna-expedition.ru/tours/43835.');
    expect(i.body).not.toContain('Сверить карточки туров партнёра с постом');
    // Рядом пост о нашем туре — сверка остаётся.
    const [both] = channelIssues([report({ posts: [post({ signals }), post()] })], '2026-12-30');
    expect(both.body).toContain('Сверить карточки туров партнёра с постом');
    expect(both.body).toContain('Решить, заводить ли карточку тура');
  });
  it('тихий день и первый отказ задачи не дают; второй отказ подряд — даёт, и это не «постов нет»', () => {
    expect(channelIssues([report({ event: 'none', posts: [] }), report({ event: 'failed', posts: [], failure: 'сеть' })], '2026-12-25')).toEqual([]);
    const [i] = channelIssues([report({ event: 'failing', posts: [], failure: 'сеть' })], '2026-12-25');
    expect(i.body).toContain('Канал не читается второй день');
    expect(i.body).toContain('это не «постов нет»');
  });
});
