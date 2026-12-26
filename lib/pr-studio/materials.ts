/**
 * PR-студия: материалы — черновик, очередь одобрения, одобрение, архив.
 *
 * Линтер судит каждую запись и каждое чтение: код, без модели. Сезон и
 * «прошлый год» зависят от дня, поэтому отдаётся свежий результат, а не тот,
 * что лежит в строке. Одобрить материал с блокирующим нарушением сервер не
 * даёт, какая бы кнопка ни пришла: правило — в записи, а не в экране.
 */
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { slugify } from '@/lib/text/slugify';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { lintPrMaterial, PR_FORBIDDEN_TOUR_IDS, type PrLintResult } from './linter';
import { PR_PLATFORMS } from './platforms';
import { materialText } from './material-text';

export { materialText };

export const MATERIAL_STATUSES = ['idea', 'draft', 'pending_approval', 'approved', 'published', 'archived'] as const;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];

export const MaterialInput = z.object({
  title: z.string().trim().min(3, 'Заголовок — не короче 3 знаков').max(200, 'Заголовок — не длиннее 200 знаков'),
  lead: z.string().trim().max(600, 'Заход — не длиннее 600 знаков').default(''),
  body_text: z.string().max(60_000, 'Текст — не длиннее 60 000 знаков').default(''),
  target_platform: z.enum(PR_PLATFORMS, { message: 'Неизвестная площадка' }),
  is_partner_material: z.boolean().default(false),
  linked_tour_ids: z.array(z.number().int().positive()).max(12, 'Не больше 12 туров').default([]),
  linked_place_ids: z.array(z.string().trim().min(1).max(80)).max(12, 'Не больше 12 мест').default([]),
  /** true — в очередь одобрения, false — черновик. */
  to_queue: z.boolean().default(false),
});
export type MaterialInputT = z.infer<typeof MaterialInput>;

export interface PrMaterial {
  id: number;
  slug: string;
  title: string;
  lead: string;
  bodyText: string;
  platform: string;
  status: MaterialStatus;
  isPartnerMaterial: boolean;
  linkedTourIds: number[];
  linkedPlaceIds: string[];
  lint: PrLintResult;
  approvedBy: string | null;
  approvedAt: string | null;
  updatedAt: string;
}

interface Row {
  id: string; slug: string; title: string; lead: string | null; body_text: string; target_platform: string;
  status: MaterialStatus; is_partner_material: boolean; linked_tour_ids: string[] | null; linked_place_ids: string[] | null;
  approved_by: string | null; approved_at: Date | null; updated_at: Date;
}

const COLS = `id::text AS id, slug, title, lead, body_text, target_platform, status, is_partner_material,
  linked_tour_ids::text[] AS linked_tour_ids, linked_place_ids, approved_by, approved_at, updated_at`;

export interface LintContext { forbiddenTourSlugs: string[] }

/**
 * Слаги запрещённых туров: страница тура живёт по адресу с названием. Отказ
 * базы — исключение, а не пустой список: «не смог проверить» не равно «чисто».
 */
export async function loadLintContext(): Promise<LintContext> {
  const r = await pool.query<{ slug: string }>(
    `SELECT slug FROM operator_tours WHERE id = ANY($1::bigint[]) AND slug IS NOT NULL AND btrim(slug) <> ''`,
    [[...PR_FORBIDDEN_TOUR_IDS]],
  );
  return { forbiddenTourSlugs: r.rows.map((x) => x.slug) };
}

export function lintMaterial(
  m: { title: string; lead?: string | null; body_text: string; target_platform: string; is_partner_material: boolean },
  ctx: LintContext,
  now: Date = new Date(),
): PrLintResult {
  return lintPrMaterial({
    text: materialText(m),
    platform: m.target_platform,
    isPartnerMaterial: m.is_partner_material,
    forbiddenTourSlugs: ctx.forbiddenTourSlugs,
    now,
  });
}

function toMaterial(r: Row, ctx: LintContext, now: Date): PrMaterial {
  return {
    id: Number(r.id),
    slug: r.slug,
    title: r.title,
    lead: r.lead ?? '',
    bodyText: r.body_text,
    platform: r.target_platform,
    status: r.status,
    isPartnerMaterial: r.is_partner_material,
    linkedTourIds: (r.linked_tour_ids ?? []).map(Number),
    linkedPlaceIds: r.linked_place_ids ?? [],
    lint: lintMaterial(r, ctx, now),
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
    updatedAt: r.updated_at.toISOString(),
  };
}

export interface MaterialList { materials: PrMaterial[]; pending: number; lintContext: LintContext }

