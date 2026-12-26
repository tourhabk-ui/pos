'use client';

import { useState } from 'react';
import type { MeasurementRow } from '@/lib/seo-geo/types';
import { engineLabel } from '@/lib/seo-geo/schema';
import { dayRu, protocolWords, resultWords, shortUrl } from './_words';

interface SearchItem { url?: string; query?: string; impressions: number | null; clicks: number | null; position: number | null }
interface AnswerItem { question_id: string; question: string; run: number; outcome: string; text: string; sources: string[]; cited: boolean | null }
interface Items { pages?: SearchItem[]; queries?: SearchItem[]; answers?: AnswerItem[] }

const show = (v: number | null) => (v === null ? 'не передано' : v.toLocaleString('ru-RU', { maximumFractionDigits: 1 }));

function Rows({ items }: { items: Items }) {
  if (items.answers) {
    return (
      <ul className="space-y-4">
        {items.answers.map((a) => (
          <li key={`${a.question_id}-${a.run}`} className="text-sm">
            <p className="font-semibold">{a.question} <span className="font-normal text-[var(--text-muted)]">прогон {a.run}</span></p>
            <p className="text-[var(--text-secondary)]">{a.outcome === 'could_not_ask' ? 'Ответа не получено' : a.cited ? 'vedarai.ru назван' : 'vedarai.ru не назван'}</p>
            {a.text && <p className="mt-1 whitespace-pre-wrap break-words">{a.text}</p>}
            {a.sources.length > 0 && <p className="mt-1 break-all text-xs text-[var(--text-muted)]">Источники: {a.sources.join(', ')}</p>}
          </li>
        ))}
      </ul>
    );
  }
  const rows = [...(items.pages ?? []), ...(items.queries ?? [])];
  if (rows.length === 0) return <p className="text-sm">Строк в замере нет.</p>;
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((r, i) => (
        <li key={i}>
          <span className="break-words font-semibold">{r.url ? shortUrl(r.url) : r.query}</span>
          <span className="block tabular-nums text-[var(--text-secondary)]">показы {show(r.impressions)}, клики {show(r.clicks)}, позиция {show(r.position)}</span>
        </li>
      ))}
    </ul>
  );
}

function RawItems({ id }: { id: number }) {
  const [state, setState] = useState<'closed' | 'loading' | 'failed' | { items: Items | null }>('closed');
  async function open() {
    setState('loading');
    try {
      const res = await fetch(`/api/admin/seo-geo/measurements?id=${id}`);
      const body = (await res.json()) as { data?: { items: Items | null } };
      setState(res.ok && body.data ? body.data : 'failed');
    } catch {
      setState('failed');
    }
  }
  const opened = typeof state === 'object';
  return (
    <>
      <button type="button" className="ds-btn ds-btn-secondary" aria-expanded={opened} disabled={state === 'loading'}
        onClick={() => (opened ? setState('closed') : void open())}>
        {opened ? 'Скрыть строки' : state === 'loading' ? 'Загружаю' : 'Показать строки'}
      </button>
      {state === 'failed' && <p role="alert" className="text-sm">Строки замера не загрузились.</p>}
      {opened && <div className="max-h-96 overflow-y-auto">{state.items ? <Rows items={state.items} /> : <p className="text-sm">Строк в замере нет.</p>}</div>}
    </>
  );
}

export default function MeasurementLog({ rows }: { rows: MeasurementRow[] }) {
  if (rows.length === 0) return <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">Замеров ещё не записано.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((m) => (
        <li key={m.id} className="ds-card space-y-2 p-4">
          <p className="font-semibold">{engineLabel(m.engine)}, {dayRu(m.measured_on)} <span className="font-normal text-sm text-[var(--text-muted)]">№{m.id}</span></p>
          <p className="text-sm tabular-nums">{resultWords(m)}</p>
          <p className="break-words text-xs text-[var(--text-muted)]">{protocolWords(m)}</p>
          {m.status === 'measured' && <RawItems id={m.id} />}
        </li>
      ))}
    </ul>
  );
}
