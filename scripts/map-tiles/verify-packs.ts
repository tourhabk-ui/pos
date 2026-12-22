/**
 * scripts/map-tiles/verify-packs.ts — читается ли то, что лежит в хранилище.
 *
 * ── Почему это появилось ──────────────────────────────────────────────────
 *
 * Скрин владельца 02.09 из поля: «Своя карта не отрисовалась: Expected ','
 * or ']' after array element in JSON at position 387966 (line 1 column
 * 387967)». Позиция ошибки совпадает с КОНЦОМ строки — так JSON.parse
 * говорит про оборванный текст, а не про испорченную середину. То есть
 * какой-то из файлов пакета доехал до телефона неполным.
 *
 * Проверить это из контейнера нельзя: адрес бакета и ключи живут в секретах
 * репозитория, наружу из контейнера ход закрыт прокси. Значит место проверки
 * — раннер, там же, где пакет собирается и заливается (§8, «где что
 * исполняется»).
 *
 * ── Три исхода, не два (§4.0) ─────────────────────────────────────────────
 *
 * У каждого файла ровно один вердикт, и «не смог проверить» не равен
 * «хорошо»:
 *
 *   ok           — HTTP 200, тело целиком, JSON разобрался;
 *   truncated    — байт пришло меньше, чем обещал Content-Length;
 *   bad_json     — тело целое, но не разбирается (позиция и кусок текста);
 *   http         — код 4xx (403 бакета, 404 несобранного файла): ответ о файле;
 *   unreachable  — запрос не состоялся вовсе (сеть, DNS, TLS) либо хранилище
 *                  ответило 5xx (05.09: серия 502 на целых файлах).
 *
 * Последний — это и есть «не знаю»: он не доказывает ни исправности файла,
 * ни его порчи, и потому не зелёный, но и не приговор пакету.
 *
 * ── Что проверяется ───────────────────────────────────────────────────────
 *
 * Список ключей берётся ИЗ РЕЕСТРОВ (`BUILT_PACK_REGIONS`, `OSM_BUILT_REGIONS`,
 * `OSM_LAYERS`, `BUILT_GRID_CELLS`, `OVERVIEW_BUILT`, `packKey`/`osmKey`/
 * `vectorKey`), а не выписывается здесь второй раз: свой список разошёлся бы
 * с тем, что просит карта, и проверял бы не то.
 *
 * 04.09: до этой правки список ограничивался `BUILT_PACK_REGIONS` — десятью
 * именованными районами. Клетки сетки «вся Камчатка» (`BUILT_GRID_CELLS`,
 * тем же конвейером — рельеф, горизонтали, семь слоёв OSM, вектор) и
 * обзорный ярус края собирались и обещались отдельными реестрами, но эта
 * проверка их не видела вовсе: отчёт о хранилище был неполным, а не пустым,
 * и «всё цело» на деле означало «цело то немногое, что мы посмотрели». Скрин
 * владельца из поля (cell-53n158e.terrain.pmtiles, Failed to fetch) пришёл
 * бы по клетке, для которой этот сторож ни разу не заглянул в бакет.
 *
 * GeoJSON качается ЦЕЛИКОМ — иначе про обрыв в конце файла ничего не узнать.
 * Рельеф (PMTiles) читается первыми килобайтами Range-запросом: так его
 * читает и клиент, а качать 190 МБ ради заголовка незачем.
 *
 * Запуск:
 *   MAP_PACK_BASE_URL=https://s3.example.ru/bucket npx tsx scripts/map-tiles/verify-packs.ts
 *   (или S3_ENDPOINT + S3_BUCKET — база собирается той же формулой, что в
 *   lib/storage/s3.ts)
 */

import {
  BUILT_PACK_REGIONS, OSM_BUILT_REGIONS, OSM_LAYERS, BUILT_GRID_CELLS, OVERVIEW_BUILT,
  PLACES_BUILT, packKey, osmKey, vectorKey, placesKey, MANIFEST_BUILT, manifestKey,
  OVERVIEW_OCEAN_BUILT, oceanKey, PACK_GLYPHS, glyphKey,
} from '@/lib/map/pack-source';
import { OVERVIEW_ID } from '@/lib/geo/regions';

