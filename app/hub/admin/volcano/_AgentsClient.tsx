'use client';

import { useState, useEffect, useCallback, Fragment, type ReactNode } from 'react';
import {
  RefreshCw, CheckCircle2, AlertTriangle, Clock, Play, Bot, Send, AlertCircle,
  GitBranch, X, Copy, Check, Loader2, Radio, ShieldAlert, ShieldCheck,
  Activity, HelpCircle, ExternalLink, ChevronDown, ChevronRight, type LucideIcon,
} from 'lucide-react';
import { describeRunEvidence, type EvidenceTone } from '@/lib/agents/run-evidence';
import {
  countsWithout, issuesEmptyText, issuesSummaryLine, issuesTabSuffix, type EvoIssueCounts,
} from '@/lib/agents/evo/issues-count';
import {
  deliveryLabel, formatMeasured, formatRuns, type AgentCounterRow,
} from '@/lib/agents/agents-outreach-counters';
import PulseSection from './_PulseSection';
import PulseEditsSection from './_PulseEditsSection';

// Дашборд «AI и автоматизации» — единая живость всех cron-агентов платформы в
// эталонном «туристском» формате (как «Модели эволюции»). Источник статуса —
// /api/admin/agents/liveness: реестр cron (cron-registry) × реальная телеметрия
// agent_run_history. Честность: агент без телеметрии — «нет телеметрии», не
// зелёный. Безопасность сортируется первой.
// Счётчики 7/30 дней — GET /api/admin/agents/counters: запуски из журнала,
// доставка только из таблиц с отметкой времени. Где источника нет — «нет данных».
// Счётчики грузятся при открытии и по кнопке «обновить», не каждые 30 с:
// сервер держит их 5 минут. Не прочитались — строка ошибки, не тишина.

const REPO = 'tourhabk-ui/pos';

// ── Типы liveness ──────────────────────────────────────────────────────────

type LivenessStatus = 'alive' | 'late' | 'dead' | 'never' | 'unknown';
type Posture = 'calm' | 'attention' | 'alarm';

interface LivenessItem {
  key: string;
  label: string;
  description: string;
  workflow: string;
  schedule: string;
  tier: string;
  triggerable: boolean;
  instrumented: boolean;
  agent_id: string | null;
  last_run: string | null;
  last_status: string | null;
  liveness: LivenessStatus;
  minutes_since: number | null;
}
interface LivenessGroup { tier: string; label: string; items: LivenessItem[] }
interface LivenessResponse {
  success: boolean;
  posture: Posture;
  counts: { total: number; instrumented: number; alive: number; late: number; dead: number; unknown: number };
  groups: LivenessGroup[];
  /** Кроны вне GitHub Actions: их живость реестр не меряет и не может. */
  outside?: OutsideCrons;
  generated_at: string;
}

/**
 * Крон с расписанием снаружи. Расписание не подтверждается никогда; но у
 * крона, который сам пишет прогоны в журнал (`agent_id`), видна работа:
 * последний прогон и суждение по ожидаемому периоду (`run_liveness`).
 */
export interface OutsideExternalCron {
  endpoint: string;
  note: string;
  writes: boolean;
  liveness: 'unverifiable';
  agent_id?: string;
  last_run?: string | null;
  last_status?: string | null;
  minutes_since?: number | null;
  expected_every_min?: number;
  run_liveness?: LivenessStatus;
}
export interface OutsideCrons {
  external: OutsideExternalCron[];
  manual_count: number;
}

interface RunRow {
  id: string;
  agent_id: string;
  status: string;
  started_at: string;
  duration_ms: number | null;
  items_processed: number | null;
  errors_count: number;
  error_msg: string | null;
  /** Что агент записал о себе. API отдавал это поле и до 04.09 — не читал никто. */
  metadata: Record<string, unknown> | null;
}

interface TriggerState {
  loading: boolean;
  result: Record<string, unknown> | null;
  error: string | null;
}

// ── Общие примитивы ────────────────────────────────────────────────────────

function StatChip({ icon: Icon, label, value, tone = 'ocean' }: {
  icon: LucideIcon; label: string; value: string; tone?: 'ocean' | 'success' | 'danger' | 'warning' | 'muted';
}) {
  const color = tone === 'success' ? 'var(--success)' : tone === 'danger' ? 'var(--danger)'
    : tone === 'warning' ? 'var(--warning)' : tone === 'muted' ? 'var(--text-muted)' : 'var(--ocean)';
  return (
    <div className="flex items-center gap-2.5 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg px-4 py-2.5">
      <span className="flex items-center justify-center w-9 h-9 rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)` }}>
        <Icon className="w-[18px] h-[18px]" strokeWidth={1.75} style={{ color }} />
      </span>
      <div>
        <div className="ds-label">{label}</div>
        <div className="text-sm font-bold text-[var(--text-primary)]">{value}</div>
      </div>
    </div>
  );
}

