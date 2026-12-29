/**
 * Реестр источников истории мест (план places-history/plan.md, #4778, #4779).
 *
 * Свидетельство о месте ссылается на источник ключом отсюда. Источник с
 * непроверенным правом (`rights: 'not_checked'`) в реестре может стоять, но
 * свидетельство из него одобрить нельзя: «не проверено» не равно «можно» (§4.0).
 *
 * Право проверяется по двум вещам сразу: текст в общественном достоянии (годы
 * смерти автора И переводчика — ГК РФ, ст. 1281–1282) и условия того, кто
 * выложил текст или скан. Оба проверены у двух книг — Крашенинникова и Комарова
 * (Викитека, 29.12.2026). У словаря Брокгауза право своё у каждой статьи —
 * `limited`. У остальных условия того, кто выложил, не прочитаны: сайты библиотек
 * из среды разработки закрыты. Где копия лежит, названо в `rightsBasis`; одобрить
 * выписку нельзя, пока условия не прочтут и адрес не впишут в `scans`.
 */

export type SourceRights = 'ok' | 'limited' | 'not_checked';

export interface HistorySource {
  key: string;
  /** Как источник называется человеку: автор и название. */
  title: string;
  author: string;
  language: 'ru' | 'en' | 'de' | 'fr';
  /** Книга или база данных — от этого зависит род узла в разметке. */
  kind: 'book' | 'dataset';
  /** Год издания; null — у базы его нет. */
  publishedYear: number | null;
  /** Когда автор был на Камчатке: это годы наблюдений, а не год издания. */
  observedYears: readonly [number, number] | null;
  /** Год смерти автора; null — автора-человека нет или год не установлен. */
  authorDied: number | null;
  /** Год смерти переводчика; `none` — перевода нет, null — не установлен. */
  translatorDied: number | 'none' | null;
  rights: SourceRights;
  /** Правовое основание словами — откуда известно, что брать можно, или чего не хватает. */
  rightsBasis: string;
  /** Как просит ссылаться сам источник. */
  citation: string;
  /** Главная страница источника; у книги её нет. */
  homeUrl: string | null;
  /** По какому изданию взят текст, если не по первому; показывается рядом с названием. */
  edition?: string;
  /** Адреса текста и сканов, у которых прочитаны условия. Пусто — ни один не проверен. */
  scans: readonly string[];
}

/** Текст книги Крашенинникова в Викитеке — отсюда взяты выписки (миграция 1627). */
export const KRASHENINNIKOV_TEXT_URL =
  'https://ru.wikisource.org/wiki/%D0%9E%D0%BF%D0%B8%D1%81%D0%B0%D0%BD%D0%B8%D0%B5_%D0%B7%D0%B5%D0%BC%D0%BB%D0%B8_%D0%9A%D0%B0%D0%BC%D1%87%D0%B0%D1%82%D0%BA%D0%B8._%D0%A2%D0%BE%D0%BC_%D0%BF%D0%B5%D1%80%D0%B2%D1%8B%D0%B9_(%D0%9A%D1%80%D0%B0%D1%88%D0%B5%D0%BD%D0%B8%D0%BD%D0%BD%D0%B8%D0%BA%D0%BE%D0%B2)';

/** Текст книги Комарова в Викитеке. */
export const KOMAROV_TEXT_URL =
  'https://ru.wikisource.org/wiki/%D0%9F%D1%83%D1%82%D0%B5%D1%88%D0%B5%D1%81%D1%82%D0%B2%D0%B8%D0%B5_%D0%BF%D0%BE_%D0%9A%D0%B0%D0%BC%D1%87%D0%B0%D1%82%D0%BA%D0%B5_%D0%B2_1908-1909_%D0%B3%D0%B3._(%D0%9A%D0%BE%D0%BC%D0%B0%D1%80%D0%BE%D0%B2)';

/** Копия найдена поиском 29.12.2026, но не открыта: где лежит — известно, на каких условиях — нет. */
const notOpened = (where: string) => `Не проверено: копия найдена (${where}), но не открыта, условия не прочитаны.`;

