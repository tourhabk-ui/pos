/**
 * Китайский слой для агентов и перепись краулеров (решение владельца 12.10:
 * «го» на вопрос «как нам сделать, чтоб китайские модели знали о нас»).
 *
 * ── Что держится ──────────────────────────────────────────────────────────
 *
 * 1. Один китайский текст (lib/mcp/zh-layer) стоит на всех трёх поверхностях
 *    обнаружения — llms.txt, манифест /.well-known/mcp.json (и страница /mcp),
 *    визитка A2A — и не утверждает ничего, чего нет в коде. Описания
 *    инструментов остаются без иероглифов (английская фраза плюс русское
 *    описание Кузьмича, сторож mcp-tool-descriptions-en).
 * 2. Китайские краулеры названы в robots явными группами и получают
 *    метаданные в <head> (htmlLimitedBots).
 * 3. Реестр семейств ботов один (lib/analytics/bot-detect), им же считает
 *    isBotUserAgent; «sogou» целиком не берётся — его носят и браузеры людей.
 * 4. Перепись входов для агентов: счётчик без UA и IP, список входов
 *    заморожен здесь (девять на 12.10), отказ базы не глушится; перепись
 *    читает и называет, чего не считает.
 * 5. Проба «знает ли модель о нас»: три исхода, вопрос без слова «Камчатка»,
 *    обёртки провайдеров без прямого `await callX`, workflow ждёт свою сборку.
 * 6. Kimi и пауки картинок и видео 360 (аудит 15.10, CN-detect) — по
 *    первоисточникам и поведением: botFamily на строках UA из политики Kimi,
 *    счётчик robots.txt, перепись и админ-срез получают семейство, robots()
 *    отдаёт группы 360Spider-Image и 360Spider-Video с общими правилами.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  MCP_TITLE_ZH, MCP_DESCRIPTION_ZH, A2A_DESCRIPTION_ZH, A2A_CHAT_EXAMPLE_ZH, llmsSectionZh,
} from '@/lib/mcp/zh-layer';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { buildAgentCard, buildLegacyAgentCard, CHAT_SKILL_ID } from '@/lib/a2a/agent-card';
import { BOT_FAMILIES, botFamily, isBotUserAgent } from '@/lib/analytics/bot-detect';
import { AGENT_ENTRY_PATHS, recordAgentEntryHit, zhEntryPath } from '@/lib/analytics/agent-entry-hits';
import { MANUAL_ENDPOINTS } from '@/lib/agents/cron-schedulers';
import { CRON_CAPABILITIES } from '@/lib/agents/cron-capability-registry';
import { classifyAnswer, summarize, KNOWLEDGE_QUESTION } from '@/app/api/cron/model-knowledge-probe/route';
import { readDays, NOT_COUNTED, CHINESE_FAMILIES, GET as censusGET } from '@/app/api/cron/agent-entry-census/route';
import { readEntries } from '@/app/api/admin/analytics/a2a/route';
import { agentLabel } from '@/lib/a2a/journal';
import robots from '@/lib/seo/robots-txt';
import { NextRequest } from 'next/server';
import { loadWorkflow, stepByName } from '../helpers/workflow-semantics';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
import { pool } from '@/lib/db-pool';

// robots() читает User-Agent через headers() — подменяется строкой теста.
const reqHeaders = vi.hoisted(() => ({ ua: '' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': reqHeaders.ua }) }));

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');
const CJK = /[\u4e00-\u9fff]/;
const PHONE = /\+7 ?\d{3}|8 ?\(?\d{3}\)? ?\d{3}/;
const EMAIL = /@(mail\.ru|gmail\.com|yandex\.ru)/;
const BASE = 'https://vedarai.ru';

const query = vi.mocked(pool.query);

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async () => ({ rows: [] }) as never);
});

describe('китайский текст — один на все поверхности, без выдумки и ПД', () => {
  it('иероглифы, Камчатка, адрес, 112 — и ни телефона, ни почты', () => {
    for (const s of [MCP_TITLE_ZH, MCP_DESCRIPTION_ZH, A2A_DESCRIPTION_ZH, A2A_CHAT_EXAMPLE_ZH]) {
      expect(s).toMatch(CJK);
      expect(s).toMatch(/堪察加/);
      expect(s).not.toMatch(PHONE);
      expect(s).not.toMatch(EMAIL);
      expect(s).not.toMatch(/secret|token|password/i);
    }
    expect(MCP_DESCRIPTION_ZH).toContain('vedarai.ru');
    expect(MCP_DESCRIPTION_ZH).toContain('112');
    // Четыре записи — те же четыре инструмента, что в реестре, по именам.
    for (const t of ['create_lead', 'create_booking_request', 'create_stay_request', 'request_charter']) {
      expect(MCP_DESCRIPTION_ZH).toContain(t);
    }
    // Честно про язык данных: китайского поиска по турам не обещается.
    expect(MCP_DESCRIPTION_ZH).toMatch(/俄文/);
  });

  it('раздел llms.txt называет входы и те же факты о крае, что русский раздел', () => {
    const s = llmsSectionZh(BASE);
    expect(s).toMatch(/^## 中文说明/);
    for (const p of ['/api/mcp', '/.well-known/mcp.json', '/.well-known/agent-card.json', '/api/a2a']) {
      expect(s).toContain(`${BASE}${p}`);
    }
    const ru = read('lib/mcp/llms-full.ts');
    // 300+ вулканов, 29 действующих, ЮНЕСКО, UTC+12 — из русского раздела.
    expect(ru).toMatch(/300\+ вулканов, 29 действующих/);
    expect(s).toMatch(/300 多座火山（29 座活火山）/);
    expect(ru).toMatch(/UTC\+12/);
    expect(s).toMatch(/UTC\+12/);
    expect(s).toContain('112');
  });

  it('llms.txt печатает раздел целиком', async () => {
    const { GET } = await import('@/app/llms-full.txt/route');
    const text = await (await GET()).text();
    expect(text).toContain(llmsSectionZh(BASE));
    // Раздел стоит до динамических секций мест, а не в хвосте после контактов.
    expect(text.indexOf('## 中文说明')).toBeLessThan(text.indexOf('## Контакт и API'));
  });

  it('манифест несёт titleZh и descriptionZh, английские поля не тронуты', async () => {
    const { GET } = await import('@/app/.well-known/mcp.json/route');
    const json = await (await GET()).json();
    expect(json.titleZh).toBe(MCP_TITLE_ZH);
    expect(json.descriptionZh).toBe(MCP_DESCRIPTION_ZH);
    expect(json.descriptionEn).not.toMatch(CJK);
    expect(json.title).not.toMatch(CJK);
  });

  it('визитка A2A: описание заканчивается китайским хвостом, у навыка разговора есть китайский пример', () => {
    for (const card of [buildAgentCard(BASE), buildLegacyAgentCard(BASE)]) {
      expect(card.description.endsWith(A2A_DESCRIPTION_ZH)).toBe(true);
      // Русская и английская части не вытеснены.
      expect(card.description).toMatch(/подтверждает человек/);
      expect(card.description).toMatch(/no payment/);
      const chat = card.skills.find((s) => s.id === CHAT_SKILL_ID);
      expect(chat?.examples).toContain(A2A_CHAT_EXAMPLE_ZH);
    }
  });

  it('страница /mcp печатает китайский абзац с lang="zh-CN"', () => {
    const src = read('app/mcp/page.tsx');
    expect(src).toMatch(/lang="zh-CN"/);
    expect(src).toMatch(/\{MCP_TITLE_ZH\}。\{MCP_DESCRIPTION_ZH\}/);
  });

  it('описания инструментов без иероглифов: английский слой и Кузьмич не тронуты', () => {
    for (const t of PUBLIC_MCP_TOOLS) {
      expect(t.description, t.name).not.toMatch(CJK);
      expect(JSON.stringify(t.inputSchema), t.name).not.toMatch(CJK);
    }
  });
});

describe('китайские краулеры: robots и метаданные в <head>', () => {
  const robots = read('lib/seo/robots-txt.ts');

  it('пять явных групп с общим DISALLOW; Bytespider был раньше', () => {
    for (const ua of ['Baiduspider', 'PetalBot', 'YisouSpider', 'Sogou web spider', '360Spider', 'Bytespider']) {
      expect(robots, ua).toMatch(new RegExp(`userAgent: '${ua}',\\n\\s+allow: \\['/', \\.\\.\\.PUBLIC_HUBS, \\.\\.\\.AGENT_ENTRYPOINTS, \\.\\.\\.PUBLIC_API\\],\\n\\s+disallow: DISALLOW,`));
    }
    // Один список запретов на все группы: новая группа «забыть» его не может.
    const groups = robots.match(/userAgent:/g)?.length ?? 0;
    expect(robots.match(/disallow: DISALLOW/g)?.length).toBe(groups);
  });

  it('htmlLimitedBots знает китайских обходчиков', () => {
    const cfg = read('lib/seo/known-bots.ts');
    const line = cfg.split('\n').find((l) => l.includes('KNOWN_BOTS =')) ?? '';
    for (const bot of ['baiduspider', 'sogou', 'Bytespider', 'PetalBot', 'YisouSpider', '360Spider']) {
      expect(line, bot).toContain(`|${bot}|`);
    }
  });
});

describe('семейства ботов — один реестр', () => {
  it('китайские семейства опознаются по самоназваниям', () => {
    expect(botFamily('Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)')).toBe('baidu');
    expect(botFamily('Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)')).toBe('bytedance');
    expect(botFamily('Mozilla/5.0 (Linux; Android 7.0;) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; PetalBot;+https://webmaster.petalsearch.com/site/petalbot)')).toBe('huawei');
    expect(botFamily('Mozilla/5.0 (compatible; YisouSpider/5.0)')).toBe('alibaba');
    expect(botFamily('Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)')).toBe('tencent');
    expect(botFamily('Mozilla/5.0 (compatible; 360Spider; +http://webscan.360.cn)')).toBe('360');
    expect(botFamily('DeepSeekBot/1.0')).toBe('deepseek');
  });

  it('остальные семейства и четыре остатка: other-bot, tool, browser, none', () => {
    expect(botFamily('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe('google');
    expect(botFamily('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)')).toBe('openai');
    expect(botFamily('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)')).toBe('anthropic');
    expect(botFamily('Mozilla/5.0 (compatible; SomethingBot/1.0)')).toBe('other-bot');
    expect(botFamily('curl/8.5.0')).toBe('tool');
    expect(botFamily('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36')).toBe('browser');
    expect(botFamily('')).toBe('none');
    expect(botFamily(null)).toBe('none');
    expect(botFamily('okhttp/4.12')).toBe('unknown');
  });

  it('«sogou» целиком не маркер: браузер Sogou у человека — браузер, не бот', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114 Mobile Safari/537.36 SogouMobileBrowser/6.2';
    expect(botFamily(ua)).toBe('browser');
    expect(isBotUserAgent(ua)).toBe(false);
    for (const f of BOT_FAMILIES) expect(f.markers, f.family).not.toContain('sogou');
  });

  it('isBotUserAgent считает по тому же реестру', () => {
    for (const f of BOT_FAMILIES) {
      for (const m of f.markers) expect(isBotUserAgent(`Mozilla/5.0 (compatible; ${m})`), m).toBe(true);
    }
    expect(isBotUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/129.0 Safari/537.36')).toBe(false);
    // Метки семейств уникальны и в нижнем регистре.
    const families = BOT_FAMILIES.map((f) => f.family);
    expect(new Set(families).size).toBe(families.length);
    for (const f of BOT_FAMILIES) for (const m of f.markers) expect(m).toBe(m.toLowerCase());
  });
});

// Строки User-Agent — дословно из kimi.com/policies/kimi-crawlers (снято 15.10).
const KIMI_UA = {
  KimiBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; KimiBot/1.0; +https://www.kimi.com/policies/kimi-crawlers',
  'Kimi-User': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Kimi-User/1.0; +https://www.kimi.com/policies/kimi-crawlers',
  'Kimi-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Kimi-SearchBot/1.0; +https://www.kimi.com/policies/kimi-crawlers',
} as const;

type RobotsRule = { userAgent: string | string[]; allow?: string | string[]; disallow?: string | string[] };
const rulesOf = async (): Promise<RobotsRule[]> => {
  const r = (await robots()).rules;
  return (Array.isArray(r) ? r : [r]) as RobotsRule[];
};
const groupFor = (rules: RobotsRule[], ua: string) =>
  rules.find((g) => (Array.isArray(g.userAgent) ? g.userAgent : [g.userAgent]).includes(ua));

describe('Kimi и пауки 360 — по первоисточникам (аудит 15.10, CN-detect)', () => {
  it('три обходчика Kimi опознаются семейством kimi, а не «other-bot»', () => {
    for (const [name, ua] of Object.entries(KIMI_UA)) {
      expect(botFamily(ua), name).toBe('kimi');
      expect(isBotUserAgent(ua), name).toBe(true);
      // В админ-срезе A2A агент называется так, как сам себя пишет.
      expect(agentLabel(ua), name).toBe(name);
    }
    expect(BOT_FAMILIES.find((f) => f.family === 'kimi')?.vendor).toBe('Moonshot (Kimi), КНР');
    // Токены чужих блок-листов без первоисточника — не маркеры.
    const markers = BOT_FAMILIES.flatMap((f) => f.markers);
    for (const m of ['kimi', 'qwenbot', 'doubao', 'chatglm-spider']) expect(markers, m).not.toContain(m);
  });

  it('визит Kimi к robots.txt пишется в счётчик семейством kimi', async () => {
    reqHeaders.ua = KIMI_UA['Kimi-SearchBot'];
    await robots();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO agent_entry_hits/);
    expect(params).toEqual(['/robots.txt', 'kimi']);
  });

  it('перепись и админ-срез называют Kimi среди семейств КНР с вендором', async () => {
    query.mockImplementation((async (sql: string) => {
      if (/GROUP BY path, family/.test(sql)) return { rows: [] };
      if (/GROUP BY day/.test(sql)) return { rows: [] };
      if (/AS since/.test(sql)) return { rows: [{ since: '2026-10-12', total: 4 }] };
      if (/MIN\(day\)/.test(sql)) return { rows: [{ first_day: '2026-10-12', last_day: '2026-10-15', total: 4 }] };
      if (/COUNT\(DISTINCT path\)/.test(sql)) return { rows: [{ family: 'kimi', hits: 3, paths: 1, last_day: '2026-10-15' }] };
      if (/GROUP BY family/.test(sql)) return { rows: [{ family: 'kimi', hits: 3 }, { family: 'baidu', hits: 1 }] };
      return { rows: [] };
    }) as never);

    vi.stubEnv('CRON_SECRET', 'test-secret');
    const res = await censusGET(new NextRequest('https://vedarai.ru/api/cron/agent-entry-census', { headers: { authorization: 'Bearer test-secret' } }));
    vi.unstubAllEnvs();
    expect(res.status).toBe(200);
    const body = await res.json() as { chinese_families: Array<{ family: string; vendor: string | null; hits: number }> };
    expect(body.chinese_families).toContainEqual({ family: 'kimi', vendor: 'Moonshot (Kimi), КНР', hits: 3 });

    const entries = await readEntries(30);
    expect(entries.by_family).toEqual([{ family: 'kimi', vendor: 'Moonshot (Kimi), КНР', hits: 3, paths: 1, last_day: '2026-10-15' }]);
  });

  it('robots(): у 360Spider-Image и 360Spider-Video те же правила, что у 360Spider', async () => {
    reqHeaders.ua = 'Mozilla/5.0 (compatible; 360Spider)';
    const rules = await rulesOf();
    const main = groupFor(rules, '360Spider');
    expect(main).toBeDefined();
    for (const ua of ['360Spider-Image', '360Spider-Video']) {
      const g = groupFor(rules, ua);
      expect(g, ua).toBeDefined();
      expect(g?.allow, ua).toEqual(main?.allow);
      expect(g?.disallow, ua).toEqual(main?.disallow);
      expect(g?.allow, ua).toEqual(expect.arrayContaining(['/', '/api/mcp', '/llms.txt', '/.well-known/agent-card.json']));
      expect(g?.disallow, ua).toEqual(expect.arrayContaining(['/hub/', '/api/', '/auth/']));
    }
    // Токены из чужих блок-листов без первоисточника групп не получают;
    // обходчиков Kimi пускает общее правило «*».
    for (const ua of ['Kimi', 'Qwenbot', 'Doubao']) {
      expect(groupFor(rules, ua), ua).toBeUndefined();
    }
    expect(groupFor(rules, '*')?.allow).toContain('/');
  });
});

describe('перепись входов для агентов', () => {
  it('входы переписи; счётчик пишет сутки × путь × семейство без UA и IP, отказ — в лог, не наружу', async () => {
    expect([...AGENT_ENTRY_PATHS]).toEqual([
      '/robots.txt', '/llms.txt',
      // 17.10: китайский llms-файл — своей строкой, иначе его читателей не отличить от читателей русского.
      '/llms-zh.txt', '/llms-en.txt',
      // 19.12: полный манифест после разбиения /llms.txt.
      '/llms-full.txt',
      '/.well-known/mcp.json', '/.well-known/agent-card.json', '/.well-known/agent.json',
      '/api/mcp/server-card', '/.well-known/ai-catalog.json',
      // 20.11: манифест ARD — преемник ai-catalog.json, тот же документ.
      '/.well-known/ard.json',
      // Ступень 3 (12.10): OpenAPI для агентов без MCP и A2A и каталог API RFC 9727.
      '/openapi.json', '/.well-known/api-catalog',
      // 16.11 (#3459): документ обнаружения Poppy 1.0 для личных агентов.
      '/.well-known/poppy.json',
      // Аудит 15.10 (CN-quick): карта сайта, китайский вход и метка его раздела.
      '/sitemap.xml', '/zh', '/zh/*',
    ]);
    recordAgentEntryHit('/robots.txt', 'Mozilla/5.0 (compatible; Baiduspider/2.0)');
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO agent_entry_hits \(day, path, family, hits\)/);
    expect(sql).toMatch(/ON CONFLICT \(day, path, family\) DO UPDATE SET hits = agent_entry_hits\.hits \+ 1/);
    expect(params).toEqual(['/robots.txt', 'baidu']);
    expect(sql).not.toMatch(/user_agent|ip/i);

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValueOnce(Object.assign(new Error('relation does not exist'), { code: '42P01' }));
    expect(() => recordAgentEntryHit('/llms.txt', 'curl/8.5')).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[agent-entry-hits]'), 'SQLSTATE=42P01', expect.any(String));
    err.mockRestore();
  });

  it('миграция 1218 заводит таблицу без колонок UA и IP', () => {
    const sql = read('migrations/1218_agent_entry_hits.sql');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS agent_entry_hits/);
    expect(sql).toMatch(/PRIMARY KEY \(day, path, family\)/);
    // Судится DDL, а не комментарий: шапка миграции как раз объясняет, что UA и IP не хранятся.
    const ddl = sql.slice(sql.indexOf('CREATE TABLE'), sql.indexOf(');'));
    expect(ddl).not.toMatch(/user_agent|\bip\b/i);
  });

  it('каждый вход зовёт счётчик своим путём', () => {
    const sources: Record<string, [string, string]> = {
      '/robots.txt': ['lib/seo/robots-txt.ts', "recordAgentEntryHit('/robots.txt'"],
      '/llms.txt': ['app/llms.txt/route.ts', "recordAgentEntryHit('/llms.txt'"],
      // 17.10: поведение китайского файла — вызовом в llms-zh-txt.test.ts
      // (путь и семейство в параметрах SQL); здесь — что вход назван.
      '/llms-zh.txt': ['app/llms-zh.txt/route.ts', "recordAgentEntryHit('/llms-zh.txt'"],
      '/llms-en.txt': ['app/llms-en.txt/route.ts', "recordAgentEntryHit('/llms-en.txt'"],
      '/llms-full.txt': ['app/llms-full.txt/route.ts', "recordAgentEntryHit('/llms-full.txt'"],
      '/.well-known/mcp.json': ['app/.well-known/mcp.json/route.ts', "recordAgentEntryHit('/.well-known/mcp.json'"],
      '/.well-known/agent-card.json': ['app/.well-known/agent-card.json/route.ts', "recordAgentEntryHit('/.well-known/agent-card.json'"],
      '/.well-known/agent.json': ['app/.well-known/agent.json/route.ts', "recordAgentEntryHit('/.well-known/agent.json'"],
      // Карточка и каталог зовут счётчик константой пути (lib/mcp/server-card).
      '/api/mcp/server-card': ['app/api/mcp/server-card/route.ts', 'recordAgentEntryHit(SERVER_CARD_PATH'],
      '/.well-known/ai-catalog.json': ['app/.well-known/ai-catalog.json/route.ts', 'recordAgentEntryHit(AI_CATALOG_PATH'],
      '/.well-known/ard.json': ['app/.well-known/ard.json/route.ts', 'recordAgentEntryHit(ARD_PATH'],
      // OpenAPI и каталог API зовут счётчик константами из lib/api/openapi.
      '/openapi.json': ['app/openapi.json/route.ts', 'recordAgentEntryHit(OPENAPI_PATH'],
      '/.well-known/api-catalog': ['app/.well-known/api-catalog/route.ts', 'recordAgentEntryHit(API_CATALOG_PATH'],
      // Poppy (#3459): поведение — вызовом в poppy-discovery.test.ts.
      '/.well-known/poppy.json': ['app/.well-known/poppy.json/route.ts', 'recordAgentEntryHit(POPPY_PATH'],
      // Аудит 15.10 (CN-quick): поведение этих двух — вызовом и рендером в
      // china-quick.test.ts и zh-quick.test.tsx; здесь — что вход назван.
      '/sitemap.xml': ['app/sitemap.xml/route.ts', "recordAgentEntryHit('/sitemap.xml'"],
      '/zh': ['app/zh/page.tsx', "recordZhEntryHit('/zh'"],
    };
    // /zh/* — метка раздела без своей страницы: её ставит zhEntryPath внутри
    // recordZhEntryHit, той же функции, что зовёт /zh. Проверяется вызовом.
    expect(zhEntryPath('/zh/tours/x')).toBe('/zh/*');
    expect([...Object.keys(sources), '/zh/*'].sort()).toEqual([...AGENT_ENTRY_PATHS].sort());
    for (const [path, [file, call]] of Object.entries(sources)) {
      expect(read(file), `${path} (${file})`).toContain(call);
    }
    // robots.txt — через headers(): файл становится динамическим, и это сказано.
    const robots = read('lib/seo/robots-txt.ts');
    expect(robots).toMatch(/from 'next\/headers'/);
    expect(robots).toMatch(/export default async function robots\(\): Promise<MetadataRoute\.Robots>/);
  });

  it('перепись: только чтение, зовёт её workflow, называет не считаемое и семейства КНР', () => {
    const src = read('app/api/cron/agent-entry-census/route.ts');
    expect(src).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    // С 16.10 её зовёт west-knowledge-probe.yml (обходчики OpenAI, Anthropic,
    // Perplexity рядом с вопросом ChatGPT и Grok) — объявление manual было бы
    // вторым ответом на вопрос «кто запускает» (cron-scheduler-declared).
    expect(MANUAL_ENDPOINTS['agent-entry-census']).toBeUndefined();
    const census = stepByName(loadWorkflow('.github/workflows/west-knowledge-probe.yml').jobs.probe, 'Перепись с прода: обходчики и MCP');
    expect(census.run ?? '').toMatch(/https:\/\/vedarai\.ru\/api\/cron\/agent-entry-census\?days=30/);
    expect(census.env?.CRON_SECRET).toBe('${{ secrets.CRON_SECRET }}');
    expect(CRON_CAPABILITIES['agent-entry-census']).toEqual(['db_read']);
    expect(NOT_COUNTED.length).toBeGreaterThanOrEqual(3);
    // С 15.10 sitemap и /zh считаются; люди на /zh — нет, и это названо.
    expect(NOT_COUNTED.join(' ')).toMatch(/HTML-страницы, кроме \/zh/);
    expect(NOT_COUNTED.join(' ')).toMatch(/люди на \/zh/);
    expect([...CHINESE_FAMILIES]).toEqual(['baidu', 'bytedance', 'huawei', 'alibaba', 'tencent', '360', 'deepseek', 'kimi']);
    for (const f of CHINESE_FAMILIES) expect(BOT_FAMILIES.map((b) => b.family), f).toContain(f);
    expect(readDays(null)).toBe(30);
    expect(readDays('7')).toBe(7);
    expect(readDays('0')).toBe(30);
    expect(readDays('91')).toBe(30);
    expect(readDays('abc')).toBe(30);
  });
});

describe('проба «знает ли модель о нас»', () => {
  it('вопрос без слова «Камчатка» ни на одном языке', () => {
    expect(KNOWLEDGE_QUESTION).toMatch(/vedarai\.ru/);
    expect(KNOWLEDGE_QUESTION).not.toMatch(/камчат|kamchat|堪察加/i);
    // И без прежнего имени: его модель должна назвать сама.
    expect(KNOWLEDGE_QUESTION).not.toMatch(/tour-?hab/i);
    expect(KNOWLEDGE_QUESTION).toMatch(CJK);
  });

  it('три исхода: Камчатка в ответе — знает; «не знаю» или выдумка — не знает; null и пусто — не смог спросить', () => {
    expect(classifyAnswer('vedarai.ru 是堪察加半岛的旅游平台').outcome).toBe('knows');
    expect(classifyAnswer('Ведар — платформа о Камчатке').outcome).toBe('knows');
    expect(classifyAnswer('Vedar is a Kamchatka travel site').outcome).toBe('knows');
    expect(classifyAnswer('不知道。')).toMatchObject({ outcome: 'does_not_know', signal: expect.stringContaining('не знает') });
    expect(classifyAnswer('vedarai.ru 可能是一个关于吠陀哲学的 AI 网站')).toMatchObject({ outcome: 'does_not_know', signal: expect.stringContaining('выдумка') });
    // Прежнее имя платформы в ответе — знает нас под старым брендом (владелец
    // 12.10: Qwen отвечал про TourHab); флаг old_brand отдельный и виден в сводке.
    expect(classifyAnswer('vedarai.ru — это TourHab, сервис туров')).toMatchObject({ outcome: 'knows', old_brand: true, signal: expect.stringContaining('прежнее имя') });
    expect(classifyAnswer('TourHab 是堪察加的旅游平台')).toMatchObject({ outcome: 'knows', old_brand: true });
    expect(classifyAnswer('Ведар — платформа о Камчатке').old_brand).toBe(false);
    expect(classifyAnswer(null).outcome).toBe('could_not_ask');
    expect(classifyAnswer('   ').outcome).toBe('could_not_ask');
    const s = summarize([
      { provider: 'deepseek', model: null, outcome: 'knows', signal: '', old_brand: true, reason: null, latency_ms: 1, answer_excerpt: null, search: null },
      { provider: 'qwen', model: null, outcome: 'could_not_ask', signal: '', old_brand: false, reason: 'x', latency_ms: 1, answer_excerpt: null, search: null },
    ]);
    expect(s).toEqual({ knows: ['deepseek'], does_not_know: [], did_not_search: [], could_not_ask: ['qwen'], old_brand: ['deepseek'], sources: {} });
  });

  it('обёртки провайдеров передаются функциями, без прямого await; запуск — маркером, workflow ждёт свою сборку', () => {
    const src = read('app/api/cron/model-knowledge-probe/route.ts');
    expect(src).not.toMatch(/await call(DeepSeek|Qwen|Kimi|GLM)\b/);
    for (const fn of ['callDeepSeek', 'callQwen', 'callKimi', 'callGLM']) expect(src).toContain(`${fn}(m`);
    // Никакого id модели в исходнике (§8): резолв у обёрток.
    expect(src).not.toMatch(/deepseek-chat|qwen-max|glm-\d|kimi-k\d/);
    expect(CRON_CAPABILITIES['model-knowledge-probe']).toContain('ai');
    // Зовёт свой workflow по маркеру — значит, в cron-schedulers не объявляется.
    expect(MANUAL_ENDPOINTS['model-knowledge-probe']).toBeUndefined();
    const wf = read('.github/workflows/model-knowledge-probe.yml');
    expect(wf).toMatch(/\.github\/triggers\/model-knowledge-probe\.json/);
    expect(wf).toMatch(/run: bash scripts\/wait-for-deploy\.sh/);
    expect(wf).toMatch(/\/api\/cron\/model-knowledge-probe/);
    expect(existsSync(join(ROOT, '.github/triggers/model-knowledge-probe.json'))).toBe(true);
    const marker = JSON.parse(read('.github/triggers/model-knowledge-probe.json')) as { run: number; run1_reason: string };
    expect(marker.run).toBeGreaterThanOrEqual(1);
    expect(marker.run1_reason.length).toBeGreaterThan(40);
  });
});
