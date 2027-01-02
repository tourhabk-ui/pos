/**
 * Пост тура в канал не расходится с карточкой и ничего не выдумывает.
 *
 * Решение владельца 05.08: Кузьмич публикует тур в канале про туризм, с
 * фотографиями. Два правила, оба выстраданы на этой же карточке:
 *
 *  · фото — только настоящие снимки оператора из `operator_tours.photos`.
 *    Рисованная обложка вместо реки продаёт вымысел: турист поедет на другую
 *    реку. Нет снимков — нет поста;
 *  · текст — только из полей базы. Я уже вписывал в программу «знаменитые
 *    пирожки» и «сбор в Паратунской зоне» — оба поймал владелец, и это стоило
 *    миграции 814. В канале цена выше: пост уходит подписчикам и не правится.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...args: unknown[]) => queryMock(...args) }));

import { publicTourSql } from '@/lib/tours/public-visibility';
import { repairTelegramHtml, telegramHtmlIssue, telegramVisibleLength } from '@/lib/notifications/telegram-html';
import {
  postTourToChannel,
  buildTourPostText,
  absolutePhotoUrls,
  tourPostHash,
  CAPTION_LIMIT,
  MAX_PHOTOS,
  type TourPostRow,
} from '@/lib/notifications/tour-channel-post';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');
const MODULE = read('lib/notifications/tour-channel-post.ts');

const BASE = 'https://vedarai.ru';

const row: TourPostRow = {
  id: '27',
  title: 'Сплав по реке Быстрая',
  short_description: 'Однодневный сплав с ухой из лосося и купанием в источниках.',
  base_price: 13000,
  price_unit: 'per_person',
  duration_hours: 10,
  multi_day_count: 1,
  max_participants: 12,
  difficulty: 'moderate',
  activity_type: 'rafting',
  location: 'Река Быстрая',
  photos: ['/images/tours/bystraya-rafting/01-river-volcanoes.jpg'],
  operator_name: 'Камчатка Рафтинг',
};

describe('текст поста — только факты из базы', () => {
  const text = buildTourPostText(row, BASE);

  it('несёт цену, оператора и ссылку на карточку', () => {
    // toLocaleString('ru-RU') разделяет разряды неразрывным пробелом — это
    // правильная типографика, поэтому сравниваем по нормализованному тексту.
    expect(text.replace(/ /g, ' ')).toContain('13 000 ₽');
    expect(text).toContain('Камчатка Рафтинг');
    expect(text).toContain(`${BASE}/catalog/tours/27`);
  });

  it('пустые поля не превращаются в текст', () => {
    const bare = buildTourPostText(
      { ...row, short_description: null, location: null, max_participants: null, difficulty: null, base_price: null },
      BASE,
    );
    expect(bare).toContain('Сплав по реке Быстрая');
    expect(bare).not.toMatch(/null|undefined|NaN/);
    expect(bare).not.toContain('₽');
  });

  it('укладывается в лимит подписи Telegram, ссылка на тур цела', () => {
    // Предел Bot API — видимый текст; длинное описание ужимается, а ссылка
    // «Подробности и заявка оператору» остаётся последней и целой.
    for (const extra of ['', ' R&D', ' цена < 10 000']) {
      const long = buildTourPostText({ ...row, short_description: `${'о'.repeat(3000)}${extra}` }, BASE);
      expect(telegramVisibleLength(long)).toBeLessThanOrEqual(CAPTION_LIMIT);
      expect(telegramVisibleLength(long)).toBeGreaterThan(CAPTION_LIMIT - 40);
      expect(telegramHtmlIssue(long)).toBeNull();
      expect(long).toMatch(/<a href="https:\/\/vedarai\.ru\/catalog\/tours\/27">Подробности и заявка оператору<\/a>$/);
      expect(repairTelegramHtml(long, CAPTION_LIMIT)).toBe(long);
    }
  });

  it('подпись, которая влезает видимым текстом, не режется: «&amp;» и адреса ссылок в счёт не идут', () => {
    // Описание в 800 знаков с «R&D»: сырой HTML длиннее 1024 из-за двух
    // ссылок и «&amp;», видимый текст — нет. Прежний срез `.slice(0, 1024)`
    // отрезал ссылку на тур посреди тега.
    const desc = `${'Тропа к водопаду. '.repeat(44)}R&D`.slice(0, 800);
    const post = buildTourPostText({ ...row, title: 'Сплав R&D', short_description: desc }, BASE);
    expect(post.length).toBeGreaterThan(CAPTION_LIMIT);
    expect(telegramVisibleLength(post)).toBeLessThanOrEqual(CAPTION_LIMIT);
    expect(post).toContain(desc.replace(/&/g, '&amp;'));
    expect(post).toMatch(/Подробности и заявка оператору<\/a>$/);
  });

  it('разметка в названии экранируется, а не ломает пост', () => {
    const risky = buildTourPostText({ ...row, title: 'Сплав <b>&' }, BASE);
    expect(risky).toContain('&lt;b&gt;&amp;');
  });

  it('ключ повторов тот же, что до 11.12: тур, опубликованный до правки, узнаётся (вторая проверка 11.12)', async () => {
    // Отпечатки сняты прежней сборкой поста (main до 11.12). Подпись теперь
    // проходит починку разметки, и у пяти из шести описаний её отпечаток
    // другой — а ключ повторов остаться обязан. Описания без сезонных слов:
    // тур вне сезона не публикуется и до журнала не доходит.
    const golden: Array<[string, string]> = [
      ['Однодневный выезд с купанием в горячих источниках.', '1142a5b0d5e0b0ad14b01728f584044d'],
      ['Однодневный выезд к источникам.\n', '76e5e70eb2acf1f184781d2724c404e7'],
      ['\nОднодневный выезд к источникам.', 'a5918b87a11d769cf1ac360a3d88a847'],
      ['Абзац первый.\n\n\nАбзац второй.', 'be1eb498008538eafc4f2c68995805a3'],
      ['Выезд.\n```\nКупание в источниках.', '9b9cd78e6baa6e256785fb0f862ec382'],
      ['Выезд & купание в горячих источниках, обед у реки. '.repeat(30).trim(), '4b66c066e1a3b9269f6c23f1f8c0f9e2'],
    ];
    const prev = { channel: process.env.TELEGRAM_CHANNEL_ID, app: process.env.NEXT_PUBLIC_APP_URL };
    process.env.TELEGRAM_CHANNEL_ID = '-100';
    process.env.NEXT_PUBLIC_APP_URL = BASE;
    try {
      let captionChanged = 0;
      for (const [description, hash] of golden) {
        const tour = { ...row, short_description: description };
        queryMock.mockReset();
        queryMock
          .mockResolvedValueOnce({ rows: [tour], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 });
        const r = await postTourToChannel('27');
        expect(r, description).toEqual({ ok: true, duplicate: true, photos: 1 });
        expect(String(queryMock.mock.calls[1][0])).toContain("metadata->>'text_hash' = $1");
        expect(queryMock.mock.calls[1][1], description).toEqual([hash]);
        if (tourPostHash(buildTourPostText(tour, BASE)) !== hash) captionChanged++;
      }
      // С 02.01.2027 в подписи нет размера группы: изменились все шесть.
      expect(captionChanged).toBe(6);
    } finally {
      queryMock.mockReset();
      for (const [key, value] of [['TELEGRAM_CHANNEL_ID', prev.channel], ['NEXT_PUBLIC_APP_URL', prev.app]] as const) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('одинаковый текст даёт одинаковый хэш — на нём держится дедуп', () => {
    expect(tourPostHash(buildTourPostText(row, BASE))).toBe(tourPostHash(buildTourPostText(row, BASE)));
  });
});

describe('фотографии — настоящие и абсолютные', () => {
  it('относительные пути превращаются в абсолютные URL', () => {
    expect(absolutePhotoUrls(['/images/a.jpg'], BASE)).toEqual([`${BASE}/images/a.jpg`]);
  });

  it('внешние ссылки не переписываются', () => {
    expect(absolutePhotoUrls(['https://cdn.example/a.jpg'], BASE)).toEqual(['https://cdn.example/a.jpg']);
  });

  it('в альбом уходит не больше десяти — предел Telegram', () => {
    const many = Array.from({ length: 25 }, (_, i) => `/p/${i}.jpg`);
    expect(absolutePhotoUrls(many, BASE)).toHaveLength(MAX_PHOTOS);
  });

  it('пустые значения отбрасываются', () => {
    expect(absolutePhotoUrls(['', '   ', null as unknown as string], BASE)).toEqual([]);
  });

  it('источник — снимки оператора, а не генерация обложки', () => {
    // resolveCoverImage рисует картинку моделью: для новости честно, для
    // продажи конкретного тура — обман.
    expect(MODULE).toMatch(/operator_tours/);
    expect(MODULE).not.toMatch(/resolveCoverImage|pollinations/i);
  });

  it('без фотографий пост не уходит', () => {
    expect(MODULE).toMatch(/У тура нет фотографий/);
  });
});

describe('пост не может разойтись с карточкой', () => {
  it('снаружи приходит только id тура', () => {
    const trigger = JSON.parse(read('.github/triggers/channel-post-tour.json')) as Record<string, unknown>;
    expect(trigger.tourId).toBeTruthy();
    expect(trigger.text, 'текст снаружи — это способ разойтись с карточкой').toBeUndefined();
    expect(trigger.photos).toBeUndefined();
  });

  it('снятый с витрины тур не публикуется: тур читается шлюзом витрины', async () => {
    // Вызовом, а не поиском строки в исходнике: копия «deleted_at и
    // is_active» проходила прежнюю проверку и публиковала черновик
    // (is_published = false), про который кабинет говорит «туристы не видят»
    // (ревью #2642).
    const prev = process.env.TELEGRAM_CHANNEL_ID;
    process.env.TELEGRAM_CHANNEL_ID = '-100';
    try {
      queryMock.mockReset();
      queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
      const r = await postTourToChannel('27');
      expect(r).toEqual({ ok: false, error: 'Тур 27 не найден или снят с витрины' });
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(String(queryMock.mock.calls[0][0])).toContain(publicTourSql('ot'));
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_CHANNEL_ID; else process.env.TELEGRAM_CHANNEL_ID = prev;
    }
  });
});
