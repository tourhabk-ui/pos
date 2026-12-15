
/**
 * Фиды Суточно.ру (Travelpayouts): потоковый разбор и отбор Камчатки.
 *
 * ── Зачем ────────────────────────────────────────────────────────────────
 *
 * Жильё для планера и мест размещения: бесплатные XML-фиды Суточно.ру
 *   - фид объектов  https://static.sutochno.ru/doc/files/xml/yrl_searchapp.xml (~2,5 ГБ, YRL)
 *   - фид отелей    https://static.sutochno.ru/doc/files/xml/hotels.xml       (~0,9 ГБ)
 * Скачивает и разбирает их раннер GitHub Actions (cron-sutochno-lodging.yml),
 * а не прод-сервер: файлы велики для контейнера Timeweb. На прод приходит уже
 * маленький JSON по Камчатке.
 *
 * ── Персональные данные ──────────────────────────────────────────────────
 *
 * В фиде объектов у каждой записи есть <sales-agent> — имя арендодателя и
 * agency-id. Этот блок НЕ читается вовсе: из записи берутся только поля из
 * белого списка ниже. Описания и названия дополнительно чистятся от
 * телефонов и адресов почты (scrubPersonalData).
 *
 * ── Цена ─────────────────────────────────────────────────────────────────
 *
 * Цена за сутки при заезде «завтра» от даты сборки фида (документация
 * Суточно), без сборов и сезонных скидок. Хранится вместе с датой фида.
 */

export type SutochnoSource = 'objects' | 'hotels';

export interface SutochnoRoom {
  code: string;
  type: string | null;
  name: string | null;
  price_per_night: number | null;
  max_guests: number | null;
  url: string;
}

export interface SutochnoLodging {
  source: SutochnoSource;
  external_id: string;
  kind: string | null;
  title: string | null;
  stars: number | null;
  town: string;
  feed_city: string | null;
  region: string | null;
  address: string | null;
  lat: number;
  lng: number;
  price_per_night: number | null;
  currency: string;
  rooms_count: number | null;
  max_guests: number | null;
  area_m2: number | null;
  booking_now: boolean | null;
  photos: string[];
  photos_count: number;
  description: string | null;
  url: string;
  rooms?: SutochnoRoom[];
}

// ── XML helpers ───────────────────────────────────────────────────────────

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED[e] ?? m;
  });
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function clean(s: string): string {
  return decodeXml(stripCdata(s)).replace(/\s+/g, ' ').trim();
}

/** Текст первого элемента <tag> внутри xml. */
export function tagText(xml: string, tag: string): string | null {
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?(/>|>([\\s\\S]*?)</' + tag + '>)');
  const m = re.exec(xml);
  if (!m || m[1] === '/>') return null;
  const t = clean(m[2] ?? '');
  return t === '' ? null : t;
}

function tagTexts(xml: string, tag: string): string[] {
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'g');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const t = clean(m[1]);
    if (t) out.push(t);
  }
  return out;
}

function num(s: string | null | undefined): number | null {
  if (s == null) return null;
  const t = String(s).trim().replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Телефоны и почта из свободного текста — вон. */
export function scrubPersonalData(text: string | null): string | null {
  if (!text) return text;
  const out = text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '')
    .replace(/(?:\+7|\b8|\b7)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}\b/g, '')
    .replace(/\b9\d{2}[\s\-]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}\b/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return out === '' ? null : out;
}

const PHOTO_HOSTS = ['i.sutochno.ru', 'static.sutochno.ru'];

function cleanPhotos(urls: string[], limit = 10): string[] {
  const out: string[] = [];
  for (const u of urls) {
    try {
      const p = new URL(u);
      if (p.protocol === 'https:' && PHOTO_HOSTS.includes(p.hostname) && !out.includes(u)) out.push(u);
    } catch { /* мусор пропускаем */ }
    if (out.length >= limit) break;
  }
  return out;
}

// ── Камчатка ──────────────────────────────────────────────────────────────

export const KAMCHATKA_BOX = { latMin: 50.5, latMax: 61.5, lngMin: 155, lngMax: 170 };

