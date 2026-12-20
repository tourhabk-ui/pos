/**
 * Блоки «Куда водит» и «Регистрация в МЧС» страницы компании — часть 3
 * шаблона лендинга (задание Фло 05.12, слово владельца 04.12 «Да, передавай
 * Фло»). Серверный компонент: данные собирает `loadLandingPlaces`
 * (lib/operators/landing-places), здесь только вид.
 *
 * Цвет: предупреждение, опасность и закрытие — спокойный янтарь
 * (`--warning`); красный на странице — только SOS в шапке (§7 языка, как у
 * блока МЧС на карточке маршрута). Слова при этом не смягчаются: «Сегодня там
 * опасно» остаётся этими словами. Зелёный цветом не рисуется: «предупреждений
 * нет» — пересчёт сводок, а не проверка места.
 *
 * Регистрация в МЧС — словами страницы `/register` и общей фразой «кто
 * подаёт» (`MCHS_WHO_SUBMITS`), без «обязательна»: записана ли обязанность у
 * каждого маршрута компании, этот блок не знает.
 */
import Link from 'next/link';
import { AlertTriangle, ChevronRight, ShieldAlert } from 'lucide-react';
import { kamchatkaStamp, PARK_SEASON_NOTE } from '@/lib/safety/place-day-status';
import type { LandingPlacesResult, LandingPlace } from '@/lib/operators/landing-places';
import { MCHS_WHO_SUBMITS } from '@/lib/safety/mchs-chat';
import { PLACE_DAY_GREEN_SCOPE } from '@/lib/safety/place-day-words';
import { MCHS_DEADLINE_SHORT } from '@/lib/safety/mchs-registration';

const WARNING_LEVELS = new Set(['closed', 'red', 'yellow']);

/** «A», «B» и «C» — названия туров для строки без статуса. */
function quotedList(titles: readonly string[]): string {
  const q = titles.map((t) => `«${t}»`);
  return q.length <= 1 ? q.join('') : `${q.slice(0, -1).join(', ')} и ${q[q.length - 1]}`;
}

function PlaceRow({ place }: { place: LandingPlace }) {
  // Краевое предупреждение — не тревога самого места: строка спокойная, без
  // значка и подложки, предупреждение названо один раз над списком.
  const warn = WARNING_LEVELS.has(place.level) && !place.regional;
  return (
    <Link href={place.href} className="group flex items-start gap-3 py-3" style={{ minHeight: 44 }}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
          {place.name}
          {place.type && <span className="font-normal text-xs text-[var(--text-muted)]"> · {place.type}</span>}
        </p>
        <p className={`text-sm ${warn ? 'text-[var(--warning)] font-medium bg-[var(--warning)]/10 rounded px-1.5 py-0.5 w-fit' : 'text-[var(--text-secondary)]'}`} data-level={place.level} data-regional={place.regional ? 'true' : undefined}>
          {warn && <AlertTriangle className="inline w-4 h-4 mr-1 -mt-0.5" aria-hidden />}
          {place.answer}
        </p>
        {place.reason && !place.regional && <p className="text-xs text-[var(--text-secondary)]">{place.reason}</p>}
      </div>
      <ChevronRight className="w-4 h-4 mt-1 shrink-0 text-[var(--text-muted)]" aria-hidden />
    </Link>
  );
}

