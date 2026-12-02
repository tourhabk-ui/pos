// @vitest-environment node
/**
 * Снимок-улика без входа: пределы двух приёмников и приёмника самой проверки
 * (проверка пишущих маршрутов 02.12, lib/field/evidence-photo).
 *
 * До этого дня приёмники /api/field-check/photo и /api/safety/reports/photo
 * держал только потолок размера одного снимка: счёта не было ни на запись, ни
 * на адрес, снимок к записи, которой нет, оставался в хранилище, а «снимком»
 * считалось всё, что клиент так назвал. /api/field-check/report принимал
 * проверки без счёта и отдавал клиенту текст ошибки базы.
 *
 * Судится вызовом роутов с подменёнными базой и хранилищем (правило 13.10).
 * Что счёт под замком выдерживает гонку на настоящем сервере —
 * tests/integration/evidence-photo.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  s3Configured: true,
  poolQuery: vi.fn(),
  clientQuery: vi.fn(),
  uploadToS3: vi.fn(),
  deleteFromS3: vi.fn(),
}));

vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('@/lib/database', () => ({
  transaction: async <T>(run: (client: { query: typeof mocks.clientQuery }) => Promise<T>): Promise<T> =>
    run({ query: mocks.clientQuery }),
}));
vi.mock('@/lib/storage/s3', () => ({
  get isS3Configured() { return mocks.s3Configured; },
  uploadToS3: mocks.uploadToS3,
  deleteFromS3: mocks.deleteFromS3,
}));

import {
  EVIDENCE_PHOTO_MAX_BYTES, EVIDENCE_PHOTOS_PER_RECORD, readEvidenceImage,
} from '@/lib/field/evidence-photo';
import { isRecordRefusal } from '@/lib/offline/outbox';

const RECORD = '0b0e7a52-9d0c-4f61-8c57-3a6b1b1f0a11';

/** Первые байты настоящих форматов; приёмник сжатый снимок не разбирает, судит по ним. */
const HEAD = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d],
  webp: [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
  gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00],
} as const;

function bytes(kind: keyof typeof HEAD, size = 64): Buffer {
  const buf = Buffer.alloc(size, 0x20);
  Buffer.from(HEAD[kind]).copy(buf);
  return buf;
}

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let ipSeq = 0;
/** Свой адрес у каждого запроса: счёт частоты одного теста не мешает другому. */
const freshIp = (): string => `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

interface Db {
  /** Что ответит отсев до хранилища. */
  found: boolean;
  before: number;
  /** Сколько снимков насчитает транзакция под замком. */
  underLock: number;
  /** Ошибка вместо вставки. */
  insertError: (Error & { code?: string }) | null;
  roomError: (Error & { code?: string }) | null;
}

const db: Db = { found: true, before: 0, underLock: 0, insertError: null, roomError: null };

function pgError(message: string, code: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

beforeEach(() => {
  Object.assign(db, { found: true, before: 0, underLock: 0, insertError: null, roomError: null });
  mocks.s3Configured = true;
  mocks.poolQuery.mockReset().mockImplementation(async () => {
    if (db.roomError) throw db.roomError;
    return { rows: [{ found: db.found, n: db.before }] };
  });
  mocks.clientQuery.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    if (sql.includes('COUNT(*)')) return { rows: [{ n: db.underLock }] };
    if (sql.includes('INSERT INTO')) {
      if (db.insertError) throw db.insertError;
      return { rows: [{ id: 'photo-1' }] };
    }
    throw new Error(`тест не ждал запроса: ${sql}`);
  });
  mocks.uploadToS3.mockReset().mockImplementation(async (key: string) => ({ url: `https://s3.test/${key}`, key }));
  mocks.deleteFromS3.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => { vi.restoreAllMocks(); });

const insertCalls = () => mocks.clientQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO'));
const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0] ?? Infinity;

