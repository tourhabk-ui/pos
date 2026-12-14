/**
 * Сниппет карточки тура: title и description (Сыщик, 12.12.2026).
 *
 * Поводом стал тур «Мыс маячный и халактырский пляж»: имя тура в базе записано
 * строчными («маячный», «халактырский»), а description у него был 88 знаков —
 * одно предложение. Описание карточки режет `metaDescription` по концу
 * предложения; у лида из трёх предложений (88 + 83 + 28 знаков) второе не
 * помещалось в 160, и от лида оставалась первая фраза.
 *
 * Здесь два узких правила, оба только про метаданные (H1 и текст страницы не
 * трогаем) и оба по данным самой карточки — ничего сочинённого:
 *
 *   1. `capitalizeProperNames` — имена собственные из короткого словаря пишутся
 *      с заглавной в title и og:title. Правка имени в самой записи тура —
 *      отдельное решение, оно меняет видимый H1.
 *   2. `tourSnippetDescription` — если обычное описание вышло короче 110 знаков
 *      (а у карточки есть ещё предложения), предложения собираются заново:
 *      те, что не влезают в 155, пропускаются, а не режутся; в конец, если
 *      место осталось, добавляется «Заявка оператору на Ведаре.» — то же
 *      действие, что у кнопки «Оставить заявку» на карточке. Описания длиннее
 *      110 знаков остаются как были.
 */
import { metaDescription } from '@/lib/seo/meta-description';
import { stripTags } from '@/lib/html/text';

/** Нижняя граница «нормального» описания: короче — пересобираем. */
export const SNIPPET_MIN = 110;
/** Верхняя граница пересобранного описания. */
export const SNIPPET_MAX = 155;
/** Цель для пересобранного описания: ниже неё дописываем действие. */
export const SNIPPET_TARGET = 140;
/** Действие карточки: форма «Оставить заявку» уходит оператору. */
export const REQUEST_TAIL = 'Заявка оператору на Ведаре.';

/**
 * Точечные meta description карточек туров (Сыщик, 14.12.2026).
 *
 * «Мыс Маячный и Халактырский пляж»: пересобранное описание из трёх
 * предложений (~1000 px в Arial 14) шире сниппета (~920 px). Убрано среднее
 * предложение «По четыре человека в машине.»; смысл и ключевые слова
 * («маяк», «Три Брата», «Халактырского пляжа», «за один день») остаются, первым
 * словом добавлено имя тура. Только метаданные: H1 и текст карточки не трогаем.
 */
export const TOUR_META_DESCRIPTION_OVERRIDES: Readonly<Record<string, string>> = {
  'mys-mayachnyj-i-halaktyrskij-plyazh':
    'Мыс Маячный: Петропавловский маяк, скалы «Три Брата» и чёрный песок Халактырского пляжа за один день.',
};

export function tourMetaDescriptionOverride(slug: string | null | undefined): string | null {
  return (slug && TOUR_META_DESCRIPTION_OVERRIDES[slug]) ?? null;
}

/** Имена собственные Камчатки, которые в записях туров встречаются строчными. */
const PROPER_NAMES = ['мыс Маячный', 'Халактырский пляж'] as const;

/** Кириллическая граница слова: \b в JS не знает кириллицу. */
const CYR = 'а-яёА-ЯЁ';

/**
 * «Мыс маячный и халактырский пляж» → «Мыс Маячный и Халактырский пляж».
 * Меняет только регистр слов из словаря; остальной текст не трогает. Если имя
 * стоит в начале строки, его первая буква остаётся заглавной.
 */
export function capitalizeProperNames(title: string): string {
  let out = title;
  for (const name of PROPER_NAMES) {
    const re = new RegExp(`(?<![${CYR}])${name.replace(/ /g, '\\s+')}(?![${CYR}])`, 'giu');
    out = out.replace(re, (m, offset: number) => {
      const fixed = offset === 0 ? name.charAt(0).toUpperCase() + name.slice(1) : name;
      return m === fixed ? m : fixed;
    });
  }
  return out;
}

function sentencesOf(text: string): string[] {
  const t = stripTags(text).replace(/\s+/g, ' ').trim();
  return t ? (t.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/gu) ?? []).map((s) => s.trim()).filter(Boolean) : [];
}

/**
 * Предложения подряд, пока влезают в `max`; не влезшее пропускается, а не
 * режется. Пусто — если не подошло ни одно.
 */
function packSentences(sentences: readonly string[], max: number): string {
  let out = '';
  for (const s of sentences) {
    if (!/[.!?]$/u.test(s)) continue; // обрывок без точки в описание не берём
    const next = out ? `${out} ${s}` : s;
    if (next.length <= max) out = next;
  }
  return out;
}

/**
 * Описание карточки тура. `source` — тот же текст, из которого раньше резалось
 * описание (лид или лид + полное описание). Пусто — пусто: заглушку подставляет
 * вызывающий.
 */
export function tourSnippetDescription(source: string | null | undefined): string {
  const base = metaDescription(source);
  if (base.length >= SNIPPET_MIN || base === '') return base;
  const packed = packSentences(sentencesOf(source ?? ''), SNIPPET_MAX);
  let out = packed.length > base.length ? packed : base;
  if (out.length < SNIPPET_TARGET && out.length + 1 + REQUEST_TAIL.length <= SNIPPET_MAX) {
    out = `${out} ${REQUEST_TAIL}`;
  }
  return out;
}
