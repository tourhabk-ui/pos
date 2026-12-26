'use client';

/**
 * Результат кодового линтера словами. Красный — только у блокирующих
 * нарушений; статус назван словом, цвет его лишь повторяет.
 */
import type { PrLintResult, PrLintViolation } from '@/lib/pr-studio/linter';
import { CARD } from './_ui';

export function lintStatusWords(lint: PrLintResult): string {
  if (lint.blocking.length === 0 && lint.warnings.length === 0) return 'Чисто';
  return [lint.blocking.length ? `${lint.blocking.length} блок.` : '', lint.warnings.length ? `${lint.warnings.length} пред.` : '']
    .filter(Boolean).join(' · ');
}

export function LintBadge({ lint, partial = false }: { lint: PrLintResult; partial?: boolean }) {
  const clean = lint.blocking.length === 0 && lint.warnings.length === 0;
  if (partial && clean) return <span className="ds-badge border border-[var(--warning)] bg-[var(--bg-card)] text-[var(--warning)]">Проверено не всё</span>;
  const tone = lint.blocking.length ? 'border-[var(--danger)] text-[var(--danger)]'
    : lint.warnings.length ? 'border-[var(--warning)] text-[var(--warning)]'
      : 'border-[var(--success)] text-[var(--success)]';
  return <span className={`ds-badge border bg-[var(--bg-card)] tabular-nums ${tone}`}>{lintStatusWords(lint)}</span>;
}

function Violations({ title, items, tone }: { title: string; items: PrLintViolation[]; tone: string }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className={`text-sm font-semibold ${tone}`}>{title}</h3>
      <ul className="space-y-2">
        {items.map((v, i) => (
          <li key={`${v.ruleId}-${v.index ?? i}-${i}`} className="rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 text-sm">
            <span className="block text-[var(--text-primary)]">{v.message}</span>
            {v.match && <span className="mt-1 block break-words font-mono text-xs text-[var(--text-secondary)]">«{v.match}»</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** note — чего проверка ещё не видела; с ней «чисто» не говорится. */
export default function LintPanel({ lint, note }: { lint: PrLintResult; note?: string | null }) {
  const clean = lint.blocking.length === 0 && lint.warnings.length === 0;
  return (
    <section aria-label="Проверка правил публикации" aria-live="polite" className={`${CARD} space-y-4 p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="ds-h2">Проверка правил</h2>
        <LintBadge lint={lint} partial={Boolean(note)} />
      </div>
      <p className="text-sm text-[var(--text-secondary)]">Проверяет код, без модели: расхода нет. Сервер проверит ещё раз при одобрении.</p>
      {note && <p className="rounded-lg border border-[var(--warning)] p-3 text-sm text-[var(--text-primary)]">{note}</p>}
      {clean && <p className="text-sm text-[var(--text-primary)]">{note ? 'В остальном нарушений нет.' : 'Нарушений нет.'}</p>}
      <Violations title={`Блокирующие — ${lint.blocking.length}`} items={lint.blocking} tone="text-[var(--danger)]" />
      <Violations title={`Предупреждения — ${lint.warnings.length}`} items={lint.warnings} tone="text-[var(--warning)]" />
    </section>
  );
}
