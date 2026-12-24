import type { FishingTour } from '@/lib/fish/fishing-tours';

function formatRub(amount: number): string {
  return Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function pluralPrograms(n: number): string {
  const m100 = Math.abs(n) % 100;
  const m10 = m100 % 10;
  if (m100 >= 11 && m100 <= 19) return 'программ';
  if (m10 === 1) return 'программа';
  if (m10 >= 2 && m10 <= 4) return 'программы';
  return 'программ';
}

export function FishFactChips({ tours }: { tours: ReadonlyArray<Pick<FishingTour, 'base_price'>> }) {
  const prices = tours.map((t) => t.base_price).filter((p) => Number.isFinite(p) && p > 0);
  const minPrice = prices.length > 0 ? Math.min(...prices) : null;

  return (
    <div
      className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3"
      data-fish-fact-chips=""
      aria-label="Коротко о рыбалке на Камчатке"
    >
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-primary)]">
        <span className="font-semibold">Лососи:</span> 1 июня – 31 октября (128 участков)
      </div>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-primary)]">
        <span className="font-semibold">Подлёдный лов:</span> декабрь – апрель
      </div>
      <div className="rounded-xl border border-[#E7D3A3] bg-[#FBF3E0] px-2.5 py-2 text-[12.5px] leading-snug text-[#6B4E0F]">
        <span className="font-semibold">Путёвка:</span> обязательна на лосося
      </div>
      <a
        href="#tury"
        className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--accent)] font-medium hover:border-[var(--border-strong)] transition-colors"
      >
        {minPrice !== null ? (
          <>
            <span className="font-semibold">Туры:</span> {tours.length} {pluralPrograms(tours.length)} от{' '}
            {formatRub(minPrice)} ₽
          </>
        ) : (
          <>
            <span className="font-semibold">Туры:</span> подбор по датам →
          </>
        )}
      </a>
    </div>
  );
}
