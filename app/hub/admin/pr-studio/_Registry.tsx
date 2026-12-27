'use client';

/**
 * Реестр публикаций: график по дням, отбор, сортировка, группы по площадкам,
 * загрузка списка и сборщик ссылки с UTM.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shiftDate } from '@/lib/analytics/kamchatka-day';
import { platformLabel } from '@/lib/pr-studio/platforms';
import type { Registry as RegistryData, RegistryRow } from '@/lib/pr-studio/registry';
import { NO_FILTERS, STATUS_ORDER, filterRows, firstDir, groupRows, nextSort, sharedIds, sortRows, visitTotals, visitsOf, type Filters, type Sort, type SortKey } from '@/lib/pr-studio/registry-view';
import { platformSlots } from '@/lib/pr-studio/series';
import { api } from './_api';
import Bars from './_Bars';
import ImportList from './_ImportList';
import { DesktopTable, MobileList } from './_RegistryList';
import UtmBuilder from './_UtmBuilder';
import { BTN, CARD, INPUT, LABEL } from './_ui';
import { DAY_NOTE, day, num, publicationsWord, seriesLabel, statusWord, visitsWord } from './_words';

function AiLine({ data }: { data: RegistryData['aiCitation'] }) {
  if (!data.ok) return <p role="alert" className="text-sm">Замер ИИ-поиска не прочитался. Это сбой чтения, а не «ссылок нет».</p>;
  if (data.data === null) return <p className="text-sm text-[var(--text-secondary)]">Замеров ИИ-поиска ещё не было.</p>;
  const m = data.data;
  return (
    <p className="text-sm tabular-nums">
      ИИ сослался на сайт в {m.citedLink} ответах из {m.answersTotal}, домен назван в {m.citedDomain}. Замер от {day(m.measuredOn)}, по сайту в целом: по отдельной публикации цитирование не измеряется.
    </p>
  );
}

/** График над реестром: те же записи, что отобраны ниже, но только опубликованные. */
function Chart({ data, rows, all }: { data: RegistryData; rows: RegistryRow[]; all: RegistryRow[] }) {
  const [mode, setMode] = useState<'publications' | 'visits'>('publications');
  const published = useMemo(() => rows.filter((r) => r.status === 'published'), [rows]);
  const days = useMemo(() => Array.from({ length: data.utmWindowDays }, (_, i) => shiftDate(data.today, i - data.utmWindowDays + 1)), [data]);
  const slots = useMemo(() => platformSlots(all), [all]);
  const label = useCallback((s: string) => {
    const raw = all.find((r) => r.platform === s && r.platformLabel)?.platformLabel ?? null;
    return raw ? platformLabel(s, raw) : seriesLabel(s);
  }, [all]);
  const points = useMemo(() => {
    if (mode === 'publications') return published.flatMap((r) => (r.date ? [{ day: r.date, series: r.platform, value: 1 }] : []));
    const keys = new Set(published.flatMap((r) => r.utmKeys ?? []));
    return data.visits.filter((v) => keys.has(v.key)).flatMap((v) => v.days.map((d) => ({ day: d.day, series: v.owner, value: d.visits })));
  }, [mode, published, data]);
  const undated = published.filter((r) => r.date === null).length;
  const outside = published.filter((r) => r.date !== null && (r.date < days[0] || r.date > data.today)).length;
  const empty = !points.some((p) => p.day >= days[0] && p.day <= data.today);
  const TAB = 'min-h-[44px] rounded-lg border px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]';
  return (
    <section aria-label="График публикаций и переходов" className={`${CARD} p-5`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{mode === 'publications' ? 'Публикации по дням' : 'UTM-переходы по дням'}, {data.utmWindowDays} дн.</h3>
        <div role="group" aria-label="Что показывает график" className="flex flex-wrap gap-2">
          {([['publications', 'Публикации'], ['visits', 'UTM-переходы']] as const).map(([id, words]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={`${TAB} ${mode === id ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]' : 'border-[var(--border)] bg-[var(--bg-card)]'}`}>{words}</button>
          ))}
        </div>
      </div>
      {mode === 'visits' && !data.utmRead
        ? <p role="alert" className="text-sm">Переходы не прочитались. Это сбой чтения, а не ноль.</p>
        : empty
          ? <p className="text-sm text-[var(--text-secondary)]">{mode === 'publications' ? 'За эти дни у отобранных записей нет вышедших публикаций с датой.' : 'За эти дни переходов по меткам отобранных публикаций нет.'}</p>
          : <Bars key={mode} label={mode === 'publications' ? 'Публикации' : 'UTM-переходы'} unit={mode === 'publications' ? 'публикаций' : 'переходов'} days={days} points={points} slots={slots} nameOf={label} height={160} />}
      <p className="mt-2 text-xs text-[var(--text-secondary)]">
        Только опубликованное из отобранного ниже.{undated > 0 && ` Без даты: ${num(undated)}, на графике их нет.`}{mode === 'publications' && outside > 0 && ` Вне этих дней: ${num(outside)}.`} {DAY_NOTE}
      </p>
    </section>
  );
}

const SORT_WORDS: ReadonlyArray<{ value: `${SortKey}:${Sort['dir']}`; label: string }> = [
  { value: 'date:desc', label: 'Сначала новые' }, { value: 'date:asc', label: 'Сначала старые' },
  { value: 'utm:desc', label: 'Больше переходов' }, { value: 'utm:asc', label: 'Меньше переходов' },
  { value: 'platform:asc', label: 'Площадка: по алфавиту' }, { value: 'platform:desc', label: 'Площадка: с конца алфавита' },
  { value: 'title:asc', label: 'Публикация: по возрастанию' }, { value: 'title:desc', label: 'Публикация: по убыванию' },
  { value: 'status:asc', label: 'Статус: от идеи к архиву' }, { value: 'status:desc', label: 'Статус: от архива к идее' },
];

function RegistryBody({ data, all }: { data: RegistryData; all: RegistryRow[] }) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<Sort>({ key: 'date', dir: firstDir('date') });
  const [grouped, setGrouped] = useState(true);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());

  const totals = useMemo(() => visitTotals(data.visits), [data]);
  const shared = useMemo(() => sharedIds(all), [all]);
  const found = useMemo(() => filterRows(all, filters, data.today), [all, filters, data.today]);
  const rows = useMemo(() => sortRows(found, sort, totals), [found, sort, totals]);
  const groups = useMemo(() => (grouped ? groupRows(found, sort, totals) : null), [grouped, found, sort, totals]);
  const platforms = useMemo(() => groupRows(all, { key: 'platform', dir: 'asc' }, totals), [all, totals]);
  const statuses = STATUS_ORDER.filter((s) => all.some((r) => r.status === s));
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = Object.values(filters).some((v) => v !== '');
  const visits = visitsOf(found, totals);

  const search = (query: string) => {
    // Найденное видно сразу: начало поиска раскрывает группы, очистка — сворачивает.
    if (query.trim() && !filters.query.trim()) setOpenGroups(new Set(platforms.map((g) => g.platform)));
    if (!query.trim() && filters.query.trim()) setOpenGroups(new Set());
    set({ query });
  };
  const toggle = (platform: string) => setOpenGroups((o) => { const n = new Set(o); if (!n.delete(platform)) n.add(platform); return n; });
  const list = { groups, rows, openGroups, onToggle: toggle, sort, onSort: (k: SortKey) => setSort((s) => nextSort(s, k)), totals, shared, utmRead: data.utmRead, windowDays: data.utmWindowDays };

  return (
    <>
      <Chart data={data} rows={found} all={all} />
      <div role="search" aria-label="Отбор публикаций" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
        <label className={LABEL}>
          Заголовок или ссылка
          <input type="search" className={`${INPUT} mt-1 font-normal`} value={filters.query} onChange={(e) => search(e.target.value)} />
        </label>
        <label className={LABEL}>
          Площадка
          <select className={`${INPUT} mt-1 font-normal`} value={filters.platform} onChange={(e) => set({ platform: e.target.value })}>
            <option value="">Все площадки</option>
            {platforms.map((g) => <option key={g.platform} value={g.platform}>{g.label}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Статус
          <select className={`${INPUT} mt-1 font-normal`} value={filters.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Любой статус</option>
            {statuses.map((s) => <option key={s} value={s}>{statusWord(s)}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Период
          <select className={`${INPUT} mt-1 font-normal`} value={filters.period} onChange={(e) => set({ period: e.target.value as Filters['period'] })}>
            <option value="">Всё время</option>
            <option value="7">Последние 7 дней</option>
            <option value="30">Последние 30 дней</option>
            <option value="90">Последние 90 дней</option>
            <option value="none">Без даты</option>
          </select>
        </label>
        <label className={`${LABEL} md:hidden`}>
          Сортировка
          <select className={`${INPUT} mt-1 font-normal`} value={`${sort.key}:${sort.dir}`} onChange={(e) => { const [key, dir] = e.target.value.split(':') as [SortKey, Sort['dir']]; setSort({ key, dir }); }}>
            {SORT_WORDS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="text-sm tabular-nums">
          {publicationsWord(found.length)}{filtered ? ` из ${num(all.length)}` : ''}{visits !== null ? `, ${visitsWord(visits)} за ${data.utmWindowDays} дн.` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          {filtered && <button type="button" className={BTN} onClick={() => { search(''); setFilters(NO_FILTERS); }}>Сбросить отбор</button>}
          {groups && <button type="button" className={BTN} aria-disabled={openGroups.size === 0} onClick={() => setOpenGroups(new Set())}>Свернуть все</button>}
          {groups && <button type="button" className={BTN} onClick={() => setOpenGroups(new Set(groups.map((g) => g.platform)))}>Развернуть все</button>}
          <button type="button" className={BTN} onClick={() => setGrouped((g) => !g)}>{grouped ? 'Показать общим списком' : 'Сгруппировать по площадкам'}</button>
        </div>
      </div>

      {found.length === 0
        ? <p className={`${CARD} p-5 text-sm text-[var(--text-secondary)]`}>По этому отбору публикаций нет.</p>
        : <><MobileList {...list} /><DesktopTable {...list} /></>}
    </>
  );
}

export default function Registry({ say }: { say: (text: string) => void }) {
  const [data, setData] = useState<RegistryData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lastLoad = useRef(0);

  const load = useCallback(async () => {
    const mine = ++lastLoad.current;
    const res = await api<RegistryData>('registry');
    if (mine !== lastLoad.current) return;
    // Прежние строки под словами «не загрузился» читались бы как свежие.
    if (!res.ok) { setError(res.error); setData(null); return; }
    setError(null);
    setData(res.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-8">
      <section aria-label="Реестр публикаций" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="ds-h2">Публикации</h2>
          <ImportList say={say} onDone={() => void load()} />
        </div>
        {error && (
          <div role="alert" className={`${CARD} p-5`}>
            <p className="text-sm">Реестр не загрузился: {error}.</p>
            <button type="button" className={`${BTN} mt-3`} onClick={() => void load()}>Повторить</button>
          </div>
        )}
        {!data && !error && <div className="ds-skeleton h-48 rounded-xl" aria-label="Загрузка реестра" />}
        {data && (
          <>
            <AiLine data={data.aiCitation} />
            {!data.rows.ok && <p role="alert" className={`${CARD} p-5 text-sm`}>Публикации не прочитались. Это сбой чтения, а не пустой реестр.</p>}
            {data.rows.ok && data.rows.data.length === 0 && (
              <p className={`${CARD} p-5 text-sm text-[var(--text-secondary)]`}>В реестре пока нет публикаций. Загрузите список кнопкой выше.</p>
            )}
            {data.rows.ok && data.rows.data.length > 0 && <RegistryBody data={data} all={data.rows.data} />}
            <p className="text-sm text-[var(--text-secondary)]">
              Переходы — визиты людей с метками публикации за {data.utmWindowDays} дней; роботы и свои заходы не в счёт. Общие метки в сумме площадки считаются один раз. Просмотров и реакций на самих площадках в базе нет.
            </p>
          </>
        )}
      </section>
      <UtmBuilder say={say} />
    </div>
  );
}
