/**
 * «Погода в аэропорту» на табло /flights — сводка METAR аэродрома Елизово
 * словами (lib/flights/metar).
 *
 * Табло причину задержки не называет; погода у полосы её чаще всего и
 * объясняет. Блок говорит, ЧЬЁ это наблюдение и откуда пришло, и что это не
 * данные для полётов. Сводки нет — так и сказано; старая сводка помечена
 * старой, а не выдана за «сейчас» (§4.0). При сбое загрузки показывается
 * последняя удачная сводка (не старше 3 часов) и строка «не обновилась»; старше — «данных о погоде сейчас нет».
 *
 * Стоит в DOM после «Задержки и отмены» и виден на всех вкладках
 * (визуально поднимается под вкладки через CSS order).
 */
import { kamchatkaClock } from '@/lib/flights/pkc-board';
import { metarBoardItems, METAR_STALE_MIN, type MetarRead } from '@/lib/flights/metar';

export const METAR_ATTRIBUTION =
  'Наблюдение метеостанции аэропорта Елизово (Росгидромет), получено через NOAA Aviation Weather Center. Не для планирования полётов.';

export function AirportWeather({ read }: { read: MetarRead }) {
  return (
    <section className="wx" aria-label="Погода в аэропорту">
      {read.kind === 'ok' ? (
        <>
          <div className="wx-main">
            <div className="wx-h">
              <h2>Погода в аэропорту</h2>
              <p className="wx-when">
                {(() => {
                  const at = kamchatkaClock(read.metar.observedAt as string);
                  return read.refreshFailed
                    ? `Сводка за ${at.time} ${at.date} по Камчатке`
                    : read.stale
                      ? `Сводка за ${at.time} ${at.date} по Камчатке — старше ${METAR_STALE_MIN} минут, новой нет.`
                      : `Сводка за ${at.time} по Камчатке.`;
                })()}
              </p>
            </div>
            <ul className="wx-list">
              {metarBoardItems(read.metar).map((item) => (
                <li key={item.label} className={item.wide ? 'wide' : undefined}>
                  <span>{item.label}</span>
                  <b>{item.value}</b>
                </li>
              ))}
            </ul>
          </div>
          {read.refreshFailed && (
            <p className="wx-old" role="status">
              {(() => {
                const at = kamchatkaClock(read.metar.observedAt as string);
                return `Сводка за ${at.time} ${at.date} по Камчатке не обновилась. Показана последняя полученная сводка.`;
              })()}
            </p>
          )}
          <details>
            <summary>Сводка как есть</summary>
            <code>{read.metar.raw}</code>
            <p>{METAR_ATTRIBUTION}</p>
          </details>
        </>
      ) : (
        <>
          <div className="wx-main">
            <div className="wx-h">
              <h2>Погода в аэропорту</h2>
            </div>
          </div>
          <p className="wx-when">
            {read.kind === 'none'
              ? (read.tooOld ? 'Данных о погоде сейчас нет.' : 'За три часа сводок погоды аэродрома нет.')
              : `Сводка погоды аэропорта не загрузилась: ${read.reason}.`}
          </p>
          <p className="wx-when">{METAR_ATTRIBUTION}</p>
        </>
      )}
    </section>
  );
}
