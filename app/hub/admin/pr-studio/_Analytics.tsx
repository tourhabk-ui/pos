'use client';

/**
 * Вкладка «Аналитика»: что вышло, сколько людей перешло по меткам, что они
 * сделали на сайте и цитируют ли сайт ИИ. Блоки независимы: сбой одного назван
 * в нём самом, остальные показаны. Ноль, «меток нет» и «не прочиталось» —
 * разные слова.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TargetStepKind } from '@/lib/analytics/target-step';
import type { Analytics as Data, AnalyticsDays } from '@/lib/pr-studio/analytics';
import type { Compared, PlatformRow } from '@/lib/pr-studio/analytics-calc';
import { internalHref } from '@/lib/analytics/traffic-links';
import { analyticsPlatformLabel, platformLabel } from '@/lib/pr-studio/platforms';
import { utmWords } from '@/lib/pr-studio/utm-sets';
import { engineLabel } from '@/lib/seo-geo/words';
import { api } from './_api';
import Bars from './_Bars';
import Shares from './_Shares';
import { BTN, CARD, INPUT, LABEL } from './_ui';
import { DAY_NOTE, day, linkText, num, percent, plural, seriesLabel } from './_words';

const PERIODS: readonly AnalyticsDays[] = [7, 30, 90];
const MUTED = 'text-sm text-[var(--text-secondary)]';

/** Шаг — открытая страница или нажатая ссылка, а не отправленная заявка. */
const STEP_WORDS: Record<TargetStepKind, string> = {
  tour: 'Открыли карточку тура',
  request: 'Открыли страницу заявки',
  kuzmich: 'Открыли страницу Кузьмича',
  max: 'Нажали ссылку в MAX',
};

const signed = (n: number, digits = 0) => (n > 0 ? `+${num(n, digits)}` : n < 0 ? `−${num(-n, digits)}` : 'без изменений');

function delta(c: Compared, days: number): string {
  if (c.previous === null) return 'С прошлым периодом не сравнить: за него нет данных';
  return `${signed(c.current - c.previous)} — за прошлые ${days} дн. было ${num(c.previous)}`;
}

