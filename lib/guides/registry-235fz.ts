/**
 * 235-ФЗ: сведения гида / инструктора-проводника из единого федерального реестра.
 *
 * Закон (235-ФЗ от 04.07.2026, ст. 1; в силу с 01.03.2027 по ст. 2 ч. 2):
 * размещение информации об услугах экскурсовода (гида), гида-переводчика или
 * инструктора-проводника, в том числе на агрегаторах, — с ФИО, уникальным
 * номером записи в едином федеральном реестре и ссылкой на неё; у
 * инструктора-проводника — ещё вид и категория сложности маршрута. Владелец
 * агрегатора проверяет наличие ссылки и совпадение сведений и прекращает
 * распространение при несоответствии.
 *
 * Здесь — только чистые функции (без БД): правило показа одно на все места.
 *
 * Решение по умолчанию (фаза 1):
 * - ДО перехода (01.03.2027 00:00 по Камчатке) на сайте ничего не меняется,
 *   пока данные не заполнены: публичная выдача гидов прежняя. Если сведения
 *   заполнены И администратор отметил «проверено в реестре» — строка реестра
 *   показывается на профиле гида, в списке /guides и на туре, который гид
 *   проводит сам.
 * - ПОСЛЕ перехода гид без полного и сверенного набора сведений не
 *   рекламируется как гид: его нет в /guides, профиль /guides/[id] отдаёт 404,
 *   его нет в sitemap. На странице тура, который продаёт такой гид, вместо
 *   «Проводит этот тур сам» — нейтральная строка без утверждений о гиде.
 *   Сам тур не снимается: снятие туров — решение владельца.
 * - Номер и ссылку никто не выдумывает: пусто — значит пусто. Сверка с
 *   реестром — вручную администратором (реестр не парсим).
 *
 * Флаг GUIDE_REGISTRY_235FZ: 'on' — правило «после перехода» действует сразу
 * (для проверки на стенде), 'off' — не действует никогда (аварийный откат),
 * иначе — по дате GUIDE_REGISTRY_CUTOVER.
 */

/** 01.03.2027 00:00 по Камчатке (UTC+12) — самый ранний момент 1 марта в РФ. */
export const GUIDE_REGISTRY_CUTOVER = new Date('2027-02-28T12:00:00Z');

export type RegistryKind = 'guide' | 'instructor';

export const REGISTRY_KIND_LABEL: Record<RegistryKind, string> = {
  guide: 'Единый федеральный реестр экскурсоводов (гидов) и гидов-переводчиков',
  instructor: 'Единый федеральный реестр инструкторов-проводников',
};

export interface GuideRegistryFields {
  guide_reg_kind: string | null;
  guide_reg_number: string | null;
  guide_reg_url: string | null;
  guide_reg_route_kind: string | null;
  guide_reg_route_category: string | null;
  guide_reg_verified: boolean | null;
  guide_reg_checked_at: string | Date | null;
}

/** Что показывать туристу: всё готово для строки реестра. */
export interface GuideRegistryView {
  kind: RegistryKind;
  kindLabel: string;
  number: string;
  url: string;
  routeKind: string | null;
  routeCategory: string | null;
  checkedAt: string | null;
}

export type EnforceFlag = 'on' | 'off' | 'date';

export function readEnforceFlag(raw: string | undefined = process.env.GUIDE_REGISTRY_235FZ): EnforceFlag {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'on' || v === '1' || v === 'true') return 'on';
  if (v === 'off' || v === '0' || v === 'false') return 'off';
  return 'date';
}

/** Действует ли правило «без реестра — не рекламируем как гида». */
export function registryRuleActive(now: Date = new Date(), flag: EnforceFlag = readEnforceFlag()): boolean {
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return now.getTime() >= GUIDE_REGISTRY_CUTOVER.getTime();
}

function clean(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  return t === '' ? null : t;
}

/**
 * Ссылка на запись реестра: только https, без логина/пароля в адресе, длина
 * разумная. Домен единого федерального реестра здесь НЕ зашит: официальный
 * адрес не подтверждён первоисточником на 15.12.2026 (не угадываем) —
 * домен сверяет администратор при отметке «проверено в реестре».
 * `isGovHost` — подсказка администратору, не условие показа.
 */
