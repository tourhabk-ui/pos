// @vitest-environment jsdom
/**
 * Старый автомат поиска операторов снят (#4476, слово владельца 23.12), его
 * очередь осталась архивом: читать можно, менять нельзя, и ложное «Контакт»
 * названо тем, что было на деле, — сообщением администратору.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@/components/auth/Protected', () => ({ Protected: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/admin/shared/Sensitive', () => ({ Sensitive: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/app/hub/admin/outreach/_PartnerGaps', () => ({ default: () => null }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));

import OutreachClient from '@/app/hub/admin/outreach/_OutreachClient';
import * as route from '@/app/api/admin/outreach/route';
import { executeInitiativeEffect } from '@/lib/agents/execution/initiative-executor';

const row = (id: string, status: string, auto: boolean) => ({
  id, company_name: `Компания ${id}`, contact_name: null, email: null, phone: null, website: null,
  source: 'tourprom', source_url: null, status, outreach_text: null, notes: null, contacted_at: null,
  created_at: '2026-06-01T00:00:00Z', updated_at: '2026-06-01T00:00:00Z', auto_contacted: auto,
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('архив очереди «Аутрич»', () => {
  it('ложное «Контакт» названо сообщением администратору, кнопок смены статуса нет', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({
      success: true, data: { rows: [row('1', 'contacted', true), row('2', 'found', false)], total: 2, auto_contacted: 1 },
    }) })));
    const { container } = render(<OutreachClient />);
    await screen.findByText('Компания 1');
    expect(screen.getByText('Сообщено администратору')).toBeTruthy();
    expect(container.textContent).toContain('Компаниям из 1 записей никто не писал');
    // Кнопки — только вкладки фильтра и «Обновить».
    const cards = [...container.querySelectorAll('.ds-card')];
    expect(cards.length).toBe(2);
    for (const c of cards) expect(c.querySelector('button')).toBeNull();
  });

  it('роут только читает', () => {
    expect(Object.keys(route).filter((k) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(k))).toEqual([]);
    expect(typeof route.GET).toBe('function');
  });

  it('исполнителя operator_outreach больше нет: задача этого типа получает отказ', async () => {
    const r = await executeInitiativeEffect({
      approval_id: 'x', executor_agent_id: 'a', action_type: 'operator_outreach', description: '', context: {}, due_date: '',
    });
    expect(r.success).toBe(false);
    expect(r.errors[0]).toContain('Нет executor');
  });
});
