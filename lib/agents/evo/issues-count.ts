/**
 * Настоящее число очереди Evo: сколько открытых и предложенных находок, а не
 * сколько строк влезло в выборку.
 *
 * Повод: на /hub/admin/volcano?tab=agents вкладка показывала «Проблемы (100)»,
 * а 100 — это `LIMIT` запроса (`app/api/admin/evo/issues/route.ts`), не счёт.
 *
 * Файл без серверных импортов: его подключает и роут, и клиентский экран.
 */

export interface EvoSeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  /** Любое значение severity вне четырёх: сумма обязана равняться total. */
  other: number;
}

export interface EvoIssueCounts {
  /** null — счёт не прочитался (§4.0): это не «ноль проблем». */
  total: number | null;
  open: number | null;
  suggested: number | null;
  /** Сколько строк отдано списком. */
  shown: number;
  /** Потолок выборки списка. */
  limit: number;
  by_severity: EvoSeverityCounts | null;
}

export interface EvoCountRow { severity: string; status: string; n: number }

const SEVERITY_KEYS = ['critical', 'high', 'medium', 'low'] as const;

/** Свёртка агрегата `GROUP BY severity, status`. `rows === null` — счёт упал. */
export function foldIssueCounts(rows: EvoCountRow[] | null, shown: number, limit: number): EvoIssueCounts {
  if (rows === null) {
    return { total: null, open: null, suggested: null, shown, limit, by_severity: null };
  }
  const by: EvoSeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, other: 0 };
  let open = 0;
  let suggested = 0;
  for (const r of rows) {
    const n = Number(r.n) || 0;
    const key = (SEVERITY_KEYS as readonly string[]).includes(r.severity)
      ? (r.severity as keyof EvoSeverityCounts) : 'other';
    by[key] += n;
    if (r.status === 'open') open += n;
    else if (r.status === 'suggested') suggested += n;
  }
  return { total: open + suggested, open, suggested, shown, limit, by_severity: by };
}

/** Счёт известен: есть объект и число. */
function known(counts: EvoIssueCounts | null | undefined): counts is EvoIssueCounts & { total: number } {
  return !!counts && typeof counts.total === 'number';
}

/**
 * Скобки у вкладки «Проблемы». Пустая строка — без скобок.
 * Пока грузится — ни числа, ни «счёт недоступен»: снимок ещё не пришёл.
 */
export function issuesTabSuffix(input: {
  loading: boolean;
  shown: number;
  counts: EvoIssueCounts | null | undefined;
}): string {
  if (input.loading) return '';
  const { shown, counts } = input;
  if (!known(counts)) return shown > 0 ? `(${shown}, счёт недоступен)` : '(счёт недоступен)';
  if (counts.total > shown) return `(${shown} из ${counts.total})`;
  return shown > 0 ? `(${shown})` : '';
}

/** Строка под вкладками: что показано и как упорядочено. null — не рисовать. */
export function issuesSummaryLine(counts: EvoIssueCounts | null | undefined, shown: number): string | null {
  if (!known(counts) || counts.total === 0) return null;
  const head = counts.total > shown
    ? `Показаны самые тяжёлые ${shown} из ${counts.total}`
    : `Показаны все ${counts.total}`;
  const order = 'сначала severity, внутри — старые первыми.';
  const by = counts.by_severity;
  if (!by) return `${head}: ${order}`;
  const parts = SEVERITY_KEYS.map((k) => `${k} ${by[k]}`);
  if (by.other > 0) parts.push(`прочие ${by.other}`);
  return `${head}: ${order} ${parts.join(', ')}.`;
}

/** Текст пустого списка после загрузки. «Всё чисто» — только при счёте 0. */
export function issuesEmptyText(counts: EvoIssueCounts | null | undefined): string {
  if (!known(counts)) return 'Счёт недоступен.';
  if (counts.total === 0) return 'Нет открытых проблем — всё чисто.';
  return `Показанные разобраны, в очереди ещё ${counts.total} — нажмите «Обновить».`;
}

/** Счёт после того, как одна строка ушла из очереди (Игнор / Отклонить). */
export function countsWithout(
  counts: EvoIssueCounts | null | undefined,
  issue: { status: string; severity: string },
): EvoIssueCounts | null | undefined {
  if (!counts) return counts;
  const dec = (v: number | null) => (typeof v === 'number' ? Math.max(0, v - 1) : v);
  const next: EvoIssueCounts = { ...counts, shown: Math.max(0, counts.shown - 1), total: dec(counts.total) };
  if (issue.status === 'open') next.open = dec(counts.open);
  else if (issue.status === 'suggested') next.suggested = dec(counts.suggested);
  if (counts.by_severity) {
    const key = (SEVERITY_KEYS as readonly string[]).includes(issue.severity)
      ? (issue.severity as keyof EvoSeverityCounts) : 'other';
    next.by_severity = { ...counts.by_severity, [key]: Math.max(0, counts.by_severity[key] - 1) };
  }
  return next;
}
