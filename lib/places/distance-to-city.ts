/**
 * lib/places/distance-to-city.ts — «сколько отсюда до города».
 *
 * ── Зачем ─────────────────────────────────────────────────────────────────
 *
 * Разбор чужих карточек (14.09) дал приём, который у нас производим ДЛЯ ВСЕХ
 * мест, в отличие от цены, часов работы и рейтинга: строка «столько-то
 * километров от Петропавловска». У Туристера она стоит у каждого природного
 * объекта («в 130 км от Петропавловска-Камчатского»), и это единственный
 * факт первого экрана, который не надо ни у кого спрашивать — координаты у
 * `places` NOT NULL по построению.
 *
 * ── Почему «по прямой» написано словами ───────────────────────────────────
 *
 * Миграция 925 намеренно НЕ писала расстояние до города в описании
 * «Раздолья»: бальнеозаключение говорило 22 км, сетевые справочники 45, а по
 * координатам выходило 36. Три числа на один факт — это «не знаю», и выдавать
 * одно за правду нельзя (CLAUDE.md §4.0).
 *
 * Здесь противоречия нет, потому что число не берётся из источника, а
 * СЧИТАЕТСЯ, и вместе с ним всегда едет способ подсчёта. «36 км по прямой» —
 * проверяемое утверждение о двух координатах. «36 км» без оговорки было бы
 * обещанием дороги, которой мы не мерили: на Камчатке дорога до точки в
 * тридцати километрах по прямой бывает и вдвое длиннее, и вовсе отсутствует.
 *
 * Дорожное расстояние у платформы есть (свой граф, `roadGraphCarProvider`),
 * но считается от ЖИВОГО положения человека и только по запросу — это другой
 * ответ на другой вопрос, и подменять им прямую нельзя.
 */

import { distanceKm } from '@/lib/geo/kamchatka';

/**
 * Петропавловск-Камчатский, центр. Тот же ориентир, от которого считает
 * планер (`PKC_COORDS` в lib/planner/engine.ts). Второй точки «центра города»
 * заводить нельзя: одно место получит два разных расстояния до Петропавловска.
 * Аэропорт Елизово — другая названная точка, не второй центр города.
 */
export const PKC = { lat: 53.01, lng: 158.65 } as const;

/**
 * Аэродром Елизово (UHPP), не догадка о том, где турист живёт.
 * 53°10′04″ с.ш., 158°27′12″ в.д. — Википедия, «Елизово (аэропорт)», тот же
 * источник, что у блока про аэропорт (`lib/seo/flights-about.ts`).
 * «29 км» на той странице — не эта прямая: дорога длиннее, и число другое.
 */
export const YELIZOVO_AIRPORT = { lat: 53.167778, lng: 158.453333 } as const;

export interface CityDistance {
  km: number;
  /** Готовая подпись человеку, всегда со способом подсчёта. */
  label: string;
}

/**
 * Расстояние до Петропавловска по прямой.
 *
 * `null` — когда считать не от чего или число уже ничего не говорит: это
 * третий исход, и он выражается отсутствием строки, а не прочерком.
 */
export function distanceToCity(
  lat: number | null | undefined,
  lng: number | null | undefined,
): CityDistance | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const km = distanceKm({ lat, lng }, PKC);
  if (!Number.isFinite(km)) return null;

  // Верхнего порога намеренно НЕТ. Мысль «дальше N километров цифра
  // бесполезна» не выдержала проверки: полуостров тянется на тысячу с лишним
  // километров, и «810 км от Петропавловска» — именно то, что нужно знать
  // про север края. А если координата сломана, большое число это и покажет —
  // молчание спрятало бы улику.

  return { km, label: formatStraightKm(km) };
}

/** «N км по прямой» — одно округление и одни слова на все подписи. */
export function formatStraightKm(km: number): string {
  return `${cityKmRounded(km).toLocaleString('ru-RU')} км по прямой`;
}

/**
 * «N км по прямой от Петропавловска» — та же строка, что под заголовком
 * карточки места. Нет координат — нет строки.
 */
