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
  expect(container.textContent).toContain('Выезды видны после входа');
  expect(container.textContent).not.toContain('выездов нет');
});

it('operator ok renders calendar', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'ok', role: 'operator', today: '2026-12-22', month: '2026-12', resources: [{ id: '1', title: 'Тур' }], selected: null, days: [{ date: '2026-12-25', state: 'closed' }], counts: { waiting: 3 } }), { status: 200 })));
  const { container } = render(<PartnerRoleScreen role="operator" />);
  await waitFor(() => expect(container.querySelector('[data-miniapp-calendar=operator]')).not.toBeNull(), { timeout: 5000 });
  expect(container.querySelector('[data-date="2026-12-25"]')?.getAttribute('data-state')).toBe('closed');
});

// 23.12: пустой календарь с подписью «Открыт» до входа читался как настоящие даты.
it.each((['guide', 'operator', 'stay', 'carrier'] as const).flatMap((r) => (['guest', 'not_partner', 'failed'] as const).map((o) => [r, o] as const)))('%s, %s — календаря нет', async (role, outcome) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome, role, today: '2026-12-22', month: '2026-12' }), { status: 200 })));
  const { container } = render(<PartnerRoleScreen role={role} />);
  await waitFor(() => expect(container.querySelector(`[data-miniapp-guest=${outcome}]`)).not.toBeNull(), { timeout: 5000 });
  expect(container.querySelector('[data-miniapp-calendar]')).toBeNull();
  if (role === 'guide') expect(container.textContent).toContain({ guest: 'Выезды видны после входа', not_partner: 'привязан кабинет гида', failed: 'Выезды не загрузились' }[outcome]);
});
