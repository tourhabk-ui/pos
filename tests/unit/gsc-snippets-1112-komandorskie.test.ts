/**
 * Сниппет /komandorskie-ostrova-kak-popast, обновлён под топ-3 и GEO 20.12.2026
 * (аудит Сыщика /workspace/seo/top3-komandory-2026-12-20.md, «делай 2»).
 */
import { describe, it, expect } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';

const TITLE = 'Как добраться до Командорских островов 2026–2027: самолёт, теплоход, круиз | Ведар';
const DESCRIPTION =
  'Самолёт КАП в Никольское по предварительной записи, теплоход «Василий Завойко» 15-го числа, экспедиционный круиз, разрешения нацпарка и погранпропуск.';
const H1 = 'Командорские острова: как попасть';

describe('/komandorskie-ostrova-kak-popast: сниппет под топ-3 и GEO 20.12', () => {
  const l = landingBySlug('komandorskie-ostrova-kak-popast');

  it('title с годом 2026–2027 и брендом, description с КАП/Завойко/разрешениями/круизом, H1 прежний', () => {
    expect(l.title).toBe(TITLE);
    expect(l.description).toBe(DESCRIPTION);
    expect(l.description.length).toBeGreaterThanOrEqual(130);
    expect(l.description.length).toBeLessThanOrEqual(160);
    expect(l.h1).toBe(H1);
    expect(l.dateModified).toBe('2026-12-20');
    expect(l.before).toContain('ДЕ 139/140');
  });
});
