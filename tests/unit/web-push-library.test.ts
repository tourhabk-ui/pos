/**
 * Отправка push настоящей библиотекой web-push, без её подмены.
 *
 * web-push 4 убрал экспорт по умолчанию, а типы остались от 3.6 и его обещают:
 * tsc был зелёным, а отправка падала бы на `undefined`. Поэтому здесь
 * подменены только база, настройки получателя и сеть (`https.request`).
 */
import { EventEmitter } from 'node:events';
import { createECDH, randomBytes } from 'node:crypto';
import https from 'node:https';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/notifications/preferences-gate', () => ({
  checkNotificationAllowed: async () => ({ verdict: 'send' }),
}));

function subscription() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    id: 'sub-1',
    endpoint: 'https://push.example.com/p/1',
    p256dh: ecdh.getPublicKey('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

/** Служба push отвечает `status`; что ей послали, видно в возвращённом массиве. */
function pushServiceAnswers(status: number) {
  const sent: Array<{ headers: Record<string, unknown>; bytes: number }> = [];
  vi.spyOn(https, 'request').mockImplementation(((...args: unknown[]) => {
    const options = args.find((a) => typeof a === 'object' && a !== null && 'headers' in a) as {
      headers: Record<string, unknown>;
    };
    const onResponse = args.find((a) => typeof a === 'function') as (res: EventEmitter) => void;
    const req = new EventEmitter() as EventEmitter & { write: (b: Buffer) => void; end: () => void };
    let bytes = 0;
    req.write = (b) => { bytes += b.length; };
    req.end = () => {
      sent.push({ headers: options.headers, bytes });
      const res = Object.assign(new EventEmitter(), { statusCode: status, headers: {} });
      onResponse(res);
      res.emit('end');
    };
    return req;
  }) as unknown as typeof https.request);
  return sent;
}

async function send() {
  const { sendPushToUser } = await import('@/lib/notifications/web-push');
  await sendPushToUser('user-1', { title: 'Проба', body: 'Текст' }, { kind: 'transactional' });
}

const written = () => query.mock.calls.map((c) => String(c[0])).filter((sql) => !/^\s*SELECT/.test(sql));

describe('push уходит настоящей библиотекой', () => {
  beforeEach(async () => {
    const { generateVAPIDKeys } = await import('web-push');
    const keys = generateVAPIDKeys();
    vi.stubEnv('NEXT_PUBLIC_VAPID_KEY', keys.publicKey);
    vi.stubEnv('VAPID_PRIVATE_KEY', keys.privateKey);
    vi.stubEnv('VAPID_EMAIL', 'mailto:test@example.com');
    vi.resetModules();
    query.mockReset();
    query.mockImplementation(async (sql: string) => ({ rows: /^\s*SELECT/.test(sql) ? [subscription()] : [] }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('принято службой: сообщение зашифровано, подписано, подписка отмечена живой', async () => {
    const sent = pushServiceAnswers(201);
    await send();
    expect(sent).toHaveLength(1);
    expect(sent[0].bytes).toBeGreaterThan(0);
    expect(sent[0].headers['Content-Encoding']).toBe('aes128gcm');
    expect(String(sent[0].headers.Authorization)).toMatch(/^vapid t=/);
    expect(written()).toEqual([expect.stringMatching(/UPDATE push_subscriptions SET last_used/)]);
  });

  it('410 — подписка истекла и удаляется', async () => {
    pushServiceAnswers(410);
    await send();
    expect(written()).toEqual([expect.stringMatching(/DELETE FROM push_subscriptions/)]);
  });
});
