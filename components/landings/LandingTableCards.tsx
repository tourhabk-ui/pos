/**
 * №75 очереди SEO-GEO: на телефоне две таблицы /kogda-ehat-na-kamchatku
 * показываются карточками. Строки берутся из той же таблицы, поэтому ссылки,
 * сноски и живые сезоны совпадают. С 768 px видна прежняя таблица.
 */
import type { Inline } from '@/lib/articles/markdown';
import { renderLandingInline as ri } from '@/components/landings/LandingInline';
import '@/components/seo-queue/eskiz-queue.css';

export const WHEN_TO_GO_CARD_TABLES = new Set([
  'Какой месяц выбрать под цель поездки?',
  'Что происходит на Камчатке по месяцам?',
]);

export function LandingTableCards({ head, rows, keyBase }: {
  head: Inline[][];
  rows: Inline[][][];
  keyBase: string;
}) {
  return (
    <ul className="esk-cards esk" data-eskiz="75">
      {rows.map((row, j) => (
        <li key={j} className="esk-mc">
          <h3>{ri(row[0] ?? [], `${keyBase}.c${j}.0`)}</h3>
          <dl>
            {row.slice(1).map((cell, x) => (
              <div key={x}>
                <dt>{ri(head[x + 1] ?? [], `${keyBase}.ch${x + 1}`)}</dt>
                <dd>{ri(cell, `${keyBase}.c${j}.${x + 1}`)}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
