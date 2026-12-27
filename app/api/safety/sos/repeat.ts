/**
 * Повтор SOS: судится человек, а не адрес (слово владельца 23.12).
 *
 * До 23.12 приём брал один сигнал за 10 минут с адреса. За одним адресом бывают
 * многие: общий Wi-Fi базы, мобильный оператор. Второй человек получал 429, а
 * телефон читает 429 как «уже принят» и стирает сигнал из очереди
 * (lib/offline/pending-queue, public/sw.js) — SOS пропадал без следа.
 *
 * Отсюда два разных отказа:
 *  - `repeat` — тот же человек с тем же местом и теми же словами: дежурный это уже
 *    видел. Ответ 429, и для телефона он значит ровно «уже принят»;
 *  - `flood` — с адреса пришло слишком много разных сигналов. Дежурный его НЕ
 *    видел, поэтому 429 здесь нельзя: ответ 503, и телефон хранит сигнал и шлёт
 *    снова.
 *
 * От подделки отпечаток не защищает и не должен: имя, слова и аппарат пишет сам
 * отправитель, как и любую метку устройства, которую можно просто не прислать. От
 * засыпания дежурного держит потолок MAX_PER_SENDER — по аккаунту или адресу,
 * который ставит start.js, что бы в теле ни менялось. Цена известна: с адреса до 30
 * ложных тревог за 10 минут вместо одной; через ретранслятор столько проходило и
 * раньше. Кто занял все места, задержит остальных за тем же адресом, но не сотрёт
 * их сигналы: до 23.12 на это хватало одного запроса, и сигналы стирались.
 *
 * Память процесса, как и прежде: сигнал не зависит от внешнего хранилища.
 * Файл лежит рядом с роутом, чтобы быть в той же защищённой зоне (§7).
 */
import { createHash } from 'node:crypto';
import type { LostField, SosPoint } from './intake';

export const REPEAT_WINDOW_MS = 10 * 60 * 1000;
/** Разных сигналов с одного отправителя за окно — как у ретранслятора (mesh/sos-relay). */
export const MAX_PER_SENDER = 30;

export interface SosPerson {
  name: string | null;
  phone: string | null;
  /** Новые слова о беде — новость, а не повтор. */
  message: string | null;
  emergencyType: string | null;
  point: SosPoint;
  /** Телефон-устройство: двое без имени на одном Wi-Fi различаются только им. */
  userAgent: string | null;
  /** Свой сигнал или переданный за соседа: второй хозяина телефона не касается. */
  source: 'direct' | 'mesh_relay';
  /** Что не разобралось, — тоже отличие одного человека от другого. */
  lost: LostField[];
}

/** Место — до сотой градуса, около километра: дрожание GPS человека новым не делает. */
const coarse = (v: number | null) => (v === null ? '' : v.toFixed(2));

/**
 * Отпечаток человека. Хэш, а не текст: имя и телефон в памяти процесса не лежат.
 * Без места и с местом — разные отпечатки: тот же человек, у которого нашлись
 * координаты, должен дойти до дежурного ещё раз.
 */
function personKey(p: SosPerson): string {
  return createHash('sha256').update(JSON.stringify([
    (p.name ?? '').toLowerCase().replace(/\s+/g, ' '),
    (p.phone ?? '').replace(/\D/g, ''),
    p.message ?? '', p.emergencyType ?? '',
    coarse(p.point.lat), coarse(p.point.lng),
    p.userAgent ?? '', p.source,
    p.lost.map((l) => [l.field, l.raw]),
  ])).digest('hex');
}

/** Отправитель (аккаунт или адрес) → кого от него уже приняли и когда. */
const accepted = new Map<string, Map<string, number>>();

function fresh(sender: string, now: number): Map<string, number> {
  const seen = accepted.get(sender) ?? new Map<string, number>();
  for (const [key, at] of seen) if (now - at >= REPEAT_WINDOW_MS) seen.delete(key);
  return seen;
}

export function judgeRepeat(sender: string, person: SosPerson): 'new' | 'repeat' | 'flood' {
  const seen = fresh(sender, Date.now());
  if (seen.has(personKey(person))) return 'repeat';
  return seen.size >= MAX_PER_SENDER ? 'flood' : 'new';
}

/** Запомнить ПРИНЯТЫЙ сигнал. Не записанный в базу не запоминается: повтор обязан пройти. */
export function rememberAccepted(sender: string, person: SosPerson): void {
  const now = Date.now();
  accepted.set(sender, fresh(sender, now).set(personKey(person), now));
  for (const other of [...accepted.keys()]) if (fresh(other, now).size === 0) accepted.delete(other);
}
