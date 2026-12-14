import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  GUIDE_REGISTRY_CUTOVER, checkRegistryUrl, mayAdvertiseAsGuide, readEnforceFlag,
  registryAdvertSql, registryComplete, registryRuleActive, registryView, type GuideRegistryFields,
} from '@/lib/guides/registry-235fz';
import { guidePerformerOf } from '@/lib/guides/registry-performer';

const BEFORE = new Date('2027-02-28T11:59:59Z'); // 28.02 23:59:59 по Камчатке
const AFTER = new Date('2027-02-28T12:00:00Z'); // 01.03 00:00 по Камчатке

const empty: GuideRegistryFields = {
  guide_reg_kind: null, guide_reg_number: null, guide_reg_url: null,
  guide_reg_route_kind: null, guide_reg_route_category: null,
  guide_reg_verified: false, guide_reg_checked_at: null,
};
const guide: GuideRegistryFields = {
  ...empty, guide_reg_kind: 'guide', guide_reg_number: 'TEST-0001',
  guide_reg_url: 'https://example.gov.ru/registry/TEST-0001', guide_reg_verified: true,
  guide_reg_checked_at: '2026-12-15T00:00:00Z',
};
const instructor: GuideRegistryFields = {
  ...guide, guide_reg_kind: 'instructor', guide_reg_route_kind: 'пешеходный', guide_reg_route_category: '2',
};

describe('235-ФЗ: дата и флаг', () => {
  it('переход — 01.03.2027 00:00 по Камчатке', () => {
    expect(GUIDE_REGISTRY_CUTOVER.toISOString()).toBe('2027-02-28T12:00:00.000Z');
    expect(registryRuleActive(BEFORE, 'date')).toBe(false);
    expect(registryRuleActive(AFTER, 'date')).toBe(true);
  });
  it('флаг: on — сразу, off — никогда, прочее — по дате', () => {
    expect(readEnforceFlag('on')).toBe('on');
    expect(readEnforceFlag('off')).toBe('off');
    expect(readEnforceFlag(undefined)).toBe('date');
    expect(registryRuleActive(BEFORE, 'on')).toBe(true);
    expect(registryRuleActive(AFTER, 'off')).toBe(false);
  });
});

describe('235-ФЗ: полнота и показ', () => {
  it('пусто — не полно, строки нет', () => {
    expect(registryComplete(empty)).toBe(false);
    expect(registryView(empty)).toBeNull();
  });
  it('гид: номер + https-ссылка + сверка → строка с номером и ссылкой', () => {
    const v = registryView(guide);
    expect(v?.number).toBe('TEST-0001');
    expect(v?.url).toBe('https://example.gov.ru/registry/TEST-0001');
    expect(v?.routeKind).toBeNull();
  });
  it('без отметки «проверено в реестре» строку не показываем', () => {
    expect(registryView({ ...guide, guide_reg_verified: false })).toBeNull();
  });
  it('инструктор без вида или категории маршрута — не полно', () => {
    expect(registryComplete({ ...instructor, guide_reg_route_category: null })).toBe(false);
    expect(registryView(instructor)?.routeCategory).toBe('2');
  });
  it('ссылка только https, без логина', () => {
    expect(checkRegistryUrl('http://example.gov.ru/x').ok).toBe(false);
    expect(checkRegistryUrl('https://u:p@example.gov.ru/x').ok).toBe(false);
    expect(checkRegistryUrl('javascript:alert(1)').ok).toBe(false);
    expect(checkRegistryUrl('https://example.gov.ru/x')).toEqual({ ok: true, isGovHost: true });
    expect(checkRegistryUrl('https://example.com/x')).toEqual({ ok: true, isGovHost: false });
  });
});

describe('235-ФЗ: правило «без реестра — не рекламируем как гида»', () => {
  it('до перехода гид без сведений виден как раньше', () => {
    expect(mayAdvertiseAsGuide(empty, BEFORE, 'date')).toBe(true);
    expect(registryAdvertSql('p', BEFORE, 'date')).toBe('');
  });
  it('после перехода — только со сверенной полной записью', () => {
    expect(mayAdvertiseAsGuide(empty, AFTER, 'date')).toBe(false);
    expect(mayAdvertiseAsGuide({ ...guide, guide_reg_verified: false }, AFTER, 'date')).toBe(false);
    expect(mayAdvertiseAsGuide(guide, AFTER, 'date')).toBe(true);
    const sql = registryAdvertSql('p', AFTER, 'date');
    expect(sql).toContain('p.guide_reg_verified = TRUE');
    expect(sql).toContain("p.guide_reg_url LIKE 'https://%'");
  });
  it('псевдоним проверяется', () => {
    expect(() => registryAdvertSql('p; drop', AFTER, 'date')).toThrow();
  });
});

describe('235-ФЗ: «Кто проводит» на туре гида', () => {
  const reg = (f: GuideRegistryFields) => new Map([['g1', f]]);
  it('не гид или сведения не прочитались — блок прежний', () => {
    expect(guidePerformerOf(null, 'g1', AFTER)).toBeNull();
    expect(guidePerformerOf(new Map(), 'g1', AFTER)).toBeNull();
  });
  it('сверенная запись — строка реестра (до и после)', () => {
    expect(guidePerformerOf(reg(guide), 'g1', BEFORE)?.mode).toBe('registry');
    expect(guidePerformerOf(reg(guide), 'g1', AFTER)?.mode).toBe('registry');
  });
  it('без записи: до перехода — без изменений, после — нейтральная подпись', () => {
    expect(guidePerformerOf(reg(empty), 'g1', BEFORE)).toBeNull();
    expect(guidePerformerOf(reg(empty), 'g1', AFTER)).toEqual({ mode: 'neutral' });
  });
});

describe('235-ФЗ: миграция 1557 идемпотентна и только добавляет', () => {
  const sql = readFileSync('migrations/1557_guide_registry_235fz.sql', 'utf8');
  it('каждая колонка — ADD COLUMN IF NOT EXISTS, CHECK — через pg_constraint', () => {
    const adds = sql.match(/ADD COLUMN(?! IF NOT EXISTS)/g);
    expect(adds).toBeNull();
    expect(sql).toContain("WHERE conname = 'partners_registry_kind_check'");
  });
  it('ни UPDATE, ни DELETE существующих карточек', () => {
    expect(/^\s*(UPDATE|DELETE|DROP|TRUNCATE)\b/im.test(sql.replace(/--.*$/gm, ''))).toBe(false);
    expect(/DROP\s+(COLUMN|TABLE|CONSTRAINT)/i.test(sql)).toBe(false);
  });
});
