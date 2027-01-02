/**
 * Клиент избранного — единственная дверь к API для всех поверхностей.
 *
 * До 09.08 каждая кнопка ходила к серверу сама, и половина ходила с чужими
 * именами полей: сервер отвечал 400, а кнопка молчала. Теперь тело запроса
 * собирается здесь, и ошибка возвращается словами — молчащая кнопка хуже
 * ошибки, потому что о ней никто не узнает.
 *
 * Офлайн-first (CLAUDE.md): в поле связи может не быть, поэтому отметка
 * сохраняется локально и переживает отсутствие сети. Локальная копия — это
 * зеркало, а не второе хранилище: источник истины — сервер.
 *
 * ДОСЫЛКА ПОСЛЕ СВЯЗИ (13.09, находка Evo Judge «сетевой сбой маскируется
 * под успех»). Эта шапка обещала «отметка живёт локально ДО ВОЗВРАЩЕНИЯ
 * СВЯЗИ» — и досылки не существовало: `readLocal` читался только внутри
 * этого файла, ни одного вызова на `online` или при монтировании не было
 * нигде. То есть отметка, поставленная без сети, не доезжала до аккаунта
 * НИКОГДА: сердце закрашивалось, выглядело сохранённым, а на другом
 * устройстве его не было. Докстрока, обещающая путь, которого нет, —
 * дефект кода, а не документации.
 *
 * Поэтому здесь два разных списка, и разница между ними существенна:
 *   `wishlist_local`   — зеркало: что показывать закрашенным сразу, без
 *                        запроса. Пополняется и при успехе, и при офлайне;
 *   `wishlist_pending` — ДОЛГ: что сервер ещё не подтвердил. Пополняется
 *                        только при офлайне и вычищается по подтверждению.
 * Без второго списка досылать нечего: по зеркалу не отличить подтверждённую
 * отметку от неподтверждённой, и досылка гоняла бы к серверу всё подряд.
 */

import { wishlistFailureText, type WishlistItemType } from './contract';

const LS_KEY = 'wishlist_local';
const PENDING_KEY = 'wishlist_pending';

/**
 * Почему отметка живёт только на устройстве. «Нет связи» и «не вошёл» — разные
 * слова человеку: первая уйдёт сама, вторая ждёт входа (#5066 — вход ради
 * отметки не требуется).
 */
export type LocalReason = 'offline' | 'guest';

export interface WishlistResult {
  ok: boolean;
  /** Причина словами — её показывают рядом с кнопкой. */
  error?: string;
  /** Сохранено только на устройстве: нет связи или человек не вошёл. */
  localOnly?: LocalReason;
}

function localKey(type: WishlistItemType, id: string): string {
  return `${type}:${id}`;
}

export function readLocal(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function isLocallyWishlisted(type: WishlistItemType, id: string): boolean {
  return readLocal().includes(localKey(type, id));
}

/**
 * Событие той же вкладки: `storage` приходит только в другие вкладки, а фильтр
 * списка и точка карты должны увидеть отметку сразу, без своей копии правила.
 */
export const WISHLIST_CHANGED = 'vedar-wishlist-changed';

function notifyWishlist(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(WISHLIST_CHANGED));
}

/** Идентификаторы одного типа из зеркала. Ключ — `place:id`, не своё хранилище. */
export function localWishlistIds(type: WishlistItemType): string[] {
  const prefix = `${type}:`;
  return readLocal().flatMap((key) => (key.startsWith(prefix) && key.length > prefix.length ? [key.slice(prefix.length)] : []));
}

function writeLocal(type: WishlistItemType, id: string, on: boolean): void {
  if (typeof localStorage === 'undefined') return;
  const key = localKey(type, id);
  const next = on
    ? Array.from(new Set([...readLocal(), key]))
    : readLocal().filter(k => k !== key);
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(next));
  } catch (err) {
    console.error('[wishlist] зеркало не записалось', err instanceof Error ? err.message : String(err));
    return;
  }
  notifyWishlist();
}

/** Неподтверждённая сервером отметка: что досылать, когда связь вернётся. */
interface PendingMark {
  type: WishlistItemType;
  id: string;
  /** Желаемое состояние, не переключатель — как и у setWishlisted. */
  on: boolean;
  /** Ждёт входа, а не связи. У записей до 02.01.2027 поля нет — ждали связи. */
  guest?: boolean;
}

function readPending(): PendingMark[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((v): v is PendingMark =>
      typeof v === 'object' && v !== null
      && typeof (v as PendingMark).type === 'string'
      && typeof (v as PendingMark).id === 'string'
      && typeof (v as PendingMark).on === 'boolean');
  } catch {
    return [];
  }
}

function writePending(list: PendingMark[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(list));
  } catch (err) {
    console.error('[wishlist] долг не записался', err instanceof Error ? err.message : String(err));
    return;
  }
  notifyWishlist();
}

/**
 * Записать долг. По одной записи на предмет, а не по одной на нажатие:
 * человек может поставить и снять отметку пять раз без сети, и досылать это
 * пятью запросами незачем — серверу важно последнее состояние.
 */
function rememberPending(type: WishlistItemType, id: string, on: boolean, reason: LocalReason): void {
  const rest = readPending().filter(p => !(p.type === type && p.id === id));
  writePending([...rest, reason === 'guest' ? { type, id, on, guest: true } : { type, id, on }]);
}

/** Ждёт ли отметка отправки, и чего именно; null — сервер её подтвердил или её нет. */
export function pendingReason(type: WishlistItemType, id: string): LocalReason | null {
  const debt = readPending().find(p => p.type === type && p.id === id);
  if (!debt?.on) return null;
  return debt.guest === true ? 'guest' : 'offline';
}

