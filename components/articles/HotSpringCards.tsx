/**
 * №15 очереди SEO-GEO: карточки горячих источников вместо списка
 * в разделе «Какие горячие источники Камчатки выбрать?» статьи /articles/goryachie-istochniki.
 * Серверный компонент: карточки есть в исходном HTML.
 */
import Link from 'next/link';
import { FootnoteRef } from '@/components/articles/FootnoteRef';
import { HOT_SPRINGS } from '@/lib/seo/eskiz-blocks';
import '@/components/seo-queue/eskiz-queue.css';

type Field = { text: string; refs?: number[] };

function Value({ field }: { field: Field | null }) {
  if (!field) return <dd className="esk-none">—</dd>;
  return (
    <dd>
      {field.text}
      {field.refs?.map((n) => <FootnoteRef key={n} n={n} />)}
    </dd>
  );
}

export function HotSpringCards() {
  return (
    <div className="esk" data-eskiz="15">
      <p style={{ margin: 0 }}>
        <Link className="esk-link" href="/collections/goryachie-istochniki">Все места подборки «Горячие источники» →</Link>
      </p>
      <ul className="esk-grid cols-2" data-springs-cards="">
        {HOT_SPRINGS.map((s) => (
          <li key={s.href} className="esk-card" data-spring-card="">
            <h3><Link href={s.href}>{s.name}</Link></h3>
            <dl className="esk-dl">
              <div><dt>По прямой от города</dt><Value field={s.distance} /></div>
              <div><dt>Купание</dt><Value field={s.bathing} /></div>
              <div><dt>Как добраться</dt><Value field={s.access} /></div>
            </dl>
            <Link className="esk-more" href={s.href}>Карточка места и карта →</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
