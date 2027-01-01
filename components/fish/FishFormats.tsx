/**
 * №68 очереди SEO-GEO: «Три формата рыбалки» под блоком «На сегодня» на /fish.
 */
import '@/components/seo-queue/eskiz-queue.css';

const FORMATS = [
  { title: 'Река', text: 'Быстрая — на машине, около 160 км от Петропавловска-Камчатского. Лососей ловят летом и осенью по путёвке.', href: '#gde-lovit', link: 'Где ловить на реках →' },
  { title: 'Море', text: 'Катер выходит из Авачинской бухты в залив.', href: '#kak-dobratsya', link: 'Как добраться до мест рыбалки →' },
  { title: 'Подлёдный лов', text: 'С декабря по апрель — подлёдный лов на озёрах, реках и в бухтах.', href: '#koryushka-podledka', link: 'Корюшка и подлёдный лов →' },
];

export function FishFormats() {
  return (
    <section className="esk fish-formats" data-eskiz="68" aria-labelledby="formaty-rybalki">
      <h2 id="formaty-rybalki" className="ds-h2">Три формата рыбалки</h2>
      <ul className="esk-grid cols-3">
        {FORMATS.map((f) => (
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