export function LandingPlaces({ result }: { result: LandingPlacesResult }) {
  if (result.state === 'ok' && result.places.length === 0 && result.toursWithoutPlace.length === 0) return null;
  return (
    <section className="ds-card p-5" aria-labelledby="landing-places-title">
      <h2 id="landing-places-title" className="ds-h2 mb-2">Куда водит</h2>
      {result.state === 'failed' ? (
        // Третий исход (§4.0): «не прочиталось» — не «мест нет» и не «всё спокойно».
        // Эскиз 14.12 (PASS #4350): вместо «прочитать не удалось» — одна строка-ссылка
        // на /safety. Простая ссылка, не блок-предупреждение, без стекла.
        <p className="text-sm">
          <Link href="/safety" className="inline-flex items-center text-[var(--ocean)] underline underline-offset-2" style={{ minHeight: 44 }}>
            Предупреждения МЧС и закрытия — на странице безопасности
          </Link>
        </p>
      ) : (
        <>
          {result.places.length > 0 && (
            <>
              <p className="text-sm text-[var(--text-secondary)]">
                Места из туров — со своими страницами на Ведаре: предупреждения, опасности, связь.
              </p>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                {/* Подпись говорит то же, что строки под ней (свежий взгляд и Bugbot
                    #4186): «сегодняшняя» — когда хоть одна строка знает сегодня (цвет
                    или закрытие); время — пересчёта, давшего цвет. */}
                {result.known
                  ? `Это сегодняшняя обстановка, а не прогноз на даты туров.${result.checkedAt ? ` Сводки пересчитаны ${kamchatkaStamp(result.checkedAt)} по Камчатке.` : ''}`
                  : 'Обстановку на сегодня по этим местам не знаем. Это и не прогноз на даты туров.'}
              </p>
              {/* Краевое предупреждение МЧС — одна спокойная строка на блок, а не
                  «Сегодня там опасно» у каждого места (проверка 390×844 19.12:
                  зимняя сводка пугала на странице летних туров 2027 года).
                  Правда не теряется: строка ведёт на сводку Ведара, место — на
                  свою карточку, где обстановка показана полностью. */}
              {result.places.some((p) => p.regional) && (
                <p className="text-sm text-[var(--text-secondary)] mt-2" data-testid="landing-places-regional">
                  По Камчатскому краю сейчас действует предупреждение МЧС — оно не про даты туров.{' '}
                  <Link href="/svodka" className="text-[var(--ocean)] underline underline-offset-2">Сводка Ведара</Link>
                </p>
              )}
              <ul className="divide-y divide-[var(--border)] mt-3">
                {result.places.map((p) => <li key={p.id}><PlaceRow place={p} /></li>)}
              </ul>
              {result.hidden > 0 && (
                <p className="text-xs text-[var(--text-muted)] mt-2">
                  Ещё мест из туров: {result.hidden} — здесь не показаны.
                </p>
              )}
              {/* Оговорки карточки места — один раз под списком, а не под каждой строкой. */}
              {result.places.some((p) => p.level === 'green') && (
                <p className="text-xs text-[var(--text-muted)] mt-2">«Предупреждений нет»: {PLACE_DAY_GREEN_SCOPE}</p>
              )}
              {result.places.some((p) => p.parkSeason) && (
                <p className="text-xs text-[var(--text-muted)] mt-2">Тропы парка закрыты на межсезонье: {PARK_SEASON_NOTE}</p>
              )}
            </>
          )}
          {result.toursWithoutPlace.length > 0 && (
            <p className="text-sm text-[var(--text-secondary)] mt-3">
              {result.toursWithoutPlace.length === 1 ? 'У тура ' : 'У туров '}
              {quotedList(result.toursWithoutPlace)} не отмечено ни одного места с карточкой на Ведаре — обстановки по{' '}
              {result.toursWithoutPlace.length === 1 ? 'нему' : 'ним'} здесь нет.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Регистрация в МЧС — по словам страницы /register; `who` — «гид» или «оператор». */
export function LandingMchs({ who }: { who: string }) {
  return (
    <section className="ds-card p-5" aria-labelledby="landing-mchs-title">
      <h2 id="landing-mchs-title" className="ds-h2 mb-3 flex items-center gap-2">
        <ShieldAlert className="w-5 h-5 text-[var(--warning)]" aria-hidden />
        Регистрация в МЧС
      </h2>
      <div className="space-y-2 text-sm text-[var(--text-secondary)]">
        <p>
          Ведар собирает данные маршрута для заявки в МЧС и включает контроль возвращения.
        </p>
        <p>
          {MCHS_WHO_SUBMITS} Кто подаёт её за группу — {who} или вы, уточните, когда {who} подтвердит вашу заявку на тур.
        </p>
        <p>{MCHS_DEADLINE_SHORT}.</p>
        <p>Идёте в природный парк — нужно ещё разрешение парка, это отдельно от МЧС.</p>
      </div>
      <Link href="/register" className="ds-btn ds-btn-secondary inline-flex items-center gap-2 mt-4" style={{ minHeight: 44 }}>
        Данные для МЧС и контроль возвращения
      </Link>
    </section>
  );
}
