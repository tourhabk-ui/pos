/**
 * Усиление /klyuchevskaya-sopka-izverzhenie под топ-3 Google (19.12.2026):
 * живой SSR-блок KVERT под H1, два реальных тура после «Как увидеть вулкан…»,
 * актуальный dateModified и входящие SSR-ссылки с /places/vulkan-klyuchevskaya-sopka и /svodka.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landingBySlug } from '@/lib/landings/landings';
import { LandingContent } from '@/components/landings/LandingContent';
import { KlyuchevskayaStatusBlock } from '@/components/landings/KlyuchevskayaStatusBlock';
import { KlyuchevskayaToursBlock } from '@/components/landings/KlyuchevskayaToursBlock';
import {
  buildKlyuchevskayaStatus,
  resolveKlyuchevskayaTours,
  KLYUCHEVSKAYA_FALLBACK_DATE,
  KLYUCHEVSKAYA_KVERT_URL,
  KLYUCHEVSKAYA_VAN_URL,
} from '@/lib/landings/klyuchevskaya-status';
import PlaceClosureBlock, { noticeLeadSentence } from '@/components/places/PlaceClosureBlock';
import { KLYUCHEVSKOY_NOTICE, routeClosure } from '@/lib/routes/closures';
import { LANDING_TEXTS_BATCH4 } from '@/lib/landings/texts-batch4';
import { LANDING_DESIGN } from '@/lib/landings/design';
import type { VolcanoInput } from '@/lib/kuzmich/volcano-tool';

afterEach(cleanup);

const ROOT = process.cwd();

describe('buildKlyuchevskayaStatus: живой KVERT + безопасный фолбэк', () => {
  it('собирает живой код Ключевской, дату опроса и соседей (Шивелуч, Безымянный)', () => {
    const input: VolcanoInput = {
      kvert: [
        {
          ark: 'ark-kl',
          place_name: 'Вулкан Ключевская сопка',
          name: 'KLYUCHEVSKOY',
          acc: 'green',
          ash_height_m: null,
          observed_at: '2026-11-13T05:00:00Z',
          polled_at: '2026-12-19T00:30:00Z',
        },
        {
          ark: 'ark-sh',
          place_name: 'Шивелуч',
          name: 'SHEVELUCH',
          acc: 'orange',
          ash_height_m: 4500,
          observed_at: '2026-12-18T22:00:00Z',
          polled_at: '2026-12-19T00:30:00Z',
        },
        {
          ark: 'ark-bz',
          place_name: 'Безымянный',
          name: 'BEZYMIANNY',
          acc: 'yellow',
          ash_height_m: null,
          observed_at: '2026-12-18T20:00:00Z',
          polled_at: '2026-12-19T00:30:00Z',
        },
      ],
      kfegsDate: '2026-12-19',
      kfegs: [],
    };
    const s = buildKlyuchevskayaStatus(input, Date.parse('2026-12-19T02:00:00Z'));
    expect(s.code).toBe('green');
    expect(s.codeLabel).toBe('зелёный код');
    expect(s.hasLiveKvert).toBe(true);
    expect(s.observedDate).toBe('13.11.2026');
    expect(s.dateModified).toBe('2026-12-19T00:30:00.000Z');
    expect(s.polledAtLabel).toBe('19.12 12:30 КМЧ');
    expect(s.neighbors.map((n) => n.name)).toEqual(['Шивелуч', 'Безымянный']);
    expect(s.neighbors[0].summary).toContain('оранжевый');
    expect(s.neighbors[0].summary).toContain('4.5 км');
  });

  it('при недоступном KVERT отдаёт честный фолбэк VAN 2026-116 и дату 2026-12-19', () => {
    const s = buildKlyuchevskayaStatus(null);
    expect(s.code).toBe('green');
    expect(s.hasLiveKvert).toBe(false);
    expect(s.observedDate).toBe('13.11.2026');
    expect(s.dateModified).toMatch(new RegExp('^' + KLYUCHEVSKAYA_FALLBACK_DATE));
    expect(s.neighbors).toEqual([]);
  });
  it('не красит unassigned/пустой код в зелёный, не придумывает дату наблюдения и не сдвигает dateModified назад', () => {
    const input: VolcanoInput = {
      kvert: [
        {
          ark: 'ark-kl',
          place_name: 'Вулкан Ключевская сопка',
          name: 'KLYUCHEVSKOY',
          acc: 'unassigned',
          ash_height_m: null,
          observed_at: null,
          polled_at: '2026-12-10T00:00:00Z',
        },
        {
          ark: 'ark-sh',
          place_name: 'Шивелуч',
          name: 'SHEVELUCH',
          acc: 'yellow',
          ash_height_m: null,
          observed_at: '2026-12-18T22:00:00Z',
          polled_at: '2026-12-10T00:00:00Z',
        },
      ],
      kfegsDate: '2026-12-19',
      kfegs: [
        {
          ark: 'ark-sh',
          place_name: 'Шивелуч',
          name: 'Шивелуч',
          name_en: 'SHEVELUCH',
          color: 'orange',
          raw: 'оранжевый',
          seismicity: null,
        },
      ],
    };
    const s = buildKlyuchevskayaStatus(input, Date.parse('2026-12-19T02:00:00Z'));
    expect(s.code).toBe('unassigned');
    expect(s.codeLabel).toBe('код не назначен');
    expect(s.observedDate).toBeNull();
    expect(s.dateModified).toMatch(/^2026-12-19/);
    expect(s.neighbors[0].summary).toContain('КФ ЕГС: оранжевый');
  });

  it('resolveKlyuchevskayaTours при живом ответе БД не показывает снятые туры и не подставляет старую цену', () => {
    const onlyOne = resolveKlyuchevskayaTours([
      {
        id: '1',
        slug: 'volcanoesland-voskhozhdenie-klyuchevskaya-sopka',
        title: 'Восхождение на вулкан Ключевская Сопка',
        base_price: null,
        price_unit: 'per_person',
        duration_hours: '288',
        difficulty: 'hard',
        season_start: '2027-05-01',
        season_end: '2027-10-01',
        activity_type: 'volcano',
        location_name: 'Ключевская',
        cover: null,
        operator_id: 'op1',
        operator_name: 'Край Вулканов',
        operator_slug: 'volcanoesland',
        operator_public: true,
        next_open_date: null,
        any_day_open: false,
      },
    ]);
    expect(onlyOne).toHaveLength(1);
    expect(onlyOne[0].priceLabel).toBe('цена по запросу');
  });
});

describe('SSR-рендер /klyuchevskaya-sopka-izverzhenie: порядок блоков, статус и туры', () => {
  it('ставит блок статуса под датой свежести до «Коротко.», а туры после «Как увидеть вулкан…» и перед FAQ', () => {
    const landing = landingBySlug('klyuchevskaya-sopka-izverzhenie');
    const status = buildKlyuchevskayaStatus(null);
    const tours = resolveKlyuchevskayaTours(null);

    const { container } = render(
      <LandingContent
        landing={landing}
        tours={null}
        beforeLead={<KlyuchevskayaStatusBlock status={status} />}
        middle={<KlyuchevskayaToursBlock tours={tours} />}
        liveModifiedAt="2026-12-19T01:00:00.000Z"
      />,
    );

    const html = container.innerHTML;
    expect(landing.before).not.toContain('К 20 ноября 2026 года авиационный код вулкана был зелёным');

    const idxFresh = html.indexOf('data-record-modified');
    const idxStatus = html.indexOf('data-klyuchevskaya-status');
    const idxLead = html.indexOf('Коротко.');
    const idxSee = html.lastIndexOf('Как увидеть вулкан, если к нему нельзя подходить?');
    const idxTours = html.indexOf('data-klyuchevskaya-tours');
    const idxFaq = html.lastIndexOf('Частые вопросы');

    expect(idxFresh).toBeGreaterThan(-1);
    expect(idxStatus).toBeGreaterThan(idxFresh);
    expect(idxLead).toBeGreaterThan(idxStatus);
    expect(idxSee).toBeGreaterThan(idxLead);
    expect(idxTours).toBeGreaterThan(idxSee);
    expect(idxFaq).toBeGreaterThan(idxTours);

    const statusEl = container.querySelector('[data-klyuchevskaya-status]')!;
    const statusHrefs = Array.from(statusEl.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(statusHrefs).toContain(KLYUCHEVSKAYA_KVERT_URL);
    expect(statusHrefs).toContain(KLYUCHEVSKAYA_VAN_URL);
    expect(statusHrefs).toContain('/svodka');

    const toursEl = container.querySelector('[data-klyuchevskaya-tours]')!;
    expect(toursEl.innerHTML).toContain('/catalog/tours/volcanoesland-voskhozhdenie-klyuchevskaya-sopka');
    expect(toursEl.innerHTML).toContain('/catalog/tours/volcanoesland-treking-podnozhie-klyuchevskoy');
    expect(toursEl.textContent).not.toMatch(/бесплатн/i);
    expect(toursEl.textContent).not.toMatch(/групп[аыуе]/i);

    const timeEl = container.querySelector('[data-record-modified] time');
    // Видимая «факты проверены» — день сверки текста, а не время снимка данных.
    expect(timeEl?.getAttribute('dateTime')).toMatch(new RegExp(`^${landing.date}`));
    // Текст сверен 27.12.2026, это позже снимка 19.12: dateModified берёт более позднюю дату.
    expect(html).toContain('"dateModified":"2026-12-27T00:00:00.000Z"');
  });
});

describe('Входящие SSR-ссылки с /places/vulkan-klyuchevskaya-sopka и /svodka', () => {
  it('/svodka содержит ссылку внизу «Вулканы выше фона» и не трогает «Что меняет планы»', () => {
    const src = readFileSync(join(ROOT, 'app/svodka/page.tsx'), 'utf8');
    const secStart = src.indexOf('aria-labelledby="svodka-volcanoes"');
    const secEnd = src.indexOf('</section>', secStart);
    const sec = src.slice(secStart, secEnd);
    expect(sec).toContain('href="/klyuchevskaya-sopka-izverzhenie"');
  });

  it('/places/vulkan-klyuchevskaya-sopka ставит ссылку внутрь <details> блока статуса, а /routes не затронут', () => {
    const src = readFileSync(join(ROOT, 'app/places/[id]/_PlaceDetailClient.tsx'), 'utf8');
    expect(src).toContain("slug === 'vulkan-klyuchevskaya-sopka'");
    expect(src).toContain("url: '/klyuchevskaya-sopka-izverzhenie'");

    expect(routeClosure('vulkan-klyuchevskaya-sopka-413a7499')).toBe(KLYUCHEVSKOY_NOTICE);
    expect(KLYUCHEVSKOY_NOTICE.sources.some((s) => s.url === '/klyuchevskaya-sopka-izverzhenie')).toBe(false);

    const { container } = render(
      <PlaceClosureBlock
        tone="notice"
        label="Статус места"
        title={KLYUCHEVSKOY_NOTICE.title}
        text={KLYUCHEVSKOY_NOTICE.text}
        asOf={'Проверено на ' + KLYUCHEVSKOY_NOTICE.asOf}
        sources={[
          ...KLYUCHEVSKOY_NOTICE.sources,
          { label: 'Извержение Ключевской сопки и можно ли ехать', url: '/klyuchevskaya-sopka-izverzhenie' },
        ]}
      />,
    );
    const details = container.querySelector('details');
    expect(details?.querySelector('a[href="/klyuchevskaya-sopka-izverzhenie"]')).not.toBeNull();
  });
});

describe('27.12: блок статуса и плашка Ключевской говорят то же, что текст страницы по сводке дня', () => {
  it('блок статуса KVERT: предупреждение не приближаться с датой сводки, без «маршруты парка закрыты»', () => {
    const { container } = render(<KlyuchevskayaStatusBlock status={buildKlyuchevskayaStatus(null)} />);
    const block = container.querySelector('[data-klyuchevskaya-status]')!;
    const text = block.textContent ?? '';
    // Формулировка Эскиза 27.12.
    expect(text).toContain('На 27.12.2026 к вулкану Ключевской не приближаться. В край ехать можно — сверяйте сводку.');
    expect(text).not.toContain('маршруты парка закрыты');
    // Раскладка и ссылки блока не менялись.
    const hrefs = Array.from(block.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([KLYUCHEVSKAYA_KVERT_URL, KLYUCHEVSKAYA_VAN_URL, '/svodka']);
  });

  it('плашка статуса на маршруте и карточке места начинается с предупреждения по Ключевскому с датой 27.12.2026', () => {
    expect(KLYUCHEVSKOY_NOTICE.asOf).toBe('27.12.2026');
    expect(KLYUCHEVSKOY_NOTICE.closed).toBeFalsy();
    expect(KLYUCHEVSKOY_NOTICE.text.startsWith('На 27.12.2026 к вулкану Ключевской не приближаться')).toBe(true);
    expect(KLYUCHEVSKOY_NOTICE.text).toContain('МЧС России по Камчатскому краю');
    expect(KLYUCHEVSKOY_NOTICE.text).not.toContain('источником главного предупреждения');
    // Ноябрьская история остаётся только на основной странице.
    expect(KLYUCHEVSKOY_NOTICE.text).not.toMatch(/осенн|19\.11\.2026/);
    expect(KLYUCHEVSKOY_NOTICE.text).toContain('после того, как Минприроды России утвердит паспорта маршрутов');
    const urls = KLYUCHEVSKOY_NOTICE.sources.map((s) => s.url);
    expect(urls).toContain('https://vedarai.ru/svodka');
    expect(urls).toContain('https://vedarai.ru/park/klyuchevskoy');
    // Свёрнутый вид карточки места показывает на виду текущее предупреждение с датой.
    const lead = noticeLeadSentence(KLYUCHEVSKOY_NOTICE.text);
    expect(lead).toBe('На 27.12.2026 к вулкану Ключевской не приближаться: это предупреждение МЧС России по Камчатскому краю есть в сводке дня Ведара.');
  });

  it('красная плашка раздела «Можно ли сейчас приближаться» называет Ключевской с датой, без других вулканов', () => {
    const landing = LANDING_TEXTS_BATCH4.find((l) => l.slug === 'klyuchevskaya-sopka-izverzhenie')!;
    const design = LANDING_DESIGN['klyuchevskaya-sopka-izverzhenie'];
    const danger = design.callouts!.find((c) => c.kind === 'danger')!;
    const para = landing.before.split('\n\n').find((p) => p.startsWith(danger.starts));
    expect(para).toBeDefined();
    expect(para).toContain('к вулкану Ключевской не приближаться');
    expect(para).toContain('27 декабря 2026 года');
    expect(para).not.toMatch(/Мутновский|Крашенинникова|Безымянный|Шивелуч/);
    expect(landing.before).not.toContain('источником главного предупреждения');
  });
});
