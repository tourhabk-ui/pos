/**
 * Табло аэропорта Елизово на Ведаре (/flights) — данные lib/flights/pkc-board.
 *
 * Вёрстка v2 (Эскиз, «да» владельца 04.12): светлое табло, фон из заранее
 * размытого фото терминала. Красного у статусов нет. Общую шапку и SOS
 * эта страница не рисует — их даёт layout.
 *
 * Наверху — то, ради чего сюда приходят: задержанные и отменённые рейсы.
 * Ниже — весь прочитанный вылет и прилёт. Время — камчатское, как на табло;
 * «позже на …» считается из расписания и ожидаемого времени табло.
 *
 * Табло не прочиталось — так и сказано, со ссылкой на табло аэропорта и
 * телефоном справочной: «задержек нет» по непрочитанному табло — враньё.
 * Причину задержки табло не называет, и страница её не придумывает.
 *
 * Серверный компонент без состояния: проверяется рендером
 * (tests/unit/flight-board.test.tsx).
 */
import {
  heldWords, kamchatkaClock, kamchatkaStamp, lateWords, isDisrupted, isBoardStale,
  flightNumbersLabel, flightSearchText, statusBadge, expectedDelayNote,
  flightsCountLabel, delayedCountLabel, codesharePartner, dedupeCodeshareFlights,
  PKC_BOARD_URL, PKC_INFO_PHONE, BOARD_STALE_MIN,
  type BoardFlight, type BoardRead, type PkcBoard,
} from '@/lib/flights/pkc-board';
import type { MetarRead } from '@/lib/flights/metar';
import { AirportWeather } from '@/components/flights/AirportWeather';
import { FlightBoardSearch } from '@/components/flights/FlightBoardSearch';
import { FlightBoardStale } from '@/components/flights/FlightBoardStale';
import { FlightGate } from '@/components/flights/FlightGate';
import { FlightPinButton, FlightPinHint, FlightPinSync } from '@/components/flights/FlightPin';
import { FlightTickets } from '@/components/flights/FlightTickets';
import { gateEligible } from '@/lib/flights/pkc-gate';
import { flightPinId } from '@/lib/flights/flight-pin';
import Link from 'next/link';
import { airportBusNumbersLabel } from '@/lib/transport/airport-buses';
import {
  FLIGHTS_ABOUT_SOURCES, FLIGHTS_ABOUT_TITLE, FLIGHTS_AIRPORT_ICAO, FLIGHTS_AIRPORT_IATA, FLIGHTS_AIRPORT_KM_TO_CITY,
} from '@/lib/seo/flights-about';
import './flights-board.css';

function AboutBoard() {
  return (
    <section className="about" aria-label={FLIGHTS_ABOUT_TITLE} data-flights-about>
      <h2>{FLIGHTS_ABOUT_TITLE}</h2>
      <p>
        Международный аэропорт Елизово обслуживает Петропавловск-Камчатский. Он стоит в городе Елизово
        Камчатского края, примерно в {FLIGHTS_AIRPORT_KM_TO_CITY} км от Петропавловска. Коды аэропорта —{' '}
        {FLIGHTS_AIRPORT_IATA} (ИАТА) и {FLIGHTS_AIRPORT_ICAO} (ИКАО); по второму подписаны сводки погоды
        аэродрома (METAR).
      </p>
      <p>
        Время на табло камчатское, UTC+12: на 9 часов впереди Москвы
        {' '}(<Link href="/raznica-vo-vremeni-kamchatka-moskva">как это считать</Link>).
        Пометка «позже на …» у рейса считается из расписания и ожидаемого времени, которые отдаёт табло.
      </p>
      <p>
        Табло показывает рейсы, которые аэропорт выводит на свой сайт сейчас, а уже вылетевшие он скрывает.
        Если список пуст, это значит только одно: на табло рейсов сейчас нет. Расписание на другие дни — у
        авиакомпании или в справочной аэропорта.
      </p>
      <p>
        Причину задержки табло не называет. Сводка о погоде у полосы показывает, что там сейчас, но объясняет
        задержку авиакомпания. Если после рейса вы едете в горы, посмотрите{' '}
        <Link href="/weather">прогноз погоды по краю</Link> и{' '}
        <Link href="/safety">обстановку: вулканы и штормовые предупреждения</Link>.
      </p>
      <p className="src">
        Источники:{' '}
        {FLIGHTS_ABOUT_SOURCES.map((s, i) => (
          <span key={s.href}>
            {i > 0 ? '; ' : ''}
            <a href={s.href} rel="noopener noreferrer" target="_blank">{s.label}</a>
          </span>
        ))}.
      </p>
    </section>
  );
}

