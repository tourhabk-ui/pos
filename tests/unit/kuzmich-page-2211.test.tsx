/**
 * Страница /kuzmich и «О Кузьмиче» /o-kuzmiche: текст 400+ слов, FAQ,
 * WebApplication JSON-LD, заголовок и описание под выдачу (Сыщик, 22.11;
 * усиление SEO/GEO под «ИИ-гид по Камчатке», 20.12).
 *
 * На /kuzmich над чатом — H1, 1-строчный лид со ссылкой «Подробнее» и знаки
 * ботов; чат на первом экране без сдвига; строго под чатом — компактный
 * SSR-блок («Что умеет», «Где доступен», 3 коротких вопроса + FAQPage).
 * Полное описание (400+ слов) — на /o-kuzmiche.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const poolQuery = vi.hoisted(() => vi.fn(async () => ({ rows: [] })));
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('@/lib/database', () => ({ query: poolQuery }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/app/kuzmich/_KuzmichClient', () => ({ default: () => <div data-chat="kuzmich" /> }));

import { KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';
import {
  KUZMICH_ABOUT_DESCRIPTION,
  KUZMICH_ABOUT_H1,
  KUZMICH_ABOUT_PATH,
  KUZMICH_ABOUT_TITLE,
  KUZMICH_CHAT_BOOKING_NOTE,
  KUZMICH_CHAT_CAPABILITIES,
  KUZMICH_CHAT_FAQ,
  KUZMICH_CHAT_LINK_TEXT,
  KUZMICH_FAQ,
  KUZMICH_FAQ_HEADING,
  KUZMICH_LEAD,
  KUZMICH_LEAD_SHORT,
  KUZMICH_PAGE_DESCRIPTION,
  KUZMICH_PAGE_H1,
  KUZMICH_PAGE_TITLE,
  KUZMICH_RELATED_HEADING,
  KUZMICH_RELATED_LINKS,
  KUZMICH_SECTIONS,
  KUZMICH_TEXT_LINKS,
  kuzmichVisibleText,
  kuzmichWebApplicationJsonLd,
  kuzmichWordCount,
} from '@/lib/seo/kuzmich-page';
import KuzmichAbout, { KuzmichIntro } from '@/components/kuzmich/KuzmichAbout';
import KuzmichPage from '@/app/kuzmich/page';
import KuzmichAboutPage, { metadata as aboutMetadata } from '@/app/o-kuzmiche/page';
import { collectSitemapEntriesWithStatus } from '@/lib/seo/sitemap-entries';

function words(text: string): string[] {
  return text.split(/\s+/).filter((w) => /[A-Za-zА-Яа-я0-9]/.test(w));
}

const BRAND = ' | Ведар';
const page = readFileSync('app/kuzmich/page.tsx', 'utf8');
const aboutSrc = readFileSync('components/kuzmich/KuzmichAbout.tsx', 'utf8');
const belowSrc = readFileSync('components/kuzmich/KuzmichBelowChat.tsx', 'utf8');
const aboutPageSrc = readFileSync('app/o-kuzmiche/page.tsx', 'utf8');
const client = readFileSync('app/kuzmich/_KuzmichClient.tsx', 'utf8');
const chatHtml = renderToStaticMarkup(<KuzmichPage />);
const aboutHtml = renderToStaticMarkup(<KuzmichAboutPage />);

describe('мета /kuzmich', () => {
  it('title под «ИИ-гид по Камчатке», description ≤ 160, без цен и оценочных слов', () => {
    expect(KUZMICH_PAGE_TITLE + BRAND).toBe(
      'Кузьмич — ИИ-гид по Камчатке: маршруты, туры и обстановка | Ведар',
    );
    expect(KUZMICH_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(70);
    expect(KUZMICH_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    const blob = [KUZMICH_PAGE_TITLE, KUZMICH_PAGE_DESCRIPTION, kuzmichVisibleText()].join('\n');
    expect(blob).not.toMatch(/₽|руб|kamchatourhub/i);
    expect(blob).not.toMatch(/лучш|уникальн|высочайш/i);
  });

  it('страница берёт title, description и WebApplication из модуля', () => {
    expect(page).toMatch(/title: KUZMICH_PAGE_TITLE/);
    expect(page).toMatch(/description: KUZMICH_PAGE_DESCRIPTION/);
    expect(chatHtml).toContain('"@type":"WebApplication"');
  });

  it('«О Кузьмиче»: свой title с брендом ≤ 60, description 70–160, canonical', () => {
    expect((KUZMICH_ABOUT_TITLE + BRAND).length).toBeLessThanOrEqual(60);
    expect(KUZMICH_ABOUT_DESCRIPTION.length).toBeGreaterThanOrEqual(70);
    expect(KUZMICH_ABOUT_DESCRIPTION.length).toBeLessThanOrEqual(160);
    expect(aboutMetadata.title).toBe(KUZMICH_ABOUT_TITLE);
    expect(aboutMetadata.description).toBe(KUZMICH_ABOUT_DESCRIPTION);
    expect(aboutMetadata.alternates?.canonical).toBe(KUZMICH_ABOUT_PATH);
    expect(aboutMetadata.robots).toBe('index, follow');
    expect(`${KUZMICH_ABOUT_TITLE} ${KUZMICH_ABOUT_DESCRIPTION}`).not.toMatch(/₽|руб|лучш|уникальн/i);
  });

  it('обе страницы — в карте сайта', async () => {
    const { entries } = await collectSitemapEntriesWithStatus();
    expect(entries.some((e) => e.url === 'https://vedarai.ru/kuzmich')).toBe(true);
    expect(entries.some((e) => e.url === `https://vedarai.ru${KUZMICH_ABOUT_PATH}`)).toBe(true);
  });
});

describe('чат /kuzmich: чат на первом экране, компактный SSR-блок строго под чатом (20.12)', () => {
  it('полного описания (/o-kuzmiche) на странице чата нет', () => {
    for (const s of KUZMICH_SECTIONS) expect(chatHtml, s.id).not.toContain(s.heading);
    expect(chatHtml).not.toContain(KUZMICH_RELATED_HEADING);
    expect(chatHtml).not.toContain('data-kuzmich-about=');
  });

  it('один H1, короткий лид и «Подробнее» над чатом; компактный SSR-блок строго после чата', () => {
    expect(chatHtml.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(chatHtml).toContain(KUZMICH_PAGE_H1);
    expect(chatHtml).toContain(KUZMICH_LEAD_SHORT);
    expect(chatHtml).not.toContain('#o-kuzmiche');
    const lead = chatHtml.indexOf('data-lead-answer');
    const chat = chatHtml.indexOf('data-chat="kuzmich"');
    const below = chatHtml.indexOf('data-kuzmich-below-chat');
    const link = chatHtml.indexOf(`href="${KUZMICH_ABOUT_PATH}"`);
    expect(lead).toBeGreaterThan(0);
    expect(link).toBeGreaterThan(lead);
    expect(chat).toBeGreaterThan(link);
    expect(below).toBeGreaterThan(chat);
    expect(chatHtml).toMatch(new RegExp(`href="${KUZMICH_ABOUT_PATH}"[^>]*>Подробнее</a>`));
  });

  it('SSR-блок под чатом содержит «Что умеет», «Где доступен» без ТГ-каналов и /planner, и 3 FAQ с FAQPage', () => {
    const belowHtml = chatHtml.slice(chatHtml.indexOf('data-kuzmich-below-chat'));
    expect(belowHtml).toContain('Что умеет');
    for (const cap of KUZMICH_CHAT_CAPABILITIES) {
      expect(belowHtml).toContain(cap.title);
      expect(belowHtml).toContain(cap.description);
    }
    expect(belowHtml).toContain(KUZMICH_CHAT_BOOKING_NOTE);
    expect(belowHtml).toContain('Где доступен');
    expect(belowHtml).toContain('На сайте vedarai.ru');
    expect(belowHtml).toContain(KUZMICH_MAX_URL);
    expect(belowHtml).toContain(KUZMICH_TELEGRAM_URL);
    expect(belowHtml).toContain('Подробнее о возможностях →');
    expect(belowHtml).not.toMatch(/kamchatka_real|id4101147649_biz|\/planner|\/trip/);
    expect(KUZMICH_CHAT_FAQ).toHaveLength(3);
    expect(KUZMICH_CHAT_FAQ[0].question).toBe('Есть ли ИИ-гид по Камчатке?');
    for (const item of KUZMICH_CHAT_FAQ) {
      expect(belowHtml).toContain(item.question);
      expect(belowHtml).toContain(item.answer);
    }
    expect(belowHtml).toContain('"@type":"FAQPage"');
  });
});

describe('текст «О Кузьмиче» (/o-kuzmiche)', () => {
  it('первый абзац сразу отвечает, кто такой Кузьмич и что он умеет', () => {
    expect(KUZMICH_LEAD).toMatch(/^Кузьмич — AI-помощник платформы Ведар/);
    expect(KUZMICH_LEAD).toMatch(/туры с витрины/);
    expect(KUZMICH_LEAD).toMatch(/@kuzmichai_bot/);
    expect(KUZMICH_PAGE_H1).toBe('Кузьмич — ИИ-гид по Камчатке');
  });

  it('прямой ответ умещается в первые 40 слов, H2 — вопросы, текст в серверном HTML', () => {
    const first = words(`${KUZMICH_PAGE_H1} ${KUZMICH_LEAD_SHORT}`).slice(0, 40).join(' ');
    expect(first).toMatch(/Кузьмич/);
    expect(first).toMatch(/ИИ-гид по Камчатке/);
    expect(first).toMatch(/маршрут/);
    expect(first).toMatch(/туры/);
    expect(first).toMatch(/закрытиях/);
    expect(KUZMICH_LEAD_SHORT.length).toBeLessThanOrEqual(110);
    expect(words(KUZMICH_LEAD_SHORT).length).toBeLessThanOrEqual(40);
    for (const s of KUZMICH_SECTIONS) expect(s.heading, s.id).toMatch(/\?$/);
    expect(aboutSrc).not.toMatch(/['"]use client['"]/);
    expect(belowSrc).not.toMatch(/['"]use client['"]/);
    expect(aboutPageSrc).not.toMatch(/['"]use client['"]/);
    expect(page).not.toMatch(/['"]use client['"]/);
    expect(readFileSync('components/faq/FaqSection.tsx', 'utf8')).not.toMatch(/['"]use client['"]/);
  });

  it('видимый текст длиннее 400 слов', () => {
    expect(kuzmichWordCount()).toBeGreaterThanOrEqual(400);
  });

  it('называет каналы, MCP, A2A, WebMCP и что не заменяет оператора и гида', () => {
    const text = kuzmichVisibleText();
    expect(text).toMatch(/@kuzmichai_bot/);
    expect(text).toMatch(/max\.ru\/id4101147649_bot/);
    expect(text).not.toMatch(/t\.me\/kamchatka_real/);
    expect(text).toMatch(/max\.ru\/id4101147649_biz/);
    expect(text).toMatch(/MCP/);
    expect(text).toMatch(/A2A/);
    expect(text).toMatch(/WebMCP/);
    expect(text).toMatch(/не заменяет туроператора и не заменяет гида/);
    expect(text).not.toMatch(/kamchatourhub/i);
  });

  it('ссылки на каталог и тематические страницы, адреса ботов — те же, что в действиях Кузьмича', () => {
    expect(KUZMICH_RELATED_LINKS.map((l) => l.href)).toEqual([
      '/catalog',
      '/kogda-ehat-na-kamchatku',
      '/kamchatka-samostoyatelno',
      '/medvedi-kamchatki',
      '/safety',
    ]);
    expect(KUZMICH_TEXT_LINKS.find((l) => l.text === '@kuzmichai_bot')?.href).toBe(KUZMICH_TELEGRAM_URL);
    expect(KUZMICH_TEXT_LINKS.find((l) => l.text === 'max.ru/id4101147649_bot')?.href).toBe(KUZMICH_MAX_URL);
  });
});

describe('«О Кузьмиче» без JS: H1, разделы, FAQ и ссылки в серверном HTML', () => {
  const html = aboutHtml;

  it('H1 называет Кузьмича, лид и разделы видны в HTML; кнопка ведёт в чат', () => {
    expect(html.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(html).toContain(KUZMICH_ABOUT_H1);
    expect(html).toContain('href="/kuzmich"');
    expect(html).toContain(KUZMICH_CHAT_LINK_TEXT);
    expect(html).toContain('AI-помощник платформы Ведар');
    expect(html).toContain('@kuzmichai_bot');
    for (const s of KUZMICH_SECTIONS) expect(html, s.id).toContain(s.heading);
    expect(html).toContain(KUZMICH_FAQ_HEADING);
    expect(html).toContain(KUZMICH_RELATED_HEADING);
  });

  it('FAQ и ссылки видны в том же HTML, разметка FAQPage совпадает с текстом', () => {
    for (const item of KUZMICH_FAQ) {
      expect(html).toContain(item.question);
      expect(html).toContain(item.answer);
    }
    expect(html).toContain('FAQPage');
    for (const l of KUZMICH_RELATED_LINKS) {
      expect(html).toContain(`href="${l.href}"`);
      expect(html).toContain(l.label);
    }
    expect(html).toContain(KUZMICH_TELEGRAM_URL);
    expect(html).toContain(KUZMICH_MAX_URL);
  });

  it('под заголовком чата знаки Telegram и MAX со стартом бота', () => {
    expect(chatHtml).toMatch(/<a href="https:\/\/t\.me\/kuzmichai_bot\?start=lead" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram"/);
    expect(chatHtml).toMatch(/<a href="https:\/\/max\.ru\/id4101147649_bot\?start=lead" target="_blank" rel="noopener noreferrer" aria-label="MAX" title="MAX"/);
  });

  it('в чате нет второго H1', () => {
    expect(client).not.toMatch(/<h1\b/);
  });

  it('вводная чата — заголовок чата и «Подробнее» на «О Кузьмиче»; на самой «О Кузьмиче» вводной чата нет', () => {
    expect(renderToStaticMarkup(<KuzmichIntro />)).toContain(KUZMICH_PAGE_H1);
    expect(renderToStaticMarkup(<KuzmichIntro />)).toContain(`href="${KUZMICH_ABOUT_PATH}"`);
    expect(aboutHtml).not.toContain('data-kuzmich-about-link');
    expect(aboutHtml).not.toContain(KUZMICH_LEAD_SHORT);
    expect(renderToStaticMarkup(<KuzmichAbout />)).toContain(KUZMICH_FAQ_HEADING);
  });
});

describe('FAQ и JSON-LD', () => {
  it('5–7 вопросов из того же массива, что рендер', () => {
    expect(KUZMICH_FAQ.length).toBeGreaterThanOrEqual(5);
    expect(KUZMICH_FAQ.length).toBeLessThanOrEqual(7);
    for (const item of KUZMICH_FAQ) {
      expect(item.question.length).toBeGreaterThan(0);
      expect(item.answer.length).toBeGreaterThan(0);
    }
  });

  it('WebApplication: имя, alternateName, категория, offers 0 RUB, sameAs, издатель — организация', () => {
    const ld = kuzmichWebApplicationJsonLd('https://vedarai.ru');
    expect(ld['@type']).toBe('WebApplication');
    expect(ld.name).toBe('Кузьмич — ИИ-гид по Камчатке');
    expect(ld.alternateName).toEqual(['ИИ-гид по Камчатке', 'AI-помощник Ведара']);
    expect(ld.applicationCategory).toBe('TravelApplication');
    expect(ld.operatingSystem).toBe('Web, Telegram, MAX');
    expect(ld.url).toBe('https://vedarai.ru/kuzmich');
    expect(ld.offers).toEqual({ '@type': 'Offer', price: '0', priceCurrency: 'RUB' });
    expect(ld.publisher).toEqual({ '@id': 'https://vedarai.ru/#organization' });
    expect(ld.sameAs).toEqual(['https://t.me/kuzmichai_bot', 'https://max.ru/id4101147649_bot']);
    expect(ld).not.toHaveProperty('aggregateRating');
    const raw = JSON.stringify(ld);
    expect(raw).not.toMatch(/₽|ratingValue|kamchatourhub/i);
  });
});
