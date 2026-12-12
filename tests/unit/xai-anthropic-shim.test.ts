// @vitest-environment node
/**
 * Переходник Claude Code → api.x.ai (scripts/xai-anthropic-shim.mjs).
 * Замер xai-claude-path-probe 11.12 (Claude Code 2.1.319, grok-4.7): api.x.ai
 * отвергал запрос Claude Code двумя 400 — «Invalid message role» (сообщение
 * role=system в messages) и «/required: null is not of type array» (схема
 * инструмента без required). Переходник правит ровно эти два места.
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error — .mjs без типов
import { fixBody } from '../../scripts/xai-anthropic-shim.mjs';

describe('xai-anthropic-shim · fixBody', () => {
  it('переносит role=system из messages в верхний system, порядок остальных сохраняет', () => {
    const out = JSON.parse(fixBody(JSON.stringify({
      model: 'grok-4.7',
      system: [{ type: 'text', text: 'основа' }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'вопрос' }] },
        { role: 'system', content: [{ type: 'text', text: 'напоминание', cache_control: { type: 'ephemeral' } }] },
      ],
    })));
    expect(out.messages.map((m: { role: string }) => m.role)).toEqual(['user']);
    expect(out.system.map((b: { text: string }) => b.text)).toEqual(['основа', 'напоминание']);
  });

  it('строковый system не теряется, строковое тело system-сообщения тоже', () => {
    const out = JSON.parse(fixBody(JSON.stringify({
      system: 'основа',
      messages: [{ role: 'system', content: 'допзапись' }, { role: 'user', content: 'q' }],
    })));
    expect(out.system.map((b: { text: string }) => b.text)).toEqual(['основа', 'допзапись']);
    expect(out.messages).toHaveLength(1);
  });

  it('добавляет required: [] там, где у объекта схемы его нет, включая вложенные', () => {
    const out = JSON.parse(fixBody(JSON.stringify({
      messages: [],
      tools: [
        { name: 'A', input_schema: { type: 'object', properties: { x: { type: 'object', properties: {} } } } },
        { name: 'B', input_schema: { type: 'object', properties: {}, required: ['q'] } },
      ],
    })));
    expect(out.tools[0].input_schema.required).toEqual([]);
    expect(out.tools[0].input_schema.properties.x.required).toEqual([]);
    expect(out.tools[1].input_schema.required).toEqual(['q']);
  });

  it('тело без чего править не меняет по смыслу, а не-JSON отдаёт как есть', () => {
    const body = { model: 'grok-4.7', messages: [{ role: 'user', content: 'hi' }] };
    expect(JSON.parse(fixBody(JSON.stringify(body)))).toEqual(body);
    expect(fixBody('не json')).toBe('не json');
  });
});
