// @vitest-environment jsdom
/**
 * Экран «На маршруте» говорит, что человек вошёл в заповедник (#5038), и молчит,
 * когда не знает, где он: грубое положение границу не различает.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProtectedAreaHere } from '@/components/field/ProtectedAreaHere';
import { PROTECTED_AREAS_URL } from '@/lib/map/protected-areas';

const BODY = readFileSync(join(process.cwd(), 'public', PROTECTED_AREAS_URL), 'utf8');
const VALLEY = { lat: 54.4306, lng: 160.1397 };
const row = () => document.querySelector('[data-field-protected-area]');
const fetched = vi.fn(async () => new Response(BODY, { status: 200 }));

beforeEach(() => { fetched.mockClear(); vi.stubGlobal('fetch', fetched); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('строка о территории на экране ведения', () => {
  it('в Долине гейзеров называет заповедник, правило входа и примерность границы', async () => {
    render(<ProtectedAreaHere at={{ ...VALLEY, accuracyM: 12 }} />);
    await screen.findByText('Вы на территории: Кроноцкий заповедник');
    expect(row()?.textContent).toContain('по заявке и разрешению');
    expect(row()?.textContent).toContain('Граница примерная');
  });

  it('вышел за границу — строка уходит и не обещает, что разрешение не нужно', async () => {
    const { rerender } = render(<ProtectedAreaHere at={{ ...VALLEY, accuracyM: 12 }} />);
    await waitFor(() => expect(row()).toBeTruthy());
    rerender(<ProtectedAreaHere at={{ lat: 53.0245, lng: 158.6435, accuracyM: 12 }} />);
    expect(document.body.textContent).toBe('');
  });

  it('положение неизвестно или грубее километра — молчит и файл не просит', () => {
    const { rerender } = render(<ProtectedAreaHere at={null} />);
    rerender(<ProtectedAreaHere at={{ ...VALLEY, accuracyM: 3000 }} />);
    rerender(<ProtectedAreaHere at={{ ...VALLEY, accuracyM: null }} />);
    expect(row()).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });
});