function Tile({ label, value, children }: { label: string; value: string | null; children: ReactNode }) {
  return (
    <div className={`${CARD} p-5`}>
      <dt className={MUTED}>{label}</dt>
      <dd className="mt-1">
        <span className={value === null ? 'block text-base font-semibold' : 'block text-2xl font-semibold'}>{value ?? 'не прочитано'}</span>
        <span className={`mt-2 block ${MUTED}`}>{children}</span>
      </dd>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className={`${CARD} min-w-0 p-5`}>
      <h3 className="font-semibold">{title}</h3>
      {note && <p className={`mt-1 ${MUTED}`}>{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const Failed = ({ what }: { what: string }) => <p role="alert" className="text-sm">{what}. Это сбой чтения, а не ноль.</p>;
const Empty = ({ children }: { children: ReactNode }) => <p className={MUTED}>{children}</p>;

/** Полоса величины под строкой списка: одна мера — один цвет. */
function Meter({ value, max }: { value: number; max: number }) {
  return <span aria-hidden="true" className="mt-2 block h-1 rounded-full bg-[var(--bg-hover)]"><span className="block h-1 rounded-full bg-[var(--chart-1)]" style={{ width: `${max === 0 ? 0 : Math.max(1, (value / max) * 100)}%` }} /></span>;
}

/** Путь в журнал пишет посетитель: ссылкой он становится, только если это адрес нашего сайта. */
function PagePath({ path }: { path: string }) {
  const href = internalHref(path);
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all font-semibold text-[var(--accent)] underline">{path}</a>
    : <span className="min-w-0 break-all">{path}</span>;
}

function More({ shown, total }: { shown: number; total: number }) {
  return total > shown ? <p className={`mt-3 ${MUTED}`}>Показаны первые {shown} из {num(total)}.</p> : null;
}

type Column = 'platform' | 'published' | 'publishedTotal' | 'visits' | 'linked' | 'unlinked' | 'perPublication' | 'share';
const COLUMNS: ReadonlyArray<{ key: Column; label: string }> = [
  { key: 'platform', label: 'Площадка' }, { key: 'published', label: 'Вышло за период' }, { key: 'publishedTotal', label: 'Вышло всего' },
  { key: 'visits', label: 'Переходы' }, { key: 'linked', label: 'С публикацией' }, { key: 'unlinked', label: 'Без публикации' },
  { key: 'perPublication', label: 'На одну из всех' }, { key: 'share', label: 'Доля переходов' },
];

/** На телефоне таблица прокручивается вбок, а название площадки остаётся на месте. */
const STICKY = 'sticky left-0 bg-[var(--bg-card)]';

function PlatformTable({ rows }: { rows: PlatformRow[] }) {
  const [sort, setSort] = useState<{ key: Column; asc: boolean }>({ key: 'visits', asc: false });
  const name = (r: PlatformRow) => analyticsPlatformLabel(r.platform, r.label);
  const sorted = [...rows].sort((a, b) => {
    const by = sort.asc ? 1 : -1;
    if (sort.key === 'platform') return by * name(a).localeCompare(name(b), 'ru');
    const value = (r: PlatformRow) => (sort.key === 'platform' || ((sort.key === 'visits' || sort.key === 'linked' || sort.key === 'unlinked') && !r.tagged) ? null : r[sort.key]);
    const [x, y] = [value(a), value(b)];
    // Чего не знаем — внизу в обе стороны.
    if (x === null || y === null) return x === y ? name(a).localeCompare(name(b), 'ru') : x === null ? 1 : -1;
    return by * (x - y) || name(a).localeCompare(name(b), 'ru');
  });
  const press = (key: Column) => setSort((s) => (s.key === key ? { key, asc: !s.asc } : { key, asc: key === 'platform' }));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[800px] border-collapse text-left text-sm">
        <caption className="sr-only">Публикации и переходы по площадкам</caption>
        <thead>
          <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
            {COLUMNS.map((c) => {
              const on = sort.key === c.key;
              return (
                <th key={c.key} scope="col" aria-sort={on ? (sort.asc ? 'ascending' : 'descending') : 'none'} className={`pr-4 font-semibold ${c.key === 'platform' ? STICKY : ''}`}>
                  <button type="button" onClick={() => press(c.key)} className={`inline-flex min-h-[44px] items-center gap-1 text-left font-semibold hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${on ? 'text-[var(--text-primary)]' : ''}`}>
                    {c.label}<span aria-hidden="true" className="w-3">{on ? (sort.asc ? '↑' : '↓') : ''}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.platform} className="border-b border-[var(--border)] tabular-nums last:border-b-0">
              <th scope="row" className={`py-3 pr-4 font-semibold ${STICKY}`}>{name(r)}</th>
              <td className="py-3 pr-4">{r.published === null ? 'не прочитано' : num(r.published)}</td>
              <td className="py-3 pr-4">{r.publishedTotal === null ? 'не прочитано' : num(r.publishedTotal)}</td>
              <td className="py-3 pr-4">{!r.tagged ? 'меток нет' : r.visits === null ? 'не прочитано' : num(r.visits)}</td>
              <td className="py-3 pr-4">{!r.tagged ? '—' : r.linked === null ? 'не прочитано' : num(r.linked)}</td>
              <td className="py-3 pr-4">{!r.tagged ? '—' : r.unlinked === null ? 'не прочитано' : num(r.unlinked)}</td>
              <td className="py-3 pr-4">{r.perPublication === null ? '—' : num(r.perPublication, 1)}</td>
              <td className="py-3">{r.share === null ? '—' : percent(r.share, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AiBlock({ data }: { data: Data }) {
  if (!data.ai.ok) return <Failed what="Замеры ИИ-поиска не прочитались" />;
  const ai = data.ai.data;
  if (!ai.current) return <Empty>{ai.lastMeasuredOn ? `За эти дни замеров не было. Последний — ${day(ai.lastMeasuredOn)}.` : 'Замеров ИИ-поиска ещё не было.'}</Empty>;
  return (
    <div className="space-y-4">
      <Shares days={data.periods.current} points={ai.days} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse text-left text-sm">
          <caption className="sr-only">Ответы ИИ по системам</caption>
          <thead><tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">{['ИИ-система', 'Ответов', 'Со ссылкой на сайт', 'С упоминанием домена'].map((h) => <th key={h} scope="col" className="py-3 pr-4 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {ai.engines.map((e) => (
              <tr key={e.engine} className="border-b border-[var(--border)] align-top tabular-nums last:border-b-0">
                <th scope="row" className="py-3 pr-4 font-semibold">{engineLabel(e.engine)}{e.memoryOnly && <span className="block font-normal text-[var(--text-secondary)]">отвечал без поиска в интернете, ссылок от него не ждут</span>}</th>
                <td className="py-3 pr-4">{num(e.current.answers)}</td>
                {(['link', 'domain'] as const).map((f) => (
                  <td key={f} className="py-3 pr-4">
                    {num(e.current[f])} · {percent(e.current[f], e.current.answers)}
                    {e.previous && <span className="block text-[var(--text-secondary)]">было {percent(e.previous[f], e.previous.answers)}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Body({ data }: { data: Data }) {
  const { publications: pub, visits, ai } = data;
  const label = useCallback((s: string) => {
    const raw = data.platforms.find((p) => p.code === s)?.label ?? null;
    return raw ? analyticsPlatformLabel(s, raw) : seriesLabel(s);
  }, [data]);
  const share = ai.ok ? ai.data.current : null;
  const before = ai.ok ? ai.data.previous : null;
  const linkRead = visits.ok && visits.data.linkRead;
  const visitChartSlots = data.visitSlots;

  return (
    <div className="space-y-8">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Опубликовано материалов" value={pub.ok ? num(pub.data.published.current) : null}>
          {pub.ok ? <>{delta(pub.data.published, data.days)}.{pub.data.undated > 0 && ` Ещё ${num(pub.data.undated)} без даты: в счёт не вошли.`}</> : 'Реестр не прочитался.'}
        </Tile>
        <Tile label="UTM-переходы на vedarai.ru" value={visits.ok ? num(visits.data.visits.current) : null}>
          {visits.ok
            ? <>{delta(visits.data.visits, data.days)}.{linkRead && ` С публикаций реестра: ${num(visits.data.linked)}, без публикации: ${num(visits.data.visits.current - visits.data.linked)}.`}{visits.data.visits.previous === null && visits.data.since && ` Первый переход с метками записан ${day(visits.data.since)}.`}</>
            : 'Журнал посещений не прочитался.'}
        </Tile>
        <Tile label="Площадок с переходами" value={visits.ok ? num(visits.data.platforms.current) : null}>
          {visits.ok ? <>{delta(visits.data.platforms, data.days)}. Считаются по источнику меток, даже если публикации в реестре нет.</> : 'Журнал посещений не прочитался.'}
        </Tile>
        <Tile label="Ответы ИИ со ссылкой на сайт" value={!ai.ok ? null : share ? percent(share.link, share.answers) : '—'}>
          {!ai.ok ? 'Замеры не прочитались.'
            : !share ? (ai.data.lastMeasuredOn ? `За эти дни замеров не было, последний — ${day(ai.data.lastMeasuredOn)}.` : 'Замеров ещё не было.')
              : <>{num(share.link)} из {num(share.answers)} {plural(share.answers, 'ответа', 'ответов', 'ответов')}. {before && before.answers > 0 && share.answers > 0
                ? `${signed((share.link / share.answers - before.link / before.answers) * 100, 1)}${share.link * before.answers === before.link * share.answers ? '' : ' п. п.'} — было ${percent(before.link, before.answers)}.`
                : 'Сравнить не с чем: за прошлый период замеров нет.'} По сайту в целом.</>}
        </Tile>
      </dl>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Публикации по дням" note={pub.ok && pub.data.undated > 0 ? `Без даты: ${num(pub.data.undated)}, на графике их нет.` : undefined}>
          {!pub.ok ? <Failed what="Публикации не прочитались" />
            : pub.data.days.length === 0 ? <Empty>За эти дни ничего не вышло.</Empty>
              : <Bars label="Публикации" unit="публикаций" days={data.periods.current} points={pub.data.days} slots={data.slots} nameOf={label} />}
        </Section>
        <Section title="UTM-переходы по дням" note="Площадка — источник меток. Связь с публикацией на этот график не влияет.">
          {!visits.ok ? <Failed what="Переходы не прочитались" />
            : visits.data.days.length === 0 ? <Empty>За эти дни переходов с метками нет.</Empty>
              : <Bars label="UTM-переходы" unit="переходов" days={data.periods.current} points={visits.data.days} slots={visitChartSlots} nameOf={label} />}
        </Section>
      </div>

      <Section title="Площадки" note="«На одну из всех» — переходы за период, делённые на все вышедшие публикации площадки: люди приходят и по старым. В переходах площадки — все визиты с её источником, даже если публикации в реестре нет. «С публикацией» и «без публикации» делят эти визиты. Доля — от всех переходов с метками за период, даже когда выбрана одна площадка.">
        {!data.table.ok ? <Failed what="Площадки не прочитались" />
          : data.table.data.length === 0 ? <Empty>За эти дни нет ни публикаций, ни переходов с метками.</Empty>
            : <PlatformTable rows={data.table.data} />}
      </Section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Публикации с переходами" note="Публикации с одинаковыми метками стоят одной строкой: их переходы не разделить.">
          {!data.top.ok ? <Failed what="Публикации с переходами не прочитались" />
            : data.top.data.rows.length === 0 ? <Empty>По меткам публикаций за эти дни не переходили.</Empty>
              : (
                <>
                  <ol className="space-y-4 text-sm">
                    {data.top.data.rows.map((t) => {
                      const [first, ...rest] = t.publications;
                      const name = first.title ?? (first.url ? linkText(first.url) : 'заголовок не записан');
                      const where = [...new Set(t.publications.map((p) => platformLabel(p.platform, p.platformLabel)))].join(', ');
                      return (
                        <li key={first.id}>
                          <div className="flex items-start justify-between gap-4">
                            <span className="min-w-0 break-words">
                              {first.url ? <a href={first.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent)] underline">{name}</a> : <span className="font-semibold">{name}</span>}
                              <span className="block text-[var(--text-secondary)]">{where}{rest.length > 0 && ` · и ещё ${rest.length} с теми же метками`}</span>
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums">{num(t.visits)}</span>
                          </div>
                          <Meter value={t.visits} max={data.top.ok ? data.top.data.rows[0].visits : 0} />
                        </li>
                      );
                    })}
                  </ol>
                  <More shown={data.top.data.rows.length} total={data.top.data.total} />
                </>
              )}
        </Section>
        <Section title="Страницы, на которые пришли" note="Первая страница визита с метками.">
          {!visits.ok ? <Failed what="Страницы не прочитались" />
            : visits.data.pages.rows.length === 0 ? <Empty>За эти дни переходов с метками нет.</Empty>
              : (
                <>
                  <ol className="space-y-4 text-sm">
                    {visits.data.pages.rows.map((p) => (
                      <li key={p.path}>
                        <div className="flex items-start justify-between gap-4">
                          <PagePath path={p.path} />
                          <span className="shrink-0 font-semibold tabular-nums">{num(p.visits)}</span>
                        </div>
                        <Meter value={p.visits} max={visits.data.pages.rows[0].visits} />
                      </li>
                    ))}
                  </ol>
                  <More shown={visits.data.pages.rows.length} total={visits.data.pages.total} />
                </>
              )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Целевые действия" note="Сколько визитов с метками дошло до шага. Это открытые страницы и нажатые ссылки, а не отправленные и не подтверждённые заявки.">
          {!data.steps.ok ? <Failed what="Целевые действия не прочитались" /> : (
            <dl className="space-y-3 text-sm">
              {data.steps.data.map((s) => (
                <div key={s.step} className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-3 last:border-b-0 last:pb-0">
                  <dt>{STEP_WORDS[s.step as TargetStepKind] ?? s.step}</dt>
                  <dd className="shrink-0 text-right tabular-nums">
                    <span className="block font-semibold">{num(s.visits.current)}</span>
                    {s.visits.previous !== null && <span className="block text-[var(--text-secondary)]">было {num(s.visits.previous)}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Section>
        <Section title="Переходы без публикации" note="Метки есть, но в реестре нет публикации с такими же. В счёт площадки по источнику они входят, здесь показаны отдельно.">
          {!visits.ok || !linkRead ? <Failed what="Связать переходы с публикациями не удалось" />
            : visits.data.unlinked.rows.length === 0 ? <Empty>Все переходы с метками связаны с публикациями.</Empty>
              : (
                <>
                  <ul className="space-y-3 text-sm">
                    {visits.data.unlinked.rows.map((u) => (
                      <li key={utmWords(u)} className="flex items-start justify-between gap-4">
                        <span className="min-w-0 break-words">{utmWords(u)}</span><span className="shrink-0 font-semibold tabular-nums">{num(u.visits)}</span>
                      </li>
                    ))}
                  </ul>
                  <More shown={visits.data.unlinked.rows.length} total={visits.data.unlinked.total} />
                </>
              )}
        </Section>
      </div>

      <Section title="Переходы без UTM" note="Визиты без меток, сгруппированные по сайту, с которого пришёл человек. С переходами по UTM не смешиваются. Внутренние переходы по vedarai.ru не считаются.">
        {!data.referrers.ok ? <Failed what="Переходы без меток не прочитались" />
          : (
            <div className="space-y-4">
              <p className="text-sm tabular-nums">
                С внешнего сайта: {num(data.referrers.data.visits.current)}. {delta(data.referrers.data.visits, data.days)}.
                {data.referrers.data.unknown > 0 && ` Без записанного сайта: ${num(data.referrers.data.unknown)}.`}
              </p>
              {data.referrers.data.days.length === 0 ? <Empty>За эти дни переходов без меток с внешнего сайта нет.</Empty>
                : <Bars label="Переходы без UTM" unit="переходов" days={data.periods.current} points={data.referrers.data.days} slots={data.referrerSlots} nameOf={label} />}
              {data.referrers.data.hosts.length > 0 && (
                <ul className="space-y-3 text-sm">
                  {data.referrers.data.hosts.map((h) => (
                    <li key={h.platform}>
                      <div className="flex items-start justify-between gap-4">
                        <span className="min-w-0 break-words font-semibold">{h.label}{h.host && h.host !== h.platform && <span className="block font-normal text-[var(--text-secondary)]">{h.host}</span>}</span>
                        <span className="shrink-0 font-semibold tabular-nums">{num(h.visits)}</span>
                      </div>
                      <Meter value={h.visits} max={data.referrers.ok ? data.referrers.data.hosts[0].visits : 0} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
      </Section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Цитирование ИИ" note="Замеры ответов ИИ-систем на наши вопросы, по сайту в целом. Фильтр площадки сюда не относится.">
          <AiBlock data={data} />
        </Section>
        <Section title="Заходы ИИ-роботов" note="Роботы читают страницы сайта. Это не цитирование: прочитанная страница в ответ может и не попасть. Фильтр площадки сюда не относится.">
          {!data.crawlers.ok ? <Failed what="Журнал ИИ-роботов не прочитался" />
            : data.crawlers.data.families.length === 0 ? <Empty>За эти дни ИИ-роботы не заходили.</Empty>
              : (
                <div className="space-y-4">
                  <p className="text-sm tabular-nums">Обращений: {num(data.crawlers.data.hits.current)}. {delta(data.crawlers.data.hits, data.days)}.{data.crawlers.data.hits.previous === null && data.crawlers.data.since && ` Журнал ведётся с ${day(data.crawlers.data.since)}.`}</p>
                  <Bars label="Обращения ИИ-роботов" unit="обращений" days={data.periods.current} points={data.crawlers.data.days} slots={['crawlers']} nameOf={() => 'Обращения'} height={140} />
                  <ul className="space-y-3 text-sm">
                    {data.crawlers.data.families.map((f) => (
                      <li key={f.family}>
                        <div className="flex items-start justify-between gap-4">
                          <span className="min-w-0 break-words font-semibold">{f.family}{f.missing > 0 && <span className="block font-normal text-[var(--text-secondary)]">на несуществующие адреса: {num(f.missing)}</span>}</span>
                          <span className="shrink-0 text-right tabular-nums"><span className="block font-semibold">{num(f.hits.current)}</span>{f.hits.previous !== null && <span className="block text-[var(--text-secondary)]">было {num(f.hits.previous)}</span>}</span>
                        </div>
                        <Meter value={f.hits.current} max={data.crawlers.ok ? data.crawlers.data.families[0].hits.current : 0} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
        </Section>
      </div>
      <p className={MUTED}>
        Переход с метками — визит человека по ссылке с UTM. Переход без UTM — визит без меток с внешнего сайта. Роботы и свои заходы не в счёт. {DAY_NOTE} Просмотры и реакции на самих площадках в базе не хранятся, поэтому их здесь нет.
      </p>
    </div>
  );
}

/** version растёт, когда вкладку открыли снова: реестр за это время могли исправить. */
export default function Analytics({ version = 0 }: { version?: number }) {
  const [days, setDays] = useState<AnalyticsDays>(30);
  const [platform, setPlatform] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  /** Список площадок не пропадает, если реестр в одном из ответов не прочитался. */
  const [platforms, setPlatforms] = useState<Data['platforms']>([]);
  const lastLoad = useRef(0);

  const load = useCallback(async () => {
    const mine = ++lastLoad.current;
    setBusy(true);
    const res = await api<Data>(`analytics?days=${days}${platform ? `&platform=${encodeURIComponent(platform)}` : ''}`);
    if (mine !== lastLoad.current) return;
    // Исправление реестра могло убрать выбранную площадку: фильтр по ней показал бы пустоту.
    if (platform && res.ok && res.data.platforms.length > 0 && !res.data.platforms.some((p) => p.code === platform)) {
      setPlatforms(res.data.platforms);
      setPlatform('');
      return;
    }
    setBusy(false);
    // Прежние числа под новым периодом читались бы как его итог.
    if (!res.ok) { setError(res.error); setData(null); return; }
    setError(null);
    setData(res.data);
    if (res.data.platforms.length > 0) setPlatforms(res.data.platforms);
  }, [days, platform]);
  useEffect(() => { void load(); }, [load, version]);

  const options = useMemo(() => platforms.map((p) => ({ code: p.code, name: analyticsPlatformLabel(p.code, p.label) })).sort((a, b) => a.name.localeCompare(b.name, 'ru')), [platforms]);
  const range = data ? `${day(data.periods.current[0])} — ${day(data.periods.current[data.periods.current.length - 1])}` : '';

  return (
    <section aria-label="Аналитика публикаций" className="space-y-8">
      <div className="space-y-4">
        <h2 className="ds-h2">Аналитика</h2>
        <div className="flex flex-wrap items-end gap-4">
          <div role="group" aria-label="Период" className="flex gap-2">
            {PERIODS.map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`min-h-[44px] rounded-lg border px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${days === d ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]' : 'border-[var(--border)] bg-[var(--bg-card)]'}`}>
                {d} {plural(d, 'день', 'дня', 'дней')}
              </button>
            ))}
          </div>
          <label className={`${LABEL} w-full sm:w-64`}>
            Площадка
            <select className={`${INPUT} mt-1 font-normal`} value={platform} onChange={(e) => setPlatform(e.target.value)}>
              <option value="">Все площадки</option>
              {options.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </label>
          <p aria-live="polite" className={`${MUTED} tabular-nums sm:pb-3`}>{busy ? 'Считаем…' : range}</p>
        </div>
      </div>
      {error && (
        <div role="alert" className={`${CARD} p-5`}>
          <p className="text-sm">Аналитика не загрузилась: {error}.</p>
          <button type="button" className={`${BTN} mt-3`} onClick={() => void load()}>Повторить</button>
        </div>
      )}
      {!data && !error && <div className="ds-skeleton h-48 rounded-xl" aria-label="Загрузка аналитики" />}
      {data && <div aria-busy={busy} className={`transition-opacity duration-200 ${busy ? 'opacity-50' : ''}`}><Body data={data} /></div>}
    </section>
  );
}
