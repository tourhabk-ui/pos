'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ExternalLink, AlertTriangle } from 'lucide-react';

/**
 * 235-ФЗ: сведения гидов из единого федерального реестра (с 01.03.2027).
 * Администратор вносит вид реестра, номер записи, ссылку (у инструктора —
 * вид и категорию маршрута) и ставит «проверено в реестре», сверив запись
 * вручную. Публично строка реестра показывается только со сверкой; после
 * 01.03.2027 гид без неё не рекламируется как гид (lib/guides/registry-235fz).
 */

interface Row {
  id: string;
  name: string;
  guide_reg_kind: 'guide' | 'instructor' | null;
  guide_reg_number: string | null;
  guide_reg_url: string | null;
  guide_reg_route_kind: string | null;
  guide_reg_route_category: string | null;
  guide_reg_verified: boolean;
  guide_reg_checked_at: string | null;
  complete: boolean;
  url_gov: boolean;
}

type Filter = 'missing' | 'unverified' | 'all';

function RowForm({ row, onSaved }: { row: Row; onSaved: () => void }) {
  const [kind, setKind] = useState<Row['guide_reg_kind']>(row.guide_reg_kind);
  const [num, setNum] = useState(row.guide_reg_number ?? '');
  const [url, setUrl] = useState(row.guide_reg_url ?? '');
  const [rk, setRk] = useState(row.guide_reg_route_kind ?? '');
  const [rc, setRc] = useState(row.guide_reg_route_category ?? '');
  const [verified, setVerified] = useState(row.guide_reg_verified);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/admin/guide-registry', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: row.id, guide_reg_kind: kind, guide_reg_number: num, guide_reg_url: url,
          guide_reg_route_kind: rk, guide_reg_route_category: rc, guide_reg_verified: verified,
        }),
      });
      const j = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (!res.ok || !j?.success) { setMsg(j?.error ?? `Не сохранено (HTTP ${res.status})`); return; }
      setMsg('Сохранено');
      onSaved();
    } catch {
      setMsg('Не сохранено: сеть');
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full rounded border border-[var(--border)] bg-[var(--bg-card)] px-2 py-1 text-sm';
  return (
    <li className="ds-card p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-sm text-[var(--text-primary)]">{row.name}</p>
        <span className="text-xs text-[var(--text-muted)]">
          {row.guide_reg_verified ? 'сверено' : row.complete ? 'заполнено, не сверено' : 'нет сведений'}
          {row.guide_reg_checked_at ? ` · ${new Date(row.guide_reg_checked_at).toLocaleDateString('ru-RU')}` : ''}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-[var(--text-secondary)]">Реестр
          <select className={input} value={kind ?? ''} onChange={(e) => setKind((e.target.value || null) as Row['guide_reg_kind'])}>
            <option value="">не указан</option>
            <option value="guide">экскурсоводы (гиды)</option>
            <option value="instructor">инструкторы-проводники</option>
          </select>
        </label>
        <label className="text-xs text-[var(--text-secondary)]">Номер записи
          <input className={input} value={num} maxLength={64} onChange={(e) => setNum(e.target.value)} />
        </label>
        <label className="text-xs text-[var(--text-secondary)]">Ссылка на запись (https)
          <input className={input} value={url} maxLength={500} inputMode="url" onChange={(e) => setUrl(e.target.value)} />
        </label>
        {kind === 'instructor' && (
          <>
            <label className="text-xs text-[var(--text-secondary)]">Вид маршрута
              <input className={input} value={rk} maxLength={200} onChange={(e) => setRk(e.target.value)} />
            </label>
            <label className="text-xs text-[var(--text-secondary)]">Категория сложности
              <input className={input} value={rc} maxLength={50} onChange={(e) => setRc(e.target.value)} />
            </label>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
          Проверено в реестре
        </label>
        {row.guide_reg_url && (
          <a href={row.guide_reg_url} target="_blank" rel="noopener noreferrer" className="text-xs text-[var(--ocean)] inline-flex items-center gap-1">
            открыть запись <ExternalLink size={12} />
          </a>
        )}
        {row.guide_reg_url && !row.url_gov && (
          <span className="text-xs text-[var(--warning)] inline-flex items-center gap-1">
            <AlertTriangle size={12} /> адрес не на gov.ru — сверьте, что это официальный реестр
          </span>
        )}
        <button type="button" onClick={save} disabled={busy} className="ds-btn ds-btn-primary text-sm ml-auto">
          {busy ? <Loader2 size={14} className="animate-spin" /> : 'Сохранить'}
        </button>
      </div>
      {msg && <p className="text-xs text-[var(--text-secondary)]" role="status">{msg}</p>}
    </li>
  );
}

export default function GuideRegistryPanel() {
  const [filter, setFilter] = useState<Filter>('missing');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ruleActive, setRuleActive] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/guide-registry?filter=${filter}`);
      const j = await res.json().catch(() => null) as { success?: boolean; data?: Row[]; error?: string; rule_active?: boolean } | null;
      if (!res.ok || !j?.success) { setRows(null); setError(j?.error ?? `HTTP ${res.status}`); return; }
      setRows(j.data ?? []);
      setRuleActive(j.rule_active ?? null);
    } catch {
      setRows(null); setError('сеть');
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="mt-8" aria-labelledby="guide-registry-h">
      <h2 id="guide-registry-h" className="text-lg font-semibold text-[var(--text-primary)]">Федеральный реестр (235-ФЗ)</h2>
      <p className="text-sm text-[var(--text-secondary)] mt-1 mb-3">
        С 01.03.2027 реклама услуг гида и инструктора-проводника — только с ФИО, номером записи в едином федеральном реестре
        и ссылкой на неё (у инструктора — вид и категория маршрута). Без сверенной записи гид после этой даты не показывается
        туристам как гид. {ruleActive === true ? 'Правило уже действует.' : ruleActive === false ? 'Правило пока не действует.' : ''}
      </p>
      <div className="flex gap-2 mb-3 text-sm">
        {(['missing', 'unverified', 'all'] as Filter[]).map((f) => (
          <button key={f} type="button" onClick={() => setFilter(f)}
            className={`ds-btn ${filter === f ? 'ds-btn-primary' : 'ds-btn-secondary'} text-sm`}>
            {f === 'missing' ? 'Без номера' : f === 'unverified' ? 'Не сверены' : 'Все'}
          </button>
        ))}
      </div>
      {error ? (
        <p className="text-sm text-[var(--danger)]">Список не загрузился: {error}</p>
      ) : rows === null ? (
        <p className="text-sm text-[var(--text-muted)]">Загрузка…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">В этом фильтре гидов нет.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => <RowForm key={r.id} row={r} onSaved={load} />)}
        </ul>
      )}
    </section>
  );
}
