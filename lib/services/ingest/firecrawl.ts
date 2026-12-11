/**
 * lib/services/ingest/firecrawl.ts
 *
 * Обёртка над облаком Firecrawl (`api.firecrawl.dev`, США): адрес страницы
 * уходит туда, обратно приходит её текст в markdown.
 *
 * Решение владельца 06.12 (через Фло, вариант 1):
 * - потребителей два — проверка фактов Scout (`fetchArticleText`,
 *   `lib/agents/scout-digest.ts`) и импорт законов
 *   (`lib/services/ingest/legislation-importer.ts`). Новых мест вызова не
 *   добавлять;
 * - в облако уходит только запрос текста страницы: `POST /v1/scrape` с
 *   `formats: ['markdown']`. Извлечение данных моделью Firecrawl (extract,
 *   agent), обход сайта (crawl, map) и поиск не зовутся;
 * - адреса страниц с персональными данными в облако не уходят (см. `urlRefusal`);
 * - ленты МЧС, KVERT и сейсмики Firecrawl не читают, в цепочке тревог его нет.
 *
 * Исходы (§4.0): текст получен — или один из отказов, у каждого своя строка
 * в логе:
 * - `no_key` — ключа нет, облако не звали;
 * - `refused_url` — адрес не отправлен по правилу ниже;
 * - `cloud_error` — облако не ответило, ответило ошибкой или не тем;
 * - `page_error` — облако прочитало страницу, а сайт ответил ошибкой (404 и т.п.):
 *   текст такой страницы — не текст статьи и не текст закона;
 * - `empty` — облако ответило, а текста на странице нет (короче `MIN_TEXT_CHARS`).
 * В лог идут исход, хост страницы и короткая причина. Ключа в логе нет: он
 * вырезается и из текста ошибки. Полного адреса в логе тоже нет.
 *
 * Сторож — `tests/unit/firecrawl-guard.test.ts`.
 *
 * Env: FIRECRAWL_API_KEY (имя; значение нигде не выводится).
 */

import { isTechnicalHost } from '@/lib/config';
import { PARTNER_SITES } from '@/lib/partner-sites/registry';

/** Единственный адрес облака, который зовёт код Ведара. */
export const FIRECRAWL_SCRAPE_ENDPOINT = 'https://api.firecrawl.dev/v1/scrape';
const TIMEOUT_MS = 30_000;
/** Меньше этого — страница без текста: меню, заглушка, капча. */
export const MIN_TEXT_CHARS = 50;

export interface FirecrawlPage {
  markdown: string;
  metadata: {
    title?: string;
    url?: string;
    statusCode?: number;
  };
}

export type FirecrawlRefusal = 'no_key' | 'refused_url' | 'cloud_error' | 'page_error' | 'empty';

export type FirecrawlResult =
  | { ok: true; page: FirecrawlPage }
  | { ok: false; reason: FirecrawlRefusal; detail: string };

/**
 * Ключ без пробелов и переводов строки по краям: так его и шлёт `fetch`
 * (заголовок обрезается), и так его ищет вырезание в `refuse`. Ключ,
 * вставленный в панель с переводом строки, иначе утёк бы в текст ошибки.
 */
function key(): string | null {
  const v = process.env.FIRECRAWL_API_KEY?.trim();
  return v ? v : null;
}

export function firecrawlAvailable(): boolean {
  return key() !== null;
}

/**
 * Хосты Ведара: страницы кабинетов, заявок и админки — с данными людей, а
 * публичные страницы своего сайта читать через чужое облако незачем.
 * tourhab.ru — прежний домен: он перенаправляет на vedarai.ru тот же путь
 * (`next.config.js`), и личная страница по нему открылась бы так же.
 */
const OWN_HOST_RE = /(^|\.)(vedarai|tourhab)\.ru$/i;

/**
 * Хост, который отдаёт приложение Ведара: vedarai.ru, прежний tourhab.ru,
 * сайт партнёра (`lib/partner-sites/registry.ts`, fishingkam.ru) и
 * технический хост Timeweb (`isTechnicalHost`, *.twc1.net). На каждом
 * открыты те же кабинеты, заявки и поездки по ссылке, что на vedarai.ru.
 */
