/**
 * Проверка безопасности SOS, позиции туриста и меша (issue #2073, 29.09).
 *
 * Две находки, починенные в этом PR, и сторожа к ним:
 *
 * 1. GET /api/safety/register/[id] отдавал ФИО и телефоны группы, годы
 *    рождения и экстренный контакт любому залогиненному с чужим UUID.
 *    Теперь — владелец или администратор, остальным 404 (как «нет такой»).
 *
 * 2. Меш-сигналинг (/api/mesh/signal) позволял перехватить чужой deviceId
 *    новой регистрацией и слать сообщения на любой deviceId края. Теперь
 *    живой чужой поток не перезаписывается, закрытие старого потока не
 *    выбрасывает новый, а сообщение идёт только между соседними комнатами.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { canReadRegistration } from '@/lib/safety/registration-read';
import {
  registerDevice,
  removeDevice,
  roomOfDevice,
  markSessionAcked,
  liveAttempt,
} from '@/lib/mesh/signaling-store';
import { GET as signalGet, POST as signalPost } from '@/app/api/mesh/signal/route';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

describe('чтение регистрации маршрута', () => {
  it('владелец и администратор читают, остальные — нет', () => {
    expect(canReadRegistration({ userId: 'u1', role: 'tourist' }, 'u1')).toBe(true);
    expect(canReadRegistration({ userId: 'admin-1', role: 'admin' }, 'u1')).toBe(true);
    expect(canReadRegistration({ userId: 'u2', role: 'tourist' }, 'u1')).toBe(false);
    expect(canReadRegistration({ userId: 'u2', role: 'operator' }, 'u1')).toBe(false);
  });
  it('регистрацию без аккаунта по UUID читает только администратор', () => {
    expect(canReadRegistration({ userId: 'u2', role: 'tourist' }, null)).toBe(false);
    expect(canReadRegistration({ userId: 'a', role: 'admin' }, null)).toBe(true);
  });
  it('роут требует вход, сверяет владельца и чужому отвечает 404, а не 403', () => {
    const src = read('app/api/safety/register/[id]/route.ts');
    expect(src).toMatch(/await requireAuth\(request\)/);
    expect(src).toMatch(/canReadRegistration\(\{ userId: auth\.userId, role: auth\.role \}, row\.user_id \?\? null\)/);
    const deny = src.slice(src.indexOf('canReadRegistration({'), src.indexOf('canReadRegistration({') + 200);
    expect(deny).toMatch(/status: 404/);
    // user_id в ответ не уходит
    expect(src).toMatch(/const \{ user_id: _owner, \.\.\.reg \} = row;/);
  });
});

function ctrl(alive = true) {
  return {
    enqueue: vi.fn(() => { if (!alive) throw new Error('closed'); }),
  } as unknown as ReadableStreamDefaultController<Uint8Array>;
}

describe('меш: чужой deviceId не перехватывается', () => {
  const ids = ['victim', 'thief', 'near', 'far', 'x'];
  afterEach(() => ids.forEach((id) => removeDevice(id)));

  it('живой поток с другого адреса не перезаписывается', () => {
    const victimCtrl = ctrl();
    expect(registerDevice('victim', 'vol-532-1588', victimCtrl, '10.0.0.1')).not.toBeNull();
    expect(registerDevice('victim', 'vol-600-1600', ctrl(), '10.9.9.9')).toBeNull();
    expect(roomOfDevice('victim')).toBe('vol-532-1588');
  });

  it('ещё не подтверждённый свой поток забирает следующий номер, чужой номер — нет', () => {
    const first = registerDevice('victim', 'vol-532-1588', ctrl(), '10.0.0.1');
    expect(first?.attempt).toBe(1);
    expect(registerDevice('victim', 'vol-533-1588', ctrl(), '10.0.0.1')).toBeNull();
    expect(registerDevice('victim', 'vol-533-1588', ctrl(), '10.0.0.1', null, Number.MAX_SAFE_INTEGER)).toBeNull();
    expect(liveAttempt('victim')).toBe(1);
    const replaced = registerDevice('victim', 'vol-533-1588', ctrl(), '10.0.0.1', null, 2);
    expect(replaced?.attempt).toBe(2);
    expect(roomOfDevice('victim')).toBe('vol-533-1588');
  });

  it('подтверждённый поток без своего ключа не отдаётся, мёртвый — отдаётся', () => {
    const first = registerDevice('victim', 'vol-532-1588', ctrl(), '10.0.0.1')!;
    expect(markSessionAcked(first.token)).toBe(true);
    expect(registerDevice('victim', 'vol-533-1588', ctrl(), '10.0.0.1', null, 2)).toBeNull();
    expect(registerDevice('victim', 'vol-533-1588', ctrl(), '10.0.0.1', first.token, 2)?.attempt).toBe(2);
    const dead = ctrl(false);
    registerDevice('x', 'vol-532-1588', dead, '10.0.0.2');
    const again = registerDevice('x', 'vol-532-1588', ctrl(), '10.0.0.3', null, Number.MAX_SAFE_INTEGER);
    expect(again?.attempt).toBe(1);
  });

  it('опоздавший запрос со старым номером не подменяет живой поток', () => {
    const newer = ctrl();
    const older = ctrl();
    const session = registerDevice('victim', 'vol-532-1588', newer, '10.0.0.1');
    expect(session).not.toBeNull();
    expect(registerDevice('victim', 'vol-532-1588', older, '10.0.0.1', null, 1)).toBeNull();
    expect(registerDevice('victim', 'vol-532-1588', older, '10.0.0.1', session!.token, 1)).toBeNull();
    expect(roomOfDevice('victim')).toBe('vol-532-1588');
    removeDevice('victim', older);
    expect(roomOfDevice('victim')).toBe('vol-532-1588');
    removeDevice('victim', newer);
    expect(roomOfDevice('victim')).toBeNull();
  });

  it('ключ живого потока с чужого адреса его не забирает', () => {
    const first = ctrl();
    const session = registerDevice('victim', 'vol-532-1588', first, '10.0.0.1');
    expect(registerDevice('victim', 'vol-532-1588', ctrl(), '10.9.9.9', session!.token, 2)).toBeNull();
    expect(roomOfDevice('victim')).toBe('vol-532-1588');
  });

  it('закрытие старого потока не выбрасывает новый', () => {
    const oldCtrl = ctrl();
    const newCtrl = ctrl();
    const first = registerDevice('victim', 'vol-532-1588', oldCtrl, '10.0.0.1')!;
    registerDevice('victim', 'vol-532-1588', newCtrl, '10.0.0.1', null, 2);
    removeDevice('victim', oldCtrl);
    expect(roomOfDevice('victim')).toBe('vol-532-1588');
    removeDevice('victim', newCtrl);
    expect(roomOfDevice('victim')).toBeNull();
  });
});

function signalReq(body: unknown, ip = '10.1.1.1'): NextRequest {
  return new Request('https://vedarai.ru/api/mesh/signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

describe('меш: сообщение только между соседями', () => {
  const ids = ['near', 'far', 'victim'];
  afterEach(() => ids.forEach((id) => removeDevice(id)));

  it('сосед доставляет, дальний и без ключа — нет', async () => {
    const victimCtrl = ctrl();
    registerDevice('victim', 'vol-532-1588', victimCtrl, '10.0.0.1');
    const near = registerDevice('near', 'vol-533-1589', ctrl(), '10.0.0.2')!;
    const far = registerDevice('far', 'vol-600-1600', ctrl(), '10.0.0.3')!;

    const ok = await (await signalPost(signalReq({ token: near.token, to: 'victim', message: { type: 'offer', sdp: {} } }))).json();
    expect(ok.delivered).toBe(true);

    const farRes = await (await signalPost(signalReq({ token: far.token, to: 'victim', message: { type: 'offer', sdp: {} } }))).json();
    expect(farRes.delivered).toBe(false);

    // Без ключа живого потока — отказ, даже если `from` назван соседом.
    const ghost = await signalPost(signalReq({ to: 'victim', message: { type: 'offer', from: 'near' } }));
    expect(ghost.status).toBe(401);
    const forged = await signalPost(signalReq({ token: 'x'.repeat(32), to: 'victim', message: { type: 'offer', from: 'near' } }));
    expect(forged.status).toBe(401);
  });

  it('слишком большое сообщение — 413', async () => {
    const res = await signalPost(signalReq({ to: 'victim', message: { from: 'near', blob: 'x'.repeat(70 * 1024) } }));
    expect(res.status).toBe(413);
  });
});

/** Кадры, ушедшие в поток: разобранные JSON из `data: ...`. */
function frames(c: ReturnType<typeof ctrl>): Array<Record<string, unknown>> {
  const enqueue = (c as unknown as { enqueue: { mock: { calls: unknown[][] } } }).enqueue;
  const dec = new TextDecoder();
  return enqueue.mock.calls
    .map((call) => dec.decode(call[0] as Uint8Array))
    .filter((t) => t.startsWith('data: '))
    .map((t) => JSON.parse(t.slice(6)) as Record<string, unknown>);
}

