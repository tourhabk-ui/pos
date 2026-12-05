/** Силуэты видов: фото с автором в справочнике нет (PHOTOS.md). */
import type { FishSpecies } from '@/lib/fish-species';

type Kind = 'fish' | 'flat' | 'crab';

function kindOf(id: string): Kind {
  if (id === 'paltus') return 'flat';
  if (id === 'krab') return 'crab';
  return 'fish';
}

export function FishThumb({
  species,
  size = 30,
  className,
}: {
  species: Pick<FishSpecies, 'id' | 'color' | 'name'>;
  size?: number;
  className?: string;
}) {
  const kind = kindOf(species.id);
  const c = species.color;
  return (
    <span
      className={className}
      style={{ background: `${c}18`, ['--c' as string]: c }}
      aria-hidden="true"
    >
      {kind === 'flat' ? (
        <svg viewBox="0 0 48 48" width={size} height={size} fill={c}>
          <path d="M3 24c8-11 30-13 42 0-12 13-34 11-42 0z" />
          <path d="M40 24l6-7v14z" />
          <circle cx="13" cy="21" r="1.6" fill="#fff" />
          <circle cx="18" cy="20" r="1.6" fill="#fff" />
        </svg>
      ) : kind === 'crab' ? (
        <svg viewBox="0 0 48 48" width={size} height={size} fill={c}>
          <ellipse cx="24" cy="28" rx="11" ry="8" />
          <path d="M13 24l-7-8 4-2 6 6zM35 24l7-8-4-2-6 6z" />
          <path
            d="M14 33l-6 5M18 36l-3 6M34 33l6 5M30 36l3 6"
            stroke={c}
            strokeWidth="2.4"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 48 48" width={size} height={size} fill={c}>
          <path d="M5 24c6-9 17-12 27-6l9-7v26l-9-7c-10 6-21 3-27-6z" />
          <circle cx="14" cy="22" r="1.8" fill="#fff" />
        </svg>
      )}
    </span>
  );
}
