'use client';

/**
 * Какие ИИ-программы возвращаются (#4947): тридцать закрытых суток, MCP и A2A
 * без своих вызовов и проверок. «Вернулась» — про программу: одно имя — это
 * много разных людей, и экран говорит об этом рядом с числом.
 */
import React, { useEffect, useState } from 'react';
import type { AgentClientsReport, AgentToolRow } from '@/lib/mcp/agent-clients';

const share = (part: number, of: number): string => (of > 0 ? `${Math.round((part / of) * 100)}%` : '—');
const day = (iso: string): string => iso.split('-').slice(1).reverse().join('.');
const emptyWords = (t: AgentToolRow): string =>
  (t.empty === null || t.empty_of === null ? 'не различаем' : `${t.empty} из ${t.empty_of}`);

const TH = 'px-3 py-2 font-medium';
const TD = 'px-3 py-2 text-right text-[var(--text-secondary)]';

export function AgentClientsView({ report: r }: { report: AgentClientsReport }) {
  if (r.days_counted === 0) {
    return <p className="p-3 text-xs text-[var(--text-secondary)]">Ещё не посчитано: итог суток собирается раз в день.</p>;
  }
  return (
    <div className="space-y-3 p-3">
      <p className="text-sm text-[var(--text-primary)]">
        Программ с именем: {r.named}, из них вернулись в другой день: {r.returned}.
        {r.previous ? ` За 30 дней до этого: ${r.previous.named} и ${r.previous.returned}.` : ''}
      </p>
      <p className="text-xs text-[var(--text-muted)]">
        {day(r.from)}–{day(r.to)}{r.days_counted < 30 ? `, посчитано суток: ${r.days_counted} из 30 — числа неполные` : ''}.
        {' '}Вернулась программа, а не человек: имя она называет сама, и одно имя — это много разных людей.
      </p>
      <p className="text-sm text-[var(--text-primary)]">
        Ссылок от агентов: {r.bridge.links}, открыл человек: {r.bridge.links_opened}, сделал что-то дальше: {r.bridge.links_acted}.
        {' '}Черновиков заявок: {r.bridge.drafts}, открыто: {r.bridge.drafts_opened}, отправлено: {r.bridge.drafts_sent}.
      </p>
      <p className="text-xs text-[var(--text-muted)]">У ссылок нет метки «свой вызов»: ссылки, выданные владельцу, в этом числе.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" aria-label="ИИ-программы за 30 дней">
          <thead><tr className="text-left text-[var(--text-muted)]">
            <th className={TH}>Программа</th><th className={TH}>Канал</th>
            <th className={`${TH} text-right`}>Дней</th><th className={`${TH} text-right`}>Вызовов</th><th className={`${TH} text-right`}>Успешных</th>
          </tr></thead>
          <tbody>
            {r.clients.map((c) => (
              <tr key={`${c.via}-${c.client}`} className="border-t border-[var(--border)]">
                <td className="px-3 py-2 text-[var(--text-primary)]">{c.client}</td>
                <td className="px-3 py-2 text-[var(--text-secondary)]">{c.via === 'mcp' ? 'MCP' : 'A2A'}</td>
                <td className={TD}>{c.days}</td><td className={TD}>{c.calls}</td><td className={TD}>{share(c.ok_calls, c.calls)}</td>
              </tr>
            ))}
            {r.unnamed.calls > 0 && (
              <tr className="border-t border-[var(--border)]">
                <td className="px-3 py-2 text-[var(--text-muted)]" colSpan={2}>Без имени — сколько это программ, неизвестно</td>
                <td className={TD}>{r.unnamed.days}</td><td className={TD}>{r.unnamed.calls}</td><td className={TD}>{share(r.unnamed.ok_calls, r.unnamed.calls)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" aria-label="Что зовут ИИ-программы">
          <thead><tr className="text-left text-[var(--text-muted)]">
            <th className={TH}>Инструмент</th>
            <th className={`${TH} text-right`}>Вернувшиеся</th><th className={`${TH} text-right`}>Разовые</th><th className={`${TH} text-right`}>Всего</th>
            <th className={`${TH} text-right`}>Без ответа</th><th className={`${TH} text-right`}>Ничего не нашлось</th>
          </tr></thead>
          <tbody>
            {r.tools.map((t) => (
              <tr key={t.tool} className="border-t border-[var(--border)]">
                <td className="px-3 py-2 text-[var(--text-primary)]">{t.tool}</td>
                <td className={TD}>{t.repeat}</td><td className={TD}>{t.once}</td><td className={TD}>{t.calls}</td>
                <td className={TD}>{share(t.calls - t.ok_calls, t.calls)}</td><td className={TD}>{emptyWords(t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function AgentClients() {
  const [report, setReport] = useState<AgentClientsReport | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch('/api/admin/analytics/agent-clients')
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json() as AgentClientsReport;
        if (typeof json?.days_counted !== 'number') throw new Error('ответ — не отчёт');
        if (alive) setReport(json);
      })
      .catch((err: unknown) => {
        console.error('[agent-clients] отчёт не загрузился:', err instanceof Error ? err.message : String(err));
        if (alive) setFailed(true);
      });
    return () => { alive = false; };
  }, []);
  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden" aria-labelledby="agent-clients-title">
      <h2 id="agent-clients-title" className="px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] border-b border-[var(--border)]">
        Кто возвращается: ИИ-программы за 30 дней, MCP и A2A
      </h2>
      {failed && <p role="alert" className="p-3 text-xs text-[var(--text-secondary)]">Отчёт не загрузился. Это не значит, что программ не было.</p>}
      {!failed && !report && <div className="ds-skeleton h-24 m-3 rounded-lg" />}
      {!failed && report && <AgentClientsView report={report} />}
    </section>
  );
}
