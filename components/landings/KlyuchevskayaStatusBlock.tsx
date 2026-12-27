/**
 * Компактный SSR-блок текущего статуса KVERT для /klyuchevskaya-sopka-izverzhenie
 * (UX-спецификация Эскиза 19.12.2026): светлая карточка с янтарной полосой
 * слева, живой код KVERT, вывод «можно ли ехать», соседи из сводки и ссылки
 * на KVERT / VAN 2026-116 / /svodka. Всё — в серверном HTML, без JS.
 */
import Link from 'next/link';
import {
  KLYUCHEVSKAYA_KVERT_URL,
  KLYUCHEVSKAYA_VAN_URL,
  type KlyuchevskayaStatus,
  type KvertCodeColor,
} from '@/lib/landings/klyuchevskaya-status';

const DOT_COLOR: Record<KvertCodeColor, string> = {
  green: '#16a34a',
  yellow: '#ca8a04',
  orange: '#ea580c',
  red: '#dc2626',
  unassigned: '#6b7280',
};

export function KlyuchevskayaStatusBlock({ status }: { status: KlyuchevskayaStatus }) {
  const metaParts: string[] = [];
  if (status.hasLiveKvert) {
    if (status.observedDate) metaParts.push(`наблюдение ${status.observedDate}`);
    if (status.polledAtLabel) metaParts.push(`опрос ${status.polledAtLabel}`);
  } else if (status.observedDate) {
    metaParts.push(`VAN 2026-116 от ${status.observedDate}`);
  }

  return (
    <section
      aria-label="Текущий статус вулкана Ключевская сопка"
      data-klyuchevskaya-status=""
      className="rounded-xl border border-[var(--border)] border-l-[3px] border-l-[var(--warning)] bg-[var(--bg-card)] px-3.5 py-2.5 text-[13px] leading-snug"
    >
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-[var(--text-primary)]">
        <span
          aria-hidden="true"
          className="inline-block h-2 w-2 shrink-0 rounded-full"
          style={{ background: DOT_COLOR[status.code] }}
        />
        <span>KVERT: {status.codeLabel}</span>
        {metaParts.length > 0 && (
          <span className="font-normal text-[var(--text-muted)]">· {metaParts.join(' · ')}</span>
        )}
      </p>

      <p className="mt-1 text-[var(--text-primary)]">
        На 27.12.2026 к самому вулкану приближаться не советуют: в сводке дня есть предупреждение «Вулкан Ключевской: не приближаться»; в край ехать можно — сверяйте сводку.
      </p>

      <p className="mt-1 text-[var(--text-secondary)]">
        {status.neighbors.length > 0 ? (
          <>
            Соседи сейчас: {status.neighbors.map((n) => n.summary).join(', ')}.
          </>
        ) : (
          <>Соседние активные вулканы (Шивелуч, Безымянный) — в сводке дня.</>
        )}
      </p>

      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
        <a
          href={KLYUCHEVSKAYA_KVERT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[var(--ocean)] underline"
        >
          Официальный KVERT
        </a>
        <a
          href={KLYUCHEVSKAYA_VAN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[var(--ocean)] underline"
        >
          VAN 2026-116
        </a>
        <Link href="/svodka" className="font-medium text-[var(--ocean)] underline">
          Сводка дня Ведара
        </Link>
      </p>
    </section>
  );
}
