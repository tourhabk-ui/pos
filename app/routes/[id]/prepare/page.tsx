import type { Metadata } from 'next';
import PrepareClient from './_PrepareClient';

export const metadata: Metadata = {
  title: 'Подготовка к походу',
  description: 'План подготовки к выходу: маршрут, условия, навигация, вода, одежда, группа, логистика.',
  robots: 'noindex',
};

interface Props {
  params: Promise<{ id: string }>;
}

export default async function PreparePage({ params }: Props) {
  const { id } = await params;
  // Свой экран на каждый маршрут: состояние одного маршрута — ссылка,
  // отметки, ответы — не переезжает на другой (ревью Bugbot, 02.12).
  return <PrepareClient key={id} routeId={id} />;
}
