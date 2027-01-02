/**
 * Загрузка списка публикаций в реестр: предпросмотр и запись выбранного.
 *
 * Поля из запроса в базу не идут: сервер разбирает присланный текст заново и
 * пишет только те записи и поля, которые человек отметил. Записи не удаляются.
 */
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { importChanges, importValues, type FieldChange, type ImportField, type ImportValues } from './import-diff';
import { EXTRA_URLS_MARK, parsePublicationsList, publicationSourceKey, type ImportedPublication, type SkippedLine } from './publications-import';
import type { AgentImportedPublication } from './agent-publications';
import type { UtmSet } from './utm-sets';

/** Соединение или пул: разбор совпадений один на студию и на скрипт переноса. */
export interface Db {
  query<T extends object>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface ExistingPublication {
  id: number;
  sourceKey: string | null;
  current: ImportValues;
  snapshot: Partial<ImportValues> | null;
}

interface ExistingRow {
  id: string; source_key: string | null; mark: string | null; title: string | null; platform: string; platform_label: string | null; status: string;
  day: string | null; url: string | null; canonical_url: string | null; utm_sets: UtmSet[]; import_snapshot: Partial<ImportValues> | null;
}

const EXISTING_SQL = `
  SELECT id::text AS id, source_key, split_part(notes, $3, 1) AS mark, title, platform, platform_label, status,
         to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day,
         url, canonical_url, utm_sets, import_snapshot
    FROM pr_publications
   WHERE source_key = ANY($1::text[])
      OR url = ANY($4::text[])
      OR (source_key LIKE 'publications-list:%' AND split_part(notes, $3, 1) = ANY($2::text[]))
      OR (url IS NULL AND title = ANY($5::text[]))
   ORDER BY id`;

const markOf = (r: ImportedPublication) => (r.notes ?? '').split(EXTRA_URLS_MARK)[0];

/**
 * Какие записи реестра уже отвечают строкам списка. Ключ новой строки мог
 * измениться вместе с разбором, поэтому запись узнаётся и по отпечатку своей
 * строки, и по адресу: иначе исправленный разбор завёл бы дубли.
 */
export async function matchExisting(db: Db, records: readonly ImportedPublication[], lock = false): Promise<Map<string, ExistingPublication>> {
  const out = new Map<string, ExistingPublication>();
  if (records.length === 0) return out;
  const { rows: loaded } = await db.query<ExistingRow>(`${EXISTING_SQL}${lock ? ' FOR UPDATE' : ''}`, [
    records.map((r) => r.sourceKey), records.map(markOf), EXTRA_URLS_MARK, records.flatMap((r) => (r.url ? [r.url] : [])),
    records.flatMap((r) => (r.title ? [r.title] : [])),
  ]);
  const rows = [...loaded];
  const taken = new Set<string>();
  const fromRow = (row: ExistingRow): ExistingPublication => ({
    id: Number(row.id), sourceKey: row.source_key, snapshot: row.import_snapshot,
    current: { title: row.title, platform: row.platform, platformLabel: row.platform_label, status: row.status, date: row.day, url: row.url, canonicalUrl: row.canonical_url, utmSets: row.utm_sets },
  });
  const fits = (r: ImportedPublication, x: ExistingRow) =>
    x.source_key === r.sourceKey
    || (!!x.mark && x.mark === markOf(r))
    || (!!r.url && x.url === r.url)
    || (x.url === null && !!r.title && x.title === r.title && x.platform === r.platform)
    || (!!r.url && !!x.url && publicationSourceKey(x.url) === r.sourceKey);
  const claim = (ok: (r: ImportedPublication, row: ExistingRow) => boolean) => {
    for (const r of records) {
      if (out.has(r.sourceKey)) continue;
      const row = rows.find((x) => !taken.has(x.id) && ok(r, x));
      if (!row) continue;
      taken.add(row.id);
      out.set(r.sourceKey, fromRow(row));
    }
  };
  // Точный ключ — раньше приблизительных примет: иначе примета увела бы чужую запись.
  claim((r, x) => x.source_key === r.sourceKey);
  claim((r, x) => !!x.mark && x.mark === markOf(r));
  claim((r, x) => !!r.url && x.url === r.url);
  // Публикация вышла: в списке у неё появился адрес, а в реестре она лежит без него.
  claim((r, x) => x.url === null && !!r.title && x.title === r.title && x.platform === r.platform);
  // Старый ключ и другое написание того же адреса: точный url в выборку не попал.
  // Читаем без замка: иначе новая публикация запирала бы весь реестр.
  // После замка строка сверяется заново: пока её не держали, адрес могли сменить или строку удалить.
  const lockedIds = new Set(lock ? loaded.map((x) => x.id) : []);
  for (let pass = 0; pass < 3 && records.some((r) => r.url && !out.has(r.sourceKey)); pass += 1) {
    const extra = await db.query<ExistingRow>(
      `SELECT id::text AS id, source_key, split_part(notes, $1, 1) AS mark, title, platform, platform_label, status,
              to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day,
              url, canonical_url, utm_sets, import_snapshot
         FROM pr_publications
        WHERE url IS NOT NULL
        ORDER BY id`,
      [EXTRA_URLS_MARK],
    );
    const seen = new Set(rows.map((x) => x.id));
    for (const row of extra.rows) {
      if (!seen.has(row.id)) rows.push(row);
      else {
        const i = rows.findIndex((x) => x.id === row.id);
        if (i >= 0) rows[i] = row;
      }
    }
    const beforeIds = new Set([...out.values()].map((x) => x.id));
    claim((r, x) => !!r.url && !!x.url && publicationSourceKey(x.url) === r.sourceKey);
    const extraClaimed = [...out.entries()].filter(([, have]) => !beforeIds.has(have.id));
    if (extraClaimed.length === 0) break;
    if (!lock) break;
    const extraIds = extraClaimed.map(([, have]) => have.id).filter((id) => !lockedIds.has(String(id)));
    const byId = new Map<number, ExistingRow>();
    if (extraIds.length > 0) {
      const locked = await db.query<ExistingRow>(
        `SELECT id::text AS id, source_key, split_part(notes, $2, 1) AS mark, title, platform, platform_label, status,
                to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day,
                url, canonical_url, utm_sets, import_snapshot
           FROM pr_publications
          WHERE id = ANY($1::bigint[])
          ORDER BY id
          FOR UPDATE`,
        [extraIds, EXTRA_URLS_MARK],
      );
      for (const id of extraIds) lockedIds.add(String(id));
      for (const row of locked.rows) byId.set(Number(row.id), row);
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const id = Number(rows[i].id);
        if (!extraIds.includes(id)) continue;
        const lockedRow = byId.get(id);
        if (!lockedRow) rows.splice(i, 1);
        else rows[i] = lockedRow;
      }
    }
    for (const [key, have] of extraClaimed) {
      const row = byId.get(have.id) ?? rows.find((x) => Number(x.id) === have.id);
      const record = records.find((r) => r.sourceKey === key);
      if (!row || !record || !fits(record, row) || (extraIds.includes(have.id) && !byId.has(have.id))) {
        out.delete(key);
        taken.delete(String(have.id));
        continue;
      }
      out.set(key, fromRow(row));
    }
  }
  return out;
}

