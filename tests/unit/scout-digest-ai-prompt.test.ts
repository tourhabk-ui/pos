/**
 * Промпт поста scout-digest в @ai_hub_money (переписан 30.11).
 *
 * Разбор: канал выдавал канцелярит («может быть полезна для различных задач»),
 * пересказ заголовка («заголовок указывает…»), старые новости без даты
 * и ссылку http://CLAUDE.md/. Причина — роль «40К подписчиков», вода в
 * «Почему важно» и разрешение писать по заголовку. Этот сторож держит
 * новый промпт (блок «Почему важно» снова обязателен, в форме ворот) и
 * температуру; конвейер PR2/PR3 — отдельные правки.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AI_CHANNEL_TEMPERATURE,
  AI_CHANNEL_NO_ARTICLE_TEXT,
  AI_CHANNEL_NO_MATERIALS_REPLY,
  AI_CHANNEL_PROMPT_EXAMPLE_BLOCKS,
  aiChannelPromptExamplePost,
  aiChannelSystemPrompt,
  isAiChannelNoMaterialsReply,
} from '@/lib/agents/scout-digest';
import { AI_CHANNEL_REFERRALS, aiChannelFooter } from '@/lib/notifications/ai-channel-footer';
import { aiPostMaterials, aiPostTooThin } from '@/lib/notifications/ai-post-shape';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';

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

  it('«Почему важно» обязателен в форме, которую узнают ворота', () => {
    expect(PROMPT).toMatch(/«Почему важно» обязателен/);
    expect(PROMPT).toMatch(/<blockquote><b>Почему важно:<\/b>/);
    expect(PROMPT).toMatch(/Если такого шага нет — новость не бери целиком/);
    expect(PROMPT).not.toMatch(/необязательно/);
    expect(PROMPT).not.toMatch(/практический шаг — только если он есть/);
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

  it('примеры из промпта, собранные в пост из 3 блоков, проходят ворота', () => {
    expect(AI_CHANNEL_PROMPT_EXAMPLE_BLOCKS).toHaveLength(3);
    const post = aiChannelPromptExamplePost('30 ноября');
    expect(PROMPT).toContain(post);
    for (const block of AI_CHANNEL_PROMPT_EXAMPLE_BLOCKS) {
      expect(PROMPT).toContain(block);
      expect(block).toMatch(/^<b><a href="/);
      expect(block).toMatch(/<blockquote><b>Почему важно:<\/b>/);
    }
    expect(aiPostMaterials(post)).toHaveLength(3);
    expect(aiPostTooThin(post)).toBeNull();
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

describe('ответ НЕТ МАТЕРИАЛОВ — явный пропуск до судьи', () => {
  it('узнаёт ровно эту фразу (с обёрткой и точкой), длинный текст — нет', () => {
    expect(isAiChannelNoMaterialsReply(AI_CHANNEL_NO_MATERIALS_REPLY)).toBe(true);
    expect(isAiChannelNoMaterialsReply(`  <b>${AI_CHANNEL_NO_MATERIALS_REPLY}</b>.\n`)).toBe(true);
    expect(isAiChannelNoMaterialsReply(`${AI_CHANNEL_NO_MATERIALS_REPLY} и ещё абзац`)).toBe(false);
    expect(isAiChannelNoMaterialsReply(aiChannelPromptExamplePost('30 ноября'))).toBe(false);
  });

  it('код ai_model_no_materials назван и ставится до судьи и процентного гейта', () => {
    expect(SKIP_REASON_LABELS.ai_model_no_materials).toMatch(/НЕТ МАТЕРИАЛОВ/);
    expect(SKIP_REASON_LABELS.ai_model_no_materials).toMatch(/судью не вызывали/);
    expect(SKIP_REASON_LABELS.ai_model_no_materials).not.toBe('ai_model_no_materials');
    expect(PROMPT).toContain(`верни ровно: ${AI_CHANNEL_NO_MATERIALS_REPLY}`);
    expect(SRC).toMatch(/aiSkip = 'ai_model_no_materials'/);
    const skipAt = SRC.indexOf("aiSkip = 'ai_model_no_materials'");
    const percentsAt = SRC.indexOf('unsourcedPercents(aiDigest, aiSignals)');
    const judgeAt = SRC.indexOf('judgeClaims(aiDigest, aiSignals)');
    expect(skipAt).toBeGreaterThan(0);
    expect(percentsAt).toBeGreaterThan(skipAt);
    expect(judgeAt).toBeGreaterThan(skipAt);
  });
});
