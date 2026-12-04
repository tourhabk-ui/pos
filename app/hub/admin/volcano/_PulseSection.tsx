'use client';

/**
 * Блок «Пульс Ведара» на странице «AI и автоматизации» (вкладка «Агенты и
 * кроны»): семь сигналов «что сломано / чего нет», только чтение.
 *
 * Своего интервала нет: блок читается при открытии и по кнопке «Обновить»
 * панели (refreshToken), на сервере — кэш 10 минут. «Нет данных» выглядит
 * иначе, чем 0. Не прочитался пульс целиком — красная строка «Пульс
 * недоступен», а не тишина.
 *
 * Колонка «7 дней назад» (этап 2.1): число из суточного снимка и приговор
 * одного из четырёх исходов. «Записи нет» — своё слово, не «нет данных» и
 * не ноль.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { HeartPulse } from 'lucide-react';
import {
  NO_DATA,
  NO_RECORD,
  PULSE_JUDGE,
  failureWords,
  formatChange,
  formatParts,
  formatPulseValue,
  formatSource,
  pastMissingWords,
  pulseUrl,
  pulseViewOf,
  shortDate,
  type PulseFailure,
  type PulseMemoryInfo,
  type PulsePast,
  type PulseResponseBody,
  type PulseSignal,
  type PulseView,
} from '@/lib/agents/pulse/pulse';
import { REASON_WORDS, VERDICT_WORDS, type VerdictOutcome } from '@/lib/agents/pulse/verdict';
import { PULSE_ANCHOR } from './pulse-anchor';
import PulseLoopSection from './_PulseLoopSection';

const SUBTITLE =
  'Только чтение: сигналы из существующих таблиц и GitHub. Числа, без текстов и персональных данных. «Нет данных» — источник не прочитан, это не ноль.';
const VERDICT_RULE =
  '«Лучше» — только если число упало, а парное число не ухудшилось; у счёта событий за неделю падение должно быть ещё и больше, чем даёт случай.';

const VERDICT_CLASS: Record<VerdictOutcome, string> = {
  better: 'border border-[var(--success)] text-[var(--success)]',
  not_better: 'border border-[var(--border)] text-[var(--text-primary)]',
  too_early: 'border border-dashed border-[var(--border)] text-[var(--text-muted)]',
  cannot_check: 'border border-dashed border-[var(--border)] text-[var(--text-muted)]',
};

function measuredLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleString('ru-RU', {
    timeZone: 'Asia/Kamchatka', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

function ValueCell({ signal, failure }: { signal: PulseSignal; failure: PulseFailure | undefined }) {
  const v = signal.value;
  if (v === null) {
    return (
      <div>
        <span className="inline-block rounded border border-dashed border-[var(--border)] px-2 py-0.5 text-sm text-[var(--text-muted)]">
          {NO_DATA}
        </span>
        {failure && <div className="mt-1 text-xs text-[var(--text-muted)]">{failureWords(failure.code)}</div>}
      </div>
    );
  }
  return (
    <div>
      <div className="text-base font-semibold text-[var(--text-primary)]">{formatPulseValue(v)}</div>
      {v.parts.length > 0 && <div className="text-xs text-[var(--text-secondary)]">{formatParts(v.parts)}</div>}
      {v.change && <div className="text-xs text-[var(--text-secondary)]">{formatChange(v.change)}</div>}
      {v.keys && v.keys.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs text-[var(--text-secondary)]">
          {v.keys.map((k) => (
            <li key={k.key} className="break-words">
              <span className="font-mono">{k.key}</span> — {k.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Колонка «7 дней назад»: прошлое число, приговор, пара и причина. */
function PastCell({ signal, past }: { signal: PulseSignal; past: PulsePast | undefined }) {
  if (!past) return <div className="text-xs text-[var(--text-muted)]">—</div>;
  const spec = PULSE_JUDGE[signal.key];
  const nowGuard = signal.value?.guard;
  const missingText = !past.value && past.missing ? pastMissingWords(past.missing, past.code) : null;
  // Причину приговора не повторяем, если её уже сказала строка «записи нет»
  // (у «тогда не прочитан» она там точнее — с кодом отказа).
  const reasonText = past.verdict ? REASON_WORDS[past.verdict.reason] : null;
  const showReason = reasonText !== null
    && !(missingText !== null && (reasonText === missingText || past.verdict?.reason === 'then_unread'));
  return (
    <div>
      <span className="text-xs text-[var(--text-muted)] sm:hidden">7 дней назад: </span>
      {past.value ? (
        <span className="text-base text-[var(--text-primary)]">{past.value.primary}</span>
      ) : (
        <span className="inline-block rounded border border-dashed border-[var(--border)] px-2 py-0.5 text-sm text-[var(--text-muted)]">
          {NO_RECORD}
        </span>
      )}
      {missingText && <div className="mt-1 text-xs text-[var(--text-muted)]">{missingText}</div>}
      {spec.judged && past.verdict ? (
        <div className="mt-1 space-y-0.5">
          <span className={`ds-badge inline-block ${VERDICT_CLASS[past.verdict.outcome]}`}>
            {VERDICT_WORDS[past.verdict.outcome]}
          </span>
          {past.value && past.value.guard !== null && typeof nowGuard === 'number' && (
            <div className="text-xs text-[var(--text-secondary)]">
              {spec.guardLabel}: было {past.value.guard} · сейчас {nowGuard}
            </div>
          )}
          {showReason && <div className="text-xs text-[var(--text-muted)]">{reasonText}</div>}
        </div>
      ) : (
        !spec.judged && <div className="mt-1 text-xs text-[var(--text-muted)]">без приговора: {spec.reason}</div>
      )}
    </div>
  );
}

