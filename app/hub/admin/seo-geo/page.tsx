import type { Metadata } from 'next';
import SeoGeoClient from './_SeoGeoClient';

export const metadata: Metadata = {
  title: 'SEO и ИИ-поиск | Админ',
  description: 'Замеры видимости Ведара в поиске и ответах ИИ, задачи Сыщика',
  robots: 'noindex, nofollow',
};

export default function AdminSeoGeoPage() {
  return <SeoGeoClient />;
}
