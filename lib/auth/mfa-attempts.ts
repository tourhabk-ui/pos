/**
 * Неверные попытки ввода кода второго фактора — счёт на АККАУНТ, а не на адрес.
 *
 * ── Повод (проверка пишущих маршрутов 02.12) ───────────────────────────────
 *
 * Код TOTP — шесть цифр, и принимается три соседних шага: угадать его можно
 * тремя кодами из миллиона за попытку. Попытки считались только на адрес
 * (5 в минуту): тот, кто знает пароль и меняет адреса, подбирал код без
 * предела. То же — у смены ключа: вошедший (или тот, кто украл сессию) мог
 * перебирать текущий код, чтобы заменить ключ своим.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 * На аккаунт — MFA_ATTEMPTS_PER_ACCOUNT НЕВЕРНЫХ попыток за
 * MFA_ATTEMPTS_WINDOW_MS, с какого бы адреса они ни шли. Дальше код не
 * сверяется вовсе, пока окно не пройдёт. Верный ввод счёт обнуляет: считаются
 * ошибки, а не входы — человек с пятью устройствами сам себя не запрёт.
 *
 * Счёт живёт в памяти процесса и обнуляется при перезапуске (как остальные
 * пределы частоты, lib/rate-limit).
 *
 * Код один — счёт один. Действующий код по записанному ключу сверяют три
 * двери: вход (login-verify), смена ключа (enable) и подтверждение первой
 * настройки (verify). У них ОБЩИЙ счётчик `mfaCodeAttempts`: с отдельными
 * счётчиками перебор шёл бы через ту дверь, где попытки ещё остались, а
 * найденный код предъявлялся бы в другой (находка ревью безопасности, 02.12).
 * Пароль первой настройки считается своим счётчиком: это другой секрет.
 *
 * Сторож: tests/unit/mfa-second-factor-guards.test.ts.
 */

/** Неверных попыток на аккаунт за окно. */
export const MFA_ATTEMPTS_PER_ACCOUNT = 5;
/** Окно счёта попыток: четверть часа. */
export const MFA_ATTEMPTS_WINDOW_MS = 15 * 60_000;

export const MFA_TOO_MANY_ATTEMPTS_TEXT =
  'Слишком много неверных попыток для этого аккаунта. Подождите 15 минут и попробуйте снова.';

export interface MfaAttemptCounter {
  /** true — неверных попыток уже предел: новую не сверяем. */
  blocked(accountId: string): boolean;
  /** Неверная попытка. Окно отсчитывается от первой. */
  fail(accountId: string): void;
  /** Верный ввод — счёт аккаунта с нуля. */
  clear(accountId: string): void;
}

/** Новый счётчик неверных попыток. Для кода по записанному ключу — общий `mfaCodeAttempts`. */
export function createMfaAttemptCounter(): MfaAttemptCounter {
  const store = new Map<string, { failures: number; resetAt: number }>();

  /** Живая запись аккаунта; заодно выметает истёкшие, чтобы хранилище не росло. */
  function live(accountId: string): { failures: number; resetAt: number } | null {
    const now = Date.now();
    for (const [key, entry] of store) {
      if (entry.resetAt <= now) store.delete(key);
    }
    return store.get(accountId) ?? null;
  }

  return {
    blocked(accountId) {
      const entry = live(accountId);
      return entry !== null && entry.failures >= MFA_ATTEMPTS_PER_ACCOUNT;
    },
    fail(accountId) {
      const entry = live(accountId);
      if (entry) entry.failures += 1;
      else store.set(accountId, { failures: 1, resetAt: Date.now() + MFA_ATTEMPTS_WINDOW_MS });
    },
    clear(accountId) {
      store.delete(accountId);
    },
  };
}

/** Общий счёт неверных кодов по записанному ключу — один на все двери, где код сверяют. */
export const mfaCodeAttempts: MfaAttemptCounter = createMfaAttemptCounter();

/**
 * Ключ TOTP в том виде, в каком его хранят и сверяют: без пробелов и дефисов
 * (приложения показывают ключ группами по четыре знака), заглавными.
 */
export function normalizeTotpSecret(value: string): string {
  return value.replace(/[\s-]/g, '').toUpperCase();
}

/**
 * Ключ TOTP — base32 (буквы A–Z и цифры 2–7), не короче 16 знаков: это 80
 * бит, меньше RFC 4226 не допускает. До 02.12 принималась любая непустая
 * строка, в том числе из одного знака. Судится нормализованный ключ.
 */
export function isTotpSecret(value: string): boolean {
  return /^[A-Z2-7]{16,128}=*$/.test(normalizeTotpSecret(value));
}