/** Чего ждут отметки одного типа; «не вошёл» важнее: без входа и связь не поможет. */
export function waitingReason(type: WishlistItemType): LocalReason | null {
  const debts = readPending().filter(p => p.type === type && p.on);
  if (debts.length === 0) return null;
  return debts.some(p => p.guest === true) ? 'guest' : 'offline';
}

/** После отказа «не вошёл» сервер не спрашиваем минуту: кнопок на экране десятки. */
const GUEST_RETRY_MS = 60_000;
let guestUntil = 0;
let guestRetry: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<{ sent: number; left: number }> | null = null;

function forgetPending(type: WishlistItemType, id: string): void {
  writePending(readPending().filter(p => !(p.type === type && p.id === id)));
}

/**
 * Досылка долгов. Зовётся при возвращении связи и при монтировании кнопки.
 *
 * Один проход, без повторов внутри: не дошло — долг остаётся, следующий
 * `online` попробует снова. Цикл повторов здесь превратил бы потерю связи в
 * шторм запросов ровно в тот момент, когда сеть и так плохая.
 *
 * Зовёт каждая кнопка на экране, поэтому проход один на всех. `afterLogin` —
 * страница избранного: человек вошёл, ждать минуту незачем.
 */
export function flushPendingWishlist({ afterLogin = false } = {}): Promise<{ sent: number; left: number }> {
  const debts = readPending();
  if (debts.length === 0) return Promise.resolve({ sent: 0, left: 0 });
  if (flushing) return flushing;
  if (!afterLogin && Date.now() < guestUntil) {
    // Вход не перезагружает страницу: не повторить через минуту самим — отметка
    // ждала бы следующего открытия кнопки. Один повтор на всех.
    guestRetry ??= setTimeout(() => { guestRetry = null; void flushPendingWishlist(); }, guestUntil - Date.now());
    return Promise.resolve({ sent: 0, left: debts.length });
  }
  flushing = sendDebts(debts).finally(() => { flushing = null; });
  return flushing;
}

async function sendDebts(debts: readonly PendingMark[]): Promise<{ sent: number; left: number }> {
  let sent = 0;
  for (const debt of debts) {
    try {
      const res = await fetch('/api/tourist/wishlist', {
        method: debt.on ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemType: debt.type, itemId: debt.id }),
      });
      // 401 — гость. Долг остаётся до входа: отметка доедет до аккаунта сама
      // (до 02.01.2027 он снимался, и гость терял отмеченное). Остальные долги
      // упрутся в то же — проход кончается.
      if (res.status === 401) {
        guestUntil = Date.now() + GUEST_RETRY_MS;
        writePending(readPending().map(p => ({ ...p, guest: true })));
        break;
      }
      const data = await res.json().catch(() => ({})) as { success?: boolean };
      if (res.ok && data.success !== false) {
        forgetPending(debt.type, debt.id);
        sent++;
      }
      // Иначе долг остаётся: сервер ответил отказом, и молча забыть отметку
      // человека — то самое «сбой под видом успеха», ради которого всё это.
    } catch {
      // Связи по-прежнему нет — прекращаем проход целиком: остальные упрутся
      // в то же самое, а каждый упавший fetch стоит времени и батареи.
      break;
    }
  }
  if (sent > 0) notifyWishlist();
  return { sent, left: readPending().length };
}

/**
 * Добавить или убрать. `on` — желаемое состояние, а не переключатель: кнопка,
 * которая «переключает», разъезжается с сервером при первой же ошибке.
 */
export async function setWishlisted(
  type: WishlistItemType,
  id: string | number,
  on: boolean,
): Promise<WishlistResult> {
  const itemId = String(id);
  const body = JSON.stringify({ itemType: type, itemId });

  try {
    const res = await fetch('/api/tourist/wishlist', {
      method: on ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

    // Гость: отметка остаётся на устройстве и ждёт входа. На страницу входа не
    // уводим — человек листает список мест и потерял бы его (#5066).
    if (res.status === 401) {
      guestUntil = Date.now() + GUEST_RETRY_MS;
      writeLocal(type, itemId, on);
      rememberPending(type, itemId, on, 'guest');
      return { ok: true, localOnly: 'guest' };
    }
    // 403 — роль не туриста (Edge отвечает «Forbidden» по-английски): текст свой.
    if (res.status === 403) return { ok: false, error: wishlistFailureText(403) };

    const data = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
    if (res.ok && data.success !== false) {
      writeLocal(type, itemId, on);
      // Подтверждено сервером — долга больше нет (а он мог остаться от
      // прежнего офлайн-нажатия по этому же предмету).
      forgetPending(type, itemId);
      return { ok: true };
    }
    return { ok: false, error: data.error ?? 'Не удалось обновить избранное' };
  } catch {
    // Нет сети — отметка живёт локально до возвращения связи, и теперь это
    // правда: долг записан, flushPendingWishlist его дошлёт.
    writeLocal(type, itemId, on);
    rememberPending(type, itemId, on, 'offline');
    return { ok: true, localOnly: 'offline' };
  }
}

// fetchWishlistedIds убрана 22.08.2026 (перепись).
//
// Спрашивала у сервера, что уже в избранном, ради начального состояния
// кнопок в списке. Решение принято другое и записано в hooks/use-wishlist:
// на карточках показывается локальное зеркало — мгновенно и без запроса, а
// истина сервера видна в личном кабинете и на странице тура. Цена решения
// известна: на другом устройстве список покажет пусто.
