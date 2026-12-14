import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { selectAuroraTours, type LandingBlockTour } from '@/lib/landings/tours';

const tour = (o: Partial<LandingBlockTour>): LandingBlockTour => ({
  id: '1', slug: 'tur', title: 'Тур', base_price: '10000', price_unit: 'per_person', duration_hours: '8',
  operator_name: 'Оператор', operator_slug: null, operator_public: null,
  season_start: null, season_end: null, next_open_date: null, any_day_open: null, ...o,
});

const cover = '/api/images/s3/photos/laguna-expedition/cover.jpg';

const dva = tour({
  id: '70', slug: 'lagexp-dva-vulkana-avachinskij-pereval',
  title: 'Два вулкана (Авачинский перевал) в снегоходной нарте',
  activity_type: 'snowmobile', season_start: '2026-11-13', season_end: '2027-04-10', cover,
  next_open_date: '2026-12-20',
});
const dom = tour({
  id: '78', slug: 'lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck',
  title: 'К Домашним вулканам на вездеходе Sever Truck',
  activity_type: 'jeep_safari', season_start: '2026-11-13', season_end: '2027-04-10', cover,
});
const max = tour({
  id: '83', slug: 'lagexp-kamchatka-na-maksimum-zimnij-marshrut',
  title: 'Камчатка на максимум: зимний маршрут',
  activity_type: 'jeep_safari', season_start: '2026-11-13', season_end: '2027-04-16', cover,
  next_open_date: '2026-12-15',
});
const fish1 = tour({
  id: '36', slug: 'zimnyaya-rybalka-noyabr-yanvar',
  title: 'Зимняя рыбалка: ноябрь — январь',
  activity_type: 'fishing', season_start: '2026-11-15', season_end: '2027-01-15',
  cover: '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg',
  next_open_date: '2026-12-15',
});
const fish2 = tour({
  id: '37', slug: 'zimnyaya-rybalka-yanvar-mart',
  title: 'Зимняя рыбалка: январь — март',
  activity_type: 'fishing', season_start: '2027-01-15', season_end: '2027-03-20',
  cover: '/api/images/s3/photos/fishingkam/2025-01-27_142814.jpg',
  next_open_date: '2027-01-15',
});
const noPhoto = tour({
  id: '16', slug: 'mestechko-snegohod-avachinskiy-pereval',
  title: 'Авачинский перевал (снегоход)',
  activity_type: 'snowmobile', cover: null,
});

describe('сияние: устойчивый блок зимних выездов', () => {
  it('не берёт зимнюю рыбалку и не зависит от ближайшей даты', () => {
    const a = selectAuroraTours([fish1, max, fish2, dom, dva, noPhoto]);
    const b = selectAuroraTours([
      { ...fish1, next_open_date: '2026-12-01' },
      { ...dva, next_open_date: null },
      fish2, max, dom, noPhoto,
    ]);
    expect(a.map((t) => t.slug)).toEqual([
      'lagexp-dva-vulkana-avachinskij-pereval',
      'lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck',
      'lagexp-kamchatka-na-maksimum-zimnij-marshrut',
    ]);
    expect(b.map((t) => t.slug)).toEqual(a.map((t) => t.slug));
    expect(a.some((t) => /рыбал/i.test(t.title))).toBe(false);
  });

  it('без фото закреплённый тур не занимает место', () => {
    const picked = selectAuroraTours([{ ...dva, cover: null }, dom, max, fish1]);
    expect(picked.map((t) => t.slug)).toEqual([
      'lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck',
      'lagexp-kamchatka-na-maksimum-zimnij-marshrut',
    ]);
  });

  it('миграция 1556 добавляет ссылку на 3 дня зимой идемпотентно', () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1556_zima_backlink_3_dnya_zimoy_1512.sql'), 'utf8');
    expect(sql).toContain('/kamchatka-za-3-dnya-zimoy');
    expect(sql).toContain("slug = 'zima'");
    expect(sql).toContain("NOT LIKE '%/kamchatka-za-3-dnya-zimoy%'");
    expect(sql).not.toMatch(/UPDATE\s+operator_tours/i);
  });
});