describe('меш: отправителя ставит сервер, пересылается только обмен WebRTC (скан 25.11)', () => {
  const ids = ['near', 'victim', 'other'];
  afterEach(() => ids.forEach((id) => removeDevice(id)));

  it('`from` из сообщения заменяется устройством ключа', async () => {
    const victimCtrl = ctrl();
    registerDevice('victim', 'vol-532-1588', victimCtrl, '10.0.0.1');
    const near = registerDevice('near', 'vol-533-1589', ctrl(), '10.0.0.2')!;
    registerDevice('other', 'vol-532-1588', ctrl(), '10.0.0.4');

    await signalPost(signalReq({ token: near.token, to: 'victim', message: { type: 'ice', from: 'other', candidate: { candidate: 'c' }, extra: 'x' } }));
    const last = frames(victimCtrl).at(-1)!;
    expect(last).toEqual({ type: 'ice', from: 'near', candidate: { candidate: 'c' } });
  });

  it('события сервера подделать нельзя', async () => {
    const victimCtrl = ctrl();
    registerDevice('victim', 'vol-532-1588', victimCtrl, '10.0.0.1');
    const near = registerDevice('near', 'vol-533-1589', ctrl(), '10.0.0.2')!;
    const before = frames(victimCtrl).length;

    for (const type of ['peer-left', 'room-peers', 'peer-joined', 'session']) {
      const res = await (await signalPost(signalReq({ token: near.token, to: 'victim', message: { type, deviceId: 'other', peers: ['x'] } }))).json();
      expect(res.delivered, type).toBe(false);
    }
    expect(frames(victimCtrl).length).toBe(before);
  });

  it('переподключение выдаёт новый ключ, старый больше не принимается', async () => {
    registerDevice('victim', 'vol-532-1588', ctrl(), '10.0.0.1');
    const first = registerDevice('near', 'vol-533-1589', ctrl(), '10.0.0.2')!;
    markSessionAcked(first.token);
    const second = registerDevice('near', 'vol-533-1589', ctrl(), '10.0.0.2', first.token, 2)!;
    expect(second.token).not.toBe(first.token);
    const stale = await signalPost(signalReq({ token: first.token, to: 'victim', message: { type: 'offer', sdp: {} } }));
    expect(stale.status).toBe(401);
  });
});

