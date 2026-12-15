
import { describe, it, expect } from 'vitest';
import {
  FeedRecordSplitter, parseObjectOffer, parseHotel, dedupeObjectsAgainstHotels,
  scrubPersonalData, inKamchatkaBox, townOf, type SutochnoLodging,
} from '@/lib/lodging/sutochno-feed';
import { judgeFeed } from '@/lib/lodging/sutochno-import';

const offer = (o: { id: string; region: string; city: string; lat: string; lng: string; address?: string; agent?: string; desc?: string }) =>
  '<offer internal-id="' + o.id + '"><type>аренда</type><category>flat</category><url>https://sutochno.ru/front/searchapp/detail/' + o.id + '</url>' +
  '<location><country>Россия</country><region>' + o.region + '</region><locality-name>' + o.city + '</locality-name><address>' + (o.address ?? 'Ленина улица, 1') + '</address>' +
  '<latitude>' + o.lat + '</latitude><longitude>' + o.lng + '</longitude></location>' +
  '<sales-agent><name>' + (o.agent ?? 'Иван Петров') + '</name><agency-id>4146871</agency-id></sales-agent>' +
  '<price><value>4500</value><currency>RUB</currency><period>день</period></price>' +
  '<image>https://i.sutochno.ru/a/1.webp</image><image>https://evil.example/x.jpg</image>' +
  '<description>' + (o.desc ?? 'Квартира у бухты') + '</description><area><value>35</value><unit>кв.м</unit></area><rooms>1</rooms>' +
  '<param name="title">Квартира с видом</param></offer>';

const hotel = (id: string, city: string, lat: string, lng: string, roomCodes: string[], address = 'Абеля улица, 41') =>
  '<hotel id="' + id + '">    <stars>2</stars>    <type>Мини-гостиница</type>    <name>Полуостров</name>    <url>https://sutochno.ru/front/searchapp/hotels/' + id + '</url>' +
  '    <description><![CDATA[ Хороший отель ]]></description>\n    <photos>          <photo>https://i.sutochno.ru/h/1.webp</photo>\n    </photos>\n' +
  '    <location>\n        <latitude>' + lat + '</latitude>        <longitude>' + lng + '</longitude>\n        <city>' + city + '</city>        <address>' + address + '</address>    </location>\n' +
  '    <rooms>' + roomCodes.map((c) => '\n        <room code="' + c + '" type="двухместный (DBL)">\n            <name>Двухместный</name>\n' +
    '            <photos><photo>https://i.sutochno.ru/r/1.webp</photo></photos>\n            <max_guests title="Максимум гостей">2</max_guests>\n' +
    '            <price currencyId="1">1200</price>        </room>').join('') + '\n            </rooms>\n</hotel>\n';

