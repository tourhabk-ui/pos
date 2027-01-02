'use client';

/**
 * Отказы ИИ-агентам по лимиту запросов (#5041, шаг 1). Строка под блоком
 * ИИ-краулеров: получают ли агенты 429 от общего предела запросов с IP.
 * Не прочитали — так и сказано, а не «отказов нет» (§4.0).
 */
import React, { useEffect, useState } from 'react';
import { agentRefusalsLine, type AgentRefusals as Summary } from '@/lib/analytics/agent-refusals';

/** Ответ маршрута — только нужной формы; иное — «не прочитано», а не падение страницы. */
function summaryFrom(body: unknown): Summary | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { success?: unknown; data?: unknown };
  if (b.success !== true || !b.data || typeof b.data !== 'object') return null;
  const d = b.data as Partial<Summary>;
  if (typeof d.days !== 'number' || typeof d.total !== 'number' || typeof d.refused !== 'number' || !Array.isArray(d.byFamily)) return null;
  const byFamily = d.byFamily.filter((f): f is Summary['byFamily'][number] =>
    !!f && typeof f.ua_family === 'string' && typeof f.refused === 'number' && typeof f.total === 'number');
  return { days: d.days, total: d.total, refused: d.refused, byFamily };
}

export default function AgentRefusals() {
  const [state, setState] = useState<{ data: Summary | null; failed: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/analytics/agent-refusals')
      .then((r) => r.json())
      .then((body: unknown) => {
        if (!cancelled) {
          const data = summaryFrom(body);
          setState(data ? { data, failed: false } : { data: null, failed: true });
        }
      })
      .catch(() => { if (!cancelled) setState({ data: null, failed: true }); });
    return () => { cancelled = true; };
  }, []);
  if (!state) return null;
  return (
    <div data-agent-refusals className="text-xs text-[var(--text-secondary)] mt-2">
      <p>{state.failed || !state.data ? 'Отказы ИИ-агентам по лимиту запросов: не прочитано.' : agentRefusalsLine(state.data)}</p>
      {state.data && state.data.byFamily.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {state.data.byFamily.map((f) => (
            <li key={f.ua_family}>{f.ua_family}: {f.refused.toLocaleString('ru-RU')} из {f.total.toLocaleString('ru-RU')}</li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-[var(--text-muted)]">Считаются агенты, чей User-Agent себя называет; подпись агента (Web Bot Auth) пока не записывается.</p>
    </div>
  );
}
