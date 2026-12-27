/**
 * Описания шести маршрутов по источникам вместо догадок: миграция 1600.
 * Судит сами тексты: источник у каждого, догадок нет, неизвестное названо,
 * опасность сказана словами.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1600_six_routes_sourced_texts.sql'), 'utf-8');
const un = (s: string) => s.replace(/''/g, "'");
const Q = "'((?:[^']|'')*)'";
const ROWS = new Map([...SQL.matchAll(new RegExp(`\\(\\s*${Q},\\s*${Q},\\s*${Q},\\s*${Q}::jsonb\\)`, 'g'))]
  .map((m) => [un(m[1]), { oldStart: un(m[2]), txt: un(m[3]), sources: JSON.parse(un(m[4])) as string[] }]));
const text = (slug: string) => ROWS.get(slug)!.txt;

describe('миграция 1600: шесть маршрутов без догадок', () => {
  it('ровно шесть маршрутов, о которых спрашивали владельца', () => {
    expect([...ROWS.keys()].sort()).toEqual([
      'mayak-na-myse-zelenom', 'ozero-topolovoe-marshrut', 'severnyj-proryv-vulkana-tolbachik-marshrut',
      'skitur-na-zajkin-mys', 'smotrovaya-ploshchadka-vid-na-mini-ges', 'yaponskij-most-marshrut',
    ]);
  });

  it('у каждого текста источник; догадок, цен и служебных слов нет', () => {
    for (const [slug, { oldStart, txt, sources }] of ROWS) {
      expect(sources.length, slug).toBeGreaterThan(0);
      for (const u of sources) expect(u, slug).toMatch(/^https?:\/\/\S+$/);
      expect(txt, slug).not.toMatch(/скорее всего|судя по|вероятно|по всей видимости|предположительно|как правило|возможно,/i);
      expect(txt, slug).not.toMatch(/₽|руб\.|рубл|\bцена\b|стоимост/i);
      expect(txt, slug).not.toMatch(/по прямой|Ведар|черновик|\*\*|\]\(/i);
      expect(txt.startsWith(oldStart), slug).toBe(false);
      expect(txt.length, slug).toBeGreaterThan(300);
      expect(descriptionVoice(txt).voice, slug).toBe('plain');
    }
  });

  it('чего в источниках нет, то сказано прямо', () => {
    for (const slug of ROWS.keys()) {
      expect(text(slug), slug).toMatch(/неизвестно|в источниках не|в источниках нет|не установлено/);
    }
  });

  it('Зайкин Мыс — гора у Термального, и лавины названы', () => {
    const t = text('skitur-na-zajkin-mys');
    expect(t).toContain('948 м');
    expect(t).toMatch(/гора, а не берег/);
    expect(t).toMatch(/угроза лавин[\s\S]*лавинный прогноз/);
  });

  it('Северный прорыв: опасный подъём, нет воды и связи, броды', () => {
    const t = text('severnyj-proryv-vulkana-tolbachik-marshrut');
    expect(t).toMatch(/сложным и опасным/);
    expect(t).toMatch(/Воды и телефонной связи на маршруте нет/);
    expect(t).toMatch(/Студёную/);
  });
});
