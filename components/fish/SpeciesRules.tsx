import Link from 'next/link';
import type { FishSpecies } from '@/lib/fish-species';

/**
 * «Путёвка и правила» на странице вида без своих правил в данных (не лососи).
 * Только честная пометка «данных нет» и то, что уже написано на /fish#putevka;
 * ничего не выдумано. Лососям — по-прежнему OfficialSeasonNote в шапке.
 */
export function SpeciesRules({ species }: { species: Pick<FishSpecies, 'id' | 'name'> }) {
  return (
    <section aria-labelledby={`rules-${species.id}`} className="fish-now" data-species-rules="">
      <h2 id={`rules-${species.id}`} style={{ fontFamily: 'var(--font-playfair)' }}>Путёвка и правила</h2>
      <p className="fish-now-row" style={{ display: 'block' }}>
        Для вида «{species.name}» в данных сайта правил нет — уточняйте у гида или в Северо-Восточном территориальном управлении Росрыболовства.
      </p>
      <p className="fish-now-row" style={{ display: 'block' }}>
        Путёвка нужна для шести видов лосося: чавычи, нерки, кеты, кижуча, симы и горбуши.
      </p>
      <div className="fish-now-actions" style={{ gridTemplateColumns: '1fr' }}>
        <Link className="fish-btn fish-btn-sec" href="/fish#putevka">Путёвка и правила на странице «Рыбалка на Камчатке»</Link>
      </div>
    </section>
  );
}