describe('меш: ключ потока не принимается из адреса запроса', () => {
  const ids = ['q-victim', 'q-open'];
  afterEach(() => ids.forEach((id) => removeDevice(id)));

  function signalOpen(url: string, headers: Record<string, string>): Promise<Response> {
    return signalGet(new NextRequest(url, { headers }));
  }

  it('подтверждённый поток не отдаётся по ключу в адресе и отдаётся по заголовку', async () => {
    const ip = '10.4.4.4';
    const first = registerDevice('q-victim', 'vol-532-1588', ctrl(), ip)!;
    markSessionAcked(first.token);
    const base = 'https://vedarai.ru/api/mesh/signal?deviceId=q-victim&room=vol-533-1588';

    const viaQuery = await signalOpen(`${base}&supersede=${encodeURIComponent(first.token)}`, {
      'x-real-ip': ip,
      'x-mesh-attempt': '2',
    });
    expect(viaQuery.status).toBe(409);
    expect(viaQuery.headers.get('X-Mesh-Next-Attempt')).toBe('2');
    expect(liveAttempt('q-victim')).toBe(1);

    const viaHeader = await signalOpen(base, {
      'x-real-ip': ip,
      'x-mesh-attempt': '2',
      'x-mesh-supersede': first.token,
    });
    expect(viaHeader.status).toBe(200);
    expect(liveAttempt('q-victim')).toBe(2);
    const reader = viaHeader.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    const text = new TextDecoder().decode(value);
    expect(text).toContain('"type":"session"');
    expect(text).toContain('"attempt":2');
    expect(text).not.toContain(first.token);
  });

  it('неподтверждённый свой поток забирает следующий номер без ключа', async () => {
    const ip = '10.4.4.5';
    registerDevice('q-open', 'vol-532-1588', ctrl(), ip);
    const res = await signalOpen('https://vedarai.ru/api/mesh/signal?deviceId=q-open&room=vol-533-1588', {
      'x-real-ip': ip,
      'x-mesh-attempt': '2',
    });
    expect(res.status).toBe(200);
    expect(roomOfDevice('q-open')).toBe('vol-533-1588');
    await res.body?.cancel();
  });

  it('POST с ack помечает поток, без ключа — 401', async () => {
    const first = registerDevice('q-open', 'vol-532-1588', ctrl(), '10.4.4.6')!;
    const missing = await signalPost(signalReq({ ack: true }));
    expect(missing.status).toBe(401);
    const ok = await signalPost(signalReq({ token: first.token, ack: true }));
    expect((await ok.json()).acked).toBe(true);
    expect(registerDevice('q-open', 'vol-533-1588', ctrl(), '10.4.4.6', null, 2)).toBeNull();
  });
});
