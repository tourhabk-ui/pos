/**
 * Партнёрские блоки: настоящие ссылки, маркировка рекламы, никаких выдуманных
 * цен и несуществующих трансферов.
 *
 * Аудит 28.07 по просьбе владельца. На публичной странице /partners жили четыре
 * блока, собранные из констант:
 *   - цены авиабилетов из PRICE_CACHE с last_updated '2026-03-31' — четыре
 *     месяца назад, обновлять их было нечему;
 *   - четыре отеля Петропавловска с выдуманными звёздами, удобствами и ценами,
 *     все ведущие на одну общую ссылку Островка;
 *   - страховки «basic/silver/gold» с несуществующим параметром ?plan=;
 *   - трансферы, среди которых «Центр → Курильское озеро, 100 км, 180 минут,
 *     5000 ₽». Автомобильной дороги на Курильское озеро нет — туда летают
 *     вертолётом, а посещение требует разрешения Кроноцкого заповедника,
 *     ссылку на которое платформа сама же и хранит (миграция 781).
 * Ни в одном из четырёх не было ни erid, ни пометки «Реклама».
 *
 * Для safety-платформы выдуманная география — не маркетинговая неточность:
 * турист, поверивший в трансфер за 5000 ₽, поедет и не доедет.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const abs = (p: string) => join(process.cwd(), p);
const read = (p: string) => readFileSync(abs(p), 'utf-8');

const PARTNERS_PAGE = read('app/partners/_PartnersClient.tsx');
const AFFILIATE = read('components/routes/RouteAffiliateBlock.tsx');
const TOUR = read('app/catalog/tours/[id]/_TourDetailClient.tsx');

const REMOVED = [
  'components/routes/FlightsBlock.tsx',
  'components/routes/HotelsBlock.tsx',
  'components/routes/InsuranceBlock.tsx',
  'components/routes/TransfersBlock.tsx',
  'lib/services/flights.service.ts',
  'lib/services/hotels.service.ts',
  'lib/services/insurance.service.ts',
  'lib/services/transfers.service.ts',
];

describe('выдуманные блоки не вернулись', () => {
  it('файлы с придуманными ценами и трансферами удалены', () => {
    for (const p of REMOVED) {
      expect(existsSync(abs(p)), `${p} снова на месте`).toBe(false);
    }
  });

  it('страница партнёров их не подключает', () => {
    for (const name of ['FlightsBlock', 'HotelsBlock', 'InsuranceBlock', 'TransfersBlock']) {
      expect(PARTNERS_PAGE).not.toContain(name);
    }
  });

  it('вместо них — блок с реальными партнёрскими ссылками', () => {
    expect(PARTNERS_PAGE).toContain('RouteAffiliateBlock');
  });

  it('Яндекс Путешествия сняты: соглашение прекращено Яндексом (04.10)', () => {
    expect(existsSync(abs('components/routes/YandexTravelBlock.tsx'))).toBe(false);
    expect(PARTNERS_PAGE).not.toContain('YandexTravelBlock');
    expect(AFFILIATE).not.toMatch(/yandex\.travel|clid=|Яндекс Вертикали/);
  });
});

describe('живые блоки размечены как реклама', () => {
  it('партнёрский блок несёт пометку с реквизитами', () => {
    expect(AFFILIATE).toContain('Реклама');
    expect(AFFILIATE).toContain('ИНН');
  });
});

describe('партнёрские ссылки не теряют атрибуцию', () => {
  const MARKER = '402896';

  it('каждая внешняя ссылка блока несёт наш идентификатор', () => {
    // Читаем исходник, поэтому идентификатор встречается и подставленным
    // числом, и подстановкой ${MARKER} / ${TP_SUBID} — годится любая форма,
    // важно что ссылка не безымянная: без неё клик уходит бесплатно.
    const urls = [...AFFILIATE.matchAll(/url:\s*[`']([^`']+)[`']/g)].map(m => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      // Короткие ссылки Travelpayouts (*.tpk.lu) несут маркер в самом
      // редиректе: 302 ведёт на партнёра с sub_id=…-402896 (проверено 15.12).
      const attributed = u.includes(MARKER) || u.includes('${MARKER}') || u.includes('${TP_SUBID}')
        || /^https:\/\/[a-z0-9-]+\.tpk\.lu\//.test(u);
      expect(attributed, `ссылка без маркера: ${u}`).toBe(true);
    }
  });
});

describe('карточка тура', () => {
  /**
   * Решение владельца 04.08 отменило прежнее: партнёрских блоков на карточке
   * тура нет ВООБЩЕ. Даже проверенные агрегаторы печатают под карточкой
   * рекламный дисклеймер с ИНН посторонних юрлиц («Go Travel Un Limited»,
   * «ООО Спутник», «Яндекс Вертикали») — на странице тура НАШЕГО проверенного
   * оператора это читается как подмена продавца.
   *
   * Проверка честности самих блоков осталась выше: они живут на других
   * поверхностях, и требования к ним не изменились.
   */
  it('не содержит партнёрских блоков вовсе', () => {
    for (const block of [
      'RouteAffiliateBlock', 'YandexTravelBlock',
      'FlightsBlock', 'HotelsBlock', 'InsuranceBlock', 'TransfersBlock',
    ]) {
      expect(TOUR, `${block} вернулся на карточку тура`).not.toContain(block);
    }
  });
});

describe('Островок и Суточно на /partners — ссылки Travelpayouts с маркировкой (владелец 15.12)', () => {
  it('ведут на короткие ссылки с erid', () => {
    expect(AFFILIATE).toContain("'https://ostrovok.tpk.lu/te2bt5by?erid=2Vtzqwaue8p'");
    expect(AFFILIATE).toContain("'https://sutochno.tpk.lu/MJfKkXyG?erid=2Vtzqw5FtVv'");
  });

  it('под каждой ссылкой — рекламодатель, ИНН и erid', () => {
    expect(AFFILIATE).toContain('Реклама. ООО «Бронирование гостиниц». ИНН 7703389880. erid: 2Vtzqwaue8p');
    expect(AFFILIATE).toContain('Реклама. АО "СУТОЧНО". ИНН 7300037501. erid: 2Vtzqw5FtVv');
  });

  it('рекламные ссылки помечены sponsored nofollow noopener', () => {
    expect(AFFILIATE).toContain("'sponsored nofollow noopener'");
  });
});

describe('Aviasales и Sputnik8 на /partners — ссылки Travelpayouts с маркировкой', () => {
  it('ведут на короткие ссылки с erid', () => {
    expect(AFFILIATE).toContain("'https://aviasales.tpk.lu/Joo5slIY?erid=2VtzqvEKeT8'");
    expect(AFFILIATE).toContain("'https://sputnik8.tpk.lu/9cVZAQHA?erid=2VtzqxiUKPt'");
    expect(AFFILIATE).not.toContain('aviasales.ru/search/MOW0000PKC1?marker=');
    expect(AFFILIATE).not.toContain('sputnik8.com/ru/petropavlovsk-kamchatsky?marker=');
  });

  it('под каждой ссылкой — рекламодатель, ИНН и erid', () => {
    expect(AFFILIATE).toContain('Реклама. Go Travel Un Limited. ИНН 9909520797. erid: 2VtzqvEKeT8');
    expect(AFFILIATE).toContain('Реклама. ООО «Спутник». ИНН 7814547081. erid: 2VtzqxiUKPt');
  });
});