export type PackVerdict = 'ok' | 'truncated' | 'bad_json' | 'http' | 'unreachable';

export interface PackCheck {
  key: string;
  verdict: PackVerdict;
  /** Что именно случилось — словами, для человека и для сводки прогона. */
  detail: string;
  /** Сколько байт реально прочитано. null — тело не читалось (Range) или не пришло. */
  bytes: number | null;
}

/** json — GeoJSON целиком; archive — заголовок PMTiles по Range; binary — PBF глифов целиком. */
export type PackFileKind = 'json' | 'archive' | 'binary';

/** Ключи всех файлов, которые карта просит у хранилища. Порядок — глифы, затем районами. */
export function packKeysToVerify(): Array<{ key: string; kind: PackFileKind }> {
  const out: Array<{ key: string; kind: PackFileKind }> = [];
  // Глифы подписей (05.09): один набор на все пакеты. До этого дня их не
  // проверял никто, и два недостающих диапазона нашлись только снимками.
  if (PACK_GLYPHS.ready) {
    for (const range of PACK_GLYPHS.ranges) out.push({ key: glyphKey(PACK_GLYPHS.fontstack, range), kind: 'binary' });
  }
  for (const region of BUILT_PACK_REGIONS) {
    out.push({ key: packKey(region, 'terrain'), kind: 'archive' });
    out.push({ key: packKey(region, 'contours'), kind: 'json' });
    if (!OSM_BUILT_REGIONS.includes(region)) continue;
    for (const layer of OSM_LAYERS) out.push({ key: osmKey(region, layer), kind: 'json' });
  }
  // Клетка сетки собирается всем конвейером сразу (resolvePackSource,
  // lib/map/pack-source.ts) — одно обещание, четыре рода файлов.
  for (const cell of BUILT_GRID_CELLS) {
    out.push({ key: packKey(cell, 'terrain'), kind: 'archive' });
    out.push({ key: packKey(cell, 'contours'), kind: 'json' });
    for (const layer of OSM_LAYERS) out.push({ key: osmKey(cell, layer), kind: 'json' });
    out.push({ key: vectorKey(cell), kind: 'archive' });
  }
  // Обзорный ярус — только рельеф и (пустые) горизонтали, без OSM и вектора
  // по замыслу (resolvePackSource).
  if (OVERVIEW_BUILT) {
    out.push({ key: packKey(OVERVIEW_ID, 'terrain'), kind: 'archive' });
    out.push({ key: packKey(OVERVIEW_ID, 'contours'), kind: 'json' });
    // Океан поверх гипсометрии (05.09) — только у обзора.
    if (OVERVIEW_OCEAN_BUILT) out.push({ key: oceanKey(OVERVIEW_ID), kind: 'json' });
  }
  // Места платформы (05.09) — свой слой, не OSM: свой реестр и свой ключ.
  for (const region of PLACES_BUILT) {
    out.push({ key: placesKey(region), kind: 'json' });
  }
  // Паспорт пакета (05.09) — по нему карта говорит, чего в OSM нет.
  for (const region of MANIFEST_BUILT) {
    out.push({ key: manifestKey(region), kind: 'json' });
  }
  return out;
}

/**
 * Разбор JSON с указанием места. Возвращает `null`, если всё хорошо, иначе —
 * позицию и кусок текста вокруг неё: по одному тексту исключения нельзя
 * отличить обрыв (позиция = конец строки) от порчи в середине.
 */
export function jsonFailure(text: string): { detail: string } | null {
  try {
    JSON.parse(text);
    return null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const at = /position (\d+)/.exec(message);
    if (!at) return { detail: message.slice(0, 200) };
    const pos = Number(at[1]);
    const tail = pos >= text.length - 1
      ? ' — это КОНЕЦ текста: тело оборвано, а не испорчено'
      : ` — рядом: ${JSON.stringify(text.slice(Math.max(0, pos - 40), pos + 40))}`;
    return { detail: `${message.slice(0, 160)} (длина текста ${text.length})${tail}` };
  }
}

/**
 * Код не 2xx — два разных исхода (§4.0). 4xx — ответ О ФАЙЛЕ: его нет (404)
 * или не дают (403), это «испорчено/не отдан». 5xx — хранилище НЕ ОТВЕТИЛО:
 * прогон 11 (05.09) дал 30 подряд HTTP 502 на cell-60n169e/60n170e, файлы
 * которых часом раньше были целы и в следующем прогоне целы снова. Это
 * «не смог проверить», а не порча — и красным, но своим словом.
 */
