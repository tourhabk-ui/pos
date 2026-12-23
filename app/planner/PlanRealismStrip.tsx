'use client';
/**
 * Полоса автопроверки реалистичности плана и компактные бейджи на днях
 * (Планер Ведара 2.0, этап 2).
 *
 * Правило интерфейса Ведара: никаких эффектов стекла (backdrop-blur) и 3D на
 * предупреждениях и закрытиях — только сплошные контрастные плашки (≥4.5:1)
 * в цветах --accent / предупреждения.
 */
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import type { PlanRealismReport, RealismIssue } from '@/lib/planner/validate-plan';

function pluralIssues(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} замечание`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} замечания`;
  return `${n} замечаний`;
}

export function PlanRealismStrip({
  report,
  swappingDay,
  onSwapDay,
}: {
  report: PlanRealismReport;
  swappingDay: number | null;
  onSwapDay: (dayNum: number) => void;
}) {
  const [expanded, setExpanded] = useState(report.status === 'critical');

  if (report.counts.total === 0) {
    return (
      <div
        className="rounded-lg border border-[var(--border-strong)] bg-[var(--accent-muted)] px-3 py-2 flex items-center gap-2 text-[var(--text-primary)]"
        data-plan-realism="ok"
      >
        <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span className="text-xs font-semibold">План проверен · замечаний нет</span>
      </div>
    );
  }

  const isCritical = report.status === 'critical';
  const boxCls = isCritical
    ? 'border-[#DC2626] bg-[#FEE2E2] text-[#991B1B]'
    : 'border-[#D97706] bg-[#FEF3C7] text-[#92400E]';

  return (
    <section
      className={`rounded-lg border ${boxCls} overflow-hidden`}
      aria-label="Проверка реалистичности плана"
      data-plan-realism={report.status}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-2 min-w-0">
          {isCritical
            ? <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            : <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />}
          <span className="text-xs font-bold leading-snug">
            {isCritical
              ? `Есть критичные предупреждения · ${pluralIssues(report.counts.total)}`
              : `Есть ${pluralIssues(report.counts.total)}`}
          </span>
        </span>
        {expanded
          ? <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          : <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />}
      </button>

      {expanded && (
        <ul className="border-t border-current/15 bg-white px-3 py-2.5 space-y-2 text-[#111827]">
          {report.issues.map((issue) => (
            <li
              key={issue.id}
              className="flex flex-col gap-1.5 pb-2 last:pb-0 border-b last:border-b-0 border-gray-200"
              data-realism-issue={issue.code}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#111827] leading-snug">
                    <span
                      className={`inline-block mr-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold align-middle ${
                        issue.severity === 'critical'
                          ? 'bg-[#991B1B] text-white'
                          : issue.severity === 'warning'
                          ? 'bg-[#92400E] text-white'
                          : 'bg-[var(--accent)] text-[var(--on-accent)]'
                      }`}
                    >
                      {issue.severity === 'critical' ? 'Критично' : issue.severity === 'warning' ? 'Внимание' : 'Инфо'}
                    </span>
                    {issue.title}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#374151] leading-snug">{issue.detail}</p>
                </div>

                {issue.canSwapDay && typeof issue.day === 'number' && (
                  <button
                    type="button"
                    disabled={swappingDay === issue.day}
                    onClick={() => onSwapDay(issue.day!)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                    data-realism-swap={issue.day}
                  >
                    {swappingDay === issue.day
                      ? <Loader2 className="w-3 h-3 animate-spin" />
                      : <RefreshCw className="w-3 h-3" />}
                    Заменить день {issue.day}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Компактные контрастные бейджи проверки на карточке конкретного дня. */
export function DayRealismBadges({ issues }: { issues: readonly RealismIssue[] }) {
  if (!issues || issues.length === 0) return null;
  const shown = issues.slice(0, 2);
  return (
    <div className="px-3 pb-1.5 flex flex-wrap gap-1.5" data-day-realism-badges>
      {shown.map((issue) => (
        <span
          key={issue.id}
          title={issue.detail}
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-semibold leading-tight ${
            issue.severity === 'critical'
              ? 'bg-[#991B1B] text-white'
              : issue.severity === 'warning'
              ? 'bg-[#FEF3C7] text-[#92400E] border border-[#D97706]'
              : 'bg-[var(--accent-muted)] text-[var(--text-primary)] border border-[var(--border-strong)]'
          }`}
        >
          {issue.severity === 'critical'
            ? <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
            : <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />}
          {issue.title.replace(/^День \d+:\s*/, '')}
        </span>
      ))}
    </div>
  );
}
