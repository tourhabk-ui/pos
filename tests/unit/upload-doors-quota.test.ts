/**
 * #3961, шаг 4: предел загрузок стоит на КАЖДОЙ двери, где вошедший пишет
 * файл в хранилище (проверка безопасности #4027 нашла обход соседней дверью).
 *
 * Каждый роут вызывается целиком с настоящим снимком (sharp); ворота
 * загрузки подменены отказом 429. Судится: ответ — 429 словами ворот, в
 * хранилище не ушло ни байта, ворота спрошены с числом файлов запроса и тем,
 * кто вошёл. Новая дверь записи в хранилище без ворот — красный блок
 * «перепись дверей» ниже.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { NextResponse, type NextRequest } from 'next/server';

const s3 = vi.hoisted(() => ({
  upload: vi.fn(async (key: string) => ({ url: `https://s3.twcstorage.ru/bucket/${key}`, key })),
}));
const gate = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/lib/storage/s3', () => ({ isS3Configured: true, uploadToS3: s3.upload, deleteFromS3: vi.fn(async () => undefined) }));
vi.mock('@/lib/operators/cabinet-quotas', () => ({ uploadGate: gate.fn }));
vi.mock('@/lib/database', () => ({
  query: vi.fn(async (sql: string) => (/FROM operator_bookings/.test(sql) ? { rows: [{ id: 1 }] } : { rows: [], rowCount: 0 })),
}));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (sql: string) => {
      if (/FROM places WHERE id/.test(sql)) return { rows: [{ id: 'vulkan-gorelyj' }] };
      if (/COUNT\(\*\)::text as n FROM user_place_photos/.test(sql)) return { rows: [{ n: '0' }] };
      return { rows: [], rowCount: 0 };
    }),
  },
}));
vi.mock('@/lib/auth/middleware', () => {
  const who = vi.fn(async () => ({ userId: 'u-1', role: 'tourist' }));
  return { requireRole: who, requireOperator: who, requireAuth: who, requireAdmin: who };
});

import { POST as tourPhoto } from '@/app/api/upload/tour-photo/route';
import { POST as operatorUpload } from '@/app/api/hub/operator/upload/route';
import { POST as reviewPhoto } from '@/app/api/reviews/photo/route';
import { POST as stayUpload } from '@/app/api/upload/route';
import { POST as placePhoto } from '@/app/api/places/[id]/photos/route';

const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 120, b: 200 } } }).jpeg().toBuffer();
const fileOf = (buf: Buffer, name: string) => new File([new Uint8Array(buf)], name, { type: 'image/jpeg' });
const formReq = (fields: Record<string, File | string | File[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  return { formData: async () => fd, headers: new Headers() } as unknown as NextRequest;
};

beforeEach(() => {
  s3.upload.mockClear();
  gate.fn.mockReset();
  gate.fn.mockImplementation(async () => NextResponse.json({ success: false, error: 'Предел аккаунта — 30 снимков в сутки, на сегодня он исчерпан.' }, { status: 429 }));
});

describe('каждая дверь загрузки спрашивает ворота до хранилища', () => {
  const doors: Array<[string, () => Promise<Response>, number]> = [
    ['/api/hub/operator/upload', async () => operatorUpload(formReq({ file: fileOf(await jpeg(), 'a.jpg') })), 1],
    ['/api/upload/tour-photo', async () => tourPhoto(formReq({ file: fileOf(await jpeg(), 'a.jpg') })), 1],
    ['/api/reviews/photo', async () => reviewPhoto(formReq({ file: fileOf(await jpeg(), 'a.jpg'), tour_id: '7' })), 1],
    ['/api/places/[id]/photos', async () => placePhoto(
      formReq({ file: fileOf(await jpeg(), 'a.jpg'), publish_consent: 'yes' }) as never,
      { params: Promise.resolve({ id: 'vulkan-gorelyj' }) },
    ), 1],
    ['/api/upload (пачка из трёх)', async () => stayUpload(formReq({ files: [fileOf(await jpeg(), 'a.jpg'), fileOf(await jpeg(), 'b.jpg'), fileOf(await jpeg(), 'c.jpg')] })), 3],
  ];

  for (const [name, call, count] of doors) {
    it(`${name}: предел исчерпан — 429 словами ворот, в хранилище ничего`, async () => {
      const res = await call();
      expect(res.status).toBe(429);
      expect((await res.json()).error).toMatch(/^Предел аккаунта/);
      expect(s3.upload).not.toHaveBeenCalled();
      expect(gate.fn).toHaveBeenCalledTimes(1);
      const [user, n] = gate.fn.mock.calls[0]!;
      expect(user).toMatchObject({ userId: 'u-1' });
      expect(n ?? 1).toBe(count);
    });
  }

  it('ворота открыты — файл уходит в хранилище (контроль: 429 выше — от ворот)', async () => {
    gate.fn.mockResolvedValue(null);
    const res = await reviewPhoto(formReq({ file: fileOf(await jpeg(), 'a.jpg'), tour_id: '7' }));
    expect(res.status).toBe(200);
    expect(s3.upload).toHaveBeenCalledTimes(1);
  });
});

describe('перепись дверей: роут, который вошедший зовёт и который пишет в хранилище, — за воротами', () => {
  /** Роуты записи в хранилище без ворот — с причиной. Список только сокращается. */
  const OUTSIDE: Record<string, string> = {
    'app/api/admin/content/partners/[id]/upload/route.ts': 'только администратор',
    'app/api/admin/diagnostics/storage/route.ts': 'только администратор: проба хранилища',
    'app/api/admin/photos/upload/route.ts': 'только администратор',
    'app/api/admin/videos/upload/route.ts': 'только администратор',
    'app/api/ai/knowledge-base/route.ts': 'только администратор',
    'app/api/cron/images-to-s3/route.ts': 'крон по секрету, не вошедший человек',
    'app/api/cron/place-photos-commons/route.ts': 'крон по секрету, не вошедший человек',
    'app/api/field-check/photo/route.ts': 'полевая проверка без входа: квоты аккаунта нет, потому что нет аккаунта; свои пределы — на запись и на адрес (lib/field/evidence-photo, 02.12)',
    'app/api/field-check/track/route.ts': 'трек с поля без входа: квоты аккаунта нет, потому что нет аккаунта; частоту с адреса держит сам роут',
    'app/api/safety/reports/photo/route.ts': 'снимок к наблюдению без входа: квота аккаунта помешала бы сообщить об опасности; свои пределы стоят выше честного максимума — на запись и на адрес (lib/field/evidence-photo, 02.12)',
  };
  const walk = (d: string): string[] => readdirSync(join(process.cwd(), d)).flatMap((e) => {
    const p = `${d}/${e}`;
    return statSync(join(process.cwd(), p)).isDirectory() ? walk(p) : p.endsWith('route.ts') ? [p] : [];
  });
  const writers = walk('app/api').filter((f) => /\buploadToS3\(/.test(readFileSync(join(process.cwd(), f), 'utf-8')));

  it('каждый пишущий роут — за воротами или в списке с причиной', () => {
    const naked = writers.filter((f) => !OUTSIDE[f] && !/\buploadGate\(/.test(readFileSync(join(process.cwd(), f), 'utf-8')));
    expect(naked, 'новая дверь записи в хранилище без uploadGate').toEqual([]);
    const stale = Object.keys(OUTSIDE).filter((f) => !writers.includes(f));
    expect(stale, 'устаревшая запись: роут больше не пишет в хранилище').toEqual([]);
  });
});
