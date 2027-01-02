/**
 * Навыки публичного MCP — Skills over MCP (SEP-2640, `io.modelcontextprotocol/skills`).
 * Поведенчески, вызовом POST роута, и по реестру lib/mcp/skills/registry.ts.
 *
 * Держит:
 *   · объявление расширения и resources в обеих эпохах (initialize, server/discover);
 *   · skills/list и skills/get: uri, шапка = YAML SKILL.md, манифест с sha256 и
 *     размером ровно тех байтов, что отдаёт resources/read (неверный digest — красный);
 *   · -32602 на чужой uri; правила имени Agent Skills;
 *   · tools/list не изменился (тот же PUBLIC_MCP_TOOLS байт в байт);
 *   · выключатель: false — capabilities `{ tools: {} }` и методы не наши;
 *   · навык называет только существующие инструменты и их аргументы, а
 *     русские фразы-маркеры — те, что есть в инструкции сервера;
 *   · в kamchatka-route-safety-check есть правило «запрет не ослаблять»
 *     (убрать фразу — тест краснеет).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';

const { executeKuzmichTool } = vi.hoisted(() => ({ executeKuzmichTool: vi.fn() }));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool }));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({ query: vi.fn(async () => ({ rows: [] })), release: vi.fn() })),
  },
}));

import { POST } from '@/app/api/mcp/route';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { SERVER_INSTRUCTIONS } from '@/lib/mcp/server-instructions';
import { MCHS_REGISTRATION_LEAD } from '@/lib/facts/kamchatka';
import {
  MCP_SKILLS_ENABLED, SKILLS_EXTENSION_ID, SKILL_NAME_RE, SKILL_METHODS,
  handleSkillMethod, serverCapabilities, publicSkillCards, __skillsForTest,
} from '@/lib/mcp/skills/registry';
import { TOUR_PICK_SKILL_DESCRIPTION, TOUR_PICK_SKILL_NAME } from '@/lib/mcp/skills/tour-pick';
import {
  ROUTE_SAFETY_SKILL_DESCRIPTION, ROUTE_SAFETY_SKILL_NAME,
  ROUTE_SAFETY_NO_SOFTEN_EN, ROUTE_SAFETY_NO_SOFTEN_RU,
} from '@/lib/mcp/skills/route-safety';
import { GET as mcpManifestGet } from '@/app/.well-known/mcp.json/route';

const MODERN = '2026-07-28';
const TOUR_URI = `skill://${TOUR_PICK_SKILL_NAME}/SKILL.md`;
const SAFETY_URI = `skill://${ROUTE_SAFETY_SKILL_NAME}/SKILL.md`;
const SKILL_URIS = [TOUR_URI, SAFETY_URI];
const SKILL_NAMES = [TOUR_PICK_SKILL_NAME, ROUTE_SAFETY_SKILL_NAME];

let ipCounter = 0;
function post(body: unknown, headers: Record<string, string> = {}) {
  ipCounter += 1;
  return POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.0.${ipCounter % 250}`, ...headers },
    body: JSON.stringify(body),
  }));
}
function legacy(method: string, params: Record<string, unknown> = {}) {
  return post({ jsonrpc: '2.0', id: 1, method, params }, { 'mcp-protocol-version': '2025-11-25' });
}
function modern(method: string, params: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { 'mcp-protocol-version': MODERN, 'mcp-method': method };
  if (method === 'resources/read' && typeof params.uri === 'string') headers['mcp-name'] = params.uri;
  return post({
    jsonrpc: '2.0', id: 7, method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'SkillsTest', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  }, headers);
}
const sha = (text: string) => `sha256:${createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')}`;

/** Простая YAML-шапка этого модуля: ключ: "строка" и вложенный уровень. */
function parseFrontmatter(md: string): Record<string, unknown> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!m) throw new Error('нет шапки');
  const out: Record<string, unknown> = {};
  let nested: Record<string, unknown> | null = null;
  for (const line of m[1].split('\n')) {
    const top = /^([a-z-]+):(?: (.*))?$/.exec(line);
    const sub = /^ {2}([a-z-]+): (.*)$/.exec(line);
    if (top) {
      if (top[2] === undefined) { nested = {}; out[top[1]] = nested; } else { nested = null; out[top[1]] = JSON.parse(top[2]); }
    } else if (sub && nested) nested[sub[1]] = JSON.parse(sub[2]);
    else throw new Error(`строка шапки не разобрана: ${line}`);
  }
  return out;
}