function isOwnHost(u: URL): boolean {
  // Точка в конце имени (`vedarai.ru.`) — тот же хост для DNS.
  const host = u.hostname.replace(/\.+$/, '').toLowerCase();
  if (OWN_HOST_RE.test(host)) return true;
  // Технический хост судит тот же помощник, что проверка адреса уведомлений,
  // по адресу с уже снятой точкой в конце.
  const bare = new URL(u.href);
  bare.hostname = host;
  if (isTechnicalHost(bare.href)) return true;
  return PARTNER_SITES.some((site) => host === site.host || host.endsWith(`.${site.host}`));
}

/**
 * Слова пути, за которыми у сайтов обычно личное: кабинет, вход, заявка,
 * заказ, оплата, поездка по ссылке, подтверждение, сброс пароля,
 * приглашение. Сравнивается и отрезок целиком, и каждое его слово (слова
 * делит любой знак, кроме буквы и цифры: дефис, пробел, запятая):
 * `/my-trips/…`, `/invite-…`, `/lichnyy-kabinet/`, `/admin%20/` — те же
 * личные страницы. Перечень не полон, поэтому
 * рядом второе правило — отрезок, похожий на ключ доступа (`looksLikeKey`).
 */
const PRIVATE_WORDS = new Set([
  'admin', 'hub', 'cabinet', 'lk', 'account', 'accounts', 'profile', 'login', 'signin',
  'signup', 'register', 'auth', 'oauth', 'logout', 'requests', 'request', 'leads', 'lead',
  'trip', 'trips', 'confirm', 'checkout', 'order', 'orders', 'booking', 'bookings', 'my',
  'dashboard', 'settings', 'user', 'users', 'partner-consent', 'consent', 'invite',
  'invites', 'invitation', 'reset-password', 'reset', 'password', 'verify', 'verification',
  'activate', 'activation', 'unsubscribe', 'token', 'session', 'magic', 'pay', 'payment',
  'payments', 'invoice', 'invoices', 'receipt', 'receipts', 'voucher', 'vouchers', 'ticket',
  'tickets', 'billing', 'cart', 'wallet', 'kabinet', 'lichnyy', 'lichnyj', 'lichnyi',
  'zayavka', 'zayavki', 'zakaz', 'bron', 'bronirovanie', 'vhod', 'oplata',
  'podtverzhdenie', 'sbros', 'parol', 'reservation', 'reservations',
  'кабинет', 'личный', 'заявка', 'заявки', 'заказ', 'заказы', 'бронь', 'бронирование',
  'вход', 'регистрация', 'профиль', 'оплата', 'квитанция', 'сброс', 'пароль',
  'подтверждение', 'приглашение',
]);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Отрезок пути, похожий на ключ доступа: UUID в любом месте отрезка или
 * строка вида base64 — от 16 букв и цифр, с цифрой и со строчной буквой
 * прямо перед заглавной (`QrBV8ysf3-MNVBTSGB675Q`). Страница «по ссылке»
 * несёт такой ключ, как бы она ни называлась.
 *
 * Чего правило не узнаёт (проверка 10.12 с опровержением каждой находки):
 * - хеш из одних строчных букв и цифр: так выглядят открытые номера статей
 *   законов (consultant.ru — 40 знаков, garant.ru — 32) и коммитов;
 * - ключ короче 16 букв и цифр, в том числе когда `-` или `_` оставили
 *   меньше 16 (общие ссылки облачных дисков, часть приглашений в чаты);
 * - ключ без цифры и ключ без строчных букв (заглавные и цифры; UUID с
 *   дефисами узнаётся в любом регистре);
 * - ключ, где строчную и заглавную всегда разделяет знак или цифра.
 * Пути, по которому чужой ключ такого вида дошёл бы до облака, у двух
 * потребителей нет: адреса им приходят из открытых лент и из списка
 * администратора, и ключ в таком адресе уже виден всем.
 *
 * Смену регистра через `-` и `_` правило нарочно не сшивает:
 * `cons_doc_LAW_544706` дал бы 16 букв и цифр и пару `cL`, и импорт законов
 * терял бы каждый документ consultant.ru с номером от 100000. Номер из одних
 * цифр и слаг из слов — тоже не ключ.
 *
 * Ложный отказ: слаг вида `KamchatkaGuide2026Edition` и имена моделей вроде
 * `DeepSeek-R1-Distill-Qwen-32B` правило примет за ключ. Ключ при этом не
 * уходит никуда, но цена у потребителей разная: проверка фактов Scout читает
 * такую страницу напрямую, а импорт законов документ пропускает и пишет в
 * ошибки прогона. Поэтому адреса consultant.ru, garant.ru и pravo.gov.ru
 * держит разрешёнными сторож.
 */