describe('Суточно: отбор Камчатки', () => {
  it('берёт объект из Камчатского края', () => {
    const r = parseObjectOffer(offer({ id: '1', region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378' }));
    expect(r).not.toBeNull();
    expect(r!.town).toBe('Елизово');
    expect(r!.price_per_night).toBe(4500);
    expect(r!.url).toBe('https://sutochno.ru/front/searchapp/detail/1');
  });

  it('отбрасывает объекты других регионов', () => {
    expect(parseObjectOffer(offer({ id: '2', region: 'Краснодарский край', city: 'Сочи', lat: '43.61', lng: '39.74' }))).toBeNull();
    expect(parseObjectOffer(offer({ id: '3', region: 'Грузия', city: 'Батуми', lat: '41.63', lng: '41.62' }))).toBeNull();
  });

  it('рамка координат Камчатки', () => {
    expect(inKamchatkaBox(53.0, 158.6)).toBe(true);
    expect(inKamchatkaBox(43.6, 39.7)).toBe(false);
    expect(inKamchatkaBox(null, 158)).toBe(false);
  });

  it('отель вне Камчатки отбрасывается, камчатский разбирается с номерами', () => {
    expect(parseHotel(hotel('17', 'Сухум', '43.0', '40.99', ['1249995']))).toBeNull();
    const h = parseHotel(hotel('40891', 'Петропавловск-Камчатский', '53.063', '158.603', ['11', '12']));
    expect(h).not.toBeNull();
    expect(h!.price_per_night).toBe(1200);
    expect(h!.rooms!.map((r) => r.code)).toEqual(['11', '12']);
    expect(h!.photos).toEqual(['https://i.sutochno.ru/h/1.webp']);
    expect(h!.description).toBe('Хороший отель');
  });

  it('населённый пункт: Эссо в адресе важнее поля города', () => {
    expect(townOf('Петропавловск-Камчатский', 'Эссо село', 55.924, 158.715)).toBe('Эссо');
    expect(townOf('Петропавловск-Камчатский', 'Ключевская улица, 26', 53.05, 158.64)).toBe('Петропавловск-Камчатский');
  });
});

describe('Суточно: персональные данные не попадают в выборку', () => {
  it('имя арендодателя и agency-id не читаются', () => {
    const r = parseObjectOffer(offer({ id: '4', region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378', agent: 'Зарминэ Палян' }));
    const s = JSON.stringify(r);
    expect(s).not.toContain('Зарминэ');
    expect(s).not.toContain('4146871');
    expect(s).not.toContain('sales');
  });

  it('телефоны и почта вычищаются из текста', () => {
    expect(scrubPersonalData('Звоните +7 (914) 123-45-67 или пишите host@example.com')).toBe('Звоните или пишите');
    const r = parseObjectOffer(offer({ id: '5', region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378', desc: 'Тел. 8 914 123 45 67' }));
    expect(r!.description ?? '').not.toMatch(/914/);
  });

  it('фото только с CDN Суточно', () => {
    const r = parseObjectOffer(offer({ id: '6', region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378' }));
    expect(r!.photos).toEqual(['https://i.sutochno.ru/a/1.webp']);
    expect(r!.photos_count).toBe(2);
  });
});

describe('Суточно: потоковый разбор и полнота', () => {
  const feed = '<?xml version="1.0"?><realty-feed><generation-date>2026-12-15T06:03:40+03:00</generation-date>' +
    offer({ id: '1', region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378' }) +
    offer({ id: '2', region: 'Краснодарский край', city: 'Сочи', lat: '43.61', lng: '39.74' }) +
    '<!--Count:  2; Elapsed time: 1--></realty-feed>';

  it('режет записи при любых границах кусков', () => {
    for (const size of [1, 7, 50, 1000]) {
      const s = new FeedRecordSplitter('objects');
      const recs: string[] = [];
      for (let i = 0; i < feed.length; i += size) recs.push(...s.push(feed.slice(i, i + size)));
      s.finish();
      expect(recs.length, 'chunk ' + size).toBe(2);
      expect(s.rows).toBe(2);
      expect(s.generationDate).toBe('2026-12-15T06:03:40+03:00');
      expect(s.complete).toBe(true);
      expect(recs.map((x) => parseObjectOffer(x)).filter(Boolean).length).toBe(1);
    }
  });

  it('обрезанный файл считается неполным', () => {
    const s = new FeedRecordSplitter('objects');
    s.push(feed.slice(0, feed.length - 40));
    s.finish();
    expect(s.complete).toBe(false);
  });

  it('Count чуть больше числа элементов не делает фид неполным, сильное расхождение — делает', () => {
    const many = Array.from({ length: 40 }, (_, i) => hotel(String(100 + i), 'Елизово', '53.18', '158.38', ['5'])).join('');
    const h = '<hotels-feed><hotels>' + many + '</hotels><!--Count:  41; Elapsed time: 1--></hotels-feed>';
    const s = new FeedRecordSplitter('hotels');
    const recs = s.push(h);
    s.finish();
    expect(recs.length).toBe(40);
    expect(s.complete).toBe(true);
    const big = '<hotels-feed><hotels>' + hotel('1', 'Елизово', '53.18', '158.38', ['5']) + '</hotels><!--Count:  10; Elapsed time: 1--></hotels-feed>';
    const s2 = new FeedRecordSplitter('hotels');
    s2.push(big);
    s2.finish();
    expect(s2.complete).toBe(false);
  });
});

describe('Суточно: дедупликация номеров отелей и объектов', () => {
  const obj = (id: string) => parseObjectOffer(offer({ id, region: 'Камчатский край', city: 'Елизово', lat: '53.186', lng: '158.378' }))!;
  it('объект, который является номером отеля, убирается', () => {
    const h = parseHotel(hotel('40891', 'Петропавловск-Камчатский', '53.063', '158.603', ['11', '12']))!;
    const d = dedupeObjectsAgainstHotels([obj('11'), obj('99'), obj('12'), obj('99')], [h as SutochnoLodging]);
    expect(d.objects.map((o) => o.external_id)).toEqual(['99']);
    expect(d.removed).toBe(3);
  });
});

describe('Суточно: пропуск битого или резко уменьшившегося фида', () => {
  it('неполный фид не применяется', () => {
    expect(judgeFeed({ feed: 'objects', complete: false, rows_total: 100, kept: 900, prev: null }).apply).toBe(false);
  });
  it('резкое уменьшение относительно прошлого прогона не применяется', () => {
    expect(judgeFeed({ feed: 'objects', complete: true, rows_total: 200000, kept: 900, prev: { rows_total: 369000, rows_kept: 890 } }).apply).toBe(false);
    expect(judgeFeed({ feed: 'objects', complete: true, rows_total: 369000, kept: 500, prev: { rows_total: 369000, rows_kept: 890 } }).apply).toBe(false);
  });
  it('нормальный прогон применяется', () => {
    expect(judgeFeed({ feed: 'objects', complete: true, rows_total: 369137, kept: 890, prev: null }).apply).toBe(true);
    expect(judgeFeed({ feed: 'hotels', complete: true, rows_total: 23285, kept: 36, prev: { rows_total: 23285, rows_kept: 36 } }).apply).toBe(true);
  });
  it('слишком мало камчатских записей не применяется', () => {
    expect(judgeFeed({ feed: 'hotels', complete: true, rows_total: 23285, kept: 3, prev: null }).apply).toBe(false);
  });
});
