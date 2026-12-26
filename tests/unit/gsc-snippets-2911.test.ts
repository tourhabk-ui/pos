/**
 * Сниппеты GSC 18–26.11, слово владельца 29.11: менять только title
 * и meta description (og/twitter из тех же полей). H1 и текст страниц
 * не трогаем. /flights, Терпук и Верблюд уже правили 28.11 — здесь нет.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { landingBySlug } from '@/lib/landings/landings';
import { BRAND_SUFFIX, TITLE_LIMIT } from '@/lib/seo/title-fit';

describe('разница во времени: title с +9 и ответ «полдень → 21:00»', () => {
  const l = landingBySlug('raznica-vo-vremeni-kamchatka-moskva');
  it('title и description в лимите, факты со страницы, H1 прежний', () => {
    // 26.12 сниппет обновлён (tests/unit/gsc-snippets-0312.test.ts): title со словами «во времени», в description вместо примера с полуднем — разделы страницы.
    expect(l.title).toBe('Разница во времени: Камчатка и Москва — 9 часов');
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe(
      'Камчатка на 9 часов впереди Москвы (МСК+9, UTC+12) круглый год. Таблица разницы с городами России, прилёт из Москвы на следующий день и время для звонков.',
    );
    expect(l.description.length).toBeLessThanOrEqual(160);
    expect(l.h1).toBe('Разница во времени между Камчаткой и Москвой');
    expect(l.before).toMatch(/когда в Москве 9:00, в Петропавловске-Камчатском 18:00/);
    expect(l.description).not.toMatch(/₽|руб/);
  });
});

describe('каталог /routes: запрос «маршруты к вулканам», «лучше» только с критерием «новичку» (30.11), без слова «лучшие»', () => {
  it('BASE_METADATA и og/twitter — один title и одно description', () => {
    const src = readFileSync('app/routes/(list)/page.tsx', 'utf8');
    const meta = src.slice(src.indexOf('const BASE_METADATA'), src.indexOf('interface PageProps'));
    expect(meta).toMatch(/title: 'Маршруты к вулканам Камчатки: какие лучше новичку'/);
    expect(meta).toMatch(
      /Для первого вулкана обычно выбирают Авачинский или Горелый: оба близко к Петропавловску, сезон — июль–сентябрь\. Ограничения и маршруты к источникам и озёрам\./,
    );
    expect(meta).not.toMatch(/лучшие/);
    expect(meta.match(/Маршруты к вулканам Камчатки: какие лучше новичку/g)?.length).toBe(3);
  });
});

describe('гонка «Берингия»: description — старт 2027 в Мильково (подтверждён организаторами)', () => {
  const l = landingBySlug('gonka-beringiya');
  it('title и description в лимите, H1 и даты в тексте прежние', () => {
    expect(l.title).toBe('Гонка «Берингия» 2027: даты, маршрут, где смотреть');
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe(
      'Старт 27 февраля 2027 в Мильково, маршрут Мильково → Палана → Эссо (~1 200 км), дистанции, где смотреть и зимние туры с собачьими упряжками.',
    );
    expect(l.description.length).toBeLessThanOrEqual(160);
    expect(l.h1).toBe('Гонка «Берингия»');
    expect(l.before).toMatch(/старт основной гонки в календаре портала стоял на 28 февраля/);
    // 12.12: дата 2027 подтверждена организаторами (Orgeo, Федерация ездового спорта), текст страницы с описанием не спорит.
    expect(l.before).toMatch(/Старт «Берингии-2027» организаторы назначили на 27 февраля 2027 года в селе Мильково/);
    expect(l.description).not.toMatch(/₽|руб/);
  });
});

describe('Камчатка в декабре: title целиком в лимите выдачи', () => {
  const l = landingBySlug('kamchatka-v-dekabre');
  it('укороченный title, description и H1 как были', () => {
    expect(l.title).toBe('Камчатка в декабре: погода, Новый год и снегоходы');
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(l.description).toMatch(/климат Петропавловска и Эссо/);
    expect(l.h1).toBe('Камчатка в декабре: погода, Новый год и начало зимних развлечений');
  });
});
