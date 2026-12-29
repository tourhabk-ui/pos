'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { List } from 'lucide-react';
import { VISIT_TABS, VISIT_TAB_LABEL, type AiCrawlerRow, type VisitLogRow, type VisitTab } from '@/lib/analytics/visit-log';
import { suspectReasonText } from '@/lib/analytics/suspected-bot';
import { utmChip } from '@/lib/analytics/utm';
import { TARGET_STEP_LABEL, isTargetStepKind } from '@/lib/analytics/target-step';

/**
 * Журнал заходов: вкладки по аудитории со счётчиками, чип UTM в «Источнике»,
 * раскрытие строки с полными метками, фильтры «Только с UTM» и «Только 404».
 * Требования Эскиза 21.12: 6–7 колонок без горизонтального скролла, бейдж 404
 * не красный.
 */

interface LogData {
  counts: Record<VisitTab, number> | null;
  rows: VisitLogRow[];
  utm_columns: boolean;
  ai_server: AiCrawlerRow[] | null;
  ai_summary: { crawlers: Array<{ ua_family: string; hits: number }>; top_paths: Array<{ path: string; hits: number }> } | null;
}

function targetLabel(v: string | null): string | null {
  if (!v) return null;
  return [...new Set(v.split('+').filter(Boolean))]
    .map((k) => (isTargetStepKind(k) ? TARGET_STEP_LABEL[k] : k)).join(', ');
}

function dwell(ms: number | null): string {
  if (ms == null) return '—';
  return ms < 1000 ? `${ms} мс` : `${Math.round(ms / 1000)} с`;
}

function reasonLabel(row: VisitLogRow, short: boolean): string | null {
  if (!row.suspected_bot) return null;
  return suspectReasonText(row.suspected_reason, short) ?? 'причина не названа';
}