function looksLikeKey(segment: string): boolean {
  if (UUID_RE.test(segment)) return true;
  const alnum = segment.replace(/[^A-Za-z0-9]/g, '');
  return alnum.length >= 16 && /[0-9]/.test(alnum) && /[a-z][A-Z]/.test(segment);
}

/**
 * Почему адрес нельзя отправить в облако; `null` — можно.
 *
 * Не уходит адрес не http(s), с логином или паролем внутри, с параметрами
 * запроса (`?…` — там живут токены, ключи заявок и телефоны), адрес сайта
 * Ведара (прежнего домена tourhab.ru и сайтов партнёров, которые отдаёт
 * приложение Ведара, и технического хоста Timeweb), адрес с битой
 * %-последовательностью в пути, адрес с параметрами пути (`;…`), с
 * закодированными `?`, `#`, `=`, `&` и с дважды закодированным путём, адрес, путь
 * которого похож на кабинет, вход, заявку, заказ или оплату, и адрес с
 * отрезком, похожим на ключ доступа. Якорь (`#…`) в облако не идёт — его
 * отрезает `cleanUrl`.
 *
 * Правило судит поданный адрес. На перенаправления облако идёт само:
 * страница, которая отвечает переходом на чужой личный адрес, этим правилом
 * не узнаётся, и проверка после ответа облака этого уже не отменила бы.
 */
