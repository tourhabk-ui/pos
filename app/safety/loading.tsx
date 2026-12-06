/**
 * Скелет перехода на /safety — без слов (Эскиз, 07.12, план Firecrawl).
 *
 * Next.js оставляет этот скелет в документе, пока не допишет страницу, и
 * агент без JS читал «Загрузка обстановки…» рядом с настоящими кодами
 * KVERT. Поэтому здесь нет ни одного слова: серый блок ровно по размеру
 * радара (та же рамка 16 px, отступ 16 px, квадрат шкалы до 300 px и строка
 * центра/легенды под ним) и две строки ленты — при подмене ничего не прыгает.
 *
 * Шапки и таб-бара здесь нет: они в app/safety/layout.tsx, над этой
 * границей, и остаются настоящими (SOS не прячется). Лид и H1 — только в
 * page.tsx, иначе в HTML дубль (аудит 23.11).
 *
 * Мерцание — только при prefers-reduced-motion: no-preference (motion-safe).
 */
export default function Loading() {
  return (
    <div
      className="ds-page px-4"
      style={{ maxWidth: 680, margin: '0 auto', paddingBottom: 96 }}
      aria-busy="true"
      data-safety-skeleton=""
    >
      <div
        aria-hidden="true"
        className="motion-safe:animate-pulse"
        style={{ background: 'var(--bg-hover)', borderRadius: 16, border: '1px solid transparent', padding: 16, marginBottom: 24 }}
      >
        {/* Квадрат шкалы: как .scope радара — 100% ширины, не больше 300 px. */}
        <div style={{ width: '100%', maxWidth: 300, aspectRatio: '1 / 1', margin: '0 auto' }} />
        {/* Строка центра, кнопка геолокации и легенда (.rmeta). */}
        <div style={{ height: 70 }} />
      </div>
      <div aria-hidden="true" className="motion-safe:animate-pulse" style={{ display: 'grid', gap: 10 }}>
        <div style={{ height: 14, width: '82%', borderRadius: 6, background: 'var(--bg-hover)' }} />
        <div style={{ height: 14, width: '58%', borderRadius: 6, background: 'var(--bg-hover)' }} />
      </div>
    </div>
  );
}
