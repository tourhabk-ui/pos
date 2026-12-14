import { pool } from '@/lib/db-pool';
import type { GuideRegistryFields } from '@/lib/guides/registry-235fz';

/**
 * Чтение сведений реестра (235-ФЗ) для гидов по id — отдельным запросом,
 * чтобы схемная неожиданность (миграция 1557 ещё не применена — 42703) не
 * валила профиль, список или страницу тура. Отказ — в лог и null (§4.0):
 * вызывающий не показывает строку реестра, но и «сведений нет» не утверждает
 * сам по себе — правило показа решает `mayAdvertiseAsGuide`.
 */
export async function readGuideRegistry(ids: readonly string[]): Promise<Map<string, GuideRegistryFields> | null> {
  const list = [...new Set(ids.filter((s) => typeof s === 'string' && s !== ''))];
  if (list.length === 0) return new Map();
  try {
    const { rows } = await pool.query<GuideRegistryFields & { id: string }>(
      `SELECT p.id::text AS id, p.guide_reg_kind, p.guide_reg_number, p.guide_reg_url,
              p.guide_reg_route_kind, p.guide_reg_route_category,
              p.guide_reg_verified, p.guide_reg_checked_at
         FROM partners p
        WHERE p.id::text = ANY($1::text[]) AND p.category = 'guide'`,
      [list],
    );
    return new Map(rows.map((r) => [r.id, r]));
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[guides] реестр 235-ФЗ не прочитан:', `n=${list.length}`,
      `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return null;
  }
}