export function straightLineFromPetropavlovsk(
  lat: number | null | undefined,
  lng: number | null | undefined,
): string | null {
  const d = distanceToCity(lat, lng);
  return d ? `${d.label} от Петропавловска` : null;
}

export interface NamedAnchor {
  id: 'petropavlovsk' | 'yelizovo-airport';
  /** Пункт переключателя порядка. */
  closer: string;
  /** «от …» в подписи расстояния. У города — как на карточке места. */
  from: string;
  point: { readonly lat: number; readonly lng: number };
  /** Аэропорт нужен до поездки, когда своей точки нет. Со своей точкой порядок «ко мне» уже есть. */
  onlyWithoutOwnPosition?: boolean;
}

export const PETROPAVLOVSK_ANCHOR: NamedAnchor = {
  id: 'petropavlovsk',
  closer: 'Ближе к Петропавловску',
  from: 'Петропавловска',
  point: PKC,
};

export const YELIZOVO_AIRPORT_ANCHOR: NamedAnchor = {
  id: 'yelizovo-airport',
  closer: 'Ближе к аэропорту Елизово',
  from: 'аэропорта Елизово',
  point: YELIZOVO_AIRPORT,
  onlyWithoutOwnPosition: true,
};

export const PLACE_DISTANCE_ANCHORS: readonly NamedAnchor[] = [PETROPAVLOVSK_ANCHOR, YELIZOVO_AIRPORT_ANCHOR];

/** Какие опорные точки предлагать. Своя точка туриста — не опорная: её нет, пока человек сам не включил геолокацию. */
export function distanceAnchors(hasOwnPosition: boolean): readonly NamedAnchor[] {
  return hasOwnPosition
    ? PLACE_DISTANCE_ANCHORS.filter((a) => !a.onlyWithoutOwnPosition)
    : PLACE_DISTANCE_ANCHORS;
}

/** Подпись порядка у строки счётчика: одно правило для всех мест, названное словами. */
export function closerOrderNote(anchor: NamedAnchor): string {
  return `${anchor.closer} по прямой — первыми. Место в списке не продаётся.`;
}

/** Километры по прямой до названной точки. null — считать не от чего. */
export function straightKmTo(
  lat: number | null | undefined,
  lng: number | null | undefined,
  point: { lat: number; lng: number },
): number | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const km = distanceKm({ lat, lng }, point);
  return Number.isFinite(km) ? km : null;
}

/**
 * «N км по прямой от …». Для Петропавловска — ровно строка карточки места,
 * не отдельная формула.
 */
export function straightLineFromAnchor(
  anchor: NamedAnchor,
  lat: number | null | undefined,
  lng: number | null | undefined,
): string | null {
  if (anchor.id === 'petropavlovsk') return straightLineFromPetropavlovsk(lat, lng);
  const km = straightKmTo(lat, lng, anchor.point);
  if (km === null) return null;
  return `${formatStraightKm(km)} от ${anchor.from}`;
}

/** Ближе к точке — раньше. Неизвестное расстояние — в конец, не как ноль. */
export function sortCloserTo<T extends { lat: number; lng: number }>(
  places: readonly T[],
  point: { lat: number; lng: number },
): T[] {
  return places
    .map((p) => ({ p, d: straightKmTo(p.lat, p.lng, point) }))
    .sort((a, b) => {
      if (a.d === null && b.d === null) return 0;
      if (a.d === null) return 1;
      if (b.d === null) return -1;
      return a.d - b.d;
    })
    .map((x) => x.p);
}

/**
 * Округление расстояния до города — одно на карточку. Ближе километра
 * округление до целых дало бы «0 км» — это выглядит как сбой, а не как «вы на
 * месте». «Как добраться» печатает то же число (lib/places/access-text): до
 * 15.10 у него была своя точка отсчёта и своё округление, и одна карточка
 * писала «34 км» в шапке и «36 км» абзацем ниже.
 */
export function cityKmRounded(km: number): number {
  return km < 1 ? Math.round(km * 10) / 10 : Math.round(km);
}
