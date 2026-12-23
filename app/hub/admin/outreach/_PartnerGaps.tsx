'use client';

import { useEffect, useState } from 'react';
import type { CatalogGaps, Demand, GapReason, GapRow } from '@/lib/partners/catalog-gaps';

const SHELF: Record<GapRow['shelf'], string> = {
  tour_type: 'Вид тура',
  tour_zone: 'Туры в районе',
  stay_zone: 'Жильё в зоне',
  service: 'Услуга',
};
const REASON: Record<GapReason, string> = {
  none: 'Нет ни одного предложения',
  one_company: 'Только одна компания',
  season_over: 'Сезон кончился, новых дат нет',
};

function demandWords(d: Demand): string {
  if (d.state === 'measured') return String(d.calls);
  return d.state === 'failed' ? 'не прочитан' : 'не измерен';
}

/** Дыры каталога: три исхода — есть, пусто, не загрузилось (§4.0). */
export default function PartnerGaps() {
  const [report, setReport] = useState<CatalogGaps | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch('/api/admin/partner-gaps')
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok || !json.success) throw new Error(json.error ?? String(r.status));
        setReport(json.data);
      })
      .catch(() => setFailed(true));
  }, []);

  return (
    <section className="space-y-3" aria-labelledby="gaps-title">
      <h2 id="gaps-title" className="ds-h2">Чего не хватает в каталоге</h2>
      {failed && <p className="ds-card p-4 text-sm text-[var(--danger)]">Отчёт не загрузился. Это не значит, что всего хватает.</p>}
      {!failed && !report && <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">Загружаем…</p>}
      {report && (
        <>
          <p className="text-sm text-[var(--text-secondary)]">
            Спрос — сколько раз за {report.days} дней об этом спрашивали внешние ИИ-помощники. По районам туров и жилья он не измеряется.
            {report.toursWithoutZone ? ` Туров без записанного района: ${report.toursWithoutZone}.` : ''}
            {report.staysWithoutZone ? ` Жилья без записанной зоны: ${report.staysWithoutZone}.` : ''}
          </p>
          {report.failures.length > 0 && (
            <p className="ds-card p-4 text-sm text-[var(--text-primary)]">Не прочитано: {report.failures.join(', ')}. Этой части в таблице нет.</p>
          )}
          {report.gaps.length === 0 ? (
            report.failures.length === 0 && <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">Пробелов не найдено.</p>
          ) : (
            <div className="ds-card overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-[var(--text-secondary)]">
                  <tr>
                    {['Полка', 'Что', 'Почему в списке', 'Предложений', 'Спрос'].map((h) => (
                      <th key={h} scope="col" className="p-3 font-normal">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.gaps.map((g) => (
                    <tr key={`${g.shelf}:${g.key}`} className="border-t border-[var(--border)]">
                      <td className="p-3 text-[var(--text-secondary)]">{SHELF[g.shelf]}</td>
                      <td className="p-3 text-[var(--text-primary)]">{g.label}</td>
                      <td className="p-3">{REASON[g.reason]}</td>
                      <td className="p-3 tabular-nums">{g.offers}</td>
                      <td className="p-3 tabular-nums">{demandWords(g.demand)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
