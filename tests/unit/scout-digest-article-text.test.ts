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
  AI_CHANNEL_MIN_ARTICLE_LEFTOVER_WORDS,
  AI_CHANNEL_MIN_ITEMS_WITH_TEXT,
  articleTextIsUsable,
  articleTextLeftover,
  selectAiChannelItemsWithArticleText,
} from '@/lib/agents/scout-digest';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';
import { parseTelegramPreview, telegramPostText } from '@/lib/agents/scout-telegram';

const SRC = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf-8');

const TITLE = 'Cursor 2.1: режим ревью';

describe('порог «нет текста статьи»', () => {
  it('порог — хотя бы 2 слова и 10 знаков остатка, не 20', () => {
    expect(AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS).toBe(10);
    expect(AI_CHANNEL_MIN_ARTICLE_LEFTOVER_WORDS).toBe(2);
    expect(AI_CHANNEL_MIN_ITEMS_WITH_TEXT).toBe(2);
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

  it('короткий факт на 15–18 знаков после заголовка проходит', () => {
    expect(articleTextIsUsable('OpenAI выпустила GPT-5 с контекстом 1M.', 'OpenAI выпустила GPT-5')).toBe(true);
    expect(articleTextIsUsable('Bun 1.3 быстрее Node на 30%.', 'Bun 1.3')).toBe(true);
    expect(articleTextLeftover('OpenAI выпустила GPT-5 с контекстом 1M.', 'OpenAI выпустила GPT-5').length).toBeGreaterThanOrEqual(10);
  });

  it('заголовок снимается по границе слова и во всех вхождениях', () => {
    const leftover = articleTextLeftover('GPT-5o released with voice mode.', 'GPT-5');
    expect(leftover).toMatch(/5o/);
    expect(articleTextIsUsable('GPT-5o released with voice mode.', 'GPT-5')).toBe(true);
    const twice = articleTextLeftover(
      'Claude 5 is out. Claude 5 is out. Adds a 1M context window and new pricing.',
      'Claude 5 is out',
    );
    expect(twice).not.toMatch(/claude 5 is out/);
    expect(articleTextIsUsable(
      'Claude 5 is out. Claude 5 is out. Adds a 1M context window and new pricing.',
      'Claude 5 is out',
    )).toBe(true);
  });

  it('markdown-картинки и ссылки не считаются текстом статьи', () => {
    expect(articleTextIsUsable(
      '# Claude 5 is out\n\n![](https://cdn.example.com/img/cover.png)',
      'Claude 5 is out',
    )).toBe(false);
    expect(articleTextIsUsable(
      '# [Claude 5 is out](https://example.com/claude-5)',
      'Claude 5 is out',
    )).toBe(false);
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
    expect(signalMap).toMatch(/usable\.map\(formatAiChannelSignal\)/);
  });
});

describe('однострочный пост Telegram — тело и есть пост, его не сравнивают с заголовком', () => {
  const LINE = 'Claude Code теперь умеет запускать фоновые задачи и следить за их логами.';
  const HTML = `
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message" data-post="vibecoding_tg/202">
    <div class="tgme_widget_message_text js-message_text">${LINE}</div>
    <a class="tgme_widget_message_date" href="https://t.me/vibecoding_tg/202"><time datetime="2026-11-28T10:00:00+00:00"></time></a>
  </div>
</div>`;

  it('настоящий разбор scout-telegram даёт заголовок = телу, и такой пост проходит', () => {
    const posts = parseTelegramPreview(HTML, 'Vibecoding (Telegram)');
    expect(posts).toHaveLength(1);
    const title = posts[0].title;
    const body = telegramPostText(HTML, posts[0].url);
    expect(title).toBe(LINE);
    expect(body).toBe(LINE);
    expect(body).toBe(title);
    expect(articleTextIsUsable(body, title)).toBe(false);
    expect(articleTextIsUsable(body, title, { telegram: true })).toBe(true);
    const picked = selectAiChannelItemsWithArticleText([{ ...posts[0], text: body }]);
    expect(picked).toHaveLength(1);
    expect(picked[0].url).toBe('https://t.me/vibecoding_tg/202');
  });

  it('пустой текст Telegram по-прежнему непригоден', () => {
    expect(articleTextIsUsable('', LINE, { telegram: true })).toBe(false);
    expect(selectAiChannelItemsWithArticleText([
      { title: LINE, text: '', url: 'https://t.me/vibecoding_tg/202', source: 'Vibecoding (Telegram)' },
    ])).toHaveLength(0);
  });
});
