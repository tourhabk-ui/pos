/**
 * Снимок-улика с поля без входа: общие пределы двух приёмников —
 * /api/field-check/photo (полевая проверка) и /api/safety/reports/photo
 * (наблюдение с маршрута). Приёмники — зеркала друг друга, и правило у них
 * одно; до 02.12 оно было записано дважды и оба раза неполно.
 *
 * ── Повод (проверка пишущих маршрутов 02.12) ───────────────────────────────
 *
 * Оба приёмника открыты анониму намеренно: логина в поле нет, а снимок к
 * сообщению об опасности не должен упираться в квоту аккаунта
 * (tests/unit/upload-doors-quota.test.ts). Но держал их только потолок размера
 * одного снимка. Шапка приёмника наблюдений обещала «лимиты держит rate-limit
 * родителя» — у родителя он свой, сюда не доходил. Что было можно:
 *  - слать снимки по 1,2 МБ без счёта, к одной записи или к любой чужой;
 *  - слать их к записи, которой НЕТ: файл уходил в хранилище раньше, чем
 *    база отвечала «такой записи нет», и оставался там сиротой;
 *  - назвать снимком любые байты: заявленный тип не сверялся ни с чем.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 * Пределы стоят ВЫШЕ честного максимума: они не должны остановить человека с
 * настоящим снимком, только поток мусора.
 *  - к одной записи — не больше EVIDENCE_PHOTOS_PER_RECORD снимков. Форма даёт
 *    приложить три; вдвое — на повтор, когда снимок дошёл, а ответ потерялся
 *    (очередь телефона шлёт его снова, lib/offline/outbox);
 *  - запись должна существовать ДО отправки в хранилище;
 *  - тип — по байтам (JPEG, PNG, WebP), а не по слову клиента;
 *  - частоту с адреса держит сам приёмник (у каждого своя, см. роуты): 429 для
 *    очереди телефона — «позже», а не «не принято», снимок не теряется.
 *
 * Число на запись считается под замком записи: без него сто одновременных
 * запросов увидели бы «места есть» все разом.
 *
 * Отправка в хранилище остаётся в роутах: перепись дверей записи ищет
 * `uploadToS3(` в самих роутах, и спрятанный в модуль вызов выпал бы из неё.
 *
 * Сторожа: tests/unit/evidence-photo-limits.test.ts (правило и оба роута
 * вызовом), tests/integration/evidence-photo.pg.test.ts (счёт под замком на
 * настоящем PostgreSQL).
 */
import { pool } from '@/lib/db-pool';
import { transaction } from '@/lib/database';
import { rasterKind } from '@/lib/images/raster-kind';

/** Потолок одного снимка после сжатия на телефоне. Больше — сжатие не сработало. */
export const EVIDENCE_PHOTO_MAX_BYTES = 1_200_000;
/** Снимков к одной записи: форма даёт три, вдвое — на повтор после потерянного ответа. */
export const EVIDENCE_PHOTOS_PER_RECORD = 6;

export interface EvidenceImage {
  buf: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
}

export type EvidenceImageResult =
  | { ok: true; image: EvidenceImage }
  | { ok: false; status: 400 | 413; error: string };

const KINDS = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
} as const;

/**
 * Байты снимка из base64 и его тип ПО БАЙТАМ. Отказ — словами для человека:
 * очередь телефона показывает их в «не принято».
 */
export function readEvidenceImage(base64: string): EvidenceImageResult {
  // Buffer.from не бросает на мусоре — молча пропускает чужие знаки. Поэтому
  // «не читается» судится по итогу: пустой буфер тоже не снимок.
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > EVIDENCE_PHOTO_MAX_BYTES) {
    return { ok: false, status: 413, error: 'Снимок слишком большой — пересжать на телефоне' };
  }
  const kind = rasterKind(buf);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') {
    return { ok: false, status: 400, error: 'Файл не читается как снимок: ждём JPEG, PNG или WebP' };
  }
  return { ok: true, image: { buf, ...KINDS[kind] } };
}

/** Один из двух контуров: чьи это снимки и к какой записи. Запросы — литералами. */
export interface EvidenceContour {
  /** Имя для лога и замка. */
  scope: 'field-check' | 'trail-report';
  roomSql: string;
  /**
   * Замок записи. Ключ — из номера, приведённого к uuid: клиент пишет один и
   * тот же номер и строчными, и заглавными, и замок из строки «как прислали»
   * давал два замка на одну запись.
   */
  lockSql: string;
  countSql: string;
  insertSql: string;
}

