'use client';

import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { leadPhone } from '@/lib/leads/lead-phone';

/**
 * Телефон в гостевых формах: ошибка видна сразу, как человек вышел из поля, а
 * не после «Отправить». Судит тот же `leadPhone`, что и сервер заявок. Строка
 * под полем стоит всегда — форма под ней не прыгает, когда слова меняются.
 */
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value'> & {
  value: string;
  /** Иконка внутри поля; обёртка с `relative` — здесь, чтобы подсказка её не сдвигала. */
  icon?: ReactNode;
};

export function PhoneInput({ value, icon, onBlur, style, 'aria-invalid': ariaInvalid, 'aria-describedby': describedBy, ...rest }: Props) {
  const hintId = useId();
  const [left, setLeft] = useState(false);
  const bad = left && value.trim() !== '' && leadPhone(value) === null;
  const input = (
    <input
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      {...rest}
      value={value}
      onBlur={(e) => { setLeft(true); onBlur?.(e); }}
      aria-invalid={bad || ariaInvalid || undefined}
      aria-describedby={describedBy ? `${hintId} ${describedBy}` : hintId}
      style={bad ? { ...style, borderColor: 'var(--danger)' } : style}
    />
  );
  return (
    <>
      {icon ? <div className="relative">{icon}{input}</div> : input}
      <p id={hintId} aria-live="polite" className={`mt-1.5 text-xs ${bad ? 'text-[var(--danger)]' : 'text-[var(--text-secondary)]'}`}>
        {bad ? 'Номер неполный или с ошибкой' : 'Номер другой страны начните с «+»'}
      </p>
    </>
  );
}
