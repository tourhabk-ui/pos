import React from 'react';
import { VOLCANOES_NP_VISIT_NOTICE } from '@/lib/safety/park-permit';

/**
 * Строка на карточке тура, который идёт в национальный парк «Вулканы
 * Камчатки»: посещение парка сейчас ограничено (объявление Кроноцкого
 * заповедника, 31.12.2026). Тур остаётся в продаже — о выезде говорит
 * оператор. Связь «тур → парк» — записанная (`loadTourSafetyToday`, поле
 * `federalParks`), по названию тура парк не угадывается.
 */
export default function TourParkVisitNote({ parks }: { parks: readonly string[] }) {
  if (parks.length === 0) return null;
  return (
    <p
      data-tour-park-visit
      className="border-l-2 border-[var(--warning)] pl-3 text-sm leading-relaxed text-[var(--text-primary)]"
    >
      Тур идёт в национальный парк «Вулканы Камчатки» ({parks.map((p) => `«${p}»`).join(', ')}). Посещение парка в
      туристских целях сейчас ограничено — уточните у оператора, состоится ли выезд. Источник:{' '}
      <a href={VOLCANOES_NP_VISIT_NOTICE.url} target="_blank" rel="noopener noreferrer" className="underline">
        {VOLCANOES_NP_VISIT_NOTICE.title}
      </a>
    </p>
  );
}
