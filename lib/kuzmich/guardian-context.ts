import { pool } from '@/lib/db-pool';
import { isoUtcSql, UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { ACC_META, type AccColor } from '@/lib/services/safety/kvert-vona';
import { loadWarningSourcesLine } from '@/lib/safety/source-freshness';
import { kfegsPhrase, kfegsIsFresh, levelForColor, type ScaleColor } from '@/lib/services/safety/volcano-scales';
import { placeTypeLabel } from '@/lib/places/type-label';
import { hazardLabelLower } from '@/lib/safety/hazard-labels';
import { isMarineMammalPlace, marineMammalNote } from '@/lib/safety/marine-mammals';
import { asProfileSource, honestSafetyFields } from '@/lib/safety/profile-source';
import { decodeAlertLines, decodeAlertText } from '@/lib/safety/alert-text';
import {
  exactNameKey, placeNameOrAliasSearchSql, placeRankOrderSql, significantWords, nameContainsAllWordsSql,
} from '@/lib/places/name-match';
import { describeForAgent } from '@/lib/places/description-voice';
import { containsPattern, foldYo, yoFoldedSql } from '@/lib/db/like';
import { KUZMICH_KNOWLEDGE_SCOPE_SQL } from '@/lib/kuzmich/knowledge-scope';
import { isVolcanoObservationStale, volcanoObservationDate, VOLCANO_STALE_DAYS } from '@/lib/services/safety/kvert-vona';
import { alertOrigin, UNKNOWN_ORIGIN_TEXT } from '@/lib/safety/alert-origin';
import { alertLineForPlace } from '@/lib/kuzmich/alert-mention';
import { loadVolcanoInput, volcanoLinesForName } from '@/lib/kuzmich/volcano-tool';
import { EMERGENCY_PRIMARY } from '@/lib/safety/emergency-numbers';
import { getPublicBaseUrl } from '@/lib/config';
import { placeRoutesFor, placeRoutesLines, routePageUrl, type PlaceRouteRow } from '@/lib/places/place-routes';
import { routeFacts } from '@/lib/ai/route-knowledge';
import { garbageSignature } from '@/lib/agents/evo/content-sanitizer';
import { PLACE_COLOR_WORD, PARK_SEASON_ANSWER, PARK_SEASON_NOTE, kamchatkaStamp, placeStatusFields } from '@/lib/safety/place-day-status';
import type { GuardianPlaceStatus, GuardianRouteStatus, GuardianStructured } from '@/lib/mcp/place-status-schema';
import { namedRouteAlerts, routeToday, routeTodayLines, ROUTE_TODAY_MARK, type RouteToday } from '@/lib/routes/route-today';
import { permitLinesForRoutes, routePermitCasesFor } from '@/lib/parks/route-permit';
import { approvedRouteCaseByParkName, approvedRouteLines } from '@/lib/parks/approved-routes';
import { stemRu } from '@/lib/search/query-words';
import { VERDICT_LABELS } from '@/lib/routes/go-verdict';
import { KURIL_NORTH_NOTE, isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { alertLineIsTitle } from '@/lib/safety/alert-line';

interface GuardianPlaceRow {
  /** id места — для ссылки на его карточку (только в чате, см. pageLinks). */
  id?: string;
  /** Скрытое место: ни координаты, ни ссылки (правило place-info-tool). */
  is_visible?: boolean | null;
  name: string;
  description: string | null;
  location_type: string | null;
  /** Район места: метка Северных Курил значит «вне сводок края» (lib/safety/kuril-north.ts). */
  zone?: string | null;
  lat: number | null;
  lng: number | null;
  hazard_types: string[] | null;
  profile_source: string | null;
  difficulty_level: number | null;
  altitude_m: number | null;
  nearest_medical_km: number | null;
  sat_communicator_required: boolean | null;
  /** Регистрация группы в МЧС, записанная у самого места (та же колонка, что в get_place_info). */
  registration_required?: boolean | null;
  capacity_per_day: number | null;
  open_from_date: string | null;
  open_to_date: string | null;
  is_open: boolean | null;
  current_crowds: number | null;
  active_alerts: string[] | null;
  recommender_status: string | null;
  alert_message: string | null;
  alert_severity: number | null;
  tourists_today: number | null;
  volcano_acc: string | null;
  volcano_ash_height_m: number | null;
  volcano_observed_at: string | null;
  /** Последняя строка сводки КФ ЕГС по этому месту (миграция 1010). */
  kfegs_color: ScaleColor | null;
  kfegs_raw: string | null;
  kfegs_seismicity: string | null;
  kfegs_date: string | null;
  linked_volcanoes: string | null;
  /** Когда статус места пересчитан. null — не записано. */
  status_updated_at?: string | null;
  /** Причина цвета от пересчёта (1461): park_season — тропы парка закрыты на межсезонье. */
  status_reason?: string | null;
  /** Псевдонимы места (place_aliases) — разговорные имена того же объекта. */
  aliases?: string[] | null;
}

/** Наблюдённый ACC вулкана (unassigned/отсутствие → null — без ложного «спокоен»). */
function accOf(p: GuardianPlaceRow): AccColor | null {
  const c = p.volcano_acc;
  return c === 'green' || c === 'yellow' || c === 'orange' || c === 'red' ? c : null;
}

function accLine(color: AccColor, p: GuardianPlaceRow): string {
  const meta = ACC_META[color];
  const ash = p.volcano_ash_height_m ? ` Пепел до ${(p.volcano_ash_height_m / 1000).toFixed(1)} км.` : '';
  const seen = p.volcano_observed_at
    // По Камчатке, как в get_volcano_status: по часам сервера (UTC)
    // наблюдение утра 25.09 читалось как 24.09 — два инструмента называли
    // одному агенту разные даты одного снимка (сверка 26.09).
    ? ` (наблюдение ${volcanoObservationDate(p.volcano_observed_at) ?? p.volcano_observed_at})`
    : '';
  // Старое наблюдение называется старым — так же, как в get_volcano_status
  // (kvertPhrase): до 29.09 guardian печатал «ЗЕЛЁНЫЙ — спокоен» по снимку
  // любой давности, и два инструмента давали агенту противоположные выводы
  // о свежести одного снимка (проверка MCP).
  if (isVolcanoObservationStale(p.volcano_observed_at)) {
    return `Авиационный цветовой код KVERT: последнее наблюдение${seen} — ${meta.short.toLowerCase()}, но оно старше ${VOLCANO_STALE_DAYS} дней: текущим его не считать, текущего кода нет.${ash}`;
  }
  return `Авиационный цветовой код KVERT: ${meta.short.toUpperCase()} — ${meta.label.toLowerCase()}.${ash}${seen}`;
}

/**
 * Вторая шкала — сводка КФ ЕГС (24.09). До этого MCP и Кузьмич отвечали про
 * Мутновский «KVERT: ЗЕЛЁНЫЙ — спокоен» при жёлтом у КФ ЕГС (сейсмичность
 * выше фона, сотни событий за сутки): авиационный код — не про тропу.
 *
 * Строки в сводке нет — вулкан ею не охвачен, молчим (как с KVERT). Строка
 * есть, но устарела — говорим, что устарела, а не выдаём старый цвет за
 * текущий и не молчим, будто её не было (§4.0).
 */
function kfegsLine(p: GuardianPlaceRow, nowMs: number = Date.now()): string | null {
  if (!p.kfegs_date || p.kfegs_raw === null) return null;
  if (!kfegsIsFresh(p.kfegs_date, nowMs)) {
    const [, m, d] = p.kfegs_date.split('-');
    return `Сводка КФ ЕГС по вулкану устарела (последняя за ${d}.${m}) — текущего уровня по ней нет.`;
  }
  const phrase = kfegsPhrase({
    color: p.kfegs_color, raw: p.kfegs_raw, seismicity: p.kfegs_seismicity, date: p.kfegs_date,
  });
  // Пояснение — только при повышенном уровне: у зелёного и неразобранного
  // кода «повышено» было бы неправдой. Повышено хотя бы одно из четырёх, а
  // не обязательно сейсмичность: она названа в фразе отдельно (#3138).
  const why = levelForColor(p.kfegs_color)
    ? ' Это не авиационный код: выше зелёного по этой шкале — повышено хотя бы одно из четырёх (сейсмичность, газ, термоаномалии или пепел).'
    : '';
  return `Шкала ${phrase}.${why}`;
}

interface AlertRow {
  title: string;
  severity: number;
  description: string | null;
  source_url: string | null;
  external_id: string | null;
}

interface KnowledgeRow {
  title: string;
  compiled_truth: string;
  type: string;
}



function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яёa-z0-9\s]/gi, ' ').replace(/\s+/g, ' ').trim();
}

