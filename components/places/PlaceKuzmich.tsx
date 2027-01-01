'use client';

import { MessageCircle } from 'lucide-react';
import { placeQuestionHref } from '@/lib/kuzmich/place-question';
import type { PlaceAdvisory, AdvisoryTone } from '@/lib/kuzmich/place-advisory';

interface Props {
  placeId: string;
  placeName: string;
  kuzmichReview: string | null;
  /** Проактивный совет «сегодня здесь» — детерминированный, из живых данных. */
  advisory?: PlaceAdvisory | null;
}

// Тон → семантический цвет (§7): зелёный/жёлтый/лава/красный. Не украшение —
// цвет несёт состояние.
const TONE_COLOR: Record<AdvisoryTone, string> = {
  ok: 'var(--success)', caution: 'var(--warning)', danger: 'var(--danger)', unknown: 'var(--text-muted)',
};

export default function PlaceKuzmich({ placeId, placeName, kuzmichReview, advisory }: Props) {
  // Страница Кузьмича — /kuzmich; /chat не существовало никогда (#1777: 404
  // с карточки места). Чат читает контекст и берёт имя места с сервера по id
  // (#5035, lib/kuzmich/place-question).
  const chatUrl = placeQuestionHref(placeId);

  return (
    <section>
      {/* Проактивный совет на сегодня — над вечным «о месте». Живёт, только
          если есть данные (в т.ч. честное «данных нет»). */}
      {advisory && (
        <div className="ds-card p-4 mb-3" style={{ borderLeft: `4px solid ${TONE_COLOR[advisory.tone]}` }}>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: TONE_COLOR[advisory.tone] }} aria-hidden />
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Кузьмич — сегодня здесь: {advisory.headline}
            </p>
          </div>
          <ul className="space-y-1">
            {advisory.lines.map((l, i) => (
              <li key={i} className="text-sm text-[var(--text-secondary)] leading-relaxed">{l}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="ds-card p-5 border-l-4 border-[var(--ocean)]">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-[var(--ocean)] flex items-center justify-center flex-shrink-0 text-white text-sm font-bold">
            К
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-[var(--text-primary)] mb-1">Кузьмич о месте</p>
            {/* Кто это говорит — названо (15.10, §0). Имя и аватар «К» читались
                как местный гид, а заметку пишет модель по данным платформы;
                «знает Камчатку как никто» было обещанием сверх этих данных. */}
            {kuzmichReview ? (
              <>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{kuzmichReview}</p>
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Заметку написал ИИ-помощник Ведара по данным платформы. На месте сверяйтесь.
                </p>
              </>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">
                Кузьмич — ИИ-помощник Ведара. Спросите его про сезон, дорогу и что взять с собой: он отвечает по данным платформы.
              </p>
            )}
            <a
              href={chatUrl}
              className="inline-flex items-center gap-2 mt-3 text-sm font-medium text-[var(--ocean)] hover:text-[var(--accent)] transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Спросить Кузьмича про {placeName}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