function SectionHeader({ icon: Icon, title, subtitle, action }: {
  icon: LucideIcon; title: string; subtitle?: string; action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
      <div className="flex items-center gap-3">
        <span className="flex items-center justify-center w-11 h-11 rounded-full bg-[var(--ocean)]/10">
          <Icon className="w-[22px] h-[22px] text-[var(--ocean)]" strokeWidth={1.75} />
        </span>
        <div>
          <h2 className="font-playfair text-xl font-bold text-[var(--text-primary)]">{title}</h2>
          {subtitle && <p className="ds-label">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

function RefreshButton({ onClick, spinning }: { onClick: () => void; spinning?: boolean }) {
  return (
    <button onClick={onClick} disabled={spinning}
      className="ds-btn ds-btn-secondary inline-flex items-center gap-2 disabled:opacity-60">
      <RefreshCw className={`w-4 h-4 ${spinning ? 'animate-spin' : ''}`} /> Обновить
    </button>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === 'success'
      ? 'text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_12%,transparent)]'
      : status === 'partial'
      ? 'text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]'
      : 'text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]';
  return (
    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${cls}`}>
      {status === 'success' ? 'OK' : status === 'partial' ? 'частично' : 'ошибка'}
    </span>
  );
}

function formatDuration(ms: number | null) {
  if (!ms) return '—';
  if (ms < 1000) return `${ms}мс`;
  return `${(ms / 1000).toFixed(1)}с`;
}

function formatTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatAgo(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.floor(h / 24)} дн назад`;
}

function AgentCounterLines({ row }: { row: AgentCounterRow }) {
  const line = (label: string, w: AgentCounterRow['d7']) => (
    <div>
      <span className="text-[var(--text-muted)]">{label}</span>
      {' '}запуски {formatRuns(w)}
      <span className="text-[var(--text-muted)]"> · </span>
      {deliveryLabel(row.delivery_kind)} {formatMeasured(w.delivered)}
      <span className="text-[var(--text-muted)]"> · </span>
      прочитано {formatMeasured(w.read)}
    </div>
  );
  return (
    <div className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed space-y-0.5">
      {line('7 дн.', row.d7)}
      {line('30 дн.', row.d30)}
      {row.delivery_note && (
        <div className="text-[var(--text-muted)]">{row.delivery_note}</div>
      )}
    </div>
  );
}

// ── Liveness визуал ────────────────────────────────────────────────────────

const LIVENESS_META: Record<LivenessStatus, { color: string; label: string }> = {
  alive: { color: 'var(--success)', label: 'жив' },
  late: { color: 'var(--warning)', label: 'опоздал' },
  dead: { color: 'var(--danger)', label: 'мёртв' },
  never: { color: 'var(--danger)', label: 'не запускался' },
  unknown: { color: 'var(--text-muted)', label: 'нет телеметрии' },
};

function LivenessBadge({ item }: { item: LivenessItem }) {
  const m = LIVENESS_META[item.liveness];
  const suffix = (item.liveness === 'late' || item.liveness === 'dead') && item.minutes_since !== null
    ? ` · ${formatAgo(item.minutes_since)}` : '';
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ color: m.color, backgroundColor: `color-mix(in srgb, ${m.color} 12%, transparent)` }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: m.color }} />
      {m.label}{suffix}
    </span>
  );
}

/** Ожидаемый период словами: «раз в 30 мин», «раз в сутки». */
function formatEvery(min: number): string {
  if (min % 1440 === 0) return min === 1440 ? 'раз в сутки' : `раз в ${min / 1440} сут`;
  if (min % 60 === 0) return min === 60 ? 'раз в час' : `раз в ${min / 60} ч`;
  return `раз в ${min} мин`;
}

/**
 * Кроны вне GitHub Actions: расписание обещано, подтвердить его нечем. У
 * крона, который сам пишет прогоны, показана работа — последний прогон, его
 * исход и суждение по ожидаемому периоду; у остальных — «не подтверждается».
 * До 11.12 последний прогон отдавала дверь живости, а экран его не показывал.
 */
export function OutsideCronsSection({ outside }: { outside: OutsideCrons }) {
  if (outside.external.length === 0) return null;
  return (
    <section className="ds-card">
      <SectionHeader
        icon={HelpCircle}
        title="Вне GitHub Actions"
        subtitle={`${outside.external.length} с обещанным расписанием · ${outside.manual_count} ручных`}
      />
      <p className="text-sm text-[var(--text-secondary)] leading-relaxed mb-3">
        Эти джобы обещают расписание своей шапкой, но запускает их не GitHub Actions,
        а внешний планировщик. Само расписание из репозитория не видно. У джобы, которая
        пишет свои прогоны в журнал, ниже показан последний прогон с работой; у остальных
        исполнение не подтверждается.
      </p>
      <div className="space-y-2.5">
        {outside.external.map(x => {
          const run = x.agent_id && x.run_liveness ? LIVENESS_META[x.run_liveness] : null;
          return (
            <div key={x.endpoint} className="rounded-lg bg-[var(--bg-card)] border border-[var(--border)] p-3.5">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="font-mono text-sm text-[var(--text-primary)]">{x.endpoint}</span>
                {run && (
                  <span className="ds-badge whitespace-nowrap"
                    style={{ color: run.color, backgroundColor: `color-mix(in srgb, ${run.color} 12%, transparent)` }}>
                    {run.label}
                  </span>
                )}
                {!x.agent_id && (
                  <span className="ds-badge whitespace-nowrap text-[var(--text-muted)] bg-[var(--bg-hover)]">
                    не подтверждается
                  </span>
                )}
                {x.writes && (
                  <span className="ds-badge whitespace-nowrap text-[var(--warning)] bg-[var(--bg-hover)]">
                    пишет в БД
                  </span>
                )}
              </div>
              {x.agent_id && (
                <p className="text-sm text-[var(--text-primary)] leading-relaxed flex flex-wrap items-center gap-2">
                  {x.last_run ? (
                    <>
                      <span>Последний прогон с работой: {formatAgo(x.minutes_since ?? null)}</span>
                      {x.last_status && <StatusBadge status={x.last_status} />}
                    </>
                  ) : (
                    <span>Прогонов с работой в журнале нет.</span>
                  )}
                  {x.expected_every_min ? <span className="text-[var(--text-muted)]">Ждём {formatEvery(x.expected_every_min)}.</span> : null}
                </p>
              )}
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{x.note}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const POSTURE_META: Record<Posture, { icon: LucideIcon; color: string; title: string; text: string }> = {
  calm: { icon: ShieldCheck, color: 'var(--success)', title: 'Спокойно', text: 'Все инструментированные агенты отмечаются вовремя.' },
  attention: { icon: AlertTriangle, color: 'var(--warning)', title: 'Требует внимания', text: 'Есть опоздавшие или молчащие агенты — проверьте ниже.' },
  alarm: { icon: ShieldAlert, color: 'var(--danger)', title: 'Тревога', text: 'Safety-агент не отвечает. Проверьте немедленно.' },
};

function PostureBanner({ posture }: { posture: Posture }) {
  const m = POSTURE_META[posture];
  return (
    <div className="flex items-center gap-3 rounded-lg p-4 border"
      style={{ backgroundColor: `color-mix(in srgb, ${m.color} 8%, transparent)`, borderColor: `color-mix(in srgb, ${m.color} 30%, transparent)` }}>
      <m.icon className="w-6 h-6 flex-shrink-0" style={{ color: m.color }} strokeWidth={1.75} />
      <div>
        <p className="font-playfair text-lg font-bold" style={{ color: m.color }}>{m.title}</p>
        <p className="text-sm text-[var(--text-secondary)]">{m.text}</p>
      </div>
    </div>
  );
}

// ── Улики прогона ──────────────────────────────────────────────────────────
//
// Разбор metadata живёт в чистом модуле (lib/agents/run-evidence) — здесь
// только показ. Пустая metadata говорит «агент ничего не записал», а не
// молчит: молчание читалось бы как «прошло чисто» (§4.0).

const TONE_COLOR: Record<EvidenceTone, string> = {
  plain: 'var(--text-primary)',
  good: 'var(--success)',
  alert: 'var(--danger)',
  muted: 'var(--text-muted)',
};

function RunEvidencePanel({ run }: { run: RunRow }) {
  const evidence = describeRunEvidence(run.metadata);
  return (
    <div className="rounded-lg bg-[var(--bg-hover)] p-3.5 space-y-2.5">
      {run.error_msg && (
        <div className="flex items-start gap-2 text-xs text-[var(--danger)]">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" strokeWidth={1.75} />
          <span className="leading-relaxed break-words">{run.error_msg}</span>
        </div>
      )}
      {evidence.nothingRecorded ? (
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          Агент не записал о прогоне ничего. Это не значит «прошло чисто» — значит,
          проверить исход по журналу нечем.
        </p>
      ) : (
        <dl className="space-y-1.5">
          {evidence.facts.map(fact => (
            <div key={fact.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <dt className="text-xs text-[var(--text-secondary)]">{fact.label}</dt>
              <dd className="text-xs font-medium break-words" style={{ color: TONE_COLOR[fact.tone] }}>
                {fact.value}
              </dd>
              {fact.detail && (
                <dd className="basis-full text-xs text-[var(--text-muted)] leading-relaxed break-words">
                  {fact.detail}
                </dd>
              )}
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

// ── Главный клиент ─────────────────────────────────────────────────────────

export default function AgentsClient() {
  const [liveness, setLiveness] = useState<LivenessResponse | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [counters, setCounters] = useState<Record<string, AgentCounterRow>>({});
  const [countersError, setCountersError] = useState<string | null>(null);
  const [countersGaps, setCountersGaps] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [triggers, setTriggers] = useState<Record<string, TriggerState>>({});
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [pulseToken, setPulseToken] = useState(0);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [lvRes, runsRes] = await Promise.all([
        fetch('/api/admin/agents/liveness'),
        fetch('/api/admin/agents/runs?limit=30'),
      ]);
      if (lvRes.ok) {
        const lv = await lvRes.json() as LivenessResponse;
        if (lv.success) setLiveness(lv);
      }
      if (runsRes.ok) {
        const data = await runsRes.json() as { runs: RunRow[] };
        setRuns(data.runs);
      }
    } catch {
      // silent — секции сами покажут пустоту
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Счётчики — тяжёлый запрос по журналам: при открытии и по кнопке, не в интервале.
  const loadCounters = useCallback(async (fresh: boolean) => {
    try {
      const res = await fetch(`/api/admin/agents/counters${fresh ? '?fresh=1' : ''}`);
      const data = await res.json().catch(() => null) as {
        success?: boolean;
        items?: AgentCounterRow[];
        code?: string;
        unavailable?: Array<{ source: string; code: string }>;
      } | null;
      if (!res.ok || !data?.success || !data.items) {
        setCountersError(`Счётчики не прочитаны (HTTP ${res.status}${data?.code ? `, ${data.code}` : ''}).`);
        return;
      }
      const byKey: Record<string, AgentCounterRow> = {};
      for (const row of data.items) byKey[row.key] = row;
      setCounters(byKey);
      setCountersError(null);
      const gaps = data.unavailable ?? [];
      setCountersGaps(gaps.length > 0
        ? `Не прочитаны источники счётчиков: ${gaps.map((g) => `${g.source} (${g.code})`).join(', ')}.`
        : null);
    } catch (err) {
      setCountersError(`Счётчики не прочитаны: ${err instanceof Error ? err.message : 'сеть'}.`);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    void loadCounters(false);
    const interval = setInterval(() => void loadAll(), 30_000);
    return () => clearInterval(interval);
  }, [loadAll, loadCounters]);

  async function triggerAgent(agentId: string) {
    setTriggers(prev => ({ ...prev, [agentId]: { loading: true, result: null, error: null } }));
    try {
      const res = await fetch('/api/admin/agents/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_id: agentId }),
      });
      const data = await res.json() as { ok: boolean; result?: Record<string, unknown>; error?: string };
      if (!data.ok) throw new Error(data.error ?? 'Ошибка');
      setTriggers(prev => ({ ...prev, [agentId]: { loading: false, result: data.result ?? {}, error: null } }));
      void loadAll();
    } catch (err) {
      setTriggers(prev => ({
        ...prev,
        [agentId]: { loading: false, result: null, error: err instanceof Error ? err.message : 'Ошибка' },
      }));
    }
  }

  const counts = liveness?.counts;

  return (
    <div className="max-w-5xl lg:max-w-6xl mx-auto px-4 py-6 lg:py-8 space-y-6">
      <header className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="font-playfair text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">AI и автоматизации</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Живость всех cron-агентов платформы. Статус — из реальной телеметрии, обновляется каждые 30 сек.
            Счётчики за 7 и 30 дней: запуски из журнала, доставка — только из таблиц с отметкой отправки. Где источника нет — «нет данных».
            Счётчики читаются при открытии и по кнопке обновления (на сервере — кэш 5 мин).
          </p>
          {countersError && (
            <p className="text-sm text-[var(--danger)] mt-1" role="alert">{countersError}</p>
          )}
          {!countersError && countersGaps && (
            <p className="text-xs text-[var(--text-muted)] mt-1">{countersGaps}</p>
          )}
        </div>
        <RefreshButton onClick={() => { void loadAll(); void loadCounters(true); setPulseToken((n) => n + 1); }} spinning={refreshing} />
      </header>

      {loading && !liveness ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
        </div>
      ) : (
        <>
          {liveness && <PostureBanner posture={liveness.posture} />}

          {counts && (
            <div className="flex flex-wrap gap-2.5">
              <StatChip icon={Activity} label="Агентов" value={String(counts.total)} />
              <StatChip icon={CheckCircle2} label="Живы" value={String(counts.alive)} tone="success" />
              {counts.late > 0 && <StatChip icon={Clock} label="Опоздали" value={String(counts.late)} tone="warning" />}
              {counts.dead > 0 && <StatChip icon={AlertTriangle} label="Мёртвы" value={String(counts.dead)} tone="danger" />}
              <StatChip icon={HelpCircle} label="Без телеметрии" value={String(counts.unknown)} tone="muted" />
            </div>
          )}

          <PulseSection refreshToken={pulseToken} />

          <PulseEditsSection refreshToken={pulseToken} />

          {/* Кроны вне GitHub Actions: расписание обещано, подтвердить нечем.
              Блок стоит ПЕРЕД разрядами намеренно — иначе панель, полная
              зелёного, читается как «всё запланировано», а payouts (деньги
              оператора) в ней просто отсутствует. */}
          {liveness?.outside && <OutsideCronsSection outside={liveness.outside} />}

          {/* Liveness по разрядам */}
          {liveness?.groups.map(group => (
            <section key={group.tier} className="ds-card">
              <SectionHeader
                icon={group.tier === 'safety' ? ShieldAlert : Activity}
                title={group.label}
                subtitle={`${group.items.length} агентов`}
              />
              <div className="space-y-2.5">
                {group.items.map(item => {
                  const trig = item.agent_id ? triggers[item.agent_id] : undefined;
                  return (
                    <div key={item.key} className="rounded-lg bg-[var(--bg-card)] border border-[var(--border)] p-3.5">
                      <div className="flex items-start gap-3 justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="font-semibold text-[var(--text-primary)]">{item.label}</span>
                            <span className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-hover)] px-2 py-0.5 rounded-full">{item.schedule}</span>
                            <LivenessBadge item={item} />
                          </div>
                          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{item.description}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-[var(--text-muted)]">
                            {item.instrumented ? (
                              <span>Последний запуск: {item.last_run ? formatTime(item.last_run) : 'не было'}</span>
                            ) : (
                              <span>Телеметрия не пишется — проверять на GitHub Actions</span>
                            )}
                            <a href={`https://github.com/${REPO}/actions/workflows/${item.workflow}`}
                              target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--ocean)] hover:underline">
                              <ExternalLink className="w-3 h-3" /> Actions
                            </a>
                          </div>
                          {counters[item.key] && <AgentCounterLines row={counters[item.key]} />}
                          {trig?.result && (
                            <div className="mt-2 text-xs bg-[var(--bg-hover)] rounded-lg p-2.5 font-mono text-[var(--text-secondary)] space-y-0.5">
                              {Object.entries(trig.result).map(([k, v]) => (
                                <div key={k}>{k}: <span className="text-[var(--text-primary)]">{String(v)}</span></div>
                              ))}
                            </div>
                          )}
                          {trig?.error && (
                            <div className="flex items-center gap-1.5 text-xs text-[var(--danger)] mt-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" /> {trig.error}
                            </div>
                          )}
                        </div>
                        {item.triggerable && item.agent_id && (
                          <button
                            onClick={() => void triggerAgent(item.agent_id!)}
                            disabled={trig?.loading}
                            className="ds-btn ds-btn-secondary text-sm flex items-center gap-1.5 flex-shrink-0 disabled:opacity-60"
                          >
                            {trig?.loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                            {trig?.loading ? 'Запуск…' : 'Запустить'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      {/* Кузьмич — реалтайм, не по расписанию */}
      <section className="ds-card">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-11 h-11 rounded-full bg-[var(--accent)]/10 flex-shrink-0">
              <Bot className="w-[22px] h-[22px] text-[var(--accent)]" strokeWidth={1.75} />
            </span>
            <div>
              <p className="ds-label">Основной AI · реалтайм</p>
              <h2 className="font-playfair text-xl font-bold text-[var(--text-primary)]">Кузьмич</h2>
              <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                AI-консьерж для туристов и операторов. Telegram, MAX, web, виджет.
              </p>
            </div>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <a href="/kuzmich" className="ds-btn ds-btn-secondary text-sm">Открыть</a>
            <a href="/hub/admin/ai-usage?tab=kuzmich" className="ds-btn ds-btn-secondary text-sm">Аналитика</a>
          </div>
        </div>
      </section>

      {/* История запусков */}
      <section className="ds-card">
        <SectionHeader
          icon={Clock}
          title="История запусков"
          subtitle="Последние 30 запусков · строка раскрывается: что агент записал о прогоне"
        />
        {loading ? (
          <div className="flex items-center justify-center py-14">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
          </div>
        ) : runs.length === 0 ? (
          <div className="text-center py-12 text-sm text-[var(--text-secondary)]">
            История пуста — запусков ещё не было.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs text-[var(--text-muted)]">
                  <th className="text-left px-3 py-2.5 font-medium">Агент</th>
                  <th className="text-left px-3 py-2.5 font-medium">Статус</th>
                  <th className="text-left px-3 py-2.5 font-medium">Время</th>
                  <th className="text-left px-3 py-2.5 font-medium">Длит.</th>
                  <th className="text-left px-3 py-2.5 font-medium">Записей</th>
                  <th className="text-left px-3 py-2.5 font-medium">Ошибка</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => {
                  const open = expandedRun === run.id;
                  const Chevron = open ? ChevronDown : ChevronRight;
                  return (
                    <Fragment key={run.id}>
                      <tr
                        onClick={() => setExpandedRun(open ? null : run.id)}
                        className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-1.5">
                            <Chevron className="w-3.5 h-3.5 text-[var(--text-muted)] flex-shrink-0" strokeWidth={1.75} />
                            {run.agent_id}
                          </span>
                        </td>
                        <td className="px-3 py-2.5"><StatusBadge status={run.status} /></td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)] text-xs">{formatTime(run.started_at)}</td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)] text-xs">{formatDuration(run.duration_ms)}</td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)] text-xs">{run.items_processed ?? '—'}</td>
                        <td className="px-3 py-2.5 text-xs">
                          {run.error_msg ? (
                            <span className="text-[var(--danger)] truncate max-w-[220px] block" title={run.error_msg}>
                              {run.error_msg.slice(0, 60)}{run.error_msg.length > 60 ? '…' : ''}
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className="border-b border-[var(--border)] last:border-0">
                          <td colSpan={6} className="px-3 pb-3">
                            <RunEvidencePanel run={run} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <EvoIssuesSection />
      <ChannelPostsSection />
    </div>
  );
}

// ── Evo — Очередь проблем ──────────────────────────────────────────────────

interface EvoIssue {
  id: string;
  category: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  file_path: string | null;
  title: string;
  description: string | null;
  suggestion: string | null;
  status: string;
  created_at: string;
}

interface EvoLogEntry {
  id: string;
  issue_id: string | null;
  action: string;
  status: string;
  diff_summary: string | null;
  created_at: string;
  issue_title: string | null;
  issue_file: string | null;
}

const SEVERITY_STYLES: Record<string, string> = {
  critical: 'text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]',
  high: 'text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]',
  medium: 'text-[var(--ocean)] bg-[color-mix(in_srgb,var(--ocean)_12%,transparent)]',
  low: 'text-[var(--text-muted)] bg-[var(--bg-hover)]',
};

const CATEGORY_LABELS: Record<string, string> = {
  dead_code: 'мёртвый код',
  security: 'безопасность',
  performance: 'производит.',
  bug: 'баг',
  tech_debt: 'tech debt',
  ux: 'UX',
  intel: 'разведка',
  add_index: 'индекс БД',
};

const PATCH_FAILED = 'Не удалось сохранить, список не изменён.';

/** Экспорт ради рендер-теста (tests/unit/evo-issues-screen.test.tsx). */
export function EvoIssuesSection() {
  const [tab, setTab] = useState<'issues' | 'log'>('issues');
  const [issues, setIssues] = useState<EvoIssue[]>([]);
  const [log, setLog] = useState<EvoLogEntry[]>([]);
  // undefined — ответа ещё не было (или первый не удался), null — API не
  // отдал счёт. Оба после загрузки значат «счёт недоступен», а не «0».
  const [counts, setCounts] = useState<EvoIssueCounts | null | undefined>(undefined);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedDiff, setExpandedDiff] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/evo/issues');
      if (!res.ok) return;
      // Неудачное «Обновить» сюда не доходит: последний успешный снимок
      // (список и счёт) остаётся на экране.
      const data = await res.json() as { issues: EvoIssue[]; log: EvoLogEntry[]; counts?: EvoIssueCounts };
      setIssues(data.issues);
      setLog(data.log);
      setCounts(data.counts ?? null);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function patchIssue(id: string, status: string) {
    setUpdating(id);
    setPatchError(null);
    try {
      const res = await fetch('/api/admin/evo/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'issue', id, status }),
      });
      // Сервер не сохранил — строка остаётся, счёт не меняется.
      if (!res.ok) {
        setPatchError(PATCH_FAILED);
        return;
      }
      const gone = issues.find(i => i.id === id);
      setIssues(prev => prev.filter(i => i.id !== id));
      if (gone) setCounts(prev => countsWithout(prev, gone));
    } catch {
      setPatchError(PATCH_FAILED);
    } finally {
      setUpdating(null);
    }
  }

  async function patchLog(id: string, status: string) {
    setUpdating(id);
    try {
      await fetch('/api/admin/evo/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'log', id, status }),
      });
      setLog(prev => prev.filter(l => l.id !== id));
    } finally {
      setUpdating(null);
    }
  }

  async function copyDiff(id: string, text: string) {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(id);
    setTimeout(() => setCopied(null), 2000);
  }

  const issuesSuffix = issuesTabSuffix({ loading, shown: issues.length, counts });
  const summaryLine = loading ? null : issuesSummaryLine(counts, issues.length);
  const logCount = log.length;

  return (
    <section className="ds-card">
      <SectionHeader
        icon={GitBranch}
        title="Evo — очередь проблем"
        subtitle="Находки эволюции и предложенные фиксы"
        action={
          <button
            onClick={() => { setLoading(true); void load(); }}
            className="text-xs text-[var(--text-muted)] flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors"
          >
            <RefreshCw className="w-3 h-3" /> Обновить
          </button>
        }
      />

      {/* Табы */}
      <div className="flex gap-2 mb-4">
        <button
          onClick={() => setTab('issues')}
          className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-colors ${
            tab === 'issues'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-secondary)] bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          Проблемы {issuesSuffix && <span className="ml-1 opacity-80">{issuesSuffix}</span>}
        </button>
        <button
          onClick={() => setTab('log')}
          className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-colors ${
            tab === 'log'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-secondary)] bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          Фиксы {logCount > 0 && <span className="ml-1 opacity-80">({logCount})</span>}
        </button>
      </div>

      {tab === 'issues' && summaryLine && (
        <p className="text-xs text-[var(--text-muted)] mb-3">{summaryLine}</p>
      )}
      {tab === 'issues' && patchError && (
        <p role="alert" className="text-xs text-[var(--danger)] mb-3">{patchError}</p>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
        </div>
      ) : tab === 'issues' ? (
        issues.length === 0 ? (
          <div className="text-center py-10 text-sm text-[var(--text-secondary)]">
            {issuesEmptyText(counts)}
          </div>
        ) : (
          <div className="rounded-lg border border-[var(--border)] overflow-hidden">
            {issues.map((issue, idx) => (
              <div key={issue.id} className={`p-4 ${idx < issues.length - 1 ? 'border-b border-[var(--border)]' : ''}`}>
                <div className="flex items-start gap-3">
                  <div className="flex flex-col gap-1 flex-shrink-0 pt-0.5">
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full text-center ${SEVERITY_STYLES[issue.severity] ?? SEVERITY_STYLES.low}`}>
                      {issue.severity}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-hover)] px-2 py-0.5 rounded-full text-center">
                      {CATEGORY_LABELS[issue.category] ?? issue.category}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-[var(--text-primary)] leading-snug">{issue.title}</p>
                    {issue.file_path && (
                      <p className="text-xs text-[var(--text-muted)] font-mono mt-0.5 truncate">{issue.file_path}</p>
                    )}
                    {issue.suggestion && (
                      <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">{issue.suggestion}</p>
                    )}
                    {issue.status === 'suggested' && (
                      <span className="text-xs text-[var(--ocean)] mt-1 inline-block">evo предложил фикс</span>
                    )}
                  </div>
                  <div className="flex gap-1.5 flex-shrink-0">
                    <button
                      onClick={() => void patchIssue(issue.id, 'ignored')}
                      disabled={updating === issue.id}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-50"
                    >
                      Игнор
                    </button>
                    <button
                      onClick={() => void patchIssue(issue.id, 'rejected')}
                      disabled={updating === issue.id}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] transition-colors disabled:opacity-50 flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> Отклонить
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        log.length === 0 ? (
          <div className="text-center py-10 text-sm text-[var(--text-secondary)]">
            Нет ожидающих фиксов — Evolution Loop ещё не сгенерировал дифы.
          </div>
        ) : (
          <div className="space-y-2">
            {log.map(entry => (
              <div key={entry.id} className="rounded-lg border border-[var(--border)] p-4 space-y-2">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-[var(--text-primary)]">{entry.issue_title ?? entry.action}</p>
                    {entry.issue_file && (
                      <p className="text-xs text-[var(--text-muted)] font-mono mt-0.5 truncate">{entry.issue_file}</p>
                    )}
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">действие: {entry.action}</p>
                  </div>
                  <div className="flex gap-1.5 flex-shrink-0">
                    {entry.diff_summary && (
                      <button
                        onClick={() => setExpandedDiff(expandedDiff === entry.id ? null : entry.id)}
                        className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        {expandedDiff === entry.id ? 'Скрыть' : 'Диф'}
                      </button>
                    )}
                    <button
                      onClick={() => void patchLog(entry.id, 'merged')}
                      disabled={updating === entry.id}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[color-mix(in_srgb,var(--success)_12%,transparent)] text-[var(--success)] hover:bg-[color-mix(in_srgb,var(--success)_22%,transparent)] transition-colors disabled:opacity-50 flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3 h-3" /> Применён
                    </button>
                    <button
                      onClick={() => void patchLog(entry.id, 'rejected')}
                      disabled={updating === entry.id}
                      className="text-xs px-2.5 py-1 rounded-lg bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] transition-colors disabled:opacity-50 flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> Отклонить
                    </button>
                  </div>
                </div>
                {expandedDiff === entry.id && entry.diff_summary && (
                  <div className="relative">
                    <pre className="text-xs font-mono bg-[var(--bg-hover)] rounded-lg p-3 overflow-x-auto whitespace-pre-wrap text-[var(--text-secondary)] max-h-64 overflow-y-auto leading-relaxed">
                      {entry.diff_summary}
                    </pre>
                    <button
                      onClick={() => void copyDiff(entry.id, entry.diff_summary!)}
                      className="absolute top-2 right-2 p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                      title="Скопировать диф"
                    >
                      {copied === entry.id ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}
    </section>
  );
}

// ── Публикации в каналы ────────────────────────────────────────────────────

function ChannelPostsSection() {
  const POSTS = [
    { id: 'kuzmich_route', label: 'Маршрут', desc: 'AI выбирает маршрут → генерирует описание → публикует в TG + MAX' },
    { id: 'tip', label: 'Совет Кузьмича', desc: 'Полезный совет туристам о Камчатке → TG + MAX' },
    { id: 'sezon', label: 'Сезонный пост', desc: 'Актуальное время года → TG + MAX' },
    { id: 'ai_news', label: 'AI-новость', desc: 'Тестовый пост → TELEGRAM_AI_CHANNEL_ID' },
  ] as const;

  const [states, setStates] = useState<Record<string, { loading: boolean; ok?: boolean; error?: string }>>({});

  async function trigger(id: string) {
    setStates(p => ({ ...p, [id]: { loading: true } }));
    try {
      const res = await fetch('/api/admin/channels/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: id }),
      });
      const data = await res.json() as { ok: boolean; error?: string };
      setStates(p => ({ ...p, [id]: { loading: false, ok: data.ok, error: data.error } }));
    } catch (err) {
      setStates(p => ({ ...p, [id]: { loading: false, ok: false, error: err instanceof Error ? err.message : 'Ошибка' } }));
    }
  }

  return (
    <section className="ds-card">
      <SectionHeader icon={Radio} title="Публикации в каналы" subtitle="Ручной запуск постов в Telegram / MAX" />
      <div className="space-y-3">
        {POSTS.map(p => {
          const s = states[p.id];
          return (
            <div key={p.id} className="rounded-lg border border-[var(--border)] p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-[var(--text-primary)] text-sm">{p.label}</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">{p.desc}</p>
                  {s?.ok === true && (
                    <p className="text-xs text-[var(--success)] flex items-center gap-1 mt-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Опубликовано
                    </p>
                  )}
                  {s?.error && (
                    <p className="text-xs text-[var(--danger)] flex items-center gap-1 mt-1">
                      <AlertCircle className="w-3.5 h-3.5" /> {s.error}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => void trigger(p.id)}
                  disabled={s?.loading}
                  className="ds-btn ds-btn-secondary text-sm flex items-center gap-1.5 flex-shrink-0 disabled:opacity-60"
                >
                  {s?.loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {s?.loading ? 'Публикую…' : 'Опубликовать'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

