/**
 * Пять видимых правок по макетам Эскиза (01.01, #4994) и пять превью из уточнения.
 * Сторож судит рендер и файлы, не текст исходника.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

import { FishSpeciesNav } from '@/components/fish/FishSpeciesNav';
import { FishIndexFirstSection } from '@/components/fish/FishIndexAbout';
import { VolcanoRouteCompare } from '@/components/routes/VolcanoRouteCompare';
import { HalaktyrDirections } from '@/components/places/HalaktyrDirections';
import { AvachinskyDryRiverLink } from '@/components/landings/AvachinskyDryRiverLink';
import { landingBySlug } from '@/lib/landings/landings';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { buildAvachinskyStatus } from '@/lib/landings/avachinsky-status';
import { AvachinskyLiveStatus } from '@/components/landings/AvachinskyHeroBlocks';
import { LandingContent } from '@/components/landings/LandingContent';
import { defaultOgImages, topicOgImage, topicOgImages, type TopicOgKey } from '@/lib/seo/og-image';
import { metadata as flightsMetadata } from '@/app/flights/page';
import { metadata as homeMetadata } from '@/app/page';

const SPECIES = [
  ['Форель', '/fish/forel'],
  ['Кунджа', '/fish/kundzha'],
  ['Краб', '/fish/krab'],
  ['Кета', '/fish/keta'],
  ['Лосось', '/fish/losos'],
  ['Палтус', '/fish/paltus'],
  ['Хариус', '/fish/kharius'],
  ['Микижа', '/fish/mikizha'],
  ['Все 15 видов', '/fish#kakuyu-rybu'],
] as const;

const TOPIC_KEYS = [
  'fish', 'zima', 'routes', 'goryachie-istochniki', 'ozera-kamchatki',
  'safety', 'map', 'rasteniya', 'derevya-kamchatki', 'weather',
] as const satisfies readonly TopicOgKey[];

function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

describe('макеты Эскиза 01.01', () => {
  it('строка видов на /fish: состав, порядок и якорь', () => {
    const { container } = render(<FishSpeciesNav />);
    const nav = container.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Виды рыб');
    const links = [...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual(SPECIES.map(([label, href]) => [label, href]));
    expect(container.querySelector('a.is-all')?.textContent).toBe('Все 15 видов');
    const section = render(<FishIndexFirstSection />).container.querySelector('#kakuyu-rybu');
    expect(section?.className).toContain('scroll-mt-[calc(var(--header-bottom,64px)+8px)]');
  });

  it('сравнение маршрутов: три строки, прочерки и честный гид', () => {
    const { container } = render(<VolcanoRouteCompare />);
    expect(container.querySelector('h2')?.textContent).toBe('Как выбрать маршрут к вулкану');
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelector('a')?.getAttribute('href'))).toEqual([
      '/routes/vulkan-gorelyy-3d0e808c',
      '/routes/voshozhdenie-na-avachinskij-vulkan',
      '/routes/visitkamchatka-tolbachik',
    ]);
    const text = container.textContent ?? '';
    expect(text).toContain('—');
    expect(text).toContain('В паспорте обязательный гид не указан');
    expect(text).not.toContain('гид не нужен');
    expect(container.querySelectorAll('.volcano-compare-cards a')).toHaveLength(3);
    expect(container.querySelector('.volcano-compare-cards a')?.textContent).toBe('Открыть маршрут');
    expect(text).not.toMatch(/оценк/i);
  });

  it('Халактырский пляж: три шага и источник, без дороги и цен', () => {
    const { container } = render(<HalaktyrDirections />);
    expect(container.querySelector('#kak-dobratsya')).toBeTruthy();
    expect(container.querySelector('h2')?.textContent).toBe(
      'Как добраться до Халактырского пляжа из Петропавловска-Камчатского',
    );
    const steps = [...container.querySelectorAll('li')].map((li) => li.textContent);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('Расстояние.');
    expect(steps[0]).toContain('около 15 км по прямой');
    expect(steps[1]).toContain('На машине.');
    expect(steps[2]).toContain('На такси или с экскурсией.');
    const source = container.querySelector('.halaktyr-source a');
    expect(source?.getAttribute('href')).toBe('https://visitkamchatka.ru/places/khalaktyrskiy-plyazh/');
    expect(source?.textContent).toBe('Visit Kamchatka');
    expect(container.textContent).toContain('проверено 1 января 2027');
    expect(container.textContent).not.toMatch(/автобус|покрыти|₽|таксометр/i);
  });

  it('Авачинский: ссылка на дорогу и четыре шага с выносками', () => {
    const link = render(<AvachinskyDryRiverLink />);
    const a = link.container.querySelector('a');
    expect(a?.getAttribute('href')).toBe('#kak-dobratsya-do-avachinskogo-vulkana');
    expect(a?.textContent).toContain('Дорога через Сухую речку');
    expect(a?.querySelector('[aria-hidden="true"]')?.textContent).toBe('↓');

    const base = landingBySlug('voshozhdenie-na-avachinskij-vulkan');
    const status = buildAvachinskyStatus({ volcano: null, weather: null, safety: null, closure: null });
    const landing = landingWithLiveText(base, []);
    const { container } = render(
      <LandingContent
        landing={landing}
        tours={[]}
        beforeLead={(
          <>
            <AvachinskyLiveStatus status={status} />
            <AvachinskyDryRiverLink />
          </>
        )}
      />,
    );
    const heading = container.querySelector('#kak-dobratsya-do-avachinskogo-vulkana');
    expect(heading?.textContent).toBe('Как добраться до Авачинского вулкана');
    const lead = container.querySelector('[data-landing-lead]');
    const dry = container.querySelector('[data-avacha-dry-river]');
    const statusEl = container.querySelector('[data-avachinsky-live-status]');
    expect(statusEl).toBeTruthy();
    expect(dry).toBeTruthy();
    expect(lead).toBeTruthy();
    expect(statusEl!.compareDocumentPosition(dry!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dry!.compareDocumentPosition(lead!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const h3 = [...container.querySelectorAll('h3')].find((el) => el.textContent === 'Дорога через Сухую речку');
    expect(h3).toBeTruthy();
    const items = h3!.parentElement?.querySelectorAll('h3 + ol > li') ?? h3!.nextElementSibling?.querySelectorAll('li');
    const lis = container.querySelectorAll('h3 + ol > li');
    expect(lis).toHaveLength(4);
    expect(lis[0].textContent).toContain('25–30 км');
    expect(lis[2].textContent).toContain('Сухой речки');
    expect(lis[0].querySelector('a')?.getAttribute('href')).toBe('#source-1');
    expect(lis[2].querySelector('a')?.getAttribute('href')).toBe('#source-2');
    expect(lis[3].querySelector('a[href="#source-7"]')).toBeTruthy();
    expect(container.textContent).toContain('В однодневном туре трансфер на подготовленной машине');
    expect(items).toBeTruthy();
  });

  it('превью 1200×630: адрес, размер и файл', () => {
    for (const key of TOPIC_KEYS) {
      const image = topicOgImage(key);
      expect(topicOgImages(key)).not.toBe(topicOgImages(key));
      expect(image.width).toBe(1200);
      expect(image.height).toBe(630);
      expect(image.url).toBe(`https://vedarai.ru/images/og/${key}-1200x630.jpg`);
      expect(image.alt.length).toBeGreaterThan(10);
      const file = image.url.replace('https://vedarai.ru', '');
      const buf = readFileSync(join(process.cwd(), 'public', file));
      expect(jpegSize(buf)).toEqual({ width: 1200, height: 630 });
    }
    expect(defaultOgImages()[0].url).toBe('/images/og/vedar-1200x630.jpg');
  });

  it('главная и /flights оставляют общую картинку', () => {
    const homeImages = homeMetadata.openGraph?.images;
    const flightImages = flightsMetadata.openGraph?.images;
    const homeUrl = Array.isArray(homeImages) ? homeImages[0] : homeImages;
    const flightUrl = Array.isArray(flightImages) ? flightImages[0] : flightImages;
    const urlOf = (img: unknown) => (typeof img === 'string' ? img : (img as { url?: string } | undefined)?.url);
    expect(urlOf(homeUrl)).toBe('/images/og/vedar-1200x630.jpg');
    expect(urlOf(flightUrl)).toBe('/images/og/vedar-1200x630.jpg');
    expect(flightsMetadata.twitter?.images).toBeUndefined();
  });
});