export function inKamchatkaBox(lat: number | null, lng: number | null): boolean {
  if (lat == null || lng == null) return false;
  const l = lng < 0 ? lng + 360 : lng;
  return lat >= KAMCHATKA_BOX.latMin && lat <= KAMCHATKA_BOX.latMax && l >= KAMCHATKA_BOX.lngMin && l <= KAMCHATKA_BOX.lngMax;
}

const TOWNS: Record<string, [number, number]> = {
  'Петропавловск-Камчатский': [53.037, 158.650],
  'Моховая': [53.100, 158.600],
  'Елизово': [53.187, 158.380],
  'Паратунка': [52.962, 158.255],
  'Термальный': [52.935, 158.215],
  'Вилючинск': [52.930, 158.405],
  'Эссо': [55.927, 158.705],
  'Мильково': [54.695, 158.620],
  'Усть-Камчатск': [56.228, 162.480],
  'Ключи': [56.315, 160.845],
  'Козыревск': [56.050, 159.870],
  'Пионерский': [53.085, 158.535],
  'Вулканный': [53.095, 158.345],
  'Раздольный': [53.135, 158.330],
  'Коряки': [53.275, 158.215],
  'Начики': [53.110, 157.740],
  'Сокоч': [53.240, 157.790],
  'Озерновский': [51.490, 156.510],
  'Усть-Большерецк': [52.825, 156.280],
  'Соболево': [54.300, 155.950],
  'Палана': [59.085, 159.950],
  'Тиличики': [60.430, 166.060],
  'Оссора': [59.250, 163.070],
  'Анавгай': [56.060, 158.960],
  'Северо-Курильск': [50.672, 156.120],
  'Рыбачий': [52.915, 158.530],
};

export function distanceKm(a: number, b: number, c: number, d: number): number {
  const R = 6371;
  const p1 = (a * Math.PI) / 180, p2 = (c * Math.PI) / 180;
  const dp = p2 - p1, dl = ((d - b) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Населённый пункт. Поле города в фиде ненадёжно: Эссо и Паратунка часто
 * записаны как «Петропавловск-Камчатский». Поэтому сначала явные названия
 * сёл в адресе, затем ближайший населённый пункт по координатам.
 */
export function townOf(feedCity: string | null, address: string | null, lat: number, lng: number): string {
  const a = (address ?? '').toLowerCase();
  if (feedCity === 'Северо-Курильск') return 'Северо-Курильск';
  if (/эссо\s+село|село\s+эссо/.test(a)) return 'Эссо';
  if (/паратунка/.test(a)) return 'Паратунка';
  if (/природный парк/.test(a) && /ключевск/.test(a)) return 'Толбачик';
  if (/перевал вилючинский/.test(a)) return 'Вилючинский перевал';
  let best = '';
  let bestD = Infinity;
  for (const [name, [tlat, tlng]] of Object.entries(TOWNS)) {
    const d = distanceKm(lat, lng, tlat, tlng);
    if (d < bestD) { bestD = d; best = name; }
  }
  if (best === 'Моховая') return 'Петропавловск-Камчатский';
  if (best === 'Термальный') return 'Паратунка';
  return best;
}

// ── Записи ────────────────────────────────────────────────────────────────

const MAX_DESCRIPTION = 1000;

/** Одна запись <offer> фида объектов. null — не Камчатка или нет координат/id. */
export function parseObjectOffer(xml: string): SutochnoLodging | null {
  const id = /<offer\b[^>]*\binternal-id="([^"]+)"/.exec(xml)?.[1];
  if (!id || !/^\d+$/.test(id)) return null;
  const locM = /<location>([\s\S]*?)<\/location>/.exec(xml);
  const loc = locM ? locM[1] : '';
  const region = tagText(loc, 'region');
  const city = tagText(loc, 'locality-name');
  const lat = num(tagText(loc, 'latitude'));
  const lng = num(tagText(loc, 'longitude'));
  if (lat == null || lng == null) return null;
  const kam = (region ?? '').toLowerCase().includes('камчат') || inKamchatkaBox(lat, lng);
  if (!kam || lat < 49 || lat > 62 || !inKamchatkaBox(lat, lng)) return null;

  const priceM = /<price>([\s\S]*?)<\/price>/.exec(xml);
  const price = priceM ? num(tagText(priceM[1], 'value')) : null;
  const currency = (priceM ? tagText(priceM[1], 'currency') : null) ?? 'RUB';
  const images = tagTexts(xml, 'image');

  let title: string | null = null;
  const titleM = /<param\s+name="title"\s*>([\s\S]*?)<\/param>/.exec(xml);
  if (titleM) title = clean(titleM[1]) || null;

  const address = tagText(loc, 'address');
  const booking = tagText(xml, 'booking_now');
  const areaM = /<area>([\s\S]*?)<\/area>/.exec(xml);

  return {
    source: 'objects',
    external_id: id,
    kind: tagText(xml, 'category'),
    title: scrubPersonalData(title),
    stars: null,
    town: townOf(city, address, lat, lng),
    feed_city: city,
    region,
    address,
    lat,
    lng,
    price_per_night: price != null && price > 0 ? Math.round(price * 100) / 100 : null,
    currency,
    rooms_count: num(tagText(xml, 'rooms')),
    max_guests: null,
    area_m2: areaM ? num(tagText(areaM[1], 'value')) : null,
    booking_now: booking == null ? null : booking === '1',
    photos: cleanPhotos(images),
    photos_count: images.length,
    description: scrubPersonalData(tagText(xml, 'description'))?.slice(0, MAX_DESCRIPTION) ?? null,
    url: 'https://sutochno.ru/front/searchapp/detail/' + id,
  };
}

