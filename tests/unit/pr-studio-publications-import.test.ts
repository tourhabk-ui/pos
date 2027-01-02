import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dateFromUrl, parsePublicationsList, platformCode } from '@/lib/pr-studio/publications-import';
import { platformLabel } from '@/lib/pr-studio/platforms';
import { utmSetsIn } from '@/lib/pr-studio/utm-sets';
import { parseArgs } from '../../scripts/import-pr-publications';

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

  it('заявки без адреса: на модерации, а не «ждёт одобрения»; состояние заявки — не заголовок', () => {
    const ft = res.records.find((x) => x.platformLabel === 'Future Tools');
    expect(ft?.url).toBeNull();
    expect(ft?.status).toBe('moderation');
    expect(ft?.title).toBeNull();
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
    expect(v?.title).toBeNull();
  });

  it('строки через « | » и таблицы: цель и UTM', () => {
    const ranken = res.records.find((r) => r.url?.includes('rybalka-na-kamchatke-kalendar'));
    expect(ranken?.canonicalUrl).toContain('utm_campaign=rybalka-kamchatka');
    expect(ranken?.utmSets).toEqual([{ source: 'ranken', medium: 'article', campaign: 'rybalka-kamchatka' }]);
    // Заголовка в строке нет: слова из адреса — не заголовок.
    expect(ranken?.title).toBeNull();

    const table = res.records.find((r) => r.url === 'https://vk.com/wall-242572461_139');
    expect(table?.title).toBe('Мини-приложение Ведара в MAX и ИИ-гид Кузьмич (демо-видео)');
    expect(table?.platform).toBe('vk');

    const clip = res.records.find((r) => r.url === 'https://vk.ru/clip-242572461_456239037');
    expect(clip?.platform).toBe('vk');
    expect(clip?.title).toBe('Дорога к Авачинскому по Сухой речке');

    const yt = res.records.find((r) => r.url?.includes('youtube.com/shorts'));
    expect(yt?.platform).toBe('youtube_shorts');
    expect(yt?.utmSets[0].campaign).toBe('chertov-palets');

    const agent = res.records.find((r) => r.url === 'https://www.aiagentpages.com/submit');
    expect(agent?.status).toBe('moderation');
    expect(agent?.platform).toBe('catalog');
  });

  it('адрес публикации MAX — сам пост, а ссылка на vedarai.ru из скобок — цель', () => {
    const m = res.records.find((r) => r.url === 'https://max.ru/id4101147649_biz/AaKvVJJ1Tuk');
    expect(m?.platform).toBe('max');
    expect(m?.canonicalUrl).toContain('utm_source=max');
    expect(m?.utmSets).toEqual([{ source: 'max', medium: 'social', campaign: 'chertov-palets' }]);
    expect(m?.title).toBe('Кекур Чёртов палец');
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
});

