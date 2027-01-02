/**
 * Свидетельства о месте из старых источников — правила (миграция 1611, #4778).
 *
 * Здесь две вещи, которые нельзя держать в головах проверяющих:
 *
 *   1. Одобрить выписку можно только при ДВУХ и более признаках совпадения
 *      РАЗНОГО рода. Одно имя не годится: в старых книгах одно имя носят река,
 *      вулкан и бухта (Авача), имена переходили с объекта на объект, координат
 *      нет. Два признака одного рода («имя» и снова «имя» из другого места
 *      книги) — тоже один признак.
 *   2. Источник с непроверенным правом не пускает одобрение
 *      (`lib/history/sources.ts`).
 *
 * Признаки и статусы — `lib/history/signals.ts`.
 *
 * Наружу (карточка, разметка, MCP) одобренное читает одна функция —
 * `loadPlaceHistory` (`lib/history/public.ts`, #4782, #4783).
 */

import { historySource, sourceAllowsApproval } from '@/lib/history/sources';
import {
  MIN_SIGNAL_KINDS, STATUS_LABEL, distinctSignalKinds, parseSignals, type AttestationStatus,
} from '@/lib/history/signals';
import { describeGvpEruption, isGvpEruptionData } from '@/lib/history/gvp-eruptions';

/**
 * Почему выписку нельзя одобрить; null — можно. Причина словами, её видит
 * проверяющий.
 */
export function approvalBlocker(row: {
  status: string;
  source_key: string;
  match_signals: unknown;
}): string | null {
  if (row.status !== 'pending') {
    return `выписка уже рассмотрена (${STATUS_LABEL[row.status as AttestationStatus] ?? row.status})`;
  }
  if (!historySource(row.source_key)) return `источник «${row.source_key}» не записан в реестре`;
  if (!sourceAllowsApproval(row.source_key)) return 'право на источник не проверено';
  const kinds = distinctSignalKinds(parseSignals(row.match_signals));
  if (kinds < MIN_SIGNAL_KINDS) {
    return `признаков совпадения разного рода ${kinds}, нужно не меньше ${MIN_SIGNAL_KINDS}`;
  }
  return null;
}

/**
 * Почему эти выписки нельзя одобрить одной пачкой; null — можно. Извержения из
 * базы ГВП одобряют пачкой: их род и признаки одни на вулкан. Отрывок книги
 * читают глазами — речь в нём может идти о другом месте с тем же именем
 * (#4781), поэтому каждый решается отдельно.
 */
export function batchBlocker(
  rows: ReadonlyArray<{ source_key: string }>,
  opts: { wholePlace?: boolean } = {},
): string | null {
  // Решение «по месту целиком» — всегда пачка, даже когда у места одна ждущая
  // выписка: отрывок книги одобряют только по его номеру (Bugbot к #4791).
  const many = opts.wholePlace === true || rows.length > 1;
  return many && rows.some((r) => historySource(r.source_key)?.kind === 'book')
    ? 'отрывок из книги одобряют отдельно, прочитав его'
    : null;
}

/**
 * Строка выписки для человека. У структурного источника (ГВП) строится из
 * исходной записи кодом; у книги — перевод, если он есть, иначе оригинал.
 * null — сказать нечего (запись не разобралась), и это видно проверяющему.
 */
export function describeAttestation(row: {
  source_key: string;
  data: unknown;
  translated_text: string | null;
  original_text: string;
}): string | null {
  if (row.source_key === 'gvp-votw') {
    return isGvpEruptionData(row.data) ? describeGvpEruption(row.data) : null;
  }
  const t = row.translated_text?.trim() || row.original_text.trim();
  return t.length > 0 ? t : null;
}
