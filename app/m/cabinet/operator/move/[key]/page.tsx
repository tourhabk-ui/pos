import { MoveScreen } from '@/components/miniapp/app/reschedule';

/** #5013: перенос выезда — выбор дат, проверка, ответы туристов. */
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <MoveScreen key={key} moveKey={key} />;
}
