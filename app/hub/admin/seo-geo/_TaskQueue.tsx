'use client';

import { useState } from 'react';
import type { MeasurementRow } from '@/lib/seo-geo/types';
import type { TaskRow } from '@/lib/seo-geo/types';
import { engineLabel, OWNER_LABEL, REASON_LABEL, TASK_OWNERS } from '@/lib/seo-geo/words';
import { dayRu, num, shortUrl } from './_words';

const target = (t: TaskRow) => (t.target_url ? shortUrl(t.target_url) : `«${t.target_query}»`);

const fact = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : 'не передано');

/** Числа, по которым задача заведена. */
function why(t: TaskRow): string | null {
  const d = t.details;
  if (t.reason === 'low_ctr' && typeof d.missed_clicks === 'number') {
    return `Недобор кликов: ${fact(d.missed_clicks)}; показы ${fact(d.impressions)}, клики ${fact(d.clicks)}, позиция ${fact(d.position)}`;
  }
  if (t.reason === 'ai_miss' && Array.isArray(d.questions)) {
    return `Спрашивали: ${d.questions.map((q) => `«${String(q)}»`).join(', ')}${d.brand_name === true ? '. Имя «Ведар» названо, сайта нет' : ''}`;
  }
  return null;
}

const PROTOCOL = ['engine', 'capture_path', 'lang', 'question_set_sha256', 'web_search', 'window_days'] as const;

/** Замеры, снятые так же, как исходный. Исчез ли промах, решает сервер (closeProblem). */
function closers(t: TaskRow, all: MeasurementRow[]): MeasurementRow[] {
  const origin = all.find((m) => m.id === t.measurement_id);
  return all.filter((m) => m.status === 'measured' && m.id !== t.measurement_id
    && (origin ? PROTOCOL.every((k) => m[k] === origin[k]) : t.engine === null || m.engine === t.engine) && m.measured_on >= (t.measured_on ?? t.created_on));
}

function Task({ t, measurements, onChanged }: { t: TaskRow; measurements: MeasurementRow[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = t.reason === 'not_crawled' ? [] : closers(t, measurements);
  const [by, setBy] = useState('');

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/seo-geo/tasks/${t.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) {
        const r = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(r?.error ?? 'Задача не изменена');
      } else await onChanged();
    } catch {
      setError('Нет связи: задача не изменена');
    } finally {
      setBusy(false);
    }
  }

  const reason = why(t);
  return (
    <li className="ds-card space-y-3 p-4">
      <div>
        <p className="font-semibold break-words">
          {t.target_url ? <a href={t.target_url} className="text-[var(--ocean)] underline">{target(t)}</a> : target(t)}
        </p>
        <p className="text-sm">{REASON_LABEL[t.reason]}</p>
        {reason && <p className="text-sm text-[var(--text-secondary)]">{reason}</p>}
        {t.notes && <p className="text-sm whitespace-pre-wrap">{t.notes}</p>}
        <p className="text-xs text-[var(--text-muted)]">
          {t.engine && `${engineLabel(t.engine)} · `}Заведена {dayRu(t.created_on)}
          {t.check_after && ` · ${t.overdue ? 'пора проверить, срок был' : 'проверить после'} ${dayRu(t.check_after)}`}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">Исполнитель
          <select className="ds-input mt-1 block text-base" value={t.owner} disabled={busy} onChange={(e) => void patch({ owner: e.target.value })}>
            {TASK_OWNERS.map((o) => <option key={o} value={o}>{OWNER_LABEL[o]}</option>)}
          </select>
        </label>
        {t.reason === 'not_crawled' ? (
          <button type="button" className="ds-btn ds-btn-secondary" disabled={busy} onClick={() => void patch({ status: 'done' })}>Проверить обход и закрыть</button>
        ) : options.length > 0 ? (
          <>
            <label className="text-xs">Замер после правки
              <select className="ds-input mt-1 block text-base" value={by} disabled={busy} onChange={(e) => setBy(e.target.value)}>
                <option value="">Выберите</option>
                {options.map((m) => <option key={m.id} value={m.id}>{engineLabel(m.engine)}, {dayRu(m.measured_on)}, №{m.id}</option>)}
              </select>
            </label>
            <button type="button" className="ds-btn ds-btn-secondary" disabled={busy || !by}
              onClick={() => void patch({ status: 'done', closed_by_measurement_id: Number(by) })}>Готово</button>
          </>
        ) : <p className="text-sm text-[var(--text-muted)]">Закрыть можно будет после нового замера.</p>}
        <button type="button" className="ds-btn ds-btn-secondary" disabled={busy} onClick={() => void patch({ status: 'unchecked' })}>Снять без проверки</button>
      </div>
      {error && <p role="alert" className="text-sm">{error}</p>}
    </li>
  );
}

export default function TaskQueue({ tasks, total, measurements, onChanged }: {
  tasks: TaskRow[]; total: number; measurements: MeasurementRow[]; onChanged: () => Promise<void>;
}) {
  if (tasks.length === 0) {
    return <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">Открытых задач нет. Они появляются сами, когда рутина записывает замер.</p>;
  }
  return (
    <>
      <p className="ds-card border-[var(--accent)] p-4">
        <span className="font-semibold">Следующее действие:</span> {target(tasks[0])}. {REASON_LABEL[tasks[0].reason]}.
      </p>
      {total > tasks.length && <p className="text-sm">Показано {num(tasks.length)} из {num(total)}.</p>}
      <ul className="space-y-3">{tasks.map((t) => <Task key={t.id} t={t} measurements={measurements} onChanged={onChanged} />)}</ul>
    </>
  );
}