export function urlRefusal(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return 'адрес не разобран';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'не http(s)';
  if (u.username || u.password) return 'логин или пароль в адресе';
  const beforeHash = raw.trim().split('#')[0];
  if (u.search !== '' || beforeHash.includes('?')) return 'параметры запроса в адресе';
  if (isOwnHost(u)) return 'адрес сайта Ведара';
  // Каждый отрезок раскодируется отдельно: `%61dmin` — это `/admin`, а
  // `%2F` внутри отрезка — ещё один разделитель. Отрезок, который не
  // раскодировать (битая %-последовательность), — отказ: судить его нечем,
  // а сайт за ним может раскодировать его по-своему.
  const decoded: string[] = [];
  for (const part of u.pathname.split('/').filter(Boolean)) {
    let seg: string;
    try {
      seg = decodeURIComponent(part);
    } catch {
      return 'битая %-последовательность в пути';
    }
    // Ключ base64 с `/` внутри приходит одним отрезком (`%2F`): поделенный по
    // нему, он распадается на два коротких куска, и ни один ключом не выглядит.
    // Поэтому раскодированный отрезок целиком сверяется с ключом до деления, и
    // сам слэш при этом вынут: у ключа `…bbbb/CCCC…` смена регистра стоит на
    // слэше, и с ним строчная буква не стоит прямо перед заглавной. Год и слаг
    // с заглавной через `%2F` (`2026%2FKamchatkaGuide`) правило примет за
    // ключ — как и `KamchatkaGuide2026` одним отрезком (ложный отказ, его цена
    // — в докстроке `looksLikeKey`).
    if (/[/\\]/.test(seg) && looksLikeKey(seg.replace(/[/\\]/g, ''))) return 'в пути отрезок, похожий на ключ доступа';
    decoded.push(...seg.split(/[/\\]/).filter(Boolean));
  }
  for (const seg of decoded) {
    // `;…` — параметры пути (`;jsessionid=…` и другие ключи сессии): облако
    // получило бы их целиком, а судить их нечем — как и `?`.
    if (seg.includes(';')) return 'параметры пути (;…) в адресе';
    // `?`, `#`, `=` и `&`, пришедшие закодированными (`%3F…`), — тот же запрос
    // или якорь: сайт за адресом может прочесть их как параметры, и токен из
    // них ушёл бы в облако в пути.
    if (/[?#=&]/.test(seg)) return 'параметры запроса в пути (закодированные ?, #, =, &)';
    // `%xx` после раскодирования — адрес закодирован дважды: сайт раскодирует
    // его ещё раз, а судить второй слой нечем.
    if (/%[0-9a-f]{2}/i.test(seg)) return 'адрес закодирован дважды';
    // Отрезок сравнивается и без расширения файла: `/login.php` — тот же вход.
    const whole = seg.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    const lower = seg.toLowerCase();
    // Слова — всё между знаками, которые не буква и не цифра: пробел (`%20`),
    // запятая, скобка делят слова так же, как дефис.
    const words = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const hit = [whole.toLowerCase(), ...words].find((w) => PRIVATE_WORDS.has(w));
    // В причину идёт слово из перечня, а не отрезок: ключ из адреса в лог не пишется.
    if (hit) return `путь похож на личную страницу («${hit}»)`;
    if (looksLikeKey(whole)) return 'в пути отрезок, похожий на ключ доступа';
  }
  return null;
}

/** Адрес, который уходит в облако: без якоря. Звать только после `urlRefusal`. */
function cleanUrl(raw: string): string {
  const u = new URL(raw.trim());
  return `${u.protocol}//${u.host}${u.pathname}`;
}

function hostOf(raw: string): string {
  try {
    return new URL(raw.trim()).hostname || 'адрес не разобран';
  } catch {
    return 'адрес не разобран';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Ответ облака → страница; `null` — ответ не того вида. */
function readPage(json: unknown): FirecrawlPage | null {
  if (!isRecord(json) || json.success !== true || !isRecord(json.data)) return null;
  const data = json.data;
  const markdown = typeof data.markdown === 'string' ? data.markdown : '';
  const meta = isRecord(data.metadata) ? data.metadata : {};
  return {
    markdown,
    metadata: {
      title: typeof meta.title === 'string' ? meta.title : undefined,
      url: typeof meta.url === 'string' ? meta.url : undefined,
      statusCode: typeof meta.statusCode === 'number' ? meta.statusCode : undefined,
    },
  };
}

function refuse(reason: FirecrawlRefusal, url: string, detail: string, apiKey: string | null): FirecrawlResult {
  const safe = (apiKey ? detail.split(apiKey).join('[ключ]') : detail).slice(0, 200);
  const line = `[firecrawl] ${reason}: ${hostOf(url)} — ${safe}`;
  if (reason === 'cloud_error') console.error(line);
  else console.warn(line);
  return { ok: false, reason, detail: safe };
}

/** Текст одной страницы через облако. Не бросает: всякий исход — значение. */
export async function firecrawlScrape(url: string): Promise<FirecrawlResult> {
  const apiKey = key();
  if (!apiKey) return refuse('no_key', url, 'FIRECRAWL_API_KEY не задан, облако не звали', null);

  const why = urlRefusal(url);
  if (why) return refuse('refused_url', url, why, apiKey);

  let res: Response;
  try {
    res = await fetch(FIRECRAWL_SCRAPE_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: cleanUrl(url),
        formats: ['markdown'],
        onlyMainContent: true,
        waitFor: 1000,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : 'Error';
    const message = err instanceof Error ? err.message : String(err);
    return refuse('cloud_error', url, `запрос не прошёл: ${name}: ${message}`, apiKey);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return refuse('cloud_error', url, `HTTP ${res.status}, ответ не JSON: ${message}`, apiKey);
  }

  if (!res.ok) {
    const said = isRecord(json) && typeof json.error === 'string' ? `: ${json.error}` : '';
    return refuse('cloud_error', url, `HTTP ${res.status}${said}`, apiKey);
  }

  const page = readPage(json);
  if (!page) {
    const said = isRecord(json) && typeof json.error === 'string' ? `: ${json.error}` : '';
    return refuse('cloud_error', url, `ответ без страницы (success не true)${said}`, apiKey);
  }

  const status = page.metadata.statusCode;
  if (typeof status === 'number' && status >= 400) {
    return refuse('page_error', url, `сайт ответил HTTP ${status}`, apiKey);
  }

  if (page.markdown.trim().length < MIN_TEXT_CHARS) {
    return refuse('empty', url, `текста ${page.markdown.trim().length} знаков, меньше ${MIN_TEXT_CHARS}`, apiKey);
  }

  return { ok: true, page };
}