function skillNamed(accepts: boolean, name: string) {
  const found = __skillsForTest(accepts).find((s) => String(s.entry.frontmatter.name) === name);
  if (!found) throw new Error(`нет навыка ${name}`);
  return found;
}

beforeEach(() => { executeKuzmichTool.mockReset().mockResolvedValue('ok'); });
afterEach(() => vi.restoreAllMocks());

describe('объявление расширения', () => {
  it('навыки включены', () => {
    expect(MCP_SKILLS_ENABLED).toBe(true);
  });

  it('initialize (legacy): tools как были, resources и io.modelcontextprotocol/skills {}', async () => {
    const json = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
    expect(json.result.capabilities).toEqual({ tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION_ID]: {}, 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } });
  });

  it('server/discover (modern): то же объявление', async () => {
    const json = await (await modern('server/discover')).json();
    expect(json.result.capabilities.extensions[SKILLS_EXTENSION_ID]).toEqual({});
    expect(json.result.capabilities.resources).toEqual({});
    // directoryRead не объявлен — resources/directory/read клиенту звать нельзя.
    expect(json.result.capabilities.extensions[SKILLS_EXTENSION_ID]).not.toHaveProperty('directoryRead');
  });

  it('манифест /.well-known/mcp.json — те же capabilities, что initialize, и оба навыка', async () => {
    const init = await (await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    })).json();
    const manifest = await (await mcpManifestGet(new Request('https://vedarai.ru/.well-known/mcp.json'))).json();
    expect(manifest.capabilities).toEqual(init.result.capabilities);
    expect(manifest.skills).toEqual(publicSkillCards());
    expect(manifest.skills.map((s: { name: string }) => s.name)).toEqual(SKILL_NAMES);
    expect(manifest.skills).toEqual([
      {
        name: TOUR_PICK_SKILL_NAME,
        description: TOUR_PICK_SKILL_DESCRIPTION,
        uri: TOUR_URI,
        extension: SKILLS_EXTENSION_ID,
      },
      {
        name: ROUTE_SAFETY_SKILL_NAME,
        description: ROUTE_SAFETY_SKILL_DESCRIPTION,
        uri: SAFETY_URI,
        extension: SKILLS_EXTENSION_ID,
      },
    ]);
    expect(manifest.tools).toHaveLength(PUBLIC_MCP_TOOLS.length);
    expect(PUBLIC_MCP_TOOLS.map((t) => t.name)).toContain('get_flight_board');
  });
});

