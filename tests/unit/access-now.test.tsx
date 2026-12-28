/**
 * «Можно ли сейчас» — из живой сводки, а не датой, вписанной в текст
 * (владелец 27.12: «ну это же кринж со старыми датами», «1»).
 *
 * Строки предупреждений — дословно с прода, чтение 27.12 22:00 UTC.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/landings/tours', async (orig) => ({
  ...(await orig<typeof import('@/lib/landings/tours')>()),
  loadToursFor: async () => null,
  loadPublicTours: async () => null,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import { ACCESS_UNREAD, accessMarkSlugs, accessNow, fillAccessMarks, type AccessNowInput } from '@/lib/safety/access-now';
import { closureWithNow, loadAccessNow } from '@/lib/safety/access-now-load';
import { KLYUCHEVSKOY_NOTICE, MUTNOVSKY_CLOSURE } from '@/lib/routes/closures';
import { ClosureNotice } from '@/components/routes/ClosureNotice';
import PlaceClosureBlock from '@/components/places/PlaceClosureBlock';
import { KlyuchevskayaStatusBlock } from '@/components/landings/KlyuchevskayaStatusBlock';
import { buildKlyuchevskayaStatus } from '@/lib/landings/klyuchevskaya-status';
import { LandingPage } from '@/components/landings/LandingPage';
import { QueryLandingView } from '@/components/seo/QueryLanding';
import { landingByKey } from '@/lib/seo/query-landings';
import { LANDINGS } from '@/lib/landings/landings';
import { headingIds } from '@/components/landings/LandingContent';
import { parseArticleMarkdown } from '@/lib/articles/markdown';

afterEach(cleanup);

const AT = '2026-12-27T22:00:22.670Z';
const NOW = Date.parse('2026-12-27T22:10:00Z');
const REGIONAL = [
  'Росгидромет: ветер — оранжевый уровень (юг края)',
  'Росгидромет: снег — оранжевый уровень (юг края)',
  'Экстренное предупреждение на 27- 29 декабря 2026 г. (лавинная опасность)',
];
const base: AccessNowInput = { name: 'Вулкан Мутновский', isOpen: true, status: 'red', reason: 'place_alert', updatedAt: AT, activeAlerts: REGIONAL };
const at = (over: Partial<AccessNowInput>, now = NOW) => accessNow({ ...base, ...over }, now);

describe('фраза из сводки', () => {
  it('«не приближаться» и закрытие парка — запрет, со временем по Камчатке; краевое отдельно', () => {
    const a = at({ activeAlerts: ['Закрыты природные парки: «Южно-Камчатский»', ...REGIONAL, 'Вулкан Мутновский: не приближаться'] });
    expect(a.kind).toBe('blocked');
    expect(a.at).toBe(AT);
    expect(a.text).toBe(
      'В сводке Ведара на 28 декабря 2026, 10:00 по Камчатке: «Вулкан Мутновский: не приближаться», «Закрыты природные парки: „Южно-Камчатский“». '
      + 'По краю — ещё 3 предупреждения, среди них «Экстренное предупреждение на 27- 29 декабря 2026 г. (лавинная опасность)».',
    );
  });

  it('закрытие парка — своё и у места, которого парк не называет (Горелый)', () => {
    expect(at({ name: 'Вулкан Горелый', activeAlerts: ['Закрыты природные парки: «Южно-Камчатский»'] })).toMatchObject({ kind: 'blocked' });
  });

  it('только краевые предупреждения — не запрет, и сказано, чего сводка не проверяет', () => {
    const a = at({ name: 'Авачинский перевал', status: 'yellow', reason: 'regional_mchs' });
    expect(a.kind).toBe('warned');
    expect(a.text).toContain('отдельных запретов для места «Авачинский перевал» нет');
    expect(a.text).toContain('По краю — 3 предупреждения');
    expect(a.text).toContain('Это не проверка дороги и тропы');
  });

  it('в сводке пусто — «запретов нет», но не «можно идти»', () => {
    const a = at({ status: 'green', reason: null, activeAlerts: [] });
    expect(a.kind).toBe('calm');
    expect(a.text).toContain('уточните у дирекции парка');
    expect(a.text).not.toMatch(/можно идти|безопасно|открыт[оа]?\b(?! ли)/);
  });

  it('повышенная активность без строки предупреждения названа', () => {
    expect(at({ status: 'yellow', reason: 'volcano_kfegs', activeAlerts: [] }).text).toContain('КФ ЕГС');
  });

  it('пересчёт встал или статуса нет — «не знаем», прежние строки не повторяются', () => {
    const stale = at({ activeAlerts: ['Вулкан Мутновский: не приближаться'] }, NOW + 5 * 3600_000);
    expect(stale).toMatchObject({ kind: 'unknown', at: null });
    expect(stale.text).toContain('не пересчитывалась с 28 декабря 2026, 10:00');
    expect(stale.text).not.toContain('не приближаться');
    expect(at({ updatedAt: null, status: null })).toEqual(ACCESS_UNREAD);
  });

  it('закрыто человеком — запрет, даже когда пересчёт встал', () => {
    const a = at({ isOpen: false, note: 'Приказ дирекции', activeAlerts: [] }, NOW + 5 * 3600_000);
    expect(a.kind).toBe('blocked');
    expect(a.text).toContain('Место «Вулкан Мутновский» отмечено закрытым: «Приказ дирекции».');
  });

  it('чужой текст предупреждения не становится разметкой статьи', () => {
    const a = at({ activeAlerts: ['Вулкан Мутновский: не приближаться [тут](https://evil.example) **жирно** {{tours_total}}'] });
    const md = fillAccessMarks('{{access_answer:x}}', new Map([['x', a]]));
    expect(md.match(/\]\(/g)).toHaveLength(1);
    expect(md).toContain('[сводке Ведара](/svodka)');
    expect(md).not.toMatch(/\{\{|\*\*жирно/);
  });

  /** Ссылки, которые сделает из текста настоящий парсер статей. */
  const hrefs = (md: string): string[] => {
    const found: string[] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(walk); return; }
      if (!v || typeof v !== 'object') return;
      if ('href' in v && typeof v.href === 'string') found.push(v.href);
      Object.values(v).forEach(walk);
    };
    walk(parseArticleMarkdown(md));
    return found;
  };

  it.each([
    'https://evil.example/phish', 'HTTP://evil.example', '(https://evil.example)', 'ht*tps://evil.example', 'https:/[]/evil.example',
  ])('адрес из сводки, заметки и названия места не становится ссылкой: %s', (url) => {
    const alert = at({ activeAlerts: [`Вулкан Мутновский: не приближаться ${url}`] });
    const note = at({ isOpen: false, note: `Приказ ${url}`, activeAlerts: [] });
    const named = at({ name: `Вулкан Мутновский ${url}`, activeAlerts: [] });
    for (const a of [alert, note, named]) {
      expect(a.text).not.toContain('evil.example');
      expect(hrefs(fillAccessMarks('{{access_answer:x}}', new Map([['x', a]])))).toEqual(['/svodka']);
    }
    expect(alert.text).toContain('не приближаться');
  });

  it('последний заслон — сама вставка: фраза со ссылкой из любого места уходит в статью без неё', () => {
    const text = 'В сводке Ведара: https://evil.example и [тут](https://evil.example).';
    const a = { kind: 'warned' as const, text, own: text, at: null };
    for (const m of ['now', 'own']) expect(hrefs(fillAccessMarks(`{{access_${m}:x}}`, new Map([['x', a]])))).toEqual(['/svodka']);
  });

  it.each([
    'Вулкан Мутновский: не приближаться:https://evil.example/a',
    'Вулкан Мутновский: не приближатьсяhttps://evil.example/a',
    'Вулкан Мутновский: https://evil.example/a,не приближаться',
    'Вулкан Мутновский: https://evil.example/aне приближаться',
  ])('слова запрета, слитые с адресом, остаются: %s', (alert) => {
    const a = at({ activeAlerts: [alert] });
    expect(a.kind).toBe('blocked');
    expect(a.text).toContain('не приближаться');
    expect(a.text).not.toMatch(/evil|:\/\/|:»/);
    expect(hrefs(fillAccessMarks('{{access_now:x}}', new Map([['x', a]])))).toEqual(['/svodka']);
  });

  it('предупреждение из одного адреса не показывается, не считается и не вытесняет настоящее', () => {
    const bare = ['https://evil.example/1', 'https://evil.example/2', 'https://evil.example/3'];
    const a = at({ activeAlerts: [...bare, 'Вулкан Мутновский: не приближаться'] });
    expect(a.text).toContain('«Вулкан Мутновский: не приближаться»');
    expect(a.text).not.toMatch(/«»|По краю/);
  });

  it('заметка из одного адреса — без пустых кавычек', () => {
    const a = at({ isOpen: false, note: 'https://evil.example', activeAlerts: [] });
    expect(a.text).toContain('отмечено закрытым.');
    expect(a.text).not.toContain('«»');
  });

  it('закрыто человеком, а сводка свежая и без запретов: закрытие не отрицается', () => {
    const a = at({ isOpen: false, note: 'Приказ дирекции', activeAlerts: REGIONAL });
    expect(a.kind).toBe('blocked');
    for (const t of [a.text, a.own]) {
      expect(t).toMatch(/отмечено закрытым: «Приказ дирекции»\. Других запретов для него/);
      expect(t).not.toContain('отдельных запретов');
    }
  });

  it('короткая форма без запретов несёт ту же оговорку, что полная', () => {
    const a = at({ activeAlerts: REGIONAL });
    expect(a.own).toContain('отдельных запретов');
    expect(a.own).toContain('Это не проверка дороги и тропы');
    expect(a.text.match(/Это не проверка дороги и тропы/g)).toHaveLength(1);
  });

  it('короткая форма: запреты самого места без краевых', () => {
    const a = at({ activeAlerts: ['Вулкан Мутновский: не приближаться', ...REGIONAL] });
    const own = fillAccessMarks('{{access_own:x}}', new Map([['x', a]]));
    expect(own).toContain('«Вулкан Мутновский: не приближаться».');
    expect(own).not.toContain('По краю');
    expect(a.text).toContain('По краю');
  });

  it('«Сейчас нет.» — только при запрете; незнакомое место — «не знаем», а не пустота', () => {
    const fill = (a?: ReturnType<typeof at>) => fillAccessMarks('{{access_answer:x}}', new Map(a ? [['x', a]] : []));
    expect(fill(at({ activeAlerts: ['Вулкан Мутновский: не приближаться'] }))).toMatch(/^\*\*Сейчас нет\.\*\* В \[сводке/);
    expect(fill(at({ status: 'yellow' }))).not.toContain('Сейчас нет');
    expect(fill()).toContain('мы не знаем');
  });
});

