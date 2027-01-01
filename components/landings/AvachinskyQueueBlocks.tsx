/**
 * №70 очереди SEO-GEO: таблица «Способ добраться / Условия» и список
 * «Что сделать перед выходом?» на /voshozhdenie-na-avachinskij-vulkan.
 */
import Link from 'next/link';
import { FootnoteRef } from '@/components/articles/FootnoteRef';
import '@/components/seo-queue/eskiz-queue.css';

const WAYS = [
  { way: 'Внедорожник высокой проходимости', cond: 'Последние ~17 км — по сухому руслу Сухой речки с камнями, песком и промоинами. Обычная легковая машина здесь не пройдёт.', refs: [1, 2] },
  { way: 'Однодневный тур с гидом', cond: 'Трансфер на подготовленной машине из города и обратно входит в программу.', refs: [2] },
  { way: 'Зимой: снегоходы и вездеходы', cond: 'До Авачинского перевала и скалы Верблюд. Это не пешее восхождение: пеший подъём с гидом — 1 июля — 30 сентября.', refs: [2, 5] },
];

export function AvachinskyWaysTable() {
  return (
    <div className="esk" data-eskiz="70a">
      <h3 id="sposoby-dobratsya" className="esk-h3">Способы добраться и условия</h3>
      <table className="esk-ways">
        <thead>
          <tr><th scope="col">Способ добраться</th><th scope="col">Условия</th></tr>
        </thead>
        <tbody>
          {WAYS.map((w) => (
            <tr key={w.way}>
              <th scope="row">{w.way}</th>
              <td>{w.cond}{w.refs.map((n) => <FootnoteRef key={n} n={n} />)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AvachinskyBeforeLeaving() {
  return (
    <section className="esk" data-eskiz="70b" aria-labelledby="chto-sdelat-pered-vyhodom">
      <h2 id="chto-sdelat-pered-vyhodom" className="ds-h2 pt-4" style={{ fontFamily: 'var(--font-playfair)' }}>Что сделать перед выходом?</h2>
      <ol className="esk-steps">
        <li>
          <a href="#nuzhno-li-razreshenie">Оформить разрешение парка</a>
          <span> — маршрут на вершину в природном парке «Налычево» требует разрешения.</span>
        </li>
        <li>
          <a href="#nuzhno-li-registrirovatsya-v-mchs">Зарегистрироваться в МЧС</a>
          <span> — не позднее чем за 10 рабочих дней до выхода.</span>
        </li>
        <li>
          <span className="esk-step-text">Проверить перед выходом:</span>
          <span className="esk-step-links">
            <Link href="/svodka">Сводка дня</Link>
            <Link href="/weather/avachinsky">Погода на Авачинском</Link>
          </span>
        </li>
      </ol>
    </section>
  );
}
