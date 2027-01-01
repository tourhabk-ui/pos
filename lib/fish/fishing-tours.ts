/**
 * Туры на рыбалку для справочника рыб: /fish/[id] и индекс /fish (20.11).
 * Перенесено из app/fish/[id]/page.tsx без изменений.
 */
import { query } from '@/lib/database';
import { detectFishSpecies } from '@/lib/fish/species-index';
import { tourHeroImageSql } from '@/lib/tours/hero-image';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { orderOffersBy } from '@/lib/tours/offer-order';

export interface FishingTour {
  id: number;
  /** Адрес карточки (ЧПУ, миграция 1114); null — ссылка по числу. */
  slug: string | null;
  title: string;
  base_price: number;
  /** За что цена: за человека, за группу (`operator_tours.price_unit`). */
  price_unit?: string | null;
  /** Свой снимок тура (lib/tours/hero-image), только с нашего адреса; нет — null. */
  cover?: string | null;
  /** Записанный автор этой обложки (`partners.gallery_credits`); записи нет — null. */
  cover_credit?: string | null;
  /** Виды, которые тур называет сам (название и описание, detectFishSpecies). */
  named_species?: string[];
  operator_name: string;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug: string | null;
  operator_public: boolean | null;
  duration_hours: number | null;
  /** Число дней многодневного тура (если > 1 — тур многодневный независимо от duration_hours). */
  multi_day_count?: number | null;
  /** Ближайшая дата со свободными местами ('YYYY-MM-DD'); нет — null. Ключ правила 1в. */
  nearest_free_date?: string | null;
  /** Тур «в любой день сезона» открыт сейчас (`anyDayOpenSql`). Ключ правила 1в. */
  any_day_open?: boolean | null;
  /** Даты сезона тура ('YYYY-MM-DD') — для отбора под сезон вида рыб. */
  season_start?: string | null;
  season_end?: string | null;
}

export async function getFishingTours(limit = 6): Promise<FishingTour[]> {
  try {
    const result = await query<FishingTour & { fish_text: string | null }>(`
      SELECT ot.id::int, ot.slug, ot.title, ot.base_price::float, ot.price_unit,
             CONCAT_WS(' ', ot.title, ot.short_description, ot.description) AS fish_text,
             ${tourHeroImageSql('ot')} AS cover, p.gallery_credits ->> ${tourHeroImageSql('ot')} AS cover_credit,
             ot.duration_hours::float,
             ot.multi_day_count::int,
             p.name AS operator_name, p.slug AS operator_slug, p.is_public AS operator_public,
             ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open,
             ot.season_start::text AS season_start, ot.season_end::text AS season_end
      FROM operator_tours ot
      JOIN partners p ON p.id = ot.operator_id
      WHERE ot.activity_type = 'fishing'
        AND ${publicTourSql('ot')}
    `);
    // Порядок — правило 1в (слово владельца 29.10), а не «дешевле выше»;
    // шесть первых — после порядка.
    const rows = result.rows.map(({ fish_text, ...r }) => ({
      ...r,
      cover: isOwnImageUrl(r.cover) ? r.cover.trim() : null,
      named_species: detectFishSpecies(fish_text ?? '').map((sp) => sp.id),
    }));
    return orderOffersBy(rows, (r) => ({ id: String(r.id), nearestFreeDate: r.nearest_free_date ?? null, anyDayOpen: r.any_day_open ?? null })).slice(0, limit);
  } catch (e) {
    // Без блока туров, а не с выдуманным, — но отказ виден (§4.0).
    const err = e as { code?: string; message?: string };
    console.error('[fish] туры на рыбалку не прочитаны:', `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return [];
  }
}
