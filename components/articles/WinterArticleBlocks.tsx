/**
 * №17 очереди SEO-GEO: «Какой зимний месяц выбрать?» и «Что надеть на Камчатке зимой?»
 * на /articles/zima. Температуры — из таблицы этой же статьи, занятия — из
 * таблицы /kogda-ehat-na-kamchatku, одежда — из /chto-vzyat-s-soboj-na-kamchatku.
 */
import Link from 'next/link';
import { WINTER_CLOTHES, WINTER_MONTHS } from '@/lib/seo/eskiz-blocks';
import '@/components/seo-queue/eskiz-queue.css';

export function WinterMonthCards() {
  return (
    <section className="esk" data-eskiz="17a" aria-labelledby="kakoj-zimnij-mesyac-vybrat">
      <h2 id="kakoj-zimnij-mesyac-vybrat" className="ds-h2 pt-4" style={{ fontFamily: 'var(--font-playfair)' }}>Какой зимний месяц выбрать?</h2>
      <p className="esk-note" style={{ marginTop: 4 }}>Средние многолетние температуры, не прогноз: Петропавловск-Камчатский и Эссо.</p>
      <ul className="esk-grid cols-4">
        {WINTER_MONTHS.map((m) => (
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
        {WINTER_CLOTHES.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p style={{ margin: '4px 0 0' }}>
        <Link className="esk-link" href="/chto-vzyat-s-soboj-na-kamchatku#chto-vzyat-zimoj">Что взять зимой — полный список →</Link>
      </p>
    </section>
  );
}
