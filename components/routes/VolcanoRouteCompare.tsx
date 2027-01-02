import Link from 'next/link';
import './volcano-route-compare.css';

/**
 * Три маршрута к вулкану под каталогом /routes (макет Эскиза 01.01).
 * Где в паспорте нет числа — «—». Гид не выдумывается: в паспорте его нет.
 */
const GUIDE = 'В паспорте обязательный гид не указан';

const ROWS = [
  {
    href: '/routes/vulkan-gorelyy-3d0e808c',
    name: 'Вулкан Горелый',
    level: 'Средний',
    gain: '+723 м',
    time: '4–7 ч на маршрут',
    guide: GUIDE,
  },
  {
    href: '/routes/voshozhdenie-na-avachinskij-vulkan',
    name: 'Восхождение на Авачинский вулкан',
    level: 'Средний',
    gain: '+1\u00A0859 м',
    time: '10–15 ч на пеший маршрут, из них 6–8 ч подъём; в каталоге — 12,5 ч',
    guide: GUIDE,
  },
  {
    href: '/routes/visitkamchatka-tolbachik',
    name: 'Восхождение на Плоский Толбачик',
    level: '—',
    gain: '—',
    time: '2 дня и ещё 2 дня на дорогу до парка и обратно',
    guide: GUIDE,
  },
] as const;

const PAIRS = [
  ['Уровень', 'level'],
  ['Набор высоты', 'gain'],
  ['Время', 'time'],
  ['Гид', 'guide'],
] as const;

export function VolcanoRouteCompare() {
  return (
    <section className="volcano-compare" aria-labelledby="volcano-compare-title" data-volcano-route-compare="">
      <h2 id="volcano-compare-title">Как выбрать маршрут к вулкану</h2>
      <table className="volcano-compare-table">
        <thead>
          <tr>
            <th scope="col">Маршрут</th>
            <th scope="col">Уровень</th>
            <th scope="col">Набор высоты</th>
            <th scope="col">Время</th>
            <th scope="col">Гид</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row.href}>
              <th scope="row">
                <Link href={row.href}>{row.name}</Link>
              </th>
              <td>{row.level}</td>
              <td>{row.gain}</td>
              <td>{row.time}</td>
              <td>{row.guide}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="volcano-compare-cards">
        {ROWS.map((row) => (
          <article key={row.href}>
            <h3>{row.name}</h3>
            <dl>
              {PAIRS.map(([label, key]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{row[key]}</dd>
                </div>
              ))}
            </dl>
            <Link href={row.href}>Открыть маршрут</Link>
          </article>
        ))}
      </div>
    </section>
  );
}
