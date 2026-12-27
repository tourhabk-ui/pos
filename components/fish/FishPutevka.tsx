import Link from 'next/link';
import { FISH_SECTIONS } from '@/lib/seo/fish-page';
import { linkedText } from '@/components/fish/linked-text';

const RULES = [
  {
    title: 'Лосось на участке — по путёвке',
    text: 'Чавыча, нерка, кета, кижуч, сима, горбуша. С собой — путёвка и документ, удостоверяющий личность. Участков в крае 128.',
  },
  {
    title: 'Суточная норма',
    text: 'чавыча — 1, кета — 10, нерка — 5, кижуч — 5, сима — 3, горбуша — 20. Сколько можно взять по вашей путёвке, указано в ней самой.',
  },
  {
    title: 'Корюшка вне участков — без путёвки',
    text: 'Нужно соблюдать суточную норму и правила снастей.',
  },
] as const;

export function FishPutevka() {
  const section = FISH_SECTIONS.find((s) => s.id === 'putevka');
  if (!section) return null;
  return (
    <section className="mt-6" id="putevka" aria-labelledby="h-put">
      <h2 id="h-put" className="ds-h2 mb-3" style={{ fontFamily: 'var(--font-playfair)', fontSize: 18 }}>
        {section.heading}
      </h2>
      <div className="ds-card p-4">
        <ul className="fish-rules">
          {RULES.map((r) => (
            <li key={r.title}>
              <b>{r.title}</b>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
        <Link href="/putevka-na-rybalku-gosuslugi41" className="ds-btn ds-btn-secondary mt-3" data-fish-putevka-link="">
          Как оформить и закрыть путёвку через Госуслуги41
        </Link>
        <details className="fish-mini mt-2">
          <summary>Полные правила и суточная норма</summary>
          <div className="pt-2 space-y-3">
            {section.paragraphs.map((p) => (
              <p key={p.slice(0, 48)} className="text-[var(--text-secondary)] leading-relaxed max-w-2xl">
                {linkedText(p)}
              </p>
            ))}
          </div>
        </details>
      </div>
    </section>
  );
}