export function checkRegistryUrl(raw: string | null | undefined): { ok: boolean; isGovHost: boolean; reason?: string } {
  const s = clean(raw);
  if (!s) return { ok: false, isGovHost: false, reason: 'ссылка не указана' };
  if (s.length > 500) return { ok: false, isGovHost: false, reason: 'слишком длинная ссылка' };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, isGovHost: false, reason: 'не похоже на адрес' };
  }
  if (u.protocol !== 'https:') return { ok: false, isGovHost: false, reason: 'нужна ссылка https://' };
  if (u.username || u.password) return { ok: false, isGovHost: false, reason: 'в ссылке не должно быть логина' };
  const host = u.hostname.toLowerCase();
  const isGovHost = host === 'gov.ru' || host.endsWith('.gov.ru') || host === 'gosuslugi.ru' || host.endsWith('.gosuslugi.ru');
  return { ok: true, isGovHost };
}

/** Номер записи: непустой, без переводов строк, до 64 символов. */
export function checkRegistryNumber(raw: string | null | undefined): boolean {
  const s = clean(raw);
  return !!s && s.length <= 64 && !/[\r\n<>]/.test(s);
}

/** Полон ли набор сведений по закону (без учёта сверки администратором). */
export function registryComplete(f: GuideRegistryFields): boolean {
  const kind = f.guide_reg_kind;
  if (kind !== 'guide' && kind !== 'instructor') return false;
  if (!checkRegistryNumber(f.guide_reg_number)) return false;
  if (!checkRegistryUrl(f.guide_reg_url).ok) return false;
  if (kind === 'instructor' && (!clean(f.guide_reg_route_kind) || !clean(f.guide_reg_route_category))) return false;
  return true;
}

/**
 * Строка реестра для туриста или null. Показываем только полный набор,
 * который администратор сверил: агрегатор обязан проверить совпадение до
 * показа, непроверенные сведения могут не совпасть с реестром.
 */
export function registryView(f: GuideRegistryFields | null | undefined): GuideRegistryView | null {
  if (!f || f.guide_reg_verified !== true || !registryComplete(f)) return null;
  const kind = f.guide_reg_kind as RegistryKind;
  const checked = f.guide_reg_checked_at ? new Date(f.guide_reg_checked_at) : null;
  return {
    kind,
    kindLabel: REGISTRY_KIND_LABEL[kind],
    number: clean(f.guide_reg_number)!,
    url: clean(f.guide_reg_url)!,
    routeKind: kind === 'instructor' ? clean(f.guide_reg_route_kind) : null,
    routeCategory: kind === 'instructor' ? clean(f.guide_reg_route_category) : null,
    checkedAt: checked && !Number.isNaN(checked.getTime()) ? checked.toISOString() : null,
  };
}

/**
 * Можно ли рекламировать человека как гида / инструктора-проводника.
 * До перехода — да (как было); после — только со сверенной записью реестра.
 */
export function mayAdvertiseAsGuide(
  f: GuideRegistryFields | null | undefined,
  now: Date = new Date(),
  flag: EnforceFlag = readEnforceFlag(),
): boolean {
  if (!registryRuleActive(now, flag)) return true;
  return registryView(f) !== null;
}

/**
 * SQL-слагаемое для partners под псевдонимом `alias`: пусто до перехода (на
 * сайте ничего не меняется и запрос не трогает новые колонки), после — только
 * сверенные полные записи. Формат номера и ссылки проверяется при записи
 * (API администратора), здесь — наличие.
 */
export function registryAdvertSql(alias: string, now: Date = new Date(), flag: EnforceFlag = readEnforceFlag()): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) {
    throw new Error(`registryAdvertSql: недопустимый псевдоним «${alias}»`);
  }
  if (!registryRuleActive(now, flag)) return '';
  const a = alias;
  return ` AND ${a}.guide_reg_verified = TRUE
     AND ${a}.guide_reg_kind IN ('guide', 'instructor')
     AND COALESCE(btrim(${a}.guide_reg_number), '') <> ''
     AND ${a}.guide_reg_url LIKE 'https://%'
     AND (${a}.guide_reg_kind = 'guide'
          OR (COALESCE(btrim(${a}.guide_reg_route_kind), '') <> ''
              AND COALESCE(btrim(${a}.guide_reg_route_category), '') <> ''))`;
}

/** Нейтральная строка на туре гида без сверенной записи (после перехода). */
export const NEUTRAL_PERFORMER_LINE = 'Организатор тура';

/** schema.org PropertyValue для JSON-LD Person, когда запись показывается. */
export function registryJsonLd(v: GuideRegistryView | null): Record<string, unknown> | undefined {
  if (!v) return undefined;
  return { '@type': 'PropertyValue', propertyID: v.kindLabel, value: v.number, url: v.url };
}