function StatusChip({ f }: { f: BoardFlight }) {
  const badge = statusBadge(f);
  const label = f.status || 'статус не указан';
  return <span className={`bd ${badge}`}>{label}</span>;
}

function FlightRow({ f, withDirection, now, pinOrder }: { f: BoardFlight; withDirection?: boolean; now: Date; pinOrder: number }) {
  const sched = kamchatkaClock(f.scheduledAt);
  const exp = f.expectedAt ? kamchatkaClock(f.expectedAt) : null;
  const late = f.lateMinutes !== null && f.lateMinutes >= 15 ? f.lateMinutes : null;
  const timesDiffer = exp !== null && (exp.time !== sched.time || exp.date !== sched.date);
  const strike = f.statusKind === 'cancelled' || late !== null || timesDiffer;
  // Ожидаемое время отличается от расписания (и рейс не отменён): оно главное, расписание рядом зачёркнуто.
  const shifted = exp !== null && timesDiffer && f.statusKind !== 'cancelled';
  const delayNote = expectedDelayNote(f);
  const partner = codesharePartner(f.note);
  const noteParts = [
    delayNote,
    f.note && !partner ? f.note : null,
  ].filter(Boolean) as string[];
  const isLate = f.statusKind === 'delayed' || late !== null;

  return (
    <tr
      className={isLate ? 'row late' : 'row'}
      data-flight={f.flight}
      data-f={flightSearchText(f)}
      data-pin-id={flightPinId(f)}
      data-pin-order={pinOrder}
    >
      {shifted ? (
        <td className="c-time shifted">
          <span className="vh">ожидается </span>
          <b className="tm exp">{exp.time}</b>{' '}
          <span className="d exp-d">{exp.date}</span>
          <span className="was">
            <span className="vh">по расписанию </span>
            <s>{sched.time}</s> {sched.date}
          </span>
        </td>
      ) : (
        <td className="c-time">
          <b className="tm">{strike ? <s>{sched.time}</s> : sched.time}</b>{' '}
          <span className="d">{sched.date}</span>
        </td>
      )}
      <td className="c-dest">
        <span className="city">{f.city}</span>
        {f.cityCode && <span className="code">{f.cityCode}</span>}
        {withDirection && <span className="dirtag">{f.direction === 'dep' ? 'вылет' : 'прилёт'}</span>}
      </td>
      <td className="c-flight">
        <span className="num">{flightNumbersLabel(f)}</span>
        {partner && f.note && <span className="cs">{f.note}</span>}
      </td>
      <td className="c-air">{f.airline}</td>
      <td className="c-status">
        <StatusChip f={f} />
        {late !== null && f.statusKind !== 'cancelled' && (
          <span className="sub amber">позже на {lateWords(late)}</span>
        )}
      </td>
      <td className="c-note">
        {noteParts.length > 0 ? noteParts.join('. ') : null}
        {gateEligible(f, now) && f.cardId ? <FlightGate cardId={f.cardId} /> : null}
      </td>
      <td className="c-pin">
        <FlightPinButton
          id={flightPinId(f)}
          flight={flightNumbersLabel(f)}
          city={f.city}
          time={sched.time}
        />
      </td>
    </tr>
  );
}

function FlightTable({
  flights, cityHeader, withDirection, empty, now,
}: {
  flights: BoardFlight[];
  cityHeader: string;
  withDirection?: boolean;
  empty: string;
  now: Date;
}) {
  return (
    <>
      {flights.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <p className="empty" data-search-empty />
      )}
      <table className="t">
        <thead>
          <tr>
            <th>Время</th>
            <th>{cityHeader}</th>
            <th>Рейс</th>
            <th>Авиакомпания</th>
            <th>Статус</th>
            <th>Примечание</th>
            <th className="th-pin">Мой рейс</th>
          </tr>
        </thead>
        <tbody>
          {flights.map((f, i) => (
            <FlightRow key={`${f.direction}-${f.flight}-${f.scheduledAt}-${f.city}`} f={f} withDirection={withDirection} now={now} pinOrder={i} />
          ))}
        </tbody>
      </table>
    </>
  );
}

function sideFlights(read: BoardRead): BoardFlight[] {
  if (read.kind !== 'ok') return [];
  // Задержанные и отменённые — только во вкладке «Задержки»; здесь обычные рейсы.
  return dedupeCodeshareFlights(read.flights.filter((f) => !isDisrupted(f)));
}