export type PreviewState = 'new' | 'changed' | 'same';

export interface ImportPreviewRecord extends ImportedPublication {
  state: PreviewState;
  /** Номер записи реестра; null — записи ещё нет. */
  id: number | null;
  changes: FieldChange[];
}

export interface ImportPreview {
  records: ImportPreviewRecord[];
  skipped: SkippedLine[];
  unparsed: SkippedLine[];
  duplicates: number;
}

/** Что изменит загрузка. В базу ничего не пишет. */
export async function previewImport(text: string): Promise<ImportPreview> {
  const parsed = parsePublicationsList(text);
  const existing = await matchExisting(pool, parsed.records);
  return {
    records: parsed.records.map((r) => {
      const have = existing.get(r.sourceKey);
      const changes = have ? importChanges(r, have.current, have.snapshot) : [];
      return { ...r, id: have?.id ?? null, changes, state: !have ? 'new' : changes.length > 0 ? 'changed' : 'same' };
    }),
    skipped: parsed.skipped,
    unparsed: parsed.unparsed,
    duplicates: parsed.duplicates.length,
  };
}

const INSERT_SQL = `
INSERT INTO pr_publications
  (title, platform, platform_label, status, published_at, planned_at, url, canonical_url, utm_sets, notes, source_key, import_snapshot)
VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7, $8, $9::jsonb, $10, $11, $12::jsonb)
ON CONFLICT (source_key) DO NOTHING
RETURNING id`;

