import { describe, it, expect } from 'vitest';
import {
  buildVedarUtmUrl,
  validateVedarUtmUrl,
  normalizeUtmSlug,
  isVedarUrl,
} from '@/lib/pr-studio/utm';

describe('PR-студия: генератор UTM', () => {
  it('ставит ровно три метки нового формата', () => {
    expect(buildVedarUtmUrl({ url: 'https://vedarai.ru/fish/forel', platform: 'dzen', medium: 'article', campaign: 'forel' }))
      .toBe('https://vedarai.ru/fish/forel?utm_source=dzen&utm_medium=article&utm_campaign=forel');
  });

  it('нормализует слаг: регистр, пробелы, кириллица', () => {
    expect(normalizeUtmSlug('  Авачинский Вулкан ')).toBe('avachinskij-vulkan');
    expect(buildVedarUtmUrl({ url: 'https://vedarai.ru/fish', platform: 'VK', medium: 'social', campaign: 'Зимняя Рыбалка' }))
      .toBe('https://vedarai.ru/fish?utm_source=vk&utm_medium=social&utm_campaign=zimnyaya-rybalka');
  });

  it('никогда не добавляет utm_content / utm_term и снимает прежние', () => {
    const out = buildVedarUtmUrl({
      url: 'https://vedarai.ru/fish?utm_content=old&utm_term=x&utm_source=old',
      platform: 'vk', medium: 'social', campaign: 'fish',
    });
    expect(out).not.toContain('utm_content');
    expect(out).not.toContain('utm_term');
    expect(out).toBe('https://vedarai.ru/fish?utm_source=vk&utm_medium=social&utm_campaign=fish');
  });

  it('сохраняет прочие параметры и якорь', () => {
    expect(buildVedarUtmUrl({ url: 'https://vedarai.ru/catalog/tours?month=1#list', platform: 'x', medium: 'social', campaign: 'tours' }))
      .toBe('https://vedarai.ru/catalog/tours?month=1&utm_source=x&utm_medium=social&utm_campaign=tours#list');
  });

  it('ссылку не на vedarai.ru не трогает', () => {
    const ext = 'https://dzen.ru/a/abc';
    expect(buildVedarUtmUrl({ url: ext, platform: 'dzen', medium: 'article', campaign: 'a' })).toBe(ext);
    const lookalike = 'https://vedarai.ru.example.com/fish';
    expect(buildVedarUtmUrl({ url: lookalike, platform: 'dzen', medium: 'article', campaign: 'a' })).toBe(lookalike);
    expect(isVedarUrl('https://www.vedarai.ru/fish')).toBe(true);
  });

  it('недопустимый medium и пустые значения — ошибка, а не тихая метка', () => {
    expect(() => buildVedarUtmUrl({ url: 'https://vedarai.ru/fish', platform: 'vk', medium: 'banner', campaign: 'a' })).toThrow(/utm_medium/);
    expect(() => buildVedarUtmUrl({ url: 'https://vedarai.ru/fish', platform: '', medium: 'social', campaign: 'a' })).toThrow(/utm_source/);
    expect(() => buildVedarUtmUrl({ url: 'https://vedarai.ru/fish', platform: 'vk', medium: 'social', campaign: '  ' })).toThrow(/utm_campaign/);
  });

  it('все четыре medium допустимы', () => {
    for (const medium of ['social', 'article', 'catalog', 'forum']) {
      const out = buildVedarUtmUrl({ url: 'https://vedarai.ru/', platform: 'vc', medium, campaign: 'c' });
      expect(validateVedarUtmUrl(out).ok, medium).toBe(true);
    }
  });
});

describe('PR-студия: проверка UTM', () => {
  it('корректная ссылка', () => {
    const r = validateVedarUtmUrl('https://vedarai.ru/svodka?utm_source=x&utm_medium=social&utm_campaign=agent-ready-safety');
    expect(r.ok).toBe(true);
    expect(r.isVedar).toBe(true);
    expect(r.utm).toEqual({ source: 'x', medium: 'social', campaign: 'agent-ready-safety' });
  });

  it('без UTM — нет трёх меток', () => {
    const r = validateVedarUtmUrl('https://vedarai.ru/svodka');
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(expect.arrayContaining(['нет utm_source', 'нет utm_medium', 'нет utm_campaign']));
  });

  it('частичная UTM', () => {
    const r = validateVedarUtmUrl('https://vedarai.ru/svodka?utm_source=x');
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('нет utm_campaign');
  });

  it('запрещённые utm_content / utm_term', () => {
    expect(validateVedarUtmUrl('https://vedarai.ru/f?utm_source=vk&utm_medium=social&utm_campaign=a&utm_content=b').problems)
      .toContain('запрещённая метка utm_content');
    expect(validateVedarUtmUrl('https://vedarai.ru/f?utm_source=vk&utm_medium=social&utm_campaign=a&utm_term=b').ok).toBe(false);
  });

  it('medium вне списка и ненормализованный слаг', () => {
    expect(validateVedarUtmUrl('https://vedarai.ru/f?utm_source=vk&utm_medium=banner&utm_campaign=a').ok).toBe(false);
    expect(validateVedarUtmUrl('https://vedarai.ru/f?utm_source=vk&utm_medium=social&utm_campaign=Big%20Slug').ok).toBe(false);
  });

  it('http вместо https', () => {
    expect(validateVedarUtmUrl('http://vedarai.ru/f?utm_source=vk&utm_medium=social&utm_campaign=a').problems).toContain('ссылка не по https');
  });

  it('чужой сайт метками не судится', () => {
    const r = validateVedarUtmUrl('https://telegra.ph/abc');
    expect(r.ok).toBe(true);
    expect(r.isVedar).toBe(false);
  });

  it('нераспознанный адрес', () => {
    expect(validateVedarUtmUrl('не адрес').ok).toBe(false);
  });
});

describe('ссылка по http (ревью #4645)', () => {
  it('сборщик отдаёт https, и свой же валидатор её принимает', () => {
    const url = buildVedarUtmUrl({ url: 'http://vedarai.ru/fish?a=1#top', platform: 'vk', medium: 'social', campaign: 'Рыбалка' });
    expect(url.startsWith('https://vedarai.ru/fish?a=1&utm_source=vk')).toBe(true);
    expect(url.endsWith('#top')).toBe(true);
    expect(validateVedarUtmUrl(url).ok).toBe(true);
  });
});

