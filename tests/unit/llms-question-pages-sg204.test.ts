// @vitest-environment node
/**
 * llms.txt называет страницу Ведара для вопросов, по которым ИИ-ассистенты
 * чаще цитируют другие сайты (27.12.2026). Ссылки ведут на существующие
 * страницы из sitemap; новых фактов в строках нет.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));

const PAGES = [
  '/kogda-ehat-na-kamchatku',
  '/dolina-gejzerov-ekskursiya',
  '/medvedi-kamchatki',
  '/fish',
  '/rybalka-na-kamchatke-tury',
  '/chto-vzyat-s-soboj-na-kamchatku',
  '/safety',
  '/articles/goryachie-istochniki',
  '/voshozhdenie-na-avachinskij-vulkan',
  '/articles/zima',
  '/severnoe-siyanie-na-kamchatke',
];

describe('llms.txt: вопросы туристов и страницы Ведара', () => {
  it('полный и компактный файлы ведут с вопросов на страницы', async () => {
    const { GET: full } = await import('@/app/llms-full.txt/route');
    const { GET: compact } = await import('@/app/llms.txt/route');
    const fullText = await (await full()).text();
    const compactText = await (await compact()).text();
    for (const p of PAGES) {
      expect(fullText, p).toContain(`https://vedarai.ru${p}`);
      expect(compactText, p).toContain(`https://vedarai.ru${p}`);
    }
    expect(compactText).toContain('«долина гейзеров как попасть»');
    expect(compactText).toContain('«Камчатка зимой»');
    expect(compactText).not.toMatch(/туроператор Ведар|Ведар — туроператор/);
  });
});
