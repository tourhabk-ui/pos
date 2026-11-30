/**
 * Промпт поста scout-digest в @ai_hub_money (переписан 30.11).
 *
 * Разбор: канал выдавал канцелярит («может быть полезна для различных задач»),
 * пересказ заголовка («заголовок указывает…»), старые новости без даты
 * и ссылку http://CLAUDE.md/. Причина — роль «40К подписчиков», обязательный
 * блок «Почему важно» и разрешение писать по заголовку. Этот сторож держит
 * новый промпт и температуру; конвейер (не звать модель без текста,
 * детерминированная резка шаблонов) — отдельные правки.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AI_CHANNEL_TEMPERATURE,
  AI_CHANNEL_NO_ARTICLE_TEXT,
  aiChannelSystemPrompt,
} from '@/lib/agents/scout-digest';
import { AI_CHANNEL_REFERRALS, aiChannelFooter } from '@/lib/notifications/ai-channel-footer';

const SRC = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf8');
const PROMPT = aiChannelSystemPrompt('30 ноября');

describe('промпт AI-канала (30.11)', () => {
  it('дата выпуска попадает в шапку', () => {
    expect(PROMPT).toContain('<b>AI-дайджест · 30 ноября</b>');
  });

  it('нет роли большого канала, кликбейта и разрешения писать по заголовку', () => {
    expect(PROMPT).not.toMatch(/40[КK] подписчик/);
    expect(PROMPT).not.toMatch(/цепляющий/i);
    expect(PROMPT).not.toMatch(/пиши общо/);
    expect(PROMPT).toMatch(/не пиши по заголовку/);
    expect(PROMPT).toMatch(/НЕ ИСПОЛЬЗУЙ/);
    expect(AI_CHANNEL_NO_ARTICLE_TEXT).toMatch(/НЕ используй/);
    expect(AI_CHANNEL_NO_ARTICLE_TEXT).not.toMatch(/опирайся ТОЛЬКО на заголовок/);
    expect(SRC).toMatch(/withText\.map\(formatAiChannelSignal\)/);
    expect(SRC).not.toMatch(/опирайся ТОЛЬКО на заголовок/);
  });

  it('«Почему важно» не обязателен', () => {
    expect(PROMPT).toMatch(/«Почему важно» — необязательно/);
    expect(PROMPT).not.toMatch(/ОБЯЗАТЕЛЬНЫЙ ФОРМАТ/);
  });

  it('дата материала обязательна и берётся только из сигнала', () => {
    expect(PROMPT).toMatch(/ДАТА МАТЕРИАЛА ОБЯЗАТЕЛЬНА/);
    expect(PROMPT).toMatch(/Бери её только из строки «Дата публикации \(лента\): ГГГГ-ММ-ДД»/);
    expect(PROMPT).toMatch(/Нет этой строки — материал не используй/);
    expect(PROMPT).toMatch(/Старую новость нельзя выдавать за свежую/);
    expect(PROMPT).toMatch(/Не пиши «сегодня\/вчера\/на этой неделе»/);
  });

  it('пример «Так можно» несёт дату в том же виде ГГГГ-ММ-ДД', () => {
    expect(PROMPT).toContain('leanprompt (2026-11-28)');
  });

  it('имена файлов нельзя превращать в ссылки, без дословного мёртвого URL', () => {
    expect(PROMPT).toMatch(/превратить имя файла или путь в ссылку/);
    expect(PROMPT).not.toContain('http://CLAUDE.md/');
  });

  it('примеры «так нельзя» описывают ошибку, а не дают канцелярит для копирования', () => {
    expect(PROMPT).toMatch(/пересказать один заголовок/);
    expect(PROMPT).toMatch(/пустую оценку без даты и без действия/);
    expect(PROMPT).not.toContain('заголовок указывает на случай трудоустройства');
    expect(PROMPT).not.toContain('может быть полезна для различных задач');
  });

  it('температура канала 0.2; число вызовов то же; основной дайджест не тронут', () => {
    expect(AI_CHANNEL_TEMPERATURE).toBe(0.2);
    const channel = SRC.match(
      /callAIQualityOrNull\((?:aiMessages|fix), \{ maxTokens: 1600, temperature: AI_CHANNEL_TEMPERATURE \}\)/g,
    ) ?? [];
    expect(channel).toHaveLength(4);
    const owner = SRC.match(
      /callAIQualityOrNull\((?:messages|fix), \{ maxTokens: 1600 \}\)/g,
    ) ?? [];
    expect(owner).toHaveLength(3);
  });

  it('подвал по-прежнему только карта, без Claude и Manus', () => {
    expect(aiChannelFooter()).toContain('💳 Карта для оплаты AI');
    expect(AI_CHANNEL_REFERRALS).toHaveLength(1);
    const urls = AI_CHANNEL_REFERRALS.map((r) => r.url).join(' ');
    expect(urls).not.toMatch(/claude\.ai\/referral/i);
    expect(urls).not.toMatch(/manus/i);
  });
});
