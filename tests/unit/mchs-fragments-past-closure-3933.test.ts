/**
 * #3933 (01.12): один пост МЧС уходил в ленту тремя обрывками, а прошедшее
 * «Движение было закрыто…» висело активным неделю.
 *
 * Лента 29.11 дословно:
 *   - «Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до
 *     25–30 метров в секунду, порывами — до 40–45 метров в секунду»;
 *   - «Также, по данным УГМС, 30 ноября утром в северо-западной части
 *     Берингова моря, на побережье Олюторского района прогнозируется штормовой
 *     ветер»;
 *   - «На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются
 *     опасное волнение и штормовой ветер»;
 *   - «Движение было закрыто в связи с ограниченной видимостью, снежными
 *     осадками, сильным ветром и метелью» — до 5 декабря, рядом с
 *     «На Камчатке возобновлено движение на закрытом ранее участке дороги
 *     „Анавгай — Палана“» за тот же день.
 *
 * Судит поведение: разбор поста, классификатор, проход срока над живыми
 * строками.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/database', () => ({ query: vi.fn() }));

import {
  PAST_ROAD_CLOSURE_HOURS,
  classifyMchsItem,
  classifyMchsItems,
  classifyMessage,
  isPastOnlyRoadClosure,
  splitSummaryItems,
} from '@/lib/services/safety/seismic-parser';
import { capDatedWarnings } from '@/lib/services/safety/dated-warning-cap';
import type { QueryFn } from '@/lib/services/safety/alert-prune';

const PUB = '2026-11-29T05:00:00Z';
const LINK = 'https://vk.com/wall-1_1';

const WIND_POST = [
  'На Камчатке в акваториях Берингова моря и Тихого океана прогнозируются опасное волнение и штормовой ветер.',
  'Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду, порывами — до 40–45 метров в секунду.',
  'Также, по данным УГМС, 30 ноября утром в северо-западной части Берингова моря, на побережье Олюторского района прогнозируется штормовой ветер.',
].join('\n');

const PAST_CLOSURE = 'Движение было закрыто в связи с ограниченной видимостью, снежными осадками, сильным ветром и метелью';

const REOPENING_POST = [
  'На Камчатке возобновлено движение на закрытом ранее участке дороги «Анавгай — Палана».',
  `${PAST_CLOSURE}.`,
  'Водителям рекомендуют учитывать погодные условия и соблюдать скоростной режим на всём участке автозимника.',
].join('\n');

describe('обрывки одного поста склеиваются', () => {
  it('строки с «Так,» и «Также,» — продолжение верхней, а не свои пункты', () => {
    const items = splitSummaryItems(WIND_POST);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatch(/^На Камчатке в акваториях/);
    expect(items[0]).toContain('в районе 11280');
    expect(items[0]).toContain('по данным УГМС');
  });

  it('пост о ветре — одно событие, без заголовков «Так, …» и «Также, …»', () => {
    const events = classifyMchsItems('vk.com/wall-1_1', '', WIND_POST, PUB, LINK);
    expect(events.length).toBe(1);
    for (const ev of events) expect(ev.title).not.toMatch(/^(Так|Также),/);
  });

  it('строка, называющая вулкан, остаётся своим пунктом и с «Также»', () => {
    const items = splitSummaryItems([
      'На вулкане Ключевской сохраняется эффузивное извержение, к вулкану не приближаться.',
      'Также на вулкане Шивелуч зафиксирован выброс пепла на высоту до 12 километров над уровнем моря.',
      'В Петропавловске-Камчатском ожидается снег и метель, видимость ухудшится до 500 метров.',
    ].join('\n'));
    expect(items).toHaveLength(3);
    expect(items[1]).toMatch(/^Также на вулкане Шивелуч/);
  });

  it('первая строка с «Так,» — своя: склеивать её не с чем', () => {
    const items = splitSummaryItems('Так, в районе 11280 ожидается ветер скоростью до 25–30 метров в секунду.');
    expect(items).toHaveLength(1);
  });
});

describe('закрытие дороги только в прошлом', () => {
  it('узнаётся: «было закрыто», «было временно ограничено», «закрытом ранее»', () => {
    expect(isPastOnlyRoadClosure(PAST_CLOSURE)).toBe(true);
    expect(isPastOnlyRoadClosure('Было временно ограничено движение на участке автозимника из-за метели')).toBe(true);
    expect(isPastOnlyRoadClosure('На Камчатке возобновлено движение на закрытом ранее участке дороги «Анавгай — Палана»')).toBe(true);
  });

  it('закрытие сегодня прошлым не считается', () => {
    expect(isPastOnlyRoadClosure('Движение закрыто в связи с ограниченной видимостью и метелью')).toBe(false);
    expect(isPastOnlyRoadClosure('Движение было закрыто и до сих пор не открыто')).toBe(false);
    expect(isPastOnlyRoadClosure('Движение было закрыто до улучшения погодных условий')).toBe(false);
    expect(isPastOnlyRoadClosure('Движение было закрыто, на участке 321–435 км проезд по-прежнему закрыт для легковых')).toBe(false);
    expect(isPastOnlyRoadClosure('На Камчатке открыли часть закрытой ранее дороги «Анавгай — Палана». Участок 321–435 км закрыт для легкового транспорта')).toBe(false);
    expect(isPastOnlyRoadClosure('Проезд по дороге разрешён только дорожной технике')).toBe(false);
  });

  it('классификатор МЧС: прошедшее закрытие — сутки, закрытие сегодня — неделя, важность не понижается', () => {
    const past = classifyMchsItem('vk.com/wall-1_2', '', PAST_CLOSURE, PUB, LINK);
    expect(past?.alert_type).toBe('road_closure');
    expect(past?.expires_hours).toBe(PAST_ROAD_CLOSURE_HOURS);
    const now = classifyMchsItem('vk.com/wall-1_3', '', 'Движение закрыто в связи с ограниченной видимостью, снежными осадками, сильным ветром и метелью', PUB, LINK);
    expect(now?.alert_type).toBe('road_closure');
    expect(now?.expires_hours).toBe(24 * 7);
    expect(past?.severity).toBe(now?.severity);
  });

  it('новостной канал (classifyMessage) — то же правило срока', () => {
    const past = classifyMessage('t.me/news/1', PAST_CLOSURE, PUB);
    if (past?.alert_type === 'road_closure') expect(past.expires_hours).toBe(PAST_ROAD_CLOSURE_HOURS);
    const now = classifyMessage('t.me/news/2', 'Движение закрыто в связи с метелью на трассе Анавгай — Палана', PUB);
    if (now?.alert_type === 'road_closure') expect(now.expires_hours).toBe(24 * 7);
    expect([past?.alert_type, now?.alert_type]).toContain('road_closure');
  });

  it('в посте об открытии строка «Движение было закрыто…» предупреждением не становится', () => {
    const events = classifyMchsItems('vk.com/wall-1_4', '', REOPENING_POST, PUB, LINK);
    expect(events.map((e) => e.title)).not.toContain(PAST_CLOSURE);
    for (const ev of events) expect(ev.title).not.toMatch(/^Движение было закрыто/);
  });

  it('без новости об открытии строка «Движение было закрыто…» остаётся предупреждением — на сутки', () => {
    const post = [
      `${PAST_CLOSURE}.`,
      'В Петропавловске-Камчатском ожидается снег и метель, видимость ухудшится до 500 метров.',
      'На вулкане Ключевской сохраняется эффузивное извержение, к вулкану не приближаться.',
    ].join('\n');
    const events = classifyMchsItems('vk.com/wall-1_5', '', post, PUB, LINK);
    const road = events.find((e) => e.alert_type === 'road_closure');
    expect(road, 'прошедшее закрытие без открытия потерялось').toBeTruthy();
    expect(road?.expires_hours).toBe(PAST_ROAD_CLOSURE_HOURS);
  });
});

describe('уже лежащие строки догоняет проход срока', () => {
  type Row = { id: string; alert_type: string; title: string; description: string; created_at: string; expires_at: string };

  function fakeQuery(rows: Row[]) {
    const updates: Array<{ ids: string[]; ends: string[] }> = [];
    const q = (async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) return { rows };
      if (/UPDATE external_alerts/.test(sql)) {
        updates.push({ ids: params[0] as string[], ends: params[1] as string[] });
        return { rows: [] };
      }
      return { rows: [] };
    }) as unknown as QueryFn;
    return { q, updates };
  }

  it('прошедшее закрытие 28.11 со сроком до 5.12 — срок сокращается до суток от записи', async () => {
    const { q, updates } = fakeQuery([
      { id: '1', alert_type: 'road_closure', title: PAST_CLOSURE, description: PAST_CLOSURE, created_at: '2026-11-28T03:00:00Z', expires_at: '2026-12-05T03:00:00Z' },
      { id: '2', alert_type: 'road_closure', title: 'Движение закрыто в связи с метелью', description: 'Движение закрыто в связи с метелью', created_at: '2026-11-27T03:00:00Z', expires_at: '2026-12-04T03:00:00Z' },
      { id: '3', alert_type: 'road_closure', title: 'На Камчатке открыли часть закрытой ранее дороги «Анавгай — Палана»', description: 'Участок 321–435 км закрыт для легкового транспорта', created_at: '2026-11-27T03:00:00Z', expires_at: '2026-12-04T03:00:00Z' },
    ]);
    const r = await capDatedWarnings(q);
    expect(r.past_road_closures).toBe(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].ids).toEqual(['1']);
    expect(updates[0].ends[0]).toBe('2026-11-29T03:00:00.000Z');
  });

  it('срок только сокращается: уже короткий не трогается', async () => {
    const { q, updates } = fakeQuery([
      { id: '1', alert_type: 'road_closure', title: PAST_CLOSURE, description: '', created_at: '2026-11-28T03:00:00Z', expires_at: '2026-11-28T10:00:00Z' },
    ]);
    const r = await capDatedWarnings(q);
    expect(r.capped).toBe(0);
    expect(updates).toHaveLength(0);
  });
});
