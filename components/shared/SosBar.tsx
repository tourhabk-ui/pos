import { EmergencyAction } from '@/components/shared/EmergencyAction';

/**
 * Закреплённая полоса с SOS для страниц без общей шапки. Стоит НАД экранами
 * страницы, а не внутри них: у `/return` их шесть, и кнопка, вписанная в один,
 * пропала бы на остальных.
 */
export default function SosBar() {
  return (
    <div className="sticky top-[var(--offline-bar-h,0px)] z-50 bg-[var(--bg-primary)] border-b border-[var(--border)]">
      <div className="max-w-lg mx-auto px-4 py-2 flex justify-end">
        <EmergencyAction light />
      </div>
    </div>
  );
}