export const HISTORY_SOURCES: Readonly<Record<string, HistorySource>> = {
  'gvp-votw': {
    key: 'gvp-votw',
    title: 'Volcanoes of the World — хроника извержений голоцена',
    author: 'Global Volcanism Program, Смитсоновский институт',
    language: 'en',
    kind: 'dataset',
    publishedYear: null,
    observedYears: null,
    authorDied: null,
    translatorDied: 'none',
    rights: 'ok',
    rightsBasis:
      'Условия сайта ГВП (gvp_termsofuse.cfm, прочитаны 28.12.2026): «content on the GVP Website is made '
      + 'available under the Creative Commons Zero (CC0) Public Domain Dedication»; просьба — назвать ГВП '
      + 'источником и дать ссылку на сайт.',
    citation: 'Global Volcanism Program. Volcanoes of the World. Smithsonian Institution.',
    homeUrl: 'https://volcano.si.edu/',
    scans: [],
  },
  'krasheninnikov-1755': {
    key: 'krasheninnikov-1755',
    title: 'Описание земли Камчатки',
    author: 'С. П. Крашенинников',
    language: 'ru',
    kind: 'book',
    publishedYear: 1755,
    observedYears: [1737, 1741],
    authorDied: 1755,
    translatorDied: 'none',
    rights: 'ok',
    rightsBasis:
      'Текст 1755 года — общественное достояние (автор умер в 1755; ГК РФ, ст. 1281–1282). Условия прочитаны '
      + '29.12.2026: страница книги в Викитеке — «это произведение перешло в общественное достояние в России», '
      + 'страница скана первого издания на Викискладе — Public domain. Текст в Викитеке взят из издания 1949 года, '
      + 'в основу которого положено издание 1755-го: буквы современные, слова авторские. Комментарии и примечания '
      + '1949 года охраняются — из них не брать.',
    citation: 'Крашенинников С. П. Описание земли Камчатки. СПб., 1755.',
    homeUrl: KRASHENINNIKOV_TEXT_URL,
    edition: 'текст по изданию 1949 г.',
    scans: [
      KRASHENINNIKOV_TEXT_URL,
      'https://commons.wikimedia.org/wiki/File:%D0%9E%D0%BF%D0%B8%D1%81%D0%B0%D0%BD%D0%B8%D0%B5_%D0%B7%D0%B5%D0%BC%D0%BB%D0%B8_%D0%9A%D0%B0%D0%BC%D1%87%D0%B0%D1%82%D0%BA%D0%B8._%D0%A2._1_(%D0%9A%D1%80%D0%B0%D1%88%D0%B5%D0%BD%D0%B8%D0%BD%D0%BD%D0%B8%D0%BA%D0%BE%D0%B2_1755).pdf',
    ],
  },
  'steller-1774': {
    key: 'steller-1774',
    title: 'Beschreibung von dem Lande Kamtschatka',
    author: 'Г. В. Стеллер',
    language: 'de',
    kind: 'book',
    publishedYear: 1774,
    observedYears: [1740, 1744],
    authorDied: 1746,
    translatorDied: 'none',
    rights: 'not_checked',
    rightsBasis:
      'Немецкий текст 1774 года — общественное достояние (автор умер в 1746). Русский перевод 1999 года '
      + `охраняется: брать только с немецкого, своим переводом. ${notOpened('Польская цифровая библиотека RCIN, запись 214234')}`,
    citation: 'Steller G. W. Beschreibung von dem Lande Kamtschatka. Frankfurt; Leipzig, 1774.',
    homeUrl: null,
    scans: [],
  },
  'ditmar-1901': {
    key: 'ditmar-1901',
    title: 'Поездки и пребывание в Камчатке в 1851–1855 гг.',
    author: 'К. Дитмар',
    language: 'ru',
    kind: 'book',
    publishedYear: 1901,
    observedYears: [1851, 1855],
    authorDied: 1892,
    translatorDied: null,
    rights: 'not_checked',
    rightsBasis:
      'Автор умер в 1892. Перевод 1901 года делали четверо: С. М. Герценштейн, П. П. Шалфеев, А. М. Никольский, '
      + 'И. Д. Кузнецов (каталоги НЭБ и Президентской библиотеки, найдены поиском 29.12.2026). Годы смерти не '
      + `у всех установлены, поэтому срок охраны перевода неизвестен. ${notOpened('rusneb.ru, prlib.ru')}`,
    citation: 'Дитмар К. Поездки и пребывание в Камчатке в 1851–1855 гг. СПб., 1901.',
    homeUrl: null,
    scans: [],
  },
  'komarov-1912': {
    key: 'komarov-1912',
    title: 'Путешествие по Камчатке в 1908–1909 гг.',
    author: 'В. Л. Комаров',
    language: 'ru',
    kind: 'book',
    publishedYear: 1912,
    observedYears: [1908, 1909],
    authorDied: 1945,
    translatorDied: 'none',
    rights: 'ok',
    rightsBasis:
      'Автор умер в 1945 — общественное достояние с 2016 года (ГК РФ, ст. 1281). Условия прочитаны 29.12.2026: '
      + 'страница книги в Викитеке — «это произведение перешло в общественное достояние в России». Годом издания '
      + 'Викитека называет 1911, каталог Президентской библиотеки — 1912; здесь год каталога. Со сканом текст не сверен.',
    citation: 'Комаров В. Л. Путешествие по Камчатке в 1908–1909 гг. М., 1912.',
    homeUrl: KOMAROV_TEXT_URL,
    edition: 'текст Викитеки',
    scans: [KOMAROV_TEXT_URL],
  },
  'cook-king-1784': {
    key: 'cook-king-1784',
    title: 'A Voyage to the Pacific Ocean',
    author: 'Дж. Кук, Дж. Кинг',
    language: 'en',
    kind: 'book',
    publishedYear: 1784,
    observedYears: [1779, 1779],
    authorDied: 1784,
    translatorDied: 'none',
    rights: 'not_checked',
    rightsBasis: `Авторы умерли в 1779 и 1784 — общественное достояние. ${notOpened('archive.org, voyagetopacifico03cook; library.si.edu, voyagepacificoc3cook')}`,
    citation: 'Cook J., King J. A Voyage to the Pacific Ocean. London, 1784.',
    homeUrl: null,
    scans: [],
  },
  'laperouse-1797': {
    key: 'laperouse-1797',
    title: 'Voyage de La Pérouse autour du monde',
    author: 'Ж.-Ф. де Лаперуз',
    language: 'fr',
    kind: 'book',
    publishedYear: 1797,
    observedYears: [1787, 1787],
    authorDied: 1788,
    translatorDied: 'none',
    rights: 'not_checked',
    rightsBasis:
      `Экспедиция пропала в 1788, текст издан в 1797 — общественное достояние. Русские переводы не проверялись. Немецкая цифровая библиотека ограничивает свою копию некоммерческим использованием. ${notOpened('gallica.bnf.fr, bpt6k1098831')}`,
    citation: 'Voyage de La Pérouse autour du monde. Paris, 1797.',
    homeUrl: null,
    scans: [],
  },
  'brockhaus-efron': {
    key: 'brockhaus-efron',
    title: 'Энциклопедический словарь Брокгауза и Ефрона',
    author: 'Авторы статей словаря',
    language: 'ru',
    kind: 'book',
    publishedYear: 1890,
    observedYears: null,
    authorDied: null,
    translatorDied: 'none',
    rights: 'limited',
    rightsBasis:
      'Издан в 1890–1907 годах; право своё у каждой статьи — по году смерти её автора. Прочитано 29.12.2026: статья '
      + '«Камчатка, полуостров» (т. XIV, 1895) в Викитеке подписана А. М. Никольским, отдельной пометки о праве на '
      + 'странице нет. Выписка из словаря не одобряется, пока статья не записана отдельным источником.',
    citation: 'Энциклопедический словарь Брокгауза и Ефрона. СПб., 1890–1907.',
    homeUrl: null,
    scans: [],
  },
};

export function historySource(key: string): HistorySource | null {
  return HISTORY_SOURCES[key] ?? null;
}

/** Ключи источников с проверенным правом — для условия в самом запросе. */
export const ALLOWED_SOURCE_KEYS: readonly string[] = Object.values(HISTORY_SOURCES).filter((s) => s.rights === 'ok').map((s) => s.key);

/** Можно ли одобрять выписки из источника: только при проверенном праве. */
export function sourceAllowsApproval(key: string): boolean {
  return historySource(key)?.rights === 'ok';
}