/** Ответ базы: у каждого спрошенного места — запрет, свежий на момент прогона. */
function answerBlocked() {
  query.mockImplementation(async (_sql: string, params: unknown[]) => ({
    rows: (params[0] as string[]).map((slug) => ({
      slug, name: 'Вулкан Мутновский', zone: null, is_open: true, recommender_status: 'red', status_reason: 'place_alert',
      active_alerts: ['Вулкан Мутновский: не приближаться'], alert_message: null, updated_at: new Date().toISOString(), linked_volcanoes: null,
    })),
  }));
}

describe('страницы', () => {
  beforeEach(() => { query.mockReset(); });

  const WITH_MARKS = LANDINGS.filter((l) => accessMarkSlugs(l.before + l.after).length > 0);

  it('одиннадцать статей спрашивают живую сводку', () => {
    expect(WITH_MARKS.map((l) => l.slug).sort()).toEqual([
      'avachinskij-pereval-i-verblyud', 'klyuchevskaya-sopka-izverzhenie', 'malkinskie-istochniki-kak-dobratsya',
      'nalychevo-kak-dobratsya', 'tolbachik-samostoyatelno', 'vachkazhets-kak-dobratsya', 'vilyuchinskij-vodopad', 'voshozhdenie-na-vulkan-gorelyj', 'voshozhdeniya-na-vulkany-kamchatki', 'vulkan-mutnovskij-zakryt',
      'zelenovskie-ozerki',
    ]);
  });

  it.each(WITH_MARKS.map((l) => [l.slug]))('%s: запрет сводки на странице, меток не осталось', async (slug) => {
    answerBlocked();
    const { container } = render(await LandingPage({ slug }));
    expect(container.textContent).toContain('«Вулкан Мутновский: не приближаться»');
    expect(container.innerHTML).not.toContain('{{');
    expect(container.querySelector('[data-live-updated]')?.textContent).toContain('сводка Ведара — на');
  });

  it.each(WITH_MARKS.map((l) => [l.slug]))('%s: база не ответила — «не знаем» со ссылкой на сводку', async (slug) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('нет связи'), { code: '08006' }));
    const { container } = render(await LandingPage({ slug }));
    expect(container.textContent).toContain('мы не знаем');
    expect(container.textContent).not.toContain('Сейчас нет.');
    expect(container.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(container.querySelector('[data-live-updated]')).toBeNull();
    expect(err.mock.calls.flat().join(' ')).toContain('08006');
    err.mockRestore();
  });

  it('запрет стоит красным блоком, без запрета блока нет', async () => {
    answerBlocked();
    const { container } = render(await LandingPage({ slug: 'nalychevo-kak-dobratsya' }));
    const p = [...container.querySelectorAll('p')].find((x) => x.textContent?.startsWith('Сейчас нет.'))!;
    expect(p.closest('[class*="callout"],[data-callout]')).not.toBeNull();
  });

  it('пропавшее из каталога место — строка в логе', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockResolvedValue({ rows: [] });
    expect((await loadAccessNow(['net-takogo'])).size).toBe(0);
    expect(err.mock.calls.flat().join(' ')).toContain('net-takogo');
    err.mockRestore();
  });

  it('ссылка «раздел ниже» у Ключевской ведёт на настоящий раздел', () => {
    const l = LANDINGS.find((x) => x.slug === 'klyuchevskaya-sopka-izverzhenie')!;
    const ids = [...headingIds([...parseArticleMarkdown(l.before), ...parseArticleMarkdown(l.after)]).values()];
    const anchors = [...l.before.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
    expect(anchors.length).toBeGreaterThan(0);
    for (const a of anchors) expect(ids).toContain(a);
  });
});

