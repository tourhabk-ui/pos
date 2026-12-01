'use client';

/**
 * Блок «Пульс Ведара» на странице «AI и автоматизации» (вкладка «Агенты и
 * кроны»): семь сигналов «что сломано / чего нет», только чтение.
 *
 * Своего интервала нет: блок читается при открытии и по кнопке «Обновить»
 * панели (refreshToken), на сервере — кэш 10 минут. «Нет данных» выглядит
 * иначе, чем 0. Не прочитался пульс целиком — красная строка «Пульс
 * недоступен», а не тишина.
 */

import { useEffect, useState } from 'react';
import { HeartPulse } from 'lucide-react';
import {
  NO_DATA,
  failureWords,
  formatChange,
  formatParts,
  formatPulseValue,
  formatSource,
  pulseUrl,
  pulseViewOf,
  type PulseFailure,
  type PulseResponseBody,
  type PulseSignal,
  type PulseView,
} from '@/lib/agents/pulse/pulse';

const SUBTITLE =
  'Только чтение: сигналы из существующих таблиц. Числа, без текстов и персональных данных. «Нет данных» — источник не прочитан, это не ноль.';

function measuredLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleString('ru-RU', {
    timeZone: 'Asia/Kamchatka', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

function ValueCell({ signal, failure }: { signal: PulseSignal; failure: PulseFailure | undefined }) {
  const v = signal.value;
  if (v === null) {
    return (
      <div>
        <span className="inline-block rounded border border-dashed border-[var(--border)] px-2 py-0.5 text-sm text-[var(--text-muted)]">
          {NO_DATA}
        </span>
        {failure && <div className="mt-1 text-xs text-[var(--text-muted)]">{failureWords(failure.code)}</div>}
      </div>
    );
  }
  return (
    <div>
      <div className="text-base font-semibold text-[var(--text-primary)]">{formatPulseValue(v)}</div>
      {v.parts.length > 0 && <div className="text-xs text-[var(--text-secondary)]">{formatParts(v.parts)}</div>}
      {v.change && <div className="text-xs text-[var(--text-secondary)]">{formatChange(v.change)}</div>}
      {v.keys && v.keys.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs text-[var(--text-secondary)]">
          {v.keys.map((k) => (
            <li key={k.key} className="break-words">
              <span className="font-mono">{k.key}</span> — {k.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Отрисовка по готовому состоянию — без запросов (её судит тест рендером). */
export function PulseBlock({ view }: { view: PulseView }) {
  const signals = view.kind === 'loading' ? [] : view.signals;
  const unavailable = view.kind === 'loading' ? [] : view.unavailable;
  const failureOf = new Map(unavailable.map((u) => [u.source, u]));
  const measured = view.kind === 'loading' ? null : measuredLabel(view.measured_at);

  return (
    <section className="ds-card p-4 sm:p-5" aria-label="Пульс Ведара">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ocean)]/10">
          <HeartPulse className="h-[22px] w-[22px] text-[var(--ocean)]" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="ds-h2 text-[var(--text-primary)]">Пульс Ведара</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{SUBTITLE}</p>
          {measured && <p className="ds-label mt-1">Замер: {measured} (Камчатка)</p>}
        </div>
      </div>

      {view.kind === 'loading' && <p className="text-sm text-[var(--text-muted)]">Пульс загружается…</p>}

      {view.kind === 'down' && (
        <p className="mb-3 text-sm text-[var(--danger)]" role="alert">
          {view.signals.length > 0
            ? 'Пульс недоступен: ни один из семи источников не прочитан.'
            : `Пульс недоступен${view.code ? ` (${view.code})` : ''}.`}
        </p>
      )}

      {signals.length > 0 && (
        <div className="divide-y divide-[var(--border)] text-sm">
          <div className="hidden gap-x-4 pb-2 text-xs text-[var(--text-muted)] sm:grid sm:grid-cols-[2fr_1.6fr_1.2fr_1.2fr]">
            <span>Сигнал</span>
            <span>Число</span>
            <span>Окно</span>
            <span>Источник</span>
          </div>
          {signals.map((s) => (
            <div key={s.key} className="grid grid-cols-1 gap-x-4 gap-y-1 py-3 sm:grid-cols-[2fr_1.6fr_1.2fr_1.2fr]">
              <div className="break-words text-[var(--text-primary)]">{s.label}</div>
              <ValueCell signal={s} failure={failureOf.get(s.key)} />
              <div className="break-words text-xs text-[var(--text-secondary)]">
                <span className="sm:hidden">Окно: </span>{s.window}
              </div>
              <div className="break-words text-xs text-[var(--text-muted)]">
                <span className="sm:hidden">Источник: </span>{formatSource(s)}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Блок с чтением: при монтировании — без fresh, по кнопке «Обновить» — с fresh. */
export default function PulseSection({ refreshToken }: { refreshToken: number }) {
  const [view, setView] = useState<PulseView>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(pulseUrl(refreshToken));
        const body = (await res.json().catch(() => null)) as PulseResponseBody | null;
        if (alive) setView(pulseViewOf(res.status, body));
      } catch (err) {
        // Сеть не ответила — это «Пульс недоступен», а не пустой список.
        if (alive) {
          setView({
            kind: 'down',
            code: err instanceof Error ? `сеть: ${err.name}` : 'сеть',
            signals: [],
            unavailable: [],
            measured_at: null,
          });
        }
      }
    })();
    return () => { alive = false; };
  }, [refreshToken]);

  return <PulseBlock view={view} />;
}