function sideMessage(read: BoardRead, emptyOk: string): string {
  if (read.kind === 'failed') {
    return `Табло не загрузилось: ${read.reason}. Это не значит, что задержек нет.`;
  }
  return emptyOk;
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function PlaneIcon({ landing }: { landing?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: landing ? 'rotate(45deg)' : 'rotate(-45deg)' }}>
      <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.2.2c-.2.4-.1.8.2 1L9 11l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.7.5 1.1.3l.2-.1c.4-.2.6-.6.5-1.1z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.68 2.34a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.75.32 1.53.55 2.34.68A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

export function FlightBoardView({ board, metar, now: nowProp, toursHref }: {
  board: PkcBoard;
  metar?: MetarRead;
  now?: Date;
  /** Якорь блока туров под табло; нет туров — нет и ссылки. */
  toursHref?: string;
}) {
  const now = nowProp ?? new Date();
  const stamp = kamchatkaStamp(board.fetchedAt);
  const loaded = [board.departures, board.arrivals].filter((r): r is Extract<BoardRead, { kind: 'ok' }> => r.kind === 'ok');
  const disrupted = dedupeCodeshareFlights(loaded.flatMap((r) => r.flights).filter(isDisrupted));
  const delayedDep = disrupted.filter((f) => f.direction === 'dep').length;
  const delayedArr = disrupted.filter((f) => f.direction === 'arr').length;
  const allFailed = loaded.length === 0;
  const depCount = sideFlights(board.departures).length;
  const arrCount = sideFlights(board.arrivals).length;
  const alreadyStale = isBoardStale(board.fetchedAt);
  const held = heldWords(board);

  const staleBanner = (
    <p className="stale" role="status">
      Данные могли устареть: снимок табло сделан <time dateTime={stamp.datetime}>{stamp.label}</time> по Камчатке, прошло больше {BOARD_STALE_MIN} минут. Проверьте рейс у авиакомпании или в справочной.
    </p>
  );

  return (
    <div className="flights-board" data-board={allFailed ? 'failed' : 'ok'}>

      <header className="hero">
        <div className="hero-photo">
          <picture>
            <source
              media="(min-width: 900px)"
              type="image/webp"
              srcSet="/img/flights/flights-hero-1240.webp 1240w, /img/flights/flights-hero-1920.webp 1920w"
              sizes="100vw"
            />
            <source
              type="image/webp"
              srcSet="/img/flights/flights-hero-390.webp 390w, /img/flights/flights-hero-780.webp 780w"
              sizes="100vw"
            />
            <img
              className="bgph-img"
              alt=""
              aria-hidden="true"
              width={2800}
              height={2542}
              src="/img/flights/flights-hero-390.jpg"
              decoding="async"
              fetchPriority="high"
            />
          </picture>
          <div className="hero-scrim" aria-hidden="true" />
          <div className="in">
            <div className="onphoto">
              <div className="onphoto-text">
                <p className="kicker">Елизово (PKC), Петропавловск-Камчатский</p>
                <h1>Табло аэропорта Елизово</h1>
              </div>
              {/* Одна подпись, а не две через CSS (план Firecrawl 07.12, Эскиз):
                  обе лежали в DOM, и текст страницы читался «Обновить
                  страницуОбновить». Видно короткое «Обновить», полное — в
                  aria-label. */}
              <a className="btn" href="/flights" aria-label="Обновить страницу">
                <RefreshIcon />
                <span>Обновить</span>
              </a>
            </div>
          </div>
        </div>
        <div className="hero-under">
          <p className="meta-short">
            {allFailed ? (
              <>
                Табло спрошено <time dateTime={stamp.datetime}>{stamp.label}</time> (Камчатка) и не прочиталось.
              </>
            ) : (
              <>
                Снято <time dateTime={stamp.datetime}>{stamp.label}</time> (Камчатка).{held ? '' : ' Снимок до 3 минут.'}
              </>
            )}
          </p>
          <p className="lead-short">Табло вылета и прилёта Елизово, время камчатское.</p>
          <div className="snap">
            <p className="meta">
              {allFailed ? (
                <>
                  Табло аэропорта спрошено <time dateTime={stamp.datetime}>{stamp.label}</time> по Камчатке и не прочиталось.
                </>
              ) : (
                <>
                  По табло аэропорта Елизово, снято <time dateTime={stamp.datetime}>{stamp.label}</time> <span>(время камчатское, UTC+12)</span>.
                </>
              )}
            </p>
            {!held && <p className="cache">Снимок табло держится до 3 минут.</p>}
          </div>
          <p className="lead" data-lead-answer>
            Онлайн-табло вылета и прилёта аэропорта Елизово (Петропавловск-Камчатский, PKC). Рейсы, задержки и отмены — по табло аэропорта; время камчатское. Причину задержки табло не называет.
          </p>
        </div>
      </header>

      <div className="body">
        {held ? <p className="stale" role="status">{held} Проверьте рейс у авиакомпании или в справочной.</p>
          : alreadyStale ? staleBanner : <FlightBoardStale fetchedAt={board.fetchedAt}>{staleBanner}</FlightBoardStale>}

        {allFailed && (
          <section className="failed" role="status">
            <strong>Табло аэропорта сейчас не загрузилось</strong>
            <p>Это не значит, что задержек нет. Проверьте на сайте аэропорта или в справочной.</p>
          </section>
        )}

        <div className="board">
          <FlightPinHint />
          <FlightPinSync />
          {/* Якоря вкладок — внутри табло, а не над шапкой: /flights#departures
              прокручивает к вкладкам, а не к верху страницы (Эскиз 04.12). */}
          <i id="delays" className="tgt" aria-hidden="true" />
          <i id="departures" className="tgt" aria-hidden="true" />
          <i id="arrivals" className="tgt" aria-hidden="true" />
          <nav className="board-tabs" aria-label="Списки табло">
            <a href="#delays">
              <ClockIcon />
              <span>Задержки<small>{allFailed ? 'табло не прочиталось' : flightsCountLabel(disrupted.length)}</small></span>
            </a>
            <a href="#departures">
              <PlaneIcon />
              <span>Вылет<small>{board.departures.kind === 'failed' ? 'табло не прочиталось' : flightsCountLabel(depCount)}</small></span>
            </a>
            <a href="#arrivals">
              <PlaneIcon landing />
              <span>Прилёт<small>{board.arrivals.kind === 'failed' ? 'табло не прочиталось' : flightsCountLabel(arrCount)}</small></span>
            </a>
          </nav>

          <section className="panel" id="p-delays" aria-label="Задержки и отмены">
            <h2>Задержки и отмены</h2>
            {allFailed ? (
              <p className="hint">Табло не прочиталось. Это не значит, что задержек нет.</p>
            ) : (
              <>
                <p className="hint">Причину задержки табло не называет. Точное время — у авиакомпании.</p>
                <FlightTable
                now={now}
                  flights={disrupted}
                  cityHeader="Город"
                  withDirection
                  empty={disrupted.length === 0
                    ? 'На прочитанном табло задержек и отмен нет.'
                    : 'Здесь ничего не нашлось: на снимке табло таких рейсов нет или они не подходят под поиск.'}
                />
              </>
            )}
          </section>

          {metar && <AirportWeather read={metar} />}

          <FlightTickets />

          <FlightBoardSearch />

          <section className="panel" id="p-departures" aria-label="Вылет">
            <h2>Вылет</h2>
            {delayedDep > 0 && (
              <p className="more-delayed">{delayedCountLabel(delayedDep)} → <a href="#delays">Задержки</a></p>
            )}
            <FlightTable
                now={now}
              flights={sideFlights(board.departures)}
              cityHeader="Куда"
              empty={sideMessage(board.departures, sideFlights(board.departures).length === 0 ? 'На табло сейчас нет рейсов.' : 'Здесь ничего не нашлось: на снимке табло таких рейсов нет или они не подходят под поиск.')}
            />
          </section>

          <section className="panel" id="p-arrivals" aria-label="Прилёт">
            <h2>Прилёт</h2>
            {delayedArr > 0 && (
              <p className="more-delayed">{delayedCountLabel(delayedArr)} → <a href="#delays">Задержки</a></p>
            )}
            <FlightTable
                now={now}
              flights={sideFlights(board.arrivals)}
              cityHeader="Откуда"
              empty={sideMessage(board.arrivals, sideFlights(board.arrivals).length === 0 ? 'На табло сейчас нет рейсов.' : 'Здесь ничего не нашлось: на снимке табло таких рейсов нет или они не подходят под поиск.')}
            />
          </section>
        </div>

        <p className="next-step">
          <Link href="/transfers">Трансфер из аэропорта →</Link>
        </p>
        {toursHref && (
          <p className="next-step" data-flights-tours-line="">
            <a href={toursHref}>Туры с ближайшими датами ↓</a>
          </p>
        )}

        <section className="info" aria-label="Источник и справочная">
          <p>
            Уже вылетевшие рейсы аэропорт на табло скрывает. Источник —{' '}
            <a href={PKC_BOARD_URL} rel="noopener" target="_blank">
              табло на сайте аэропорта
            </a>
            . {held ? 'Сейчас показан прошлый снимок' : 'Снимок табло держится до 3 минут'}, поэтому цифры могут {held ? '' : 'чуть '}отставать от табло аэропорта.
          </p>
          <a className="tel" href={`tel:${PKC_INFO_PHONE.replace(/[^\d+]/g, '')}`} aria-label={PKC_INFO_PHONE}>
            <PhoneIcon />
            <span>Справочная аэропорта: {PKC_INFO_PHONE}</span>
          </a>
        </section>

        <p className="buses-link">
          <Link href="/transfers#airport-buses">Автобусы от аэропорта: {airportBusNumbersLabel()} →</Link>
        </p>

        <AboutBoard />

      </div>
    </div>
  );
}
