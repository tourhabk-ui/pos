/**
 * Новостной канал Ведара: куда вести ссылку на сайте и в постах.
 *
 * Сайт: подвал ведёт в канал MAX для всех посетителей (решение владельца
 * 14.12: «да с 01.01 закрываем тг каналы» — публичные ссылки на
 * Telegram-канал Ведара заменяются каналом MAX до запрета ФАС). Прежде
 * (слово владельца 28.11) канал выбирался по стране: в РФ — MAX, иначе
 * Telegram.
 *
 * Посты: в тексте, который уходит в канал MAX, корень Telegram-канала
 * заменяется корнем канала MAX, и наоборот (`adaptNewsChannelLinks`).
 * Меняется только корень канала: ссылка на конкретный пост
 * `t.me/kamchatka_real/444` в MAX не живёт, её не трогаем. Публикации в
 * сами Telegram-каналы останавливает lib/notifications/telegram-channels-guard.
 *
 * Адреса — из `ORGANIZATION_PROFILES`, единственного реестра. Переменные
 * `TELEGRAM_CHANNEL_LINK` / `MAX_CHANNEL_LINK` могут переопределить адрес и
 * читаются ТОЛЬКО внутри функций ниже, на сервере: подвал живёт и в клиентском
 * дереве карточки тура, а эти переменные не `NEXT_PUBLIC`. Подвал импортирует
 * отсюда только тип.
 *
 * Разметка организации (`ORGANIZATION_SAME_AS`) этим модулем не меняется.
 */

import { ORGANIZATION_PROFILES } from '@/lib/seo/organization-profiles';

export type NewsChannelDest = 'telegram' | 'max';

/** Ссылка на новостной канал для подвала: адрес и подпись. */
export interface NewsChannelLink {
  href: string;
  label: string;
}

/** Достаточно чтения: подойдут и `Headers`, и заголовки из `next/headers`. */
export type RequestHeaders = Pick<Headers, 'get'>;

export const NEWS_CHANNEL_LABELS: Readonly<Record<NewsChannelDest, string>> = {
  telegram: 'Telegram-канал',
  max: 'Канал в MAX',
};

const ENV_NAME: Readonly<Record<NewsChannelDest, string>> = {
  telegram: 'TELEGRAM_CHANNEL_LINK',
  max: 'MAX_CHANNEL_LINK',
};

const REGISTRY_URL: Readonly<Record<NewsChannelDest, string>> = {
  telegram: ORGANIZATION_PROFILES.telegramChannel,
  max: ORGANIZATION_PROFILES.maxChannel,
};

/** Адрес из переменной принимается, только если это ссылка без пробелов и кавычек. */
const ENV_URL_RE = /^https?:\/\/[^\s"'<>]+$/;
const reportedBadEnv = new Set<string>();

/** Адрес канала назначения: переменная окружения, если задана и годна, иначе реестр. */
function channelUrl(dest: NewsChannelDest): string {
  const name = ENV_NAME[dest];
  const raw = process.env[name]?.trim();
  if (!raw) return REGISTRY_URL[dest];
  if (ENV_URL_RE.test(raw)) return raw;
  if (!reportedBadEnv.has(name)) {
    reportedBadEnv.add(name);
    console.error(`[news-channel] ${name} задана, но это не ссылка http(s) — беру адрес из реестра`);
  }
  return REGISTRY_URL[dest];
}

// ── Посты ────────────────────────────────────────────────────────────────────

/** Перед корнем: начало строки, пробел или разделитель. */
const BEFORE = String.raw`(^|[\s"'(\[<>«])`;
/**
 * Хвост корня: необязательный одиночный «/» и необязательный query/«#».
 * После — не буква, не цифра, не «_» и не «/»: иначе это пост
 * (`/444`, `/s/...`) или другое имя (`kamchatka_realism`).
 */
const TAIL = String.raw`\/?(?:[?#][^\s"'<>]*)?(?![\p{L}\p{N}_\/])`;

const ROOT_RE: Readonly<Record<NewsChannelDest, RegExp>> = {
  // Корни Telegram-канала — их меняем, когда текст уходит в MAX.
  max: new RegExp(
    BEFORE + String.raw`(?:(?:https?:\/\/)?(?:www\.)?t\.me\/kamchatka_real|@kamchatka_real)` + TAIL,
    'giu',
  ),
  // Корни канала MAX — их меняем, когда текст уходит в Telegram.
  telegram: new RegExp(
    BEFORE + String.raw`(?:https?:\/\/)?(?:www\.)?max\.ru\/id4101147649_biz` + TAIL,
    'giu',
  ),
};

const MESSENGER_NAME: Readonly<Record<NewsChannelDest, string>> = { telegram: 'Telegram', max: 'MAX' };

/**
 * Подпись непосредственно перед корнем: «Наш канал в Telegram» или «канал в
 * Telegram», между ней и корнем — только пробелы и один разделитель.
 */
function labelBeforeRe(from: NewsChannelDest): RegExp {
  return new RegExp(
    String.raw`(^|[^\p{L}\p{N}_])((?:Наш )?канал в )${MESSENGER_NAME[from]}(\s*(?:[:—–-]\s*)?)$`,
    'u',
  );
}

/**
 * Текст поста для канала `dest`: корень чужого канала заменён корнем своего.
 * Ссылки на посты, ботов и чужие каналы не меняются; текст без корня
 * возвращается как есть. Новых строк «мы в …» не добавляет.
 */
export function adaptNewsChannelLinks(text: string, dest: NewsChannelDest): string {
  const re = ROOT_RE[dest];
  const from: NewsChannelDest = dest === 'max' ? 'telegram' : 'max';
  const label = labelBeforeRe(from);
  let target: string | null = null;
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    const index = m.index ?? 0;
    const start = index + m[1].length;
    let head = text.slice(last, start);
    const lab = head.match(label);
    if (lab && lab.index !== undefined) {
      head = head.slice(0, lab.index) + lab[1] + lab[2] + MESSENGER_NAME[dest] + lab[3];
    }
    target ??= channelUrl(dest);
    out += head + target;
    last = index + m[0].length;
  }
  return last === 0 ? text : out + text.slice(last);
}

// ── Сайт ─────────────────────────────────────────────────────────────────────

/**
 * Ссылка подвала: канал MAX для всех посетителей, адрес и подпись. Только на сервере.
 *
 * По умолчанию — именная пригласительная ссылка «Сайт» со счётчиком
 * подписчиков (maxChannelSiteInvite, 21.12). Явно заданная
 * MAX_CHANNEL_LINK по-прежнему переопределяет адрес, кроме случая, когда
 * в ней записан сам публичный адрес канала из реестра: это не переопределение,
 * а повтор значения по умолчанию (так в .env.example), и подвал ведёт по
 * ссылке «Сайт». Посты (adaptNewsChannelLinks) этой ссылкой не меняются.
 */
export function newsChannelForRequest(_headers?: RequestHeaders): NewsChannelLink {
  const override = channelUrl('max');
  const href = override === ORGANIZATION_PROFILES.maxChannel
    ? ORGANIZATION_PROFILES.maxChannelSiteInvite
    : override;
  return { href, label: NEWS_CHANNEL_LABELS.max };
}
