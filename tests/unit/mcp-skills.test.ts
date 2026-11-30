/**
 * Навыки публичного MCP — Skills over MCP (SEP-2640, `io.modelcontextprotocol/skills`).
 * Поведенчески, вызовом POST роута, и по реестру lib/mcp/skills/registry.ts.
 *
 * Держит:
 *   · объявление расширения и resources в обеих эпохах (initialize, server/discover);
 *   · skills/list и skills/get: uri, шапка = YAML SKILL.md, манифест с sha256 и
 *     размером ровно тех байтов, что отдаёт resources/read;
 *   · -32602 на чужой uri; правила имени Agent Skills;
 *   · tools/list не изменился (тот же PUBLIC_MCP_TOOLS байт в байт);
 *   · выключатель: false — capabilities `{ tools: {} }` и методы не наши;
 *   · навык называет только существующие инструменты и их аргументы, а
 *     русские фразы-маркеры — те, что есть в инструкции сервера.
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
import {
  MCP_SKILLS_ENABLED, SKILLS_EXTENSION_ID, SKILL_NAME_RE, SKILL_METHODS,
  handleSkillMethod, serverCapabilities, __skillsForTest,
} from '@/lib/mcp/skills/registry';
import { TOUR_PICK_SKILL_DESCRIPTION, TOUR_PICK_SKILL_NAME } from '@/lib/mcp/skills/tour-pick';
import { GET as mcpManifestGet } from '@/app/.well-known/mcp.json/route';

const MODERN = '2026-07-28';
const URI = `skill://${TOUR_PICK_SKILL_NAME}/SKILL.md`;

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

beforeEach(() => { executeKuzmichTool.mockReset().mockResolvedValue('ok'); });
afterEach(() => vi.restoreAllMocks());

describe('объявление расширения', () => {
  it('навыки включены', () => {
    expect(MCP_SKILLS_ENABLED).toBe(true);
  });

  it('initialize (legacy): tools как были, resources и io.modelcontextprotocol/skills {}', async () => {
    const json = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
    expect(json.result.capabilities).toEqual({ tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION_ID]: {} } });
  });

  it('server/discover (modern): то же объявление', async () => {
    const json = await (await modern('server/discover')).json();
    expect(json.result.capabilities.extensions[SKILLS_EXTENSION_ID]).toEqual({});
    expect(json.result.capabilities.resources).toEqual({});
    // directoryRead не объявлен — resources/directory/read клиенту звать нельзя.
    expect(json.result.capabilities.extensions[SKILLS_EXTENSION_ID]).not.toHaveProperty('directoryRead');
  });

  it('манифест /.well-known/mcp.json — те же capabilities, что initialize, и навык kamchatka-tour-pick', async () => {
    const init = await (await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    })).json();
    const manifest = await (await mcpManifestGet(new Request('https://vedarai.ru/.well-known/mcp.json'))).json();
    expect(manifest.capabilities).toEqual(init.result.capabilities);
    expect(manifest.skills).toEqual([
      {
        name: TOUR_PICK_SKILL_NAME,
        description: TOUR_PICK_SKILL_DESCRIPTION,
        uri: URI,
        extension: SKILLS_EXTENSION_ID,
      },
    ]);
  });
});

describe('skills/list, skills/get, resources/read', () => {
  it('legacy skills/list: один навык, полный манифест, без полей кэша 2026-07-28', async () => {
    const json = await (await legacy('skills/list')).json();
    expect(json.result.skills).toHaveLength(1);
    const [skill] = json.result.skills;
    expect(skill.uri).toBe(URI);
    expect(skill.frontmatter.name).toBe(TOUR_PICK_SKILL_NAME);
    expect(skill.resources).toHaveLength(1);
    expect(skill.resources[0].uri).toBe(URI);
    expect(skill.resources[0].digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(json.result).not.toHaveProperty('ttlMs');
    expect(json.result).not.toHaveProperty('resultType');
  });

  it('resources/read отдаёт ровно те байты, чьи digest и size в манифесте; шапка = frontmatter', async () => {
    const list = await (await legacy('skills/list')).json();
    const [skill] = list.result.skills;
    const read = await (await legacy('resources/read', { uri: URI })).json();
    const [content] = read.result.contents;
    expect(content.uri).toBe(URI);
    expect(content.mimeType).toBe('text/markdown');
    expect(sha(content.text)).toBe(skill.resources[0].digest);
    expect(Buffer.byteLength(content.text, 'utf8')).toBe(skill.resources[0].size);
    expect(parseFrontmatter(content.text)).toEqual(skill.frontmatter);
  });

  it('skills/get по uri — та же запись; чужой uri — -32602', async () => {
    const list = await (await legacy('skills/list')).json();
    const got = await (await legacy('skills/get', { uri: URI })).json();
    expect(got.result.skill).toEqual(list.result.skills[0]);
    const bad = await (await legacy('skills/get', { uri: 'skill://nope/SKILL.md' })).json();
    expect(bad.error.code).toBe(-32602);
    const badRead = await (await legacy('resources/read', { uri: 'skill://nope/SKILL.md' })).json();
    expect(badRead.error.code).toBe(-32602);
  });

  it('resources/list и templates/list — файл навыка и пустые шаблоны', async () => {
    const list = await (await legacy('resources/list')).json();
    expect(list.result.resources.map((r: { uri: string }) => r.uri)).toEqual([URI]);
    expect(list.result.resources[0].name).toBe(TOUR_PICK_SKILL_NAME);
    const tpl = await (await legacy('resources/templates/list')).json();
    expect(tpl.result.resourceTemplates).toEqual([]);
  });

  it('modern: resultType, ttlMs, cacheScope у list/get/read; Mcp-Name сверяется с uri', async () => {
    for (const [method, params] of [['skills/list', {}], ['skills/get', { uri: URI }], ['resources/read', { uri: URI }]] as const) {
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
  });

  it('новые методы не пересекаются с инструментами и старыми методами', () => {
    for (const m of ['initialize', 'tools/list', 'tools/call', 'ping', 'server/discover']) expect(SKILL_METHODS.has(m)).toBe(false);
  });
});

describe('выключатель', () => {
  it('false — capabilities как до навыков, методы не наши (роут ответит -32601)', () => {
    expect(serverCapabilities(false)).toEqual({ tools: {} });
    for (const m of SKILL_METHODS) expect(handleSkillMethod(m, { uri: URI }, false)).toBeNull();
    expect(handleSkillMethod('prompts/list', {}, true)).toBeNull();
  });
});

describe('содержание навыка', () => {
  const toolNames = new Set(PUBLIC_MCP_TOOLS.map((t) => t.name));
  const argNames = new Set(PUBLIC_MCP_TOOLS.flatMap((t) => Object.keys((t.inputSchema as { properties?: object }).properties ?? {})));

  for (const accepts of [false, true]) {
    const [{ entry, files }] = __skillsForTest(accepts);
    const text = files[0].text;

    it(`оплата ${accepts ? 'включена' : 'выключена'}: имя по правилам Agent Skills, uri кончается именем`, () => {
      const name = String(entry.frontmatter.name);
      expect(name).toMatch(SKILL_NAME_RE);
      expect(entry.uri).toBe(`skill://${name}/SKILL.md`);
      const description = String(entry.frontmatter.description);
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(1024);
      expect(text.split('\n').length).toBeLessThan(500);
    });

    it(`оплата ${accepts ? 'включена' : 'выключена'}: каждый \`snake_case\` — существующий инструмент или его аргумент`, () => {
      const tokens = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
      expect(tokens.length).toBeGreaterThan(0);
      for (const t of tokens) expect(toolNames.has(t) || argNames.has(t), t).toBe(true);
      for (const must of ['get_tours', 'get_tour_details', 'compare_tours', 'get_tour_availability', 'get_guardian_context', 'safety_status', 'create_booking_request', 'create_lead']) {
        expect(text).toContain(`\`${must}\``);
      }
    });
  }

  it('русские фразы-маркеры — дословно из инструкции сервера (её сторож сверяет их с ответами)', () => {
    const [{ files }] = __skillsForTest(false);
    for (const phrase of ['Мест: …', 'Расписания в системе нет', 'любой день сезона', 'ЗЕЛЁНЫЙ']) {
      expect(files[0].text).toContain(phrase);
      expect(SERVER_INSTRUCTIONS).toContain(phrase);
    }
  });

  it('честность: портал, не агентство; места не обещаются из памяти; человек жмёт «Отправить» сам', () => {
    const [{ files }] = __skillsForTest(false);
    const t = files[0].text;
    expect(t).toMatch(/not a travel agency/);
    expect(t).toMatch(/Never reuse seats/);
    expect(t).toMatch(/press Send themselves/);
    expect(t).toMatch(/не турагентство/);
    expect(t).toMatch(/There is no instant booking/);
  });
});
