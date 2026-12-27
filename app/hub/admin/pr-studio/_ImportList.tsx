'use client';

/**
 * Загрузка списка публикаций: вставкой или файлом .md. Сначала предпросмотр —
 * новые записи и исправления «было → стало», затем запись только отмеченного.
 */
import { useMemo, useRef, useState } from 'react';
import { IMPORT_TEXT_MAX } from '@/lib/pr-studio/import-limits';
import type { FieldChange, ImportField } from '@/lib/pr-studio/import-diff';
import { platformLabel } from '@/lib/pr-studio/platforms';
import type { ImportPreview, ImportPreviewRecord, ImportResult } from '@/lib/pr-studio/registry-import';
import { utmWords, type UtmSet } from '@/lib/pr-studio/utm-sets';
import { api } from './_api';
import { AREA, BTN, BTN_PRIMARY, CARD, LABEL } from './_ui';
import { day, linkText, num, statusWord } from './_words';

const FIELD_WORDS: Record<ImportField, string> = {
  title: 'Заголовок', platform: 'Площадка', platformLabel: 'Имя площадки', status: 'Статус', date: 'Дата', url: 'Адрес', canonicalUrl: 'Ссылка на сайт', utmSets: 'Метки',
};
const TOO_LONG = `длиннее ${num(IMPORT_TEXT_MAX)} знаков`;

function valueWords(field: ImportField, v: FieldChange['from'], rawLabel: string | null): string {
  if (Array.isArray(v)) return v.length === 0 ? 'меток нет' : v.map((s: UtmSet) => utmWords(s)).join('; ');
  if (v === null) return 'не записано';
  if (field === 'platform') return platformLabel(v, rawLabel);
  if (field === 'status') return statusWord(v);
  return field === 'date' ? day(v) : v;
}

const nameOf = (r: ImportPreviewRecord) => r.title ?? (r.url ? linkText(r.url) : r.platformLabel);
const mark = (id: number, field: ImportField) => `${id}:${field}`;

function Heading({ r }: { r: ImportPreviewRecord }) {
  return (
    <>
      <span className="block break-words font-semibold">{nameOf(r)}</span>
      <span className="block break-all text-[var(--text-secondary)]">
        {platformLabel(r.platform, r.platformLabel)} · {statusWord(r.status)} · {day(r.publishedDate)}
        {r.title && r.url ? ` · ${r.url}` : ''}{r.title ? '' : ' · заголовок в списке не записан'}
      </span>
    </>
  );
}

const ROW = 'flex min-h-[44px] items-start gap-3 rounded-lg border border-[var(--border)] p-3 text-sm';
const CHECK = 'mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]';