/** Строки формата декабря — те, что первый импорт прочёл неверно (ТЗ владельца 26.12). */
const DECEMBER = `## Декабрь
- **2026-12-26 | X (@pospkam, лонгрид с 3 картинками) | Опубликовано:** [Камчатка зимой: пять дней — без машины](https://x.com/pospkam/status/1) — UTM: \`?utm_source=x&utm_medium=social&utm_campaign=kamchatka-2027\`
- **2026-12-26 | IAI Forum (тема) | Опубликовано:** [Ведар MCP](https://iaiforum.org/t/77) — UTM: utm_source=iaiforum&amp;utm_medium=forum&amp;utm_campaign=mcp
- **2026-12-25 | OA0 (EN) | Опубликовано:** [Vedar — open MCP](https://oa0.com/a/5)
- **2026-12-26 | Хабр (песочница) | Опубликовано:** [Агент бронирует туры: «Кузьмич» и ещё 19 инструментов](https://habr.com/ru/articles/99/) — отправлено на модерацию — UTM: \`utm_source=habr&utm_medium=article&utm_campaign=mcp\` и \`utm_source=habr&utm_medium=article&utm_campaign=kuzmich\`
- **2026-12-24 | DTF (статья) | Опубликовано:** [Камчатка 2027](https://dtf.ru/travel/1-kamchatka) — UTM: https://vedarai.ru/?utm_source=dtf&utm_medium=article&utm_campaign=kamchatka-2027
- **2026-12-24 | mcp.tc (каталог) | Заявка отправлена, ожидает модерации:** https://mcp.tc/submit
- **2026-12-28 | Дзен | Запланировано:** [Новый год на вулкане](https://dzen.ru/a/zz)
- **2026-12-28 | VC | Черновик:** Маршрут на январь
- **ВКонтакте (Клип)** — «Медведь на реке Авача» (26.12.2026; utm_campaign=avacha-medved) — https://vk.com/clip-1_3 — опубликовано
- **Telegram** — [ссылка](https://t.me/x/5) — прошло модерацию 25.12.2026
  UTM: ?utm_source=telegram&utm_medium=social&utm_campaign=a
  - UTM: ?utm_source=telegram&utm_medium=social&utm_campaign=b
| Дата | Площадка | Заголовок | URL | Кампания |
|---|---|---|---|---|
| 2026-12-26 | VK Клипы | Медведь на Аваче | https://vk.ru/clip-1_2 | avacha-medved |
`;

describe('PR-студия: строки, которые первый импорт прочёл неверно', () => {
  const res = parsePublicationsList(DECEMBER);
  const by = (part: string) => {
    const r = res.records.find((x) => (x.url ?? x.title ?? '').includes(part));
    if (!r) throw new Error(`нет записи ${part}`);
    return r;
  };
  const set = (source: string | null, medium: string | null, campaign: string) => ({ source, medium, campaign });

  it('ничего не потеряно, шапка таблицы — не публикация', () => {
    expect(res.unparsed).toEqual([]);
    expect(res.duplicates).toEqual([]);
    expect(res.records).toHaveLength(11);
  });

  it.each([
    ['x.com', 'x', 'Камчатка зимой: пять дней — без машины', 'published'],
    ['iaiforum', 'iaiforum', 'Ведар MCP', 'published'],
    ['oa0', 'oa0', 'Vedar — open MCP', 'published'],
    ['habr', 'habr', 'Агент бронирует туры: «Кузьмич» и ещё 19 инструментов', 'moderation'],
    ['mcp.tc', 'catalog', null, 'moderation'],
    ['dzen', 'dzen', 'Новый год на вулкане', 'scheduled'],
    ['Маршрут на январь', 'vc', 'Маршрут на январь', 'draft'],
    ['clip-1_3', 'vk', 'Медведь на реке Авача', 'published'],
    ['t.me', 'telegram', null, 'published'],
  ])('%s: площадка, полный заголовок, статус', (part, platform, title, status) => {
    const r = by(part);
    expect([r.platform, r.title, r.status]).toEqual([platform, title, status]);
  });

  it('метки: полная ссылка, «?…» в кавычках, без «?», &amp;, строкой ниже и слагом в таблице', () => {
    expect(by('dtf').utmSets).toEqual([set('dtf', 'article', 'kamchatka-2027')]);
    expect(by('x.com').utmSets).toEqual([set('x', 'social', 'kamchatka-2027')]);
    expect(by('iaiforum').utmSets).toEqual([set('iaiforum', 'forum', 'mcp')]);
    expect(by('t.me').utmSets).toEqual([set('telegram', 'social', 'a'), set('telegram', 'social', 'b')]);
    expect(by('clip-1_2').utmSets).toEqual([set(null, null, 'avacha-medved')]);
    expect(by('clip-1_3').utmSets).toEqual([set(null, null, 'avacha-medved')]);
    expect(by('oa0').utmSets).toEqual([]);
  });

  it('несколько наборов меток сохраняются все; обрывок полного набора ничего не добавляет', () => {
    expect(by('habr').utmSets).toEqual([set('habr', 'article', 'mcp'), set('habr', 'article', 'kuzmich')]);
    expect(utmSetsIn('https://vedarai.ru/?utm_source=vk&utm_medium=social&utm_campaign=z (utm_campaign=z)')).toEqual([set('vk', 'social', 'z')]);
    // Метки чужого адреса переходом на сайт не станут.
    expect(utmSetsIn('https://example.com/?utm_source=a&utm_campaign=b')).toEqual([]);
  });

  it('метки в заголовке раздела — у публикаций раздела без своих', () => {
    const r = parsePublicationsList('## Медведь (utm_campaign=avacha-medved)\n- **VK** — Клип один — https://vk.com/clip-7\n- **Дзен** — Статья — https://dzen.ru/a/7 — https://vedarai.ru/?utm_source=dzen&utm_campaign=q');
    expect(r.records.map((x) => x.utmSets)).toEqual([[set(null, null, 'avacha-medved')], [{ source: 'dzen', medium: null, campaign: 'q' }]]);
  });

  it('статусы: «на модерации» разными словами; пройденная модерация — опубликовано', () => {
    const status = (tail: string) => parsePublicationsList(`- **Хабр** — Статья — https://habr.com/1 — ${tail}`).records[0].status;
    for (const t of ['на модерации', 'ожидает модерации', 'ушло на модерацию', 'заявка отправлена', 'pending review']) expect(status(t), t).toBe('moderation');
    for (const t of ['200', 'опубликовано', 'модерация пройдена', 'опубликовано без модерации']) expect(status(t), t).toBe('published');
    expect(status('запланировано на 28.12')).toBe('scheduled');
    expect(status('черновик')).toBe('draft');
  });

  it('несуществующая дата — «не записана», а не отказ базы', () => {
    expect(parsePublicationsList('- **VK** — Пост (31.02.2026) — https://vk.com/w1').records[0].publishedDate).toBeNull();
  });
});

