'use client';

import React, { useState, useEffect } from 'react';
import {
  AlertTriangle, Mountain, Snowflake, Flame, PawPrint, Waves,
  Ship, Plane, Anchor, ChevronDown, ChevronUp, Shield, Phone,
  ThermometerSnowflake, Skull, CloudFog,
} from 'lucide-react';
import { telHref } from '@/lib/safety/emergency-numbers';
import { actionLabel } from '@/lib/safety/action-label';
import { plural } from '@/lib/home/data-freshness';

interface HazardSignal {
  hazard: string;
  level: 'info' | 'warning' | 'danger' | 'critical';
  title: string;
  message: string;
  precautions: string[];
  incident_ref: string | null;
  icon: string;
}

interface WarningData {
  route_title: string;
  is_open: boolean;
  danger_level: string;
  alert_severity: number;
  alert_message: string | null;
  zone_risk: { risk_score: number; risk_level: string; recommended_action: string } | null;
  /** Ограничения, заведённые человеком: закрытая зона, размытая дорога, парк. */
  zone_alerts?: Array<{
    id: string; severity: string; title: string; message: string;
    source: string; active_until: string | null;
  }>;
  /** false — предупреждения спросить не смогли; пусто ≠ чисто (§4.0). */
  zone_alerts_checked?: boolean;
  signals: HazardSignal[];
  emergency_contacts: Array<{ name: string; phone: string; type: string }>;
  disclaimer: string;
}

const ICON_MAP: Record<string, React.ElementType> = {
  Mountain,
  Snowflake,
  AlertTriangle,
  Flame,
  Skull,
  ThermometerSnowflake,
  PawPrint,
  Waves,
  Ship,
  CloudFog,
  Plane,
  Anchor,
};

/**
 * Оттенки уровней — через color-mix в произвольных свойствах Tailwind.
 * Прежние классы вида `bg-[var(--danger)]/10` Tailwind 3 не собирает вовсе
 * (прозрачность к var() не применяется): блок безопасности терял цветовой код
 * и получал белую рамку preflight вместо янтарной (аудит П6, #139).
 * Сторож: tests/unit/tour-card-shell.test.ts.
 */
const LEVEL_STYLES: Record<string, { bg: string; border: string; text: string; badge: string }> = {
  critical: {
    bg: '[background-color:color-mix(in_srgb,var(--danger)_10%,transparent)]',
    border: '[border-color:color-mix(in_srgb,var(--danger)_30%,transparent)]',
    text: 'text-[var(--danger)]',
    badge: 'bg-[var(--danger)] text-[var(--on-danger)]',
  },
  danger: {
    bg: '[background-color:color-mix(in_srgb,var(--danger)_8%,transparent)]',
    border: '[border-color:color-mix(in_srgb,var(--danger)_20%,transparent)]',
    text: 'text-[var(--danger)]',
    badge: '[background-color:color-mix(in_srgb,var(--danger)_80%,transparent)] text-white',
  },
  warning: {
    bg: '[background-color:color-mix(in_srgb,var(--warning)_10%,transparent)]',
    border: '[border-color:color-mix(in_srgb,var(--warning)_25%,transparent)]',
    text: 'text-[var(--warning)]',
    badge: 'bg-[var(--warning)] text-[var(--text-primary)]',
  },
  info: {
    bg: '[background-color:color-mix(in_srgb,var(--ocean)_8%,transparent)]',
    border: '[border-color:color-mix(in_srgb,var(--ocean)_20%,transparent)]',
    text: 'text-[var(--ocean)]',
    badge: 'bg-[var(--ocean)] text-white',
  },
};

const LEVEL_LABELS: Record<string, string> = {
  critical: 'КРИТИЧНО',
  danger: 'ОПАСНО',
  warning: 'ВНИМАНИЕ',
  info: 'ИНФОРМАЦИЯ',
};

interface SafetyWarningsProps {
  tourId?: number | string;
  routeId?: string;
  compact?: boolean;
}

/** «1 сигнал», «2 сигнала», «5 сигналов», «21 сигнал», «12 сигналов». */
export function signalsWord(n: number): string {
  return plural(n, 'сигнал', 'сигнала', 'сигналов');
}

