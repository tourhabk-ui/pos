import Link from 'next/link';
import { FISH_SPECIES, getActiveSpecies, type FishSpecies } from '@/lib/fish-species';
import { FishThumb } from '@/components/fish/FishThumb';

function kamchatkaMonth(): number {
  const stamp = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kamchatka' });
  return new Date(stamp).getMonth() + 1;
}

function orderedSpecies(month: number): FishSpecies[] {
  const nowIds = new Set(getActiveSpecies(month).map((s) => s.id));
  const now = FISH_SPECIES.filter((s) => nowIds.has(s.id));
  const rest = FISH_SPECIES.filter((s) => !nowIds.has(s.id));
  return [...now, ...rest];
}

export function FishSpeciesRows() {
  const month = kamchatkaMonth();
  const list = orderedSpecies(month);
  return (
    <div className="fish-sp">
      {list.map((species) => (
        <Link key={species.id} href={`/fish/${species.id}`} className="fish-sp-row">
          <FishThumb species={species} className="fish-th" />
          <div className="fish-sp-nm">
            <h3>{species.name}</h3>
            <i>{species.nameLatin}</i>
          </div>
          <p className="fish-sp-sd">{species.shortDesc}</p>
          <div className="fish-sp-se" style={{ ['--fish-c' as string]: species.color }}>
            <span>
              {species.season} · {species.recordKg}
            </span>
            <span className="fish-bar" aria-hidden="true">
              {Array.from({ length: 12 }, (_, i) => {
                const m = i + 1;
                const on = species.seasonMonths.includes(m);
                return (
                  <i
                    key={m}
                    className={[on ? 'on' : '', m === month ? 'cur' : ''].filter(Boolean).join(' ')}
                  />
                );
              })}
            </span>
          </div>
        </Link>
      ))}
    </div>
  );
}
