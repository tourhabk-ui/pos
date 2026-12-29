/**
 * «Как о месте писали раньше» (#4782): одобренные выписки с годом и источником.
 * Год — первым и крупнее текста, под блоком сказано, что это прошлое: старое
 * описание не должно читаться как нынешнее состояние места. Видна одна
 * выписка, остальные — под «ещё» (нативный details, текст есть в HTML).
 */
import { historySourceWords, historyWhenWords, type HistoryItem, type PlaceHistory } from '@/lib/history/words';
import { textHeight } from '@/lib/places/place-columns';
import { pluralRu } from '@/lib/tours/multi-dates';

type Shown = Exclude<PlaceHistory, { state: 'empty' }>;

export function placeHistoryTitle(h: Shown): string {
  return h.state === 'ok' && h.items.every((i) => !i.verbatim) ? 'Хроника извержений' : 'Как о месте писали раньше';
}

export function placeHistoryHeight(h: Shown): number {
  return h.state === 'ok' ? 200 + textHeight(h.items[0]?.text) : 100;
}

/** Строка под блоком: сколько лет назад это было и где смотреть нынешнее. */
function pastNote(h: Extract<PlaceHistory, { state: 'ok' }>): string {
  if (h.items.every((i) => !i.verbatim)) return 'Это прошлые извержения, а не обстановка сегодня: она выше на странице.';
  const first = h.items.find((i) => i.verbatim);
  const year = first?.observedYear ?? first?.observedPeriod?.[1] ?? null;
  const now = 'Что там сейчас — выше на странице.';
  if (year === null) return `Так место описывали раньше. ${now}`;
  const ago = h.currentYear - year;
  return `Так место видели ${ago} ${pluralRu(ago, 'год', 'года', 'лет')} назад. ${now}`;
}

function Item({ item }: { item: HistoryItem }) {
  const source = historySourceWords(item.source);
  return (
    <div data-history-item className="space-y-1">
      <p className="text-base font-semibold text-[var(--text-primary)]">{historyWhenWords(item)}</p>
      {item.verbatim
        ? <blockquote className="border-l-2 border-[var(--border)] pl-3 text-base text-[var(--text-primary)]">«{item.text}»</blockquote>
        : <p className="text-base text-[var(--text-primary)]">{item.text}</p>}
      {item.oldNames.length > 0 && (
        <p className="text-sm text-[var(--text-secondary)]">
          Старое имя места: {item.oldNames.map((n) => `«${n}»`).join(', ')}.
        </p>
      )}
      {item.note && <p className="text-sm text-[var(--text-secondary)]">{item.note}</p>}
      <p className="text-sm text-[var(--text-secondary)] break-words">
        {item.translation && `${item.translation}. `}
        Источник:{' '}
        {item.source.url
          ? <a href={item.source.url} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)] underline underline-offset-2">{source}</a>
          : source}
      </p>
    </div>
  );
}

export function PlaceHistoryBlock({ history }: { history: Shown }) {
  if (history.state === 'failed') {
    return <p className="text-sm text-[var(--text-secondary)]">История места сейчас не загрузилась. Обновите страницу позже.</p>;
  }
  const [first, ...rest] = history.items;
  return (
    <>
      {first && <Item item={first} />}
      {rest.length > 0 && (
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-[var(--ocean)]">
            Ещё {rest.length}
          </summary>
          <div className="space-y-4">{rest.map((i) => <Item key={i.id} item={i} />)}</div>
        </details>
      )}
      {history.total > history.items.length && (
        <p className="text-sm text-[var(--text-secondary)]">Показаны {history.items.length} записи из {history.total}.</p>
      )}
      <p className="text-sm text-[var(--text-secondary)]">{pastNote(history)}</p>
    </>
  );
}
