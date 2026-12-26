import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parsePublicationsList, platformCode } from '@/lib/pr-studio/publications-import';
import { INSERT_SQL, insertParams, parseArgs } from '../../scripts/import-pr-publications';

const SAMPLE = `# Внешние публикации о Ведар Камчатка

## Соцсети (VK, X, Telegram, MAX и другие)

- **X** — официальный аккаунт @pospkam — https://x.com/pospkam — 200
- **ВКонтакте** — пост: «Новогодние каникулы на Камчатке» (28.11.2026) — https://vk.com/wall-242572461_117 — 200
- **ВКонтакте** — пост: «Восхождение на Авачинский вулкан: тур на лето 2027» (t8, 14.12.2026 Камчатка; t8-vachkazhets пропущен 14.12) — https://vk.com/wall-242572461_129 — опубликовано
- **Bluesky** — пост: приглашение в Дзен-канал Ведара (28.11.2026) — https://bsky.app/profile/vedarai.bsky.social/post/3n3ddhycxec2d — 200

## Статьи и блоги

### dev.to (@vedarai)

- **dev.to** — Kamchatka in winter: what's actually possible — https://dev.to/vedarai/kamchatka-in-winter-whats-actually-possible-5hc3 — 200

## Что проверено и в список не вошло

- **Smithery** — https://www.smithery.ai/servers/tourhabk/vedar — **404**, отдельной карточки нет.
- **mcp.so** — https://mcp.so/server/ru-vedarai-mcp — **404**, в каталоге нас нет.

## WordPress.com (vedarkamchatka.wordpress.com), добавлено 2026-11-21
- 2026-11-14 «Hello World!» (шаблон WP) — https://vedarkamchatka.wordpress.com/2026/11/14/hello-world/

## Каталоги ИИ-сервисов, поданы 2026-11-22 (Камчатка), бесплатно, email flo@vedarai.ru
- Future Tools — заявка отправлена («Tool Submitted!… Matt will review it»), категория Other; ждёт модерации
- AI Tools Directory — пропущен (отбрасывает ИИ-текст)

## Qiita (@vedarkamchatka), добавлено 2026-11-27
- 2026-11-15 «MCPとA2A» — https://qiita.com/vedarkamchatka/items/49b79805f017101e1381

- 27.11.2026 (Камчатка) X: анонс compare_tours https://x.com/i/status/2126250147499692380
- 28.11.2026 (Камчатка) Bluesky: приглашение в Дзен-канал https://bsky.app/profile/vedarai.bsky.social/post/3n3ddhycxec2d
- 29.11.2026 (Камчатка) **Ranken** блог vedar-kamchatka-notes: «Vedar's open MCP server» (EN, tech) https://vedar-kamchatka-notes.ranken.blog/vedars-open-mcp-server — ссылки nofollow ugc
- **Zenn** (ja, tech) — curlで公開MCPサーバーを叩く — https://zenn.dev/vedarai/articles/1b195207d61e78 — опубликовано 2.12
- 05.12.2026 (Камчатка) **X** — тред vedar-mcp v2.10.3 (5 постов) — https://x.com/pospkam/status/2129188640647491700 · https://x.com/pospkam/status/2129189005791048154
- vc.ru «Главные места Камчатки» (Путешествия): https://vc.ru/3257567 — 01.12.2026
- Vava8 (zh, 科技与自然, A2A/MCP, с фото): https://www.vava8.com/index.php?app=index&act=view&id=198697 — 01.12.2026

- 2026-12-20 | Ranken | https://vedar-kamchatka-notes.ranken.blog/rybalka-na-kamchatke-kalendar-forel-mikizha-ceny | target: https://vedarai.ru/fish?utm_source=ranken&utm_medium=article&utm_campaign=rybalka-kamchatka
| 2026-12-21 | ВКонтакте | Пост + ВК Клип | Мини-приложение Ведара в MAX и ИИ-гид Кузьмич (демо-видео) | https://vk.com/wall-242572461_139 | Опубликовано |
| 2026-12-26 | VK Клипы | Дорога к Авачинскому по Сухой речке | https://vk.ru/clip-242572461_456239037 | avachinsky-sukhaya |
- 2026-12-26 | YouTube Shorts | Кекур Чёртов палец на Камчатке | https://youtube.com/shorts/1VaF1LTxY8k | https://vedarai.ru/places/kekur-chyortov-palets?utm_source=youtube&utm_medium=social&utm_campaign=chertov-palets
- 2026-12-26 | AI Agent Pages (каталог, на модерации) | Vedar Kamchatka | https://www.aiagentpages.com/submit | https://vedarai.ru
- **MAX** — пост в канале: «Кекур Чёртов палец» (26.12.2026 10:31 Камчатка; ссылки на https://vedarai.ru/places/kekur-chyortov-palets?utm_source=max&utm_medium=social&utm_campaign=chertov-palets) — https://max.ru/id4101147649_biz/AaKvVJJ1Tuk — mid.ffff — опубликовано
`;

