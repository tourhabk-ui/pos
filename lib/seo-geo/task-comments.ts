/**
 * Комментарии к задаче SEO/GEO. Не зовут модель и не пишут в GitHub.
 * Проверка повтора и вставка — в одной транзакции под замком строки задачи.
 */
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { redactPII } from '@/lib/security/pii-redact';
import { isCourtesyComment, secretKind } from './comment-guard';
import type { TaskOwner } from './words';

export interface TaskComment {
  id: number;
  task_id: number;
  author: TaskOwner;
  body: string;
  created_at: string;
  /** Логин GitHub, если комментарий перенесён из issue Duet. */
  github_login: string | null;
}

export type CommentResult =
  | { ok: true; comment: TaskComment }
  | { ok: false; code: 404 | 422; error: string };

export async function listComments(taskId: number, limit: number, afterId?: number): Promise<{ comments: TaskComment[]; next_after_id: number | null } | null> {
  const exists = await pool.query(`SELECT 1 FROM seo_geo_tasks WHERE id = $1`, [taskId]);
  if (!exists.rows[0]) return null;
  const { rows } = await pool.query<TaskComment>(
    `SELECT id, task_id, author, body, created_at::text, github_login
       FROM task_comments
      WHERE task_id = $1 AND ($2::int IS NULL OR id > $2)
      ORDER BY created_at, id
      LIMIT $3`,
    [taskId, afterId ?? null, limit + 1],
  );
  const page = rows.slice(0, limit);
  const next = rows.length > limit ? page[page.length - 1]?.id ?? null : null;
  return { comments: page, next_after_id: next };
}

export async function addComment(taskId: number, author: TaskOwner, body: string): Promise<CommentResult> {
  const text = body.trim();
  const kind = secretKind(text);
  if (kind) return { ok: false, code: 422, error: `В комментарии есть секрет (${kind}). Комментарий не сохранён.` };
  if (isCourtesyComment(text)) {
    return { ok: false, code: 422, error: 'Комментарий из одной благодарности или подтверждения не сохранён: так начинается круг вежливости.' };
  }
  const stored = redactPII(text).trim();
  if (!stored) return { ok: false, code: 422, error: 'В комментарии не осталось текста.' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const task = await client.query(`SELECT id FROM seo_geo_tasks WHERE id = $1 FOR UPDATE`, [taskId]);
    if (!task.rows[0]) {
      await client.query('ROLLBACK');
      return { ok: false, code: 404, error: 'Такой задачи нет' };
    }
    const prev = await client.query<{ body: string }>(
      `SELECT body FROM task_comments WHERE task_id = $1 AND author = $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [taskId, author],
    );
    if (prev.rows[0] && prev.rows[0].body.trim() === stored) {
      await client.query('ROLLBACK');
      return { ok: false, code: 422, error: 'Такой комментарий этого автора уже есть у задачи.' };
    }
    const ins = await insertComment(client, taskId, author, stored);
    await client.query('COMMIT');
    return { ok: true, comment: ins };
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('seo-geo', 'откат комментария', e));
    throw err;
  } finally {
    client.release();
  }
}

async function insertComment(client: PoolClient, taskId: number, author: TaskOwner, body: string): Promise<TaskComment> {
  const { rows } = await client.query<TaskComment>(
    `INSERT INTO task_comments (task_id, author, body) VALUES ($1, $2, $3)
     RETURNING id, task_id, author, body, created_at::text, github_login`,
    [taskId, author, body],
  );
  return rows[0];
}
