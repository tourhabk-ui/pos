// Used ONLY via app/api/mesh/signal/route.ts — never import in client code

import { randomBytes } from 'node:crypto';
import { roomsAreNeighbors } from './rooms';

const encoder = new TextEncoder();

interface SignalingConn {
  deviceId: string;
  room: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  /** Адрес, с которого открыт поток; null — не установлен. */
  ip: string | null;
  /**
   * Ключ потока (скан безопасности 25.11). Выдаётся первым кадром потока и
   * только его владельцу; POST сигналинга без него не принимается, а
   * отправителем сообщения сервер ставит устройство этого ключа. Прежде
   * отправителем считался `from`, который пишет сам клиент.
   */
  token: string;
  /**
   * Номер попытки, который назначил сервер. Следующая замена с того же
   * адреса называет ровно следующий номер. Чужое большое число не
   * записывается и deviceId не запирает.
   */
  attempt: number;
  /** Клиент доказал POST-ом, что ключ этого потока до него дошёл. */
  acked: boolean;
}

// Global singleton — works within a single Docker process
const globalForMesh = globalThis as typeof globalThis & {
  _meshConnections?: Map<string, SignalingConn>;
  _meshTokens?: Map<string, string>;
};
if (!globalForMesh._meshConnections) {
  globalForMesh._meshConnections = new Map();
}
const connections = globalForMesh._meshConnections;
if (!globalForMesh._meshTokens) {
  globalForMesh._meshTokens = new Map();
}
/** Ключ потока → deviceId. Запись живёт, пока жив поток этого ключа. */
const tokens = globalForMesh._meshTokens;

/** Ключ потока: 24 случайных байта, как у ключей статуса заявок. */
function newToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Жив ли поток: запись в закрытый поток бросает. */
function isAlive(conn: SignalingConn): boolean {
  try {
    conn.controller.enqueue(encoder.encode(': ping\n\n'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Зарегистрировать устройство. `null` — занято.
 *
 * Проверка безопасности 29.09 (#2073): раньше новая регистрация молча
 * перезаписывала старую. Узнав чужой deviceId (он приходит всем соседям в
 * `room-peers`), любой мог открыть поток под ним и получать адресованный ему
 * сигналинг — в том числе обмен, через который сосед доносит SOS.
 *
 * Живой поток заменяется только с того же адреса и только если номер
 * попытки — ровно следующий за серверным. Ключ потока при этом нужен, когда
 * клиент уже подтвердил, что получил его. Пока подтверждения нет (кадр
 * `session` до клиента не дошёл), тот же адрес забирает поток следующим
 * номером без ключа: иначе оборванный свой запрос держал бы deviceId, пока
 * поток не признают мёртвым. Чужой адрес не забирает поток даже с ключом.
 * Номер, который прислал клиент, сервер не запоминает: большое число не
 * запирает deviceId. Мёртвый поток заменяется без ключа, номер начинается
 * заново.
 */
export function registerDevice(
  deviceId: string,
  room: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  ip: string | null = null,
  supersede: string | null = null,
  attempt: number | null = null,
): { token: string; attempt: number } | null {
  const prev = connections.get(deviceId);
  const live = prev && prev.controller !== controller && isAlive(prev) ? prev : null;
  if (live) {
    const next = live.attempt + 1;
    const sameHolder = live.ip === ip
      && Number.isSafeInteger(next)
      && attempt === next
      && (supersede === live.token || !live.acked);
    if (!sameHolder) return null;
  }
  if (prev) tokens.delete(prev.token);
  const token = newToken();
  const storedAttempt = live ? live.attempt + 1 : 1;
  connections.set(deviceId, { deviceId, room, controller, ip, token, attempt: storedAttempt, acked: false });
  tokens.set(token, deviceId);
  broadcastToRoom(room, { type: 'peer-joined', deviceId }, deviceId);
  return { token, attempt: storedAttempt };
}

/** Клиент прислал ключ живого потока — кадр session до него дошёл. */
export function markSessionAcked(token: string): boolean {
  const deviceId = tokens.get(token);
  const conn = deviceId ? connections.get(deviceId) : undefined;
  if (!conn || conn.token !== token) return false;
  conn.acked = true;
  return true;
}

/** Номер попытки живого потока; null — устройства нет. */
export function liveAttempt(deviceId: string): number | null {
  return connections.get(deviceId)?.attempt ?? null;
}

/**
 * Устройство по ключу потока; null — ключа нет или поток заменён
 * переподключением (у нового потока новый ключ).
 */
export function senderOfToken(token: string): { deviceId: string; room: string } | null {
  if (typeof token !== 'string' || token.length < 16) return null;
  // Поиск по хеш-таблице, а не сверка строк в цикле: время ответа не зависит
  // от того, сколько символов ключа угадано.
  const deviceId = tokens.get(token);
  const conn = deviceId ? connections.get(deviceId) : undefined;
  if (!conn || conn.token !== token) return null;
  return { deviceId: conn.deviceId, room: conn.room };
}

/** Где зарегистрировано устройство; null — не на связи. */
export function roomOfDevice(deviceId: string): string | null {
  return connections.get(deviceId)?.room ?? null;
}

/**
 * Снять устройство. С `controller` снимается только ЭТОТ поток: закрытие
 * старого соединения после быстрого переподключения не должно выбрасывать
 * новое (раньше выбрасывало — сосед пропадал из меша до следующего входа).
 */
export function removeDevice(
  deviceId: string,
  controller?: ReadableStreamDefaultController<Uint8Array>,
): void {
  const conn = connections.get(deviceId);
  if (conn && (!controller || conn.controller === controller)) {
    broadcastToRoom(conn.room, { type: 'peer-left', deviceId }, deviceId);
    connections.delete(deviceId);
    tokens.delete(conn.token);
  }
}

export function sendToDevice(targetId: string, message: unknown): boolean {
  const conn = connections.get(targetId);
  if (!conn) return false;
  try {
    conn.controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`));
    return true;
  } catch {
    connections.delete(targetId);
    tokens.delete(conn.token);
    return false;
  }
}

// Соседство 3x3 (lib/mesh/rooms.ts): устройства из смежных ячеек видят
// друг друга — иначе граница ячейки разрезала бы группу на маршруте.
export function getRoomPeers(room: string, excludeId?: string): string[] {
  return Array.from(connections.values())
    .filter((c) => roomsAreNeighbors(room, c.room) && c.deviceId !== excludeId)
    .map((c) => c.deviceId);
}

function broadcastToRoom(room: string, message: unknown, excludeId?: string): void {
  // Кадр одинаков для всех получателей — кодируем один раз
  const frame = encoder.encode(`data: ${JSON.stringify(message)}\n\n`);
  for (const conn of connections.values()) {
    if (roomsAreNeighbors(room, conn.room) && conn.deviceId !== excludeId) {
      try {
        conn.controller.enqueue(frame);
      } catch {
        connections.delete(conn.deviceId);
        tokens.delete(conn.token);
      }
    }
  }
}
