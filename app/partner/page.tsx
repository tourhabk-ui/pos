import type { Metadata } from 'next';
import { Header } from '@/components/layout/Header';
import PartnerApplyClient from './_PartnerApplyClient';

/*
 * /partner — заявка на подключение для знакомых партнёров.
 *
 * Слово владельца (23.10): форма для турбизнеса, ссылку на которую он сам
 * даёт. Обновлено 01.12: партнёров берём только знакомых или по договору,
 * поэтому страница не зазывает всех подряд — она закрыта от поисковиков
 * (noindex) и не стоит в sitemap и меню. Ни комиссии, ни процентов, ни чисел
 * людей в группе здесь нет: комиссии нет до апреля 2027, условия — в оферте.
 * Подвал ставит корневой layout (tests/unit/site-footer-ssr.test.tsx).
 */
export const metadata: Metadata = {
  alternates: { canonical: '/partner' },
  title: 'Заявка на подключение к Ведару',
  description:
    'Заявка на подключение к Ведару для туроператоров, гидов, жилья, проката и трансферов Камчатки. Платежей Ведар не принимает: турист платит вам напрямую.',
  robots: { index: false, follow: false },
};

export default function PartnerPage() {
  return (
    <div className="bg-[var(--bg-primary)] text-[var(--text-primary)] min-h-[100dvh]">
      <Header />
      <main className="pt-16">
        <PartnerApplyClient />
      </main>
    </div>
  );
}
