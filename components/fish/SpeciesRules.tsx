import React from 'react';
import Link from 'next/link';
import type { FishSpecies } from '@/lib/fish-species';

/**
 * «Путёвка и правила» на странице вида (не лососи).
 * Если у вида записаны проверенные правила/запреты (rulesInfo) — выводит их со
 * ссылками на источники; иначе честную пометку «данных нет» и ссылку на /fish#putevka.
 */
export function SpeciesRules({ species }: { species: Pick<FishSpecies, 'id' | 'name' | 'rulesInfo'> }) {
  return (
    <section aria-labelledby={`rules-${species.id}`} className="fish-now" data-species-rules="">
      <h2 id={`rules-${species.id}`} style={{ fontFamily: 'var(--font-playfair)' }}>Путёвка и правила</h2>
      {species.rulesInfo ? (
        <>
          {species.rulesInfo.paragraphs.map((p) => (
            <p key={p} className="fish-now-row" style={{ display: 'block' }}>{p}</p>
          ))}
          {species.rulesInfo.sources && species.rulesInfo.sources.length > 0 && (
            <p className="fish-src mt-2">
              Источники:{' '}
              {species.rulesInfo.sources.map((src, i) => (
                <React.Fragment key={src.url}>
                  {i > 0 && ', '}
                  <a href={src.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--accent)]">
                    {src.title}
                  </a>
                </React.Fragment>
              ))}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="fish-now-row" style={{ display: 'block' }}>
            Для вида «{species.name}» в данных сайта правил нет — уточняйте у гида или в Северо-Восточном территориальном управлении Росрыболовства.
          </p>
          <p className="fish-now-row" style={{ display: 'block' }}>
            Путёвка нужна для шести видов лосося: чавычи, нерки, кеты, кижуча, симы и горбуши.
          </p>
        </>
      )}
      <div className="fish-now-actions" style={{ gridTemplateColumns: '1fr' }}>
        <Link className="fish-btn fish-btn-sec" href="/fish#putevka">Путёвка и правила на странице «Рыбалка на Камчатке»</Link>
      </div>
    </section>
  );
}