/** Материалы по статусам, новые правки сверху; pending — сколько ждут одобрения. */
export async function listMaterials(statuses: readonly MaterialStatus[], now: Date = new Date()): Promise<MaterialList> {
  const ctx = await loadLintContext();
  const rows = await pool.query<Row>(
    `SELECT ${COLS} FROM pr_materials WHERE status = ANY($1::text[]) ORDER BY updated_at DESC, id DESC LIMIT 200`,
    [[...statuses]],
  );
  const pending = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM pr_materials WHERE status = 'pending_approval'`);
  return { materials: rows.rows.map((r) => toMaterial(r, ctx, now)), pending: pending.rows[0]?.n ?? 0, lintContext: ctx };
}

function newSlug(title: string): string {
  const base = slugify(title).slice(0, 60).replace(/-+$/, '') || 'material';
  return `${base}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

function writeParams(input: MaterialInputT, lint: PrLintResult): unknown[] {
  return [
    input.title, input.lead || null, input.body_text, input.target_platform,
    input.to_queue ? 'pending_approval' : 'draft', JSON.stringify(lint),
    input.is_partner_material, input.linked_tour_ids, input.linked_place_ids,
  ];
}

export async function createMaterial(input: MaterialInputT, now: Date = new Date()): Promise<PrMaterial> {
  const ctx = await loadLintContext();
  const lint = lintMaterial(input, ctx, now);
  const r = await pool.query<Row>(
    `INSERT INTO pr_materials
       (title, lead, body_text, target_platform, status, lint_result, is_partner_material, linked_tour_ids, linked_place_ids, slug)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::bigint[], $9::text[], $10)
     RETURNING ${COLS}`,
    [...writeParams(input, lint), newSlug(input.title)],
  );
  return toMaterial(r.rows[0], ctx, now);
}

export type WriteOutcome =
  | { state: 'ok'; material: PrMaterial }
  | { state: 'not_found' }
  /** Опубликованный и архивный материал не правится и не одобряется. */
  | { state: 'locked'; status: MaterialStatus }
  /** Материал изменился после того, как его открыли: правка поверх сняла бы чужое решение. */
  | { state: 'stale'; status: MaterialStatus }
  | { state: 'blocked'; lint: PrLintResult };

/**
 * Правка материала. Одобрение относится к тексту, который видел одобривший:
 * правка его снимает, и материал снова черновик или в очереди.
 *
 * seenUpdatedAt — отметка правки, которую видел экран. Материал с тех пор
 * одобрили или поправили в другой вкладке — запись не идёт (ревью #4671).
 * Сверка с допуском: в JS отметка до миллисекунд, в базе — до микросекунд.
 */
export async function updateMaterial(id: number, input: MaterialInputT, seenUpdatedAt: string, now: Date = new Date()): Promise<WriteOutcome> {
  const ctx = await loadLintContext();
  const lint = lintMaterial(input, ctx, now);
  const r = await pool.query<Row>(
    `UPDATE pr_materials
        SET title = $1, lead = $2, body_text = $3, target_platform = $4, status = $5, lint_result = $6::jsonb,
            is_partner_material = $7, linked_tour_ids = $8::bigint[], linked_place_ids = $9::text[],
            approved_by = NULL, approved_at = NULL, updated_at = NOW()
      WHERE id = $10::bigint AND status IN ('idea', 'draft', 'pending_approval', 'approved')
        AND ABS(EXTRACT(EPOCH FROM updated_at - $11::timestamptz)) < 0.002
      RETURNING ${COLS}`,
    [...writeParams(input, lint), id, seenUpdatedAt],
  );
  if (r.rows[0]) return { state: 'ok', material: toMaterial(r.rows[0], ctx, now) };
  const out = await lockedOrMissing(id);
  return out.state === 'locked' && out.status !== 'published' && out.status !== 'archived' ? { state: 'stale', status: out.status } : out;
}

async function lockedOrMissing(id: number): Promise<WriteOutcome> {
  const cur = await pool.query<{ status: MaterialStatus }>(`SELECT status FROM pr_materials WHERE id = $1::bigint`, [id]);
  return cur.rows[0] ? { state: 'locked', status: cur.rows[0].status } : { state: 'not_found' };
}

/**
 * Одобрение. Линтер прогоняется здесь же, по строке под блокировкой: текст
 * между показом и нажатием мог поменяться. Кто одобрил — из входа
 * администратора (id аккаунта), в строку пишется его имя.
 */
export async function approveMaterial(id: number, adminUserId: string, now: Date = new Date()): Promise<WriteOutcome> {
  const ctx = await loadLintContext();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Row>(`SELECT ${COLS} FROM pr_materials WHERE id = $1::bigint FOR UPDATE`, [id]);
    const row = cur.rows[0];
    if (!row) { await client.query('ROLLBACK'); return { state: 'not_found' }; }
    if (row.status !== 'draft' && row.status !== 'pending_approval') {
      await client.query('ROLLBACK');
      return { state: 'locked', status: row.status };
    }
    const lint = lintMaterial(row, ctx, now);
    if (lint.blocking.length > 0) { await client.query('ROLLBACK'); return { state: 'blocked', lint }; }
    const upd = await client.query<Row>(
      `UPDATE pr_materials
          SET status = 'approved', lint_result = $2::jsonb, approved_at = NOW(), updated_at = NOW(),
              approved_by = COALESCE((SELECT NULLIF(btrim(u.name), '') FROM users u WHERE u.id::text = $3::text), $3::text)
        WHERE id = $1::bigint
        RETURNING ${COLS}`,
      [id, JSON.stringify(lint), adminUserId],
    );
    await client.query('COMMIT');
    return { state: 'ok', material: toMaterial(upd.rows[0], ctx, now) };
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('pr-studio', 'откат одобрения материала', e));
    throw err;
  } finally {
    client.release();
  }
}

/** В архив. Опубликованный материал в архив не уходит: его запись — в реестре. */
export async function archiveMaterial(id: number, now: Date = new Date()): Promise<WriteOutcome> {
  const ctx = await loadLintContext();
  const r = await pool.query<Row>(
    `UPDATE pr_materials SET status = 'archived', updated_at = NOW()
      WHERE id = $1::bigint AND status IN ('idea', 'draft', 'pending_approval', 'approved')
      RETURNING ${COLS}`,
    [id],
  );
  if (r.rows[0]) return { state: 'ok', material: toMaterial(r.rows[0], ctx, now) };
  return lockedOrMissing(id);
}