const REAL = '/home/box/shared/publications-list.md';

describe('PR-студия: разбор publications-list.md', () => {
  const res = parsePublicationsList(SAMPLE);

  it('разбирает все форматы строк без нераспознанных', () => {
    expect(res.unparsed).toEqual([]);
    // 22 строки-записи вне раздела «не вошло», одна из них — повтор Bluesky.
    expect(res.records.length + res.duplicates.length).toBe(22);
  });

  it('раздел «Что проверено и в список не вошло» не импортируется, но назван', () => {
    expect(res.skipped).toHaveLength(2);
    expect(res.skipped.every((s) => /не вошло/.test(s.reason))).toBe(true);
    expect(res.records.some((r) => r.url?.includes('smithery'))).toBe(false);
  });

  it('повтор той же публикации не даёт второй записи', () => {
    expect(res.duplicates).toHaveLength(1);
    expect(res.duplicates[0].sourceKey).toContain('bsky.app/profile/vedarai.bsky.social/post/3n3ddhycxec2d');
  });

  it('классическая строка «**Площадка** — заголовок — URL — статус»', () => {
    const r = res.records.find((x) => x.url === 'https://vk.com/wall-242572461_117');
    expect(r?.platform).toBe('vk');
    expect(r?.title).toContain('Новогодние каникулы');
    expect(r?.publishedDate).toBe('2026-11-28');
    expect(r?.status).toBe('published');
  });

  it('«пропущен» в описании другого поста не делает публикацию архивной', () => {
    const r = res.records.find((x) => x.url === 'https://vk.com/wall-242572461_129');
    expect(r?.status).toBe('published');
  });

  it('площадка из заголовка раздела для строк с датой', () => {
    const wp = res.records.find((x) => x.url?.includes('hello-world'));
    expect(wp?.platform).toBe('wordpress_com');
    expect(wp?.title).toBe('Hello World!');
    expect(wp?.publishedDate).toBe('2026-11-14');
    const qiita = res.records.find((x) => x.url?.includes('qiita.com'));
    expect(qiita?.platform).toBe('qiita');
  });

  it('заявки без адреса: статус по тексту, ключ без URL', () => {
    const ft = res.records.find((x) => x.platformLabel === 'Future Tools');
    expect(ft?.url).toBeNull();
    expect(ft?.status).toBe('pending_approval');
    expect(ft?.sourceKey.startsWith('publications-list:nourl:catalog:')).toBe(true);
    const skipped = res.records.find((x) => x.platformLabel === 'AI Tools Directory');
    expect(skipped?.status).toBe('archived');
  });

  it('строки «дата Площадка: …» и площадка с пометкой языка', () => {
    const x = res.records.find((r) => r.url === 'https://x.com/i/status/2126250147499692380');
    expect(x?.platform).toBe('x');
    expect(x?.title).toBe('анонс compare_tours');
    expect(x?.publishedDate).toBe('2026-11-27');
    const zenn = res.records.find((r) => r.url?.includes('zenn.dev'));
    expect(zenn?.title).toBe('curlで公開MCPサーバーを叩く');
    const ranken = res.records.find((r) => r.url === 'https://vedar-kamchatka-notes.ranken.blog/vedars-open-mcp-server');
    expect(ranken?.title).toBe("Vedar's open MCP server");
  });

  it('тред из нескольких адресов — одна запись, остальные адреса сохранены', () => {
    const t = res.records.find((r) => r.url === 'https://x.com/pospkam/status/2129188640647491700');
    expect(t?.extraUrls).toEqual(['https://x.com/pospkam/status/2129189005791048154']);
  });

  it('vc.ru и Vava8 через двоеточие', () => {
    const vc = res.records.find((r) => r.url === 'https://vc.ru/3257567');
    expect(vc?.platform).toBe('vc');
    expect(vc?.title).toBe('Главные места Камчатки');
    expect(vc?.publishedDate).toBe('2026-12-01');
    const v = res.records.find((r) => r.url?.includes('vava8'));
    expect(v?.platform).toBe('vava8');
  });

  it('строки через « | » и таблицы: цель и UTM', () => {
    const ranken = res.records.find((r) => r.url?.includes('rybalka-na-kamchatke-kalendar'));
    expect(ranken?.canonicalUrl).toContain('utm_campaign=rybalka-kamchatka');
    expect(ranken?.utmSource).toBe('ranken');
    expect(ranken?.utmMedium).toBe('article');
    expect(ranken?.utmCampaign).toBe('rybalka-kamchatka');

    const table = res.records.find((r) => r.url === 'https://vk.com/wall-242572461_139');
    expect(table?.title).toBe('Мини-приложение Ведара в MAX и ИИ-гид Кузьмич (демо-видео)');
    expect(table?.platform).toBe('vk');

    const clip = res.records.find((r) => r.url === 'https://vk.ru/clip-242572461_456239037');
    expect(clip?.platform).toBe('vk');
    expect(clip?.title).toBe('Дорога к Авачинскому по Сухой речке');

    const yt = res.records.find((r) => r.url?.includes('youtube.com/shorts'));
    expect(yt?.platform).toBe('youtube_shorts');
    expect(yt?.utmCampaign).toBe('chertov-palets');

    const agent = res.records.find((r) => r.url === 'https://www.aiagentpages.com/submit');
    expect(agent?.status).toBe('pending_approval');
    expect(agent?.platform).toBe('catalog');
  });

  it('адрес публикации MAX — сам пост, а ссылка на vedarai.ru из скобок — цель', () => {
    const m = res.records.find((r) => r.url === 'https://max.ru/id4101147649_biz/AaKvVJJ1Tuk');
    expect(m?.platform).toBe('max');
    expect(m?.canonicalUrl).toContain('utm_source=max');
    expect(m?.utmSource).toBe('max');
  });

  it('ключи source_key уникальны', () => {
    const keys = res.records.map((r) => r.sourceKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('коды площадок', () => {
    expect(platformCode('ВКонтакте (Клип)')).toBe('vk');
    expect(platformCode('X (Article)')).toBe('x');
    expect(platformCode('Дзен')).toBe('dzen');
    expect(platformCode('dev.to')).toBe('devto');
    expect(platformCode('Glama')).toBe('catalog');
  });

  it.runIf(existsSync(REAL))('реальный файл: 232 записи, 231 уникальная, ничего не распознано мимо', () => {
    const real = parsePublicationsList(readFileSync(REAL, 'utf8'));
    expect(real.unparsed).toEqual([]);
    expect(real.records.length + real.duplicates.length).toBe(232);
    expect(real.skipped).toHaveLength(12);
  });
});

describe('PR-студия: скрипт импорта', () => {
  it('dry-run по умолчанию, запись только с --apply', () => {
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--apply']).apply).toBe(true);
    expect(parseArgs(['--file=/tmp/x.md']).file).toBe('/tmp/x.md');
  });

  it('вставка идемпотентна по source_key', () => {
    expect(INSERT_SQL).toMatch(/ON CONFLICT \(source_key\) DO NOTHING/);
  });

  it('параметры вставки идут в порядке колонок', () => {
    const rec = parsePublicationsList(SAMPLE).records.find((r) => r.url?.includes('youtube.com/shorts'))!;
    const p = insertParams(rec);
    expect(p).toHaveLength(11);
    expect(p[0]).toBe(rec.title);
    expect(p[1]).toBe('youtube_shorts');
    expect(p[3]).toBe('2026-12-26T00:00:00+12:00');
    expect(p[10]).toBe(rec.sourceKey);
  });
});
