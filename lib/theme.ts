/**
 * Тема платформы: ОДИН источник значения по умолчанию.
 *
 * До 24.09 умолчаний было два, и они спорили. Скрипт против вспышки в
 * app/layout.tsx красил первый кадр светлым (редизайн 31.07), а
 * ThemeProvider после гидрации ставил `saved ?? 'dark'` и тут же записывал
 * 'dark' в localStorage. Новый посетитель видел кремовую страницу, через
 * 3–5 секунд она перекрашивалась в тёмную, а на главной менялось и фото
 * героя (hero-light → hero-dark). Тёмная тема при этом записывалась
 * навсегда: человек её не выбирал, но жил в ней дальше (аудит П1, #6/#103).
 *
 * Решение владельца 24.09: по умолчанию — светлая. Скрипт и провайдер
 * читают значение отсюда; провайдер вдобавок берёт стартовое значение из
 * `data-theme`, который уже выставил скрипт, а не выводит своё.
 *
 * `kh-theme` пишется только когда человек сам нажал переключатель: запись
 * без выбора — это выдуманное предпочтение (§4.0).
 *
 * Решение владельца 07.12: на `/weather` (и её подмаршрутах) без явного
 * выбора страница открывается в тёмной теме. Остальные страницы по-прежнему
 * светлые. Явный выбор в `kh-theme-choice` важнее любого умолчания: если
 * человек включил светлую, /weather остаётся светлой.
 *
 * Сторож: tests/unit/theme-single-default.test.tsx.
 */

export type Theme = 'light' | 'dark';

export const DEFAULT_THEME: Theme = 'light';

/** Умолчание только для /weather, пока человек сам не выбрал тему. */
export const WEATHER_DEFAULT_THEME: Theme = 'dark';

/**
 * Ключ ЯВНОГО выбора человека. Прежний `kh-theme` старый провайдер писал
 * каждому посетителю ('dark') без его нажатия — такая запись не выбор, и
 * читать её значит навсегда оставить людей в теме, которую они не выбирали
 * (решение владельца 24.09 до них бы не дошло). Поэтому ключ новый: старый
 * игнорируется, выбор, сделанный после 24.09, помнится.
 */
export const THEME_STORAGE_KEY = 'kh-theme-choice';

/**
 * `/weather` и её подмаршруты, с языковым префиксом или без.
 * `/api/weather` и пути вроде `/weather-alerts` сюда не входят.
 */
export function isWeatherPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0];
  const parts = path.split('/').filter(Boolean);
  const i = parts[0] === 'en' || parts[0] === 'zh' ? 1 : 0;
  return parts[i] === 'weather';
}

/** Тема по умолчанию для этого пути, если человек ещё не выбирал. */
export function defaultThemeForPath(pathname: string): Theme {
  return isWeatherPath(pathname) ? WEATHER_DEFAULT_THEME : DEFAULT_THEME;
}

/** Явный выбор из хранилища; мусор, отсутствие и закрытое хранилище — не выбор. */
export function readStoredTheme(): Theme | null {
  if (typeof window === 'undefined') return null;
  try {
    const t = localStorage.getItem(THEME_STORAGE_KEY);
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
}

/** Тема с учётом явного выбора; без выбора — умолчание пути. */
export function resolveTheme(pathname: string): Theme {
  return readStoredTheme() ?? defaultThemeForPath(pathname);
}

export function applyThemeToDOM(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.classList.toggle('dark', theme === 'dark');
}

/**
 * Текст инлайн-скрипта против вспышки. Строится из тех же констант и того
 * же правила пути, что читает провайдер, — разойтись им негде. На /weather
 * без выбора красит тёмным ещё до первого кадра, чтобы не было вспышки
 * светлая→тёмная.
 */
export function themeBootScript(): string {
  const d = JSON.stringify(DEFAULT_THEME);
  const wd = JSON.stringify(WEATHER_DEFAULT_THEME);
  const k = JSON.stringify(THEME_STORAGE_KEY);
  return (
    `(function(){var r=document.documentElement;` +
    `function w(p){var a=(p||'').split(/[?#]/)[0].split('/').filter(Boolean);` +
    `var i=a[0]==='en'||a[0]==='zh'?1:0;return a[i]==='weather'}` +
    `function dft(){return w(typeof location!=='undefined'?location.pathname:'')?${wd}:${d}}` +
    `try{var t=localStorage.getItem(${k});` +
    `if(t!=='light'&&t!=='dark')t=dft();r.setAttribute('data-theme',t);` +
    `r.classList.toggle('dark',t==='dark');}catch(e){var t=dft();r.setAttribute('data-theme',t);` +
    `r.classList.toggle('dark',t==='dark');}})();`
  );
}

/** Тема, которую уже покрасил скрипт; без DOM — значение по умолчанию. */
export function readDomTheme(): Theme {
  if (typeof document === 'undefined') return DEFAULT_THEME;
  const t = document.documentElement.getAttribute('data-theme');
  return t === 'light' || t === 'dark' ? t : DEFAULT_THEME;
}
