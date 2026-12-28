/**
 * Признаки совпадения выписки с местом и статусы свидетельства (1611, #4778).
 * Отдельный модуль без импортов: его читают и правила одобрения
 * (`attestations.ts`), и сборщики выписок (`gvp-eruptions.ts`).
 */

export const ATTESTATION_STATUSES = ['pending', 'approved', 'rejected', 'unmatched'] as const;
export type AttestationStatus = (typeof ATTESTATION_STATUSES)[number];

/**
 * Род признака совпадения выписки с нашим местом.
 * - `name` — имя в источнике узнаваемо совпадает с именем места или псевдонимом;
 * - `distance` — точка источника не дальше нескольких километров от точки места;
 * - `neighbors` — соседи в отрывке (река, острожек, бухта) стоят рядом и у нас;
 * - `bearing` — направление и расстояние от известной точки сходятся;
 * - `catalog_id` — номер записи в каталоге, уже сверенный с местом.
 */
export const SIGNAL_KINDS = ['name', 'distance', 'neighbors', 'bearing', 'catalog_id'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export interface MatchSignal {
  kind: SignalKind;
  /** Словами: что именно совпало. Без этого признак не проверить. */
  detail: string;
}

export const SIGNAL_LABEL: Record<SignalKind, string> = {
  name: 'имя',
  distance: 'расстояние',
  neighbors: 'соседи в тексте',
  bearing: 'направление и расстояние',
  catalog_id: 'номер в каталоге',
};

export const STATUS_LABEL: Record<AttestationStatus, string> = {
  pending: 'ждёт проверки',
  approved: 'одобрено',
  rejected: 'отклонено',
  unmatched: 'не сопоставлено',
};

function isSignal(v: unknown): v is MatchSignal {
  if (!v || typeof v !== 'object') return false;
  const o = v as { kind?: unknown; detail?: unknown };
  return typeof o.kind === 'string'
    && (SIGNAL_KINDS as readonly string[]).includes(o.kind)
    && typeof o.detail === 'string'
    && o.detail.trim().length > 0;
}

/** Признаки из JSONB базы. Нераспознанный элемент не считается признаком. */
export function parseSignals(raw: unknown): MatchSignal[] {
  return Array.isArray(raw) ? raw.filter(isSignal) : [];
}

/** Сколько признаков РАЗНОГО рода. */
export function distinctSignalKinds(signals: readonly MatchSignal[]): number {
  return new Set(signals.map((s) => s.kind)).size;
}

export const MIN_SIGNAL_KINDS = 2;

/** Статус новой выписки: при недостатке признаков она сразу «не сопоставлено». */
export function initialStatus(signals: readonly MatchSignal[]): AttestationStatus {
  return distinctSignalKinds(signals) >= MIN_SIGNAL_KINDS ? 'pending' : 'unmatched';
}

