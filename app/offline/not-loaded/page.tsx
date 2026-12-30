import type { Metadata } from 'next';
import { LifeBuoy, Map as MapIcon, Mountain, RefreshCw } from 'lucide-react';
import { ErrorEmergencyLinks } from '@/components/shared/ErrorEmergencyLinks';

export const metadata: Metadata = {
  title: 'Страница не загрузилась',
  robots: 'noindex, nofollow',
};

/**
 * Сеть на устройстве есть, а страница не пришла (28.12). Service worker отдаёт
 * этот экран после повтора; без сети — `/sos`, а нет его копии — соседний `/offline`.
 *
 * Повод — снимок владельца: при 4G на весь экран «Связи нет» и огромная 112, и
 * человек решил, что это страница SOS. Здесь первым стоит то, зачем он пришёл, —
 * открыть страницу; звонок 112 и экран SOS — следом, как на экранах ошибок.
 *
 * Без JS и без сети: форма без action просит тот же адрес заново, ссылки —
 * жёсткие `<a>` (почему — в `app/offline/page.tsx`).
 */
export default function PageNotLoaded() {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg-primary)] px-5 py-10 text-[var(--text-primary)]">
      <div className="flex w-full max-w-md flex-col gap-8">
        <div>
          <h1 className="ds-h1">Страница не загрузилась</h1>
          <p className="mt-4 text-[var(--text-secondary)]">
            Телефон видит сеть, но страница не пришла: мы попробовали дважды. Так бывает при слабом сигнале, при включённом VPN или когда не отвечает сам Ведар.
          </p>
          <form method="get" data-offline-retry>
            <button type="submit" className="ds-btn ds-btn-primary mt-4 w-full justify-center">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Обновить страницу
            </button>
          </form>
        </div>

        <ErrorEmergencyLinks />

        <div className="border-t border-[var(--border)] pt-8">
          <p className="mb-2 text-sm text-[var(--text-secondary)]">Откроется и без сети:</p>
          <SavedLink href="/safety/offline" icon={<LifeBuoy className="h-5 w-5" aria-hidden="true" />} label="Инструкции выживания" />
          <SavedLink href="/map" icon={<MapIcon className="h-5 w-5" aria-hidden="true" />} label="Карта" />
          <SavedLink href="/" icon={<Mountain className="h-5 w-5" aria-hidden="true" />} label="Главная" />
        </div>
      </div>
    </main>
  );
}

function SavedLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <a href={href} className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-3 text-sm transition-colors hover:bg-[var(--bg-hover)]">
      {icon}
      {label}
    </a>
  );
}
