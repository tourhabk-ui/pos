/**
 * №17 очереди SEO-GEO: «Какой зимний месяц выбрать?» и «Что надеть на Камчатке зимой?»
 * на /articles/zima. Температуры — из таблицы этой же статьи, занятия — из
 * таблицы /kogda-ehat-na-kamchatku, одежда — из /chto-vzyat-s-soboj-na-kamchatku.
 */
import Link from 'next/link';
import '@/components/seo-queue/eskiz-queue.css';

const MONTHS = [
  { name: 'Декабрь', pk: '−5,0 °C', esso: '−16,2 °C', act: 'горнолыжные базы, снегоходы, упряжки, подлёдная рыбалка', href: '/kamchatka-v-dekabre', link: 'Камчатка в декабре →' },
  { name: 'Январь', pk: '−6,5 °C', esso: '−18,3 °C', act: 'горнолыжные базы, снегоходы, собачьи упряжки, подлёдная рыбалка, серфинг', href: '/kamchatka-v-yanvare', link: 'Камчатка в январе →' },
  { name: 'Февраль', pk: '−6,1 °C', esso: '−15,9 °C', act: 'фрирайд, парапланы, зимние морские прогулки', href: '/kamchatka-v-fevrale', link: 'Камчатка в феврале →' },
  { name: 'Март', pk: '−3,4 °C', esso: '−11,1 °C', act: 'продолжается сезон фрирайда', href: '/kamchatka-v-marte', link: 'Камчатка в марте →' },
];

export function WinterMonthCards() {
  return (
    <section className="esk" data-eskiz="17a" aria-labelledby="kakoj-zimnij-mesyac-vybrat">
      <h2 id="kakoj-zimnij-mesyac-vybrat" className="ds-h2 pt-4" style={{ fontFamily: 'var(--font-playfair)' }}>Какой зимний месяц выбрать?</h2>
      <p className="esk-note" style={{ marginTop: 4 }}>Средние многолетние температуры, не прогноз: Петропавловск-Камчатский и Эссо.</p>
      <ul className="esk-grid cols-4">
        {MONTHS.map((m) => (
          <li key={m.href} className="esk-card" data-winter-month="">
            <h3>{m.name}</h3>
            <dl className="esk-dl esk-temp">
              <div><dt>Петропавловск</dt><dd>{m.pk}</dd></div>
              <div><dt>Эссо</dt><dd>{m.esso}</dd></div>
            </dl>
            <p className="esk-act"><span className="esk-lbl">Чем заняться:</span> {m.act}</p>
            <Link className="esk-more" href={m.href}>{m.link}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WinterClothesList() {
  return (
    <section className="esk" data-eskiz="17b" aria-labelledby="chto-nadet-zimoj">
      <h2 id="chto-nadet-zimoj" className="ds-h2 pt-4" style={{ fontFamily: 'var(--font-playfair)' }}>Что надеть на Камчатке зимой?</h2>
      <p style={{ margin: '8px 0 0' }}>Настоящая зимняя экипировка, а не городская куртка:</p>
      <ul className="esk-clothes">
        <li>непродуваемая одежда</li>
        <li>термобельё</li>
        <li>тёплая обувь</li>
        <li>шапка и перчатки</li>
      </ul>
      <p style={{ margin: '4px 0 0' }}>
        <Link className="esk-link" href="/chto-vzyat-s-soboj-na-kamchatku#chto-vzyat-zimoj">Что взять зимой — полный список →</Link>
      </p>
    </section>
  );
}
