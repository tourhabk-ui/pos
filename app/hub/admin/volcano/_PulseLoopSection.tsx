'use client';

/**
 * Блок «Петля самоулучшения» в карточке «Пульса Ведара» (слово владельца 04.12
 * «мне важно чтоб пульс показывал rsi»).
 *
 * Отвечает на один вопрос: становится ли Ведар лучше от правок. Главное
 * число — правки с приговором «лучше»: влитые правки любого автора (сессии,
 * люди, рука), назвавшие строку «Пульса», по которым замер через восемь суток
 * показал «лучше» (слово владельца 04.12 «действуй»: считать по всем авторам).
 * Правки руки названы отдельно. Под числом — пять шагов петли и где она
 * разорвана.
 *
 * «Не прочитано» выглядит иначе, чем «замкнута» и чем ноль (§4.0): отказ
 * чтения — словами с кодом. Читается при открытии и по кнопке «Обновить»
 * панели. Правило — lib/agents/pulse/pulse-loop.ts (отсюда типы и чистая
 * фраза о петле).
 */

import { useEffect, useState } from 'react';
import { loopHeadline, type LoopSelf, type LoopStepState, type PulseLoop, type PulseLoopBody } from '@/lib/agents/pulse/pulse-loop';

export const LOOP_URL = '/api/admin/agents/pulse/loop';

const SUBTITLE =
  'Становится ли Ведар лучше от правок. В счёт идёт влитая правка любого автора, которая назвала строку «Пульса» и получила приговор; правки руки названы отдельно.';

const STATE_WORDS: Record<LoopStepState, string> = { ok: 'жив', broken: 'разорван', unknown: 'не прочитан' };
const STATE_CLASS: Record<LoopStepState, string> = {
  ok: 'border border-[var(--success)] text-[var(--success)]',
  broken: 'border border-[var(--danger)] text-[var(--danger)]',
  unknown: 'border border-dashed border-[var(--border)] text-[var(--text-muted)]',
};
const TONE_CLASS = {
  broken: 'text-[var(--danger)]',
  unknown: 'text-[var(--warning)]',
  closed: 'text-[var(--success)]',
} as const;

export type LoopView =
  | { kind: 'loading' }
  | { kind: 'down'; code: string }
  | { kind: 'ok'; loop: PulseLoop; self: LoopSelf };

const isLoop = (v: unknown): v is PulseLoop =>
  typeof v === 'object' && v !== null
  && Array.isArray((v as PulseLoop).steps) && (v as PulseLoop).steps.length > 0
  && Array.isArray((v as PulseLoop).broken) && Array.isArray((v as PulseLoop).unknown);

/** Ответ роута → состояние блока. Не тот ответ — «не прочитано», а не «замкнута». */
export function loopViewOf(status: number, body: PulseLoopBody | null): LoopView {
  if (!body) return { kind: 'down', code: `HTTP ${status}` };
  if (!body.success) return { kind: 'down', code: typeof body.code === 'string' ? body.code : `HTTP ${status}` };
  if (status !== 200 || !isLoop(body.loop) || typeof body.self !== 'object' || body.self === null) {
    return { kind: 'down', code: `HTTP ${status}` };
  }
  return { kind: 'ok', loop: body.loop, self: body.self };
}

function SelfCount({ self }: { self: LoopSelf }) {
  if ('code' in self) {
    return (
      <p className="text-sm text-[var(--warning)]">
        Правки не посчитаны: приговор по правкам не прочитан ({self.code}). Это не ноль.
      </p>
    );
  }
  if (self.claimed === 0) {
    return (
      <p className="text-sm text-[var(--text-secondary)]">
        За {self.window_days} дней ни одна влитая правка не назвала строку «Пульса» — судить не о чем.
      </p>
    );
  }
  return (
    <div>
      <p className="text-[var(--text-primary)]">
        <span className="text-2xl font-semibold tabular-nums">{self.better}</span>
        <span className="text-sm"> — правок с приговором «лучше» за {self.window_days} дней, из {self.judged} с вынесенным приговором</span>
      </p>
      <p className="ds-label mt-1">
        Правок с заявкой: {self.claimed} · судить рано: {self.pending} · написала рука: {self.hand.claimed} (лучше: {self.hand.better})
      </p>
    </div>
  );
}

/** Отрисовка по готовому состоянию — без запросов (её судит тест рендером). */
export function PulseLoopBlock({ view }: { view: LoopView }) {
  const headline = view.kind === 'ok' ? loopHeadline(view.loop) : null;
  return (
    <section className="mb-4 rounded-lg border border-[var(--border)] p-3 sm:p-4" aria-label="Петля самоулучшения">
      <h3 className="text-base font-semibold text-[var(--text-primary)] text-balance">Петля самоулучшения</h3>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">{SUBTITLE}</p>

      {view.kind === 'loading' && <p className="mt-3 text-sm text-[var(--text-muted)]">Петля загружается…</p>}

      {view.kind === 'down' && (
        <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
          Петля не прочитана ({view.code}). Это не «петля замкнута».
        </p>
      )}

      {view.kind === 'ok' && headline && (
        <div className="mt-3 space-y-3">
          <SelfCount self={view.self} />
          <p
            className={`text-sm font-semibold ${TONE_CLASS[headline.tone]}`}
            role={headline.tone === 'closed' ? 'status' : 'alert'}
          >
            {headline.text}
          </p>
          <ol className="divide-y divide-[var(--border)] text-sm">
            {view.loop.steps.map((s) => (
              <li key={s.key} className="grid grid-cols-1 gap-x-4 gap-y-1 py-2 sm:grid-cols-[1.4fr_0.8fr_3fr]">
                <span className="text-[var(--text-primary)]">{s.n}. {s.title}</span>
                <span>
                  <span className={`ds-badge inline-block ${STATE_CLASS[s.state]}`}>{STATE_WORDS[s.state]}</span>
                </span>
                <span className="break-words text-[var(--text-secondary)]">{s.words}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** Блок с чтением: при монтировании и по кнопке «Обновить» панели. */
export default function PulseLoopSection({ refreshToken }: { refreshToken: number }) {
  const [view, setView] = useState<LoopView>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(LOOP_URL);
        const body = (await res.json().catch(() => null)) as PulseLoopBody | null;
        if (alive) setView(loopViewOf(res.status, body));
      } catch (err) {
        if (alive) setView({ kind: 'down', code: err instanceof Error ? `сеть: ${err.name}` : 'сеть' });
      }
    })();
    return () => { alive = false; };
  }, [refreshToken]);

  return <PulseLoopBlock view={view} />;
}
