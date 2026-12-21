// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
vi.mock('next/navigation', () => ({ usePathname: () => '/m/cabinet/guide', useRouter: () => ({ replace: () => {}, push: () => {} }) }));
import { PartnerRoleScreen } from '@/components/miniapp/app/partner-roles';

it('guide guest renders both buttons', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'guest', role: 'guide', today: '2026-12-22', month: '2026-12' }), { status: 200 })));
  const { container } = render(<PartnerRoleScreen role="guide" />);
  await waitFor(() => expect(container.querySelector('[data-guide-write]')).not.toBeNull(), { timeout: 5000 });
  expect(container.querySelector('[data-guide-call]')).not.toBeNull();
  expect(container.textContent).toContain('Написать');
  expect(container.textContent).toContain('Позвонить');
  expect(container.querySelector('[data-miniapp-guest]')).not.toBeNull();
});

it('operator ok renders calendar', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'ok', role: 'operator', today: '2026-12-22', month: '2026-12', resources: [{ id: '1', title: 'Тур' }], selected: null, days: [{ date: '2026-12-25', state: 'closed' }], counts: { waiting: 3 } }), { status: 200 })));
  const { container } = render(<PartnerRoleScreen role="operator" />);
  await waitFor(() => expect(container.querySelector('[data-miniapp-calendar=operator]')).not.toBeNull(), { timeout: 5000 });
  expect(container.querySelector('[data-date="2026-12-25"]')?.getAttribute('data-state')).toBe('closed');
});
