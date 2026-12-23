/**
 * Первый абзац карточки маршрута, у которого нет описания, — из фактов карточки.
 *
 * Без текста колонка начиналась словами «Описание этого маршрута было написано
 * не по источникам — мы его убрали»: правда о карточке, но не ответ о маршруте.
 * Теперь первым стоит, что за маршрут, а строка об убранном описании — после
 * фактов (components/routes/RouteDescriptionNotice). То же правило, что у
 * карточки места (lib/places/fact-lead).
 *
 * Ничего не сочиняется: числа — те же ячейки, что в сетке фактов
 * (route-facts-grid), высоты — профиль линии, точки — только связи рода
 * «точка пути». Неразмеченная связь и место рядом в абзац не идут: его
 * цитируют без соседних строк. Факта нет — нет и слов о нём (§4.0); ни одного
 * факта — нет и абзаца.
 */
import type { RouteFactCell } from '@/lib/routes/route-facts-grid';
import { ROUTE_DIFFICULTY_RU } from '@/lib/places/zone-labels';

const POINTS_IN_LEAD = 4;

export interface RouteFactLeadInput {
  title: string;
  /** Ячейки сетки фактов: абзац и сетка не могут назвать разные числа. */
  cells: readonly RouteFactCell[];
  /** В длину по линии вошла дорога подъезда (lib/routes/approach-caption). */
  lengthWithApproach: boolean;
  /** Высоты профиля; null — профиля нет или линия не сходится с местом. */
  relief: { minM: number | null; maxM: number | null; byModel: boolean } | null;
  parkName: string | null;
  waypoints: ReadonlyArray<{ placeName: string; linkKind?: string }>;
}

const words = (s: string) => ` ${s.toLocaleLowerCase('ru-RU').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;

function cellWords(c: RouteFactCell): string | null {
  switch (c.key) {
    case 'distance': return `длина ${c.value}`;
    case 'duration': return `время в пути ${c.value}`;
    case 'gain': return `набор высоты ${c.value.replace(/^\+/, '')}`;
    case 'difficulty': {
      const ru = c.difficultyCode ? ROUTE_DIFFICULTY_RU[c.difficultyCode] : undefined;
      return ru ?? null;
    }
    // Сезон из паспорта бывает длинной фразой — он остаётся в сетке.
    case 'season': return null;
  }
}

export function routeFactLead(r: RouteFactLeadInput): string | null {
  const title = r.title.trim();
  // «Сложный» согласовано со словом «маршрут» — стоит сразу за ним.
  const facts = [...r.cells].sort((a, b) => Number(b.key === 'difficulty') - Number(a.key === 'difficulty')).map(cellWords).filter((w): w is string => w !== null);
  const out: string[] = [];
  if (r.lengthWithApproach && r.cells.some((c) => c.key === 'distance')) {
    out.push('Длина посчитана по всей записанной линии, вместе с дорогой до места.');
  }
  const { minM, maxM, byModel } = r.relief ?? { minM: null, maxM: null, byModel: false };
  if (minM != null && maxM != null && Number.isFinite(minM) && Number.isFinite(maxM) && maxM > minM) {
    const m = (n: number) => Math.round(n).toLocaleString('ru-RU');
    out.push(`Высота по линии маршрута — от ${m(minM)} до ${m(maxM)} м над уровнем моря${byModel ? ' (по модели рельефа)' : ''}.`);
  }
  const park = r.parkName?.trim();
  if (park) out.push(`Территория: ${park}.`);
  // Точка, уже названная в имени маршрута, ничего не добавляет.
  const points = [...new Set(r.waypoints
    .filter((w) => w.linkKind === 'waypoint')
    .map((w) => w.placeName.trim())
    .filter((n) => n && !words(title).includes(words(n))))];
  if (points.length > 0) {
    const more = points.length - POINTS_IN_LEAD;
    out.push(`Точки на пути: ${points.slice(0, POINTS_IN_LEAD).join(', ')}${more > 0 ? ` и ещё ${more}` : ''}.`);
  }
  if (facts.length === 0 && out.length === 0) return null;
  return [`${title} — маршрут на Камчатке${facts.length > 0 ? `: ${facts.join(', ')}` : ''}.`, ...out].join(' ');
}
