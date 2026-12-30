/**
 * История места наружу: карточка (#4782), разметка и MCP (#4783).
 *
 * Единственный путь, которым выписки из `place_history_attestations` (1611)
 * видят люди и агенты. Отдаётся только одобренное человеком: статус
 * `approved`, записано, кто и когда одобрил, право на источник проверено, и из
 * записи собирается строка. Второго читателя быть не должно — сторож
 * `tests/unit/place-history-public.test.tsx`.
 *
 * Это прошлое, а не обстановка: на статус дня, «как добраться», вопросы и
 * ответы и советы о безопасности выписки не влияют.
 */
import { pool } from '@/lib/db-pool';
import { GVP_CONFIRMED_PAIRS } from '@/lib/geo/gvp-confirmed-pairs';
import { describeAttestation } from '@/lib/history/attestations';
import { ALLOWED_SOURCE_KEYS, historySource, sourceAllowsApproval, type HistorySource } from '@/lib/history/sources';
import { historySourceWords, historyWhenWords, type HistoryItem, type PlaceHistory } from '@/lib/history/words';

/** Сколько выписок идёт на карточку. */
export const HISTORY_SHOWN = 3;

export interface ApprovedRow {
  id: string; source_key: string; locator: string; scan_url: string | null;
  original_text: string; translated_text: string | null; data: unknown;
  observed_year: number | null; published_year: number | null;
  old_names?: string[] | null;
}

/** Условие показа — в самом запросе; источник и текст проверяет `historyItems`. */
export const APPROVED_HISTORY_SQL = `
  SELECT id::text, source_key, locator, scan_url, original_text, translated_text, data, observed_year, published_year, old_names
    FROM place_history_attestations
   WHERE place_id = $1 AND status = 'approved'
     AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL
   ORDER BY id`;

/** Имя для точного сравнения: без регистра, «ё» как «е», пробелы схлопнуты. */
const nameKeySql = (e: string) => `regexp_replace(replace(lower(btrim(${e})), 'ё', 'е'), '\\s+', ' ', 'g')`;

/**
 * Старое имя места, которое человек набрал целиком (#4784): `{name, year}` с
 * годом книги (`OldName`); NULL — не оно.
 * `param` — запрос целиком, `p` — таблица мест.
 *
 * Имя берётся только из одобренной выписки и живёт в ней, а не в
 * `place_aliases`: псевдонимы читают дедупликация, страж безопасности и связь
 * туров с местами, старое имя на них влиять не должно. Сравнение — всего имени,
 * а не слова: «гора» не должна находить «Камчатскую гору». Имя, которым сейчас
 * зовётся другое место, не находит ничего: оно увело бы человека не туда.
 */
export function oldNameMatchSql(p: string, param: string): string {
  return `(SELECT jsonb_build_object('name', o.name, 'year', h.published_year)
             FROM place_history_attestations h
             CROSS JOIN LATERAL unnest(h.old_names) AS o(name)
            WHERE h.place_id = ${p}.id::text AND h.status = 'approved'
              AND h.reviewed_by IS NOT NULL AND h.reviewed_at IS NOT NULL
              AND h.source_key IN (${ALLOWED_SOURCE_KEYS.map((k) => `'${k}'`).join(', ')})
              AND ${nameKeySql('o.name')} = ${nameKeySql(`${param}::text`)}
              AND NOT EXISTS (
                SELECT 1 FROM places other
                 WHERE other.id::text <> ${p}.id::text AND other.merged_into_id IS NULL
                   AND (${nameKeySql('other.name')} = ${nameKeySql('o.name')}
                        OR EXISTS (SELECT 1 FROM place_aliases pa
                                    WHERE pa.place_id = other.id::text AND ${nameKeySql('pa.alias')} = ${nameKeySql('o.name')})))
            ORDER BY h.id LIMIT 1)`;
}

const LANGUAGE_FROM: Record<HistorySource['language'], string | null> = {
  ru: null, en: 'английского', de: 'немецкого', fr: 'французского',
};

function webUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** Извержение комплекса — не обязательно этой вершины: оговорка идёт с записью. */
function complexNote(placeId: string): string | null {
  const pair = GVP_CONFIRMED_PAIRS.find((p) => p.placeId === placeId);
  return pair?.confidence === 'complex-member'
    ? `В базе записаны извержения всего вулкана «${pair.gvpName}» — не обязательно этой вершины.`
    : null;
}

/** Строки базы → выписки. Без источника с проверенным правом и без текста выписки нет. */
export function historyItems(placeId: string, rows: readonly ApprovedRow[]): HistoryItem[] {
  return rows.flatMap((r) => {
    const src = historySource(r.source_key);
    const text = describeAttestation(r);
    if (!src || !sourceAllowsApproval(r.source_key) || !text) return [];
    const book = src.kind === 'book';
    const from = LANGUAGE_FROM[src.language];
    return [{
      id: r.id,
      observedYear: r.observed_year,
      observedPeriod: book && r.observed_year === null ? src.observedYears : null,
      // Имя, которого нет в самой цитате, показать нечем подтвердить.
      oldNames: (r.old_names ?? []).filter((n) => r.original_text.includes(n)),
      text,
      verbatim: book,
      translation: book && r.translated_text?.trim() && from ? `Перевод Ведара с ${from}` : null,
      note: book ? null : complexNote(placeId),
      source: {
        kind: src.kind,
        author: src.author,
        title: src.title,
        publishedYear: r.published_year ?? src.publishedYear,
        edition: src.edition ?? null,
        locator: book ? r.locator : null,
        url: webUrl(r.scan_url) ?? src.homeUrl,
      },
    }];
  });
}

/** Что показать первым: выписки из книг по возрастанию года, затем извержения от последнего. */
export function pickHistory(items: readonly HistoryItem[], max = HISTORY_SHOWN): HistoryItem[] {
  const from = (i: HistoryItem) => i.observedYear ?? i.observedPeriod?.[0] ?? Infinity;
  const books = items.filter((i) => i.verbatim).sort((a, b) => from(a) - from(b));
  const records = items.filter((i) => !i.verbatim).sort((a, b) => (b.observedYear ?? -Infinity) - (a.observedYear ?? -Infinity));
  return [...books, ...records].slice(0, max);
}

function kamchatkaYear(now: Date): number {
  return Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kamchatka', year: 'numeric' }).format(now));
}

export async function loadPlaceHistory(placeId: string, now: Date = new Date()): Promise<PlaceHistory> {
  try {
    const { rows } = await pool.query<ApprovedRow>(APPROVED_HISTORY_SQL, [placeId]);
    const items = historyItems(placeId, rows);
    if (items.length === 0) return { state: 'empty' };
    return { state: 'ok', items: pickHistory(items), total: items.length, currentYear: kamchatkaYear(now) };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[history/public] история места не прочитана:', placeId, `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return { state: 'failed' };
  }
}

/** Строки для агента: год и источник у каждой, сбой назван, пустота — без строк. */
export function historyLinesForAgent(h: PlaceHistory): string[] {
  if (h.state === 'empty') return [];
  if (h.state === 'failed') return ['История места: записи сейчас не прочитались — есть ли они, неизвестно.'];
  const more = h.total > h.items.length ? `; показано ${h.items.length} из ${h.total}` : '';
  return [
    `История места — записи о прошлом, а не обстановка сегодня${more}:`,
    ...h.items.map((i) => `- ${historyWhenWords(i)}: ${i.verbatim ? `«${i.text}»` : i.text}`
      + `${i.translation ? ` (${i.translation})` : ''}${i.note ? ` ${i.note}` : ''}`
      + `${i.oldNames.length ? ` Старое имя места: ${i.oldNames.map((n) => `«${n}»`).join(', ')}.` : ''}`
      + ` Источник: ${historySourceWords(i.source)}${i.source.url ? `, ${i.source.url}` : ''}`),
  ];
}