export default function VisitLog() {
  const [tab, setTab] = useState<VisitTab>('people');
  const [utmOnly, setUtmOnly] = useState(false);
  const [nfOnly, setNfOnly] = useState(false);
  const [data, setData] = useState<LogData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  // Номер последнего запроса: медленный ответ прежней вкладки или фильтра
  // не должен перезаписать данные уже выбранной вкладки.
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setError(null);
    try {
      const qs = new URLSearchParams({ hours: '48', tab });
      // Скрытые на вкладке «ИИ-краулеры» фильтры её выдачу не сужают.
      if (tab !== 'ai' && utmOnly) qs.set('utm', '1');
      if (tab !== 'ai' && nfOnly) qs.set('nf', '1');
      const res = await fetch(`/api/admin/analytics/visit-log?${qs.toString()}`);
      const json = await res.json();
      if (seq !== requestSeq.current) return;
      if (json.success) setData(json.data);
      else setError(json.error ?? 'Журнал не загрузился');
    } catch (err) {
      if (seq !== requestSeq.current) return;
      console.error('[visit-log] журнал не загрузился:', err instanceof Error ? err.message : 'ошибка');
      setError('Журнал не загрузился');
    }
  }, [tab, utmOnly, nfOnly]);

  useEffect(() => {
    void load();
    return () => { requestSeq.current += 1; };
  }, [load]);

  const chip = (active: boolean) =>
    `px-2.5 py-1 text-xs rounded-full border transition-colors ${
      active
        ? 'bg-[var(--accent)] text-[var(--bg-card)] border-[var(--accent)]'
        : 'bg-[var(--bg-card)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
    }`;

  return (
    <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-4 space-y-3" aria-label="Журнал заходов">
      <div className="flex items-center gap-2">
        <List className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
        <p className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">Журнал заходов · 48 часов</p>
      </div>

      <div role="tablist" className="flex flex-wrap gap-1.5">
        {VISIT_TABS.map((t) => {
          const n = data?.counts?.[t];
          const active = t === tab;
          return (
            <button
              key={t}
              role="tab"
              aria-selected={active}
              onClick={() => { setTab(t); setOpen(null); }}
              className={`px-3 py-1.5 text-xs rounded-md border transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--bg-card)] border-[var(--accent)]'
                  : 'bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {VISIT_TAB_LABEL[t]}
              <span className="ml-1.5 font-mono tabular-nums opacity-80">{n == null ? '' : n}</span>
            </button>
          );
        })}
      </div>

      {tab !== 'ai' && (
        <div className="flex flex-wrap gap-1.5">
          <button className={chip(utmOnly)} aria-pressed={utmOnly} onClick={() => setUtmOnly((v) => !v)}>Только с UTM</button>
          <button className={chip(nfOnly)} aria-pressed={nfOnly} onClick={() => setNfOnly((v) => !v)}>Только 404</button>
        </div>
      )}

      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

      {tab === 'ai' && (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-md border border-[var(--border)] p-3">
              <p className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] mb-2">Кто заходил · серверный срез</p>
              {data?.ai_summary?.crawlers.length ? (
                <ul className="space-y-1">
                  {data.ai_summary.crawlers.map((c) => (
                    <li key={c.ua_family} className="flex justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">{c.ua_family}</span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">{c.hits}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-[var(--text-muted)]">Серверных заходов ИИ-краулеров за окно нет.</p>}
            </div>
            <div className="rounded-md border border-[var(--border)] p-3">
              <p className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] mb-2">Топ-5 страниц</p>
              {data?.ai_summary?.top_paths.length ? (
                <ul className="space-y-1">
                  {data.ai_summary.top_paths.map((c) => (
                    <li key={c.path} className="flex justify-between gap-3 text-xs">
                      <span className="font-mono text-[var(--text-secondary)] truncate">{c.path}</span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">{c.hits}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-[var(--text-muted)]">Пока пусто.</p>}
            </div>
          </div>
          <table className="w-full text-xs table-fixed">
            <thead>
              <tr className="text-left text-[var(--text-muted)] border-b border-[var(--border)]">
                <th className="py-1.5 w-12 md:w-16 font-medium">Дата</th>
                <th className="py-1.5 w-[72px] md:w-28 font-medium">Краулер</th>
                <th className="py-1.5 font-medium">Страница</th>
                <th className="py-1.5 w-12 md:w-14 text-right font-medium">Статус</th>
                <th className="py-1.5 w-10 md:w-14 text-right font-medium">Хиты</th>
              </tr>
            </thead>
            <tbody>
              {(data?.ai_server ?? []).map((r, i) => (
                <tr key={`${r.day}-${r.ua_family}-${r.path}-${r.status_code}-${i}`} className="border-b border-[var(--border)]/60">
                  <td className="py-1.5 font-mono text-[var(--text-secondary)]">{r.day}</td>
                  <td className="py-1.5 text-[var(--text-primary)]">{r.ua_family}</td>
                  <td className="py-1.5 font-mono text-[var(--text-secondary)] break-all">{r.path}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{r.status_code}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{r.hits}</td>
                </tr>
              ))}
              {(data?.ai_server ?? []).length === 0 && (
                <tr><td colSpan={5} className="py-3 text-[var(--text-muted)]">Серверный срез пуст: он считается с момента выкладки.</td></tr>
              )}
            </tbody>
          </table>
          <p className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">ИИ-краулеры, исполнившие скрипт страницы (маяк)</p>
        </div>
      )}

      <table className="hidden md:table w-full text-xs table-fixed">
        <thead>
          <tr className="text-left text-[var(--text-muted)] border-b border-[var(--border)]">
            <th className="py-1.5 w-[64px] md:w-[92px] lg:w-[124px] lg:pr-3 font-medium">Время</th>
            <th className="py-1.5 font-medium">Страница</th>
            <th className="py-1.5 w-[76px] md:w-[130px] font-medium">Источник</th>
            <th className="hidden md:table-cell py-1.5 w-[64px] font-medium">Устр.</th>
            <th className="hidden md:table-cell py-1.5 w-[56px] text-right font-medium">Время на стр.</th>
            <th className="py-1.5 w-[60px] md:w-[90px] lg:w-[124px] font-medium pl-2 md:pl-3">Цель визита</th>
          </tr>
        </thead>
        <tbody>
          {(data?.rows ?? []).map((r) => {
            const c = utmChip(r.utm_source, r.utm_medium);
            const expanded = open === r.id;
            const reasonShort = reasonLabel(r, true);
            const reasonFull = reasonLabel(r, false);
            return (
              <React.Fragment key={r.id}>
                <tr
                  className="border-b border-[var(--border)]/60 cursor-pointer hover:bg-[var(--bg-hover)]"
                  onClick={() => setOpen(expanded ? null : r.id)}
                >
                  <td className="py-1.5 lg:pr-3 font-mono text-[var(--text-secondary)] lg:whitespace-nowrap">{r.time_kamchatka}</td>
                  <td className="py-1.5 font-mono text-[var(--text-primary)] break-all">
                    {r.path}
                    {r.is_not_found && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-sans bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border)]">404</span>
                    )}
                    {reasonShort && (
                      <span className="ml-1.5 inline-block whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-sans bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border)]">{reasonShort}</span>
                    )}
                  </td>
                  <td className="py-1.5 break-words">
                    {c ? (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] break-all bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-primary)]">{c}</span>
                    ) : (
                      <span className="text-[var(--text-secondary)]">{r.referrer_host || '—'}</span>
                    )}
                  </td>
                  <td className="hidden md:table-cell py-1.5 text-[var(--text-secondary)]">{r.device || r.ua_family || '—'}</td>
                  <td className="hidden md:table-cell py-1.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">{dwell(r.dwell_ms)}</td>
                  <td className="py-1.5 pl-2 md:pl-3 text-[var(--text-secondary)] break-words lg:truncate">{targetLabel(r.visit_target) ?? '—'}</td>
                </tr>
                {expanded && (
                  <tr className="border-b border-[var(--border)]/60 bg-[var(--bg-primary)]">
                    <td colSpan={6} className="py-2 px-2">
                      <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-[11px]">
                        <div><dt className="text-[var(--text-muted)]">utm_source</dt><dd className="font-mono">{r.utm_source || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">utm_medium</dt><dd className="font-mono">{r.utm_medium || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">utm_campaign</dt><dd className="font-mono break-all">{r.utm_campaign || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">Источник (хост)</dt><dd className="font-mono">{r.referrer_host || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">Предыдущая страница</dt><dd className="font-mono truncate">{r.from_path || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">Браузер или робот</dt><dd className="font-mono">{r.ua_family || '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">Целевой шаг</dt><dd>{targetLabel(r.target_step) ?? '—'}</dd></div>
                        <div><dt className="text-[var(--text-muted)]">Визит</dt><dd className="font-mono">{r.session_id ? r.session_id.slice(0, 8) : '—'}</dd></div>
                        {reasonFull && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Признак</dt><dd>{reasonFull}</dd></div>}
                      </dl>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
          {data && (data.rows ?? []).length === 0 && (
            <tr><td colSpan={6} className="py-3 text-[var(--text-muted)]">Заходов в этой вкладке за 48 часов нет.</td></tr>
          )}
        </tbody>
      </table>

      {/* Узкий экран: строки списком, таблица из 4 колонок там не читается. */}
      {tab !== 'ai' || (data?.rows.length ?? 0) > 0 ? (
        <ul className="md:hidden divide-y divide-[var(--border)] text-xs">
          {(data?.rows ?? []).map((r) => {
            const c = utmChip(r.utm_source, r.utm_medium);
            const expanded = open === r.id;
            const reasonShort = reasonLabel(r, true);
            const reasonFull = reasonLabel(r, false);
            return (
              <li key={r.id} className="py-2" onClick={() => setOpen(expanded ? null : r.id)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-[var(--text-secondary)]">{r.time_kamchatka}</span>
                  {c ? (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] break-all bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-primary)]">{c}</span>
                  ) : (
                    <span className="text-[var(--text-secondary)] truncate">{r.referrer_host || '—'}</span>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[var(--text-primary)] break-all">
                  {r.path}
                  {r.is_not_found && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-sans bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border)]">404</span>
                  )}
                  {reasonShort && (
                    <span className="ml-1.5 inline-block whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-sans bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border)]">{reasonShort}</span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {[r.device || r.ua_family, r.dwell_ms == null ? null : dwell(r.dwell_ms), targetLabel(r.visit_target) ? `цель: ${targetLabel(r.visit_target)}` : null].filter(Boolean).join(' · ')}
                </div>
                {expanded && (
                  <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] rounded-md bg-[var(--bg-primary)] p-2">
                    <div><dt className="text-[var(--text-muted)]">utm_source</dt><dd className="font-mono break-all">{r.utm_source || '—'}</dd></div>
                    <div><dt className="text-[var(--text-muted)]">utm_medium</dt><dd className="font-mono break-all">{r.utm_medium || '—'}</dd></div>
                    <div><dt className="text-[var(--text-muted)]">utm_campaign</dt><dd className="font-mono break-all">{r.utm_campaign || '—'}</dd></div>
                    <div><dt className="text-[var(--text-muted)]">Предыдущая страница</dt><dd className="font-mono break-all">{r.from_path || '—'}</dd></div>
                    <div><dt className="text-[var(--text-muted)]">Браузер или робот</dt><dd className="font-mono">{r.ua_family || '—'}</dd></div>
                    <div><dt className="text-[var(--text-muted)]">Целевой шаг</dt><dd>{targetLabel(r.target_step) ?? '—'}</dd></div>
                    {reasonFull && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Признак</dt><dd>{reasonFull}</dd></div>}
                  </dl>
                )}
              </li>
            );
          })}
          {data && (data.rows ?? []).length === 0 && (
            <li className="py-3 text-[var(--text-muted)]">Заходов в этой вкладке за 48 часов нет.</li>
          )}
        </ul>
      ) : null}
      <p className="text-[11px] text-[var(--text-muted)]">
        Нажмите строку, чтобы увидеть полные метки и технические поля. Без IP и User-Agent (152-ФЗ).
        «Автоматика / подозрение на бот» считается при чтении, строки не переписываются. Повод: одну страницу за сутки открыли с одного адреса в трёх и более визитах, проверочный адрес с ответом 404 или пустой одностраничный повтор. Переход из поиска, ChatGPT или Дзена, несколько разных страниц за визит и долгое чтение остаются в «Людях». Одиночный короткий заход и обычный 404 сами по себе автоматикой не считаются. Причина видна у строки.
      </p>
    </section>
  );
}
