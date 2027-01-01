import type { Metadata } from 'next';
import { Header } from '@/components/layout/Header';
import { pageContainer } from '@/lib/layout/page-width';
import SharedPost from './_SharedPost';

/** /share — сюда телефон приносит пост из меню «Поделиться» (#5023). */
export const metadata: Metadata = {
  title: 'Поделиться с Кузьмичом',
  robots: { index: false, follow: false },
};

export default function SharePage() {
  return (
    <div className="ds-page">
      <Header flat />
      <main className={`${pageContainer('reading')} py-8`}>
        <SharedPost />
      </main>
    </div>
  );
}