describe('снимок-улика: тип и размер — по байтам', () => {
  it('JPEG, PNG и WebP узнаются по байтам; тип и расширение берутся из них', () => {
    for (const [kind, mime, ext] of [
      ['jpeg', 'image/jpeg', 'jpg'], ['png', 'image/png', 'png'], ['webp', 'image/webp', 'webp'],
    ] as const) {
      const read = readEvidenceImage(bytes(kind).toString('base64'));
      expect(read.ok, kind).toBe(true);
      if (read.ok) expect([read.image.mime, read.image.ext]).toEqual([mime, ext]);
    }
  });

  it('SVG, GIF, текст и пустота — отказ словами, а не снимок', () => {
    for (const raw of [SVG, bytes('gif'), Buffer.from('просто текст, не снимок'), Buffer.alloc(0)]) {
      const read = readEvidenceImage(raw.toString('base64'));
      expect(read.ok).toBe(false);
      if (!read.ok) {
        expect(read.status).toBe(400);
        expect(read.error).toMatch(/[А-Яа-я]/);
      }
    }
  });

  it('ровно потолок проходит, на байт больше — 413', () => {
    expect(readEvidenceImage(bytes('jpeg', EVIDENCE_PHOTO_MAX_BYTES).toString('base64')).ok).toBe(true);
    const over = readEvidenceImage(bytes('jpeg', EVIDENCE_PHOTO_MAX_BYTES + 1).toString('base64'));
    expect(over).toMatchObject({ ok: false, status: 413 });
  });

  it('потолок — тот, под который жмёт телефон, а место на запись — вдвое больше трёх снимков формы', () => {
    expect(EVIDENCE_PHOTO_MAX_BYTES).toBe(1_200_000);
    expect(EVIDENCE_PHOTOS_PER_RECORD).toBe(6);
  });
});

const RECEIVERS = [
  {
    name: 'снимок к полевой проверке',
    path: '/api/field-check/photo',
    idField: 'check_id',
    keyPrefix: `field-check/${RECORD}/`,
    photoTable: 'route_field_check_photos',
    load: () => import('@/app/api/field-check/photo/route'),
  },
  {
    name: 'снимок к наблюдению с маршрута',
    path: '/api/safety/reports/photo',
    idField: 'report_id',
    keyPrefix: `trail-reports/${RECORD}/`,
    photoTable: 'trail_report_photos',
    load: () => import('@/app/api/safety/reports/photo/route'),
  },
] as const;

