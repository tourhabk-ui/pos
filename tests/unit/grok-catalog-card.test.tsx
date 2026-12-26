/**
 * Карточка Grok показывает две причины пустого каталога. Общая надпись
 * «нет ключа или /v1/models недоступен» остаётся у других провайдеров и
 * не подменяет собой уже названную причину.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ModelsClient from '@/app/hub/admin/health/_ModelsClient';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function provider(partial: Record<string, unknown>) {
  return {
    key: 'x',
    label: 'X',
    role: 'роль',
    override_env: 'ENV',
    override: null,
    active: null,
    auto_pick: null,
    eligible_count: 0,
    total_count: 0,
    has_key: false,
    models: [],
    ...partial,
  };
}

function payload(providers: Array<Record<string, unknown>>) {
  return new Response(JSON.stringify({ success: true, providers }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('карточка пустого каталога Grok', () => {
  it('показывает причину OpenRouter и прямого xAI и не называет это отсутствием ключа', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => payload([
      provider({
        key: 'grok',
        label: 'Grok (xAI)',
        role: 'второй флагман',
        catalog_legs: [
          { connection: 'OpenRouter', reason: 'ключ не задан' },
          { connection: 'Прямой xAI', reason: 'HTTP 403' },
        ],
      }),
      provider({ key: 'deepseek', label: 'DeepSeek', role: 'резерв (доступен из РФ)' }),
    ])));
    render(<ModelsClient />);

    const heading = await screen.findByRole('heading', { name: 'Grok (xAI)' });
    const card = heading.closest('section');
    expect(card?.textContent).toContain('OpenRouter:');
    expect(card?.textContent).toContain('ключ не задан');
    expect(card?.textContent).toContain('Прямой xAI:');
    expect(card?.textContent).toContain('HTTP 403');
    expect(card?.textContent).toContain('выдуманный id не подставляется');
    expect(card?.textContent).not.toMatch(/геоблок/);
    expect(card?.textContent).not.toContain('Нет ключа или /v1/models недоступен');

    const deepseek = screen.getByRole('heading', { name: 'DeepSeek' }).closest('section');
    expect(deepseek?.textContent).toContain('Нет ключа или /v1/models недоступен');
    expect(deepseek?.textContent).not.toContain('OpenRouter:');
  });

  it('геоблок на карточке виден только если его уже назвала причина, а не любой 403', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => payload([
      provider({
        key: 'grok',
        label: 'Grok (xAI)',
        role: 'второй флагман',
        catalog_legs: [
          { connection: 'OpenRouter', reason: 'HTTP 403' },
          { connection: 'Прямой xAI', reason: 'геоблок или отказ в доступе (HTTP 403)' },
        ],
      }),
    ])));
    render(<ModelsClient />);
    const card = (await screen.findByRole('heading', { name: 'Grok (xAI)' })).closest('section');
    const items = card?.querySelectorAll('li') ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toBe('OpenRouter: HTTP 403');
    expect(items[0]?.textContent).not.toMatch(/геоблок/);
    expect(items[1]?.textContent).toBe('Прямой xAI: геоблок или отказ в доступе (HTTP 403)');
  });
});
