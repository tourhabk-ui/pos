/**
 * Скелет живого блока /safety — без слов (Эскиз, 07.12).
 *
 * Один на двоих: стоит и в <Suspense fallback> страницы (после H1 и лида,
 * на месте радара), и в loading.tsx перехода. Размеры — по настоящему блоку
 * `.kh-live .radar` (components/safety/LiveStatus.tsx): рамка 16 px, отступ
 * 16 px, квадрат шкалы до 300 px и нижняя полоса «центр + геолокация +
 * легенда» (`.rmeta`): 181 px на телефоне, 108 px от `md` (замер Эскиза на
 * 390 и 1440). Затем две строки ленты. Слов нет, мерцание — только при
 * prefers-reduced-motion: no-preference (`motion-safe`).
 */
export function RadarSkeleton() {
  return (
    <div data-safety-skeleton="" aria-hidden="true" className="lg:grid lg:grid-cols-2 lg:gap-10" style={{ marginBottom: 24 }}>
      {/* С lg радар — левая колонка из двух, шкала до 440 px (как .scope). */}
      <div>
      <div
        className="motion-safe:animate-pulse"
        style={{ background: 'var(--bg-hover)', borderRadius: 16, border: '1px solid transparent', padding: 16, marginBottom: 24 }}
      >
        {/* Квадрат шкалы: как .scope радара — 100% ширины, не больше 300 px. */}
        <div className="max-w-[300px] lg:max-w-[440px]" style={{ width: '100%', aspectRatio: '1 / 1', margin: '0 auto' }} />
        {/* Центр, «Моё местоположение», легенда (.rmeta): 181 px / 108 px + margin-top 14 px, как у .rmeta. */}
        <div className="h-[181px] md:h-[108px]" style={{ marginTop: 14 }} />
      </div>
      <div className="motion-safe:animate-pulse" style={{ display: 'grid', gap: 10 }}>
        <div style={{ height: 14, width: '82%', borderRadius: 6, background: 'var(--bg-hover)' }} />
        <div style={{ height: 14, width: '58%', borderRadius: 6, background: 'var(--bg-hover)' }} />
      </div>
      </div>
    </div>
  );
}
