'use client';

import Link from 'next/link';
import { ArrowUpRight, HeartPulse } from 'lucide-react';
import { PULSE_HREF } from './volcano/pulse-anchor';

/**
 * Кнопка «Пульс Ведара» на панели управления (слово владельца 01.12). Ведёт к
 * блоку во вкладке «Агенты» страницы «Работа Volcano OS»; чисел сама не
 * показывает — их читает блок, со своими окнами и источниками.
 */
export default function PulseButton() {
  return (
    <Link
      href={PULSE_HREF}
      className="admin-glass admin-glass--press inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[var(--text-primary)]"
    >
      <HeartPulse className="h-4 w-4 text-[var(--ocean)]" strokeWidth={1.75} aria-hidden />
      Пульс Ведара
      <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden />
    </Link>
  );
}
