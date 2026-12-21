/**
 * Web-версия MAX открывает мини-приложение во фрейме (21.12.2026): `/m` и
 * `/map/compact` (и подпути) встраиваются только своим сайтом и MAX, остальные
 * страницы остаются с X-Frame-Options: DENY.
 *
 * Судится итог по правилам next.config.js: из всех совпавших правил с одним
 * заголовком Next берёт последнее значение (resolve-routes.js, `resHeaders[key] = value`).
 */
import { describe, expect, it } from 'vitest';
import { pathToRegexp } from 'next/dist/compiled/path-to-regexp';

type Rule = { source: string; headers: Array<{ key: string; value: string }> };

async function effective(pathname: string): Promise<Record<string, string>> {
  const cfg = (await import('../../next.config.js')) as unknown as { default?: { headers: () => Promise<Rule[]> }; headers?: () => Promise<Rule[]> };
  const rules = await (cfg.headers ? cfg.headers() : cfg.default!.headers());
  const out: Record<string, string> = {};
  for (const rule of rules) {
    let re: RegExp;
    try { re = pathToRegexp(rule.source); } catch { continue; }
    if (!re.test(pathname)) continue;
    for (const h of rule.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

const FA = "frame-ancestors 'self' https://max.ru https://web.max.ru";

describe('фрейм web-MAX только для мини-приложения', () => {
  for (const p of ['/m', '/m/trip', '/m/route/abc', '/m/cabinet/guide', '/map/compact']) {
    it(`${p}: без X-Frame-Options DENY, frame-ancestors свой сайт и MAX, мост MAX разрешён`, async () => {
      const h = await effective(p);
      expect(h['x-frame-options'] ?? '').not.toBe('DENY');
      expect(h['content-security-policy']).toContain(FA);
      expect(h['content-security-policy']).toMatch(/script-src [^;]*https:\/\/st\.max\.ru/);
      expect(h['content-security-policy']).not.toContain('frame-ancestors *');
      expect(h['x-content-type-options']).toBe('nosniff');
      expect(h['x-robots-tag']).toBe('noindex, nofollow');
    });
  }

  for (const p of ['/', '/map', '/places', '/mestechko', '/map/compactx', '/routes']) {
    it(`${p}: остаётся X-Frame-Options DENY и без frame-ancestors MAX`, async () => {
      const h = await effective(p);
      expect(h['x-frame-options']).toBe('DENY');
      expect(h['content-security-policy'] ?? '').not.toContain('frame-ancestors');
      expect(h['x-robots-tag'] ?? '').not.toContain('noindex');
    });
  }
});