// Паттерны попыток перехвата инструкций модели (issue #328). Пользовательский
// ввод (напр. название места) эхом уходит в контекст для callAIFast/
// callAIWaterfall — маркеры ролей и «забудь инструкции» надо обезвредить ДО
// формирования промпта. Держим RU и EN формы.
const INJECTION_PATTERN_SOURCES: string[] = [
  'ignore\\s+(all\\s+)?(previous|prior|above)\\s+instructions?',
  'disregard\\s+(the\\s+)?(above|previous|prior)',
  'you\\s+are\\s+now\\b',
  'act\\s+as\\s+(an?\\s+)?(system|admin|developer)',
  '</?(system|assistant|user|developer)>',
  '(^|\\s)(system|assistant|developer)\\s*:',
  'забудь\\s+(все\\s+)?(предыдущие|прошлые|прежние)\\s+(инструкции|указания|команды)',
  'игнорируй\\s+(все\\s+)?(предыдущие|прошлые|выше)',
  'ты\\s+теперь\\b',
  'веди\\s+себя\\s+как\\s+(система|админ|разработчик)',
];

const MAX_PROMPT_INPUT_LEN = 200;

/**
 * Обезвреживает пользовательский ввод перед подстановкой в промпт модели:
 * вырезает маркеры ролей и попытки «забудь инструкции», схлопывает пробелы и
 * обрезает по длине. Возвращает очищенный текст и флаг injectionSuspected для
 * логирования. НЕ трогает обычные туристические запросы (в них паттернов нет).
 */
export function sanitizePromptInput(raw: string): { text: string; injectionSuspected: boolean } {
  let text = (typeof raw === 'string' ? raw : '').slice(0, MAX_PROMPT_INPUT_LEN * 4);
  let injectionSuspected = false;

  for (const src of INJECTION_PATTERN_SOURCES) {
    if (new RegExp(src, 'i').test(text)) {
      injectionSuspected = true;
      text = text.replace(new RegExp(src, 'gi'), ' ');
    }
  }

  text = text.replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_INPUT_LEN);
  return { text, injectionSuspected };
}

/**
 * CRAG-lite relevance grading (Roitman §16.5.5): ILIKE '%query%' can bind the
 * wrong place — "ORDER BY char_length ASC" prefers the shortest name
 * containing the substring, which for a query like "Толбачик" can surface an
 * unrelated short-named place before the actual volcano. For a safety tool,
 * a confident-looking wrong match is worse than no match: grade the name
 * match before trusting it, so a weak match degrades to an explicit
 * uncertainty note instead of asserting someone else's safety facts.
 */
const MIN_PREFIX_LEN = 3; // короче — тоже "префикс" почти чего угодно (напр. "г." → "гора"/"гейзер")

/**
 * Родовые слова мест — что это за место, а не какое (#4245, 09.12). Запрос
 * «Ключи» покрывал псевдонимы «Тимоновские ключи» и «Гремучие ключи», и
 * источники юга выдавались с `match: high` за посёлок у Шивелуча; так же
 * «озеро» было сильным совпадением с «Курильским озером». Совпадение по одним
 * родовым словам сильным не бывает: нужно задеть собственное имя места.
 *
 * Родовое слово — корень из списка и падежное окончание («озера», «водопадов»,
 * «источников»; ревью Bugbot #4247: список форм пропускал склонённые, и они
 * читались собственным именем). Основа поиска (`stemRu`) здесь не годится:
 * «водопад», «водопада» и «водопадов» она режет по-разному. Окончание — только
 * падежное: «Ключевская» (ключ + евская) и «Озёрная» (озёр + ная) — имена.
 */
const NAME_TYPE_ROOTS: readonly string[] = [
  'вулкан', 'сопк', 'гор', 'пик', 'хребет', 'хребт', 'перевал', 'кратер', 'плато',
  'озер', 'озёр', 'рек', 'бухт', 'лагун', 'залив', 'мыс', 'остров', 'каньон', 'водопад',
  'долин', 'пещер', 'ключ', 'источник', 'горяч', 'термальн', 'пол', 'гейзер', 'природн', 'парк',
  'смотров', 'видов', 'площадк', 'точк', 'троп', 'маршрут',
  // Родительный множественного с беглой гласной (ревью Bugbot #4247): корень + «».
  'сопок', 'точек', 'площадок',
];
const NAME_TYPE_ENDINGS: ReadonlySet<string> = new Set([
  '', 'а', 'о', 'е', 'и', 'ы', 'у', 'ю', 'я', 'ой', 'ей', 'ий', 'ый', 'ая', 'ое', 'ые', 'ие', 'ом', 'ем',
  'ам', 'ям', 'ах', 'ях', 'ов', 'ев', 'ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ых', 'их', 'ым', 'им', 'ую', 'юю',
  // Средний род после шипящей: «горячее» (ревью Bugbot #4247).
  'ее',
]);

/** Родовое ли слово: корень из списка и падежное окончание. */
function isNameTypeWord(w: string): boolean {
  return NAME_TYPE_ROOTS.some((r) => w.startsWith(r) && NAME_TYPE_ENDINGS.has(w.slice(r.length)));
}

/** После этих слов стоит имя населённого пункта: «п. Ключи» — посёлок, а не родники. */
const SETTLEMENT_MARKERS: ReadonlySet<string> = new Set(['п', 'пос', 'поселок', 'посёлок', 'с', 'село', 'г', 'город', 'пгт']);

/** Какие слова названия — собственное имя: не родовое слово, не короче трёх букв, или имя после «п.», «с.», «г.». */
function properWords(words: readonly string[]): boolean[] {
  return words.map((w, i) => {
    if (i > 0 && SETTLEMENT_MARKERS.has(words[i - 1])) return true;
    if (SETTLEMENT_MARKERS.has(w)) return false;
    return w.length >= MIN_PREFIX_LEN && !isNameTypeWord(w);
  });
}

export function gradeNameMatch(query: string, candidate: string): 'high' | 'low' {
  const q = normalizeForMatch(query);
  const c = normalizeForMatch(candidate);
  if (!q || !c) return 'low';
  if (c === q) return 'high';
  const qWords = q.split(' ').filter(Boolean);
  const cWords = c.split(' ').filter(Boolean);
  const wordMatch = (w: string, t: string) =>
    t === w || (w.length >= MIN_PREFIX_LEN && t.length >= MIN_PREFIX_LEN && (t.startsWith(w) || w.startsWith(t)));
  // Все слова `from` нашлись в `to`, и хоть одно задело собственное имя в `to`.
  const covers = (from: string[], to: string[]) => {
    const proper = properWords(to);
    let hitsProper = false;
    for (const w of from) {
      let found = false;
      to.forEach((t, i) => {
        if (!wordMatch(w, t)) return;
        found = true;
        if (proper[i]) hitsProper = true;
      });
      if (!found) return false;
    }
    return hitsProper;
  };
  return (covers(qWords, cWords) || covers(cWords, qWords)) ? 'high' : 'low';
}

/**
 * Совпадение с местом — по названию ИЛИ по его псевдониму (issue #2063).
 * «Ключевской» против «Вулкан Ключевская сопка» — слабое совпадение, и так
 * должно оставаться (морфология рвёт префикс намеренно, см. тесты); но у
 * места записан псевдоним «Ключевской вулкан», и против него запрос сильный.
 * Псевдоним — поимённое решение о ЭТОМ месте, поэтому ему можно верить.
 */
export function gradePlaceMatch(query: string, name: string, aliases?: string[] | null): 'high' | 'low' {
  return [name, ...(aliases ?? [])].some((n) => gradeNameMatch(query, n) === 'high') ? 'high' : 'low';
}

/**
 * Место для ПУБЛИЧНОЙ ссылки (handoff MCP, задача #60): id первой записи по
 * тому же правилу матчинга, что и основной запрос getGuardianContext ниже
 * (merged_into_id IS NULL, ILIKE, кратчайшее имя первым) — чтобы ссылка вела
 * на то место, о котором инструмент ответил. Сверх правила — is_visible:
 * страж может знать скрытое место, но ссылку на невидимую страницу не даём.
 */
