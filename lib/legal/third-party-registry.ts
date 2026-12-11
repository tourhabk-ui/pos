/**
 * Реестр третьих сторон, которым уходят данные посетителя.
 *
 * ── Зачем реестр, а не список в политике ──────────────────────────────────
 *
 * Политика конфиденциальности — это ОБЪЯВЛЕНИЕ. Скрипт в разметке — это
 * МЕХАНИЗМ. Правило 10.09 говорит: у объявленного обязан быть производитель,
 * а у механизма — объявление, и держать связку должен сторож. Здесь до 11.09
 * связки не было, и разошлось ровно то, что должно было разойтись:
 *
 *   • `MicrosoftClarity` грузился на КАЖДОЙ странице и не назван в политике
 *     ни разу. Clarity пишет сессии (движение курсора, клики, поля форм) и
 *     отправляет их в Microsoft, США. То есть трансграничная передача,
 *     которой в политике нет;
 *   • `TravelPayoutsDrive` грузит скрипт с `emrldco.com` и, по собственной
 *     докстроке, «автоматически заменяет ссылки на трекинговые, показывает
 *     превью и открывает таргетированные предложения» — на каждой странице.
 *     В политике назван «TravelPayouts / Aviasales, ООО «Авиасейлс»», а
 *     фактический хост другой и в списке не значится;
 *   • Яндекс.Метрика названа — и это единственная, где объявление совпало с
 *     механизмом.
 *
 * Теперь список в политике РЕНДЕРИТСЯ ИЗ ЭТОГО ФАЙЛА, а скрипты грузятся
 * только отсюда же. Разойтись им больше нечем: источник один.
 *
 * ── Что здесь НЕ решается ─────────────────────────────────────────────────
 *
 * Нужен ли конкретный сервис — решение владельца, и реестр его не принимает.
 * Реестр отвечает на другое: если сервис есть, посетитель о нём знает, и
 * данные уходят не раньше согласия.
 *
 * ── Правовая опора (docs/LEGAL.md, там же ссылки) ─────────────────────────
 *
 * 152-ФЗ — обработка ПД с согласия и с раскрытием получателей; трансграничная
 * передача требует отдельного основания и уведомления РКН.
 * 38-ФЗ ст. 18.1 — реклама в интернете маркируется токеном erid; обязанность
 * лежит на ВСЕХ участниках цепочки, не только на плательщике.
 */

/** Куда физически уходят данные — это факт о юрисдикции, а не о бренде. */
export type Jurisdiction = 'RU' | 'US' | 'EU' | 'unknown';

export interface ThirdParty {
  /** Ключ = имя компонента-загрузчика, чтобы сторож сверял связку. */
  id: string;
  /** Как называть человеку в политике. */
  title: string;
  /** Юрлицо, если известно; null — «не установлено», а не «нет». */
  entity: string | null;
  /** Хост, с которого реально грузится скрипт. */
  host: string;
  jurisdiction: Jurisdiction;
  /** Зачем — словами для человека, не «для улучшения сервиса». */
  purpose: string;
  /**
   * Те же поля по-английски — для перевода политики (/en/legal/privacy).
   * Перевод, а не отдельное объявление: смысл обязан совпадать с русским,
   * и сторож legal-en-pages требует их у каждой записи.
   */
  en: { title: string; entity: string | null; purpose: string };
  /**
   * Является ли размещение РЕКЛАМОЙ по 38-ФЗ. Если да — нужен erid, и без
   * него грузить нельзя: токен выдаёт ОРД, выдумать его невозможно.
   */
  isAdvertising: boolean;
  /** Токен erid, если получен. null — не получен, и это блокирует загрузку. */
  erid: string | null;
  /**
   * Категория согласия. `analytics` и `advertising` грузятся только после
   * согласия; `essential` — то, без чего сервис не работает (таких здесь нет).
   */
  consentCategory: 'essential' | 'analytics' | 'advertising';
}

/**
 * ВСЕ третьи стороны, чей код исполняется в браузере посетителя.
 *
 * Добавление сюда — это и добавление в политику: страница
 * `/legal/privacy` рендерит именно этот список.
 */
export const THIRD_PARTIES: ThirdParty[] = [
  {
    id: 'YandexMetrika',
    title: 'Яндекс.Метрика',
    entity: 'ООО «Яндекс», ИНН 7736207543',
    host: 'mc.yandex.ru',
    jurisdiction: 'RU',
    purpose: 'веб-аналитика: какие страницы открывают и откуда пришли; Вебвизор — запись действий на странице (клики, прокрутка, движение курсора) без содержимого полей с телефоном, почтой и именем',
    en: {
      title: 'Yandex Metrica',
      entity: 'Yandex LLC (ООО «Яндекс»), INN 7736207543',
      purpose: 'web analytics: which pages are opened and where visitors came from; Webvisor — recording of on-page actions (clicks, scrolling, cursor movement) without the contents of the phone, email and name fields',
    },
    isAdvertising: false,
    erid: null,
    consentCategory: 'analytics',
  },
  {
    id: 'GoogleAnalytics',
    title: 'Google Analytics 4',
    entity: 'Google LLC (США)',
    host: 'www.googletagmanager.com',
    jurisdiction: 'US',
    purpose: 'веб-аналитика: какие страницы открывают и откуда пришли, события воронки заявки (без имени, телефона и почты); рекламные функции Google и персонализация рекламы выключены',
    en: {
      title: 'Google Analytics 4',
      entity: 'Google LLC (USA)',
      purpose: 'web analytics: which pages are opened and where visitors came from, lead-funnel events (without name, phone or email); Google advertising features and ad personalisation are switched off',
    },
    isAdvertising: false,
    erid: null,
    consentCategory: 'analytics',
  },
  // Microsoft Clarity (США) и Travelpayouts Drive (emrldco.com, юрисдикция
  // не установлена) сняты 05.10: уведомление в Роскомнадзор подаётся без
  // трансграничной передачи. Вернуть можно только вместе с уведомлением
  // об изменении сведений, где страна и состав данных названы. Метатег
  // проверки Travelpayouts передачей не был, но и он снят, чтобы хвост
  // не читался как получатель.
];

/** Загружать ли сервис при данном согласии — и почему нет, если нет. */
export function loadDecision(
  tp: ThirdParty,
  consent: { analytics: boolean; advertising: boolean },
): { load: true } | { load: false; reason: string } {
  // Реклама без токена не грузится НИКОГДА, даже с согласия: маркировка —
  // требование закона к размещению, а не к посетителю. Токен выдаёт ОРД;
  // подставить сюда выдуманную строку значит подделать маркировку.
  if (tp.isAdvertising && !tp.erid) {
    return {
      load: false,
      reason: `${tp.title}: рекламное размещение без токена erid (38-ФЗ ст. 18.1) — токен получают в ОРД, выдумать его нельзя`,
    };
  }
  if (tp.consentCategory === 'essential') return { load: true };
  if (tp.consentCategory === 'analytics' && consent.analytics) return { load: true };
  if (tp.consentCategory === 'advertising' && consent.advertising) return { load: true };
  return { load: false, reason: `${tp.title}: согласие на «${tp.consentCategory}» не дано` };
}

/** Уходят ли данные за пределы РФ — фактический вопрос для политики. */
export function crossBorderRecipients(): ThirdParty[] {
  return THIRD_PARTIES.filter((t) => t.jurisdiction !== 'RU');
}