export const FIELD_CHECK_PHOTOS: EvidenceContour = {
  scope: 'field-check',
  roomSql: `SELECT EXISTS (SELECT 1 FROM route_field_checks WHERE id = $1::uuid) AS found,
                   (SELECT COUNT(*)::int FROM route_field_check_photos WHERE check_id = $1::uuid) AS n`,
  lockSql: `SELECT pg_advisory_xact_lock(hashtextextended('field_check_photos:' || $1::uuid::text, 0))`,
  countSql: `SELECT COUNT(*)::int AS n FROM route_field_check_photos WHERE check_id = $1::uuid`,
  insertSql: `INSERT INTO route_field_check_photos (check_id, mime, bytes, byte_size, s3_url, s3_key)
              VALUES ($1::uuid, $2, $3, $4, $5, $6)
              RETURNING id::text AS id`,
};

export const TRAIL_REPORT_PHOTOS: EvidenceContour = {
  scope: 'trail-report',
  roomSql: `SELECT EXISTS (SELECT 1 FROM trail_reports WHERE id = $1::uuid) AS found,
                   (SELECT COUNT(*)::int FROM trail_report_photos WHERE report_id = $1::uuid) AS n`,
  lockSql: `SELECT pg_advisory_xact_lock(hashtextextended('trail_report_photos:' || $1::uuid::text, 0))`,
  countSql: `SELECT COUNT(*)::int AS n FROM trail_report_photos WHERE report_id = $1::uuid`,
  insertSql: `INSERT INTO trail_report_photos (report_id, mime, bytes, byte_size, s3_url, s3_key)
              VALUES ($1::uuid, $2, $3, $4, $5, $6)
              RETURNING id::text AS id`,
};

/** Есть ли запись и место для снимка у неё. Отказ базы — исключением: «не смог» не равно «нет». */
export type EvidenceRoom = 'ok' | 'not_found' | 'full';

/**
 * Проверка ДО отправки в хранилище: без неё снимок к несуществующей записи
 * оставался в хранилище сиротой. Замка здесь нет — это отсев, окончательный
 * счёт делает saveEvidencePhoto.
 */
export async function evidencePhotoRoom(contour: EvidenceContour, recordId: string): Promise<EvidenceRoom> {
  const { rows } = await pool.query<{ found: boolean; n: number }>(contour.roomSql, [recordId]);
  const row = rows[0];
  if (!row || row.found !== true) return 'not_found';
  return row.n >= EVIDENCE_PHOTOS_PER_RECORD ? 'full' : 'ok';
}

export interface EvidencePhotoRow {
  recordId: string;
  mime: string;
  /** Байты — только когда снимок не ушёл в хранилище. */
  bytes: Buffer | null;
  byteSize: number;
  s3Url: string | null;
  s3Key: string | null;
}

/** Код PostgreSQL «нет записи, на которую ссылаемся»: запись удалили между отсевом и вставкой. */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Строка снимка под замком записи. `saved` — записано; `full` — место кончилось,
 * пока снимок шёл в хранилище; `not_found` — записи уже нет. Запросы на клиенте
 * транзакции идут по одному (CLAUDE.md §4).
 */
export async function saveEvidencePhoto(
  contour: EvidenceContour,
  row: EvidencePhotoRow,
): Promise<{ state: 'saved'; id: string } | { state: 'full' } | { state: 'not_found' }> {
  try {
    return await transaction(async (client) => {
      await client.query(contour.lockSql, [row.recordId]);
      const counted = await client.query<{ n: number }>(contour.countSql, [row.recordId]);
      if ((counted.rows[0]?.n ?? 0) >= EVIDENCE_PHOTOS_PER_RECORD) return { state: 'full' as const };
      const inserted = await client.query<{ id: string }>(contour.insertSql, [
        row.recordId, row.mime, row.bytes, row.byteSize, row.s3Url, row.s3Key,
      ]);
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('вставка снимка не вернула id');
      return { state: 'saved' as const, id };
    });
  } catch (err) {
    if ((err as { code?: string })?.code === FOREIGN_KEY_VIOLATION) return { state: 'not_found' };
    throw err;
  }
}