function httpVerdict(key: string, status: number): PackCheck {
  if (status >= 500) {
    return { key, verdict: 'unreachable', detail: `HTTP ${status} — хранилище не ответило`, bytes: null };
  }
  return { key, verdict: 'http', detail: `HTTP ${status}`, bytes: null };
}

async function checkJson(url: string, key: string, fetchImpl: typeof fetch): Promise<PackCheck> {
  let res: Response;
  try {
    res = await fetchImpl(url, { cache: 'no-store' });
  } catch (err) {
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'unreachable', detail: name.slice(0, 160), bytes: null };
  }
  if (res.status !== 200) return httpVerdict(key, res.status);
  const declared = Number(res.headers.get('content-length') ?? '0') || null;
  let buf: ArrayBuffer;
  try {
    buf = await res.arrayBuffer();
  } catch (err) {
    // Обрыв ПОСЛЕ заголовков — ровно то, что искали: тело не доехало.
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'truncated', detail: `тело оборвалось: ${name.slice(0, 120)}`, bytes: null };
  }
  const bytes = buf.byteLength;
  if (declared !== null && bytes !== declared) {
    return {
      key, verdict: 'truncated', bytes,
      detail: `Content-Length ${declared}, пришло ${bytes} (${declared - bytes} байт не доехало)`,
    };
  }
  const bad = jsonFailure(new TextDecoder().decode(buf));
  if (bad) return { key, verdict: 'bad_json', detail: bad.detail, bytes };
  return { key, verdict: 'ok', detail: `${(bytes / 1024 / 1024).toFixed(2)} МБ, JSON разобран`, bytes };
}

/** Заголовок архива — тот же первый запрос, что делает читатель PMTiles. */
async function checkArchive(url: string, key: string, fetchImpl: typeof fetch): Promise<PackCheck> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { range: 'bytes=0-16383' }, cache: 'no-store' });
  } catch (err) {
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'unreachable', detail: name.slice(0, 160), bytes: null };
  }
  if (res.status !== 206 && res.status !== 200) return httpVerdict(key, res.status);
  let head: Uint8Array;
  try {
    head = new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    // Читались только первые 16 КБ: их обрыв говорит о связи, а не о файле.
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'unreachable', detail: `заголовок не дочитан: ${name.slice(0, 120)}`, bytes: null };
  }
  const magic = new TextDecoder().decode(head.slice(0, 7));
  if (magic !== 'PMTiles') {
    // Не JSON, но беда того же рода: файл на месте и не является собой.
    return { key, verdict: 'bad_json', detail: `заголовок не PMTiles: ${JSON.stringify(magic)}`, bytes: head.length };
  }
  return { key, verdict: 'ok', detail: `HTTP ${res.status}, заголовок PMTiles на месте`, bytes: head.length };
}

/** Двоичный файл целиком (глифы PBF): код, полнота по Content-Length, непустое тело. */
async function checkBinary(url: string, key: string, fetchImpl: typeof fetch): Promise<PackCheck> {
  let res: Response;
  try {
    res = await fetchImpl(url, { cache: 'no-store' });
  } catch (err) {
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'unreachable', detail: name.slice(0, 160), bytes: null };
  }
  if (res.status !== 200) return httpVerdict(key, res.status);
  const declared = Number(res.headers.get('content-length') ?? '0') || null;
  let buf: ArrayBuffer;
  try {
    buf = await res.arrayBuffer();
  } catch (err) {
    const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { key, verdict: 'truncated', detail: `тело оборвалось: ${name.slice(0, 120)}`, bytes: null };
  }
  const bytes = buf.byteLength;
  if (declared !== null && bytes !== declared) {
    return { key, verdict: 'truncated', bytes, detail: `Content-Length ${declared}, пришло ${bytes}` };
  }
  if (bytes < 1000) return { key, verdict: 'bad_json', detail: `файл подозрительно мал: ${bytes} байт`, bytes };
  return { key, verdict: 'ok', detail: `${(bytes / 1024).toFixed(0)} КБ`, bytes };
}

