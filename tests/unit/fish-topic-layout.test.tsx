import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { renderToStaticMarkup } from 'react-dom/server';
import { FISH_FAQ, FISH_SECTIONS, FISH_TEXT_LINKS } from '@/lib/seo/fish-page';
import FishIndexAbout, { FishIndexFirstSection, FishIndexIntro, FishIndexSources, FishKingSalmonNote } from '@/components/fish/FishIndexAbout';
import { FishToday } from '@/components/fish/FishToday';
import { FishPutevka } from '@/components/fish/FishPutevka';
import { iceParagraphFromSections, splitIceParagraph } from '@/lib/fish/ice-paragraph';

describe('компактный /fish: лёд, 112, details, ссылки', () => {
  const html = renderToStaticMarkup(
    <div className="fish-topic">
      <FishIndexIntro />
      <FishToday />
      <FishIndexFirstSection />
      <FishKingSalmonNote />
      <FishPutevka />
      <FishIndexAbout />
      <FishIndexSources />
    </div>,
  );

  it('лёд и 112 видны вне details (EmergencyAction и ссылка на /emergency, без сырого tel:112), абзац не дублируется', () => {
    const ice = splitIceParagraph(iceParagraphFromSections() ?? '');
    expect(ice).not.toBeNull();
    expect(html).not.toContain('tel:112');
    expect(html).toContain('href="/emergency"');
    expect(html).toContain('data-emergency-action');
    expect(html).toContain('href="/sos"');
    expect(html).toContain('безопасным для человека считают лёд');
    expect(html).toContain('Подробнее о наваге');
    let iceLeadInDetails = false;
    for (const part of html.split('<details').slice(1)) {
      const end = part.indexOf('</details>');
      const body = end >= 0 ? part.slice(0, end) : part;
      if (body.includes('безопасным для человека считают лёд')) iceLeadInDetails = true;
    }
    expect(iceLeadInDetails).toBe(false);
    const leadCount = html.split('безопасным для человека считают лёд').length - 1;
    expect(leadCount).toBe(1);
  });

  it('H2 разделов, FAQ слово в слово и без display:none', () => {
    for (const s of FISH_SECTIONS) expect(html, s.id).toContain(s.heading);
    for (const item of FISH_FAQ) {
      expect(html).toContain(item.question);
      expect(html).toContain(item.answer);
    }
    expect(html).not.toMatch(/display\s*:\s*none/);
    expect(html).toContain('FAQPage');
    expect(html).toContain('id="faq"');
    expect(html).toContain('id="putevka"');
  });

  it('ссылки абзацев сохранены, backdrop-filter нет', () => {
    for (const l of FISH_TEXT_LINKS) {
      expect(html).toContain(`href="${l.href}"`);
    }
    expect(html).not.toMatch(/backdrop-filter|fx-glass|backdrop-blur/);
    expect(html).toContain('data-king-salmon-answer');
  });

  it('страница не прячет контент через display:none в css модуля', () => {
    const css = readFileSync('app/fish/fish-topic.css', 'utf8');
    expect(css).not.toMatch(/\.fish-body[^{\n]*\{[^}]*display:\s*none/);
    // Маркер summary и полоса прокрутки чипов могут прятаться; сам текст details — нет.
    expect(css).not.toMatch(/details\.fish-fold \.fish-body[^{]*\{[^}]*display:\s*none/);
  });
});
