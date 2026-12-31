'use client';

/**
 * Полоса безопасности 48 px под шапкой /map v2 (PR 1):
 * - слева: «Сводка МЧС · N ▾» (44 px, спокойное состояние при N = 0, без glass/blur),
 *   по клику раскрывает компактную карточку с фильтром «Весь край / Район», не перекрывающую центр карты;
 * - справа: «Я вернулся» (/return, 44 px, #1E4D45 / var(--success)), показывается всегда.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { ageLabel, mapThreatSummary, type SafetyStatusPayload } from '@/lib/safety/map-threat-summary';
import { districtStateLine, mapZoneThreats, type DangerSummaryPayload } from '@/lib/safety/map-zone-threats';
import { formatMchsSummaryLabel } from '@/lib/map/v2-helpers';
import { useOverlayEscape } from '@/hooks/use-modal-dialog';

const CACHE_KEY = 'vedar_map_threat';
const RISK_CACHE_KEY = 'vedar_map_zone_risk';

function readCache<T>(key: string): { data: T; ts: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T; ts?: number };
    return parsed.data && typeof parsed.ts === 'number' ? { data: parsed.data, ts: parsed.ts } : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: unknown): void {
  try { localStorage.setItem(key, JSON.stringify({ data, ts: Date.now() })); } catch { /* private mode */ }
}

interface Known<T> { data: T | null; ageMs: number | null; pending?: boolean }

export interface MapSafetyStripProps {
  defaultOpen?: boolean;
  onAlertCountChange?: (count: number | null) => void;
  /**
   * Телефон, открыт список мест (#4938): 'float' — кнопки лежат плашками поверх
   * карты, 'hidden' — список почти во весь экран, места им нет. SOS — в шапке, всегда.
   */
  overMap?: 'float' | 'hidden' | null;
}