/**
 * Адрес файла по ключу. Собирается `new URL`, а не склейкой строк с
 * подрезкой хвостовых слэшей: разбор адреса — работа платформы, и свой
 * разбор здесь означал бы свои же краевые случаи (двойной слэш, база с
 * путём, база без схемы).
 */
export function packUrl(baseUrl: string, key: string): string {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') {
    throw new Error(`Адрес хранилища должен быть http(s), получено: ${base.protocol}`);
  }
  return new URL(key, base).toString();
}

async function checkFile(
  baseUrl: string,
  { key, kind }: ReturnType<typeof packKeysToVerify>[number],
  fetchImpl: typeof fetch,
): Promise<PackCheck> {
  const url = packUrl(baseUrl, key);
  if (kind === 'json') return checkJson(url, key, fetchImpl);
  if (kind === 'binary') return checkBinary(url, key, fetchImpl);
  return checkArchive(url, key, fetchImpl);
}

export async function verifyPacks(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PackCheck[]> {
  const out: PackCheck[] = [];
  for (const file of packKeysToVerify()) out.push(await checkFile(baseUrl, file, fetchImpl));
  return out;
}

/** Паузы перед повторными попытками. */
export const RETRY_PAUSES_MS = [15_000, 60_000] as const;

/**
 * Проверка с повтором для файлов, до которых не дозвонились.
 *
 * Прогоны 14.12 и 21.12 были красными из-за обрыва связи на одном и трёх
 * файлах (#4453); ни одного испорченного не было. Повторяется
 * только «не смог проверить»: приговор файлу (оборван, не читается, не отдан)
 * повтор не смягчает. Не ответил и после повторов — остаётся «не смог» (§4.0).
 */
export async function verifyPacksWithRetry(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = ms => new Promise(resolve => { setTimeout(resolve, ms); }),
): Promise<PackCheck[]> {
  const checks = await verifyPacks(baseUrl, fetchImpl);
  const files = packKeysToVerify();
  for (const ms of RETRY_PAUSES_MS) {
    if (!checks.some(c => c.verdict === 'unreachable')) break;
    await pause(ms);
    for (const [i, file] of files.entries()) {
      if (checks[i]?.verdict === 'unreachable') checks[i] = await checkFile(baseUrl, file, fetchImpl);
    }
  }
  return checks;
}

const VERDICT_LABEL: Record<PackVerdict, string> = {
  ok: 'цел',
  truncated: 'ОБОРВАН',
  bad_json: 'НЕ ЧИТАЕТСЯ',
  http: 'НЕ ОТДАН',
  unreachable: 'не смог проверить',
};

async function main(): Promise<number> {
  const base = process.env.MAP_PACK_BASE_URL
    || (process.env.S3_BUCKET
      ? `${process.env.S3_ENDPOINT || 'https://s3.twcstorage.ru'}/${process.env.S3_BUCKET}`
      : '');
  if (!base) {
    console.error('Не задан адрес хранилища: нужен MAP_PACK_BASE_URL либо S3_BUCKET (+ S3_ENDPOINT).');
    return 2;
  }

  const checks = await verifyPacksWithRetry(base);
  for (const c of checks) {
    const label = VERDICT_LABEL[c.verdict];
    console.log(`${c.verdict === 'ok' ? ' ' : '!'} ${c.key}: ${label} — ${c.detail}`);
  }

  const broken = checks.filter(c => c.verdict === 'truncated' || c.verdict === 'bad_json' || c.verdict === 'http');
  const unknown = checks.filter(c => c.verdict === 'unreachable');

  // Сводку прогона пишет сам workflow, перенаправляя этот вывод: скрипт
  // ничего не знает про GitHub и никуда не пишет по чужому пути.
  console.log('');
  console.log(`проверено ${checks.length}, испорчено ${broken.length}, не смогли проверить ${unknown.length}`);
  if (broken.length > 0) return 1;
  // «Не смог проверить» — не успех: зелёный прогон здесь означал бы, что
  // пакеты в порядке, а мы этого не знаем (§4.0).
  if (unknown.length > 0) return 3;
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('verify-packs.ts')) {
  main().then(code => process.exit(code)).catch(err => {
    console.error('Проверка не состоялась:', err);
    process.exit(2);
  });
}