/** Подпись памяти под таблицей. */
function memoryLine(memory: PulseMemoryInfo): string {
  if (memory.state === 'failed') return `Память не прочитана (${memory.code}).`;
  if (!memory.first_date) return 'Память пуста: снимков ещё нет.';
  const last = measuredLabel(memory.last_snapshot_at);
  return `Память с ${shortDate(memory.first_date)}${last ? ` · последний снимок ${last} (Камчатка)` : ''}.`;
}

/**
 * Отрисовка по готовому состоянию — без запросов (её судит тест рендером).
 * `lead` — блок под заголовком, над таблицей: петля самоулучшения (слово
 * владельца 04.12 «мне важно чтоб пульс показывал rsi»). Он внутри карточки,
 * чтобы кнопка «Пульс Ведара» с панели приводила сразу к нему.
 */
export function PulseBlock({ view, lead = null }: { view: PulseView; lead?: ReactNode }) {
  const signals = view.kind === 'loading' ? [] : view.signals;
  const unavailable = view.kind === 'loading' ? [] : view.unavailable;
  const failureOf = new Map(unavailable.map((u) => [u.source, u]));
  const measured = view.kind === 'loading' ? null : measuredLabel(view.measured_at);
  const memory = view.kind === 'loading' ? null : view.memory;
  const pastDate = memory?.past_date ?? signals.find((s) => s.past)?.past?.date ?? null;

  return (
    // scroll-mt-24: шапка кабинета липкая (около 69 px), отступ ниже неё — иначе
    // кнопка с панели прокручивает заголовок блока под шапку (находка Bugbot #4045).
    <section id={PULSE_ANCHOR} className="ds-card scroll-mt-24 p-4 sm:p-5" aria-label="Пульс Ведара">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ocean)]/10">
          <HeartPulse className="h-[22px] w-[22px] text-[var(--ocean)]" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="ds-h2 text-[var(--text-primary)]">Пульс Ведара</h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{SUBTITLE} {VERDICT_RULE}</p>
          {measured && <p className="ds-label mt-1">Замер: {measured} (Камчатка)</p>}
        </div>
      </div>

      {lead}

      {view.kind === 'loading' && <p className="text-sm text-[var(--text-muted)]">Пульс загружается…</p>}

      {view.kind === 'down' && (
        <p className="mb-3 text-sm text-[var(--danger)]" role="alert">
          {view.signals.length > 0
            ? `Пульс недоступен: ни один из источников (${view.signals.length}) не прочитан.`
            : `Пульс недоступен${view.code ? ` (${view.code})` : ''}.`}
        </p>
      )}

      {signals.length > 0 && (
        <div className="divide-y divide-[var(--border)] text-sm">
          <div className="hidden gap-x-4 pb-2 text-xs text-[var(--text-muted)] sm:grid sm:grid-cols-[1.8fr_1.4fr_1.4fr_1.1fr_1.1fr]">
            <span>Сигнал</span>
            <span>Число</span>
            <span>7 дней назад{pastDate ? ` (снимок за ${shortDate(pastDate)})` : ''}</span>
            <span>Окно</span>
            <span>Источник</span>
          </div>
          {signals.map((s) => (
            <div key={s.key} className="grid grid-cols-1 gap-x-4 gap-y-1 py-3 sm:grid-cols-[1.8fr_1.4fr_1.4fr_1.1fr_1.1fr]">
              <div className="break-words text-[var(--text-primary)]">{s.label}</div>
              <ValueCell signal={s} failure={failureOf.get(s.key)} />
              <PastCell signal={s} past={s.past} />
              <div className="break-words text-xs text-[var(--text-secondary)]">
                <span className="sm:hidden">Окно: </span>{s.window}
              </div>
              <div className="break-words text-xs text-[var(--text-muted)]">
                <span className="sm:hidden">Источник: </span>{formatSource(s)}
              </div>
            </div>
          ))}
        </div>
      )}

      {memory && signals.length > 0 && <p className="ds-label mt-3">{memoryLine(memory)}</p>}
    </section>
  );
}

/** Блок с чтением: при монтировании — без fresh, по кнопке «Обновить» — с fresh. */
export default function PulseSection({ refreshToken }: { refreshToken: number }) {
  const [view, setView] = useState<PulseView>({ kind: 'loading' });

  // Кнопка «Пульс Ведара» на панели управления ведёт сюда с якорем. Блок
  // появляется после загрузки страницы, когда браузер якорь уже не ищет, —
  // поэтому прокрутка своя, один раз при появлении блока.
  useEffect(() => {
    if (window.location.hash === `#${PULSE_ANCHOR}`) {
      document.getElementById(PULSE_ANCHOR)?.scrollIntoView({ block: 'start' });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(pulseUrl(refreshToken));
        const body = (await res.json().catch(() => null)) as PulseResponseBody | null;
        if (alive) setView(pulseViewOf(res.status, body));
      } catch (err) {
        // Сеть не ответила — это «Пульс недоступен», а не пустой список.
        if (alive) {
          setView({
            kind: 'down',
            code: err instanceof Error ? `сеть: ${err.name}` : 'сеть',
            signals: [],
            unavailable: [],
            measured_at: null,
            memory: null,
          });
        }
      }
    })();
    return () => { alive = false; };
  }, [refreshToken]);

  return <PulseBlock view={view} lead={<PulseLoopSection refreshToken={refreshToken} />} />;
}
