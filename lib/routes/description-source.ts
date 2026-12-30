/**
 * Записан ли источник у описания маршрута (слово владельца 28.12 «да, начни со
 * списка маршрутов»).
 *
 * После 1600–1606 у 63 маршрутов текст собран по паспортам, и ссылка на паспорт
 * лежит в журнале происхождения (911). Остальные описания никто не сверял.
 * Судится последняя запись журнала по маршруту и длина текста: журнал хранит
 * не текст, а длину, поэтому «та же длина» — тот же текст, другая — текст с тех
 * пор правили, и записанный источник к нему уже не относится.
 *
 * Источник ЗАПИСИ (`source_name`, `source_url`) признаком не считается — так же,
 * как у мест (1310): он говорит, откуда пришла карточка, а не откуда текст.
 *
 * Приговор — о записи, а не о правде: «источник не записан» не значит
 * «выдумано». Чистая логика, решает человек.
 */
import { isModelDescriptionWriter } from '@/lib/places/description-by-model';

/** От худшего к лучшему — в этом порядке идёт список. */
export const ROUTE_TEXT_SOURCES = ['model', 'no_journal', 'edited_after', 'named_without_link', 'sourced'] as const;
export type RouteTextSource = (typeof ROUTE_TEXT_SOURCES)[number];

export const ROUTE_TEXT_SOURCE_WORDS: Record<RouteTextSource, string> = {
  model: 'текст написала модель',
  no_journal: 'кто написал текст, не записано',
  edited_after: 'после записи в журнале текст правили: к нынешнему она не относится',
  named_without_link: 'автор текста записан, ссылки на источник нет',
  sourced: 'ссылка на источник записана',
};

export interface LastRouteTextWrite {
  by: string | null;
  chars: number | null;
  facts: unknown;
}

/** Скобка внутри адреса — его часть («Горелый_(вулкан)»), лишняя закрывающая — конец фразы. */
function cutAtUnpairedBracket(raw: string): string {
  let open = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '(') open += 1;
    else if (raw[i] === ')' && --open < 0) return raw.slice(0, i);
  }
  return raw;
}

/** Ссылки, названные в фактах журнала: и сами адреса, и адрес внутри фразы. */
export function linksInFacts(facts: unknown): string[] {
  const text = JSON.stringify(facts ?? null) ?? '';
  const pattern = /https?:\/\/[^\s"\\<>]+/gu;
  const links = new Set<string>();
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const cut = cutAtUnpairedBracket(m[0]);
    // Дальше ищем с места обрезки: следом без пробела может стоять ещё один адрес.
    pattern.lastIndex = m.index + cut.length;
    links.add(cut.replace(/[.,;(]+$/u, ''));
  }
  return [...links];
}

export function routeTextSource(last: LastRouteTextWrite | null, currentChars: number): RouteTextSource {
  if (!last) return 'no_journal';
  // Длина в журнале не записана — о каком тексте запись, не знаем.
  if (last.chars === null || last.chars !== currentChars) return 'edited_after';
  if (isModelDescriptionWriter(last.by)) return 'model';
  return linksInFacts(last.facts).length > 0 ? 'sourced' : 'named_without_link';
}
