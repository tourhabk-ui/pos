/**
 * №15 очереди SEO-GEO: карточки горячих источников вместо списка
 * в разделе «Какие горячие источники Камчатки выбрать?» статьи /articles/goryachie-istochniki.
 * Серверный компонент: карточки есть в исходном HTML.
 */
import Link from 'next/link';
import { FootnoteRef } from '@/components/articles/FootnoteRef';
import '@/components/seo-queue/eskiz-queue.css';

type Field = { text: string; refs?: number[] };

const SPRINGS: Array<{
  name: string;
  href: string;
  distance: Field;
  bathing: Field | null;
  access: Field | null;
}> = [
  {
    name: 'Паратунская зона отдыха',
    href: '/places/paratunskaya-zona-otdyha',
    distance: { text: '27 км к западу', refs: [6] },
    bathing: { text: 'Курортное село с лечебными термальными водами; бассейны под открытым небом', refs: [7] },
    access: { text: 'Около 50 минут на машине от Петропавловска-Камчатского' },
  },
  {
    name: 'Зеленовские озерки',
    href: '/places/zelenovskie-ozerki',
    distance: { text: '37 км к северо-западу', refs: [9] },
    bathing: { text: 'Ванны и бассейн, за вход платят', refs: [1, 12] },
    access: null,
  },
  {
    name: 'Карымшинские источники',
    href: '/places/karymshinskie-istochniki',
    distance: { text: '43 км к юго-западу', refs: [5] },
    bathing: { text: 'Вода до 76 °C; лёгкий маршрут 6,3 км', refs: [22, 5] },
    access: null,
  },
  {
    name: 'Дикие озерки («ЭмЖо»)',
    href: '/places/dikie-ozerki',
    distance: { text: '34 км к северо-западу' },
    bathing: { text: 'Вода 38–42 °C, обустройство самодельное', refs: [1] },
    access: { text: 'Летом — грунтовка от Кеткино, после дождей только с высоким клиренсом; зимой — пешком 2–2,5 км от СНТ «Малинка»', refs: [1] },
  },
  {
    name: 'Налычевские термальные источники',
    href: '/places/nalychevskie-termalnye-istochniki',
    distance: { text: '56 км к северу' },
    bathing: { text: 'Купальни; посещение по разрешению парка', refs: [2] },
    access: { text: 'Сквозной дороги до кордона нет: проезд до горы Кабан в 1,5 км от кордона, дальше — через болото и реки', refs: [13] },
  },
  {
    name: 'Дачные горячие источники',
    href: '/places/dachnye-goryachie-istochniki',
    distance: { text: '62 км к юго-западу', refs: [14] },
    bathing: { text: 'Активное фумарольное поле, «Малая Долина гейзеров»', refs: [4] },
    access: null,
  },
  {
    name: 'Малкинские горячие источники',
    href: '/places/malkinskie-goryachie-istochniki',
    distance: { text: '82 км к северо-западу', refs: [3] },
    bathing: { text: 'Купаться можно: санаторий-профилакторий и купели у реки', refs: [3] },
    access: null,
  },
  {
    name: 'Эссовские горячие источники',
    href: '/places/essovskie-goryachie-istochniki',
    distance: { text: '324 км к северу', refs: [19] },
    bathing: null,
    access: null,
  },
];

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
        {SPRINGS.map((s) => (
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
