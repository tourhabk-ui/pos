'use client';

import Link from 'next/link';
import FinancePageClient from './_FinancePageClient';
import { paymentsOpen } from '@/lib/payments/launch';
import { financeGateText } from '@/lib/legal/operator-terms';

/** До старта оплат (дата — lib/payments/launch) — спокойная заглушка вместо выплат и реквизитов. */
export default function FinanceGate() {
  if (paymentsOpen()) return <FinancePageClient />;
  return (
    <div className="max-w-xl mx-auto p-4 md:p-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)]/70 backdrop-blur p-6 space-y-3">
        <h1 className="text-lg font-semibold text-[var(--text-primary)]">Финансы</h1>
        <p className="text-sm text-[var(--text-secondary)]">{financeGateText()}</p>
        <Link href="/hub/operator" className="inline-block text-sm hover:underline" style={{ color: 'var(--ocean)' }}>
          Вернуться в кабинет
        </Link>
      </div>
    </div>
  );
}
