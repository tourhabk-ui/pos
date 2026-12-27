'use client';

/**
 * /hub/admin/seo-geo — рабочее место Сыщика (docs/agents/SEO_GEO_WORKSPACE.md §4.4).
 * Данные — GET /api/admin/seo-geo. Блок, который не прочитался, говорит об этом
 * сам; «не измерено» никогда не показывается нулём (§4.0).
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Block, CrawlRow, SeoGeoOverview } from '@/lib/seo-geo/types';
import MeasurementCharts from './_MeasurementCharts';
import AnalyticsSummary from './_AnalyticsSummary';
import { asChartRows } from '@/lib/seo-geo/charts';
import MeasurementLog from './_MeasurementLog';
import Publications from './_Publications';
import TaskQueue from './_TaskQueue';
import { num, shortUrl } from './_words';

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="ds-section space-y-3">
      <h2 className="ds-h2">{title}</h2>
      {note && <p className="text-sm text-[var(--text-muted)]">{note}</p>}
      {children}
    </section>
  );
}

function BlockView<T>({ block, children }: { block: Block<T>; children: (data: T) => ReactNode }) {
  if (!block.ok) return <p className="ds-card p-4 text-sm" role="alert">Раздел не загрузился. Это сбой чтения, а не «данных нет».</p>;
  return <>{children(block.data)}</>;
}

const Empty = ({ children }: { children: ReactNode }) => <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">{children}</p>;

const CrawlList = ({ rows }: { rows: CrawlRow[] }) => (
  <ul className="space-y-2">
    {rows.map((p) => (
      <li key={p.url} className="ds-card p-4 text-sm">
        <a href={p.url} className="font-semibold break-words text-[var(--ocean)] underline">{shortUrl(p.url)}</a>
        <span className="block tabular-nums text-[var(--text-secondary)]">ИИ-роботы открывали: {num(p.hits_7d)} за 7 дней, {num(p.hits_30d)} за 30</span>
      </li>
    ))}
  </ul>
);

export default function SeoGeoClient() {
  const [data, setData] = useState<SeoGeoOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/seo-geo');
      const body = (await res.json().catch(() => null)) as { success?: boolean; data?: SeoGeoOverview; error?: string } | null;
      if (!res.ok || !body?.data) throw new Error(body?.error ?? `код ответа ${res.status}`);
      setData(body.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'нет связи');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="ds-page">
      <div className="ds-section">
        <h1 className="ds-h1">SEO и ИИ-поиск</h1>
        <p className="mt-2 text-[var(--text-secondary)]">Что мешает находить Ведар в поиске и в ответах ИИ, и что с этим делать.</p>
      </div>
      {error && (
        <div className="ds-section" role="alert">
          <p className="ds-card p-4 text-sm">Данные не загрузились: {error}.</p>
          <button type="button" className="ds-btn ds-btn-secondary mt-3" onClick={() => void load()}>Повторить</button>
        </div>
      )}
      {!data && !error && <div className="ds-section"><div className="ds-skeleton h-40" aria-label="Загрузка" /></div>}
      {data && (
        <>
          {/* Графики — сразу под заголовком кабинета, чтобы их было видно без прокрутки. */}
          <div className="ds-section">
            {(data.daily && !data.daily.ok) || (data.daily?.ok && data.daily.data.coverage.some((c) => c.source_key === 'google' || c.source_key === 'yandex')) ? (
              <AnalyticsSummary
                daily={data.daily}
                aiRows={data.chart_measurements?.ok ? data.chart_measurements.data : data.measurements.ok ? asChartRows(data.measurements.data) : []}
                tasksTotal={data.tasks.ok ? data.tasks.data.total : null}
              />
            ) : data.measurements.ok || data.chart_measurements?.ok ? (
              <MeasurementCharts rows={data.measurements.ok ? data.measurements.data : []} charts={data.chart_measurements} />
            ) : (
              <p className="ds-card p-4 text-sm" role="alert">Графики не загрузились. Это сбой чтения, а не «данных нет».</p>
            )}
          </div>

          <div id="seo-geo-tasks" className="scroll-mt-4">
          <Section title="Задачи">
            <BlockView block={data.tasks}>
              {({ tasks, total }) => (
                <TaskQueue tasks={tasks} total={total} onChanged={load} />
              )}
            </BlockView>
          </Section>
          </div>

          <Section title="Журнал замеров" note="Замеры, снятые разными способами, между собой не сравниваются.">
            <BlockView block={data.measurements}>
              {(rows) => (
                <>
                  <MeasurementLog rows={rows} />
                </>
              )}
            </BlockView>
          </Section>

          <Section title="Переходы по меткам" note="Визиты людей за 30 дней. Свои заходы и роботы не считаются.">
            <BlockView block={data.utm}>
              {(rows) => rows.length === 0 ? <Empty>За 30 дней переходов с метками UTM нет.</Empty> : (
                <ul className="space-y-2">
                  {rows.map((r) => (
                    <li key={`${r.utm_source}|${r.utm_medium}|${r.utm_campaign}`} className="ds-card p-4 text-sm">
                      <span className="font-semibold break-words">{[r.utm_source, r.utm_medium, r.utm_campaign].filter(Boolean).join(' · ')}</span>
                      <span className="block tabular-nums text-[var(--text-secondary)]">Визитов: {num(r.visits)}, дошли до целевого шага: {num(r.target_visits)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </BlockView>
          </Section>

          {data.publications && (
            <Section title="Публикации Гло" note="Что вышло на других площадках и какие публикации привели людей.">
              <BlockView block={data.publications}>{(p) => <Publications data={p} />}</BlockView>
              <a href="/hub/admin/pr-studio?tab=registry" className="ds-btn ds-btn-secondary">Открыть реестр публикаций</a>
            </Section>
          )}

          <Section title="Доступ для ИИ">
            <BlockView block={data.crawl}>
              {(c) => {
                const short = c.journal_days === null || c.journal_days < c.window_days;
                return (
                  <>
                    {short && (
                      <Empty>
                        {c.journal_days === null
                          ? 'Журнал обхода пуст: заходов ИИ-роботов ещё не записано.'
                          : `Журнал обхода ведётся ${c.journal_days} дн. из ${c.window_days}: ноль заходов пока не значит, что страницу не открывают.`}
                      </Empty>
                    )}
                    <h3 className="text-sm font-semibold">Приоритетные страницы</h3>
                    {c.pages.length === 0 ? <Empty>Приоритетных страниц нет.</Empty> : <CrawlList rows={c.pages} />}
                    <h3 className="text-sm font-semibold">Что ИИ-роботы открывают чаще всего</h3>
                    {c.top.length === 0 ? <Empty>Страниц в журнале обхода за 30 дней нет.</Empty> : <CrawlList rows={c.top} />}
                  </>
                );
              }}
            </BlockView>
            <BlockView block={data.mcp}>
              {(m) => (
                <p className="ds-card p-4 text-sm">
                  Внешних вызовов MCP за 30 дней: <span className="tabular-nums font-semibold">{num(m.external_30d)}</span>.{' '}
                  <a href="/hub/admin/mcp" className="text-[var(--ocean)] underline">Подробно</a>
                </p>
              )}
            </BlockView>
          </Section>
        </>
      )}
    </div>
  );
}
