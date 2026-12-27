/**
 * Строка под галочкой согласия (слово владельца 27.12 «да», по снимку):
 * согласие даёт человек, а не ИИ-помощник. Агент, который смотрит на экран и
 * нажимает кнопки, атрибутов формы не видит — эту строку он прочтёт.
 *
 * Судится рендером: строка видна у каждого вида согласия, читается вместе с
 * галочкой, а в текст самого согласия (и его версию) не входит.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PdConsentCheckbox, PD_CONSENT_SELF_NOTE } from '@/components/legal/PdConsentCheckbox';
import { consentWording, type PdConsentPurpose } from '@/lib/legal/pd-consent';

afterEach(cleanup);

const PURPOSES: PdConsentPurpose[] = ['operator', 'operators', 'stay', 'carrier', 'gear', 'rental'];

describe('согласие даёт человек, а не ИИ-помощник', () => {
  it.each(PURPOSES)('строка видна и привязана к галочке: %s', (purpose) => {
    render(<PdConsentCheckbox id="c1" purpose={purpose} checked={false} onChange={vi.fn()} />);
    const note = screen.getByText('Согласие даёте вы, а не ИИ-помощник.');
    expect(screen.getByRole('checkbox').getAttribute('aria-describedby')).toBe(note.id);
  });

  it.each(PURPOSES)('в подпись галочки и в текст согласия строка не входит: %s', (purpose) => {
    render(<PdConsentCheckbox id="c1" purpose={purpose} checked={false} onChange={vi.fn()} />);
    const label = document.querySelector('label[for="c1"]') as HTMLLabelElement;
    expect(label.textContent).toContain(consentWording(purpose).text);
    expect(label.textContent).not.toContain('ИИ-помощник');
    expect(consentWording(purpose).text).not.toContain(PD_CONSENT_SELF_NOTE);
  });

  it('в форме главной вид тот же: строка не абзац и отступа паддингом не держит (ревью #4742)', () => {
    // Стили главной: `.v7 *{padding:0}` и `.v7 .lead p{font:15px;margin-top:9px}`.
    render(<PdConsentCheckbox id="c1" checked={false} onChange={vi.fn()} />);
    const note = screen.getByText(PD_CONSENT_SELF_NOTE);
    expect(note.closest('p')).toBeNull();
    expect(note.parentElement!.className).not.toMatch(/\bpl-/);
  });

  it('нажатие на строку галочку не ставит: согласие — только самой галочкой', () => {
    const onChange = vi.fn();
    render(<PdConsentCheckbox id="c1" checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByText(PD_CONSENT_SELF_NOTE));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
