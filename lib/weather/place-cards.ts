/**
 * Лента «Сейчас в популярных местах» на телефоне (/weather, v6, 06.12):
 * короткое имя карточки, район и фото. Это статичный справочник, а не погода:
 * в `WeatherPlace` района нет, и откуда его брать, кроме как руками, данных нет.
 *
 * Правила (ТЗ v6):
 *  - район — из статичного словаря ТЗ v6: Эссо — Быстринский, Ключи —
 *    Усть-Камчатский, Палана — Тигильский; остальным поле пустое, имя не
 *    дублируем подзаголовком («Авачинский» / «Авачинский вулкан» быть не должно);
 *  - фото — только свободные файлы с Wikimedia Commons из public/images/weather
 *    (без лиц, номеров и водяных знаков, просмотрены глазами); у
 *    Усть-Камчатска и Соболево свободного фото нет — карточка без фото, снимок
 *    не выдумываем и фото туров с витрины не берём;
 *  - `alt` описывает кадр, автор и лицензия — в `credit` (строка в подвале
 *    страницы и `title` у снимка), на лице карточки подписи нет.
 */

export interface PlaceCardPhoto {
  /** Файл в `public/images/weather`, 380×240, WebP. */
  src: string;
  width: 380;
  height: 240;
  /** Что на кадре. Автор и лицензия — в `credit`. */
  alt: string;
  /** «Nikita Zhuravlev, CC BY-SA 4.0» — как на странице файла в Commons. */
  credit: string;
}

export interface PlaceCardInfo {
  /** Имя на карточке, если полное в 120 px не влезает; иначе — имя места. */
  label?: string;
  /** Вторая строка: только район из справочника. */
  district?: string;
  photo?: PlaceCardPhoto;
}

const photo = (file: string, alt: string, credit: string): PlaceCardPhoto => ({
  src: `/images/weather/${file}`, width: 380, height: 240, alt, credit,
});

/** Ключ — slug места из `lib/weather/places`. Нет ключа или поля — пустое место, не выдумка. */
export const PLACE_CARDS: Readonly<Record<string, PlaceCardInfo>> = {
  petropavlovsk: {
    label: 'Петропавловск',
    photo: photo('place-petropavlovsk.webp', 'Корякский вулкан над бухтой Петропавловска-Камчатского', 'Kandukuru Nagarjun, CC BY 2.0'),
  },
  avachinsky: {
    photo: photo('place-avachinsky.webp', 'Конус Авачинского вулкана со снежниками на склоне', 'Nikita Zhuravlev, CC BY-SA 4.0 (обрезано)'),
  },
  mutnovsky: {
    photo: photo('place-mutnovsky.webp', 'Склон Мутновского вулкана со снежниками и туман в долине', 'Giorgio Galeotti, CC BY 4.0'),
  },
  nalychevo: {
    photo: photo('place-nalychevo.webp', 'Термальный источник в долине Налычево', 'Natalia Kollegova, CC0'),
  },
  esso: {
    district: 'Быстринский район',
    photo: photo('place-esso.webp', 'Улица и деревянные дома в Эссо, на заднем плане горы', 'Johannes Rohr, CC BY-SA 3.0'),
  },
  klyuchi: {
    district: 'Усть-Камчатский район',
    photo: photo('place-klyuchi.webp', 'Посёлок Ключи вид сверху, за рекой сопка в осенней тайге', 'Алексанодр, CC BY-SA 3.0'),
  },
  palana: {
    district: 'Тигильский район',
    photo: photo('place-palana.webp', 'Палана: вид на посёлок со склона сопки', 'ru:User:Dlynx, CC BY-SA 3.0'),
  },
};

/** Подписи авторов для строки в подвале: «Эссо — Johannes Rohr, CC BY-SA 3.0». */
export function photoCreditLine(
  places: ReadonlyArray<{ slug: string; name: string }>,
): string | null {
  const parts = places
    .map((p) => {
      const c = PLACE_CARDS[p.slug]?.photo?.credit;
      const label = PLACE_CARDS[p.slug]?.label ?? p.name;
      return c ? `${label} — ${c}` : null;
    })
    .filter((x): x is string => x !== null);
  return parts.length > 0 ? parts.join('; ') : null;
}

/** Фото шапки тёмной темы (CSS-фон, см. globals.css) — одна строка автора для подвала. */
export const HERO_PHOTO_CREDIT =
  'Фото шапки (тёмная тема), Авачинский вулкан — Nikita Zhuravlev, CC BY-SA 4.0; обрезано, осветлено и подкрашено';
