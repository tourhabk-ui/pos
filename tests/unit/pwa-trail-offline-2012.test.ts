/**
 * Офлайн и PWA-оболочка навигатора /planning?mode=trail (аудит Эскиза 20.12.2026).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapErrorText } from '@/components/shared/VedarMap';
import { MAPLIBRE_VENDOR_VERSION } from '@/lib/map/maplibre-worker';

const ROOT = process.cwd();
const SW = readFileSync(join(ROOT, 'public/sw.js'), 'utf-8');
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'public/manifest.json'), 'utf-8')) as {
  background_color: string;
  theme_color: string;
  shortcuts: Array<{ name: string; url: string }>;
};
const CLIENT = readFileSync(join(ROOT, 'app/planning/_PlanningClient.tsx'), 'utf-8');
const CSS = readFileSync(join(ROOT, 'app/globals.css'), 'utf-8');
const FOOTER = readFileSync(join(ROOT, 'components/layout/SiteFooter.tsx'), 'utf-8');

describe('PWA-навигатор /planning?mode=trail (20.12)', () => {
  it('воркер MapLibre и его соседний модуль лежат в прекэше FIELD_URLS с повторами', () => {
    const start = SW.indexOf('const FIELD_URLS = [');
    const end = SW.indexOf('];', start);
    const field = SW.slice(start, end);
    expect(field).toContain(`/vendor/maplibre-gl/${MAPLIBRE_VENDOR_VERSION}/maplibre-gl-worker.mjs`);
    expect(field).toContain(`/vendor/maplibre-gl/${MAPLIBRE_VENDOR_VERSION}/maplibre-gl-shared.mjs`);
  });

  it('mapErrorText переводит Worker failed to load на понятный русский текст', () => {
    const msg = mapErrorText({
      message: 'Worker failed to load. Check that the worker URL is correct.',
      mapLoaded: false,
    });
    expect(msg).toBe('Карта не загрузилась офлайн — сохраните пакет карты заранее');
    expect(msg).not.toMatch(/Worker failed/i);
  });

  it('selectRoute сразу синхронизирует crumbsRouteRef, чтобы «Сохранить карту» работала без перезагрузки', () => {
    const selAt = CLIENT.indexOf('function selectRoute(');
    const selEnd = CLIENT.indexOf('fetchRouteWaypoints(r.id);', selAt);
    expect(selAt).toBeGreaterThan(0);
    expect(CLIENT.slice(selAt, selEnd)).toContain('crumbsRouteRef.current = r.id;');
  });

  it('манифест обновлён под Nordic Fjord и содержит ярлыки на Навигатор и SOS', () => {
    expect(MANIFEST.background_color).toBe('#EDF3F7');
    expect(MANIFEST.theme_color).toBe('#0F1F2C');
    const urls = MANIFEST.shortcuts.map((s) => s.url);
    expect(urls).toContain('/planning?mode=trail');
    expect(urls).toContain('/sos');
  });

  it('тёмное стекло навигатора переопределяет --success на контрастный #4ADE80', () => {
    expect(CSS).toMatch(/\.fx-glass-dense\s*\{[\s\S]*?--success:\s*#4ADE80;/);
  });

  it('режим trail скрывает общий подвал сайта и блокирует pull-to-refresh + safe-area сверху', () => {
    expect(FOOTER).toContain("mode') === 'trail'");
    expect(CLIENT).toContain('h-[100dvh] overflow-hidden overscroll-none');
    expect(CLIENT).toContain("env(safe-area-inset-top)");
    expect(CLIENT).toContain('role="tablist"');
  });

  it('Wake Lock перезахватывается после visibilitychange и привязан к активному маршруту', () => {
    expect(CLIENT).toContain('wakeLockActive');
    expect(CLIENT).toContain("document.addEventListener('visibilitychange', onVis)");
  });
});