/** Дата в реестре — камчатский день; у неопубликованной записи она лежит в planned_at. */
function dateColumns(status: string, date: string | null): { published: string | null; planned: string | null } {
  const at = date ? `${date}T00:00:00+12:00` : null;
  return status === 'published' ? { published: at, planned: null } : { published: null, planned: at };
}

export async function insertPublication(db: Db, r: ImportedPublication): Promise<boolean> {
  const { published, planned } = dateColumns(r.status, r.publishedDate);
  const res = await db.query(INSERT_SQL, [
    r.title, r.platform, r.platformLabel, r.status, published, planned, r.url, r.canonicalUrl,
    JSON.stringify(r.utmSets), r.notes, r.sourceKey, JSON.stringify(importValues(r)),
  ]);
  return (res.rowCount ?? 0) > 0;
}

const UPDATE_SQL = `
UPDATE pr_publications
   SET title = $2, platform = $3, platform_label = $4, status = $5,
       published_at = CASE WHEN $12::boolean THEN $6::timestamptz ELSE published_at END,
       planned_at = CASE WHEN $12::boolean THEN $7::timestamptz ELSE planned_at END,
       url = $8, canonical_url = $9, utm_sets = $10::jsonb, import_snapshot = $11::jsonb, updated_at = NOW()
 WHERE id = $1`;

export interface ImportUpdate {
  id: number;
  fields: ImportField[];
}

export interface ImportResult {
  /** Записано новых публикаций. */
  inserted: number;
  /** Исправлено существующих. */
  updated: number;
  /** Отмеченные новыми уже были в реестре — не тронуты. */
  existed: number;
  /** Отмеченные исправления, которые не понадобились или попали на ручную правку. */
  skipped: number;
  /** Подтверждённые строки, которых в разобранном тексте нет. */
  unknown: number;
}

/**
 * Запись выбранного одной транзакцией. Отличия считаются заново на запертых
 * строках: пока человек смотрел предпросмотр, запись могли поправить.
 */
export async function applyImport(text: string, sourceKeys: readonly string[], updates: readonly ImportUpdate[]): Promise<ImportResult> {
  const parsed = parsePublicationsList(text);
  const wanted = new Set(sourceKeys);
  const fields = new Map(updates.map((u) => [u.id, new Set(u.fields)]));
  const result: ImportResult = { inserted: 0, updated: 0, existed: 0, skipped: 0, unknown: 0 };
  const known = new Set(parsed.records.map((r) => r.sourceKey));
  result.unknown = [...wanted].filter((k) => !known.has(k)).length;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // По одному запросу: соединение транзакции параллельно не исполняет.
    const existing = await matchExisting(client, parsed.records, true);
    for (const r of parsed.records) {
      const have = existing.get(r.sourceKey);
      if (!have) {
        if (!wanted.has(r.sourceKey)) continue;
        if (await insertPublication(client, r)) result.inserted += 1; else result.existed += 1;
        continue;
      }
      if (wanted.has(r.sourceKey)) result.existed += 1;
      const picked = fields.get(have.id);
      if (!picked) continue;
      fields.delete(have.id);
      const changes = importChanges(r, have.current, have.snapshot).filter((c) => picked.has(c.field) && !c.manual);
      if (changes.length === 0) { result.skipped += 1; continue; }
      const patch = Object.fromEntries(changes.map((c) => [c.field, c.to])) as Partial<ImportValues>;
      if ('platform' in patch) patch.platformLabel = r.platformLabel;
      const next: ImportValues = { ...have.current, ...patch };
      const { published, planned } = dateColumns(next.status, next.date);
      await client.query(UPDATE_SQL, [
        have.id, next.title, next.platform, next.platformLabel, next.status, published, planned,
        next.url, next.canonicalUrl, JSON.stringify(next.utmSets), JSON.stringify({ ...have.snapshot, ...patch }),
        // Дату и статус не отмечали — записанное время остаётся как было.
        'status' in patch || 'date' in patch,
      ]);
      result.updated += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('pr-studio/registry', 'откат загрузки списка', e));
    throw err;
  } finally {
    client.release();
  }
  result.unknown += fields.size;
  return result;
}

export interface AgentWriteResult {
  inserted: number;
  updated: number;
  unchanged: number;
  /** Поля, которые не тронули: их правил человек. */
  keptManual: number;
}

/**
 * Запись агента без предпросмотра: новые строки вставляются, у существующих
 * заполняются пустые и неисправленные человеком поля. Ручная правка цела
 * (то же правило, что у загрузки списка). Ничего не удаляется.
 */
