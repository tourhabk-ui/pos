/**
 * Закрытия парков, запреты у вулканов и коды KVERT в трёх статьях — из живой
 * сводки (владелец 27.12: «да, переведи и эти три статьи»). До этого дня статьи
 * называли обстановку 12 и 20 ноября словом «сейчас».
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/landings/tours', async (orig) => ({
  ...(await orig<typeof import('@/lib/landings/tours')>()),
  loadToursFor: async () => null,
  loadPublicTours: async () => null,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import { REGION_UNREAD, fillRegionMarks, regionNow, volcanoCodesNow, type RegionAlertRow } from '@/lib/safety/region-now';
import type { KvertRow, VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import { landingWithAccessNow } from '@/lib/safety/access-now-load';
import { landingBySlug } from '@/lib/landings/landings';
import { LandingPage } from '@/components/landings/LandingPage';
import { LandingContent } from '@/components/landings/LandingContent';
import { buildPilotMarkdown } from '@/lib/seo/markdown-pages';

afterEach(cleanup);

const AT = '2026-12-27T22:00:22.670Z';
const NOW = Date.parse('2026-12-27T22:10:00Z');
const STAMP = '28 декабря 2026, 10:00 по Камчатке';
const closure = (...parks: string[]): RegionAlertRow => ({ type: 'park_closure', title: 'Закрыты природные парки', parks });
const ban = (title: string): RegionAlertRow => ({ type: 'volcano', title, parks: null });
const NAL = 'Природный парк «Налычево»';
const KLU = 'Национальный парк «Вулканы Камчатки» — «Ключевской»';
const at = (alerts: RegionAlertRow[], now = NOW, when: string | null = AT) => regionNow({ at: when, alerts }, now);

describe('закрытия и запреты по краю', () => {
  it('парки названы короткими именами, один раз и со временем сводки', () => {
    const r = at([closure(NAL, KLU), closure(NAL), closure('Кроноцкий заповедник')]);
    expect(r.parks).toBe(`Сейчас закрыты маршруты в парках: «Ключевской», «Налычево», Кроноцкий заповедник — по сводке Ведара на ${STAMP}. `
      + 'Отдельные маршруты внутри парка могут быть открыты: смотрите карточку места.');
    expect(r.at).toBe(AT);
  });

  it('запрет подходить — только по заголовку этой формы; граница у вершины сохраняется', () => {
    const r = at([ban('Вулкан Мутновский: не приближаться'), ban('Вулкан Шивелуч: не ближе 10 км к вершине'), ban('Дорога: не ездить')]);
    expect(r.bans).toBe(`Сейчас нельзя подходить к вулканам: Мутновский, Шивелуч (не ближе 10 км к вершине) — по сводке Ведара на ${STAMP}.`);
  });

  it('пусто — «сообщений о закрытии нет», но не «всё открыто» и не «безопасно»', () => {
    const r = at([]);
    expect(r.parks).toContain('Сообщений о закрытии природных парков сейчас нет');
    expect(r.parks).toContain('уточните у дирекции парка');
    expect(r.bans).toContain('Это не значит, что восхождение безопасно');
  });

  it('парк в закрытии не назван или его статус неизвестен — сказано, а не «закрытий нет»', () => {
    const r = at([{ type: 'park_closure', title: 'Закрыт парк', parks: null }, { type: 'park_status_unknown', title: null, parks: [NAL] }]);
    expect(r.parks).toContain('в котором парк не назван');
    expect(r.parks).toContain('Свежих сведений о маршрутах нет по паркам: «Налычево»');
    expect(r.parks).not.toContain('Сообщений о закрытии');
    // Закрытие важнее «не знаем» о том же парке.
    expect(at([closure(NAL), { type: 'park_status_unknown', title: null, parks: [NAL] }]).parks).not.toContain('Свежих сведений');
  });

  it('пересчёт встал или времени нет — «не знаем», старые закрытия не повторяются', () => {
    const stale = at([closure(NAL)], NOW + 5 * 3600_000);
    expect(stale.at).toBeNull();
    for (const t of [stale.parks, stale.bans, stale.limits]) {
      expect(t).toContain('мы не знаем');
      expect(t).not.toContain('Налычево');
    }
    expect(at([closure(NAL)], NOW, null)).toEqual(REGION_UNREAD);
  });

  it('чужой текст не становится ссылкой, единственная ссылка — на сводку', () => {
    const r = at([ban('Вулкан [Мутновский](https://evil.example): не приближаться'), closure('Парк «https://evil.example/x»', NAL)]);
    const md = fillRegionMarks('{{region_now:limits}}', r, '');
    expect(md.match(/\]\(/g)).toHaveLength(1);
    expect(md).toContain('[сводке Ведара](/svodka)');
    expect(md).not.toContain('evil');
  });
});

const kvert = (name: string, acc: string, over: Partial<KvertRow> = {}): KvertRow => ({
  ark: name, place_name: `Вулкан ${name}`, name, acc, ash_height_m: null, observed_at: '2026-12-25T00:00:00Z', polled_at: '2026-12-27 21:00:00+00', ...over,
});
const input = (rows: KvertRow[] | null): VolcanoInput => ({ kvert: rows, kfegs: [], kfegsDate: '2026-12-27', vona: null });

describe('коды KVERT', () => {
  it('повышенные названы словами, зелёные — нет', () => {
    const t = volcanoCodesNow(input([kvert('Горелый', 'green'), kvert('Безымянный', 'yellow'), kvert('Шивелуч', 'orange')]), NOW);
    expect(t).toContain('на 28 декабря 2026, 09:00 по Камчатке: Шивелуч — оранжевый, Безымянный — жёлтый.');
    expect(t).not.toContain('Горелый');
  });

  it('повышенных нет — это не разрешение подниматься', () => {
    expect(volcanoCodesNow(input([kvert('Горелый', 'green')]), NOW)).toContain('а не разрешение на восхождение');
  });

  it('старое наблюдение одного вулкана названо старым', () => {
    const t = volcanoCodesNow(input([kvert('Шивелуч', 'orange'), kvert('Безымянный', 'yellow', { observed_at: '2026-11-01T00:00:00Z' })]), NOW);
    expect(t).toContain('Безымянный — жёлтый (наблюдение 01.11.2026, оно устарело)');
  });

  it.each([
    ['чтения нет', null], ['таблица не прочитана', input(null)], ['таблица пуста', input([])],
  ])('%s — «прочитать не удалось», а не «кодов нет»', (_n, v) => {
    expect(volcanoCodesNow(v, NOW)).toContain('прочитать не удалось');
  });

  it('опрос KVERT встал — прежние коды не повторяются', () => {
    const t = volcanoCodesNow(input([kvert('Шивелуч', 'orange')]), NOW + 24 * 3600_000);
    expect(t).toContain('мы не знаем');
    expect(t).not.toContain('Шивелуч');
  });
});

const SLUGS = ['kogda-ehat-na-kamchatku', 'voshozhdeniya-na-vulkany-kamchatki', 'kakie-tury-vybrat-na-kamchatke'];

/** База отвечает на три чтения статьи: закрытия, места, коды KVERT. */
function answer(alerts: RegionAlertRow[]) {
  const now = new Date().toISOString();
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('external_alerts')) return { rows: [{ at: now, alerts }] };
    if (sql.includes('FROM volcano_status')) return { rows: [kvert('Шивелуч', 'orange', { observed_at: now, polled_at: now })] };
    if (sql.includes('location_real_time_status')) {
      return { rows: [{ slug: 'vulkan-mutnovskij', name: 'Вулкан Мутновский', zone: null, is_open: true, recommender_status: 'red', status_reason: 'place_alert',
        active_alerts: ['Вулкан Мутновский: не приближаться'], alert_message: null, updated_at: now, linked_volcanoes: null }] };
    }
    return { rows: [] };
  });
}

