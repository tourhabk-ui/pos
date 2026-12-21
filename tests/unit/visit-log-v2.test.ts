/**
 * Доработки журнала заходов (сводное ТЗ 21.12): метки ссылки, целевой шаг,
 * подозрение на автоматику, серверный срез ИИ-краулеров, маркеры 404.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { pageViewUtm, utmFromSearch, utmChip, cleanUtmMarks } from '@/lib/analytics/utm';
import { targetStepForPath, isMaxHref } from '@/lib/analytics/target-step';
import { isSuspectedBot, isEmptyLanding, SUSPECTED_MIN_REPEATS, SUSPECTED_CTE } from '@/lib/analytics/suspected-bot';
import { classifyAiCrawlerHit, aiCrawlerPath, isCountedAiPath, AI_NOT_FOUND_PATH } from '@/lib/analytics/ai-crawler-hits';
import { internalReportKey } from '@/lib/analytics/internal-report-key';
import { createHash } from 'crypto';

const read = (p: string) => readFileSync(p, 'utf8');

describe('метки ссылки', () => {
  it('берёт безопасные метки, включая chatgpt.com', () => {
    expect(utmFromSearch('?utm_source=chatgpt.com&utm_medium=referral&utm_campaign=winter-2027')).toEqual({
      utm_source: 'chatgpt.com', utm_medium: 'referral', utm_campaign: 'winter-2027',
    });
    expect(pageViewUtm('dzen')).toBe('dzen');
  });
  it('не пишет метку с чужими знаками, телефоном и режет длину', () => {
    expect(pageViewUtm('a@b/c')).toBeNull();
    expect(pageViewUtm('<script>')).toBeNull();
    expect(pageViewUtm('79991234567')).toBeNull();
    expect(pageViewUtm('x'.repeat(150))!.length).toBeLessThanOrEqual(100);
    expect(cleanUtmMarks(null)).toEqual({});
  });
  it('чип источника', () => {
    expect(utmChip('dzen', 'article')).toBe('dzen · article');
    expect(utmChip('vk', null)).toBe('vk');
    expect(utmChip(null, null)).toBeNull();
  });
});

describe('целевой шаг', () => {
  it('узнаёт тур, заявку, Кузьмича', () => {
    expect(targetStepForPath('/catalog/tours/lagexp-karymshinskie-termalnye-istochniki')).toBe('tour');
    expect(targetStepForPath('/zh/tours/mestechko-vachkazhets')).toBe('tour');
    expect(targetStepForPath('/request')).toBe('request');
    expect(targetStepForPath('/kuzmich')).toBe('kuzmich');
    expect(targetStepForPath('/catalog/tours')).toBeNull();
    expect(targetStepForPath('/places/gora-sedlo')).toBeNull();
  });
  it('ссылка в MAX', () => {
    expect(isMaxHref('https://max.ru/id4101147649_bot')).toBe(true);
    expect(isMaxHref('https://t.me/x')).toBe(false);
    expect(isMaxHref('https://max.ru.evil.com/')).toBe(false);
  });
});

describe('подозрение на автоматику', () => {
  const base = {
    is_bot: false, is_self: false, client_beacon: true, referrer: null, from_path: null,
    dwell_ms: null, session_views: 1, ip_hash: 'abc',
  };
  it('повтор с одного адреса — подозрение', () => {
    expect(isSuspectedBot({ ...base, address_empty_hits: SUSPECTED_MIN_REPEATS })).toBe(true);
  });
  it('живой одностраничный заход с телефона остаётся человеком', () => {
    expect(isSuspectedBot({ ...base, address_empty_hits: 1 })).toBe(false);
    expect(isSuspectedBot({ ...base, address_empty_hits: 9, dwell_ms: 7000 })).toBe(false);
    expect(isSuspectedBot({ ...base, address_empty_hits: 9, referrer: 'https://yandex.ru/' })).toBe(false);
    expect(isSuspectedBot({ ...base, address_empty_hits: 9, from_path: '/routes' })).toBe(false);
    expect(isSuspectedBot({ ...base, address_empty_hits: 9, session_views: 3 })).toBe(false);
    expect(isSuspectedBot({ ...base, address_empty_hits: 9, ip_hash: null })).toBe(false);
    expect(isEmptyLanding({ ...base, is_self: true })).toBe(false);
  });
  it('CTE не отдаёт хэш адреса наружу в выборке журнала', () => {
    expect(SUSPECTED_CTE).toContain('suspected_bot');
  });
});

describe('серверный срез ИИ-краулеров', () => {
  it('пишет только ИИ-семейства', () => {
    expect(classifyAiCrawlerHit('Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)', '/llms.txt', 200))
      .toEqual({ family: 'openai', path: '/llms.txt', status: 200 });
    expect(classifyAiCrawlerHit('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0', '/kuzmich', 200)?.family).toBe('anthropic');
    expect(classifyAiCrawlerHit('Mozilla/5.0 (compatible; PerplexityBot/1.0)', '/places/gora-sedlo', 200)?.family).toBe('perplexity');
    expect(classifyAiCrawlerHit('Mozilla/5.0 (compatible; OAI-SearchBot/1.0)', '/api/mcp', 200)?.family).toBe('openai');
    expect(classifyAiCrawlerHit('Mozilla/5.0 (compatible; Googlebot/2.1)', '/llms.txt', 200)).toBeNull();
    expect(classifyAiCrawlerHit('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36', '/', 200)).toBeNull();
  });
  it('путь без параметров и ключей, 404 одной меткой, статика не считается', () => {
    expect(aiCrawlerPath('/routes/x?utm_source=a', 200)).toBe('/routes/x');
    expect(aiCrawlerPath('/vote/secret-token', 200)).toBe('/vote');
    expect(aiCrawlerPath('/no-such', 404)).toBe(AI_NOT_FOUND_PATH);
    expect(isCountedAiPath('/_next/static/a.js')).toBe(false);
    expect(isCountedAiPath('/.well-known/agent-card.json')).toBe(true);
    expect(isCountedAiPath('/llms-full.txt')).toBe(true);
  });
  it('ключ доклада совпадает с формулой в start.js', () => {
    const start = read('start.js');
    expect(start).toContain('vedar-ai-crawler-report:');
    expect(internalReportKey('s')).toBe(createHash('sha256').update('vedar-ai-crawler-report:s').digest('hex'));
    expect(internalReportKey(undefined)).toBeNull();
    expect(start).toContain("delete forwardedHeaders[AI_REPORT_HEADER]");
  });
});

describe('флаг 404', () => {
  it('все not-found разделов ставят маркер', () => {
    for (const f of ['app/not-found.tsx', 'app/places/[id]/not-found.tsx', 'app/routes/[id]/not-found.tsx', 'app/catalog/tours/[id]/not-found.tsx']) {
      expect(read(f).includes('NotFoundMarker'), f).toBe(true);
    }
    expect(read('components/shared/NotFoundMarker.tsx')).toContain('data-vedar-not-found');
  });
});

describe('CSV журнала', () => {
  it('новые колонки добавлены, хэшей нет', async () => {
    const m = await import('@/app/api/admin/analytics/visits-export/route');
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) expect(Object.keys(m.HEADERS)).toContain(k);
    expect(m.EXPORT_SQL).not.toMatch(/SELECT[^;]*\bip_hash\b(?![\s\S]*FROM judged)/);
    expect(Object.keys(m.HEADERS)).not.toContain('ip_hash');
  });
});
