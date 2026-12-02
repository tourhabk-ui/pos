/**
 * Ряд чипов «Коротко» — сплошные токены, без рамки-карточки в карточке
 * и без стекла (PR 2, язык Ведара §3).
 */
import { shortChipsFor, type ShortChipSource } from './place-short-chips';

export default function PlaceShortChips(props: ShortChipSource) {
  const chips = shortChipsFor(props);
  if (chips.length === 0) return null;
  return (
    <div>
      <h2 className="text-xs font-semibold text-[var(--text-secondary)]">Коротко</h2>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <li
            key={c.key}
            className="rounded-full bg-[var(--bg-hover)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]"
          >
            {c.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
