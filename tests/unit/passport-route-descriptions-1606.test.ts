/**
 * Описания шестидесяти маршрутов по паспортам: миграция 1606 (слово владельца
 * 28.12 «сними выдуманные описания и напиши новые по паспортам»).
 * Судит сами тексты: источник — PDF паспорта, догадок и цен нет, место и
 * опасность названы.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1606_passport_route_descriptions.sql'), 'utf-8');
const un = (s: string) => s.replace(/''/g, "'");
const Q = "'((?:[^']|'')*)'";
const ROWS = new Map([...SQL.matchAll(new RegExp(`\\(${Q}, ${Q},\\s*${Q},\\s*${Q}::jsonb\\)`, 'g'))]
  .map((m) => [un(m[1]).replace('visitkamchatka-', ''), { oldStart: un(m[2]), txt: un(m[3]), sources: JSON.parse(un(m[4])) as string[] }]));
const text = (slug: string) => ROWS.get(slug)!.txt;

describe('миграция 1606: описания по паспортам', () => {
  it('шестьдесят маршрутов, источник каждого — PDF его паспорта', () => {
    expect(ROWS.size).toBe(60);
    for (const [slug, { sources }] of ROWS) {
      expect(sources, slug).toHaveLength(1);
      expect(sources[0], slug).toMatch(/^https:\/\/\S+\.pdf$/i);
    }
    expect(new Set([...ROWS.values()].map((r) => r.sources[0])).size).toBe(60);
  });

  it('три описания, уже стоящие по источникам, не трогаются', () => {
    for (const s of ['vachkazhets-mountain-range-ski', 'vachkazhets-mountain-range-snowmobile', 'lake-topolov-winter']) {
      expect(ROWS.has(s), s).toBe(false);
    }
  });

  it('догадок, цен, разметки и рассказчика нет', () => {
    for (const [slug, { oldStart, txt }] of ROWS) {
      expect(txt, slug).not.toMatch(/скорее всего|судя по|вероятно|по всей видимости|предположительно|уникальная экскурсия|незабываем/i);
      expect(txt, slug).not.toMatch(/₽|руб\.|рубл|\bцена\b|стоимост/i);
      expect(txt, slug).not.toMatch(/по прямой|Ведар|черновик|\*\*|###|\]\(/i);
      if (oldStart) expect(txt.startsWith(oldStart), slug).toBe(false);
      expect(txt.length, slug).toBeGreaterThan(300);
      expect(descriptionVoice(txt).voice, slug).toBe('plain');
    }
  });

  it('место названо верно там, где прежний текст врал', () => {
    expect(text('tumany')).toMatch(/Камбального озера/);
    expect(text('tumany')).not.toMatch(/Мутновск/);
    expect(text('tugumynk')).toMatch(/Курильского озера/);
    expect(text('bear-glade')).toMatch(/Курильского озера/);
    expect(text('zaykin-summer')).toMatch(/гора над долиной реки Паратунки, а не берег моря/);
    expect(text('po-sledam-ber')).toMatch(/Снегоходный поход/);
    expect(text('crystal-waters')).toMatch(/Кроноцкому озеру/);
    expect(text('cheremshanka')).toMatch(/из Эссо/);
  });

  it('главная опасность сказана словами', () => {
    expect(text('viluch-volcano')).toMatch(/лавиноопасный[\s\S]*Связи на всём пути нет/);
    expect(text('dach-summer')).toMatch(/80–90 градусов/);
    expect(text('kuth-kingdom')).toMatch(/камнепад/);
    expect(text('pioner-summer')).toMatch(/военным объектом/);
    expect(text('ipuin')).toMatch(/Когда вулкан очень активен, идти по маршруту запрещено/);
    expect(text('k-dachnym')).toMatch(/ближе 150 метров/);
    expect(text('sup-zavoiko')).toMatch(/высокие волны и прилив/);
    expect(text('uzon-land')).toMatch(/ожогом/);
  });

  it('время для снегохода так и названо', () => {
    for (const s of ['green-lake-winter', 'aagskiye', 'talovsk-centre']) expect(text(s), s).toMatch(/На снегоходе дорога занимает/);
  });
});
