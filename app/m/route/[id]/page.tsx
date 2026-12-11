import { RouteScreen } from '@/components/miniapp/app/tourist';

/** 03 Маршрут: запрет или закрытие (красное — только со словом), другой маршрут, МЧС «уточните». */
export default async function MiniAppRoutePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RouteScreen id={id} />;
}
