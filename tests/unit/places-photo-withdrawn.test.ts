/**
 * Два главных кадра сняты с карточек мест за качество (13.12, Эскиз и
 * владелец): «Вернадского» — скриншот 3D-рельефа Google Earth, «Голая» —
 * речка с кустами вместо вулкана. Миграция 1549 меняет род снимка на
 * `withdrawn-photo`; код держит три свойства этого рода:
 *   — не показывается (нет в SHOWN_MODELS, предикат показа его не называет);
 *   — не отдаётся по прямому адресу /api/images/route/<id>;
 *   — сборщик Commons его не перезаписывает (есть в KEEP_MODELS).
 * Миграция берёт только названные места и только показываемые роды.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import {
  KEEP_MODELS, NEVER_SERVED_MODELS, PARTNER_NO_CONSENT, SHOWN_MODELS, WITHDRAWN_PHOTO,
  keepPhotoSql, shownPhotoSql, whyNotShown, isGenerated,
} from '@/lib/images/origin';

const VERNADSKOGO = 'a85e7905-fbfb-4723-93e5-80ac91ace883';
const GOLAYA = 'd9cc68bc-6b56-4746-b123-e87d9b7c6c35';

describe('род «снят с показа за качество кадра»', () => {
  it('не показывается, но и не перезаписывается сборщиком Commons', () => {
    expect(WITHDRAWN_PHOTO).toBe('withdrawn-photo');
    expect(SHOWN_MODELS as readonly string[]).not.toContain(WITHDRAWN_PHOTO);
    expect(shownPhotoSql('m')).not.toContain(WITHDRAWN_PHOTO);
    expect(KEEP_MODELS as readonly string[]).toContain(WITHDRAWN_PHOTO);
    expect(keepPhotoSql('m')).toContain("'withdrawn-photo'");
    expect(isGenerated(WITHDRAWN_PHOTO)).toBe(false);
  });

  it('причина названа словами: качество кадра, а не «род не в списке»', () => {
    const why = whyNotShown(WITHDRAWN_PHOTO);
    expect(why).toMatch(/за качество кадра/);
    expect(why).not.toBe(whyNotShown('какой-то-новый-род'));
  });

  it('роды, которых раздача по прямому адресу не отдаёт: партнёр без согласия и снятый кадр', () => {
    expect([...NEVER_SERVED_MODELS]).toEqual([PARTNER_NO_CONSENT, WITHDRAWN_PHOTO]);
    const route = readFileSync('app/api/images/route/[routeId]/route.ts', 'utf-8');
    expect(route).toContain("NOT (COALESCE(model, '') = ANY($2::text[]))");
    expect(route).toContain('[...NEVER_SERVED_MODELS]');
  });
});

describe('миграция 1549', () => {
  const sql = readFileSync('migrations/1549_withdraw_vernadskogo_golaya_photos.sql', 'utf-8');
  const code = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');

  it('называет ровно два места по номеру: Вернадского и Голая', () => {
    const ids = [...code.matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((m) => m[1]);
    expect(ids.sort()).toEqual([GOLAYA, VERNADSKOGO].sort());
  });

  it('прячет только ПОКАЗЫВАЕМЫЙ снимок вулкана, не чужой род и не весь каталог', () => {
    expect(code).toContain("SET model = 'withdrawn-photo'");
    expect(code).toContain("i.model IN ('wikimedia', 'manual-upload')");
    expect(code).toContain("p.location_type = 'volcano'");
    // Строку не удаляет: снимок остаётся для разбора и возврата.
    expect(code).not.toMatch(/DELETE\s+FROM/i);
  });

  it('идемпотентна и предупреждает, если прятать нечего', () => {
    expect(sql).toContain('IDEMPOTENT');
    expect(code).toMatch(/RAISE WARNING '\[1549\]/);
    expect(code.trim().startsWith('BEGIN;')).toBe(true);
    expect(code.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('пишет в лог выката прежний род снимка, чтобы кадр можно было вернуть (Bugbot, 13.12)', () => {
    expect(code).toMatch(/i\.model AS prev_model/);
    expect(code).toMatch(/RAISE NOTICE '[^']*прежний род %[^']*',[^;]*r\.prev_model/);
  });

  it('номер свободен: другой миграции 1549 нет', () => {
    const files = readdirSync('migrations');
    expect(files.filter((f) => f.startsWith('1549_'))).toHaveLength(1);
  });
});