/** Один отель <hotel id> фида отелей. */
export function parseHotel(xml: string): SutochnoLodging | null {
  const id = /<hotel\b[^>]*\bid="([^"]+)"/.exec(xml)?.[1];
  if (!id || !/^\d+$/.test(id)) return null;
  const locM = /<location>([\s\S]*?)<\/location>/.exec(xml);
  const loc = locM ? locM[1] : '';
  const city = tagText(loc, 'city');
  const address = tagText(loc, 'address');
  const lat = num(tagText(loc, 'latitude'));
  const lng = num(tagText(loc, 'longitude'));
  if (lat == null || lng == null) return null;
  if (!inKamchatkaBox(lat, lng)) return null;

  const roomsStart = xml.search(/<rooms>/);
  const roomsXml = roomsStart >= 0 ? xml.slice(roomsStart) : '';
  const rooms: SutochnoRoom[] = [];
  const roomRe = /<room\b([^>]*)>([\s\S]*?)<\/room>/g;
  let rm: RegExpExecArray | null;
  while ((rm = roomRe.exec(roomsXml))) {
    const code = /\bcode="([^"]+)"/.exec(rm[1])?.[1];
    if (!code || !/^\d+$/.test(code)) continue;
    const body = rm[2];
    const priceM = /<price\b([^>]*)>([\s\S]*?)<\/price>/.exec(body);
    const cur = priceM ? /\bcurrencyId="(\d+)"/.exec(priceM[1])?.[1] : undefined;
    const p = priceM && (cur == null || cur === '1') ? num(clean(priceM[2])) : null;
    rooms.push({
      code,
      type: decodeXml(/\btype="([^"]*)"/.exec(rm[1])?.[1] ?? '').trim() || null,
      name: scrubPersonalData(tagText(body, 'name')),
      price_per_night: p != null && p > 0 ? p : null,
      max_guests: num(tagText(body, 'max_guests')),
      url: 'https://sutochno.ru/front/searchapp/detail/' + code,
    });
  }

  // Фото отеля — блок <photos> до <location>; фото номеров не берём.
  const beforeLoc = xml.split(/<location>/)[0];
  const photos = tagTexts(beforeLoc, 'photo');
  const prices = rooms.map((r) => r.price_per_night).filter((p): p is number => p != null);
  const guests = rooms.map((r) => r.max_guests).filter((g): g is number => g != null);
  const starsRaw = num(tagText(xml, 'stars'));

  return {
    source: 'hotels',
    external_id: id,
    kind: tagText(xml, 'type'),
    title: scrubPersonalData(tagText(xml, 'name')),
    stars: starsRaw != null && starsRaw >= 0 ? starsRaw : null,
    town: townOf(city, address, lat, lng),
    feed_city: city,
    region: null,
    address,
    lat,
    lng,
    price_per_night: prices.length ? Math.min(...prices) : null,
    currency: 'RUB',
    rooms_count: rooms.length,
    max_guests: guests.length ? Math.max(...guests) : null,
    area_m2: null,
    booking_now: null,
    photos: cleanPhotos(photos),
    photos_count: photos.length,
    description: scrubPersonalData(tagText(beforeLoc, 'description'))?.slice(0, MAX_DESCRIPTION) ?? null,
    url: 'https://sutochno.ru/front/searchapp/hotels/' + id,
    rooms,
  };
}

