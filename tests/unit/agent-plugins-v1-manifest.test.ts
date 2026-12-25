/**
 * Корневой манифест Agent Plugins v1 (#4613).
 *
 * Клиенты Agent Plugins (Hermes Agent, Antigravity и др.) читают plugin.json
 * в корне и mcp.json рядом. Схема закрытая: лишнее поле верхнего уровня
 * клиент игнорирует, а любое другое нарушение схемы отклоняет плагин целиком.
 * mcp.json без $schema 1.0.0 или без type у сервера выключает MCP плагина.
 *
 * Сторож держит и совместимость: .cursor-plugin ссылается на тот же mcp.json,
 * поэтому адрес сервера в нём обязан остаться прежним, а манифесты
 * .claude-plugin, .cursor-plugin и gemini-extension.json не меняются.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MCP_SERVER_INFO } from '@/lib/mcp/public-tools';

const root = process.cwd();
const MCP_URL = 'https://vedarai.ru/api/mcp';
const PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
const NAME_PATTERN = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

function json(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(root, rel), 'utf8')) as Record<string, unknown>;
}

describe('Agent Plugins v1: корневой plugin.json', () => {
  const allowed = ['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions'];

  it('объявляет схему 1.0.0 и допустимое имя, без полей вне закрытой схемы', () => {
    const plugin = json('plugin.json');
    expect(plugin.$schema).toBe(PLUGIN_SCHEMA);
    expect(typeof plugin.name).toBe('string');
    const name = plugin.name as string;
    expect(name.length).toBeGreaterThanOrEqual(1);
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name).toMatch(NAME_PATTERN);
    expect(Object.keys(plugin).filter((k) => !allowed.includes(k))).toEqual([]);
  });

  it('версия совпадает с версией MCP-сервера, лицензия та же, что у других манифестов', () => {
    const plugin = json('plugin.json');
    expect(plugin.version).toBe(MCP_SERVER_INFO.version);
    expect(plugin.license).toBe('AGPL-3.0');
    const author = plugin.author as Record<string, unknown>;
    expect(Object.keys(author).filter((k) => !['name', 'email', 'url'].includes(k))).toEqual([]);
    expect(Array.isArray(plugin.keywords)).toBe(true);
  });

  it('описание называет данные Камчатки, адрес MCP без ключа и честно говорит о заявках', () => {
    const d = String(json('plugin.json').description);
    expect(d).toMatch(/MChS/);
    expect(d).toMatch(/volcano/i);
    expect(d).toMatch(/routes/i);
    expect(d).toMatch(/tours/i);
    expect(d).toContain(MCP_URL);
    expect(d).toMatch(/no API key/i);
    expect(d).toMatch(/no payment/i);
    expect(d).toMatch(/no instant booking/i);
    expect(d).toMatch(/confirms each request personally/i);
  });
});

describe('Agent Plugins v1: корневой mcp.json', () => {
  it('соответствует схеме mcp.json 1.0.0 и объявляет Streamable HTTP сервер Ведара', () => {
    const mcp = json('mcp.json');
    expect(mcp.$schema).toBe(MCP_SCHEMA);
    expect(Object.keys(mcp).sort()).toEqual(['$schema', 'mcpServers']);
    const servers = mcp.mcpServers as Record<string, Record<string, unknown>>;
    expect(servers.vedar).toEqual({ type: 'streamable-http', url: MCP_URL });
  });

  it('плагин Cursor по-прежнему находит тот же адрес сервера', () => {
    const cursor = json('.cursor-plugin/plugin.json');
    expect(cursor.mcpServers).toBe('mcp.json');
    const servers = json('mcp.json').mcpServers as { vedar: { url: string } };
    expect(servers.vedar.url).toBe(MCP_URL);
  });
});

describe('Agent Plugins v1: README', () => {
  it('коротко описывает установку одной командой и честно говорит о заявках', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const start = readme.indexOf('### Agent Plugins v1');
    expect(start).toBeGreaterThan(-1);
    const section = readme.slice(start, readme.indexOf('### Documentation', start));
    expect(section).toContain('plugin.json');
    expect(section).toContain('hermes plugins install tourhabk-ui/pos');
    expect(section).toContain('agy plugin install https://github.com/tourhabk-ui/pos');
    expect(section).toContain(MCP_URL);
    expect(section).toMatch(/не принимают оплату/);
    expect(section).toMatch(/не создают мгновенную бронь/);
    expect(section).toMatch(/подтверждает сам турист/);
  });
});
