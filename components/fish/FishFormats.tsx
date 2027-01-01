/**
 * №68 очереди SEO-GEO: «Три формата рыбалки» под блоком «На сегодня» на /fish.
 */
import { FISH_FORMATS } from '@/lib/seo/eskiz-blocks';
import '@/components/seo-queue/eskiz-queue.css';

export function FishFormats() {
  return (
    <section className="esk fish-formats" data-eskiz="68" aria-labelledby="formaty-rybalki">
      <h2 id="formaty-rybalki" className="ds-h2">Три формата рыбалки</h2>
      <ul className="esk-grid cols-3">
        {FISH_FORMATS.map((f) => (
          <li key={f.title} className="esk-card">
            <h3>{f.title}</h3>
            <p>{f.text}</p>
            <a className="esk-more" href={f.href}>{f.link}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