export default function ImportList({ say, onDone }: { say: (t: string) => void; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  /** Текст, по которому построен разбор: записывается он, а не то, что в поле сейчас. */
  const [parsedText, setParsedText] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Отмеченные исправления: «номер записи:поле». */
  const [fixes, setFixes] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const change = (next: string) => { setText(next); setPreview(null); setError(null); };
  const tooLong = text.length > IMPORT_TEXT_MAX;

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      // Знак занимает не больше четырёх байт: файл тяжелее заведомо не пройдёт, читать его незачем.
      if (f.size > IMPORT_TEXT_MAX * 4) { setError(`файл «${f.name}» ${TOO_LONG}, он не загружен`); return; }
      const content = await f.text();
      if (content.length > IMPORT_TEXT_MAX) { setError(`файл «${f.name}» ${TOO_LONG}: ${num(content.length)}. Он не загружен`); return; }
      if (content.includes('\uFFFD')) { setError(`файл «${f.name}» не в кодировке UTF-8, буквы прочитались бы с ошибками`); return; }
      change(content);
    } catch {
      setError(`файл «${f.name}» не прочитался`);
    } finally {
      // Тот же файл после правки выбирается снова: без сброса поле не увидит изменения.
      if (file.current) file.current.value = '';
    }
  };

  const parse = async () => {
    setBusy(true); setError(null);
    const res = await api<ImportPreview>('registry', { action: 'preview', text });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setPreview(res.data); setParsedText(text);
    setPicked(new Set(res.data.records.filter((r) => r.state === 'new').map((r) => r.sourceKey)));
    setFixes(new Set());
  };
  const write = async () => {
    const byId = new Map<number, ImportField[]>();
    for (const f of fixes) {
      const [id, field] = f.split(':') as [string, ImportField];
      byId.set(Number(id), [...(byId.get(Number(id)) ?? []), field]);
    }
    setBusy(true); setError(null);
    const res = await api<ImportResult>('registry', {
      action: 'apply', text: parsedText, source_keys: [...picked], updates: [...byId].map(([id, fields]) => ({ id, fields })),
    });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    const rest = res.data.existed + res.data.skipped + res.data.unknown;
    say(`Записано новых: ${res.data.inserted}. Исправлено записей: ${res.data.updated}.${rest > 0 ? ` Не тронуто: ${rest} — за это время изменились в реестре.` : ''}`);
    setPreview(null); setText(''); setOpen(false);
    onDone();
  };

  const groups = useMemo(() => {
    const of = (state: ImportPreviewRecord['state']) => preview?.records.filter((r) => r.state === state) ?? [];
    return { fresh: of('new'), changed: of('changed'), same: of('same') };
  }, [preview]);
  /** Все исправления, которые можно применить: ручные правки сюда не входят. */
  const possible = useMemo(() => groups.changed.flatMap((r) => r.changes.filter((c) => !c.manual).map((c) => ({ key: mark(r.id ?? 0, c.field), field: c.field }))), [groups]);
  const manual = groups.changed.reduce((n, r) => n + r.changes.filter((c) => c.manual).length, 0);
  const fields = [...new Set(possible.map((p) => p.field))];

  const flip = (set: ReadonlySet<string>, keys: readonly string[], on: boolean) => {
    const next = new Set(set);
    for (const k of keys) if (on) next.add(k); else next.delete(k);
    return next;
  };
  const fixCount = new Set([...fixes].map((f) => f.split(':')[0])).size;
  const chosen = picked.size + fixCount;

  if (!open) return <button type="button" className={BTN} onClick={() => setOpen(true)}>Загрузить список</button>;
  return (
    <section aria-label="Загрузка списка публикаций" className={`${CARD} w-full space-y-4 p-5`}>
      <h2 className="ds-h2">Загрузка списка</h2>
      <p className="text-sm text-[var(--text-secondary)]">
        Вставьте весь список целиком или выберите файл .md. Сначала вы увидите, что изменится; записи не удаляются.
      </p>
      <label className={LABEL}>
        Список публикаций текстом
        <textarea className={`${AREA} mt-1 font-normal`} rows={8} value={text} readOnly={busy} aria-invalid={tooLong} aria-describedby="import-length" onChange={(e) => change(e.target.value)} />
      </label>
      <p id="import-length" role={tooLong ? 'alert' : undefined} className="text-sm tabular-nums text-[var(--text-secondary)]">
        {tooLong
          ? `В списке ${num(text.length)} знаков — это ${TOO_LONG}. Разбор не начнётся: лишнее не отрезается молча. Разделите список на части.`
          : `Знаков: ${num(text.length)} из ${num(IMPORT_TEXT_MAX)}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_PRIMARY} aria-disabled={busy || tooLong || text.trim().length === 0} onClick={() => { if (!busy && !tooLong && text.trim()) void parse(); }}>Разобрать</button>
        <button type="button" className={BTN} aria-disabled={busy} onClick={() => { if (!busy) file.current?.click(); }}>Выбрать файл .md</button>
        <input ref={file} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" aria-label="Файл списка публикаций" className="sr-only" tabIndex={-1} onChange={(e) => void readFile(e.target.files?.[0])} />
        <button type="button" className={BTN} onClick={() => { setOpen(false); setPreview(null); }}>Закрыть</button>
      </div>
      {error && <p role="alert" className="text-sm">Не выполнено: {error}.</p>}
      {preview && (
        <div className="space-y-8">
          <p className="text-sm tabular-nums">
            Новых: {groups.fresh.length}. С исправлениями: {groups.changed.length}. Без изменений: {groups.same.length}. Не распознано: {preview.unparsed.length}. Пропущено по правилам списка: {preview.skipped.length}. Повторов в тексте: {preview.duplicates}.
          </p>
          {groups.fresh.length === 0 && groups.changed.length === 0 && <p className="text-sm text-[var(--text-secondary)]">Записывать нечего.</p>}

          {groups.changed.length > 0 && (
            <section aria-label="Исправления существующих записей" className="space-y-3">
              <h3 className="font-semibold">Исправления существующих записей</h3>
              <p className="text-sm text-[var(--text-secondary)]">
                Отметьте, что применить. {manual > 0 ? `Поля, которые правили вручную (${manual}), загрузка не меняет.` : 'Ручных правок среди этих записей нет.'}
              </p>
              {possible.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => setFixes(new Set(fixes.size === possible.length ? [] : possible.map((p) => p.key)))}>
                    {fixes.size === possible.length ? 'Снять все исправления' : `Отметить все исправления — ${possible.length}`}
                  </button>
                  {fields.length > 1 && fields.map((f) => {
                    const keys = possible.filter((p) => p.field === f).map((p) => p.key);
                    const all = keys.every((k) => fixes.has(k));
                    return <button key={f} type="button" className={BTN} aria-pressed={all} onClick={() => setFixes(flip(fixes, keys, !all))}>{FIELD_WORDS[f]} — {keys.length}</button>;
                  })}
                </div>
              )}
              <ul className="space-y-2">
                {groups.changed.map((r) => (
                  <li key={r.sourceKey} className="rounded-lg border border-[var(--border)] p-3 text-sm">
                    <Heading r={r} />
                    <ul className="mt-2 space-y-1">
                      {r.changes.map((c) => {
                        const key = mark(r.id ?? 0, c.field);
                        return (
                          <li key={c.field}>
                            <label className="flex min-h-[44px] items-start gap-3 py-2">
                              <input type="checkbox" className={CHECK} checked={fixes.has(key)} disabled={c.manual || busy} onChange={() => setFixes(flip(fixes, [key], !fixes.has(key)))} />
                              <span className="min-w-0 break-words">
                                <span className="font-semibold">{FIELD_WORDS[c.field]}:</span>{' '}
                                <span className="sr-only">было</span>{' '}<span className="text-[var(--text-secondary)] line-through">{valueWords(c.field, c.from, null)}</span>
                                {' '}<span aria-hidden="true">→</span><span className="sr-only">, стало</span>{' '}{valueWords(c.field, c.to, r.platformLabel)}
                                {c.manual && <span className="block text-[var(--text-secondary)]">правлено вручную — остаётся как есть</span>}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {groups.fresh.length > 0 && (
            <section aria-label="Новые записи" className="space-y-3">
              <h3 className="font-semibold">Новые записи</h3>
              <ul className="space-y-2">
                {groups.fresh.map((r) => (
                  <li key={r.sourceKey}>
                    <label className={ROW}>
                      <input type="checkbox" className={CHECK} checked={picked.has(r.sourceKey)} disabled={busy} onChange={() => setPicked(flip(picked, [r.sourceKey], !picked.has(r.sourceKey)))} />
                      <span className="min-w-0"><Heading r={r} />{r.utmSets.length > 0 && <span className="block break-words text-[var(--text-secondary)]">метки: {r.utmSets.map(utmWords).join('; ')}</span>}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {preview.unparsed.length > 0 && (
            <details className="text-sm">
              <summary className="min-h-[44px] cursor-pointer py-3 font-semibold">Не распознанные строки — {preview.unparsed.length}</summary>
              <ul className="list-disc space-y-1 pl-5">{preview.unparsed.map((u) => <li key={u.line} className="break-words">Строка {u.line}: {u.text}</li>)}</ul>
            </details>
          )}
          <button type="button" className={BTN_PRIMARY} aria-disabled={busy || chosen === 0} onClick={() => { if (!busy && chosen > 0) void write(); }}>
            Записать выбранное — новых {picked.size}, исправлений {fixes.size}
          </button>
        </div>
      )}
    </section>
  );
}
