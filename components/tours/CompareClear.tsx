'use client';

import { useRouter } from 'next/navigation';
import { clearCompareTours } from '@/lib/tours/compare-selection';

/** «Очистить» на странице сравнения: снимает все туры с устройства и открывает пустое сравнение. */
export function CompareClear({ label = 'Очистить' }: { label?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => { clearCompareTours(); router.replace('/catalog/compare'); }}
      className="ml-auto inline-flex min-h-[44px] items-center px-2 text-sm text-[var(--accent)] underline underline-offset-2"
    >
      {label}
    </button>
  );
}