// ── Поток ─────────────────────────────────────────────────────────────────

/**
 * Режет поток XML на записи верхнего уровня (<offer>…</offer> или
 * <hotel …>…</hotel>) и следит за признаками полноты файла.
 */
export class FeedRecordSplitter {
  private buf = '';
  private tail = '';
  rows = 0;
  closedRoot = false;
  generationDate: string | null = null;
  declaredCount: number | null = null;

  constructor(private readonly kind: SutochnoSource) {}

  private get open(): RegExp {
    return this.kind === 'objects' ? /<offer\b/ : /<hotel\b/;
  }
  private get close(): string {
    return this.kind === 'objects' ? '</offer>' : '</hotel>';
  }
  private get rootClose(): string {
    return this.kind === 'objects' ? '</realty-feed>' : '</hotels-feed>';
  }

  private inspect(s: string) {
    if (s.includes(this.rootClose)) this.closedRoot = true;
    if (this.generationDate == null) {
      const g = /<generation-date>([^<]+)<\/generation-date>/.exec(s);
      if (g) this.generationDate = g[1].trim();
    }
    const c = /<!--\s*Count:\s*(\d+)/.exec(s);
    if (c) this.declaredCount = Number(c[1]);
  }

  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    const keep = 200;
    for (;;) {
      const om = this.open.exec(this.buf);
      if (!om) {
        if (this.buf.length > keep) {
          const cut = this.buf.length - keep;
          this.inspect(this.tail + this.buf.slice(0, cut));
          this.tail = this.buf.slice(Math.max(0, cut - keep), cut);
          this.buf = this.buf.slice(cut);
        }
        break;
      }
      const end = this.buf.indexOf(this.close, om.index);
      if (end < 0) {
        if (om.index > 0) {
          this.inspect(this.tail + this.buf.slice(0, om.index));
          this.tail = this.buf.slice(Math.max(0, om.index - keep), om.index);
          this.buf = this.buf.slice(om.index);
        }
        break;
      }
      const recEnd = end + this.close.length;
      this.inspect(this.tail + this.buf.slice(0, om.index));
      this.tail = '';
      out.push(this.buf.slice(om.index, recEnd));
      this.rows++;
      this.buf = this.buf.slice(recEnd);
    }
    return out;
  }

  finish(): void {
    this.inspect(this.tail + this.buf);
    this.buf = '';
  }

  /**
   * Файл дочитан до закрывающего корня. Комментарий Count в конце НЕ сверяется
   * строго: в фиде отелей 14.12.2026 Count = 23291 при 23285 элементах <hotel>
   * (открывающих и закрывающих поровну). Обрезку ловят закрывающий корень и
   * проверка резкого уменьшения относительно прошлого прогона.
   */
  get complete(): boolean {
    if (!this.closedRoot) return false;
    if (this.declaredCount != null && this.rows < this.declaredCount * 0.95) return false;
    return this.rows > 0;
  }
}

// ── Дедупликация ──────────────────────────────────────────────────────────

/**
 * Номер отеля из фида отелей часто лежит и в фиде объектов (code номера =
 * internal-id объекта). Такой объект убираем: отель уже представляет его.
 */
export function dedupeObjectsAgainstHotels(objects: SutochnoLodging[], hotels: SutochnoLodging[]): {
  objects: SutochnoLodging[];
  removed: number;
} {
  const codes = new Set<string>();
  for (const h of hotels) for (const r of h.rooms ?? []) codes.add(r.code);
  const seen = new Set<string>();
  const kept = objects.filter((o) => {
    if (codes.has(o.external_id) || seen.has(o.external_id)) return false;
    seen.add(o.external_id);
    return true;
  });
  return { objects: kept, removed: objects.length - kept.length };
}
