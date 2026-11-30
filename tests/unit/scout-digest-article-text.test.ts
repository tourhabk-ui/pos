// @vitest-environment node
/**
 * Канал @ai_hub_money: новость без текста статьи в сигнал не попадает,
 * и модель для неё не вызывается.
 *
 * Тело берётся из fetchArticleText и раньше при пустой строке подменялось
 * пометкой «опирайся ТОЛЬКО на заголовок». Модель писала пост из названия.
 * Порог «нет текста» — тело пустое или почти совпадает с заголовком;
 * обычные короткие новости должны проходить.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS,
  AI_CHANNEL_MIN_ITEMS_WITH_TEXT,
  articleTextIsUsable,
  articleTextLeftover,
  selectAiChannelItemsWithArticleText,
} from '@/lib/agents/scout-digest';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';

const SRC = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf-8');

const TITLE = 'Cursor 2.1: режим ревью';

describe('порог «нет текста статьи»', () => {
  it('порог документирован и достаточен, чтобы отсечь «Читать далее»', () => {
    expect(AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS).toBe(20);
    expect(AI_CHANNEL_MIN_ITEMS_WITH_TEXT).toBe(2);
    expect(articleTextLeftover(`${TITLE}. Читать далее`, TITLE).length).toBeLessThan(AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS);
  });

  it('пустое тело, пробелы и отсутствие строки — непригодны', () => {
    expect(articleTextIsUsable('', TITLE)).toBe(false);
    expect(articleTextIsUsable('   \n\t  ', TITLE)).toBe(false);
    expect(articleTextIsUsable(undefined, TITLE)).toBe(false);
    expect(articleTextIsUsable(null, TITLE)).toBe(false);
  });

  it('тело, почти совпадающее с заголовком, непригодно', () => {
    expect(articleTextIsUsable(TITLE, TITLE)).toBe(false);
    expect(articleTextIsUsable('cursor 2.1 — режим ревью!', TITLE)).toBe(false);
    expect(articleTextIsUsable(`<p>${TITLE}</p>`, TITLE)).toBe(false);
    expect(articleTextIsUsable(`${TITLE}.`, TITLE)).toBe(false);
    expect(articleTextIsUsable(`${TITLE} — Читать далее`, TITLE)).toBe(false);
    expect(articleTextIsUsable(`${TITLE} (Hacker News)`, TITLE)).toBe(false);
    expect(articleTextIsUsable('режим ревью', TITLE)).toBe(false);
  });

  it('обычные короткие новости проходят, даже если в теле есть слова заголовка', () => {
    expect(articleTextIsUsable(
      'Cursor 2.1 добавил режим ревью диффа агентом до коммита.',
      TITLE,
    )).toBe(true);
    expect(articleTextIsUsable(
      'Ollama 0.9 запускает Qwen3 8B на Mac с 16 ГБ памяти без облака.',
      'Ollama 0.9',
    )).toBe(true);
    expect(articleTextIsUsable(
      `${TITLE}. Агент оставляет комментарии прямо в pull request и не коммитит сам.`,
      TITLE,
    )).toBe(true);
    expect(articleTextIsUsable(
      'Команда исправила утечку токенов в трассировке Agents SDK 0.5.1 и просит обновиться.',
      'OpenAI Agents SDK 0.5.1',
    )).toBe(true);
  });

  it('длинная статья с заголовком в начале тоже проходит', () => {
    const body = `${TITLE}. В новой сборке агент читает весь дифф, оставляет комментарии в PR и умеет откатить правку по одному клику. Автор описывает настройку правил ревью в .cursor/rules.`;
    expect(articleTextIsUsable(body, TITLE)).toBe(true);
  });
});

describe('отбор новостей канала', () => {
  const item = (title: string, text: string | undefined) => ({ title, text, source: 'HN', url: 'https://e/a' });

  it('выбрасывает новости без текста и оставляет короткие с сутью', () => {
    const picked = selectAiChannelItemsWithArticleText([
      item(TITLE, ''),
      item(TITLE, 'Cursor 2.1 добавил режим ревью диффа агентом до коммита.'),
      item('Ollama 0.9', 'Ollama 0.9'),
      item('Agents SDK 0.5.1', 'В 0.5.1 исправили утечку токенов в трассировке, её больше не пишут во внешний сервис.'),
    ]);
    expect(picked.map(i => i.title)).toEqual([TITLE, 'Agents SDK 0.5.1']);
  });

  it('если пригодных меньше двух, отбор короче порога — модель звать нельзя', () => {
    const one = selectAiChannelItemsWithArticleText([
      item(TITLE, ''),
      item('Ollama 0.9', 'Ollama 0.9 запускает Qwen3 8B на Mac с 16 ГБ памяти без облака.'),
      item('Bun 1.3', 'Bun 1.3'),
    ]);
    expect(one).toHaveLength(1);
    expect(one.length < AI_CHANNEL_MIN_ITEMS_WITH_TEXT).toBe(true);

    const none = selectAiChannelItemsWithArticleText([
      item(TITLE, ''),
      item('Ollama 0.9', 'Ollama 0.9'),
    ]);
    expect(none).toHaveLength(0);
  });
});

describe('модель без текста статьи не вызывается', () => {
  it('причина ai_no_article_text названа и присваивается до вызова модели', () => {
    expect(SKIP_REASON_LABELS.ai_no_article_text).toMatch(/нет текста статьи/);
    expect(SKIP_REASON_LABELS.ai_no_article_text).not.toBe('ai_no_article_text');
    expect(SRC).toMatch(/aiSkip = 'ai_no_article_text'/);
    const skipAt = SRC.indexOf("aiSkip = 'ai_no_article_text'");
    const callAt = SRC.indexOf('callAIQualityOrNull(aiMessages');
    expect(skipAt).toBeGreaterThan(0);
    expect(callAt).toBeGreaterThan(skipAt);
  });

  it('в сигнал канала идут только отобранные новости с текстом, без подсказки писать по заголовку', () => {
    expect(SRC).toMatch(/selectAiChannelItemsWithArticleText\(withText\)/);
    expect(SRC).toMatch(/const aiSignals = usable/);
    const signalMap = SRC.slice(SRC.indexOf('const aiSignals = usable'), SRC.indexOf("join('\\n\\n---\\n\\n')") + 40);
    expect(signalMap).not.toMatch(/опирайся ТОЛЬКО на заголовок/);
    expect(signalMap).toMatch(/ТЕКСТ СТАТЬИ:\\n\$\{i\.text\}/);
  });
});