describe('плашки карточек', () => {
  beforeEach(() => { query.mockReset(); });

  it('маршрут и тур: сначала живая строка, потом факты; без «Проверено на»', async () => {
    answerBlocked();
    const c = await closureWithNow(KLYUCHEVSKOY_NOTICE);
    expect(query.mock.calls[0][1]).toEqual([['vulkan-klyuchevskaya-sopka']]);
    const html = renderToStaticMarkup(<ClosureNotice closure={c!} />);
    expect(html.indexOf('не приближаться')).toBeGreaterThan(-1);
    expect(html.indexOf('не приближаться')).toBeLessThan(html.indexOf('15 по 30 августа'));
    expect(html).toContain('href="/svodka"');
    expect(html).not.toContain('Проверено на');
    expect(await closureWithNow(null)).toBeNull();
  });

  it('карточка места: живая строка на виду, факты целиком под раскрытием', () => {
    const { container } = render(
      <PlaceClosureBlock tone="closed" label="Маршрут закрыт" title={MUTNOVSKY_CLOSURE.title} text={MUTNOVSKY_CLOSURE.text} lead="Живая строка." sources={MUTNOVSKY_CLOSURE.sources} />,
    );
    expect(container.querySelector('[data-place-closure-lead]')?.textContent).toBe('Живая строка.');
    expect(container.querySelector('[data-place-closure-details]')?.textContent).toContain(MUTNOVSKY_CLOSURE.text);
  });

  it('блок KVERT на странице Ключевской говорит словами сводки', () => {
    const { container } = render(<KlyuchevskayaStatusBlock status={buildKlyuchevskayaStatus(null)} access={accessNow({ ...base, name: 'Вулкан Ключевская сопка', activeAlerts: ['Вулкан Ключевской: не приближаться'] }, NOW)} />);
    const p = container.querySelector('[data-klyuchevskaya-access="blocked"]');
    expect(p?.textContent).toContain('«Вулкан Ключевской: не приближаться»');
  });

  it('страницы маршрута, тура и подборки не отдают плашку без живой строки', () => {
    for (const f of ['app/routes/[id]/page.tsx', 'app/catalog/tours/[id]/page.tsx']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/closure=\{(route|tour)Closure\(/);
    }
  });

  it('подборка туров к Мутновскому: живая строка в плашке', async () => {
    answerBlocked();
    const c = await closureWithNow(MUTNOVSKY_CLOSURE);
    const { container } = render(<QueryLandingView landing={landingByKey('ru-mutnovsky')} tours={[]} closureNow={c?.now} />);
    expect(container.querySelector('[data-closure-now]')?.textContent).toContain('не приближаться');
  });

  it('в плашки не возвращается «сейчас», вписанное руками', () => {
    for (const c of [MUTNOVSKY_CLOSURE, KLYUCHEVSKOY_NOTICE]) {
      expect(c.text).not.toMatch(/не приближа|закрыты на|на осенний период|свежую сводку/);
      expect(c.now).toBeUndefined();
    }
  });
});
