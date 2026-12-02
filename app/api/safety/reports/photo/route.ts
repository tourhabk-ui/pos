/**
 * POST /api/safety/reports/photo — снимок к наблюдению с экрана маршрута.
 *
 * Точное зеркало /api/field-check/photo (та же дисциплина, другой контур):
 * фотография принимается ОТДЕЛЬНЫМ запросом, по одной — очередь на телефоне
 * уходит по частям, сорвавшаяся отправка теряет один снимок, а не всё
 * наблюдение. Снимок уже сжат на телефоне (lib/images/shrink-photo, ~1280
 * px) — сервер не пережимает, но проверяет размер и тип.
 *
 * Байты уезжают в S3, если хранилище настроено; иначе — байтами в базу
 * (trail_report_photos.bytes): терять улику из-за нашей конфигурации нельзя.
 * Публичность — по той же причине, что у самого /api/safety/reports:
 * наблюдения анонимны по дизайну.
 *
 * Пределы (02.12, проверка пишущих маршрутов). До этого дня шапка обещала
 * «лимиты держит rate-limit родителя» — у родителя он свой (пять наблюдений в
 * час с адреса) и сюда не доходил: снимки принимались без счёта, в том числе
 * к наблюдению, которого нет. Теперь — lib/field/evidence-photo: не больше
 * шести снимков к одному наблюдению, наблюдение должно существовать ДО
 * отправки в хранилище, тип — по байтам. Здесь — частота с адреса:
 * PHOTOS_PER_HOUR, вдвое выше того, что пропускает родитель (пять наблюдений
 * по три снимка). Сообщить об опасности предел не мешает: само сообщение —
 * текст и точка — идёт родителем, а 429 для очереди телефона значит «позже»,
 * а не «не принято» (lib/offline/outbox).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { uploadToS3, deleteFromS3, isS3Configured } from '@/lib/storage/s3';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import {
  EVIDENCE_PHOTOS_PER_RECORD, TRAIL_REPORT_PHOTOS,
  evidencePhotoRoom, readEvidenceImage, saveEvidencePhoto,
} from '@/lib/field/evidence-photo';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** Снимков в час с одного адреса: родитель пускает пять наблюдений в час, у каждого до трёх снимков; вдвое — на повтор. */
export const PHOTOS_PER_HOUR = 30;
const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: PHOTOS_PER_HOUR });

const SCOPE = 'safety/reports/photo';
const NOT_FOUND = 'Наблюдение не найдено';
const FULL = `К этому наблюдению уже приложено снимков: ${EVIDENCE_PHOTOS_PER_RECORD} — больше не принимаем`;

const BodySchema = z.object({
  report_id: z.string().uuid(),
  // Заявленный тип нужен форме запроса; в запись идёт тип по байтам.
  mime: z.enum(['image/jpeg', 'image/webp', 'image/png']),
  /** base64 без префикса data:. */
  data: z.string().min(16).max(2_000_000),
});

function fail(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

function logFailure(what: string, err: unknown): void {
  const e = err as { code?: string; message?: string };
  console.error(`[${SCOPE}] ${what}:`, e?.message ?? String(err), `SQLSTATE=${e?.code ?? 'нет'}`);
}

export async function POST(request: NextRequest) {
  if (!limiter.check(getClientIp(request.headers))) {
    return fail(429, 'Слишком много снимков с этого адреса — остальные уйдут позже');
  }

  let data: z.infer<typeof BodySchema>;
  try {
    data = BodySchema.parse(await request.json());
  } catch {
    // Слова Zod — английские и про поля; человеку в очереди телефона нужен русский отказ.
    return fail(400, 'Некорректный запрос: нужны номер наблюдения, тип и сам снимок');
  }

  const read = readEvidenceImage(data.data);
  if (!read.ok) return fail(read.status, read.error);
  const { buf, mime, ext } = read.image;

  // Есть ли наблюдение и место у него — ДО хранилища: иначе снимок к
  // несуществующему наблюдению оставался в хранилище сиротой.
  let room: Awaited<ReturnType<typeof evidencePhotoRoom>>;
  try {
    room = await evidencePhotoRoom(TRAIL_REPORT_PHOTOS, data.report_id);
  } catch (err) {
    logFailure('наблюдение и число его снимков не прочитаны', err);
    return fail(502, 'Не удалось сохранить снимок — он уйдёт позже');
  }
  if (room === 'not_found') return fail(400, NOT_FOUND);
  if (room === 'full') return fail(409, FULL);

  let s3Url: string | null = null;
  let s3Key: string | null = null;
  let stored: 's3' | 'db' = 'db';

  if (isS3Configured) {
    try {
      const up = await uploadToS3(
        `trail-reports/${data.report_id}/${crypto.randomUUID()}.${ext}`,
        buf,
        mime,
      );
      s3Url = up.url;
      s3Key = up.key;
      stored = 's3';
    } catch (e) {
      // Хранилище ответило отказом. Молчать нельзя — иначе «снимков нет»
      // станет неотличимо от «снимки не доехали» (§4.0); но и терять
      // улику из-за чужого сбоя незачем, поэтому падаем в базу.
      console.error(`[${SCOPE}] S3 отказал, кладу в базу:`, e instanceof Error ? e.message : e);
    }
  }

  let saved: Awaited<ReturnType<typeof saveEvidencePhoto>>;
  try {
    saved = await saveEvidencePhoto(TRAIL_REPORT_PHOTOS, {
      recordId: data.report_id, mime, bytes: s3Url === null ? buf : null, byteSize: buf.length, s3Url, s3Key,
    });
  } catch (err) {
    // Текст ошибки базы клиенту не уходит: в нём имена таблиц и ограничений.
    logFailure('снимок не записан', err);
    await dropOrphan(s3Key);
    return fail(502, 'Не удалось сохранить снимок — он уйдёт позже');
  }
  if (saved.state !== 'saved') {
    // Место кончилось или наблюдение удалили, пока снимок шёл в хранилище.
    await dropOrphan(s3Key);
    return saved.state === 'full' ? fail(409, FULL) : fail(400, NOT_FOUND);
  }
  return NextResponse.json({ success: true, id: saved.id, stored });
}

/** Снимок ушёл в хранилище, а строки о нём нет — убрать, чтобы не остался сиротой. */
async function dropOrphan(key: string | null): Promise<void> {
  if (!key) return;
  try {
    await deleteFromS3(key);
  } catch (err) {
    console.error(`[${SCOPE}] снимок без строки остался в хранилище (${key}):`, err instanceof Error ? err.message : err);
  }
}
