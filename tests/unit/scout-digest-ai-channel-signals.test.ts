/**
 * Сигнал AI-канала: дата ленты в строке, без даты и старьё в модель не идут.
 *
 * Поведение, а не регулярки по промпту: читатель #3971 указал, что publishedAt
 * из ленты в сигнал не попадал, и модели неоткуда было взять обязательную дату.
 */
import { describe, it, expect } from 'vitest';
import {
  AI_CHANNEL_FEED_DATE_LABEL,
  AI_CHANNEL_MAX_ITEMS,
  AI_CHANNEL_NO_ARTICLE_TEXT,
  MAX_ITEM_AGE_DAYS,
  feedDateForSignal,
  formatAiChannelSignal,
  isDatedFreshForChannel,
  pickAiChannelItems,
  type AiChannelFeedItem,
} from '@/lib/agents/scout-digest';

const NOW = Date.parse('2026-11-30T06:00:00Z');

function daysAgo(days: number): string {
  return new Date(NOW - days * 86_400_000).toISOString();
}

function item(over: Partial<AiChannelFeedItem> & { source: string; title?: string }): AiChannelFeedItem {
  return {
    title: over.title ?? `Заголовок ${over.source}`,
    url: over.url ?? `https://example.com/${over.source}`,
    source: over.source,
    ...('publishedAt' in over ? { publishedAt: over.publishedAt } : { publishedAt: daysAgo(1) }),
    ...(over.text ? { text: over.text } : {}),
  };
}

describe('feedDateForSignal', () => {
  it('берёт камчатский день из ленты в виде ГГГГ-ММ-ДД, без выдумки', () => {
    // 00:00 UTC = полдень на Камчатке, тот же календарный день.
    expect(feedDateForSignal('2026-11-28T00:00:00Z')).toBe('2026-11-28');
    expect(feedDateForSignal(undefined)).toBeNull();
    expect(feedDateForSignal('')).toBeNull();
    expect(feedDateForSignal('позавчера')).toBeNull();
  });

  it('вечер UTC — уже следующие сутки на Камчатке, как у шапки выпуска', () => {
    expect(feedDateForSignal('2026-11-28T11:59:00Z')).toBe('2026-11-28');
    expect(feedDateForSignal('2026-11-28T12:00:00Z')).toBe('2026-11-29');
    expect(feedDateForSignal('2026-11-28T15:40:00Z')).toBe('2026-11-29');
  });
});

describe('isDatedFreshForChannel', () => {
  it('окно то же, что у дайджеста: 14 дней', () => {
    expect(MAX_ITEM_AGE_DAYS).toBe(14);
    expect(isDatedFreshForChannel(daysAgo(0), NOW)).toBe(true);
    expect(isDatedFreshForChannel(daysAgo(14), NOW)).toBe(true);
    expect(isDatedFreshForChannel(daysAgo(15), NOW)).toBe(false);
  });

  it('без даты, с кривой датой и из будущего — не в канал', () => {
    expect(isDatedFreshForChannel(undefined, NOW)).toBe(false);
    expect(isDatedFreshForChannel('не дата', NOW)).toBe(false);
    expect(isDatedFreshForChannel(new Date(NOW + 5 * 86_400_000).toISOString(), NOW)).toBe(false);
  });
});

describe('formatAiChannelSignal', () => {
  it('вставляет дату ленты отдельной строкой в том же виде, что требует промпт', () => {
    const text = formatAiChannelSignal({
      source: 'Simon Willison',
      title: 'datasette-mcp 0.4',
      url: 'https://simonwillison.net/2026/Nov/27/datasette-mcp/',
      publishedAt: '2026-11-27T00:00:00Z',
      text: 'Выпуск 0.4 добавляет MCP-сервер.',
    });
    expect(text).toContain(`${AI_CHANNEL_FEED_DATE_LABEL} 2026-11-27`);
    expect(text).toContain('[Simon Willison] datasette-mcp 0.4');
    expect(text).toContain('URL: https://simonwillison.net/2026/Nov/27/datasette-mcp/');
    expect(text).toContain('ТЕКСТ СТАТЬИ:\nВыпуск 0.4 добавляет MCP-сервер.');
    expect(text).not.toMatch(/сегодня|вчера/i);
  });

  it('без разобранной даты строку даты не добавляет и дату не выдумывает', () => {
    const text = formatAiChannelSignal({
      source: 'Habr AI',
      title: 'Статья без даты',
      url: 'https://habr.com/x',
      text: 'Текст есть.',
    });
    expect(text).not.toContain(AI_CHANNEL_FEED_DATE_LABEL);
    expect(text).not.toMatch(/20\d{2}-\d{2}-\d{2}/);
    expect(text).toContain('ТЕКСТ СТАТЬИ:\nТекст есть.');
  });

  it('если текста статьи нет — ставит заглушку «не используй», а не просит писать по заголовку', () => {
    const text = formatAiChannelSignal({
      source: 'Hacker News',
      title: 'I was hired by an AI agent',
      url: 'https://news.ycombinator.com/item?id=1',
      publishedAt: '2026-11-27T00:00:00Z',
    });
    expect(text).toContain(AI_CHANNEL_NO_ARTICLE_TEXT);
    expect(text).not.toMatch(/опирайся ТОЛЬКО на заголовок/);
  });
});

describe('pickAiChannelItems', () => {
  it('в выборку не попадают материалы без даты и старше окна, даже если стоят первыми', () => {
    const items = [
      item({ source: 'Habr AI', title: 'Без даты', publishedAt: undefined }),
      item({ source: 'Hacker News', title: 'Старая', publishedAt: daysAgo(20) }),
      item({ source: 'Simon Willison', title: 'Свежая', publishedAt: daysAgo(1), text: 'Текст.' }),
      item({ source: 'Hugging Face', title: 'Тоже свежая', publishedAt: daysAgo(3) }),
    ];
    const picked = pickAiChannelItems(items, NOW);
    expect(picked.map((i) => i.title)).toEqual(['Свежая', 'Тоже свежая']);
  });

  it('бездатные не занимают лимит: из четырёх свежих и пачки без даты берём три свежих с разных лент', () => {
    const items = [
      item({ source: 'A', title: 'A без даты', publishedAt: undefined }),
      item({ source: 'A', title: 'A свежая 1', publishedAt: daysAgo(1) }),
      item({ source: 'A', title: 'A свежая 2', publishedAt: daysAgo(2) }),
      item({ source: 'B', title: 'B свежая', publishedAt: daysAgo(1) }),
      item({ source: 'C', title: 'C свежая', publishedAt: daysAgo(1) }),
      item({ source: 'D', title: 'D свежая', publishedAt: daysAgo(1) }),
    ];
    const picked = pickAiChannelItems(items, NOW);
    expect(picked).toHaveLength(AI_CHANNEL_MAX_ITEMS);
    expect(picked.map((i) => i.title)).toEqual(['A свежая 1', 'B свежая', 'C свежая']);
    expect(picked.some((i) => i.title.includes('без даты'))).toBe(false);
  });

  it('пустой список, если датированных свежих нет', () => {
    expect(pickAiChannelItems([
      item({ source: 'A', publishedAt: undefined }),
      item({ source: 'B', publishedAt: daysAgo(30) }),
    ], NOW)).toEqual([]);
  });
});
