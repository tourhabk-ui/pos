/**
 * Замер отказов ИИ-агентам по лимиту (#5041, шаг 1): сводка, строка для
 * админки с тремя исходами и блок на странице «Посещаемость».
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { agentRefusalsLine, summarizeAgentRefusals } from '@/lib/analytics/agent-refusals';
import AgentRefusals from '@/app/hub/admin/traffic/_AgentRefusals';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('сводка', () => {
  it('складывает по семействам, показывает только с отказами, больше — выше', () => {
    const s = summarizeAgentRefusals([
      { ua_family: 'ChatGPT-User', refused: 3, total: 100 },
      { ua_family: 'ClaudeBot', refused: 0, total: 50 },
      { ua_family: 'Claude-User', refused: 7, total: 20 },
    ]);
    expect(s).toMatchObject({ total: 170, refused: 10 });
    expect(s.byFamily.map((f) => f.ua_family)).toEqual(['Claude-User', 'ChatGPT-User']);
  });

  it('три исхода строки: нечего замерять, отказов нет, отказы есть', () => {
    expect(agentRefusalsLine(summarizeAgentRefusals([]))).toMatch(/замерять нечего/);
    expect(agentRefusalsLine(summarizeAgentRefusals([{ ua_family: 'X', refused: 0, total: 5 }]))).toMatch(/отказов по лимиту ИИ-агентам нет: 0 из 5/);
    expect(agentRefusalsLine(summarizeAgentRefusals([{ ua_family: 'X', refused: 2, total: 5 }]))).toMatch(/отказ по лимиту 2 раз из 5/);
  });
});

describe('блок в админке', () => {
  it('показывает строку и семейства с отказами', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      success: true, data: summarizeAgentRefusals([{ ua_family: 'Claude-User', refused: 4, total: 40 }]),
    })))));
    render(<AgentRefusals />);
    expect(await screen.findByText(/отказ по лимиту 4 раз из 40/)).toBeTruthy();
    expect(screen.getByText('Claude-User: 4 из 40')).toBeTruthy();
  });

  it('сбой чтения — «не прочитано», а не «отказов нет»', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ success: false }), { status: 500 }))));
    render(<AgentRefusals />);
    expect(await screen.findByText(/не прочитано/)).toBeTruthy();
  });

  it('ответ чужой формы — «не прочитано», страница не падает', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ success: true, data: { visits: 3 } })))));
    render(<AgentRefusals />);
    expect(await screen.findByText(/не прочитано/)).toBeTruthy();
  });
});
