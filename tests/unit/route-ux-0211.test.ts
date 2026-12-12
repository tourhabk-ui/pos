import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const page = readFileSync('app/routes/[id]/_RouteDetailClient.tsx', 'utf8');
describe('маршруты без фото и первый экран страницы (02.11)', () => {
  // 12.12 (макет Эскиза v2): без фото — контейнера нет вовсе, ни градиента
  // 184 px, ни пустой полосы; вердикт по-прежнему сразу под фактами.
  it('без фото — ни заглушки, ни пустой полосы; вердикт сразу под фактами', () => {
    expect(page).not.toContain('RouteGradientPlaceholder');
    expect(page).toContain('{heroImage && (');
    expect(page.indexOf('data-testid="route-facts"')).toBeLessThan(page.indexOf('RouteVerdict routeId='));
  });
  // 12.12: только ограничения мест самого маршрута, без ленты края
  // («В районе маршрута» убрано) и без «статус не известен».
  it('баннеры безопасности на месте', () => {
    expect(page).toContain('routePlaceAlerts(');
    expect(page).not.toMatch(/route\.zoneAlerts!?\.join/);
    expect(page).toMatch(/RouteVerdict routeId=\{route.id\} data=\{cardVerdict\}/);
  });
});