export default function SafetyWarnings({ tourId, routeId, compact = false }: SafetyWarningsProps) {
  const [data, setData] = useState<WarningData | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [expandedSignal, setExpandedSignal] = useState<string | null>(null);

  useEffect(() => {
    if (!tourId && !routeId) return;

    const params = new URLSearchParams();
    if (tourId) params.set('tour_id', String(tourId));
    if (routeId) params.set('route_id', routeId);

    fetch(`/api/safety/warnings?${params}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => setData(d))
      .catch(() => null)
      .finally(() => setLoading(false));
  }, [tourId, routeId]);

  const zoneAlerts = data?.zone_alerts ?? [];
  // Раньше блок исчезал целиком при пустых сигналах. Ограничение зоны —
  // закрытый парк, размытая дорога — приходит отдельно от них, и прятать его
  // вместе с ними значит не показать самое важное.
  if (loading || !data || (data.signals.length === 0 && zoneAlerts.length === 0)) return null;

  const topSignals = compact ? data.signals.slice(0, 2) : data.signals;
  const hasMore = compact && data.signals.length > 2;

  const overallStyle = LEVEL_STYLES[data.danger_level] || LEVEL_STYLES.info;

  return (
    <div className={`rounded-lg border ${overallStyle.border} ${overallStyle.bg} overflow-hidden`}>
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-4 py-3 text-left"
      >
        {/* На 390 px бейджи «ВНИМАНИЕ» и «1 сигнал» переносились внутри себя
            (Эскиз, 13.12, Вачкажец): строка переносит бейдж целиком, а сами
            бейджи не рвутся и не сжимаются. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <Shield className={`w-5 h-5 shrink-0 ${overallStyle.text}`} />
          <span className={`font-semibold text-sm ${overallStyle.text}`}>
            Безопасность маршрута
          </span>
          {/* Оба бейджа — одной группой: на узком экране они переносятся вместе,
              а не по одному. */}
          <span className="inline-flex items-center gap-2 shrink-0">
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap shrink-0 ${overallStyle.badge}`}>
              {LEVEL_LABELS[data.danger_level] || 'ИНФОРМАЦИЯ'}
            </span>
            <span className="text-xs text-[var(--text-muted)] whitespace-nowrap shrink-0">
              {data.signals.length} {signalsWord(data.signals.length)}
            </span>
          </span>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
        )}
      </button>

      {/* Ограничения, заведённые человеком. Всегда раскрыты и всегда первыми:
          «парк закрыт, дорога размыта» решает выход на маршрут сильнее любого
          вычисленного балла риска. */}
      {zoneAlerts.length > 0 && (
        <div className="px-4 pb-2 space-y-2">
          {zoneAlerts.map(a => {
            const style = a.severity === 'critical' ? LEVEL_STYLES.critical
              : a.severity === 'important' ? LEVEL_STYLES.warning
              : LEVEL_STYLES.info;
            return (
              <div key={a.id} className={`rounded-lg border ${style.border} ${style.bg} px-3 py-2.5`}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className={`w-4 h-4 flex-shrink-0 mt-0.5 ${style.text}`} />
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold ${style.text}`}>{a.title}</p>
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed mt-0.5">{a.message}</p>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Источник: {a.source}
                      {a.active_until !== null && ` · до ${new Date(a.active_until).toLocaleDateString('ru-RU')}`}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Спросить об ограничениях не смогли — это не «ограничений нет». */}
      {data.zone_alerts_checked === false && (
        <div className="px-4 pb-2">
          <p className="text-xs text-[var(--text-muted)]">
            Проверить ограничения зоны не удалось — сведения могут быть неполными.
          </p>
        </div>
      )}

      {/* Zone risk alert */}
      {data.zone_risk && data.zone_risk.risk_level !== 'low' && (
        <div className="px-4 pb-2">
          <div className="flex items-center gap-2 text-xs [background-color:color-mix(in_srgb,var(--danger)_15%,transparent)] text-[var(--danger)] px-3 py-2 rounded">
            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
            <span>
              Зона: уровень риска {data.zone_risk.risk_level} ({data.zone_risk.risk_score}/100).
              {actionLabel(data.zone_risk.recommended_action) ? ` ${actionLabel(data.zone_risk.recommended_action)}.` : ''}
            </span>
          </div>
        </div>
      )}

      {/* Signals list */}
      {expanded && (
        <div className="px-4 pb-4 space-y-2">
          {topSignals.map(signal => {
            const SignalIcon = ICON_MAP[signal.icon] || AlertTriangle;
            const style = LEVEL_STYLES[signal.level] || LEVEL_STYLES.info;
            const isExpanded = expandedSignal === signal.hazard;

            return (
              <div key={signal.hazard} className={`rounded border ${style.border} overflow-hidden`}>
                <button
                  onClick={() => setExpandedSignal(isExpanded ? null : signal.hazard)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-left ${style.bg}`}
                >
                  <SignalIcon className={`w-4 h-4 flex-shrink-0 ${style.text}`} />
                  <div className="flex-1 min-w-0">
                    <span className={`text-sm font-medium ${style.text}`}>{signal.title}</span>
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${style.badge}`}>
                    {LEVEL_LABELS[signal.level]}
                  </span>
                  {isExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  )}
                </button>

                {isExpanded && (
                  <div className="px-3 py-3 bg-[var(--bg-card)] space-y-3">
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {signal.message}
                    </p>

                    {signal.precautions.length > 0 && (
                      <div>
                        <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-1.5">
                          Меры предосторожности
                        </p>
                        <ul className="space-y-1">
                          {signal.precautions.map((p, i) => (
                            <li key={i} className="flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                              <span className="text-[var(--accent)] mt-0.5 flex-shrink-0">--</span>
                              {p}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {signal.incident_ref && (
                      <div className="text-[10px] text-[var(--text-muted)] italic border-t border-[var(--border)] pt-2">
                        Реальный инцидент: {signal.incident_ref}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {hasMore && !expanded && (
            <button
              onClick={() => setExpanded(true)}
              className="text-xs text-[var(--ocean)] hover:underline"
            >
              + ещё {data.signals.length - 2} предупреждений
            </button>
          )}

          {/* Emergency contacts */}
          {data.emergency_contacts.length > 0 && (
            <div className="mt-3 pt-3 border-t border-[var(--border)]">
              <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider mb-2">
                Экстренные контакты
              </p>
              <div className="grid grid-cols-2 gap-2">
                {data.emergency_contacts.map((c, i) => (
                  <a
                    key={i}
                    href={telHref(c.phone)}
                    className="flex items-center gap-2 px-2 py-1.5 rounded bg-[var(--bg-hover)] text-xs hover:[background-color:color-mix(in_srgb,var(--accent)_10%,transparent)] transition-colors"
                  >
                    <Phone className="w-3 h-3 text-[var(--accent)]" />
                    <div>
                      <div className="text-[var(--text-primary)] font-medium text-[10px]">{c.name}</div>
                      <div className="text-[var(--text-muted)] text-[10px]">{c.phone}</div>
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Disclaimer */}
          <p className="text-[9px] text-[var(--text-muted)] mt-2 leading-relaxed">
            {data.disclaimer}
          </p>
        </div>
      )}

      {/* Compact: just show top signal titles */}
      {!expanded && (
        <div className="px-4 pb-3">
          <div className="flex flex-wrap gap-1.5">
            {data.signals.slice(0, 4).map(signal => {
              const SignalIcon = ICON_MAP[signal.icon] || AlertTriangle;
              const style = LEVEL_STYLES[signal.level] || LEVEL_STYLES.info;
              return (
                <span
                  key={signal.hazard}
                  className={`inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full ${style.bg} ${style.text} border ${style.border}`}
                >
                  <SignalIcon className="w-3 h-3" />
                  {signal.title}
                </span>
              );
            })}
            {data.signals.length > 4 && (
              <span className="text-[10px] text-[var(--text-muted)] self-center">
                +{data.signals.length - 4}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