/** Статья так, как её рисует страница: у подбора тура своя дверь — каталог. */
async function article(slug: string): Promise<HTMLElement> {
  if (slug !== 'kakie-tury-vybrat-na-kamchatke') return render(await LandingPage({ slug })).container;
  const { landing } = await landingWithAccessNow(landingBySlug(slug));
  return render(<LandingContent landing={landing} tours={null} showH1={false} withJsonLd={false} />).container;
}

describe('три статьи', () => {
  beforeEach(() => { query.mockReset(); });

  it.each(SLUGS)('%s: закрытый парк из сводки назван, меток нет, ноябрь — в прошедшем времени', async (slug) => {
    answer([closure(NAL), ban('Вулкан Мутновский: не приближаться')]);
    const el = await article(slug);
    expect(el.textContent).toContain('Сейчас закрыты маршруты в парках: «Налычево»');
    expect(el.innerHTML).not.toMatch(/\{\{(region_now|access_)/);
    expect(el.textContent).not.toMatch(/на 12 ноября 2026|от 20 ноября 2026|На эту дату/);
  });

  it.each([
    ['kogda-ehat-na-kamchatku', 'Сейчас нельзя подходить к вулканам: Мутновский', 'Сейчас закрыты маршруты в парках: «Налычево»'],
    ['voshozhdeniya-na-vulkany-kamchatki', 'Сейчас нельзя подходить к вулканам: Мутновский', 'Сейчас закрыты маршруты в парках: «Налычево»'],
    ['kakie-tury-vybrat-na-kamchatke', 'Сейчас закрыты маршруты в парках: «Налычево»', 'Сейчас закрыты маршруты в парках: «Налычево»'],
  ])('%s: запрет и закрытие стоят цветным блоком, а не в строке списка', async (slug, ...starts) => {
    answer([closure(NAL), ban('Вулкан Мутновский: не приближаться')]);
    const el = await article(slug);
    const blocks = [...el.querySelectorAll('[class*="callout"],[data-callout]')].map((b) => b.textContent ?? '');
    for (const s of starts) expect(blocks.some((t) => t.includes(s)), s).toBe(true);
    expect([...el.querySelectorAll('li')].some((li) => /Сейчас (закрыты|нельзя)/.test(li.textContent ?? ''))).toBe(false);
  });

  it.each(SLUGS)('%s: база не ответила — «не знаем» со ссылкой на сводку', async (slug) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('нет связи'), { code: '08006' }));
    const el = await article(slug);
    expect(el.textContent).toContain('мы не знаем');
    expect(el.textContent).not.toMatch(/Сообщений о закрытии|Запретов подходить|Сейчас закрыты/);
    expect(el.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(err.mock.calls.flat().join(' ')).toContain('08006');
    err.mockRestore();
  });

  it('восхождения: запрет стоит красным блоком, коды и ответ о Мутновском — живые', async () => {
    answer([closure(NAL), ban('Вулкан Мутновский: не приближаться')]);
    const el = await article('voshozhdeniya-na-vulkany-kamchatki');
    const p = [...el.querySelectorAll('p')].find((x) => x.textContent?.startsWith('Сейчас нельзя подходить к вулканам: Мутновский'))!;
    expect(p.closest('[class*="callout"],[data-callout]')).not.toBeNull();
    expect(el.textContent).toContain('Шивелуч — оранжевый');
    expect(el.textContent).toContain('Сейчас нет. В сводке Ведара');
    cleanup();
    answer([]);
    const calm = await article('voshozhdeniya-na-vulkany-kamchatki');
    const q = [...calm.querySelectorAll('p')].find((x) => x.textContent?.startsWith('Запретов подходить к вулканам сейчас нет'))!;
    expect(q.closest('[class*="callout"],[data-callout]')).toBeNull();
  });

  it('файл для ИИ-поиска не выдаёт старое за сегодняшнее: вместо метки — где смотреть', () => {
    const md = buildPilotMarkdown('/kogda-ehat-na-kamchatku')!;
    expect(md).toContain('Какие запреты и закрытия действуют сейчас, смотрите в [сводке Ведара](https://vedarai.ru/svodka).');
    expect(md).not.toMatch(/\{\{|на 12 ноября 2026/);
  });
});
