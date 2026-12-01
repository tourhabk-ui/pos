import type { Metadata } from 'next';
import { Header } from '@/components/layout/Header';
import RequestClient from './_RequestClient';

export const metadata: Metadata = {
  title: 'Оставить заявку на тур',
  description: 'Подбор туров на Камчатку под ваши даты и интересы: заявку получает менеджер Ведара, Кузьмич предлагает ему туры из каталога.',
  robots: 'index, follow',
  alternates: { canonical: '/request' },
};

export default function RequestPage() {
  return (
    <div className="bg-[var(--bg-primary)] text-[var(--text-primary)] min-h-[100dvh] flex flex-col">
      <Header />
      <RequestClient />
    </div>
  );
}
