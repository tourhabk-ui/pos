/**
 * «По материалам: …» под описанием места (30.12). Ссылки берутся из журнала
 * происхождения (911): последняя запись, и только пока длина текста та же —
 * под переписанным текстом чужое имя было бы неправдой.
 *
 * Показываются сайты из списка: официальные и справочные. topkam.ru просит прямую
 * ссылку на себя, Википедия — указать источник. Адрес вне списка на экран не выходит:
 * решение владельца 17.08 — чужие витрины не рекламируем.
 */
import { linksInFacts, routeTextSource, type LastRouteTextWrite } from '@/lib/routes/description-source';

export const MATERIAL_SITES: Readonly<Record<string, string>> = {
  'topkam.ru': 'Камчатский туристический портал «Топкам»',
  'kamchatsky-krai.ru': 'краеведческий сайт «Камчатский край»',
  'visitkamchatka.ru': 'портал visitkamchatka.ru',
  'vulcanikamchatki.ru': 'природный парк «Вулканы Камчатки»',
  'kronoki.ru': 'Кроноцкий заповедник',
  'mintur.kamgov.ru': 'Министерство туризма Камчатского края',
  'minprir.kamgov.ru': 'Министерство природных ресурсов Камчатского края',
  'ru.wikipedia.org': 'Википедия',
};

export interface TextMaterial { label: string; url: string }

export function textMaterials(last: LastRouteTextWrite | null, currentChars: number | null): TextMaterial[] {
  if (currentChars === null || routeTextSource(last, currentChars) !== 'sourced') return [];
  const bySite = new Map<string, TextMaterial>();
  for (const url of linksInFacts(last?.facts)) {
    let host: string;
    try {
      host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      continue;
    }
    const label = MATERIAL_SITES[host];
    if (label && !bySite.has(host)) bySite.set(host, { label, url });
  }
  return [...bySite.values()];
}
