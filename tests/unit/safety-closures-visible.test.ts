/**
 * /safety показывает те же действующие закрытия и предупреждения, что лента
 * инцидентов, а не «верх пятёрки» главной.
 *
 * 04.12 на проде в полной ленте и на /safety/incidents были закрытия пяти
 * природных парков, перекрытие в Усть-Большерецке и жёлтый ветер Росгидромета.
 * Страница /safety их не показала: fetchSafety делил потолок главной
 * (HOME_ALERTS_LIMIT = 5) и по важности оставлял только вулканические сводки.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOME_ALERTS_LIMIT, SAFETY_PAGE_ALERTS_LIMIT } from '@/lib/home/radar-summary';
import { FEED_ALERT_TYPES } from '@/lib/services/safety/feed-types';

const page = readFileSync('app/safety/page.tsx', 'utf8');
const data = readFileSync('app/_home/data.ts', 'utf8');
const home = readFileSync('app/_home/_HomeV8Client.tsx', 'utf8');
const homeDataCall = data.slice(data.indexOf('export async function getHomeV8Data'));

describe('потолок ленты на /safety выше, чем на главной', () => {
  it('страница /safety запрашивает SAFETY_PAGE_ALERTS_LIMIT, а не пятёрку главной', () => {
    expect(SAFETY_PAGE_ALERTS_LIMIT).toBeGreaterThan(HOME_ALERTS_LIMIT);
    expect(SAFETY_PAGE_ALERTS_LIMIT).toBeGreaterThanOrEqual(32);
    expect(page).toMatch(/getSafetyLiveData\(\{\s*alertsLimit:\s*SAFETY_PAGE_ALERTS_LIMIT\s*\}\)/);
    expect(page).toMatch(/import \{ SAFETY_PAGE_ALERTS_LIMIT \} from '@\/lib\/home\/radar-summary'/);
    expect(page).not.toMatch(/HOME_ALERTS_LIMIT/);
  });

  it('выборка принимает предел параметром; главная по-прежнему берёт HOME_ALERTS_LIMIT', () => {
    expect(data).toMatch(/async function fetchSafety\(alertsLimit: number = HOME_ALERTS_LIMIT\)/);
    expect(data).toMatch(/fetchSafety\(opts\?\.alertsLimit \?\? HOME_ALERTS_LIMIT\)/);
    expect(data).toMatch(/LIMIT \$2/);
    expect(homeDataCall).toMatch(/getSafetyLiveData\(\)/);
    expect(homeDataCall).not.toMatch(/SAFETY_PAGE_ALERTS_LIMIT/);
  });

  it('в решающие типы ленты входят закрытия парков, дорог и погода', () => {
    expect(FEED_ALERT_TYPES).toContain('park_closure');
    expect(FEED_ALERT_TYPES).toContain('road_closure');
    expect(FEED_ALERT_TYPES).toContain('weather');
    expect(FEED_ALERT_TYPES).toContain('park_status_unknown');
  });

  it('при пяти вулканических сводках большей важности закрытия не вытесняются с /safety', () => {
    // Модель бага: сортировка severity DESC, created_at DESC и LIMIT 5.
    const rows = [
      { title: 'KVERT: Шивелуч — авиационный код красный', type: 'ash_cloud', severity: 3 },
      { title: 'Вулкан Ключевской: не приближаться', type: 'volcano', severity: 2 },
      { title: 'Вулкан Крашенинникова: не приближаться', type: 'volcano', severity: 2 },
      { title: 'Вулкан Безымянный: не приближаться', type: 'volcano', severity: 2 },
      { title: 'Вулкан Шивелуч: не приближаться', type: 'volcano', severity: 2 },
      { title: 'Усть-Большерецк: проезд только для спецтранспорта', type: 'road_closure', severity: 2 },
      {
        title: 'Природный парк «Налычево», «Вилючинский», «Южно-Камчатский», «Быстринский», «Ключевской» — маршруты закрыты',
        type: 'park_closure',
        severity: 2,
      },
      { title: 'Росгидромет: ветер — жёлтый уровень (север края)', type: 'weather', severity: 1 },
    ];
    const ranked = [...rows].sort((a, b) => b.severity - a.severity);
    const homeSlice = ranked.slice(0, HOME_ALERTS_LIMIT);
    const safetySlice = ranked.slice(0, SAFETY_PAGE_ALERTS_LIMIT);
    const needed = ['Налычево', 'Усть-Большерецк', 'Росгидромет'];
    for (const needle of needed) {
      expect(homeSlice.some((r) => r.title.includes(needle))).toBe(false);
      expect(safetySlice.some((r) => r.title.includes(needle))).toBe(true);
    }
  });

  it('дизайн ленты на /safety не подменяем: та же AlertsTicker без обрезки списка в клиенте', () => {
    const client = readFileSync('app/safety/_SafetyClient.tsx', 'utf8');
    expect(client).toMatch(/<AlertsTicker alerts=\{live\.safety\.alerts\} \/>/);
    expect(client).not.toMatch(/live\.safety\.alerts\.slice/);
    expect(home).toMatch(/<AlertsTicker alerts=\{safety\.alerts\} lines=\{2\} \/>/);
  });
});
