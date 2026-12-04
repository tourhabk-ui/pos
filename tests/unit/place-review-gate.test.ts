/**
 * Отзывы о местах публикуются как отзывы о турах: после завершённой брони или
 * после модератора. Тест ничего не отправляет — ни формы, ни HTTP: логика
 * решения идёт на подставной базе, остальное — разбор исходников.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import {
  COMPLETED_BOOKING_TO_PLACE_SQL,
  decidePlaceReviewPublication,
  placeReviewVisibleSql,
} from '@/lib/reviews/place-review-gate';

const ROOT = join(__dirname, '..', '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');

describe('решение о публикации отзыва о месте', () => {
  it('без входа — на модерацию, в базу за бронью не ходим', async () => {
    const run = vi.fn();
    const d = await decidePlaceReviewPublication(run, { userId: null, placePk: 'p1' });
    expect(d).toEqual({ status: 'pending', verified: false });
    expect(run).not.toHaveBeenCalled();
  });

  it('вошёл, завершённая бронь тура к месту есть — публикуется сразу', async () => {
    const run = vi.fn().mockResolvedValue({ rows: [{ id: 'b1' }] });
    const d = await decidePlaceReviewPublication(run, { userId: 'u1', placePk: 'p1' });
    expect(d).toEqual({ status: 'published', verified: true });
    expect(run).toHaveBeenCalledWith(COMPLETED_BOOKING_TO_PLACE_SQL, ['u1', 'p1']);
  });

  it('вошёл, но брони нет — на модерацию', async () => {
    const run = vi.fn().mockResolvedValue({ rows: [] });
    const d = await decidePlaceReviewPublication(run, { userId: 'u1', placePk: 'p1' });
    expect(d.status).toBe('pending');
  });

  it('отказ базы при проверке брони не публикует отзыв «на всякий случай»', async () => {
    const run = vi.fn().mockRejectedValue(new Error('db down'));
    await expect(decidePlaceReviewPublication(run, { userId: 'u1', placePk: 'p1' })).rejects.toThrow('db down');
  });
});

describe('SQL гейта', () => {
  it('бронь — завершённая, не удалённая, тура, который идёт к месту (не «рядом»)', () => {
    expect(COMPLETED_BOOKING_TO_PLACE_SQL).toContain("b.booking_status = 'completed'");
    expect(COMPLETED_BOOKING_TO_PLACE_SQL).toContain('b.deleted_at IS NULL');
    expect(COMPLETED_BOOKING_TO_PLACE_SQL).toContain("link.link_kind IN ('main_place', 'waypoint')");
    expect(COMPLETED_BOOKING_TO_PLACE_SQL).toContain('ot_m.main_place_id = $2');
  });

  it('условие видимости не падает без колонки и не прячет уже опубликованные', () => {
    const sql = placeReviewVisibleSql('rv');
    expect(sql).toContain("to_jsonb(rv)->>'is_hidden'");
    expect(sql).toMatch(/COALESCE\(.*, FALSE\) = FALSE/);
  });
});

describe('места чтения и записи', () => {
  it('GET API и карточка места читают только видимые отзывы (список и сводка)', () => {
    const api = read('app/api/places/[id]/reviews/route.ts');
    expect(api).toContain("placeReviewVisibleSql('rv')");
    const detail = read('lib/places/place-detail.ts');
    expect(detail.match(/placeReviewVisibleSql\('rv'\)/g)?.length).toBe(2);
  });

  it('POST: без брони отзыв создаётся скрытым, публикация — только по решению гейта', () => {
    const api = read('app/api/places/[id]/reviews/route.ts');
    expect(api).toContain('decidePlaceReviewPublication');
        expect(api).toMatch(/INSERT INTO reviews \(place_id, user_id, rating, comment, author_name, is_verified, is_hidden\)/);
    expect(api).not.toMatch(/VALUES \(\$1, \$2, \$3, \$4, false\)/);
  });

  it('одобрение модератором снимает скрытие — обе точки', () => {
    expect(read('app/api/admin/content/reviews/[id]/moderate/route.ts')).toMatch(/is_verified = true, is_hidden = false/);
    expect(read('app/api/admin/content/reviews/route.ts')).toMatch(/is_verified = true, is_hidden = false/);
  });

  it('миграция только добавляет колонки: ничего не удаляет и не скрывает', () => {
    const m = read('migrations/1540_place_reviews_moderation.sql')
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(m).toMatch(/is_hidden BOOLEAN NOT NULL DEFAULT FALSE/);
    expect(m).not.toMatch(/\b(DELETE|TRUNCATE|DROP|UPDATE)\b/i);
  });

  it('на страницах мест нет разметки AggregateRating', () => {
    for (const f of ['app/places/[id]/page.tsx', 'app/places/[id]/_PlaceDetailClient.tsx', 'components/places/PlaceReviews.tsx', 'lib/places/place-detail.ts']) {
      expect(read(f), f).not.toMatch(/aggregateRating|AggregateRating/);
    }
  });
});
