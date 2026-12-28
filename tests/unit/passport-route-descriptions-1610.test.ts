/**
 * Описания четырнадцати маршрутов по паспортам: миграция 1610 (слово владельца
 * 28.12 «1» — «написать заново 14 описаний по официальным паспортам»).
 * Судит сами тексты: источник — PDF паспорта, догадок и цен нет, вид маршрута
 * и главная опасность названы.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1610_passport_route_descriptions_14.sql'), 'utf-8');
const un = (s: string) => s.replace(/''/g, "'");
const Q = "'((?:[^']|'')*)'";
const ROWS = new Map([...SQL.matchAll(new RegExp(`\\(${Q}, ${Q},\\s*${Q},\\s*${Q}::jsonb\\)`, 'g'))]
  .map((m) => [un(m[1]).replace('visitkamchatka-', ''), { oldStart: un(m[2]), txt: un(m[3]), sources: JSON.parse(un(m[4])) as string[] }]));
const text = (slug: string) => ROWS.get(slug)!.txt;

describe('миграция 1610: описания по паспортам', () => {
  it('четырнадцать маршрутов, источник каждого — PDF его паспорта на официальном сайте', () => {
    expect(ROWS.size).toBe(14);
    for (const [slug, { sources }] of ROWS) {
      expect(sources, slug).toHaveLength(1);
      expect(sources[0], slug).toMatch(/^https:\/\/(visitkamchatka\.ru|www\.vulcanikamchatki\.ru)\/\S+\.pdf$/);
    }
    expect(new Set([...ROWS.values()].map((r) => r.sources[0])).size).toBe(14);
  });

  it('догадок, цен, разметки и рассказчика нет', () => {
    for (const [slug, { oldStart, txt }] of ROWS) {
      expect(txt, slug).not.toMatch(/скорее всего|судя по|вероятно|по всей видимости|предположительно|уникальн|незабываем/i);
      expect(txt, slug).not.toMatch(/₽|руб\.|рубл|\bцена\b|стоимост/i);
      expect(txt, slug).not.toMatch(/по прямой|Ведар|черновик|\*\*|###|\]\(/i);
      expect(oldStart.length, slug).toBeGreaterThan(20);
      expect(txt.startsWith(oldStart), slug).toBe(false);
      expect(txt.length, slug).toBeGreaterThan(300);
      expect(descriptionVoice(txt).voice, slug).toBe('plain');
    }
  });

  it('вид маршрута и длина сказаны верно там, где прежний текст врал', () => {
    expect(text('5-stroyka')).toMatch(/Зимний переход[\s\S]*41 км/);
    expect(text('avachin-centre')).toMatch(/37 км[\s\S]*Восхождения на вулкан в маршруте нет/);
    expect(text('radyg-centre')).toMatch(/внедорожнике[\s\S]*110 км/);
    expect(text('ozero-tolmacheva')).toMatch(/60 км в одну сторону/);
    expect(text('ozero-sinichkino-marshrut')).toMatch(/Петропавловска-Камчатского/);
  });

  it('главная опасность сказана словами', () => {
    expect(text('5-stroyka')).toMatch(/лавиноопасные участки/);
    expect(text('avachin-centre')).toMatch(/чёткой тропы нет/);
    expect(text('calm-waterfall')).toMatch(/камнепад/);
    expect(text('tolbachik')).toMatch(/Воды на маршруте нет/);
    expect(text('vulkan-gorelyy-3d0e808c')).toMatch(/кромка кратера/);
    expect(text('volcano-dygeren')).toMatch(/лавиноопасно/);
    expect(text('radyg-centre')).toMatch(/шесть крупных бродов/);
    expect(text('talov-ist')).toMatch(/отказаться от выхода к Дзендзуру/);
  });

  it('чего в опубликованном паспорте нет, о том сказано, а не додумано', () => {
    expect(text('sem-liman-geyzers')).toMatch(/нет страницы с длиной пути, сроком и сезоном/);
    expect(text('sem-liman-geyzers')).not.toMatch(/\d+\s*(км|дн|час)/);
  });
});