describe('skills/list, skills/get, resources/read', () => {
  it('legacy skills/list: два навыка, полный манифест, без полей кэша 2026-07-28', async () => {
    const json = await (await legacy('skills/list')).json();
    expect(json.result.skills).toHaveLength(2);
    expect(json.result.skills.map((s: { uri: string }) => s.uri)).toEqual(SKILL_URIS);
    for (const skill of json.result.skills) {
      expect(skill.resources).toHaveLength(1);
      expect(skill.resources[0].uri).toBe(skill.uri);
      expect(skill.resources[0].digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
    expect(json.result.skills[0].frontmatter.name).toBe(TOUR_PICK_SKILL_NAME);
    expect(json.result.skills[1].frontmatter.name).toBe(ROUTE_SAFETY_SKILL_NAME);
    expect(json.result).not.toHaveProperty('ttlMs');
    expect(json.result).not.toHaveProperty('resultType');
  });

  it('resources/read отдаёт ровно те байты, чьи digest и size в манифесте; шапка = frontmatter', async () => {
    const list = await (await legacy('skills/list')).json();
    expect(list.result.skills).toHaveLength(2);
    for (const skill of list.result.skills) {
      const read = await (await legacy('resources/read', { uri: skill.uri })).json();
      const [content] = read.result.contents;
      expect(content.uri).toBe(skill.uri);
      expect(content.mimeType).toBe('text/markdown');
      expect(sha(content.text)).toBe(skill.resources[0].digest);
      expect(Buffer.byteLength(content.text, 'utf8')).toBe(skill.resources[0].size);
      expect(parseFrontmatter(content.text)).toEqual(skill.frontmatter);
    }
  });

  it('неверный digest не совпадает с байтами ответа', async () => {
    const list = await (await legacy('skills/list')).json();
    const skill = list.result.skills.find((s: { uri: string }) => s.uri === SAFETY_URI);
    const read = await (await legacy('resources/read', { uri: SAFETY_URI })).json();
    const digest = skill.resources[0].digest as string;
    const wrong = `sha256:${'0'.repeat(64)}`;
    expect(digest).not.toBe(wrong);
    expect(sha(read.result.contents[0].text)).not.toBe(wrong);
    expect(sha(read.result.contents[0].text)).toBe(digest);
  });

  it('skills/get по uri — та же запись; чужой uri — -32602', async () => {
    const list = await (await legacy('skills/list')).json();
    for (const skill of list.result.skills) {
      const got = await (await legacy('skills/get', { uri: skill.uri })).json();
      expect(got.result.skill).toEqual(skill);
    }
    const bad = await (await legacy('skills/get', { uri: 'skill://nope/SKILL.md' })).json();
    expect(bad.error.code).toBe(-32602);
    const badRead = await (await legacy('resources/read', { uri: 'skill://nope/SKILL.md' })).json();
    expect(badRead.error.code).toBe(-32602);
  });

  it('resources/list и templates/list — файлы обоих навыков, карточка MCP Apps и пустые шаблоны', async () => {
    const list = await (await legacy('resources/list')).json();
    // После навыков — ресурс карточки туров MCP Apps (#5018, tests/unit/mcp-tours-app.test.ts).
    expect(list.result.resources.map((r: { uri: string }) => r.uri)).toEqual([...SKILL_URIS, 'ui://vedar/tours.html']);
    expect(list.result.resources.map((r: { name: string }) => r.name)).toEqual([...SKILL_NAMES, 'vedar-tours']);
    const tpl = await (await legacy('resources/templates/list')).json();
    expect(tpl.result.resourceTemplates).toEqual([]);
  });

  it('modern: resultType, ttlMs, cacheScope у list/get/read; Mcp-Name сверяется с uri', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ['skills/list', {}],
      ['skills/get', { uri: TOUR_URI }],
      ['skills/get', { uri: SAFETY_URI }],
      ['resources/read', { uri: TOUR_URI }],
      ['resources/read', { uri: SAFETY_URI }],
    ];
    for (const [method, params] of calls) {
      const res = await modern(method, params);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.result.resultType).toBe('complete');
      expect(json.result.ttlMs).toBeGreaterThan(0);
      expect(json.result.cacheScope).toBe('public');
    }
  });
});

describe('инструменты не изменились', () => {
  it('legacy и modern tools/list — тот же PUBLIC_MCP_TOOLS байт в байт', async () => {
    const l = await (await legacy('tools/list')).json();
    expect(JSON.stringify(l.result.tools)).toBe(JSON.stringify(PUBLIC_MCP_TOOLS));
    const m = await (await modern('tools/list')).json();
    expect(JSON.stringify(m.result.tools)).toBe(JSON.stringify(PUBLIC_MCP_TOOLS));
    expect(PUBLIC_MCP_TOOLS.map((t) => t.name)).toContain('get_flight_board');
  });

  it('новые методы не пересекаются с инструментами и старыми методами', () => {
    for (const m of ['initialize', 'tools/list', 'tools/call', 'ping', 'server/discover']) expect(SKILL_METHODS.has(m)).toBe(false);
  });
});

describe('выключатель', () => {
  it('false — capabilities как до навыков, методы не наши (роут ответит -32601)', () => {
    expect(serverCapabilities(false)).toEqual({ tools: {} });
    expect(publicSkillCards(false)).toEqual([]);
    for (const m of SKILL_METHODS) expect(handleSkillMethod(m, { uri: TOUR_URI }, false)).toBeNull();
    expect(handleSkillMethod('prompts/list', {}, true)).toBeNull();
  });
});

