/**
 * PR-студия: кодовый цензор-линтер публичных текстов.
 *
 * Чистый TypeScript, ноль вызовов моделей: правила из концепта PR-студии
 * (§2.6) плюс запрет раскрывать размер группы. Все правила
 * лежат в одном реестре PR_LINTER_RULES — правка правила не требует правки
 * кода каждой роли.
 *
 * Блокирующее нарушение не пускает материал в очередь одобрения.
 */

import { isVedarUrl, validateVedarUtmUrl } from './utm';

export type PrLintSeverity = 'blocking' | 'warning';

export interface PrLintViolation {
  ruleId: string;
  severity: PrLintSeverity;
  message: string;
  match?: string;
  index?: number;
}

export interface PrLintInput {
  /** Собранный текст материала (заголовок, заход, тело). */
  text: string;
  /** Площадка: articles, dzen, vk, max, x, devto … По умолчанию articles. */
  platform?: string;
  /** Партнёрский материал: в нём запрещено слово «бесплатно». */
  isPartnerMaterial?: boolean;
  /** Момент проверки; задаёт текущий сезон и год. По умолчанию — сейчас. */
  now?: Date;
  /**
   * Проверять обязательную оговорку. По умолчанию true; false — только явным
   * флагом для коротких форматов.
   */
  requireDisclaimer?: boolean;
  /**
   * Слаги запрещённых туров. Страница тура живёт по адресу с названием, а не
   * с номером, и по одному тексту номер не узнать: слаги читает из базы тот,
   * кто зовёт линтер (ревью #4645). Не переданы — судятся только номера.
   */
  forbiddenTourSlugs?: readonly string[];
}

export interface PrLintResult {
  ok: boolean;
  blocking: PrLintViolation[];
  warnings: PrLintViolation[];
}

export interface PrLinterRule {
  id: string;
  severity: PrLintSeverity;
  description: string;
  check: (ctx: PrLintContext) => PrLintViolation[];
}

export type Season = 'winter' | 'spring' | 'summer' | 'autumn';

export interface PrLintContext {
  text: string;
  platform: string;
  isPartnerMaterial: boolean;
  now: Date;
  requireDisclaimer: boolean;
  season: Season;
  year: number;
  /** Месяц по Камчатке, 1–12. */
  month: number;
  forbiddenTourSlugs: readonly string[];
}

/** Запрещённые туры и сервис (концепт §2.6). */
export const PR_FORBIDDEN_TOUR_IDS = [42, 43, 86, 120, 114] as const;
export const PR_FORBIDDEN_SERVICE_IDS = [33] as const;

export const MAX_MINIAPP_DEEPLINK = 'https://max.ru/id4101147649_bot?startapp=';

/** Камчатка — UTC+12 круглый год. Сезон считается по камчатскому календарю. */
const KAMCHATKA_OFFSET_MS = 12 * 60 * 60 * 1000;

export function kamchatkaSeason(now: Date): { season: Season; year: number; month: number } {
  const k = new Date(now.getTime() + KAMCHATKA_OFFSET_MS);
  const month = k.getUTCMonth() + 1;
  const year = k.getUTCFullYear();
  const season: Season =
    month === 12 || month <= 2 ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'autumn';
  return { season, year, month };
}

const SEASON_RU: Record<Season, string> = {
  winter: 'зима', spring: 'весна', summer: 'лето', autumn: 'осень',
};

const L = 'A-Za-zА-Яа-яЁё';
/**
 * Граница слова, работающая и для кириллицы (\b её не знает). Левая граница —
 * захват знака перед словом, а не ретроспективная проверка: линтер работает и
 * в браузере, а Safari до 16.4 на такой проверке падает при загрузке модуля.
 * Захваченный знак снимает matchesOf; других захватов в этих выражениях нет.
 */
const WB_L = `(^|[^${L}0-9_])`;
const WB_R = `(?![${L}0-9_])`;
/** До 40 знаков того же предложения, последний — не буква: дальше начинается слово. */
const GAP = `[^.!?\\n]{0,39}?[^.!?\\n${L}0-9_]`;

