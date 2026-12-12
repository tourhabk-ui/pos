// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('/about identity and Organization sameAs', () => {
  it('about names MCP endpoint and llms files in three languages', () => {
    const src = readFileSync('app/about/page.tsx', 'utf8');
    expect(src).toContain('https://vedarai.ru/api/mcp');
    expect(src).toContain('/llms.txt');
    expect(src).toContain('/llms-en.txt');
    expect(src).toContain('/llms-zh.txt');
    expect(src).toContain('Model Context Protocol');
    expect(src).toContain('мгновенной брони и оплаты через');
  });
  it('WebSite JSON-LD: name — SITE_NAME («Ведар»), есть alternateName', () => {
    const src = readFileSync('app/layout.tsx', 'utf8');
    const site = src.split('"@type": "WebSite"')[1]?.split('"@type": "Organization"')[0] ?? '';
    expect(site).toContain('"name": SITE_NAME');
    expect(site).toMatch(/"alternateName": \[[^\]]*"Ведар Камчатка"/);
    expect(site).toMatch(/"alternateName": \[[^\]]*"Vedar"/);
    expect(site).toMatch(/"alternateName": \[[^\]]*"vedarai\.ru"/);
    // Организация по-прежнему с полным именем — это другой узел.
    expect(site).not.toContain('"name": "Ведар Камчатка"');
  });

  it('Organization JSON-LD: name «Ведар Камчатка», alternateName включает Vedar', () => {
    const src = readFileSync('app/layout.tsx', 'utf8');
    const org = src.split('"@type": "Organization"')[1] ?? '';
    expect(org).toContain('"name": "Ведар Камчатка"');
    expect(org).toMatch(/"alternateName": \[[^\]]*"Vedar"/);
  });

  it('Organization JSON-LD links GitHub and the MCP registry', () => {
    const src = readFileSync('app/layout.tsx', 'utf8');
    expect(src).toContain("import { ORGANIZATION_PROFILES, ORGANIZATION_SAME_AS } from '@/lib/seo/organization-profiles'");
    expect(src).toContain('"sameAs": ORGANIZATION_SAME_AS');
    expect(src).not.toMatch(/smithery\.ai/i);
    const profiles = readFileSync('lib/seo/organization-profiles.ts', 'utf8');
    for (const u of ['https://t.me/kamchatka_real', 'https://github.com/tourhabk-ui/pos', 'registry.modelcontextprotocol.io', 'https://github.com/tourhabk-ui/vedar-mcp-examples', 'https://t.me/kuzmichai_bot', 'https://max.ru/id4101147649_biz', 'https://max.ru/id4101147649_bot']) {
      expect(profiles).toContain(u);
    }
  });
});
