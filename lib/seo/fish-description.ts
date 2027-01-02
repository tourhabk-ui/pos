/**
 * Описание страницы вида рыбы (/fish/[id]) для выдачи.
 *
 * Склейка всех фактов вида давала 220–313 знаков, а выдача показывает около
 * 160 — и обрезала как раз сезон, ради которого страницу ищут (аудит
 * vedarai.ru 01.10). Сезон — первым, остальное — по предложениям, пока
 * помещается (lib/seo/meta-description).
 */
import type { FishSpecies } from '@/lib/fish-species';
import { metaDescription } from '@/lib/seo/meta-description';

export function fishMetaDescription(
  species: Pick<FishSpecies, 'season' | 'shortDesc' | 'recordKg' | 'habitat'>,
): string {
  return metaDescription(
    `Сезон: ${species.season}. ${species.shortDesc} Рекорд: ${species.recordKg}. Место: ${species.habitat}.`,
  );
}

/**
 * Точечные сниппеты видов под запросы Google (Search Console 18–20.11).
 * Без « | Ведар»; вместе title ≤ 60, description ≤ 160.
 */
export interface FishSearchMeta {
  title: string;
  description: string;
}

export const FISH_SEARCH_META: Readonly<Record<string, FishSearchMeta>> = {
  // /fish/forel — 16 показов в топ-10, 0 кликов. Шаблон ставил латинские
  // имена в title и начинал описание с «Сезон:», обрезая суть.
  forel: {
    title: 'Водится ли форель на Камчатке: микижа, где и когда ловить',
    description:
      'Да, форель на Камчатке водится — микижа (радужная форель); ловится круглый год, зимой со льда. Рекорд до 6,5 кг, краснокнижные запреты.',
  },
  // Викторина «царь лососей»: страница есть, в GSC 18–21.11 её не было.
  chavycha: {
    title: 'Чавыча на Камчатке — царь лососей',
    description:
      'Самый крупный тихоокеанский лосось: её называют царём лососей, царём-рыбой и королевским лососем (king salmon). Сезон хода — 1 июня — 15 июля.',
  },
  // «кунжа» — 120 показов, 0 кликов, позиция 8,27 (GSC 18.11–02.12, dataState=all).
  // Шаблон ставил латынь в title и начинал описание с «Сезон:».
  kundzha: {
    title: 'Кунджа на Камчатке — хищный голец',
    description:
      // Сыщик 14.12: после 04.12 показы по «кунжа» упали; слово возвращаем
      // в description (в title оно и так есть). Только метаданные.
      // Сыщик 02.01.2027, задача №4: главный запрос — «кунжа» через «ж».
      'Кунджа (кунжа) на Камчатке — крупный хищный голец, проходной. Сезон ловли — июль–сентябрь. Где держится: устья рек, эстуарии, морские побережья.',
  },
};

export function fishSearchMeta(id: string | null | undefined): FishSearchMeta | null {
  return id ? FISH_SEARCH_META[id] ?? null : null;
}
