'use client';

/**
 * Блок «Правки: помогло ли» под «Пульсом Ведара» (план самоулучшения, этап 5).
 *
 * Влитые PR, которые назвали строку «Пульса» (в описании — строка
 * «Пульс: ключ»), и приговор каждой: число строки до влития и через восемь
 * суток после. Исходы — те же четыре, что в колонке «7 дней назад».
 *
 * «Не прочитано» выглядит иначе, чем «правок с заявкой нет»: первое — отказ
 * GitHub или памяти с кодом, второе — честный пустой список (§4.0).
 * Читается при открытии и по кнопке «Обновить» панели; на сервере кэш 30 минут.
 * Правило — lib/agents/pulse/pulse-edits.ts (отсюда только типы).
 */

import { useEffect, useState } from 'react';
import { GitPullRequest } from 'lucide-react';
import { PULSE_JUDGE, PULSE_SOURCES, shortDate, type PulseKey } from '@/lib/agents/pulse/pulse';
import { VERDICT_WORDS, type VerdictOutcome } from '@/lib/agents/pulse/verdict';
import type { EditSide, PulseEdit, PulseEditsBody, PulseEditsTally } from '@/lib/agents/pulse/pulse-edits';

export const EDITS_URL = '/api/admin/agents/pulse/edits';
const PR_URL = 'https://github.com/tourhabk-ui/pos/pull/';

const SUBTITLE =
  'Правка считается сделанной, когда вынесен приговор замера, а не когда влит PR. Чтобы правка попала сюда, в описании PR нужна строка «Пульс: ключ строки» — например «Пульс: kuzmich».';

const VERDICT_CLASS: Record<VerdictOutcome, string> = {
  better: 'border border-[var(--success)] text-[var(--success)]',
  not_better: 'border border-[var(--border)] text-[var(--text-primary)]',
  too_early: 'border border-dashed border-[var(--border)] text-[var(--text-muted)]',
  cannot_check: 'border border-dashed border-[var(--border)] text-[var(--text-muted)]',
};

export type EditsView =
  | { kind: 'loading' }
  | { kind: 'down'; code: string }
  | { kind: 'ok'; lookback_days: number; edits: PulseEdit[]; tally: PulseEditsTally };

/** Ответ роута → состояние блока. Не тот ответ — «не прочитано», а не пустой список. */
export function editsViewOf(status: number, body: PulseEditsBody | null): EditsView {
  if (!body) return { kind: 'down', code: `HTTP ${status}` };
  if (!body.success) return { kind: 'down', code: body.code };
  if (status !== 200 || !Array.isArray(body.edits)) return { kind: 'down', code: `HTTP ${status}` };
  return { kind: 'ok', lookback_days: body.lookback_days, edits: body.edits, tally: body.tally };
}

const labelOf = (key: string): string | null => PULSE_SOURCES.find((s) => s.key === key)?.label ?? null;

function SideCell({ title, side, edit }: { title: string; side: EditSide | null; edit: PulseEdit }) {
  const spec = edit.known ? PULSE_JUDGE[edit.key as PulseKey] : null;
  return (
    <div>
      <span className="text-xs text-[var(--text-muted)] sm:hidden">{title}: </span>
      {side ? (
        <>
          <span className="text-base text-[var(--text-primary)]">{side.primary}</span>
          <span className="text-xs text-[var(--text-muted)]"> · снимок за {shortDate(side.date)}</span>
          {spec?.judged && side.guard !== null && (
            <div className="text-xs text-[var(--text-secondary)]">{spec.guardLabel}: {side.guard}</div>
          )}
        </>
      ) : (
        <span className="text-xs text-[var(--text-muted)]">—</span>
      )}
    </div>
  );
}

function tallyLine(t: PulseEditsTally): string {
  return [
    `${VERDICT_WORDS.better}: ${t.better}`,
    `${VERDICT_WORDS.not_better}: ${t.not_better}`,
    `${VERDICT_WORDS.too_early}: ${t.too_early}`,
    `${VERDICT_WORDS.cannot_check}: ${t.cannot_check}`,
  ].join(' · ');
}

/** Отрисовка по готовому состоянию — без запросов (её судит тест рендером). */
export function PulseEditsBlock({ view }: { view: EditsView }) {
  return (
    <section className="ds-card p-4 sm:p-5" aria-label="Правки: помогло ли">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ocean)]/10">
          <GitPullRequest className="h-[22px] w-[22px] text-[var(--ocean)]" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="ds-h2 text-[var(--text-primary)]">Правки: помогло ли</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{SUBTITLE}</p>
          {view.kind === 'ok' && view.edits.length > 0 && (
            <p className="ds-label mt-1">За {view.lookback_days} дней — {tallyLine(view.tally)}</p>
          )}
        </div>
      </div>

      {view.kind === 'loading' && <p className="text-sm text-[var(--text-muted)]">Правки загружаются…</p>}

      {view.kind === 'down' && (
        <p className="text-sm text-[var(--danger)]" role="alert">
          Правки не прочитаны ({view.code}). Это не «правок нет».
        </p>
      )}

      {view.kind === 'ok' && view.edits.length === 0 && (
        <p className="text-sm text-[var(--text-muted)]">
          За {view.lookback_days} дней ни один влитый PR не назвал строку «Пульса».
        </p>
      )}

      {view.kind === 'ok' && view.edits.length > 0 && (
        <div className="divide-y divide-[var(--border)] text-sm">
          <div className="hidden gap-x-4 pb-2 text-xs text-[var(--text-muted)] sm:grid sm:grid-cols-[0.7fr_1.8fr_1.2fr_1.2fr_1.5fr]">
            <span>PR</span>
            <span>Строка «Пульса»</span>
            <span>До</span>
            <span>После</span>
            <span>Приговор</span>
          </div>
          {view.edits.map((e) => (
            <div key={`${e.pr}:${e.key}`} className="grid grid-cols-1 gap-x-4 gap-y-1 py-3 sm:grid-cols-[0.7fr_1.8fr_1.2fr_1.2fr_1.5fr]">
              <div>
                <a href={`${PR_URL}${e.pr}`} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
                  #{e.pr}
                </a>
                <div className="text-xs text-[var(--text-muted)]">влит {shortDate(e.merged_date)}</div>
              </div>
              <div className="break-words text-[var(--text-primary)]">
                {labelOf(e.key) ?? <span className="font-mono">{e.key}</span>}
              </div>
              <SideCell title="До" side={e.before} edit={e} />
              <SideCell title="После" side={e.after} edit={e} />
              <div>
                {e.verdict && (
                  <span className={`ds-badge inline-block ${VERDICT_CLASS[e.verdict.outcome]}`}>
                    {VERDICT_WORDS[e.verdict.outcome]}
                  </span>
                )}
                {e.words && <div className="mt-1 text-xs text-[var(--text-muted)]">{e.words}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Блок с чтением: при монтировании и по кнопке «Обновить» панели. */
export default function PulseEditsSection({ refreshToken }: { refreshToken: number }) {
  const [view, setView] = useState<EditsView>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(EDITS_URL);
        const body = (await res.json().catch(() => null)) as PulseEditsBody | null;
        if (alive) setView(editsViewOf(res.status, body));
      } catch (err) {
        if (alive) setView({ kind: 'down', code: err instanceof Error ? `сеть: ${err.name}` : 'сеть' });
      }
    })();
    return () => { alive = false; };
  }, [refreshToken]);

  return <PulseEditsBlock view={view} />;
}
