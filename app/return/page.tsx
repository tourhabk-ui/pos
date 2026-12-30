import type { Metadata } from 'next';
import { Suspense } from 'react';
import SosBar from '@/components/shared/SosBar';
import ReturnClient from './ReturnClient';
import { Loader2 } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Отметить возврат',
  robots: 'noindex, nofollow',
};

export default function ReturnPage() {
  return (
    <>
      <SosBar />
      <Suspense fallback={
        <div className="min-h-[100dvh] bg-[var(--bg-primary)] text-[var(--text-primary)] flex items-center justify-center p-6">
          <Loader2 className="w-8 h-8 animate-spin text-[var(--accent)]" />
        </div>
      }>
        <ReturnClient />
      </Suspense>
    </>
  );
}