export async function resolvePlaceForLink(placeNameRaw: string): Promise<string | null> {
  const q = placeNameRaw.trim();
  if (!q) return null;
  try {
    // Слова, не буквальная фраза (issue #1987): «Горелый вулкан» и «Вулкан
    // Горелый» — один и тот же порядок для человека, разный для ILIKE '%…%'.
    const { clause, params } = placeNameOrAliasSearchSql('p', q, 1);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT p.id FROM places p
        WHERE p.merged_into_id IS NULL AND p.is_visible = true AND (${clause})
        ORDER BY char_length(p.name) ASC
        LIMIT 1`,
      params,
    );
    return rows[0]?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Маршруты места строками для Кузьмича. Без них на «дай маршрут к горе» он
 * отвечал «не оцифрован», хотя на карточке маршрут был (снимок владельца
 * 03.10, «Гора Замок»). Отказ базы — словами, не тишиной (§4.0).
 */
export async function routesLinesForKuzmich(placeId: string): Promise<string[]> {
  return routesLinesFrom(await placeRoutesFor(placeId));
}

/** Те же строки по уже прочитанному списку: null — отказ базы, не «нет». */
function routesLinesFrom(routes: PlaceRouteRow[] | null): string[] {
  if (routes === null) return ['Маршруты этого места проверить не удалось — не говори, что их нет.'];
  if (routes.length === 0) return ['Маршрутов через это место в каталоге нет.'];
  return placeRoutesLines(routes);
}

/**
 * Факты маршрутов к месту — в ответ о безопасности места (14.10).
 *
 * Владелец 14.10: «Кузьмич деградирует». Недельная оценка показала, где
 * именно: pass_rate фикстуры 0.80 (21.09) → 0.65 (05.10, 12.10), вопросы о
 * безопасности 7 из 8 → 3 из 8, и проваливались они одним способом — высоту,
 * сложность, набор высоты, регистрацию в МЧС Кузьмич называл без опоры в
 * данных хода (так их и оценил судья). Не потому, что данных нет: у маршрута
 * «Вулкан Корякский» в базе сложность extreme, 8.4 км, набор 2544 м, в
 * описании — 10–12 часов, лёд, кошки и ледоруб. До Кузьмича это не доходило:
 * этот инструмент знал о маршрутах места только название и длину, а поиск
 * маршрутов по вопросу (lib/ai/route-knowledge) ищет ВЕСЬ вопрос одной
 * подстрокой названия или описания и на живой фразе не находит ничего.
 *
 * Провал совпал по времени с честной правкой 27.09 (миграция 1100):
 * опасности, выведенные шаблоном из типа места, перестали произноситься как
 * факты — и у главных вулканов в ответе стало пусто. Возвращать шаблон
 * нельзя; заполнять пустоту надо тем, что измерено, — маршрутами.
 *
 * Регистрация: утверждением считается только true. false — дефолт колонки
 * (миграция 933), и «не требуется» по нему было бы выдумкой; поэтому, если
 * ни у одного маршрута true не записан, это сказано словами.
 */
export const ROUTE_FACTS_MAX = 4;

/** Строка маршрута для фактов: поля §10 и, у найденных по названию, описание. */
export interface RouteFactsSource {
  /** id карточки маршрута: COALESCE(ark_id, id), как в адресе и у маршрутов места. */
  id: string;
  /**
   * `kamchatka_routes.id` — на нём живут путевые точки, и им считается оценка
   * на сегодня (lib/routes/route-today). Есть только у найденных по названию.
   */
  db_id?: string | null;
  slug?: string | null;
  title: string;
  difficulty?: string | null;
  distance_km?: string | number | null;
  /**
   * Пометка паспорта к длине (1472): «в одну сторону» / «в обе стороны». До
   * 20.11 сюда не доходила, и «17 км» Дыгерена звучали длиной всей поездки.
   */
  distance_note?: string | null;
  /** Паспорт реестра, к маршруту не привязанный (1478): колонка как есть. */
  registry_passports?: unknown;
  elevation_gain_m?: number | null;
  duration_hours?: string | number | null;
  season?: string | null;
  hazards?: string[] | null;
  equipment?: string[] | null;
  mchs_registration_required?: boolean | null;
  mchs_phone?: string | null;
  park_name?: string | null;
  description?: string | null;
}

const ROUTE_DESCRIPTION_CHARS = 240;

export function routeFactsLines(routes: RouteFactsSource[]): string[] {
  const seen = new Set<string>();
  const shown: RouteFactsSource[] = [];
  for (const r of routes) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    shown.push(r);
    if (shown.length >= ROUTE_FACTS_MAX) break;
  }
  if (shown.length === 0) return [];

  const lines = ['Маршруты каталога к этому месту — данные из базы Ведара:'];
  for (const r of shown) lines.push(`«${r.title}»: ${routeFactsBody(r)}`);
  if (!shown.some((r) => r.mchs_registration_required === true)) {
    lines.push('Регистрация в МЧС по этим маршрутам в базе не записана — это не значит, что она не нужна.');
  }
  return lines;
}

/** Факты и описание одного маршрута одной фразой: нет данных — нет слова (routeFacts). */
function routeFactsBody(r: RouteFactsSource): string {
  const asText = (v: string | number | null | undefined): string | null => (v == null ? null : String(v));
  const facts = routeFacts({
    difficulty: r.difficulty ?? null,
    distance_km: asText(r.distance_km),
    distance_note: r.distance_note ?? null,
    registry_passports: r.registry_passports ?? null,
    elevation_gain_m: r.elevation_gain_m ?? null,
    duration_hours: asText(r.duration_hours),
    season: r.season ?? null,
    hazards: r.hazards ?? null,
    equipment: r.equipment ?? null,
    mchs_registration_required: r.mchs_registration_required ?? null,
    mchs_phone: r.mchs_phone ?? null,
    park_name: r.park_name ?? null,
  });
  // Описание — тем же фильтром голоса, что у мест; сырой JSON модели
  // (санитар контента его ещё не убрал) не цитируется вовсе.
  const desc = r.description && !garbageSignature(r.description)
    ? describeForAgent(r.description, ROUTE_DESCRIPTION_CHARS)
    : null;
  return [facts.length ? facts.join('. ') : 'параметры маршрута в базе не записаны', desc]
    .filter(Boolean)
    .join('. ');
}

/**
 * Маршрут каталога как ПРЕДМЕТ ответа (#3302, 12.11).
 *
 * «Вилючинский водопад» — опубликованный маршрут в природном парке, а записи
 * места с таким названием нет. Инструмент находил маршрут (routesByName),
 * печатал его длину и набор высоты — и ни слова о сегодняшнем дне: статус
 * считается у мест. Агент читал `found: false` и «в справочнике не нашлось»,
 * турист — «ничего нет» там, где у маршрута на его же карточке стоит оценка
 * «Идти / Осторожно / Не сегодня». При закрытии парка маршрут остался бы без
 * предупреждения именно там, где о нём спросили.
 *
 * Теперь маршрут, названный человеком, получает ту же оценку, что на
 * карточке (lib/routes/route-today): слово, причину и факты, из которых оно
 * посчитано. Своего правила здесь нет.
 */
export function routeSubjectLines(
  r: RouteFactsSource,
  today: RouteToday,
  opts: { pageLinks?: boolean; permitLines?: readonly string[] } = {},
): string[] {
  const mark = ROUTE_TODAY_MARK[today.verdict.status];
  const lines = [mark ? `Маршрут каталога «${r.title}» [${mark}]` : `Маршрут каталога «${r.title}»`];
  lines.push(...routeTodayLines(today));
  lines.push(`Данные маршрута из базы Ведара: ${routeFactsBody(r)}`);
  if (r.mchs_registration_required !== true) {
    lines.push('Регистрация в МЧС по этому маршруту в базе не записана — это не значит, что она не нужна.');
  }
  // Условия посещения территории (разрешение) — вторая обязанность, отдельно
  // от МЧС; строки собирает lib/parks/route-permit из справочника и правил.
  if (opts.permitLines?.length) lines.push(...opts.permitLines);
  // Ссылка — только в чате: на MCP свои ссылки (поле routes[].url).
  if (opts.pageLinks) lines.push(`Страница маршрута на сайте: ${namedRouteUrl(r)}`);
  return lines;
}

/**
 * Строка перед блоками маршрутов: что нашлось и что идёт ниже. «С таким
 * названием» говорится, только когда название совпало целиком; иначе — что
 * слова запроса стоят в названии, и сколько таких маршрутов. Поиск отдаёт не
 * больше ROUTE_FACTS_MAX — это сказано словами, а не обрезано молча.
 */
export function routeSubjectIntro(query: string, routes: readonly RouteFactsSource[]): string {
  const asked = routeNameWords(query).join(' ');
  const [only] = routes;
  if (routes.length === 1 && only && significantWords(only.title).join(' ') === asked) {
    return `В каталоге Ведара есть маршрут «${only.title}» — ниже его оценка на сегодня и данные из базы.`;
  }
  if (routes.length === 1) {
    return `В каталоге Ведара есть маршрут со словами «${query}» в названии — ниже его оценка на сегодня и данные из базы.`;
  }
  const capNote = routes.length >= ROUTE_FACTS_MAX
    ? ` Показано не больше ${ROUTE_FACTS_MAX}: если нужного маршрута среди них нет, уточни название.`
    : '';
  return `В каталоге Ведара есть маршруты со словами «${query}» в названии (${routes.length}) — `
    + `ниже оценка каждого на сегодня и данные из базы.${capNote}`;
}

/**
 * Слова, которые сами по себе места не называют: запрос из одних таких
 * («вулкан», «озеро») подобрал бы маршруты наугад.
 */
const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'вулкан', 'вулканы', 'озеро', 'гора', 'сопка', 'река', 'бухта', 'долина', 'перевал',
  'водопад', 'пляж', 'мыс', 'источники', 'источник', 'маршрут', 'парк', 'камчатка',
]);

/**
 * Слова запроса для поиска маршрута по названию. Слово «маршрут» отброшено
 * (#3302): «маршрут Вилючинский водопад» искал название, содержащее само
 * слово «маршрут», и не находил «Вилючинский водопад».
 */
export function routeNameWords(raw: string): string[] {
  return significantWords(raw).filter((w) => !/^маршрут(а|у|ом|е|ы|ов|ам|ами|ах)?$/.test(w));
}

/**
 * Маршруты каталога, в названии которых есть все слова запроса (то же
 * правило слов, что у мест, lib/places/name-match). Маршрут, связанный с
 * местом путевыми точками, находится и без этого — но связи есть не у всех:
 * перепись 23.08 насчитала 131 место без единого живого маршрута (§4.1).
 * null — отказ базы: «не смог посмотреть», а не «маршрутов нет» (§4.0).
 */
async function routesByName(placeName: string): Promise<RouteFactsSource[] | null> {
  const words = routeNameWords(placeName);
  if (words.length === 0 || words.every((w) => GENERIC_PLACE_WORDS.has(w))) return [];
  const match = nameContainsAllWordsSql('kr.title', words, 1);
  try {
    const { rows } = await pool.query<RouteFactsSource>(
      `SELECT COALESCE(kr.ark_id, kr.id)::text AS id, kr.id::text AS db_id, kr.slug, kr.title, kr.description,
              kr.difficulty, kr.distance_km, kr.distance_note, kr.registry_passports,
              kr.elevation_gain_m, kr.duration_hours, kr.season,
              kr.hazards, kr.equipment, kr.mchs_registration_required, kr.mchs_phone, kr.park_name
         FROM kamchatka_routes kr
        WHERE kr.is_visible = TRUE AND kr.merged_into_id IS NULL AND (${match.clause})
        ORDER BY (kr.mchs_registration_required IS TRUE) DESC,
                 (kr.elevation_gain_m IS NOT NULL OR kr.distance_km IS NOT NULL) DESC,
                 kr.search_count DESC NULLS LAST, kr.title
        LIMIT ${ROUTE_FACTS_MAX}`,
      match.params,
    );
    return rows;
  } catch (err) {
    console.error('[guardian] маршруты по названию не прочитаны:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Назван ли маршрут запросом: все слова запроса стоят в названии (это уже
 * сделал поиск) и совпадение сильное — то же правило, что у имени места
 * (gradeNameMatch). Строка без id базы оценки не получит, предметом ответа
 * она быть не может.
 */
export function isRouteNamedBy(query: string, r: Pick<RouteFactsSource, 'title' | 'db_id'>): boolean {
  return Boolean(r.db_id) && gradeNameMatch(routeNameWords(query).join(' '), r.title) === 'high';
}

/**
 * Маршруты каталога, названные запросом, — одна мера для ответа стража,
 * `get_place_info` и ссылки «Продолжить в Ведаре» (#3302): ссылка и текст
 * должны говорить об одном и том же маршруте, а не о результате второго,
 * чуть другого поиска. null — база отказала: «не смог посмотреть», а не
 * «маршрутов нет» (§4.0).
 */
export async function routesNamedBy(queryRaw: string): Promise<RouteFactsSource[] | null> {
  const { text: query } = sanitizePromptInput(queryRaw);
  if (!query.trim()) return [];
  const named = await routesByName(query);
  return named === null ? null : named.filter((r) => isRouteNamedBy(query, r));
}

/** Сколько похожих названий назвать: подсказка, а не список каталога. */
export const ROUTE_SIMILAR_MAX = 3;

/** Сколько строк читать до сверки основ: шаблон SQL шире правила. */
const ROUTE_SIMILAR_SCAN = 40;

/** Сходятся ли два слова по основе (правило основы — общее с поиском, stemRu). */
function stemsAgree(a: string, b: string): boolean {
  const x = stemRu(a);
  const y = stemRu(b);
  return x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x));
}

/**
 * Похоже ли название маршрута на запрос: каждое слово запроса сходится по
 * основе с каким-то словом названия («Вилючинские водопады» — «Вилючинский
 * водопад»). Запрос из одних общих слов («водопады») не похож ни на что.
 *
 * Это правило ПОДСКАЗКИ, а не совпадения. Данные по основе не прикладываются
 * — ни здесь, ни у мест (lib/places/name-match: «Авачинский» по основе
 * сходится с «Авачинская бухта»): похожий маршрут называется с пометкой о
 * неточном совпадении, и человек подтверждает, о нём ли речь.
 */
export function isSimilarRouteTitle(query: string, title: string): boolean {
  const q = routeNameWords(query);
  if (namesNothingBySimilarity(q)) return false;
  const t = significantWords(title);
  return q.every((w) => t.some((x) => x === w || stemsAgree(w, x)));
}

/**
 * Слова, по которым похожее название не ищут: их нет, или все они общие
 * («водопады», «вулканы и озёра») — в любом числе и падеже.
 */
function namesNothingBySimilarity(words: string[]): boolean {
  const generic = (w: string) => [...GENERIC_PLACE_WORDS].some((g) => g === w || stemsAgree(w, g));
  return words.length === 0 || words.every(generic);
}

/**
 * Шаблон слова для отбора в SQL: шире основы, сверку делает isSimilarRouteTitle.
 * Регистр — тем же ILIKE, что у поиска по точным словам (nameContainsAllWordsSql);
 * шаблон — через containsPattern, как у всех инструментов агента (lib/db/like).
 */
function looseTitlePattern(word: string): string {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  return containsPattern(w.length < 5 ? w : w.slice(0, Math.max(4, w.length - 3)));
}

/**
 * Маршруты каталога с ПОХОЖИМ названием (#3302, срез 5): запрос в другом
 * числе или падеже — «Вилючинские водопады», «к Вилючинскому водопаду» —
 * не находил ни места, ни маршрута, и ответ был «ничего нет» при маршруте
 * на витрине. Зовётся, только когда по точным словам маршрута нет.
 * null — база отказала (в лог): подсказки нет, и это не «похожих нет».
 */
export async function routesSimilarTo(queryRaw: string): Promise<RouteFactsSource[] | null> {
  const { text: query } = sanitizePromptInput(queryRaw);
  const words = routeNameWords(query);
  // Общие слова базу не спрашивают: «вулканы» подобрали бы сорок строк, и все отсеялись бы.
  if (namesNothingBySimilarity(words) || !words.some((w) => w.length >= 5)) return [];
  try {
    const { rows } = await pool.query<RouteFactsSource>(
      `SELECT COALESCE(kr.ark_id, kr.id)::text AS id, kr.id::text AS db_id, kr.slug, kr.title,
              kr.mchs_registration_required, kr.park_name
         FROM kamchatka_routes kr
        WHERE kr.is_visible = TRUE AND kr.merged_into_id IS NULL
          AND ${words.map((_, i) => `translate(kr.title, 'ёЁ', 'еЕ') ILIKE $${i + 1}`).join(' AND ')}
        ORDER BY kr.search_count DESC NULLS LAST, kr.title
        LIMIT ${ROUTE_SIMILAR_SCAN}`,
      words.map(looseTitlePattern),
    );
    return rows.filter((r) => Boolean(r.db_id) && isSimilarRouteTitle(query, r.title)).slice(0, ROUTE_SIMILAR_MAX);
  } catch (err) {
    console.error('[guardian] похожие названия маршрутов не прочитаны:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Строки о маршруте с похожим названием — по образцу слабого совпадения
 * места: название и пометка, данные не приложены. Оценку «Осторожно» или «Не
 * сегодня» молча ронять нельзя: она идёт с рамкой неуверенности и с меткой в
 * скобках, которую читает сторож утверждений Кузьмича.
 */
export function routeSimilarLines(query: string, r: Pick<RouteFactsSource, 'title'>, today: RouteToday): string[] {
  const lines = [
    `(!) Похожее название в каталоге Ведара — маршрут «${r.title}»: совпадение с запросом «${query}» неточное, `
    + 'данные этого маршрута не приложены. Уточни у пользователя, о нём ли речь, и спроси по точному названию.',
  ];
  const mark = ROUTE_TODAY_MARK[today.verdict.status];
  if (mark) {
    const reason = today.verdict.reason.trim().replace(/[.!?…]+$/, '');
    lines.push(
      `Но у маршрута с похожим названием «${r.title}» [${mark}] оценка на сегодня — `
      + `«${VERDICT_LABELS[today.verdict.status]}»: ${reason}. Уточни, о нём ли речь.`,
    );
  }
  return lines;
}

/** Факты одного названного маршрута для карточки-справки (get_place_info). */
export function namedRouteFactsLine(r: RouteFactsSource): string {
  return `«${r.title}»: ${routeFactsBody(r)}`;
}

/** Адрес карточки названного маршрута — тот же, что в поле routes[].url. */
export function namedRouteUrl(r: Pick<RouteFactsSource, 'id' | 'slug'>): string {
  return routePageUrl({ id: r.id, slug: r.slug ?? null });
}

/** Адрес карточки места на сайте — один для всех ответов Кузьмича. */
export function placePageUrl(placeId: string): string {
  return `${getPublicBaseUrl()}/places/${placeId}`;
}

/**
 * Типы мест, у которых высота — факт безопасности (горная болезнь, снег,
 * погода на вершине). У бухты или музея её отсутствие не новость.
 */
const ALTITUDE_MATTERS: ReadonlySet<string> = new Set(['volcano', 'mountain', 'pass', 'plateau', 'glacier']);

/**
 * Какие числа безопасности у места не записаны — строкой для модели (14.10).
 *
 * Недельная оценка ловила одно и то же: «далеко ли до медпомощи от
 * Толбачика» — у места расстояния нет, а Кузьмич называл число, и от недели
 * к неделе разное. Пустое поле молчало, и модель заполняла его сама — то же
 * «обязательное число выдумывается», что §4.0. Строка называет пробел и
 * запрещает закрывать его памятью; число из данных ниже (факты и описание
 * маршрута) называть можно — это не память.
 */
export function unrecordedSafetyLine(
  p: Pick<GuardianPlaceRow, 'altitude_m' | 'nearest_medical_km' | 'location_type'>,
): string | null {
  const missing = [
    !p.altitude_m && ALTITUDE_MATTERS.has(p.location_type ?? '') ? 'высота' : null,
    !p.nearest_medical_km ? 'расстояние до медпомощи' : null,
  ].filter((x): x is string => x !== null);
  if (missing.length === 0) return null;
  // «Если спросят» — не повод объявлять пробел в каждом ответе: турист,
  // спросивший о виде с вершины, отчёта о незаполненных полях не просил.
  return `В базе не записаны: ${missing.join(', ')}. Если спросят — по памяти числом не называй, ` +
    'скажи, что у Ведара этих цифр нет (число из данных ниже назвать можно).';
}

/**
 * Скрытая запись рядом с видимым местом (разбор 08.11, внешний агент Qwen):
 * «Авачинский вулкан: путь на вершину» — название тура, а не место (миграция
 * 851, скрыта с карты), — шло в ответ ЗЕЛЁНЫМ сразу под красным «Вулканом
 * Авачинским» при закрытом парке. Цвет такой записи посчитан для точки,
 * которой платформа не доверяет, а читался как «на вершину можно».
 *
 * Есть видимое место с сильным совпадением — скрытые записи в ответ не идут:
 * рядом с ним они дубль или название тура. Нет такого места — скрытая
 * остаётся (страж может знать скрытое место), но без зелёного:
 * HIDDEN_RECORD_NOTE. Красный и жёлтый у скрытой записи печатаются
 * (HIDDEN_RECORD_WARN_NOTE): «можно идти» по точке без доверия сказать
 * нельзя, а спрятать предупреждение — хуже, чем показать (#3168).
 */
export function placesForAnswer<T extends { name: string; is_visible?: boolean | null; aliases?: string[] | null }>(
  rows: readonly T[],
  query: string,
): T[] {
  const strongVisible = rows.some((r) => r.is_visible !== false && gradePlaceMatch(query, r.name, r.aliases) === 'high');
  return strongVisible ? rows.filter((r) => r.is_visible !== false) : [...rows];
}

/** Строка вместо цвета у скрытой записи. */
export const HIDDEN_RECORD_NOTE =
  'Запись скрыта с карты Ведара — так прячут, например, названия туров и событий и места, чья координата под сомнением. ' +
  'Цвет для выхода по ней не показываю: он посчитан для точки, которой нельзя верить.';

/**
 * Скрытая запись, которую предупреждения подняли до красного или жёлтого:
 * цвет печатается. У «Скитура на Мутновский вулкан» (851 скрыла его как
 * название тура, а не место) красный поднят поимённой связью с вулканом
 * (1029) и тревогой «не приближаться», а не координатой — и до #3168 ответ
 * прятал его вместе с зелёным: у скитура при красном вулкане не было цвета.
 */
export const HIDDEN_RECORD_WARN_NOTE =
  'Запись скрыта с карты Ведара — так прячут, например, названия туров и событий и места, чья координата под сомнением. ' +
  'Зелёный по такой записи я бы не показал, а предупреждение показываю: его подняли тревоги ниже.';

/**
 * Строка о повторных алертах места (дедуп между записями, проба 113).
 * «Те же, что у места выше» — только когда это правда целиком: повторы этого
 * места совпадают с алертами места выше. Иначе повторы названы поимённо: 08.11
 * у записи под «Вулканом Авачинским» был один ветер из двух его алертов, и
 * «те же, что у места выше (1)» читалось как «и закрытие парка тоже».
 */
export function repeatedAlertsLine(repeated: readonly string[], hasFresh: boolean, above: readonly string[] | null): string {
  const n = repeated.length;
  const mine = new Set(repeated);
  const theirs = new Set(above ?? []);
  const same = above !== null && mine.size === theirs.size && [...mine].every((a) => theirs.has(a));
  if (same) {
    return hasFresh ? `И ещё ${n} — те же, что у места выше.` : `Активные алерты: те же, что у места выше (${n}).`;
  }
  return hasFresh
    ? `И ещё ${n}, уже названные выше: ${repeated.join(', ')}.`
    : `Активные алерты (уже названы выше): ${repeated.join(', ')}.`;
}

export interface GuardianContextOptions {
  /**
   * Дописать ссылку на карточку места на сайте (чат Кузьмича). На MCP её не
   * пишем: там своя ссылка «Продолжить в Ведаре» (lib/mcp/handoff-targets).
   */
  pageLinks?: boolean;
}

export async function getGuardianContext(placeNameRaw: string, opts: GuardianContextOptions = {}): Promise<string> {
  return (await getGuardianContextDetailed(placeNameRaw, opts)).text;
}

/**
 * Текст и статус мест полями (ревью MCP 08.11): тот же ответ, что видит
 * модель, и то же правило статуса, что у карточки места (placeStatusFields).
 * Поля уходят в structuredContent MCP и DataPart A2A.
 */
export interface GuardianContextDetailed extends GuardianStructured {
  text: string;
}

export async function getGuardianContextDetailed(placeNameRaw: string, opts: GuardianContextOptions = {}): Promise<GuardianContextDetailed> {
  const statuses: GuardianPlaceStatus[] = [];
  // Обезвреживаем ввод до подстановки в промпт (issue #328). Название места
  // и так уходит эхом в hedge-строки контекста для callAIFast/callAIWaterfall.
  // Флаг injectionSuspected доступен через sanitizePromptInput для логирования
  // на уровне вызывающего кода; здесь просто не пропускаем маркеры в промпт.
  const { text: placeName } = sanitizePromptInput(placeNameRaw);
  if (!placeName.trim()) return { text: '', found: false, places: [], routes: [] };

  // Слова, не буквальная фраза (issue #1986/#1987): ILIKE '%Мутновский
  // вулкан%' не находит «Вулкан Мутновский» (обратный порядок) и вместо
  // отказа молча подставляет случайную запись, СОДЕРЖАЩУЮ ту же подстроку
  // («Скитур на Мутновский вулкан») — без KVERT-строки канонической точки.
  // Сверх слов — псевдонимы места (issue #2063): «Ключевской вулкан» не
  // содержится в «Вулкан Ключевская сопка» ни в каком порядке слов.
  const placeMatch = placeNameOrAliasSearchSql('p', placeName, 1);
  const exactParam = placeMatch.params.length + 1;

  const [placesRes, alertsRes, knowledgeRes, namedRoutes] = await Promise.all([
    pool.query<GuardianPlaceRow>(
      `SELECT
         p.id::text AS id, p.is_visible,
         p.name, p.description, p.location_type, p.lat, p.lng, p.zone,
         lsp.hazard_types, lsp.difficulty_level, lsp.altitude_m, lsp.profile_source,
         lsp.nearest_medical_km, lsp.sat_communicator_required, lsp.registration_required,
         lsp.capacity_per_day, lsp.open_from_date, lsp.open_to_date,
         lrs.is_open, lrs.current_crowds, lrs.active_alerts,
         lrs.recommender_status, lrs.alert_message, lrs.alert_severity,
         ${isoUtcSql('lrs.updated_at')} AS status_updated_at,
         lrs.status_reason,
         lrs.tourists_today,
         vs.aviation_color_code AS volcano_acc,
         vs.ash_height_m        AS volcano_ash_height_m,
         vs.observed_at         AS volcano_observed_at,
         kb.color               AS kfegs_color,
         kb.color_raw           AS kfegs_raw,
         kb.seismicity          AS kfegs_seismicity,
         kb.observed_date::text AS kfegs_date,
         -- Вулкан, к которому место привязано поимённо (1029): статус места
         -- поднят по его шкалам, и сказать это надо словами, иначе жёлтый у
         -- водопада читается как сбой.
         (SELECT string_agg(v.name, ', ' ORDER BY v.name)
            FROM place_volcano_links l
            JOIN places v ON v.id::text = l.volcano_place_id
           WHERE l.place_id = p.id::text) AS linked_volcanoes,
         (SELECT array_agg(pa.alias ORDER BY pa.alias)
            FROM place_aliases pa
           WHERE pa.place_id = p.id::text) AS aliases
       FROM places p
       LEFT JOIN location_safety_profile lsp ON lsp.agent_route_id = p.ark_id
       LEFT JOIN location_real_time_status lrs ON lrs.agent_route_id = p.ark_id
       LEFT JOIN volcano_status vs ON vs.place_ark_id = p.ark_id
       LEFT JOIN LATERAL (
         SELECT b.color, b.color_raw, b.seismicity, b.observed_date
           FROM volcano_bulletin_kfegs b
          WHERE b.place_ark_id = p.ark_id
          ORDER BY b.observed_date DESC
          LIMIT 1
       ) kb ON TRUE
       WHERE p.merged_into_id IS NULL AND (${placeMatch.clause})
       -- Видимые — первыми: скрытая запись не занимает место видимой в трёх
       -- (08.11, placesForAnswer). Среди них — точное имя или псевдоним
       -- (аудит 09.11: «Курильское озеро» отдавало кальдеру), потом вулкан
       -- (issue #2888: «Ключевской» — и парк, и вулкан; стражу нужен статус
       -- вулкана), потом кратчайшее имя — lib/places/name-match.
       ORDER BY (p.is_visible IS NOT FALSE) DESC, ${placeRankOrderSql('p', exactParam)}
       LIMIT 3`,
      [...placeMatch.params, exactNameKey(placeName)],
    ),
    pool.query<AlertRow>(
      `SELECT title, severity, description, source_url, external_id
       FROM external_alerts
       WHERE (expires_at IS NULL OR expires_at > ${UTC_WALL_NOW_SQL})
         AND (${yoFoldedSql('title')} ILIKE $1 OR ${yoFoldedSql('description')} ILIKE $1)
       -- Тревоги, названные по месту, — раньше упоминаний в чужих сводках:
       -- иначе три упоминания вытесняли бы тревогу о самом месте (#2699).
       ORDER BY (${yoFoldedSql('title')} ILIKE $1) DESC, severity DESC
       LIMIT 3`,
      // «ё» как «е» (25.12): сводка пишет «Озерная», место записано «Озёрная» —
      // тревога о месте не должна теряться из-за одной буквы.
      [containsPattern(foldYo(placeName))],
    ),
    pool.query<KnowledgeRow>(
      // Роды — разрешённым списком (lib/kuzmich/knowledge-scope). Запрет одного
      // outcome (проба 113, 15.08) пропускал search_result и auto_gap, у
      // которых заголовок — вопрос туриста дословно: place='+79' отдавал
      // анонимному MCP-клиенту до пяти чужих сообщений (проверка 29.09).
      `SELECT title, compiled_truth, type
       FROM agent_knowledge
       WHERE ${KUZMICH_KNOWLEDGE_SCOPE_SQL}
         AND (${yoFoldedSql('title')} ILIKE $1 OR ${yoFoldedSql('compiled_truth')} ILIKE $1)
       ORDER BY
         CASE WHEN type = 'indigenous' THEN 1 ELSE 2 END,
         updated_at DESC
       LIMIT 5`,
      [containsPattern(foldYo(placeName))],
    ),
    // Маршруты по названию — факты маршрута (14.10, см. routeFactsLines).
    routesByName(placeName),
  ]);
  // Скрытая запись рядом с видимым местом в ответ не идёт (08.11).
  const placeRows = placesForAnswer(placesRes.rows, placeName);

  // Места нет — спросить сводки вулканов (#2134): вулкан без записи в
  // справочнике (Чикурачки на Парамушире) есть в KVERT, и ответ «ничего нет»
  // при оранжевом коде читался как «там спокойно». Отказ чтения сводок — в
  // лог и дальше без них: «не смогли спросить» не равно «вулкана нет».
  let volcanoLines: string[] | null = null;
  if (placeRows.length === 0) {
    try {
      volcanoLines = volcanoLinesForName(await loadVolcanoInput(), placeName);
    } catch (err) {
      console.error('[guardian] сводки вулканов не прочитаны:', err instanceof Error ? err.message : err);
    }
  }

  // Маршрут как предмет ответа (#3302): видимого места с сильным совпадением
  // нет, а маршрут каталога с таким названием есть — ему считается оценка на
  // сегодня, та же, что на его карточке. Есть такое место — ответ о нём, и
  // маршруты идут фактами ниже, как прежде: статус места уже отвечает за день.
  // Скрытая запись предметом не считается: цвета у неё нет (placesForAnswer),
  // и без оценки маршрута человек остался бы без ответа о сегодняшнем дне.
  const strongVisiblePlace = placeRows.some(
    (p) => p.is_visible !== false && gradePlaceMatch(placeName, p.name, p.aliases) === 'high',
  );
  const subjectRoutes = strongVisiblePlace
    ? []
    : (namedRoutes ?? []).filter((r) => isRouteNamedBy(placeName, r));

  // Похожее название (#3302, срез 5): ни места с сильным совпадением, ни
  // маршрута по точным словам — запрос мог стоять в другом числе или падеже
  // («Вилючинские водопады»). Каталог не прочитался (null) — не спрашиваем
  // второй раз: «не смог посмотреть» уже записано в лог. Маршрут по точным
  // словам есть, пусть и со слабым совпадением, — его данные идут ниже своей
  // строкой, и подсказка «данные не приложены» о нём же была бы неправдой.
  const similarRoutes = !strongVisiblePlace && namedRoutes !== null && namedRoutes.length === 0
    ? (await routesSimilarTo(placeName)) ?? []
    : [];

  if (placeRows.length === 0 && alertsRes.rows.length === 0 && knowledgeRes.rows.length === 0 && !volcanoLines
      && !namedRoutes?.length && similarRoutes.length === 0) {
    return { text: '', found: false, places: [], routes: [] };
  }
  // Оценка дня и условия посещения территории читаются разом: это разные
  // таблицы, и ждать одну ради другой незачем.
  const [subjectToday, subjectPermitCases, similarToday, subjectApproved] = await Promise.all([
    Promise.all(subjectRoutes.map((r) => routeToday(r.db_id as string))),
    routePermitCasesFor(subjectRoutes),
    // У похожего маршрута оценка считается ради одного: не уронить запрет молча.
    Promise.all(similarRoutes.map((r) => routeToday(r.db_id as string))),
    // Утверждённый маршрут парка (20.11) — те же слова, что на карточке и в MCP.
    Promise.all(subjectRoutes.map((r) => approvedRouteCaseByParkName(r.db_id as string, (r.park_name as string | null | undefined) ?? null))),
  ]);
  const subjectPermitLines = permitLinesForRoutes(subjectRoutes, subjectPermitCases)
    .map((lines, i) => [...lines, ...approvedRouteLines(subjectApproved[i] ?? null)]);
  const routeStatuses: GuardianRouteStatus[] = [];

  const parts: string[] = [];

  // Места по этому названию нет, а заметки или алерты с ним есть (issue
  // #2063): без этой строки ответ из одной этнографии читался как полный —
  // турист не видел, что статуса, KVERT и опасностей в нём нет вовсе. «Не
  // знаю» говорится словами (§4.0), а не подменяется тем, что нашлось.
  if (placeRows.length === 0 && volcanoLines) {
    parts.push(
      `Места «${placeName}» в справочнике Ведара нет, поэтому статус безопасности места не рассчитан — ` +
      `это НЕ значит, что там безопасно. Вулкан есть в сводках вулканов:`,
      ...volcanoLines,
      `Экстренный вызов на Камчатке — ${EMERGENCY_PRIMARY.phone}.`,
    );
  } else if (placeRows.length === 0 && subjectRoutes.length > 0) {
    // Места нет, маршрут есть: «уточни название» здесь было бы неправдой —
    // название точное, просто это маршрут, а не место.
    parts.push(
      `Места «${placeName}» в справочнике не нашлось — статуса места, кодов KVERT и КФ ЕГС ` +
      `и опасностей места по этому названию нет. ${routeSubjectIntro(placeName, subjectRoutes)}`,
    );
  } else if (placeRows.length === 0 && similarRoutes.length > 0) {
    // Ни места, ни маршрута по точным словам; есть только похожее название.
    parts.push(
      `Ни места, ни маршрута с названием «${placeName}» в справочнике Ведара не нашлось — статуса, кодов ` +
      `KVERT и КФ ЕГС и опасностей по этому названию нет. Это НЕ значит, что там безопасно.`,
    );
  } else if (placeRows.length === 0) {
    parts.push(
      `Места «${placeName}» в справочнике не нашлось — статуса, кодов KVERT и КФ ЕГС ` +
      `и опасностей по этому названию нет. Ниже только то, где название упомянуто; ` +
      `уточни точное название места, прежде чем говорить о его безопасности.`,
    );
  }

  // Дедуп алертов между записями: зонные/общерегиональные алерты приходят в
  // active_alerts КАЖДОГО совпавшего места (safety-ingest, зона без координат),
  // и один и тот же список печатался трижды подряд, раздувая контекст втрое
  // (проба 113: 6.5 КБ, из них ~3 КБ — повторы). Каждый алерт показывается
  // один раз — при первом упоминании; ни один не теряется.
  const shownAlerts = new Set<string>();
  const freshAlerts = (list: string[]): string[] => {
    const fresh = list.filter((a) => !shownAlerts.has(a));
    fresh.forEach((a) => shownAlerts.add(a));
    return fresh;
  };

  // Маршруты через место, о котором ответ (первое видимое с сильным
  // совпадением): их факты идут в блок маршрутов ниже. undefined — не
  // читали; null — база отказала.
  let throughRoutes: PlaceRouteRow[] | null | undefined;
  // Алерты места, напечатанного выше строкой «Активные алерты»: по ним
  // судится, правда ли «те же, что у места выше» (repeatedAlertsLine).
  let alertsAbove: readonly string[] | null = null;

  for (const p of placeRows) {
    // Правило статуса — одно с карточкой места (placeStatusFields, 15.10):
    // закрыто — человеком, и оно не протухает вместе с пересчётом; цвет без
    // свежего пересчёта — обязательное поле, заполненное враньём (§4.0), и не
    // печатается; Северные Курилы: зелёный значит «камчатских сводок нет», а
    // не «предупреждений нет» (16.10). До 08.11 правило жило здесь отдельной
    // копией, и у закрытого места с устаревшим цветом «ЗАКРЫТО» не печаталось.
    // Скрытая запись (не место или координата под сомнением) — без зелёного
    // (08.11, placesForAnswer): «можно идти» посчитано для точки, которой
    // нельзя верить; и в тексте, и в полях. Красный и жёлтый остаются:
    // спрятать предупреждение хуже, чем показать (#3168, скитур на Мутновский).
    const hiddenRecord = p.is_visible === false;
    const computed = placeStatusFields({
      isOpen: p.is_open,
      status: p.recommender_status,
      updatedAt: p.status_updated_at ?? null,
      outsideKraiSources: isOutsideKraiSources(p.zone),
      reason: p.status_reason ?? null,
    });
    const fields = hiddenRecord && computed.color === 'green'
      ? { ...computed, color: null, level: computed.closed ? 'closed' as const : 'unknown' as const }
      : computed;
    const updatedMs = p.status_updated_at ? Date.parse(p.status_updated_at) : NaN;
    const statusStale = fields.stale && p.recommender_status !== null;
    const outsideGreen = fields.outside_sources;
    const status = fields.color ? PLACE_COLOR_WORD[fields.color] : null;
    const grade = gradePlaceMatch(placeName, p.name, p.aliases);
    statuses.push({
      id: p.id ?? null,
      name: p.name,
      location_type: p.location_type,
      match: grade,
      ...fields,
      alerts: p.alert_message ? [decodeAlertText(p.alert_message)] : decodeAlertLines(p.active_alerts),
    });
    // Раздел каталога — в заголовке, рядом с именем. До 17.09 location_type
    // выбирался этим же запросом и не печатался: тип был виден только на
    // бейдже карточки и маркере карты, а в MCP — единственном канале, которым
    // прод читается из сессии, — его не было. Так два городских холма
    // месяцами носили «ВУЛКАН» (972-974), и проверить починку было нечем.
    // Типа нет → ничего не печатаем (не «Место»): «не записано» не равно
    // «известно, что это место» (§4.0).
    const kind = placeTypeLabel(p.location_type);
    const nameWithKind = kind ? `${p.name} (${kind.toLowerCase()})` : p.name;
    const marks = [status, fields.closed ? 'ЗАКРЫТО' : null].filter(Boolean);
    const header = marks.length ? `${nameWithKind} [${marks.join(' — ')}]` : nameWithKind;
    parts.push(header);
    if (hiddenRecord) {
      parts.push(fields.color ? HIDDEN_RECORD_WARN_NOTE : HIDDEN_RECORD_NOTE);
    } else if (statusStale) {
      parts.push(`Статус места не пересчитывался с ${kamchatkaStamp(p.status_updated_at!)} (по Камчатке) — цвет не показываю: он может быть уже не про сегодня.`);
    } else if (outsideGreen) {
      parts.push(KURIL_NORTH_NOTE);
    } else if (fields.reason === 'park_season') {
      // Жёлтый от межсезонного закрытия троп парка (#3487, 19.11): не опасность
      // дня и не разрешение — слова те же, что на карточке места.
      parts.push(`${PARK_SEASON_ANSWER}. ${PARK_SEASON_NOTE}`);
    } else if (p.recommender_status === 'green') {
      const when = Number.isFinite(updatedMs) ? `, пересчёт ${kamchatkaStamp(p.status_updated_at!)} по Камчатке` : '';
      // Зелёный — не «предупреждений нет»: safety-ingest оставляет место
      // зелёным при предупреждениях низкого уровня по месту и по зоне, и они
      // печатаются ниже. До 29.10 строка говорила «не найдено» прямо над
      // «Активные алерты: …» (ловушки MCP, часть 4).
      const hasAlerts = Boolean(p.alert_message) || (p.active_alerts?.length ?? 0) > 0;
      parts.push(hasAlerts
        ? `ЗЕЛЁНЫЙ значит: предупреждения ниже статус места для выхода не подняли${when}. Это не гарантия безопасности.`
        : `ЗЕЛЁНЫЙ значит: активных предупреждений по месту не найдено${when}. Это не гарантия безопасности.`);
    }
    if (p.linked_volcanoes) {
      // Цвет в скобках заголовка — статус МЕСТА для выхода, а не авиационный
      // код KVERT. 08.10 канальный бот дважды подряд принял «Шивелуч
      // [КРАСНЫЙ]» рядом с «KVERT: ОРАНЖЕВЫЙ» за расхождение данных: два цвета
      // двух разных шкал стояли рядом без слова о том, какой из них что значит.
      parts.push(
        `Место у вулкана ${p.linked_volcanoes}: статус учитывает его шкалы KVERT и КФ ЕГС. ` +
        `Цвет в скобках — статус места для выхода, а не код KVERT: ` +
        `оранжевый или красный код KVERT делает статус места красным.`,
      );
    }
    // Лежбище или место скопления морских млекопитающих: правила посещения —
    // из постановления, а не из головы модели (lib/safety/marine-mammals).
    // Только по названию места, и только когда совпадение с запросом сильное:
    // при слабом совпадении это может быть чужое место.
    if (grade === 'high' && isMarineMammalPlace(p.name)) {
      parts.push(marineMammalNote());
    }

    if (grade === 'low') {
      // Слабое совпадение по названию (в т.ч. из-за русской морфологии —
      // "Авачинский" vs "Авачинская сопка" рвёт префиксное сравнение) — не
      // факт что это то же место, которое спросил пользователь. Высоту,
      // расстояние до медпомощи и т.п. этого места не прикладываем — они
      // могут быть про другой объект. Но активный алерт молчать нельзя:
      // на safety-платформе тихо уронить реальное предупреждение опаснее,
      // чем один лишний уточняющий вопрос — отдаём его с явной рамкой
      // неуверенности вместо простого отказа.
      const hedge =
        `(!) "${p.name}" — неточное совпадение по названию с запросом "${placeName}", ` +
        `данные этого места ниже не приложены. Уточни у пользователя точное ` +
        `название, прежде чем говорить про статус или опасности.`;
      const hedgeAlerts = p.active_alerts?.length ? freshAlerts(p.active_alerts) : [];
      if (p.alert_message) {
        parts.push(`${hedge} Но по похожему названию есть активный алерт: ${p.alert_message} — уточни, относится ли он к месту, которое спросили.`);
      } else if (hedgeAlerts.length) {
        parts.push(`${hedge} Но по похожему названию есть активные алерты: ${hedgeAlerts.join(', ')} — уточни, относятся ли они к месту, которое спросили.`);
      } else {
        parts.push(hedge);
      }
      // Оранжевый/красный ACC — как и алерт, нельзя молча уронить при слабом
      // совпадении: отдаём с рамкой неуверенности.
      const lowAcc = accOf(p);
      if (lowAcc === 'orange' || lowAcc === 'red') {
        parts.push(`Но по похожему названию вулкан под кодом KVERT ${ACC_META[lowAcc].short.toUpperCase()} (${ACC_META[lowAcc].label.toLowerCase()}) — уточни, тот ли это вулкан.`);
      }
      // То же для шкалы КФ ЕГС: критичный уровень свежей сводки не роняется.
      if (levelForColor(p.kfegs_color) === 'critical' && kfegsIsFresh(p.kfegs_date)) {
        parts.push(`Но по похожему названию у вулкана уровень КФ ЕГС ${p.kfegs_color === 'red' ? 'красный' : 'оранжевый'} — уточни, тот ли это вулкан.`);
      }
      alertsAbove = null;
      continue;
    }

    // Алерты первыми — безопасность важнее описания
    if (p.alert_message) {
      parts.push(`Алерт: ${p.alert_message}`);
      alertsAbove = null;
    } else if (p.active_alerts?.length) {
      const fresh = freshAlerts(p.active_alerts);
      const repeated = p.active_alerts.filter((a) => !fresh.includes(a));
      if (fresh.length) parts.push(`Активные алерты: ${fresh.join(', ')}.`);
      // Повторы убраны ради объёма, но причина цвета обязана остаться видна:
      // 03.10 «Скала Черный замок [КРАСНЫЙ]» шла без единого алерта — те же
      // алерты уже были напечатаны у Горы Замок выше, и красный читался как
      // необъяснённый (владелец: «статус опасности не снят»). «Те же» — только
      // когда это правда целиком, иначе повторы названы (08.11).
      if (repeated.length > 0) parts.push(repeatedAlertsLine(repeated, fresh.length > 0, alertsAbove));
      alertsAbove = p.active_alerts;
    } else {
      alertsAbove = null;
    }

    // Авиационный цветовой код вулкана (KVERT, migration 728) — сразу после
    // алертов: прямой safety-сигнал. Наблюдённого кода нет → молчим (не «зелёный»).
    const acc = accOf(p);
    if (acc) parts.push(accLine(acc, p));
    const kfegs = kfegsLine(p);
    if (kfegs) parts.push(kfegs);
    // Спросили САМ вулкан: пояснение шкал печаталось только у мест,
    // привязанных к вулкану (linked_volcanoes), а «Шивелуч [КРАСНЫЙ]» над
    // «KVERT: ОРАНЖЕВЫЙ» у самого Шивелуча шёл без слова — и проверка MCP
    // 08.10 записала это расхождением источников (#2315). Правило то же, что
    // в safety-ingest: оранжевый или красный код поднимает место до красного.
    if ((acc || kfegs) && status && !p.linked_volcanoes) {
      parts.push(
        'Цвет в скобках у названия — статус места для выхода (учитывает шкалы KVERT и КФ ЕГС), а не код KVERT: ' +
        'оранжевый или красный код KVERT делает статус места красным.',
      );
    }

    // Опасности, лимит и сложность у большинства мест выведены шаблоном 070 из
    // location_type, а не измерены. Проводник произносит их предложениями
    // («Есть лавинная опасность»), то есть звучит увереннее любого бейджа —
    // поэтому доказанный шаблон он не произносит вовсе
    // (lib/safety/profile-source.ts, миграция 1100).
    const honest = honestSafetyFields(
      {
        hazardTypes: p.hazard_types ?? [],
        capacityPerDay: p.capacity_per_day,
        optimalGroupSize: null,
        difficultyLevel: p.difficulty_level,
        terrainType: null,
      },
      asProfileSource(p.profile_source),
    );

    if (p.tourists_today !== null && honest.capacityPerDay) {
      parts.push(`Сегодня посетило: ${p.tourists_today} чел. (норма ${honest.capacityPerDay}/день).`);
    }

    if (p.altitude_m) parts.push(`Высота ${p.altitude_m} м.`);

    if (p.nearest_medical_km) {
      parts.push(`До медпомощи: ${p.nearest_medical_km} км.`);
    }

    if (p.sat_communicator_required) {
      parts.push('Требуется спутниковый коммуникатор.');
    }

    // Регистрация, записанная у самого места (Кроноцкий заповедник, 1240):
    // get_place_info её печатал, а этот ответ молчал и ниже говорил только
    // «по этим маршрутам не записана». Строка та же, что у get_place_info.
    if (p.registration_required === true) {
      parts.push('Регистрация группы в МЧС: требуется.');
    }

    if (honest.hazardTypes.length) {
      const hazards = honest.hazardTypes.map((h) => hazardLabelLower(h)).join(', ');
      parts.push(`Опасности: ${hazards}.`);
    } else {
      // «Профиль безопасности не оцифрован» модель читала как «место не
      // оцифровано» и отвечала туристу, что горы Замок на платформе нет
      // (скрин владельца 03.10), — при живой карточке с координатами.
      // Отсутствие разметки опасностей называется так, чтобы его нельзя было
      // принять ни за отсутствие места, ни за отсутствие опасностей.
      // С 14.10 — всегда, когда опасностей нет: известная высота не отвечает
      // на вопрос об опасностях, а молчание о них читалось как «их нет».
      parts.push('Опасности этого места в базе не размечены — это не значит, что их нет. Само место в справочнике есть.');
    }
    const unrecorded = unrecordedSafetyLine(p);
    if (unrecorded) parts.push(unrecorded);

    // Координаты и ссылка — у того места, о котором ответ, а не у первого
    // видимого по имени: при скрытом месте общий поиск увёл бы ссылку на
    // соседа. Скрытое место не называет ни того, ни другого
    // (place-info-tool: скрывают в том числе за ложную координату).
    if (p.is_visible !== false) {
      const lat = p.lat != null ? Number(p.lat) : NaN;
      const lng = p.lng != null ? Number(p.lng) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lng)) parts.push(`Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      if (p.id && (opts.pageLinks || throughRoutes === undefined)) {
        const routes = await placeRoutesFor(p.id);
        if (opts.pageLinks) {
          parts.push(`Страница места на сайте: ${placePageUrl(p.id)}`);
          parts.push(...routesLinesFrom(routes));
        }
        if (throughRoutes === undefined) throughRoutes = routes;
      }
    }

    // Тот же фильтр голоса, что у get_place_info: путевая заметка не
    // выдаётся за наблюдение о месте (аудит MCP 29.09).
    const descLine = describeForAgent(p.description, 300);
    if (descLine) parts.push(descLine);
  }

  // Маршрут-предмет: оценка на сегодня раньше описаний и упоминаний —
  // безопасность важнее. Места выше, если были, — неточные совпадения или
  // скрытые записи, и строка-связка называет, что дальше речь о маршруте.
  // Вулкан из сводок без записи места (#2134) свою шапку уже получил — о
  // маршруте в ней ни слова, и связка нужна так же.
  if (subjectRoutes.length > 0 && (placeRows.length > 0 || volcanoLines)) {
    parts.push(routeSubjectIntro(placeName, subjectRoutes));
  }
  subjectRoutes.forEach((r, i) => {
    const today = subjectToday[i] as RouteToday;
    parts.push(...routeSubjectLines(r, today, { pageLinks: opts.pageLinks, permitLines: subjectPermitLines[i] }));
    // Названные поимённо предупреждения ниже не повторяются (как у мест).
    namedRouteAlerts(today).forEach((a) => shownAlerts.add(a));
    routeStatuses.push({
      id: r.id,
      title: r.title,
      url: namedRouteUrl(r),
      today: today.verdict.status,
      code: today.verdict.code,
      reason: today.verdict.reason,
      unknown: today.verdict.unknown,
      alerts: today.signals.alerts === null ? null : today.signals.alerts.map((a) => a.title),
      park_name: r.park_name ?? null,
      match: 'high',
    });
  });
  // Похожие названия — после мест и названных маршрутов (их в этой ветке нет):
  // пометка о неточном совпадении и, если есть, оценка с рамкой неуверенности.
  similarRoutes.forEach((r, i) => {
    const today = similarToday[i] as RouteToday;
    parts.push(...routeSimilarLines(placeName, r, today));
    routeStatuses.push({
      id: r.id,
      title: r.title,
      url: namedRouteUrl(r),
      today: today.verdict.status,
      code: today.verdict.code,
      reason: today.verdict.reason,
      unknown: today.verdict.unknown,
      alerts: today.signals.alerts === null ? null : today.signals.alerts.map((a) => a.title),
      park_name: r.park_name ?? null,
      match: 'low',
    });
  });

  for (const a of alertsRes.rows) {
    // active_alerts мест хранит те же ea.title (safety-ingest), у закрытия
    // парка — с дописанной опасностью (#3607) — алерт, уже показанный в строке
    // места, здесь не повторяем.
    if ([...shownAlerts].some((line) => alertLineIsTitle(line, a.title))) continue;
    shownAlerts.add(a.title);
    // Источник — по ленте, из которой пришла тревога, а не одной подписью
    // «КБГС/МЧС» на все шесть лент (проверка MCP 29.09).
    const origin = alertOrigin(a.external_id, a.source_url)?.label ?? UNKNOWN_ORIGIN_TEXT;
    // Место названо только в теле сводки — печатается фрагмент о нём, а не
    // чужой заголовок и начало сводки (#2699, lib/kuzmich/alert-mention).
    const line = alertLineForPlace(a, placeName, origin);
    if (line) parts.push(line);
  }

  // Факты маршрутов (14.10): сначала найденные по названию — их назвал сам
  // человек, — затем маршруты через место. Отказ базы — словами (§4.0); в
  // чате отказ чтения маршрутов места уже назван строкой у места.
  // Маршрут-предмет уже назван своим блоком выше — второй раз не идёт.
  const subjectIds = new Set(subjectRoutes.map((r) => r.id));
  const factRoutes: RouteFactsSource[] = [
    ...(namedRoutes ?? []),
    ...(throughRoutes ?? []).filter((r) => r.link_kind !== 'nearby'),
  ].filter((r) => !subjectIds.has(r.id));
  parts.push(...routeFactsLines(factRoutes));
  if (namedRoutes === null || (throughRoutes === null && !opts.pageLinks)) {
    parts.push('Маршруты к этому месту проверить не удалось — не говори, что их нет.');
  }

  for (const k of knowledgeRes.rows) {
    if (k.type === 'indigenous') {
      parts.push(`[Традиционные знания] ${k.title}: ${k.compiled_truth.slice(0, 200)}`);
    } else {
      parts.push(`${k.title}: ${k.compiled_truth.slice(0, 200)}`);
    }
  }

  // «Предупреждений нет» без времени опроса лент — молчание сломанной ленты,
  // выданное за тишину (#5003). У вулканов и цвета время стоит в их строках.
  parts.push(await loadWarningSourcesLine());

  return { text: parts.join('\n'), found: placeRows.length > 0, places: statuses, routes: routeStatuses };
}
