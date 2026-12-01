/**
 * Разведка (intelligence) не постит и не скрейпит (29.11.2026, аудит пользы
 * агентов).
 *
 * 1. Новости тревел-индустрии шли в туристический канал Ведара — это не
 *    контент для туриста. ИИ-новости в @ai_hub_money дублировали scout-digest.
 *    Цикл разведки больше не зовёт публикаторы каналов.
 * 2. Через Firecrawl скрейпились сайты конкурентов (explore-kamchatka.ru,
 *    kam.tours, kamchatkaland.ru) и закрытые Cloudflare блоги. Правило
 *    честности: чужие сайты не скрейпим. Остаются публичные ленты, поиск и
 *    HN Algolia.
 *
 * Сторож по исходнику, как в intel-page-source.test.ts: комментарии вырезаны,
 * поэтому пояснения о снятом коде тест не ломают.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '../..');
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const SERVICE = strip(readFileSync(join(ROOT, 'lib/services/intelligence-monitor.service.ts'), 'utf8'));

describe('intelligence: без постов в каналы', () => {
  it('не импортирует и не зовёт публикаторы каналов', () => {
    expect(SERVICE).not.toMatch(/postTravelNewsToChannel/);
    expect(SERVICE).not.toMatch(/postAINewsToChannel/);
    expect(SERVICE).not.toMatch(/@\/lib\/notifications\/telegram-channel/);
  });

  it('находки по-прежнему идут в память, алерт владельцу и мост evo', () => {
    expect(SERVICE).toMatch(/agentMemory\.remember\(/);
    expect(SERVICE).toMatch(/sendTelegramAlert\(important\)/);
    expect(SERVICE).toMatch(/bridgeMonitorFindings\(/);
  });
});

describe('intelligence: без скрейпа сайтов', () => {
  it('не тянет Firecrawl', () => {
    expect(SERVICE).not.toMatch(/firecrawl/i);
  });

  // Имена в поисковом запросе fallback-домена (Tavily/Brave) — это вопрос
  // поисковику, а не заход на сайт; запрещены именно адреса для загрузки.
  it('не держит адресов сайтов конкурентов для загрузки', () => {
    for (const host of ['explore-kamchatka.ru', 'kam.tours', 'kamchatkaland.ru']) {
      expect(SERVICE).not.toContain(`https://${host}`);
      expect(SERVICE).not.toContain(`http://${host}`);
    }
  });

  it('публичные источники остаются: ленты, страницы из intelligence_sources, HN Algolia', () => {
    expect(SERVICE).toMatch(/fetchFeed\(url\)/);
    expect(SERVICE).toMatch(/fetchPage\(url/);
    expect(SERVICE).toMatch(/searchHackerNews\(/);
  });
});