export function MapSafetyStrip({ defaultOpen = false, onAlertCountChange, overMap = null }: MapSafetyStripProps) {
  const [feed, setFeed] = useState<Known<SafetyStatusPayload>>({ data: null, ageMs: null, pending: true });
  const [risk, setRisk] = useState<Known<DangerSummaryPayload> | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [scope, setScope] = useState<'krai' | 'district'>('krai');
  const closeSummary = useCallback(() => setOpen(false), []);
  // Сводка МЧС закрывается по Escape (живая проверка PR 1, десктоп) — через
  // общую стопку слоёв: одно нажатие закрывает только верхний слой.
  useOverlayEscape(open, closeSummary);
  // Плашки спрятаны — спрятанная сводка не перехватывает Escape у списка.
  if (open && overMap === 'hidden') setOpen(false);
  const [selectedZone, setSelectedZone] = useState<string>('all');
  const panelId = useId();
  const riskAsked = useRef(false);
  const mounted = useRef(true);
  const onAlertCountRef = useRef(onAlertCountChange);
  useEffect(() => {
    onAlertCountRef.current = onAlertCountChange;
  }, [onAlertCountChange]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = readCache<SafetyStatusPayload>(CACHE_KEY);
    if (cached) {
      void Promise.resolve().then(() => {
        if (!cancelled) setFeed({ data: cached.data, ageMs: Date.now() - cached.ts, pending: false });
      });
    }

    fetch('/api/public/safety-status')
      .then((r) => r.json())
      .then((j: { success?: boolean; data?: SafetyStatusPayload }) => {
        if (cancelled) return;
        if (j?.success && j.data) {
          if (j.data.unavailable !== true) writeCache(CACHE_KEY, j.data);
          if (j.data.unavailable === true && cached) {
            setFeed({ data: cached.data, ageMs: Date.now() - cached.ts, pending: false });
          } else {
            setFeed({ data: j.data, ageMs: null, pending: false });
          }
        } else if (!cached) {
          setFeed({ data: null, ageMs: null, pending: false });
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setFeed({ data: null, ageMs: null, pending: false });
      });

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!open || riskAsked.current) return;
    riskAsked.current = true;
    const cached = readCache<DangerSummaryPayload>(RISK_CACHE_KEY);
    void Promise.resolve().then(() => {
      if (mounted.current) {
        setRisk(cached ? { data: cached.data, ageMs: Date.now() - cached.ts } : { data: null, ageMs: null, pending: true });
      }
    });
    fetch('/api/public/danger-summary')
      .then((r) => r.json())
      .then((j: DangerSummaryPayload) => {
        if (!mounted.current) return;
        if (j && j.ok !== false) {
          writeCache(RISK_CACHE_KEY, j);
          setRisk({ data: j, ageMs: null });
        } else if (!cached) {
          setRisk({ data: { ok: false }, ageMs: null });
        }
      })
      .catch(() => {
        if (mounted.current && !cached) setRisk({ data: { ok: false }, ageMs: null });
      });
  }, [open]);

  const summary = useMemo(
    () => (feed.pending && !feed.data ? null : mapThreatSummary(feed.data, feed.ageMs ?? undefined)),
    [feed.data, feed.ageMs, feed.pending],
  );

  const activeCount = useMemo<number | null>(() => {
    if (!feed.data || feed.data.unavailable === true) return null;
    const c = typeof feed.data.activeCount === 'number' ? feed.data.activeCount : 0;
    if (feed.data.hasAlert === true && c === 0) return 1;
    return Math.max(0, c);
  }, [feed.data]);

  useEffect(() => {
    onAlertCountRef.current?.(activeCount);
  }, [activeCount]);

  const btnState = feed.pending && !feed.data
    ? formatMchsSummaryLabel(null, 'loading')
    : !feed.data || feed.data.unavailable === true
      ? formatMchsSummaryLabel(null, 'unavailable')
      : formatMchsSummaryLabel(activeCount, 'ok');

  const threats = useMemo(
    () => mapZoneThreats(feed.data, risk?.data ?? null),
    [feed.data, risk?.data],
  );

  const visibleDistricts = useMemo(() => {
    if (scope === 'krai' || selectedZone === 'all') return threats.districts;
    return threats.districts.filter((d) => d.zone === selectedZone);
  }, [scope, selectedZone, threats.districts]);

  const Icon = !btnState.isCalm ? ShieldAlert : summary?.state === 'calm' ? ShieldCheck : ShieldQuestion;
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <div
      data-testid="map-safety-strip"
      data-over-map={overMap ?? undefined}
      className={`relative z-[650] h-12 min-h-[48px] w-full bg-[var(--bg-primary)] border-b border-[var(--border)] px-3 sm:px-4 flex items-center justify-between gap-2 ${
        overMap === null ? '' : 'max-lg:absolute max-lg:top-full max-lg:left-0 max-lg:mt-1 max-lg:bg-transparent max-lg:border-transparent max-lg:pointer-events-none max-lg:*:pointer-events-auto max-lg:*:shadow-md'
      } ${overMap === 'hidden' ? 'max-lg:hidden' : ''}`}
    >
      {/* Слева: Сводка МЧС · N ▾ */}
      <div className="relative min-w-0">
        <button
          type="button"
          data-testid="mchs-summary-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 min-h-[44px] max-w-full px-3 rounded-lg border bg-[var(--bg-card)] text-left text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          style={{ borderColor: !btnState.isCalm ? 'var(--warning)' : 'var(--border)' }}
        >
          <Icon
            className="w-4 h-4 shrink-0"
            style={{ color: !btnState.isCalm ? 'var(--warning)' : 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <span className="truncate tabular-nums">{btnState.label}</span>
          <Chevron className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        </button>

        {/* Выпадающая карточка сводки — прижата к левому краю, не заслоняет центр карты */}
        {open && (
          <section
            id={panelId}
            data-testid="mchs-summary-dropdown"
            aria-label="Сводка МЧС по краю и районам"
            className="absolute left-0 top-[calc(100%+6px)] z-[660] w-[min(360px,calc(100vw-24px))] max-h-[55vh] overflow-y-auto rounded-xl border bg-[var(--bg-card)] p-3 shadow-lg text-[var(--text-primary)]"
            style={{ borderColor: !btnState.isCalm ? 'var(--warning)' : 'var(--border)' }}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-xs font-bold leading-tight">Сводка МЧС</h2>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => { setScope('krai'); setSelectedZone('all'); }}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    scope === 'krai'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Весь край
                </button>
                <button
                  type="button"
                  onClick={() => setScope('district')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    scope === 'district'
                      ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Район
                </button>
              </div>
            </div>

            {scope === 'district' && threats.districts.length > 0 && (
              <div className="mb-2">
                <label htmlFor={`${panelId}-zone`} className="sr-only">Выбрать район</label>
                <select
                  id={`${panelId}-zone`}
                  value={selectedZone}
                  onChange={(e) => setSelectedZone(e.target.value)}
                  className="w-full min-h-[36px] rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="all">Все районы ({threats.districts.length})</option>
                  {threats.districts.map((d) => (
                    <option key={d.zone} value={d.zone}>{d.name}</option>
                  ))}
                </select>
              </div>
            )}

            {feed.ageMs != null && (
              <p className="text-[11px] text-[var(--text-muted)] mb-2">
                Лента — {ageLabel(feed.ageMs)}, сейчас могла измениться.
              </p>
            )}

            {!threats.feedKnown && (
              <p className="text-xs text-[var(--text-secondary)] mb-2">
                Лента тревог не прочиталась — обстановка в районах неизвестна.
              </p>
            )}

            {scope === 'krai' && threats.kraiWide.length > 0 && (
              <div className="mb-2">
                <h3 className="text-[11px] font-bold leading-tight text-[var(--warning)]">По всему краю</h3>
                <ul className="mt-1 space-y-1">
                  {threats.kraiWide.map((t) => (
                    <li key={t} className="text-xs leading-snug text-[var(--text-primary)]">{t}</li>
                  ))}
                </ul>
              </div>
            )}

            <ul className="space-y-2">
              {visibleDistricts.map((d) => (
                <li
                  key={d.zone}
                  className="pl-2"
                  style={{ borderLeft: `2px solid ${d.state === 'alert' ? 'var(--warning)' : 'var(--border)'}` }}
                >
                  <div className="text-xs font-bold leading-tight">{d.name}</div>
                  <div className="text-[11px] leading-snug text-[var(--text-secondary)]">
                    {districtStateLine(d)}
                  </div>
                  {d.alerts.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {d.alerts.map((t) => (
                        <li key={t} className="text-[11px] leading-snug text-[var(--text-primary)]">{t}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-3 pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2 text-xs">
              <Link href="/safety#radar" className="font-semibold text-[var(--accent)] hover:underline">
                Радар и сводка →
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Свернуть
              </button>
            </div>
          </section>
        )}
      </div>

      {/* Справа: «Я вернулся» — показывается всегда, без перекрытия чипами */}
      <Link
        href="/return"
        data-testid="map-return-link"
        className="inline-flex items-center justify-center shrink-0 min-h-[44px] px-3.5 rounded-lg bg-[var(--success)] text-white text-sm font-semibold no-underline hover:opacity-90 transition-opacity"
      >
        Я вернулся
      </Link>
    </div>
  );
}
