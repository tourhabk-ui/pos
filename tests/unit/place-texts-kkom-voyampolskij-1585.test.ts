/**
 * Описания двух мест с заглушкой (Сыщик 26.12): миграция 1585 — ККОМ и
 * вулкан Воямпольский. Тексты утверждены Фло как есть. Держит то же, что
 * партии 1488/1490: у каждого текста есть источники, длина > 150, голос
 * plain, без markdown, цен и служебных фраз; пишет только в пустое или
 * короткое описание и не трогает решение владельца. Музей Лосося отложен
 * решением Фло и в миграцию не входит.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1585_place_texts_kkom_voyampolskij.sql'), 'utf-8');

const KKOM = 'kamchatskij-kraevoj-obedinyonnyj-muzej-kkom';
const VOYAM = 'voyampolskij';
const LOSOS = 'muzej-lososya';

interface Row { slug: string; txt: string; sources: string[] }
function rows(block: string): Row[] {
  const out: Row[] = [];
  const re = /\(\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'::jsonb\)/g;
  for (const m of block.matchAll(re)) {
    const un = (s: string) => s.replace(/''/g, "'");
    out.push({ slug: un(m[1]), txt: un(m[2]), sources: JSON.parse(un(m[3])) });
  }
  return out;
}
const places = rows(SQL);

describe('миграция 1585: описания ККОМ и Воямпольского', () => {
  it('ровно 2 места — ККОМ и Воямпольский; Музей Лосося не затронут', () => {
    expect(places.map((r) => r.slug).sort()).toEqual([KKOM, VOYAM].sort());
    expect(SQL).not.toMatch(new RegExp(`'${LOSOS}'`));
    expect(places.map((r) => r.txt).join('\n')).not.toMatch(/Музей Лосося|Королёва, 58/);
    expect(SQL).not.toMatch(/kamchatka_routes/);
  });

  it('у каждого текста есть источники: ККОМ — culture.ru, visitkamchatka, Википедия; Воямпольский — GVP', () => {
    for (const r of places) {
      expect(r.sources.length, r.slug).toBeGreaterThan(0);
      for (const u of r.sources) expect(u, r.slug).toMatch(/^https:\/\/[^\s]+$/);
    }
    const kkom = places.find((r) => r.slug === KKOM)!;
    expect(kkom.sources.some((u) => u.startsWith('https://ar.culture.ru/'))).toBe(true);
    expect(kkom.sources.some((u) => u.startsWith('https://visitkamchatka.ru/'))).toBe(true);
    expect(kkom.sources.some((u) => u.startsWith('https://ru.wikipedia.org/'))).toBe(true);
    const voyam = places.find((r) => r.slug === VOYAM)!;
    expect(voyam.sources).toContain('https://volcano.si.edu/volcano.cfm?vn=300720');
  });

  it('простые абзацы: длина > 150, голос plain, без markdown, сносок, цен и служебных фраз', () => {
    for (const { slug, txt } of places) {
      expect(txt, slug).not.toMatch(/^#|\*\*|\[\d+\]|\]\(/m);
      expect(txt, slug).not.toMatch(/₽|руб\.|рубл|\bцена\b|стоимост|билет/i);
      expect(txt, slug).not.toMatch(/Ведар|ИдиЛес|idilesom|Википеди|черновик|оставляем|трек/i);
      expect(txt.length, slug).toBeGreaterThan(150);
      expect(descriptionVoice(txt).voice, slug).toBe('plain');
      expect(txt.split('\n'), slug).toHaveLength(3);
    }
  });

  it('тексты — утверждённые Фло: ключевые факты на месте', () => {
    const kkom = places.find((r) => r.slug === KKOM)!;
    expect(kkom.txt.length).toBe(1222);
    expect(kkom.txt).toContain('на Ленинской улице, 20');
    expect(kkom.txt).toContain('в 1911 году');
    // Часы не пишем (слово владельца 26.12): санитарный день меняет расписание.
    expect(kkom.txt).toContain('Режим работы — на официальном сайте музея');
    expect(kkom.txt).not.toMatch(/\d{1,2}:\d{2}|понедельник|вторник|воскресен/i);
    const voyam = places.find((r) => r.slug === VOYAM)!;
    expect(voyam.txt.length).toBe(545);
    expect(voyam.txt).toContain('щитовой вулкан');
    expect(voyam.txt).toContain('Кахтаной, которая стоит в 7 км');
    expect(voyam.txt).toContain('к плейстоцену');
  });

  it('сомнительное не вошло: число предметов и год возвращения ККОМ, высота Воямпольского', () => {
    const text = places.map((r) => r.txt).join('\n');
    expect(text).not.toMatch(/120 тысяч|123 тысяч|150 000|150 тысяч/);
    expect(text).not.toMatch(/1980|1982/);
    expect(text).not.toMatch(/1\s?103|1225|1115|1103/);
    expect(text).not.toMatch(/\d[\d\s]*\sм\b/);
  });

  it('пишет только в пустое или короткое описание и не трогает решение владельца', () => {
    expect(SQL.match(/char_length\(COALESCE\(btrim\(t\.description\), ''\)\) < 300/g)).toHaveLength(1);
    expect(SQL.match(/written_by = 'owner-decision'/g)).toHaveLength(1);
    expect(SQL).toContain("'syshchik-sources'");
    expect(SQL).toContain('INSERT INTO description_provenance');
  });
});
