import { NextRequest } from 'next/server';
import {
  registerDevice,
  removeDevice,
  sendToDevice,
  getRoomPeers,
  roomOfDevice,
  senderOfToken,
  markSessionAcked,
  liveAttempt,
} from '@/lib/mesh/signaling-store';
import { roomsAreNeighbors } from '@/lib/mesh/rooms';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';

export const runtime = 'nodejs'; // SSE requires Node.js runtime

/**
 * Проверка безопасности 29.09 (#2073). Роут публичный by design (меш для
 * анонимов, public-api-routes), но до этого дня не проверял ничего:
 * произвольный deviceId и комната, пересылка сообщения любого размера на
 * любой deviceId с любого конца края, без потолка частоты. Теперь:
 *   - deviceId и комната — ограниченной формы;
 *   - занятый чужой deviceId не перехватывается (см. registerDevice);
 *   - сообщение идёт только между СОСЕДНИМИ комнатами: отправитель обязан
 *     быть на связи рядом с получателем;
 *   - размер и частота ограничены на адрес.
 * Клиент меша (lib/mesh/volcano-mesh) всему этому уже соответствует.
 *
 * Скан безопасности 25.11. Отправителем всё ещё считался `from`, который пишет
 * клиент, а пересылалось любое JSON-сообщение: посторонний, открыв поток
 * рядом, слал соседям поддельные `peer-left` и `room-peers` от имени сервера
 * и рвал меш, по которому идёт SOS. Теперь:
 *   - первым кадром поток получает свой ключ (`session`), и POST без ключа
 *     живого потока не принимается;
 *   - отправителя ставит сервер — устройство этого ключа, `from` клиента
 *     отбрасывается;
 *   - пересылаются только `offer`, `answer` и `ice`, и только их поля:
 *     события сервера (`room-peers`, `peer-joined`, `peer-left`) клиент
 *     подделать больше не может.
 * Сторож: tests/unit/security-audit-2073.test.ts.
 */
const DEVICE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ROOM_RE = /^vol--?\d{1,4}--?\d{1,5}$/;
const MAX_MESSAGE_BYTES = 64 * 1024;
/** Что клиент вправе переслать соседу: только обмен WebRTC. */
const RELAY_TYPES = new Set(['offer', 'answer', 'ice']);
const connectLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });
// ICE-кандидаты идут пачками по нескольку десятков на соседа — потолок щедрый.
const relayLimiter = createRateLimiter({ windowMs: 60_000, max: 600 });

export async function GET(req: NextRequest): Promise<Response> {
  const deviceId = req.nextUrl.searchParams.get('deviceId');
  const room = req.nextUrl.searchParams.get('room');

  if (!deviceId || !room) {
    return new Response('Missing deviceId or room', { status: 400 });
  }
  if (!DEVICE_RE.test(deviceId) || !ROOM_RE.test(room)) {
    return new Response('Invalid deviceId or room', { status: 400 });
  }
  const ip = getClientIp(req.headers);
  if (!connectLimiter.check(`mesh-connect:${ip}`)) {
    return new Response('Too many connections', { status: 429 });
  }
  // Ключ прошлого потока — только заголовок. В адресе запроса его нет:
  // адрес остаётся в логах прокси и в скопированной ссылке, а ключ
  // подписывает POST сигналинга. Кривой заголовок — как будто его нет.
  const supersedeHeader = req.headers.get('x-mesh-supersede');
  const supersede = supersedeHeader !== null && /^[A-Za-z0-9_-]{16,128}$/.test(supersedeHeader)
    ? supersedeHeader
    : null;
  const attemptHeader = req.headers.get('x-mesh-attempt');
  const attempt = attemptHeader !== null && /^[1-9]\d{0,15}$/.test(attemptHeader)
    ? Number(attemptHeader)
    : null;
  const attemptNum = attempt !== null && Number.isSafeInteger(attempt) ? attempt : null;

  const encoder = new TextEncoder();
  let keepalive: ReturnType<typeof setInterval>;
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  let taken = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      const session = registerDevice(deviceId, room, controller, ip, supersede, attemptNum);
      if (!session) {
        taken = true;
        controller.close();
        return;
      }

      // Ключ — первым кадром и только в этот поток: им клиент подписывает
      // свои сообщения соседям (POST ниже). Номер попытки назначает сервер.
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: 'session', token: session.token, attempt: session.attempt })}\n\n`),
      );

      const peers = getRoomPeers(room, deviceId);
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: 'room-peers', peers })}\n\n`),
      );

      keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          clearInterval(keepalive);
        }
      }, 25000);
    },
    cancel() {
      clearInterval(keepalive);
      if (ctrl) removeDevice(deviceId, ctrl);
    },
  });

  if (taken) {
    const current = liveAttempt(deviceId);
    const next = current == null ? null : current + 1;
    return new Response('Device id is in use', {
      status: 409,
      headers: next != null && Number.isSafeInteger(next)
        ? { 'X-Mesh-Next-Attempt': String(next) }
        : {},
    });
  }

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const ip = getClientIp(req.headers);
  if (!relayLimiter.check(`mesh-relay:${ip}`)) {
    return new Response('Too many messages', { status: 429 });
  }

  const raw = await req.text().catch(() => '');
  if (raw.length > MAX_MESSAGE_BYTES) return new Response('Message too large', { status: 413 });

  let body: { token?: unknown; to?: unknown; message?: unknown; ack?: unknown };
  try {
    body = JSON.parse(raw) as { token?: unknown; to?: unknown; message?: unknown; ack?: unknown };
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const { token, to, message } = body;
  // Подтверждение, что кадр session дошёл. Без адресата: соседа может ещё не быть.
  if (body.ack === true) {
    if (typeof token !== 'string' || !senderOfToken(token)) {
      return new Response('Unknown session', { status: 401 });
    }
    markSessionAcked(token);
    return Response.json({ acked: true });
  }
  if (typeof to !== 'string' || !DEVICE_RE.test(to) || !message || typeof message !== 'object') {
    return new Response('Missing to/message', { status: 400 });
  }

  // Отправитель — устройство живого потока с этим ключом, а не `from` из
  // сообщения. Он обязан быть на связи в соседней с получателем комнате.
  if (typeof token !== 'string') return new Response('Unknown session', { status: 401 });
  const sender = senderOfToken(token);
  if (!sender) return new Response('Unknown session', { status: 401 });
  markSessionAcked(token);

  const m = message as { type?: unknown; sdp?: unknown; candidate?: unknown };
  if (typeof m.type !== 'string' || !RELAY_TYPES.has(m.type)) {
    return Response.json({ delivered: false });
  }

  const toRoom = roomOfDevice(to);
  if (!toRoom || to === sender.deviceId || !roomsAreNeighbors(sender.room, toRoom)) {
    return Response.json({ delivered: false });
  }

  // Пересылается только то, что нужно WebRTC: тип, отправитель от сервера и
  // описание сессии либо ICE-кандидат.
  const forwarded =
    m.type === 'ice'
      ? { type: 'ice', from: sender.deviceId, candidate: m.candidate }
      : { type: m.type, from: sender.deviceId, sdp: m.sdp };

  const delivered = sendToDevice(to, forwarded);
  return Response.json({ delivered });
}