describe.each(RECEIVERS)('$name ($path)', ({ path, idField, keyPrefix, photoTable, load }) => {
  async function send(
    photo: Buffer,
    opts: { mime?: string; ip?: string; raw?: unknown } = {},
  ): Promise<{ status: number; body: { success?: boolean; error?: string; id?: string; stored?: string } }> {
    const { POST } = await load();
    const payload = opts.raw ?? { [idField]: RECORD, mime: opts.mime ?? 'image/jpeg', data: photo.toString('base64') };
    const res = await POST(new NextRequest(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': opts.ip ?? freshIp() },
      body: JSON.stringify(payload),
    }));
    return { status: res.status, body: await res.json() };
  }

  it('запись есть, место есть: снимок уходит в хранилище, строка — без байтов', async () => {
    const photo = bytes('jpeg');
    const res = await send(photo);
    expect(res).toEqual({ status: 200, body: { success: true, id: 'photo-1', stored: 's3' } });

    expect(mocks.uploadToS3).toHaveBeenCalledTimes(1);
    const [key, sent, type] = mocks.uploadToS3.mock.calls[0]!;
    expect(String(key).startsWith(keyPrefix)).toBe(true);
    expect(String(key).endsWith('.jpg')).toBe(true);
    expect(Buffer.compare(sent as Buffer, photo)).toBe(0);
    expect(type).toBe('image/jpeg');

    const [sql, params] = insertCalls()[0]!;
    expect(String(sql)).toContain(photoTable);
    expect(params).toEqual([RECORD, 'image/jpeg', null, photo.length, `https://s3.test/${key}`, key]);
    expect(mocks.deleteFromS3).not.toHaveBeenCalled();
  });

  it('есть ли запись, спрашивается ДО хранилища, а счёт идёт под замком до вставки', async () => {
    await send(bytes('jpeg'));
    expect(order(mocks.poolQuery)).toBeLessThan(order(mocks.uploadToS3));
    const tx = mocks.clientQuery.mock.calls.map(([sql]) => String(sql));
    expect(tx).toHaveLength(3);
    expect(tx[0]).toContain('pg_advisory_xact_lock');
    expect(tx[1]).toContain('COUNT(*)');
    expect(tx[2]).toContain('INSERT INTO');
    // Замок и счёт — по той же записи, к которой пишется снимок.
    for (const [, params] of mocks.clientQuery.mock.calls.slice(0, 2)) expect(params).toEqual([RECORD]);
  });

  it('записи нет — 400, в хранилище не ушло ничего', async () => {
    db.found = false;
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    expect(mocks.clientQuery).not.toHaveBeenCalled();
  });

  it('у записи уже шесть снимков — 409 до хранилища; при пяти снимок проходит', async () => {
    db.before = EVIDENCE_PHOTOS_PER_RECORD;
    const full = await send(bytes('jpeg'));
    expect(full.status).toBe(409);
    expect(full.body.error).toContain(String(EVIDENCE_PHOTOS_PER_RECORD));
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    expect(mocks.clientQuery).not.toHaveBeenCalled();

    db.before = EVIDENCE_PHOTOS_PER_RECORD - 1;
    db.underLock = EVIDENCE_PHOTOS_PER_RECORD - 1;
    expect((await send(bytes('jpeg'))).status).toBe(200);
  });

  it('место кончилось, пока снимок шёл в хранилище: строки нет, файл убран', async () => {
    db.before = EVIDENCE_PHOTOS_PER_RECORD - 1;
    db.underLock = EVIDENCE_PHOTOS_PER_RECORD;
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(409);
    expect(insertCalls()).toHaveLength(0);
    const [key] = mocks.uploadToS3.mock.calls[0]!;
    expect(mocks.deleteFromS3).toHaveBeenCalledWith(key);
  });

  it('запись удалили между отсевом и вставкой (23503) — 400, файл убран', async () => {
    db.insertError = pgError(`insert or update on table "${photoTable}" violates foreign key constraint`, '23503');
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(400);
    expect(res.body.error).not.toContain(photoTable);
    const [key] = mocks.uploadToS3.mock.calls[0]!;
    expect(mocks.deleteFromS3).toHaveBeenCalledWith(key);
  });

  it('база отказала на вставке: 502 без текста базы, SQLSTATE в логе, файл убран', async () => {
    db.insertError = pgError(`new row for relation "${photoTable}" violates check constraint "byte_size_check"`, '23514');
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatch(/[А-Яа-я]/);
    expect(res.body.error).not.toContain(photoTable);
    expect(res.body.error).not.toContain('constraint');
    const logged = vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('SQLSTATE=23514');
    const [key] = mocks.uploadToS3.mock.calls[0]!;
    expect(mocks.deleteFromS3).toHaveBeenCalledWith(key);
  });

  it('база не ответила на отсеве — 502, а не «записи нет»; хранилище не тронуто', async () => {
    db.roomError = pgError('connection terminated unexpectedly', '08006');
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(502);
    expect(res.body.error).not.toContain('connection');
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    const logged = vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('SQLSTATE=08006');
  });

  it('файл не убрался из хранилища — это тоже в логе, ответ прежний', async () => {
    db.underLock = EVIDENCE_PHOTOS_PER_RECORD;
    mocks.deleteFromS3.mockRejectedValue(new Error('хранилище молчит'));
    const res = await send(bytes('jpeg'));
    expect(res.status).toBe(409);
    const logged = vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('хранилище молчит');
  });

  it('хранилище не настроено — снимок принят байтами в базу', async () => {
    mocks.s3Configured = false;
    const photo = bytes('jpeg');
    const res = await send(photo);
    expect(res).toEqual({ status: 200, body: { success: true, id: 'photo-1', stored: 'db' } });
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    const [, params] = insertCalls()[0]!;
    expect(Buffer.compare(params[2] as Buffer, photo)).toBe(0);
    expect(params.slice(3)).toEqual([photo.length, null, null]);
  });

  it('хранилище отказало — улика не теряется: байтами в базу, отказ назван в логе', async () => {
    mocks.uploadToS3.mockRejectedValue(new Error('S3 503'));
    const photo = bytes('jpeg');
    const res = await send(photo);
    expect(res.body).toMatchObject({ success: true, stored: 'db' });
    const [, params] = insertCalls()[0]!;
    expect(Buffer.compare(params[2] as Buffer, photo)).toBe(0);
    expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('S3 503');
  });

  it('тип берётся из байтов: PNG, названный JPEG, пишется как PNG', async () => {
    await send(bytes('png'), { mime: 'image/jpeg' });
    const [key, , type] = mocks.uploadToS3.mock.calls[0]!;
    expect(String(key).endsWith('.png')).toBe(true);
    expect(type).toBe('image/png');
    expect(insertCalls()[0]![1][1]).toBe('image/png');
  });

  it('не снимок под именем снимка — 400, ни базы, ни хранилища', async () => {
    for (const raw of [SVG, bytes('gif'), Buffer.from('<html><script>alert(1)</script></html>')]) {
      const res = await send(raw, { mime: 'image/png' });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    expect(mocks.clientQuery).not.toHaveBeenCalled();
  });

  it('запрос не по форме — 400 по-русски, ни базы, ни хранилища', async () => {
    for (const raw of [{}, { [idField]: 'не-uuid', mime: 'image/jpeg', data: bytes('jpeg').toString('base64') },
      { [idField]: RECORD, mime: 'image/svg+xml', data: SVG.toString('base64') }, 'строка вместо объекта']) {
      const res = await send(bytes('jpeg'), { raw });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/^Некорректный запрос/);
    }
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
  });

  it('больше потолка — 413, ровно потолок — принят', async () => {
    const over = await send(bytes('jpeg', EVIDENCE_PHOTO_MAX_BYTES + 1));
    expect(over.status).toBe(413);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect((await send(bytes('jpeg', EVIDENCE_PHOTO_MAX_BYTES))).status).toBe(200);
  });

  it('частота с адреса: предел исчерпан — 429, с другого адреса снимок проходит', async () => {
    const { PHOTOS_PER_HOUR } = await load();
    const ip = freshIp();
    // Счёт идёт по каждому запросу, принят он или нет: мусор тоже тратит предел.
    for (let i = 0; i < PHOTOS_PER_HOUR; i++) {
      expect((await send(SVG, { ip })).status, `запрос ${i + 1}`).toBe(400);
    }
    const stopped = await send(bytes('jpeg'), { ip });
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toMatch(/[А-Яа-я]/);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect(mocks.uploadToS3).not.toHaveBeenCalled();
    expect((await send(bytes('jpeg'))).status).toBe(200);
  });

  it('предел частоты не ниже честного: три снимка формы на каждую запись, что пускает приёмник записи', async () => {
    const { PHOTOS_PER_HOUR } = await load();
    const parentsPerHour = path === '/api/field-check/photo'
      ? (await import('@/app/api/field-check/report/route')).CHECKS_PER_HOUR
      // Родитель наблюдений пускает пять в час с адреса (app/api/safety/reports).
      : 5;
    expect(PHOTOS_PER_HOUR).toBeGreaterThanOrEqual(parentsPerHour * 3);
  });
});