describe('PR-студия: справочник площадок', () => {
  it('разные написания — одна площадка с понятной подписью', () => {
    const label = (raw: string) => platformLabel(platformCode(raw), raw);
    for (const v of ['vk', 'ВК', 'VK Клипы', 'ВКонтакте (Клип)']) expect(label(v), v).toBe('ВКонтакте');
    for (const v of ['dev.to', 'devto', 'dev.to (@vedarai)']) expect(label(v), v).toBe('dev.to');
    expect(label('youtube_shorts')).toBe('YouTube Shorts');
    expect(platformCode('YouTube', 'https://youtube.com/shorts/1')).toBe('youtube_shorts');
    expect(platformCode('YouTube', 'https://youtu.be/1')).toBe('youtube');
  });

  it('незнакомая площадка — своим именем из списка; похожее имя чужую площадку не занимает', () => {
    expect(platformLabel(platformCode('Нью Форум (EN)'), 'Нью Форум (EN)')).toBe('Нью Форум');
    expect(platformCode('xAI Docs')).not.toBe('x');
    expect(platformCode('Maxima')).not.toBe('max');
  });
});

describe('дата из адреса (#5056)', () => {
  it('пост X — по номеру, камчатским днём; WordPress — по пути; прочие и чужие адреса — без даты', () => {
    // Номер собран из 20.12.2026 13:00 UTC: на Камчатке это уже 21 декабря.
    expect(dateFromUrl('https://x.com/vedar/status/2134634923422658617')).toBe('2026-12-21');
    expect(dateFromUrl('https://twitter.com/i/web/status/2134634923422658617?s=20')).toBe('2026-12-21');
    expect(dateFromUrl('https://blog.example.com/2026/10/31/post/')).toBe('2026-10-31');
    for (const url of ['https://blog.example.com/2026/02/31/post/', 'https://x.com/vedar/status/12345',
      'https://notx.com/a/status/2134634923422658617', 'https://vk.com/wall-1_2026', 'https://youtube.com/shorts/abc', null]) {
      expect(dateFromUrl(url), String(url)).toBeNull();
    }
  });
});
