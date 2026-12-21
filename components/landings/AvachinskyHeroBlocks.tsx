/**
 * Первый экран /voshozhdenie-na-avachinskij-vulkan (бриф Сыщика и Эскиза, 19.12.2026):
 *  1. AvachinskyLiveStatus — компактная белая карточка живого статуса (погода,
 *     авиакод KVERT со словесной подписью, статус МЧС/парка «Налычево»).
 *     Красный — только при реальной тревоге МЧС или закрытии маршрута.
 *  2. AvachinskyParamsGrid — сетка 7 проверенных параметров маршрута:
 *     2 колонки на 375–390 px, 3–4 на десктопе, короткие значения без ломки строк.
 *
 * Серверные компоненты (SSR HTML), палитра Nordic Fjord (#DCE8F0 / #0F1F2C / #FFFFFF / #C0D3E2).
 */
import Link from 'next/link';
import type { AvachinskyKvertColor, AvachinskyStatus } from '@/lib/landings/avachinsky-status';

const KVERT_DOT: Record<AvachinskyKvertColor, string> = {
  green: '#1E4D45',
  yellow: '#A66332',
  orange: '#C25E00',
  red: '#B03A2E',
  unassigned: '#5A5C60',
};

const SAFETY_DOT = {
  calm: '#1E4D45',
  warning: '#A66332',
  danger: '#B03A2E',
  unknown: '#5A5C60',
} as const;

export function AvachinskyLiveStatus({ status }: { status: AvachinskyStatus }) {
  const isDanger = status.safety.tone === 'danger';
  const isWarning = status.safety.tone === 'warning';
  const borderColor = isDanger
    ? 'rgba(176, 58, 46, 0.45)'
    : isWarning
      ? 'rgba(166, 99, 50, 0.4)'
      : 'var(--border, #C0D3E2)';

  return (
    <section
      aria-label="Живой статус Авачинского вулкана"
      data-avachinsky-live-status=""
      data-safety-tone={status.safety.tone}
      className="rounded-xl bg-[var(--bg-card,#FFFFFF)] px-4 py-3 text-[13.5px] leading-snug"
      style={{ border: `1px solid ${borderColor}` }}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ background: KVERT_DOT[status.kvertCode] }}
          />
          <span>KVERT: {status.kvertLabel}</span>
        </span>

        <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
          <span>Погода:</span>
          <Link href="/weather/avachinsky" className="font-medium text-[var(--ocean)] underline">
            {status.weather.summary ?? 'прогноз на Авачинском'}
          </Link>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ background: SAFETY_DOT[status.safety.tone] }}
          />
          <Link
            href="/svodka"
            className="font-medium underline"
            style={{ color: isDanger ? '#B03A2E' : isWarning ? '#A66332' : 'var(--ocean)' }}
          >
            {status.safety.label}
          </Link>
        </span>
      </div>

      {status.safety.detail && (
        <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
          {status.safety.detail} ·{' '}
          <Link href="/svodka" className="font-medium text-[var(--ocean)] underline">
            Сводка дня
          </Link>
        </p>
      )}
    </section>
  );
}

export function AvachinskyParamsGrid({ tourPriceLabel }: { tourPriceLabel: string | null }) {
  const items: Array<{ label: string; value: string; note: string }> = [
    { label: 'Высота', value: '2751 м', note: 'KVERT · старт ~900 м' },
    { label: 'Маршрут', value: '14 км · +1 859 м', note: 'склон 30–35°' },
    { label: 'Время', value: '12,5–13 ч', note: '4–6 ч вверх · 3–5 ч вниз' },
    { label: 'Сезон 2027', value: '1 июл — 30 сен', note: 'пешее восхождение' },
    { label: 'Тур на Ведаре', value: tourPriceLabel ?? '18 000 ₽', note: 'однодневный с гидом' },
    { label: 'Разрешение', value: 'парк «Налычево»', note: 'перевал — свободно' },
    { label: 'МЧС (за 10 дн.)', value: '+7 (4152) 30-10-81', note: 'регистрация группы' },
  ];

  return (
    <section aria-label="Ключевые параметры восхождения" data-avachinsky-params="">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((it) => (
          <div
            key={it.label}
            className="rounded-xl border border-[var(--border,#C0D3E2)] bg-[var(--bg-card,#FFFFFF)] px-3 py-2.5"
          >
            <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted,#5A5C60)]">
              {it.label}
            </dt>
            <dd className="mt-0.5 text-[14px] font-semibold leading-tight text-[var(--text-primary,#131416)]">
              {it.value}
            </dd>
            <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-secondary,#5A5C60)]">
              {it.note}
            </p>
          </div>
        ))}
      </dl>
    </section>
  );
}
