/**
 * Снимок-улика без входа на настоящем PostgreSQL (проверка пишущих маршрутов
 * 02.12, lib/field/evidence-photo).
 *
 * Мок ответил бы на любой SQL. Здесь сервер решает три вещи, которые мок
 * решить не может:
 *  - выполняются ли запросы обоих контуров вообще (якоря типов у параметров);
 *  - держит ли замок записи гонку: без него двадцать запросов разом увидели бы
 *    «место есть» все двадцать;
 *  - каким кодом сервер отвечает на снимок к записи, которой нет, и переводит
 *    ли его правило в «записи нет», а не в сбой.
 *
 * Правило вызовом обоих роутов — tests/unit/evidence-photo-limits.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[evidence-photo.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'evidence_photo_test';

withPg('снимок-улика без входа на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let lib: typeof import('@/lib/field/evidence-photo');

  const newCheck = async (): Promise<string> => (await pool.query<{ id: string }>(
    `INSERT INTO route_field_checks (target_kind, target_id, verdict) VALUES ('route', '1', 'confirmed') RETURNING id::text AS id`,
  )).rows[0]!.id;
  const newReport = async (): Promise<string> => (await pool.query<{ id: string }>(
    `INSERT INTO trail_reports (report_type, text) VALUES ('trail', 'Мост через ручей снесло') RETURNING id::text AS id`,
  )).rows[0]!.id;

  const CONTOURS = [
    { name: 'полевая проверка', contour: () => lib.FIELD_CHECK_PHOTOS, record: newCheck, countSql: `SELECT COUNT(*)::int AS n FROM route_field_check_photos WHERE check_id = $1::uuid` },
    { name: 'наблюдение с маршрута', contour: () => lib.TRAIL_REPORT_PHOTOS, record: newReport, countSql: `SELECT COUNT(*)::int AS n FROM trail_report_photos WHERE report_id = $1::uuid` },
  ] as const;

  const photoRow = (recordId: string, n = 0) => ({
    recordId, mime: 'image/jpeg', bytes: null, byteSize: 100 + n,
    s3Url: `https://s3.test/evidence/${recordId}/${n}.jpg`, s3Key: `evidence/${recordId}/${n}.jpg`,
  });

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    lib = await import('@/lib/field/evidence-photo');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  for (const { name, contour, record, countSql } of CONTOURS) {
    const stored = async (id: string) => (await pool.query<{ n: number }>(countSql, [id])).rows[0]!.n;

    it(`${name}: шесть снимков пишутся, седьмой — «места нет»; отсев говорит то же`, async () => {
      const id = await record();
      expect(await lib.evidencePhotoRoom(contour(), id)).toBe('ok');
      for (let i = 0; i < lib.EVIDENCE_PHOTOS_PER_RECORD; i++) {
        const saved = await lib.saveEvidencePhoto(contour(), photoRow(id, i));
        expect(saved.state, `снимок ${i + 1}`).toBe('saved');
      }
      expect(await lib.evidencePhotoRoom(contour(), id)).toBe('full');
      expect(await lib.saveEvidencePhoto(contour(), photoRow(id, 99))).toEqual({ state: 'full' });
      expect(await stored(id)).toBe(lib.EVIDENCE_PHOTOS_PER_RECORD);
    });

    it(`${name}: двадцать снимков разом к одной записи — записано ровно шесть`, async () => {
      const id = await record();
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, (_, i) => lib.saveEvidencePhoto(contour(), photoRow(id, i))),
      );
      expect(outcomes.filter((o) => o.state === 'saved')).toHaveLength(lib.EVIDENCE_PHOTOS_PER_RECORD);
      expect(outcomes.filter((o) => o.state === 'full')).toHaveLength(20 - lib.EVIDENCE_PHOTOS_PER_RECORD);
      expect(await stored(id)).toBe(lib.EVIDENCE_PHOTOS_PER_RECORD);
    });

    it(`${name}: замок один на запись, как бы ни был написан её номер`, async () => {
      // Номер приходит от клиента строкой, и один и тот же uuid пишется и
      // строчными, и заглавными. Замок из строки «как прислали» давал два
      // замка на одну запись: гонка двух написаний проходила мимо счёта
      // (находка читателя диффа, 02.12).
      const id = await record();
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(contour().lockSql, [id.toLowerCase()]);
        let done = false;
        const saving = lib.saveEvidencePhoto(contour(), photoRow(id.toUpperCase())).then((r) => { done = true; return r; });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(done, 'вставка прошла мимо замка записи').toBe(false);
        await holder.query('COMMIT');
        expect((await saving).state).toBe('saved');
        expect(await stored(id)).toBe(1);
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
        holder.release();
      }
    });

    it(`${name}: место считается на запись — полная запись не мешает соседней`, async () => {
      const full = await record();
      const free = await record();
      for (let i = 0; i < lib.EVIDENCE_PHOTOS_PER_RECORD; i++) await lib.saveEvidencePhoto(contour(), photoRow(full, i));
      expect(await lib.evidencePhotoRoom(contour(), free)).toBe('ok');
      expect((await lib.saveEvidencePhoto(contour(), photoRow(free))).state).toBe('saved');
      expect(await stored(free)).toBe(1);
    });

    it(`${name}: записи нет — отсев говорит «нет», вставка тоже, строки не появилось`, async () => {
      const ghost = randomUUID();
      expect(await lib.evidencePhotoRoom(contour(), ghost)).toBe('not_found');
      // Отсев мог устареть: запись удалили, пока снимок шёл в хранилище. Тогда
      // сервер отвечает нарушением внешнего ключа, и это «записи нет», не сбой.
      expect(await lib.saveEvidencePhoto(contour(), photoRow(ghost))).toEqual({ state: 'not_found' });
      expect(await stored(ghost)).toBe(0);
    });

    it(`${name}: байты доходят до базы целыми, когда хранилища нет`, async () => {
      const id = await record();
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
      const saved = await lib.saveEvidencePhoto(contour(), {
        recordId: id, mime: 'image/jpeg', bytes, byteSize: bytes.length, s3Url: null, s3Key: null,
      });
      expect(saved.state).toBe('saved');
      if (saved.state !== 'saved') return;
      const table = contour().scope === 'field-check' ? 'route_field_check_photos' : 'trail_report_photos';
      const row = (await pool.query<{ mime: string; bytes: Buffer; byte_size: number; s3_url: string | null }>(
        `SELECT mime, bytes, byte_size, s3_url FROM ${table} WHERE id = $1::uuid`, [saved.id],
      )).rows[0]!;
      expect(row.mime).toBe('image/jpeg');
      expect(Buffer.compare(row.bytes, bytes)).toBe(0);
      expect(row.byte_size).toBe(bytes.length);
      expect(row.s3_url).toBeNull();
    });
  }

  it('сбой, который не «записи нет», остаётся сбоем: тип не проходит ограничение — исключение с кодом', async () => {
    const id = await newCheck();
    // mime — varchar с пределом длины: сервер откажет своим кодом, не 23503.
    const tooLong = 'image/' + 'x'.repeat(400);
    const failed = await lib.saveEvidencePhoto(lib.FIELD_CHECK_PHOTOS, { ...photoRow(id), mime: tooLong })
      .then(() => null, (e: { code?: string }) => e);
    expect(failed, 'вставка обязана была упасть').not.toBeNull();
    expect(failed?.code).toBeTruthy();
    expect(failed?.code).not.toBe('23503');
    // Откат транзакции: строки нет, замок отпущен — следующий снимок проходит.
    expect((await lib.saveEvidencePhoto(lib.FIELD_CHECK_PHOTOS, photoRow(id))).state).toBe('saved');
  });
});
