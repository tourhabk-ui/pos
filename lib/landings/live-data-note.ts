/**
 * Подпись живых данных посадочной рядом с «факты проверены» (§0, 23.12).
 *
 * До этого дня дата свежей погоды или опроса МЧС вставала в саму строку
 * «факты проверены 23 декабря», хотя текст сверяли 19-го. Дата сверки теперь
 * одна — ручная, а живые источники названы отдельно и поимённо: только те, что
 * обновились в этот же, самый поздний день. Ни один не ответил — подписи нет.
 */
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { formatRecordDate } from '@/lib/seo/record-modified';

/**
 * Чьи данные и на какой день: «погода, сводка МЧС — на 23 декабря 2026». Слова
 * «свежие» нет: источник мог молчать, и показан последний снимок (ревью #4527).
 */
export interface LandingLiveData { label: string; at: string }

export function liveDataNote(sources: ReadonlyArray<{ name: string; at: string | null }>): LandingLiveData | null {
  const read = sources.map((s) => ({ name: s.name, iso: latestSnapshotIso(s.at) }));
  const at = latestSnapshotIso(...read.map((s) => s.iso));
  if (!at) return null;
  const day = formatRecordDate(at);
  const names = read.filter((s) => s.iso !== null && formatRecordDate(s.iso) === day).map((s) => s.name);
  return { label: `${names.join(', ')} — на`, at };
}
