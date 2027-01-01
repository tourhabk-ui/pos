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
 *
 * Вёрстка v2 (Эскиз, «да» владельца 05.12): три крупные цифры, одна фраза
 * про облака и осадки, источник снаружи details, янтарная плашка только
 * если сводка сама называет угрозу. Прогноз и «рейсам не мешает» не пишем.
 */
import { kamchatkaClock } from '@/lib/flights/pkc-board';
import {
  metarTempKpi, metarWindKpi, metarVisibilityKpi, metarSkyPhrase, metarThreatWords,
  metarPressureWords, metarDewWords, METAR_STALE_MIN, type Metar, type MetarRead,
} from '@/lib/flights/metar';

export const METAR_ATTRIBUTION =
  'Наблюдение метеостанции аэропорта Елизово (Росгидромет), получено через NOAA Aviation Weather Center. Не для планирования полётов.';

export const METAR_SOURCE_SHORT = 'Метеостанция Елизово (Росгидромет)';

function whenLabel(metar: Metar, stale: boolean, refreshFailed?: boolean): string {
  const at = kamchatkaClock(metar.observedAt as string);
  if (refreshFailed) return `${at.time} ${at.date} по Камчатке`;
  if (stale) return `${at.time} ${at.date} по Камчатке — старше ${METAR_STALE_MIN} минут, новой нет.`;
  return `${at.time} по Камчатке`;
}

function OkWeather({ read }: { read: Extract<MetarRead, { kind: 'ok' }> }) {
  const { metar } = read;
  const temp = metarTempKpi(metar);
  const wind = metarWindKpi(metar);
  const vis = metarVisibilityKpi(metar);
  const sky = metarSkyPhrase(metar);
  const threats = metarThreatWords(metar);
  const pressure = metarPressureWords(metar);
  const dew = metarDewWords(metar);
  const extra = [
    pressure ? `Давление ${pressure}.` : '',
    dew ? `Точка росы ${dew}.` : '',
  ].filter(Boolean).join(' ');

  return (
    <>
      <div className="wx-grid">
        <div className="wx-head">
          <div className="wx-top">
            <h2>Погода в аэропорту</h2>
            <p className="wx-when">{whenLabel(metar, read.stale, read.refreshFailed)}</p>
          </div>
          {threats.length > 0 && (
            <p className="wx-verdict">{threats.join('; ')}</p>
          )}
        </div>
        <ul className="wx-kpis">
          {temp && <li><b>{temp}</b><span>температура</span></li>}
          {wind && <li><b>{wind}</b><span>ветер</span></li>}
          {vis && <li><b>{vis}</b><span>видимость</span></li>}
        </ul>
        <div className="wx-side">
          {sky && <p className="wx-sky">{sky}</p>}
          <div className="wx-foot">
            <p className="wx-src">{METAR_SOURCE_SHORT}</p>
            <details>
              <summary>Сводка как есть</summary>
              <code>{metar.raw}</code>
              {extra ? <p>{extra}</p> : null}
              <p>{METAR_ATTRIBUTION}</p>
            </details>
          </div>
        </div>
      </div>
      {read.refreshFailed && (
        <p className="wx-old" role="status">
          {(() => {
            const at = kamchatkaClock(metar.observedAt as string);
            return `Сводка за ${at.time} ${at.date} по Камчатке не обновилась. Показана последняя полученная сводка.`;
          })()}
        </p>
      )}
    </>
  );
}

/** Место блока, пока сводка в пути: высота та же, табло под ним не прыгает. */
export function AirportWeatherLoading() {
  return (
    <section className="wx wx-loading" aria-label="Погода в аэропорту" aria-busy="true">
      <div className="wx-top">
        <h2>Погода в аэропорту</h2>
      </div>
      <p className="wx-when">Загружаем сводку погоды…</p>
    </section>
  );
}

export function AirportWeather({ read }: { read: MetarRead }) {
  return (
    <section className="wx" aria-label="Погода в аэропорту">
      {read.kind === 'ok' ? (
        <OkWeather read={read} />
      ) : (
        <>
          <div className="wx-top">
            <h2>Погода в аэропорту</h2>
          </div>
          <p className="wx-when">
            {read.kind === 'none'
              ? (read.tooOld ? 'Данных о погоде сейчас нет.' : 'За три часа сводок погоды аэродрома нет.')
              : `Сводка погоды аэропорта не загрузилась: ${read.reason}.`}
          </p>
          <p className="wx-src">{METAR_ATTRIBUTION}</p>
        </>
      )}
    </section>
  );
}