describe('ответы приёмников и очередь телефона (lib/offline/outbox)', () => {
  it('429 и 502 очередь досылает позже; 400, 409 и 413 — «не принято» навсегда', () => {
    for (const later of [429, 502]) expect(isRecordRefusal(later), String(later)).toBe(false);
    for (const never of [400, 409, 413]) expect(isRecordRefusal(never), String(never)).toBe(true);
  });
});

describe('приёмник полевой проверки (/api/field-check/report)', () => {
  const CHECK = { target_kind: 'route', target_id: '42', verdict: 'confirmed' };

  async function send(payload: unknown, ip: string = freshIp()) {
    const { POST } = await import('@/app/api/field-check/report/route');
    const res = await POST(new NextRequest('http://localhost/api/field-check/report', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': ip },
      body: JSON.stringify(payload),
    }));
    return { status: res.status, body: await res.json() as { success?: boolean; error?: string; id?: string | null } };
  }

  it('проверка принимается, как раньше', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [{ id: 'check-1' }] });
    expect(await send(CHECK)).toEqual({ status: 200, body: { success: true, id: 'check-1' } });
  });

  it('частота с адреса: после предела — 429 без записи, с другого адреса проверка проходит', async () => {
    const { CHECKS_PER_HOUR } = await import('@/app/api/field-check/report/route');
    mocks.poolQuery.mockResolvedValue({ rows: [{ id: 'check-1' }] });
    const ip = freshIp();
    for (let i = 0; i < CHECKS_PER_HOUR; i++) {
      expect((await send(CHECK, ip)).status, `запрос ${i + 1}`).toBe(200);
    }
    mocks.poolQuery.mockClear();
    const stopped = await send(CHECK, ip);
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toMatch(/[А-Яа-я]/);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect((await send(CHECK)).status).toBe(200);
  });

  it('база отказала: 502 без текста базы, SQLSTATE в логе', async () => {
    mocks.poolQuery.mockRejectedValue(
      pgError('new row for relation "route_field_checks" violates check constraint "route_field_checks_verdict_check"', '23514'),
    );
    const res = await send(CHECK);
    expect(res.status).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatch(/[А-Яа-я]/);
    expect(res.body.error).not.toContain('route_field_checks');
    expect(res.body.error).not.toContain('constraint');
    expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('SQLSTATE=23514');
  });
});
