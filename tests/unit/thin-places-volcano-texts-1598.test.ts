/**
 * Описания восьми мест без текста (LOW_QUALITY у Яндекса): миграция 1598.
 * Судит сами тексты: источник у каждого, числа — принятые на платформе,
 * безопасность названа, а мест без источников в миграции нет.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1598_thin_places_volcano_texts.sql'), 'utf-8');
const un = (s: string) => s.replace(/''/g, "'");
const ROWS = new Map([...SQL.matchAll(/\(\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'::jsonb\)/g)]
  .map((m) => [un(m[1]), { txt: un(m[2]), sources: JSON.parse(un(m[3])) as string[] }]));
const text = (slug: string) => ROWS.get(slug)!.txt;

describe('миграция 1598: тексты мест у вулканов', () => {
  it('восемь мест; тех, о ком источников нет, среди них нет', () => {
    expect([...ROWS.keys()].sort()).toEqual([
      'bezymyannyj', 'fumarola', 'iskustvennaya-fumarola-truba-s-gazom-silno-shumit', 'kanon-opasnyj',
      'krater-zvezda', 'ostryj-tolbachik', 'vulkan-ploskij-tolbachik', 'vulkan-tolbachik',
    ]);
  });

  it('у каждого текста источник, простые абзацы, без цен и служебных слов', () => {
    for (const [slug, { txt, sources }] of ROWS) {
      expect(sources.length, slug).toBeGreaterThan(0);
      for (const u of sources) expect(u, slug).toMatch(/^https:\/\/\S+$/);
      expect(txt, slug).not.toMatch(/^#|\*\*|\[\d+\]|\]\(/m);
      expect(txt, slug).not.toMatch(/₽|руб\.|рубл|\bцена\b|стоимост/i);
      expect(txt, slug).not.toMatch(/Ведар|Википеди|черновик/i);
      // Расстояние до города карточка считает сама по своей точке: второе число с ней разошлось бы.
      expect(txt, slug).not.toMatch(/по прямой/i);
      expect(txt.length, slug).toBeGreaterThan(300);
      expect(descriptionVoice(txt).voice, slug).toBe('plain');
    }
  });

  it('тексты не повторяют друг друга абзацами', () => {
    const paragraphs = [...ROWS.values()].flatMap((r) => r.txt.split('\n'));
    expect(new Set(paragraphs).size).toBe(paragraphs.length);
  });

  it('высота Плоского Толбачика — по каталогу KVERT', () => {
    for (const slug of ['vulkan-tolbachik', 'vulkan-ploskij-tolbachik']) expect(text(slug)).toContain('3085 м по каталогу KVERT');
    expect([...ROWS.values()].map((r) => r.txt).join('\n')).not.toMatch(/3140|3075/);
  });

  it('у выходов газа и каньона опасность сказана словами, а неизвестное названо', () => {
    expect(text('fumarola')).toContain('опасно дышать');
    expect(text('iskustvennaya-fumarola-truba-s-gazom-silno-shumit')).toMatch(/неизвестно[\s\S]*близко нельзя/);
    expect(text('kanon-opasnyj')).toContain('крутые и неустойчивые');
  });
});
