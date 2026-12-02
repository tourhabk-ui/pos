/**
 * Суточные потолки платного распознавания снимков для людей — один счёт на
 * все двери, через которые человек может прислать снимок модели зрения.
 *
 * ── Повод (проверка пишущих маршрутов 02.12) ───────────────────────────────
 *
 * Каждый снимок — платный вызов модели зрения, и его расход в книгу трат не
 * пишется: общий суточный стоп расходов на ИИ зрения не видит. Держали вызов
 * только пределы частоты с адреса (10–20 запросов в минуту): вошедший аккаунт
 * мог слать снимки сутки напролёт.
 *
 * Первая редакция поставила потолок только в /api/ai/vision. Ревью
 * безопасности показало обход: тот же вызов достижим фото в чате Кузьмича
 * (/api/ai/chat) и в мессенджерах, и туда потолок не доходил. Поэтому счёт
 * живёт здесь, а берут из него место все двери: роут распознавания и общее
 * правило фото Кузьмича (lib/kuzmich/photo-vision).
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 *  - на одного отправителя (аккаунт, чат мессенджера, адрес гостя) — не
 *    больше VISION_PER_SENDER_PER_DAY снимков за камчатские сутки;
 *  - на весь процесс — не больше VISION_PER_DAY, сколько бы отправителей ни
 *    было: вход выдаётся сразу после регистрации, аккаунтов можно завести много;
 *  - у отправителей, которых легко завести много, — своя доля общего потолка:
 *    гости сайта вместе берут не больше VISION_GUESTS_PER_DAY, аккаунты сайта
 *    вместе — не больше VISION_ACCOUNTS_PER_DAY.
 *
 * ── Зачем доли (находка читателя диффа, 02.12) ─────────────────────────────
 *
 * Без долей общий потолок выбирали десять отправителей: десять адресов гостя
 * или десять свежих аккаунтов по двадцать снимков — и зрение выключено на
 * сутки всем, в том числе в MAX и WhatsApp, где отправитель привязан к номеру
 * телефона и много их не заведёшь. С долями гости и аккаунты сайта вместе
 * берут не больше 150 мест из 200, остальное всегда остаётся мессенджерам.
 * Потолок бережёт деньги; доли берегут тех, кого нельзя размножить, от тех,
 * кого можно.
 *
 * Место берётся только под снимок, который дойдёт до платной модели: двери
 * сначала сверяют, что снимок читается (lib/images/strip-metadata), и лишь
 * потом зовут takeVisionSlot.
 *
 * Счёт живёт в памяти процесса и обнуляется при перезапуске. Фоновые разборы
 * (проверка фото мест, модерация снимков, проба зрения) сюда не входят: их
 * зовёт крон по секрету, а не человек.
 *
 * Сторожа: tests/unit/ai-vision-daily-caps.test.ts (счёт и обе двери
 * вызовом), tests/unit/vision-doors-census.test.ts (кто зовёт зрение).
 */
import { kamchatkaToday } from '@/lib/seat-requests/core';

/** Кто прислал снимок, с родом: аккаунт сайта, чат MAX, чат WhatsApp, адрес гостя сайта. */
export type VisionSender = `user:${string}` | `max:${string}` | `wa:${string}` | `ip:${string}`;

/** Снимков на одного отправителя за камчатские сутки. */
export const VISION_PER_SENDER_PER_DAY = 20;
/** Снимков на весь процесс за сутки — сколько бы отправителей ни было. */
export const VISION_PER_DAY = 200;
/** Из них гостям сайта (отправитель — адрес) вместе — не больше. */
export const VISION_GUESTS_PER_DAY = 50;
/** Из них аккаунтам сайта вместе — не больше: вход выдаётся сразу после регистрации. */
export const VISION_ACCOUNTS_PER_DAY = 100;

/** Доля общего потолка по роду отправителя. Рода нет в списке — своей доли нет, держит общий потолок. */
const SHARE_BY_KIND: ReadonlyMap<string, number> = new Map([
  ['ip', VISION_GUESTS_PER_DAY],
  ['user', VISION_ACCOUNTS_PER_DAY],
]);

export const VISION_DAILY_STOP_TEXT =
  'Распознавание снимков на сегодня остановлено: дневной лимит расходов на ИИ исчерпан. Попробуйте завтра.';
export const VISION_SENDER_LIMIT_TEXT =
  `На сегодня распознавание исчерпано: в сутки от одного человека — не больше ${VISION_PER_SENDER_PER_DAY} снимков. Продолжите завтра.`;

export const VISION_BODY_TOO_LARGE_TEXT =
  'Снимок слишком большой. Уменьшите его (до 3 МБ) и пришлите снова.';
export const VISION_NOT_AN_IMAGE_TEXT =
  'Снимок не прочитан: нужен JPEG, PNG, WebP или GIF. Сохраните снимок в одном из этих форматов и пришлите снова.';

/** `sender` — исчерпан потолок отправителя, `share` — доля его рода, `site` — потолок процесса. */
export type VisionSlot = 'ok' | 'sender' | 'share' | 'site';

let countedDay = '';
let usedToday = 0;
const usedBySender = new Map<string, number>();
const usedByKind = new Map<string, number>();

/**
 * Берёт место в суточных потолках. `sender` — кто прислал снимок, с родом:
 * `user:<id>`, `max:<id>`, `wa:<id>`, `ip:<адрес>`. Запись о человеке
 * заводится только при взятом месте, так что хранилище не растёт больше
 * потолка процесса.
 */
export function takeVisionSlot(sender: VisionSender): VisionSlot {
  const today = kamchatkaToday();
  if (today !== countedDay) {
    countedDay = today;
    usedToday = 0;
    usedBySender.clear();
    usedByKind.clear();
  }
  if (usedToday >= VISION_PER_DAY) return 'site';
  const kind = sender.slice(0, sender.indexOf(':'));
  const share = SHARE_BY_KIND.get(kind);
  const ofKind = usedByKind.get(kind) ?? 0;
  if (share !== undefined && ofKind >= share) return 'share';
  const mine = usedBySender.get(sender) ?? 0;
  if (mine >= VISION_PER_SENDER_PER_DAY) return 'sender';
  usedBySender.set(sender, mine + 1);
  usedByKind.set(kind, ofKind + 1);
  usedToday += 1;
  return 'ok';
}

/** Только для тестов: сбрасывает суточные счётчики. */
export function resetVisionDailyCounters(): void {
  countedDay = '';
  usedToday = 0;
  usedBySender.clear();
  usedByKind.clear();
}
