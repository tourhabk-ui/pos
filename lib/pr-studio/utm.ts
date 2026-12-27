/**
 * PR-студия: генератор и проверка UTM для ссылок на vedarai.ru.
 *
 * Формат (концепт PR-студии, §2.6):
 *   ?utm_source=<площадка>&utm_medium=<social|article|catalog|forum>&utm_campaign=<слаг>
 * Только на ссылки на vedarai.ru. utm_content и utm_term не ставятся никогда.
 *
 * Модуль без базы и без node-зависимостей.
 */

export const VEDAR_UTM_MEDIUMS = ['social', 'article', 'catalog', 'forum'] as const;
export type VedarUtmMedium = (typeof VEDAR_UTM_MEDIUMS)[number];

export interface BuildVedarUtmInput {
  url: string;
  /** Площадка публикации: dzen, vk, x, max, devto … Становится utm_source. */
  platform: string;
  medium: VedarUtmMedium | string;
  /** Слаг кампании; нормализуется (нижний регистр, дефисы). */
  campaign: string;
}

export interface UtmCheck {
  ok: boolean;
  /** Ссылка ведёт на vedarai.ru (или www.vedarai.ru). */
  isVedar: boolean;
  problems: string[];
  utm: { source: string | null; medium: string | null; campaign: string | null };
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'j',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** Слаг метки: нижний регистр, кириллица транслитом, прочее — дефис. */
export function normalizeUtmSlug(raw: string): string {
  const lower = String(raw ?? '').trim().toLowerCase();
  let out = '';
  for (const ch of lower) out += TRANSLIT[ch] ?? ch;
  return out
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '');
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

export function isVedarUrl(raw: string): boolean {
  const u = parseUrl(raw);
  if (!u) return false;
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  return host === 'vedarai.ru' || host === 'www.vedarai.ru';
}

function isMedium(v: string): v is VedarUtmMedium {
  return (VEDAR_UTM_MEDIUMS as readonly string[]).includes(v);
}

/**
 * Ставит на ссылку vedarai.ru ровно три метки нового формата.
 * Ссылка не на vedarai.ru возвращается без изменений.
 * Прежние utm_* (включая utm_content / utm_term) снимаются и заменяются.
 * Прочие параметры и якорь сохраняются.
 */
export function buildVedarUtmUrl(input: BuildVedarUtmInput): string {
  const u = parseUrl(input.url);
  if (!u || !isVedarUrl(input.url)) return input.url;

  const source = normalizeUtmSlug(input.platform);
  const medium = normalizeUtmSlug(String(input.medium));
  const campaign = normalizeUtmSlug(input.campaign);
  if (!source) throw new Error('buildVedarUtmUrl: пустая площадка (utm_source)');
  if (!isMedium(medium)) {
    throw new Error(`buildVedarUtmUrl: utm_medium должен быть одним из ${VEDAR_UTM_MEDIUMS.join('|')}, получено «${input.medium}»`);
  }
  if (!campaign) throw new Error('buildVedarUtmUrl: пустой слаг кампании (utm_campaign)');

  const kept: Array<[string, string]> = [];
  u.searchParams.forEach((value, key) => {
    if (!key.toLowerCase().startsWith('utm_')) kept.push([key, value]);
  });
  const params = new URLSearchParams(kept);
  params.set('utm_source', source);
  params.set('utm_medium', medium);
  params.set('utm_campaign', campaign);

  const hash = u.hash;
  const query = params.toString();
  // Всегда https: ссылку по http свой же валидатор отклонял (ревью #4645).
  return `https://${u.host}${u.pathname}${query ? `?${query}` : ''}${hash}`;
}

/** Проверяет UTM на ссылке. Ссылка не на vedarai.ru метками не судится (ok: true). */
export function validateVedarUtmUrl(url: string): UtmCheck {
  const u = parseUrl(url);
  const empty = { source: null, medium: null, campaign: null };
  if (!u) return { ok: false, isVedar: false, problems: ['адрес не разбирается'], utm: empty };
  if (!isVedarUrl(url)) return { ok: true, isVedar: false, problems: [], utm: empty };

  const problems: string[] = [];
  const keys: string[] = [];
  u.searchParams.forEach((_v, k) => keys.push(k));
  const lowerKeys = keys.map((k) => k.toLowerCase());

  const source = u.searchParams.get('utm_source');
  const medium = u.searchParams.get('utm_medium');
  const campaign = u.searchParams.get('utm_campaign');

  if (!source) problems.push('нет utm_source');
  if (!medium) problems.push('нет utm_medium');
  else if (!isMedium(medium)) problems.push(`utm_medium «${medium}» не из ${VEDAR_UTM_MEDIUMS.join('|')}`);
  if (!campaign) problems.push('нет utm_campaign');
  else if (campaign !== normalizeUtmSlug(campaign)) problems.push(`utm_campaign «${campaign}» не нормализован`);
  if (source && source !== normalizeUtmSlug(source)) problems.push(`utm_source «${source}» не нормализован`);

  for (const banned of ['utm_content', 'utm_term']) {
    if (lowerKeys.includes(banned)) problems.push(`запрещённая метка ${banned}`);
  }
  for (const k of lowerKeys) {
    if (k.startsWith('utm_') && !['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].includes(k)) {
      problems.push(`лишняя метка ${k}`);
    }
  }
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    if (lowerKeys.filter((x) => x === k).length > 1) problems.push(`метка ${k} повторяется`);
  }
  if (u.protocol !== 'https:') problems.push('ссылка не по https');

  return {
    ok: problems.length === 0,
    isVedar: true,
    problems,
    utm: { source, medium, campaign },
  };
}
