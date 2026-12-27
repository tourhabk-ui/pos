import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MCP_SERVER_INFO } from '@/lib/mcp/public-tools';

const root = process.cwd();
const MCP_URL = 'https://vedarai.ru/api/mcp';

function read(rel: string): string {
  return readFileSync(resolve(root, rel), 'utf8');
}

function json(rel: string): Record<string, unknown> {
  return JSON.parse(read(rel)) as Record<string, unknown>;
}

/**
 * Официальные схемы Agent Plugins 1.0.0 — дословные копии из
 * github.com/agentplugins/agent-plugins-spec, каталог schemas/1.0.0 (Apache-2.0,
 * коммит 3d00b03, 25.12). Копия в репозитории, чтобы проверка не ходила в сеть.
 */
function agentPluginsSchema(file: 'plugin' | 'mcp'): z.ZodType {
  const schema = json(`tests/fixtures/agent-plugins/1.0.0/${file}.schema.json`);
  if (file === 'mcp') {
    // Zod не умеет `not`; он есть только у переменных окружения локального
    // (stdio) сервера, а у нас сервер удалённый. Остальная схема — целиком.
    const defs = schema.$defs as { stdioServer: { properties: { env: { propertyNames?: unknown } } } };
    delete defs.stdioServer.properties.env.propertyNames;
  }
  return z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
}

const SPEC = 'https://agent-plugins.org/schemas/1.0.0';

describe('agent catalog manifests', () => {
  it('root plugin.json is valid by the official Agent Plugins 1.0.0 schema', () => {
    const schema = agentPluginsSchema('plugin');
    const plugin = json('plugin.json');
    expect(schema.safeParse(plugin).error?.issues ?? []).toEqual([]);
    // Проверка настоящая, а не пустая: схема закрытая и ловит лишнее и чужое.
    expect(schema.safeParse({ ...plugin, mcpServers: {} }).success).toBe(false);
    expect(schema.safeParse({ ...plugin, name: 'Vedar' }).success).toBe(false);
    expect(schema.safeParse({ name: 'vedar' }).success).toBe(false);

    expect(plugin.$schema).toBe(`${SPEC}/plugin.schema.json`);
    expect(plugin.name).toBe('vedar');
    expect(plugin.version).toBe(MCP_SERVER_INFO.version);
  });

  it('root plugin.json says what the server does not do: no key, no instant booking, no payment', () => {
    const text = String(json('plugin.json').description);
    expect(text).toContain(MCP_URL);
    expect(text).toMatch(/MChS/);
    expect(text).toMatch(/no API key/i);
    expect(text).toMatch(/no instant booking and no payment through MCP/i);
    expect(text).toMatch(/traveller reviews and sends each request on the Vedar page/i);
  });

  it('root mcp.json is valid by the same spec version and carries only our server, no headers', () => {
    const schema = agentPluginsSchema('mcp');
    const mcp = json('mcp.json');
    expect(schema.safeParse(mcp).error?.issues ?? []).toEqual([]);
    expect(schema.safeParse({ ...mcp, mcpServers: { vedar: { url: MCP_URL } } }).success).toBe(false);

    // Разные версии в plugin.json и mcp.json отключают MCP у клиента (§7.2.2).
    expect(mcp.$schema).toBe(`${SPEC}/mcp.schema.json`);
    expect(mcp.mcpServers).toEqual({ vedar: { type: 'streamable-http', url: MCP_URL } });
  });

  it('every directory in skills/ is a skill whose name equals the directory (Agent Plugins §7.1)', () => {
    const dirs = readdirSync(resolve(root, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(dirs.length).toBeGreaterThan(0);
    for (const d of dirs) {
      expect(existsSync(resolve(root, 'skills', d.name, 'SKILL.md')), d.name).toBe(true);
      expect(read(`skills/${d.name}/SKILL.md`)).toContain(`\nname: ${d.name}\n`);
    }
  });

  it('official server.json stays in sync with the published MCP version and endpoint', () => {
    const server = json('server.json');
    expect(server.name).toBe('ru.vedarai/mcp');
    expect(server.version).toBe(MCP_SERVER_INFO.version);
    expect(String(server.description).length).toBeLessThanOrEqual(100);
    expect(String(server.description)).toMatch(/MChS/);
    expect(String(server.description)).toMatch(/volcano/i);
    expect(String(server.description)).toMatch(/winter roads/);
    expect(String(server.description)).toMatch(/pass closures/);
    expect(String(server.description)).toMatch(/local tours/);
    expect(String(server.description)).toMatch(/requests, not bookings/i);
    const remotes = server.remotes as Array<{ type: string; url: string }>;
    expect(remotes).toEqual([{ type: 'streamable-http', url: MCP_URL }]);
  });

  it('Cursor plugin manifest uses the official name field and points at the public MCP server', () => {
    const plugin = json('.cursor-plugin/plugin.json');
    expect(plugin.name).toBe('vedar');
    expect(plugin.license).toBe('AGPL-3.0');
    expect(plugin.version).toBe(MCP_SERVER_INFO.version);
    // Корневой mcp.json — формат Agent Plugins; у Cursor свой файл, без type.
    expect(plugin.mcpServers).toBe('.cursor-plugin/mcp.json');
    expect(json(String(plugin.mcpServers))).toEqual({ mcpServers: { vedar: { url: MCP_URL } } });
  });

  it('Claude plugin manifest includes the remote HTTP MCP endpoint', () => {
    const plugin = json('.claude-plugin/plugin.json');
    expect(plugin.name).toBe('vedar');
    expect(plugin.version).toBe(MCP_SERVER_INFO.version);
    const servers = plugin.mcpServers as { vedar: { type: string; url: string } };
    expect(servers.vedar).toEqual({ type: 'http', url: MCP_URL });
  });

  it('Gemini CLI extension manifest uses url and type http', () => {
    const ext = json('gemini-extension.json');
    expect(ext.name).toBe('vedar');
    expect(ext.version).toBe(MCP_SERVER_INFO.version);
    const servers = ext.mcpServers as { vedar: { type: string; url: string } };
    expect(servers.vedar).toEqual({ type: 'http', url: MCP_URL });
  });

  it('root SKILL.md and skills/vedar-kamchatka/SKILL.md share Agent Skills frontmatter', () => {
    for (const rel of ['SKILL.md', 'skills/vedar-kamchatka/SKILL.md']) {
      const text = read(rel);
      expect(text.startsWith('---\n')).toBe(true);
      expect(text).toContain('name: vedar-kamchatka');
      expect(text).toContain('license: AGPL-3.0');
      expect(text).toContain(MCP_URL);
    }
  });
});