function escapeRx(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rx(source: string, flags = 'giu'): RegExp {
  return new RegExp(source, flags);
}

/** Совпадения без знака, захваченного левой границей слова. */
function matchesOf(text: string, re: RegExp): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    if (m[0].length === 0) { r.lastIndex += 1; continue; }
    const lead = m.slice(1).find((g) => g !== undefined)?.length ?? 0;
    out.push({ text: m[0].slice(lead), index: m.index + lead });
  }
  return out;
}

function collect(
  ruleId: string,
  severity: PrLintSeverity,
  message: string,
  text: string,
  re: RegExp,
): PrLintViolation[] {
  return matchesOf(text, re).map((m) => ({ ruleId, severity, message, match: m.text, index: m.index }));
}

/**
 * Предложения текста с их смещением. Точка кончает предложение, только когда
 * за ней пробел или конец текста: точка в «vedarai.ru» и в «4.5» его не рвёт,
 * иначе «сейчас» и дата по разные стороны адреса оказывались в разных
 * предложениях (ревью #4645). Закрывающая кавычка или скобка после точки
 * («…в июле.» Потом…) конца предложения не отменяет (ревью #4667).
 */
function sentences(text: string): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  const re = /[.!?]+(?=["»”’')\]]*(?:\s|$))|\n+/gu;
  let start = 0;
  let m: RegExpExecArray | null;
  const push = (end: number) => {
    const piece = text.slice(start, end);
    if (piece.trim()) out.push({ text: piece, index: start });
    start = end;
  };
  while ((m = re.exec(text)) !== null) push(m.index + m[0].length);
  push(text.length);
  return out;
}

/**
 * Адреса текста с раскрытым %-кодом: сайт раскрывает его сам, и
 * «/tours/zapret%2Dtur» открывает тот же тур, что «/tours/zapret-tur»
 * (ревью #4667). Раскрываются только знаки ASCII — битый код не роняет проверку;
 * повтор снимает двойное кодирование «%252D».
 */
function decodedAddresses(text: string): string {
  let out = text;
  for (let i = 0; i < 4 && /%[0-7][0-9a-f]/iu.test(out); i += 1) {
    out = out.replace(/%([0-7][0-9a-f])/giu, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return out;
}

export interface FoundUrl {
  /** Адрес для разбора: у записанного без схемы спереди поставлено https://. */
  url: string;
  index: number;
  markdown: boolean;
  /** Адрес записан без http(s):// — «vedarai.ru/…» или «//vedarai.ru/…». Площадка сама сделает его ссылкой. */
  bare: boolean;
  /** Сколько знаков адрес занимает в самом тексте. */
  length: number;
}

/**
 * Ссылки текста: все http(s)-адреса и адреса vedarai.ru, записанные без схемы.
 * markdown = внутри [текст](ссылка).
 */
export function findUrls(text: string): FoundUrl[] {
  const out: FoundUrl[] = [];
  const re = /https?:\/\/[^\s<>"'«»]+|(^|[^\p{L}\p{N}@._/-])(?:\/\/)?(?:www\.)?vedarai\.ru(?![\p{L}\p{N}.-]*[\p{L}\p{N}])(?:[/?#][^\s<>"'«»]*)?/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    // Знаки конца предложения и разметки (выделение, скобка ссылки) — не часть адреса.
    const trim = (u: string) => u.replace(/[.,;:!?*_\]`>]+$/u, '');
    const lead = m[1]?.length ?? 0;
    const index = m.index + lead;
    let url = trim(m[0].slice(lead));
    // Закрывающая скобка markdown-ссылки или скобка вокруг адреса.
    while (url.endsWith(')') && (url.split('(').length < url.split(')').length)) url = trim(url.slice(0, -1));
    const bare = !/^https?:\/\//iu.test(url);
    const before = text.slice(Math.max(0, index - 2), index);
    out.push({ url: bare ? `https://${url.replace(/^\/\//u, '')}` : url, index, markdown: before === '](', bare, length: url.length });
  }
  return out;
}

const MONTHS: Array<{ re: string; season: Season }> = [
  { re: 'декабр[ьяе]|декабре', season: 'winter' },
  { re: 'январ[ьяе]|январе', season: 'winter' },
  { re: 'феврал[ьяе]|феврале', season: 'winter' },
  { re: 'март[ае]?|марте', season: 'spring' },
  { re: 'апрел[ьяе]|апреле', season: 'spring' },
  { re: 'ма[йяе]|мае', season: 'spring' },
  { re: 'июн[ьяе]|июне', season: 'summer' },
  { re: 'июл[ьяе]|июле', season: 'summer' },
  { re: 'август[ае]?', season: 'summer' },
  { re: 'сентябр[ьяе]|сентябре', season: 'autumn' },
  { re: 'октябр[ьяе]|октябре', season: 'autumn' },
  { re: 'ноябр[ьяе]|ноябре', season: 'autumn' },
];

const SEASON_WORDS: Array<{ re: string; season: Season }> = [
  { re: 'зим(?:а|ы|е|у|ой|ою|н(?:ий|яя|ее|ие|его|ей|им|их|юю|ими))', season: 'winter' },
  { re: 'весн(?:а|ы|е|у|ой|ою)|весенн(?:ий|яя|ее|ие|его|ей|им|их|юю)', season: 'spring' },
  { re: 'лет(?:о|а|у|ом)|летн(?:ий|яя|ее|ие|его|ей|им|их|юю|ими)', season: 'summer' },
  { re: 'осен(?:ь|и|ью)|осенн(?:ий|яя|ее|ие|его|ей|им|их|юю|ими)', season: 'autumn' },
];

/** Слова, которыми дата или сезон подаётся как текущий. */
const CURRENT_MARKERS = rx(
  `${WB_L}(?:сейчас|сегодня|теперь|в эти дни|на этой неделе|на этих выходных|прямо сейчас|` +
  `актуальн\\p{L}*|текущ\\p{L}*|ближайш\\p{L}*|в этом (?:году|сезоне|месяце)|` +
  `эт(?:им|ой|ого) (?:летом|зимой|весной|осенью|лета|зимы|года|сезона)|` +
  `уже (?:открыт|идёт|идет|работает|доступ\\p{L}*|принима\\p{L}*|можно)|` +
  `открыт[аоы]? (?:запись|набор|бронирование)|идёт набор|идет набор)${WB_R}`,
);

/** Сезон или месяц назван как будущий план («летом 2027», «следующим летом»). */
function plannedAhead(fragment: string, year: number): boolean {
  const years = [...fragment.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  if (years.some((y) => y > year)) return true;
  return rx(`${WB_L}(?:следующ\\p{L}*|будущ\\p{L}*|в следующем году)${WB_R}`).test(fragment);
}

/** Короткая оговорка внешних постов: «заявка — не бронь» (тире, дефис, двоеточие). */
const SHORT_DISCLAIMER_NOT_BOOKING = /заявк\p{L}*\s*[—–\-:]+\s*не\s+брон\p{L}*/iu;
/** Короткая оговорка внешних постов: «Ведар не берёт оплату» / «Ведар не принимает оплату». */
const SHORT_DISCLAIMER_NO_PAYMENT = /ведар\s+не\s+(?:бер[её]т|принима\p{L}*)\s+оплат\p{L}*/iu;
/** Та же короткая оговорка по-английски — для англоязычных площадок (dev.to). */
const SHORT_DISCLAIMER_EN = /a\s+request\s+is\s+not\s+a\s+booking|vedar\s+(?:takes\s+no|does\s+not\s+take|doesn['’]t\s+take)\s+payments?/iu;

export const PR_LINTER_RULES: readonly PrLinterRule[] = [
  {
    id: 'planner-trip-links',
    severity: 'blocking',
    description: 'Ссылки на /planner или /trip и призывы строить план с ИИ',
    check: (c) => [
      ...collect('planner-trip-links', 'blocking', 'Ссылка на /planner или /trip запрещена в публикациях',
        c.text, rx(`(?:vedarai\\.ru)?/(?:planner|trip)(?:[/?#][^\\s)\\]]*|${WB_R})`)),
      ...collect('planner-trip-links', 'blocking', 'Призыв строить план поездки с ИИ запрещён',
        c.text, rx(
          `${WB_L}(?:постро\\p{L}*|состав\\p{L}*|собер\\p{L}*|собери\\p{L}*|спланир\\p{L}*|запланир\\p{L}*|распланир\\p{L}*|сдела\\p{L}*)` +
          `${GAP}(?:план|маршрут|поездку|путешествие)\\p{L}*` +
          `(?:${GAP}(?:с|через)\\s+(?:ии|ai|искусственным интеллектом|нейросет\\p{L}*|кузьмич\\p{L}*)${WB_R}|[^.!?\\n]{0,40}?планировщик\\p{L}*)`,
        )),
      ...collect('planner-trip-links', 'blocking', 'Призыв строить план поездки с ИИ запрещён',
        c.text, rx(`${WB_L}(?:ии|ai)[\\s-]*(?:планировщик|план\\s+поездк)\\p{L}*|планировщик\\s+поезд\\p{L}*\\s+(?:с|от)\\s+(?:ии|ai)${WB_R}`)),
    ],
  },
  {
    id: 'github-repo-links',
    severity: 'blocking',
    description: 'Ссылки на репозитории GitHub',
    check: (c) => collect('github-repo-links', 'blocking', 'Ссылка на репозиторий GitHub запрещена в публикациях',
      c.text, /(^|[^\p{L}\p{N}@._/-])(?:(?:https?:)?\/\/)?(?:(?:[a-z0-9-]+\.)*github\.com\/[^\s<>"'«»)\]]+|raw\.githubusercontent\.com\/[^\s<>"'«»)\]]+|[a-z0-9-]+\.github\.io(?:\/[^\s<>"'«»)\]]*)?)/giu),
  },
  {
    id: 'mcp-tool-count',
    severity: 'blocking',
    description: 'Точное число инструментов MCP',
    check: (c) => collect('mcp-tool-count', 'blocking', 'Точное число инструментов MCP называть нельзя',
      c.text, rx(
        `(?:\\b\\d{1,3}\\s*(?:[-–—]?\\s*[а-яё]+\\s+)?(?:инструмент\\p{L}*|tools?)\\s+(?:MCP|МСП)${WB_R}` +
        `|\\bMCP[\\s-]*(?:tools?|инструмент\\p{L}*)\\s*[:—–-]?\\s*\\d{1,3}\\b` +
        `|\\b\\d{1,3}\\s+MCP[\\s-]*(?:tools?|инструмент\\p{L}*)${WB_R}` +
        `|\\bMCP(?:\\s+server)?(?:\\s+сервер\\p{L}*)?\\s+(?:с|из|на|with|of)\\s+\\d{1,3}\\s+(?:инструмент\\p{L}*|tools?)${WB_R})`,
      )),
  },
  {
    id: 'no-instant-booking',
    severity: 'blocking',
    description: 'Фраза «No instant booking»',
    check: (c) => collect('no-instant-booking', 'blocking', 'Фраза «No instant booking» запрещена',
      c.text, /no[\s-]+instant[\s-]+booking/giu),
  },
  {
    id: 'verified-operator-badge',
    severity: 'blocking',
    description: 'Бейдж «Проверенный» / «Проверено» у оператора',
    check: (c) => collect('verified-operator-badge', 'blocking',
      'Бейдж «Проверенный» / «Проверено» у оператора запрещён',
      c.text, rx(`${WB_L}(?:проверенн(?:ый|ая|ые|ого|ым|ых)|проверено)(?:\\s+(?:оператор\\p{L}*|гид\\p{L}*|партнёр\\p{L}*|партнер\\p{L}*|ведаром))?${WB_R}`)),
  },
  {
    id: 'partner-free-word',
    severity: 'blocking',
    description: 'Слово «бесплатно» в партнёрских материалах',
    check: (c) => c.isPartnerMaterial
      ? collect('partner-free-word', 'blocking', 'В партнёрском материале нельзя писать «бесплатно»',
        c.text, rx(`${WB_L}бесплатн\\p{L}*${WB_R}`))
      : [],
  },
  {
    id: 'forbidden-tour-ids',
    severity: 'blocking',
    description: 'Запрещённые туры ID 42, 43, 86, 120, 114 и сервис ID 33',
    check: (c) => {
      const tours = PR_FORBIDDEN_TOUR_IDS.join('|');
      const services = PR_FORBIDDEN_SERVICE_IDS.join('|');
      const slugs = c.forbiddenTourSlugs.filter((x) => x.trim().length > 0);
      const links = decodedAddresses(c.text);
      return [
        ...collect('forbidden-tour-ids', 'blocking', 'Упоминание запрещённого тура',
          c.text, rx(`(?:${WB_L}(?:ID|ид)|№|#)\\s*[:№#-]?\\s*(?:${tours})(?![0-9])`, 'giu')),
        ...collect('forbidden-tour-ids', 'blocking', 'Ссылка на запрещённый тур',
          links, rx(`/(?:catalog/)?tours/0*(?:${tours})(?![0-9])|/api/tours/0*(?:${tours})(?![0-9])|[?&]tour(?:_id|Id)?=0*(?:${tours})(?![0-9])`)),
        ...collect('forbidden-tour-ids', 'blocking', 'Упоминание запрещённого тура',
          c.text, rx(`${WB_L}тур\\p{L}*\\s+(?:${tours})(?![0-9])`)),
        ...collect('forbidden-tour-ids', 'blocking', 'Упоминание запрещённого сервиса',
          c.text, rx(`${WB_L}(?:сервис\\p{L}*|услуг\\p{L}*|service)\\s*(?:ID|ид|№|#)?\\s*[:№#-]?\\s*(?:${services})(?![0-9])`)),
        ...collect('forbidden-tour-ids', 'blocking', 'Ссылка на запрещённый сервис',
          links, rx(`/services/0*(?:${services})(?![0-9])`)),
        ...(slugs.length
          ? collect('forbidden-tour-ids', 'blocking', 'Ссылка на запрещённый тур',
            links, rx(`/tours/(?:${slugs.map(escapeRx).join('|')})(?![${L}0-9_-])`))
          : []),
      ];
    },
  },
  {
    id: 'max-ai-disclosure',
    severity: 'blocking',
    description: 'Строка «Текст подготовлен с помощью ИИ.» в MAX',
    check: (c) => c.platform === 'max'
      ? collect('max-ai-disclosure', 'blocking', 'В MAX нельзя ставить строку «Текст подготовлен с помощью ИИ.»',
        c.text, /текст\s+подготовлен\s+с\s+помощью\s+ии/giu)
      : [],
  },
  {
    id: 'out-of-season-dates',
    severity: 'blocking',
    description: 'Даты другого сезона или прошлого года, поданные как текущие',
    check: (c) => {
      const out: PrLintViolation[] = [];
      for (const s of sentences(c.text)) {
        const body = s.text;
        const current = CURRENT_MARKERS.test(body);
        CURRENT_MARKERS.lastIndex = 0;

        // Прошлый год рядом с сезоном/месяцем или поданный как текущий.
        const yearRe = /\b(20\d{2})\b/g;
        let ym: RegExpExecArray | null;
        while ((ym = yearRe.exec(body)) !== null) {
          const y = Number(ym[1]);
          if (y >= c.year) continue;
          const around = body.slice(Math.max(0, ym.index - 30), ym.index + 10);
          // Январь и февраль: «декабрь прошлого года» — та же зима, что идёт сейчас.
          // Год обязан стоять сразу за словом «декабрь» или открывать запись
          // «зима 2026/27»: слово «зима» где-то рядом прошлый сезон не оправдывает
          // (ревью #4667).
          if (c.month <= 2 && y === c.year - 1) {
            const before = body.slice(Math.max(0, ym.index - 24), ym.index);
            const after = body.slice(ym.index + 4, ym.index + 12);
            const ofDecember = rx(`${WB_L}(?:${MONTHS[0].re})\\s+$`).test(before);
            const winterSpan = rx(`${WB_L}(?:${SEASON_WORDS[0].re})\\s+$`).test(before) && /^\s*[/–—-]\s*(?:20)?\d{2}(?!\d)/u.test(after);
            if (ofDecember || winterSpan) continue;
          }
          const seasonal = [...SEASON_WORDS, ...MONTHS].some((w) => rx(`${WB_L}(?:${w.re})${WB_R}`).test(around))
            || rx(`${WB_L}сезон\\p{L}*${WB_R}`).test(around);
          if (seasonal || current) {
            out.push({
              ruleId: 'out-of-season-dates', severity: 'blocking',
              message: `Прошлый год ${y} подан как актуальный (сейчас ${c.year})`,
              match: ym[0], index: s.index + ym.index,
            });
          }
        }

        for (const w of [...SEASON_WORDS, ...MONTHS]) {
          if (w.season === c.season) continue;
          const re = rx(`${WB_L}(?:${w.re})${WB_R}`);
          for (const m of matchesOf(body, re)) {
            const tail = body.slice(m.index, m.index + m.text.length + 16);
            const head = body.slice(Math.max(0, m.index - 16), m.index);
            // «летом 2027», «следующим летом» — план на будущий сезон, не текущая дата.
            if (plannedAhead(tail, c.year) || rx(`следующ\\p{L}*\\s*$`).test(head)) continue;
            // Прошедшее «прошлым летом» — не подача как текущего.
            if (rx(`прошл\\p{L}*\\s*$`).test(head)) continue;
            if (!current) continue;
            out.push({
              ruleId: 'out-of-season-dates', severity: 'blocking',
              message: `Дата другого сезона (${m.text}) подана как текущая: сейчас ${SEASON_RU[c.season]}`,
              match: m.text, index: s.index + m.index,
            });
          }
        }
      }
      return out;
    },
  },
  {
    id: 'vedar-link-utm',
    severity: 'blocking',
    description: 'Ссылки на vedarai.ru без UTM или с utm_content / utm_term (внешние площадки)',
    check: (c) => {
      if (c.platform === 'articles') return [];
      const out: PrLintViolation[] = [];
      for (const u of findUrls(c.text)) {
        if (!isVedarUrl(u.url)) continue;
        const check = validateVedarUtmUrl(u.url);
        if (!check.ok) {
          out.push({
            ruleId: 'vedar-link-utm', severity: 'blocking',
            message: u.bare
              ? `Адрес vedarai.ru без https:// — площадка сделает его ссылкой; UTM: ${check.problems.join('; ')}`
              : `Ссылка на vedarai.ru с неверной UTM: ${check.problems.join('; ')}`,
            match: u.url, index: u.index,
          });
        }
      }
      return out;
    },
  },
  {
    id: 'group-size-disclosure',
    severity: 'blocking',
    description: 'Размер группы или число мест в публичном тексте',
    check: (c) => collect('group-size-disclosure', 'blocking',
      'Размер группы и число мест в публичном тексте не раскрываются',
      c.text, rx(
        `max_participants|min_participants|max_group_size|group_size|maxGroupSize|minGroupSize|maxParticipants|minParticipants` +
        `|${WB_L}групп\\p{L}*\\s+(?:до|от|не более|максимум)\\s+\\d+` +
        `|${WB_L}групп\\p{L}*\\s+(?:из\\s+)?\\d+\\s+(?:человек|чел\\.?|участник\\p{L}*|гост\\p{L}*)` +
        `|${WB_L}\\d+\\s+(?:человек\\p{L}*|чел\\.?|участник\\p{L}*|гост\\p{L}*)\\s+в\\s+группе` +
        `|${WB_L}(?:до|от)\\s+\\d+\\s+(?:человек|чел\\.?|участник\\p{L}*|гост\\p{L}*)\\s+в\\s+группе` +
        `|${WB_L}остал\\p{L}*\\s+\\d+\\s+мест\\p{L}*` +
        `|${WB_L}мест\\p{L}*\\s+в\\s+группе\\s*[:—–-]?\\s*\\d+` +
        `|${WB_L}\\d+\\s+мест\\p{L}*\\s+в\\s+группе` +
        `|${WB_L}размер\\s+группы\\s*[:—–-]?\\s*(?:до\\s+)?\\d+`,
      )),
  },
  {
    id: 'required-disclaimer',
    severity: 'blocking',
    description: 'Обязательная оговорка: Ведар — информационная система, не туроператор и не турагент, оплату не принимает; на внешних площадках засчитывается и короткая «Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр»',
    check: (c) => {
      if (!c.requireDisclaimer) return [];
      const t = c.text;
      // Короткая оговорка для внешних постов: «Заявка — не бронь: Ведар не берёт
      // оплату, подтверждает партнёр» и близкие формулировки.
      // Статье на самом сайте короткой мало: там Ведар обязан назвать себя
      // информационной системой, не туроператором и не турагентом (ревью #4645).
      const external = c.platform !== 'articles';
      // Оговорка — на языке площадки: русскому посту на Дзене английская ничего
      // читателю не говорит, посту на dev.to — русская (ревью #4667).
      if (c.platform === 'devto') {
        return SHORT_DISCLAIMER_EN.test(t) ? [] : [{
          ruleId: 'required-disclaimer', severity: 'blocking',
          message: 'Нет обязательной оговорки на английском: «A request is not a booking: Vedar takes no payment, the partner confirms.»',
        }];
      }
      if (external && (SHORT_DISCLAIMER_NOT_BOOKING.test(t) || SHORT_DISCLAIMER_NO_PAYMENT.test(t))) return [];
      const missing: string[] = [];
      if (!/информационн\p{L}*\s+систем/iu.test(t)) missing.push('«информационная система»');
      if (!/не\s+(?:является\s+)?туроператор/iu.test(t)) missing.push('«не туроператор»');
      if (!/не\s+(?:является\s+)?турагент/iu.test(t) && !/не\s+(?:является\s+)?туроператор\p{L}*\s*,\s*турагент/iu.test(t)) {
        missing.push('«не турагент»');
      }
      if (!/(?:не\s+принима\p{L}*\s+оплат|оплат\p{L}*\s+не\s+принима)/iu.test(t)) missing.push('«оплату не принимает»');
      if (missing.length === 0) return [];
      return [{
        ruleId: 'required-disclaimer', severity: 'blocking',
        message: `Нет обязательной оговорки или её части: ${missing.join(', ')}`
          + (external && c.platform ? '. Хватит и короткой: «Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.»' : ''),
      }];
    },
  },
  {
    id: 'approx-price',
    severity: 'warning',
    description: '«около» / «примерно» рядом с ценой в рублях',
    check: (c) => collect('approx-price', 'warning',
      'Цена должна стоять ровно как в карточке, без «около» и «примерно»',
      c.text, rx(
        `${WB_L}(?:около|примерно)\\s+\\d[\\d\\s\\u00a0]*(?:₽|руб\\p{L}*|р\\.)${WB_R}` +
        `|\\d[\\d\\s\\u00a0]*\\s*(?:₽|руб\\p{L}*)\\s*[,—–-]?\\s*(?:около|примерно)${WB_R}`,
      )),
  },
  {
    id: 'max-deeplink',
    severity: 'warning',
    description: 'В MAX нет диплинка мини-приложения',
    check: (c) => c.platform === 'max' && !c.text.includes(MAX_MINIAPP_DEEPLINK)
      ? [{ ruleId: 'max-deeplink', severity: 'warning', message: `В посте MAX нет диплинка ${MAX_MINIAPP_DEEPLINK}<слаг>` }]
      : [],
  },
  {
    id: 'max-raw-links',
    severity: 'warning',
    description: 'В MAX ссылки без markdown',
    check: (c) => c.platform === 'max'
      ? findUrls(c.text).filter((u) => !u.markdown).map((u) => ({
        ruleId: 'max-raw-links', severity: 'warning' as const,
        message: 'В MAX ссылка должна быть markdown-ссылкой [текст](адрес)',
        match: u.url, index: u.index,
      }))
      : [],
  },
];

export function lintPrMaterial(input: PrLintInput): PrLintResult {
  const now = input.now ?? new Date();
  const { season, year, month } = kamchatkaSeason(now);
  const ctx: PrLintContext = {
    text: input.text ?? '',
    platform: (input.platform ?? 'articles').trim().toLowerCase(),
    isPartnerMaterial: input.isPartnerMaterial === true,
    now,
    requireDisclaimer: input.requireDisclaimer !== false,
    season,
    year,
    month,
    forbiddenTourSlugs: input.forbiddenTourSlugs ?? [],
  };
  const blocking: PrLintViolation[] = [];
  const warnings: PrLintViolation[] = [];
  for (const rule of PR_LINTER_RULES) {
    for (const v of rule.check(ctx)) {
      (v.severity === 'blocking' ? blocking : warnings).push(v);
    }
  }
  const byIndex = (a: PrLintViolation, b: PrLintViolation) => (a.index ?? -1) - (b.index ?? -1);
  blocking.sort(byIndex);
  warnings.sort(byIndex);
  return { ok: blocking.length === 0, blocking, warnings };
}
