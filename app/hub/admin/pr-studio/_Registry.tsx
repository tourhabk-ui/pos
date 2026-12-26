'use client';

/**
 * Реестр публикаций и сборщик UTM. «Цитирует ИИ» по отдельной публикации
 * показать нечем — замеры считают ссылки на сайт в целом, поэтому над таблицей
 * стоит одна строка о последнем замере, а в колонке — прочерк с объяснением.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PR_PLATFORM_RULES, PR_PLATFORMS, isPrPlatform, platformLabel, type PrPlatform } from '@/lib/pr-studio/platforms';
import type { ImportPreview, ImportResult, Registry as RegistryData, RegistryRow } from '@/lib/pr-studio/registry';
import { buildVedarUtmUrl, isVedarUrl, normalizeUtmSlug, validateVedarUtmUrl } from '@/lib/pr-studio/utm';
import { api } from './_api';
import { BTN, BTN_PRIMARY, CARD, INPUT, AREA, LABEL } from './_ui';

const STATUS_WORDS: Record<string, string> = {
  idea: 'Идея', draft: 'Черновик', pending_approval: 'Ждёт одобрения', approved: 'Одобрено', published: 'Опубликовано', archived: 'В архиве',
};

const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('.') : 'дата не записана');

function utmWords(r: RegistryRow, read: boolean): string {
  if (!r.utmSource) return 'меток нет';
  if (!read || r.utmVisits === null) return 'не прочитано';
  return `${r.utmVisits}${r.utmShared ? ' — метки общие с другой публикацией' : ''}`;
}

function AiLine({ data }: { data: RegistryData['aiCitation'] }) {
  if (!data.ok) return <p role="alert" className="text-sm">Замер ИИ-поиска не прочитался. Это сбой чтения, а не «ссылок нет».</p>;
  if (data.data === null) return <p className="text-sm text-[var(--text-secondary)]">Замеров ИИ-поиска ещё не было.</p>;
  const m = data.data;
  return (
    <p className="text-sm tabular-nums">
      ИИ сослался на сайт в {m.citedLink} ответах из {m.answersTotal}, домен назван в {m.citedDomain}. Замер от {day(m.measuredOn)}, по сайту в целом.
    </p>
  );
}

function UtmBuilder({ say }: { say: (t: string) => void }) {
  const [url, setUrl] = useState('https://vedarai.ru/');
  const [platform, setPlatform] = useState<PrPlatform>('dzen');
  const [campaign, setCampaign] = useState('');
  const medium = PR_PLATFORM_RULES[platform].medium;
  const result = useMemo(() => {
    if (!medium) return { link: null, why: 'Статье на самом сайте метки не нужны.' };
    if (!isVedarUrl(url.trim())) return { link: null, why: 'Нужна ссылка на vedarai.ru, начиная с https://.' };
    if (!normalizeUtmSlug(campaign)) return { link: null, why: 'Назовите кампанию латиницей или кириллицей.' };
    const link = buildVedarUtmUrl({ url: url.trim(), platform, medium, campaign });
    const check = validateVedarUtmUrl(link);
    return check.ok ? { link, why: null } : { link: null, why: check.problems.join('; ') };
  }, [url, platform, campaign, medium]);
  const copy = async () => {
    if (!result.link) return;
    try {
      await navigator.clipboard.writeText(result.link);
      say('Ссылка с метками скопирована.');
    } catch {
      say('Скопировать не удалось: выделите ссылку и скопируйте вручную.');
    }
  };
  return (
    <section aria-label="Ссылка с UTM" className={`${CARD} space-y-4 p-5`}>
      <h2 className="ds-h2">Ссылка с UTM</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <label className={LABEL}>
          Страница сайта
          <input className={`${INPUT} mt-1 font-normal`} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" />
        </label>
        <label className={LABEL}>
          Площадка
          <select className={`${INPUT} mt-1 font-normal`} value={platform} onChange={(e) => { if (isPrPlatform(e.target.value)) setPlatform(e.target.value); }}>
            {PR_PLATFORMS.map((p) => <option key={p} value={p}>{PR_PLATFORM_RULES[p].label}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          Кампания
          <input className={`${INPUT} mt-1 font-normal`} value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="zimnyaya-rybalka" />
        </label>
      </div>
      {result.link
        ? <p className="break-all rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 font-mono text-sm">{result.link}</p>
        : <p className="text-sm text-[var(--text-secondary)]">{result.why}</p>}
      <button type="button" className={BTN} aria-disabled={!result.link} onClick={() => void copy()}>Скопировать ссылку</button>
    </section>
  );
}

function ImportList({ say, onDone }: { say: (t: string) => void; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  /** Текст, по которому построен разбор: записывается он, а не то, что в поле сейчас. */
  const [parsedText, setParsedText] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parse = async () => {
    setBusy(true); setError(null);
    const res = await api<ImportPreview>('registry', { action: 'preview', text });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setPreview(res.data); setParsedText(text);
    setPicked(new Set(res.data.records.filter((r) => !r.exists).map((r) => r.sourceKey)));
  };
  const write = async () => {
    setBusy(true); setError(null);
    const res = await api<ImportResult>('registry', { action: 'apply', text: parsedText, source_keys: [...picked] });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    say(`Записано публикаций: ${res.data.inserted}. Уже были в реестре: ${res.data.existed}.`);
    setPreview(null); setText(''); setOpen(false);
    onDone();
  };
  const toggle = (key: string) => setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  if (!open) return <button type="button" className={BTN} onClick={() => setOpen(true)}>Загрузить список</button>;
  return (
    <section aria-label="Загрузка списка публикаций" className={`${CARD} space-y-4 p-5`}>
      <h2 className="ds-h2">Загрузка списка</h2>
      <label className={LABEL}>
        Список публикаций текстом
        <textarea className={`${AREA} mt-1 font-normal`} rows={8} value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); setPreview(null); }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} aria-disabled={busy || text.trim().length === 0} onClick={() => { if (!busy && text.trim()) void parse(); }}>Разобрать</button>
        <button type="button" className={BTN} onClick={() => { setOpen(false); setPreview(null); }}>Закрыть</button>
      </div>
      {error && <p role="alert" className="text-sm">Не выполнено: {error}.</p>}
      {preview && (
        <div className="space-y-3">
          <p className="text-sm tabular-nums">
            Распознано строк: {preview.records.length}. Не распознано: {preview.unparsed.length}. Пропущено по правилам списка: {preview.skipped.length}. Повторов в тексте: {preview.duplicates}.
          </p>
          {preview.records.length === 0 && <p className="text-sm text-[var(--text-secondary)]">Записывать нечего.</p>}
          <ul className="space-y-2">
            {preview.records.map((r) => (
              <li key={r.sourceKey}>
                <label className="flex min-h-[44px] items-start gap-3 rounded-lg border border-[var(--border)] p-3 text-sm">
                  <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]" checked={picked.has(r.sourceKey)} disabled={r.exists} onChange={() => toggle(r.sourceKey)} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{r.title}</span>
                    <span className="block break-all text-[var(--text-secondary)]">
                      {r.platformLabel} · {day(r.publishedDate)}{r.url ? ` · ${r.url}` : ''}{r.exists ? ' · уже в реестре' : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {preview.unparsed.length > 0 && (
            <details className="text-sm">
              <summary className="min-h-[44px] cursor-pointer py-3 font-semibold">Не распознанные строки — {preview.unparsed.length}</summary>
              <ul className="list-disc space-y-1 pl-5">{preview.unparsed.map((u) => <li key={u.line} className="break-words">Строка {u.line}: {u.text}</li>)}</ul>
            </details>
          )}
          <button type="button" className={BTN_PRIMARY} aria-disabled={busy || picked.size === 0} onClick={() => { if (!busy && picked.size > 0) void write(); }}>
            Записать выбранные — {picked.size}
          </button>
        </div>
      )}
    </section>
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
            {data.rows.ok && data.rows.data.length > 0 && (
              <>
              <ul aria-label="Публикации списком" className="space-y-3 md:hidden">
                {data.rows.data.map((r) => (
                  <li key={r.id} className={`${CARD} space-y-2 p-4 text-sm`}>
                    <p className="tabular-nums text-[var(--text-secondary)]">{day(r.publishedOn)} · {platformLabel(r.platform)} · {STATUS_WORDS[r.status] ?? r.status}</p>
                    {r.url
                      ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="block font-semibold text-[var(--accent)] underline">{r.title}</a>
                      : <p className="font-semibold">{r.title}</p>}
                    {r.utmCampaign && <p className="text-[var(--text-secondary)]">кампания: {r.utmCampaign}</p>}
                    <p className="tabular-nums">UTM-клики за {data.utmWindowDays} дн.: {utmWords(r, data.utmRead)}</p>
                  </li>
                ))}
              </ul>
              <div className={`${CARD} hidden overflow-x-auto md:block`}>
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <caption className="sr-only">Публикации с переходами по UTM за {data.utmWindowDays} дней</caption>
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                      <th scope="col" className="px-4 py-3 font-semibold">Дата</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Площадка</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Публикация</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Статус</th>
                      <th scope="col" className="px-4 py-3 font-semibold">UTM-клики за {data.utmWindowDays} дн.</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Цитирует ИИ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.data.map((r) => (
                      <tr key={r.id} className="border-b border-[var(--border)] align-top last:border-b-0">
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">{day(r.publishedOn)}</td>
                        <td className="px-4 py-3">{platformLabel(r.platform)}</td>
                        <td className="px-4 py-3">
                          {r.url
                            ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent)] underline">{r.title}</a>
                            : <span className="font-semibold">{r.title}</span>}
                          {r.utmCampaign && <span className="block text-[var(--text-secondary)]">кампания: {r.utmCampaign}</span>}
                        </td>
                        <td className="px-4 py-3">{STATUS_WORDS[r.status] ?? r.status}</td>
                        <td className="px-4 py-3 tabular-nums">{utmWords(r, data.utmRead)}</td>
                        <td className="px-4 py-3 text-[var(--text-secondary)]"><span aria-hidden="true">—</span><span className="sr-only">по отдельной публикации не измеряется</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
            <p className="text-sm text-[var(--text-secondary)]">
              Переходы — визиты людей с метками публикации; роботы и свои заходы не в счёт. «Цитирует ИИ» по отдельной публикации не измеряется: замер идёт по сайту в целом.
            </p>
          </>
        )}
      </section>
      <UtmBuilder say={say} />
    </div>
  );
}