describe('содержание навыка', () => {
  const toolNames = new Set(PUBLIC_MCP_TOOLS.map((t) => t.name));
  const argNames = new Set(PUBLIC_MCP_TOOLS.flatMap((t) => Object.keys((t.inputSchema as { properties?: object }).properties ?? {})));

  for (const accepts of [false, true]) {
    for (const skillName of SKILL_NAMES) {
      it(`оплата ${accepts ? 'включена' : 'выключена'}: ${skillName} — имя по правилам Agent Skills, uri кончается именем`, () => {
        const { entry, files } = skillNamed(accepts, skillName);
        const name = String(entry.frontmatter.name);
        expect(name).toMatch(SKILL_NAME_RE);
        expect(entry.uri).toBe(`skill://${name}/SKILL.md`);
        const description = String(entry.frontmatter.description);
        expect(description.length).toBeGreaterThan(0);
        expect(description.length).toBeLessThanOrEqual(1024);
        expect(files[0].text.split('\n').length).toBeLessThan(500);
      });

      it(`оплата ${accepts ? 'включена' : 'выключена'}: ${skillName} — каждый \`snake_case\` — существующий инструмент или его аргумент`, () => {
        const { files } = skillNamed(accepts, skillName);
        const text = files[0].text;
        const tokens = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
        expect(tokens.length).toBeGreaterThan(0);
        for (const tok of tokens) expect(toolNames.has(tok) || argNames.has(tok), tok).toBe(true);
      });
    }
  }

  it('подбор тура называет нужные инструменты', () => {
    const { files } = skillNamed(false, TOUR_PICK_SKILL_NAME);
    const text = files[0].text;
    for (const must of ['get_tours', 'get_tour_details', 'compare_tours', 'get_tour_availability', 'get_guardian_context', 'safety_status', 'create_booking_request', 'create_lead']) {
      expect(text).toContain(`\`${must}\``);
    }
  });

  it('проверка маршрута называет инструменты статуса, МЧС, погоды, вулканов; дороги отдельным инструментом нет', () => {
    const { files } = skillNamed(false, ROUTE_SAFETY_SKILL_NAME);
    const text = files[0].text;
    for (const must of ['get_guardian_context', 'get_place_info', 'safety_status', 'get_weather', 'get_volcano_status']) {
      expect(text).toContain(`\`${must}\``);
    }
    expect(text).toMatch(/There is no separate road tool/);
    expect(text).toMatch(/Отдельного инструмента дороги нет/);
  });

  it('русские фразы-маркеры подбора тура — дословно из инструкции сервера (её сторож сверяет их с ответами)', () => {
    const { files } = skillNamed(false, TOUR_PICK_SKILL_NAME);
    for (const phrase of ['Есть места', 'Расписания в системе нет', 'любой день сезона', 'не подтверждены оператором', 'ЗЕЛЁНЫЙ']) {
      expect(files[0].text).toContain(phrase);
      expect(SERVER_INSTRUCTIONS).toContain(phrase);
    }
  });

  it('честность подбора тура: портал, не агентство; места не обещаются из памяти; человек жмёт «Отправить» сам', () => {
    const { files } = skillNamed(false, TOUR_PICK_SKILL_NAME);
    const t = files[0].text;
    expect(t).toMatch(/not a travel agency/);
    expect(t).toMatch(/Never reuse seats/);
    expect(t).toMatch(/press Send themselves/);
    expect(t).toMatch(/не турагентство/);
    expect(t).toMatch(/There is no instant booking/);
  });

  it('проверка маршрута: запрет не ослаблять — фраза есть в тексте; убрать её — этот тест краснеет', () => {
    const { files } = skillNamed(false, ROUTE_SAFETY_SKILL_NAME);
    const t = files[0].text;
    expect(t).toMatch(/Never soften "not today"/);
    expect(t).toMatch(/Never reinterpret a prohibition as permission to go/);
    expect(t).toMatch(/Запрет не ослабляй/);
    expect(t).toMatch(/не перетолковывай в «можно»/);
    expect(t).toContain(ROUTE_SAFETY_NO_SOFTEN_EN);
    expect(t).toContain(ROUTE_SAFETY_NO_SOFTEN_RU);
    expect(ROUTE_SAFETY_NO_SOFTEN_EN.length).toBeGreaterThan(20);
    expect(ROUTE_SAFETY_NO_SOFTEN_RU.length).toBeGreaterThan(20);
  });

  it('проверка маршрута: нет данных — не выходите без сверки; контакты 112 и форма МЧС из справочника', () => {
    const { files } = skillNamed(false, ROUTE_SAFETY_SKILL_NAME);
    const t = files[0].text;
    expect(t).toMatch(/do not know/);
    expect(t).toMatch(/not to go out until they have checked with official sources/);
    expect(t).toContain('не знаю, не выходите без сверки');
    expect(t).toMatch(/Emergency number in Kamchatka: 112/);
    expect(t).toContain(MCHS_REGISTRATION_LEAD.formUrl);
    expect(t).toContain(MCHS_REGISTRATION_LEAD.sourceUrl);
    expect(t).toMatch(/There is no instant booking/);
    expect(t).toMatch(/does not quote prices or seats/);
    expect(t).toMatch(/Never reuse a safety call/);
  });
});
