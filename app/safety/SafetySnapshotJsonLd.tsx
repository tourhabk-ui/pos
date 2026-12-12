import { JsonLd } from '@/components/seo/JsonLd';
import { SAFETY_PAGE_TITLE } from '@/lib/seo/safety-page';
import { liveWebPageJsonLd, safetySnapshotIso } from '@/lib/seo/live-page-jsonld';
import type { SafetyLiveData } from '@/app/_home/data';

/**
 * Узел WebPage для /safety со временем снимка данных — рядом со статьёй
 * (Сыщик 05.12). Article.dateModified остаётся датой ТЕКСТА статьи
 * (SAFETY_PAGE_DATE: когда правили слова), а лента на странице живая; её
 * время — «когда мы последний раз спрашивали источники» (см.
 * lib/seo/live-page-jsonld). Снимка нет (источники не ответили) — узла нет.
 *
 * `@id` узла — адрес страницы: на него уже ссылается
 * `Article.mainEntityOfPage`, и узлы сливаются в один. Только разметка: ничего
 * видимого этот блок не рисует.
 */
export default async function SafetySnapshotJsonLd({
  site,
  load,
}: {
  site: string;
  /** Общее с обстановкой чтение (React `cache`): одно на запрос. */
  load: () => Promise<SafetyLiveData | null>;
}) {
  const live = await load();
  const ld = liveWebPageJsonLd({
    url: `${site}/safety`,
    id: `${site}/safety`,
    name: SAFETY_PAGE_TITLE,
    mainEntityId: `${site}/safety#article`,
    snapshotAt: safetySnapshotIso(live),
  });
  return ld ? <JsonLd data={ld} /> : null;
}
