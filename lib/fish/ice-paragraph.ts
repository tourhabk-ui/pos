import { FISH_SECTIONS } from '@/lib/seo/fish-page';

export const ICE_MARK = 'При происшествии звоните 112.';
export const ICE_START = 'По сообщению ГУ МЧС';

export function splitIceParagraph(text: string): { card: string; rest: string } | null {
  const cut = text.indexOf(ICE_MARK);
  if (cut < 0) return null;
  const end = cut + ICE_MARK.length;
  return { card: text.slice(0, end).trim(), rest: text.slice(end).trim() };
}

export function iceParagraphFromSections(): string | null {
  for (const section of FISH_SECTIONS) {
    for (const p of section.paragraphs) {
      if (p.includes(ICE_START) && p.includes(ICE_MARK)) return p;
    }
  }
  return null;
}

export function iceLead(card: string): string {
  return card.replace(` ${ICE_MARK}`, '').replace(ICE_MARK, '').trim();
}