const emptyValue = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0);

function keepOmitted(r: AgentImportedPublication, current: ImportValues): ImportedPublication {
  return {
    ...r,
    title: r.provided.title ? r.title : current.title,
    status: r.provided.status ? r.status : (current.status as ImportedPublication['status']),
    // Дату не назвали — записанная остаётся, а пустую у опубликованной заполняет адрес.
    publishedDate: r.provided.date ? r.publishedDate
      : current.date ?? ((r.provided.status ? r.status : current.status) === 'published' ? r.publishedDate : null),
    canonicalUrl: r.provided.canonicalUrl ? r.canonicalUrl : current.canonicalUrl,
    utmSets: r.provided.utmSets ? r.utmSets : current.utmSets,
  };
}

export async function applyImportedRecords(records: readonly AgentImportedPublication[]): Promise<AgentWriteResult> {
  const result: AgentWriteResult = { inserted: 0, updated: 0, unchanged: 0, keptManual: 0 };
  if (records.length === 0) return result;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await matchExisting(client, records, true);
    for (const r of records) {
      const have = existing.get(r.sourceKey);
      if (!have) {
        if (await insertPublication(client, r)) result.inserted += 1;
        else result.unchanged += 1;
        continue;
      }
      const incoming = keepOmitted(r, have.current);
      const all = importChanges(incoming, have.current, have.snapshot);
      // Дата из адреса — день публикации. Статус «опубликовано» не записался
      // (его правил человек или снимка нет) — этой даты запись не получает.
      const status = all.find((c) => c.field === 'status');
      const finalStatus = status && !status.manual ? status.to : have.current.status;
      const pending = all.filter((c) => c.field !== 'date' || r.provided.date || finalStatus === 'published');
      const changes = pending.filter((c) => {
        if (!c.manual) return true;
        // Снимка нет: пустое поле можно заполнить, непустое не трогаем.
        return have.snapshot === null && emptyValue(c.from) && !emptyValue(c.to);
      });
      result.keptManual += pending.filter((c) => c.manual).length - changes.filter((c) => c.manual).length;
      const patch = Object.fromEntries(changes.map((c) => [c.field, c.to])) as Partial<ImportValues>;
      if ('platform' in patch) patch.platformLabel = incoming.platformLabel;
      const next: ImportValues = { ...have.current, ...patch };
      let wrote = changes.length > 0;
      if (wrote) {
        const { published, planned } = dateColumns(next.status, next.date);
        // Снимка не было: записываем только заполненное агентом. Непустые поля
        // без снимка остаются ручными, а пустые utm_sets можно дописать позже.
        const snapshot: Partial<ImportValues> = have.snapshot === null
          ? {
              ...(Array.isArray(next.utmSets) && next.utmSets.length === 0 ? { utmSets: [] } : {}),
              ...patch,
            }
          : { ...have.snapshot, ...patch };
        await client.query(UPDATE_SQL, [
          have.id, next.title, next.platform, next.platformLabel, next.status, published, planned,
          next.url, next.canonicalUrl, JSON.stringify(next.utmSets), JSON.stringify(snapshot),
          'status' in patch || 'date' in patch,
        ]);
      }
      // Ключ двигаем, если URL записан, либо дополняем пустой, nourl- или
      // старый ключ, когда сохранённый адрес — та же публикация. Канонический
      // ключ после ручной смены адреса не трогаем: повтор исходной ссылки
      // не должен дать дубль.
      const missingKey = have.sourceKey === null || have.sourceKey.startsWith('publications-list:nourl:');
      const staleKey = have.sourceKey !== null && have.sourceKey.startsWith('publications-list:old:');
      if (next.url && have.sourceKey !== publicationSourceKey(next.url) &&
          ('url' in patch || ((missingKey || staleKey) && publicationSourceKey(next.url) === r.sourceKey))) {
        const keyed = await client.query(
          `UPDATE pr_publications SET source_key = $2::text WHERE id = $1::bigint AND NOT EXISTS (
             SELECT 1 FROM pr_publications x WHERE x.source_key = $2::text AND x.id <> $1::bigint)`,
          [have.id, publicationSourceKey(next.url)],
        );
        if ((keyed.rowCount ?? 0) > 0) wrote = true;
      }
      if (wrote) result.updated += 1;
      else result.unchanged += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('pr-studio/registry', 'откат записи агента', e));
    throw err;
  } finally {
    client.release();
  }
  return result;
}

