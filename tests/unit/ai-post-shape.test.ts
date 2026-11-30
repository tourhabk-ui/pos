/**
 * Сторож: в AI-канал уходит выпуск, а не обрывок; вёрстка «Журнал»
 * (27.09); дата — по Камчатке (26.09, «полный кринж для канала 6.8К»).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AI_POST_MIN_BODY_CHARS, AI_POST_MIN_NEW_WORDS, aiPostBodyText, aiPostMaterials, aiPostNewContentWords,
  aiPostShape, aiPostTooThin, endsWithFinishedSentence, kamchatkaDate, toJournalLayout,
} from '@/lib/notifications/ai-post-shape';
import { polishDigest } from '@/lib/text/digest-polish';

/** Пост 26.09 в том виде, в каком он ушёл (без подвала). */
const POST_2609 = `<b>AI-дайджест · 25 сентября</b>

<b>Muse — первый потребительский агент, который опаснее, чем выглядит</b>
Каждый пользователь Muse получает собственную перси`;

const GOOD = `<b>AI-дайджест · 26 сентября</b>

<b>Muse даёт каждому пользователю свою Linux VM</b>
Meta упаковала агента с постоянной машиной в облаке.
<b>Почему важно:</b> агент с состоянием меняет модель угроз.
<a href="https://simonwillison.net/2026/Sep/25/gruber/">Читать →</a>

<b>Altar-1: открытая security-модель из GLM-5.3</b>
Aikido выпустила модель, полученную прунингом до 328 GB.
<b>Почему важно:</b> проверку зависимостей можно гонять локально.
<a href="https://example.com/a?x=1&amp;y=2">Читать →</a>

<blockquote expandable>Третий нюанс без ссылки.</blockquote>`;

describe('материалы поста', () => {
  it('случай 26.09: заголовок без вывода и ссылки — не материал, и пост не выходит', () => {
    expect(aiPostMaterials(POST_2609)).toEqual([]);
    expect(aiPostTooThin(POST_2609)).toMatch(/0 полных материалов/);
  });

  it('два полных материала — выпуск; шапка и цитата материалами не считаются', () => {
    const m = aiPostMaterials(GOOD);
    expect(m.map((x) => x.title)).toEqual([
      'Muse даёт каждому пользователю свою Linux VM',
      'Altar-1: открытая security-модель из GLM-5.3',
    ]);
    expect(m[1].url).toBe('https://example.com/a?x=1&y=2');
    expect(aiPostTooThin(GOOD)).toBeNull();
  });

  it('один полный материал — ещё не выпуск', () => {
    const one = GOOD.split('\n\n').slice(0, 2).join('\n\n');
    expect(aiPostTooThin(one)).not.toBeNull();
  });
});

describe('вёрстка «Журнал» (выбор владельца 27.09)', () => {
  const J = toJournalLayout(GOOD);

  it('заголовок материала — ссылка на статью, строк «Читать →» нет', () => {
    expect(J).toContain('<b><a href="https://simonwillison.net/2026/Sep/25/gruber/">Muse даёт каждому пользователю свою Linux VM</a></b>');
    expect(J).toContain('<b><a href="https://example.com/a?x=1&amp;y=2">Altar-1: открытая security-модель из GLM-5.3</a></b>');
    expect(J).not.toMatch(/Читать/);
  });

  it('«Почему важно» — плашкой цитаты', () => {
    expect(J).toContain('<blockquote><b>Почему важно:</b> агент с состоянием меняет модель угроз.</blockquote>');
  });

  it('шапка и хвостовая цитата не тронуты', () => {
    expect(J.startsWith('<b>AI-дайджест · 26 сентября</b>\n\n')).toBe(true);
    expect(J).toContain('<blockquote expandable>Третий нюанс без ссылки.</blockquote>');
  });

  it('материалы, ссылки и порог выпуска после вёрстки те же', () => {
    expect(aiPostMaterials(J)).toEqual(aiPostMaterials(GOOD));
    expect(aiPostTooThin(J)).toBeNull();
  });

  it('уже свёрстанный пост не меняется (повторный проход — no-op)', () => {
    expect(toJournalLayout(J)).toBe(J);
  });
});

/**
 * Вечерний выпуск 28.09 не вышел с «0 полных материалов». Шаблон 27.09
 * ставит вывод в цитату, и модели свойственно опускать внутренний <b>:
 * цитата и так выделена. Счётчик узнавал вывод только по <b>Почему важно —
 * и пост с двумя полными материалами читался пустым.
 */
const UNBOLD_2809 = `<b>AI-дайджест · 29 сентября</b>

<b><a href="https://a.example/1">Первый материал</a></b>
Вышел релиз инструмента: что изменилось в сборке агентов и как это включить.
<blockquote>Почему важно: вывод для строителя агентов.</blockquote>

<strong><a href="https://a.example/2">Второй материал</a></strong>
Открылся аудит промптов: какие проверки гонять локально перед каждым вызовом.
<blockquote><i>Почему важно:</i> второй вывод.</blockquote>

Почему важно: строкой без тегов тоже вывод.`;

describe('вывод без жирного — всё равно вывод (28.09)', () => {
  it('пост в шаблоне 27.09 без <b> у «Почему важно» — два материала, выпуск', () => {
    expect(aiPostMaterials(UNBOLD_2809).map((m) => m.title)).toEqual(['Первый материал', 'Второй материал']);
    expect(aiPostTooThin(UNBOLD_2809)).toBeNull();
  });

  it('обрывок 26.09 по-прежнему не материал', () => {
    expect(aiPostTooThin(POST_2609)).toMatch(/0 полных материалов/);
  });

  it('вёрстка приводит вывод к одному виду: цитата с жирной меткой', () => {
    const J = toJournalLayout(UNBOLD_2809);
    expect(J).toContain('<blockquote><b>Почему важно:</b> вывод для строителя агентов.</blockquote>');
    expect(J).toContain('<blockquote><b>Почему важно:</b> второй вывод.</blockquote>');
    expect(J).toContain('<blockquote><b>Почему важно:</b> строкой без тегов тоже вывод.</blockquote>');
    expect(J).toContain('<b><a href="https://a.example/2">Второй материал</a></b>');
    expect(J).not.toMatch(/<strong>|<i>Почему/);
    expect(aiPostMaterials(J)).toEqual(aiPostMaterials(UNBOLD_2809));
    expect(toJournalLayout(J)).toBe(J);
  });

  it('форма черновика называет счёт разметки, а не текст', () => {
    const shape = aiPostShape(UNBOLD_2809);
    expect(shape).toMatch(/блоков 4, жирных 3, ссылок 2, «Почему важно» 3, Markdown 0/);
    expect(shape).not.toMatch(/Первый материал/);
    expect(aiPostShape('**Заголовок** и [ссылка](https://x.example)')).toMatch(/Markdown 2/);
  });

  it('отказ по порогу несёт форму черновика до и после чистки хвоста', () => {
    const src = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf8');
    const draft = src.indexOf('const aiDraftShape = aiDigest ? aiPostShape(aiDigest) : null;');
    expect(draft).toBeGreaterThan(0);
    expect(draft).toBeLessThan(src.indexOf('polishDigest(aiDigest, { journal: true })'));
    expect(src).toContain('черновик: ${aiDraftShape}; после чистки хвоста: ${aiPostShape(aiDigest)}');
  });
});

describe('дата выпуска', () => {
  it('вечерний прогон 25.09 в 20:18 UTC — это 26 сентября на Камчатке', () => {
    expect(kamchatkaDate(new Date('2026-09-25T20:18:00Z'), { day: 'numeric', month: 'long' })).toBe('26 сентября');
  });
});

describe('разведчик пользуется этим', () => {
  const src = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf8');

  it('порог выпуска стоит до отправки и называет причину', () => {
    const gate = src.indexOf('aiPostTooThin(aiDigest)');
    const send = src.indexOf('await tgSendRich(aiChannelId');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(send);
    expect(src).toMatch(/aiSkip = 'ai_post_too_thin'/);
  });

  it('вёрстка — после фактчека и до отправки; кнопок под постом нет', () => {
    const layout = src.indexOf('aiDigest = toJournalLayout(aiDigest);');
    expect(layout).toBeGreaterThan(src.indexOf('aiPostTooThin(aiDigest)'));
    expect(layout).toBeLessThan(src.indexOf('await tgSendRich(aiChannelId'));
    expect(src).toContain('await tgSendRich(aiChannelId, aiPost, undefined, coverUrl,');
    expect(src).not.toMatch(/aiItems\s*\.filter\(i => i\.url\)\s*\.slice\(0, 3\)/);
  });

  it('ни одной даты по часам сервера', () => {
    expect(src).not.toMatch(/new Date\(\)\.toLocaleDateString\('ru-RU'/);
  });
});


const TWO_WITHOUT_WHY = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a.example/1">Namazu Small на базе Nemotron</a></b>
Sakana AI 2026-11-27 представила модель Namazu Small: 30 миллиардов параметров, база Nemotron 3 Nano.

<b><a href="https://a.example/2">Аудит промптов leanprompt</a></b>
leanprompt (2026-11-28) проверил 32 репозитория и нашёл 203 проблемы с кэшем промптов.
`;

const TITLE_AND_LINK_ONLY = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a.example/1">Первый заголовок без тела</a></b>

<b><a href="https://a.example/2">Второй заголовок без тела</a></b>
`;

const STUB_BODY = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a.example/1">Первый</a></b>
Новость.

<b><a href="https://a.example/2">Второй</a></b>
Ещё новость.
`;

describe('полнота материала без обязательного «Почему важно» (30.11)', () => {
  it('два блока с заголовком, содержательным текстом и ссылкой — выпуск, даже без «Почему важно»', () => {
    expect(aiPostMaterials(TWO_WITHOUT_WHY).map((m) => m.title)).toEqual([
      'Namazu Small на базе Nemotron',
      'Аудит промптов leanprompt',
    ]);
    expect(aiPostTooThin(TWO_WITHOUT_WHY)).toBeNull();
    expect(TWO_WITHOUT_WHY).not.toMatch(/Почему важно/);
  });

  it('после вёрстки «Журнал» счёт материалов тот же', () => {
    const J = toJournalLayout(TWO_WITHOUT_WHY);
    expect(aiPostMaterials(J)).toEqual(aiPostMaterials(TWO_WITHOUT_WHY));
    expect(aiPostTooThin(J)).toBeNull();
  });

  it('заголовок со ссылкой без текста — не материал, пост не выходит', () => {
    expect(aiPostMaterials(TITLE_AND_LINK_ONLY)).toEqual([]);
    expect(aiPostTooThin(TITLE_AND_LINK_ONLY)).toMatch(/0 полных материалов \(заголовок, содержательный текст, ссылка\)/);
  });

  it('короткая заглушка вместо текста не дотягивает до материала', () => {
    expect(aiPostBodyText(STUB_BODY.split('\n\n')[1], 'Первый').length).toBeLessThan(AI_POST_MIN_BODY_CHARS);
    expect(aiPostMaterials(STUB_BODY)).toEqual([]);
    expect(aiPostTooThin(STUB_BODY)).not.toBeNull();
  });

  it('обрывок 26.09 по-прежнему не материал: нет ссылки и нет законченного текста', () => {
    expect(aiPostMaterials(POST_2609)).toEqual([]);
    expect(aiPostTooThin(POST_2609)).toMatch(/0 полных материалов/);
  });
});

const TRUNCATED_AFTER_LINK = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a/1">Первый</a></b>
Sakana AI 2026-11-27 представила модель Namazu Small: 30 миллиардов параметров, база Nemotron 3 Nano.

<b><a href="https://a/2">Второй</a></b>
Компания выпустила новую версию инструмента, которая позв`;

const HEADLINE_REPEAT = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a/1">Anthropic выпустила Claude Code 3.0 для всех</a></b>
Anthropic выпустила Claude Code 3.0 для всех.

<b><a href="https://a/2">OpenAI открыла новый API для агентов</a></b>
openai открыла новый API для агентов!
`;

const LONG_DISCLAIMER = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a/1">Первый релиз</a></b>
Подробностей нет: текст статьи недоступен в источнике.

<b><a href="https://a/2">Второй релиз</a></b>
Нет данных.
`;

const TITLE_PLUS_SUBSTANCE = `<b>AI-дайджест · 30 ноября</b>

<b><a href="https://a/1">Anthropic выпустила Claude Code 3.0 для всех</a></b>
Anthropic выпустила Claude Code 3.0 для всех. Доступ открыли без очереди, и лимиты запросов подняли в два раза.

<b><a href="https://a/2">OpenAI открыла новый API для агентов</a></b>
OpenAI открыла новый API для агентов. Документация уже в репозитории, ключ выдаётся в кабинете разработчика.
`;

describe('обрыв и пустое тело после снятия обязательного «Почему важно» (30.11)', () => {
  it('обрыв после заголовка-ссылки — не материал, пост не выходит', () => {
    expect(endsWithFinishedSentence('Компания выпустила новую версию инструмента, которая позв')).toBe(false);
    expect(aiPostMaterials(TRUNCATED_AFTER_LINK).map((m) => m.title)).toEqual(['Первый']);
    expect(aiPostTooThin(TRUNCATED_AFTER_LINK)).not.toBeNull();
  });

  it('после polishDigest оборванный хвост и оставшийся заголовок-ссылка уходят, выпуск не проходит', () => {
    const { text, dropped } = polishDigest(TRUNCATED_AFTER_LINK, { journal: true });
    expect(dropped.some((d) => /которая позв/.test(d))).toBe(true);
    expect(text).not.toMatch(/которая позв/);
    expect(text).not.toMatch(/href="https:\/\/a\/2"/);
    expect(aiPostMaterials(text).map((m) => m.title)).toEqual(['Первый']);
    expect(aiPostTooThin(text)).not.toBeNull();
  });

  it('тело, которое только повторяет заголовок — не материал', () => {
    const first = HEADLINE_REPEAT.split('\n\n')[1];
    expect(aiPostBodyText(first, 'Anthropic выпустила Claude Code 3.0 для всех')).toBe('');
    expect(aiPostMaterials(HEADLINE_REPEAT)).toEqual([]);
    expect(aiPostTooThin(HEADLINE_REPEAT)).not.toBeNull();
  });

  it('длинная заглушка «текст недоступен» / «нет данных» — пустое тело, весь блок не материал', () => {
    expect(aiPostBodyText(LONG_DISCLAIMER.split('\n\n')[1], 'Первый релиз')).toBe('');
    expect(aiPostMaterials(LONG_DISCLAIMER)).toEqual([]);
    expect(aiPostTooThin(LONG_DISCLAIMER)).not.toBeNull();
  });

  it('повтор заголовка плюс отдельная суть на 40+ знаков — материал', () => {
    expect(aiPostMaterials(TITLE_PLUS_SUBSTANCE).map((m) => m.title)).toEqual([
      'Anthropic выпустила Claude Code 3.0 для всех',
      'OpenAI открыла новый API для агентов',
    ]);
    expect(aiPostTooThin(TITLE_PLUS_SUBSTANCE)).toBeNull();
    const first = TITLE_PLUS_SUBSTANCE.split('\n\n')[1];
    const body = aiPostBodyText(first, 'Anthropic выпустила Claude Code 3.0 для всех');
    expect(body.length).toBeGreaterThanOrEqual(AI_POST_MIN_BODY_CHARS);
    expect(body).toMatch(/Доступ открыли/);
    expect(body).not.toMatch(/Anthropic выпустила Claude Code 3\.0 для всех/i);
    expect(endsWithFinishedSentence(body)).toBe(true);
  });
});

function journalPost(blocks: Array<{ title: string; body: string; href?: string }>): string {
  const head = '<b>AI-дайджест · 30 ноября</b>';
  const parts = blocks.map((b, i) =>
    `<b><a href="${b.href ?? `https://a/${i + 1}`}">${b.title}</a></b>\n${b.body}`,
  );
  return `${[head, ...parts].join('\n\n')}\n`;
}

const DISCLAIMER_FIRST_SENTENCES = [
  'Подробностей нет, в источнике есть только название релиза и дата выхода.',
  'Нет данных о том, что именно изменилось в этом релизе.',
  'Деталей нет, в источнике опубликован только заголовок новости.',
  'Подробности в источнике не раскрываются, известно только название.',
  'Информации о релизе пока нет, ждём официального анонса компании.',
  'Текст статьи не загрузился…',
  'Полный текст материала недоступен, судить о деталях сложно.',
];

describe('заглушки и служебный повтор (отчёт читателя №3)', () => {
  it.each(DISCLAIMER_FIRST_SENTENCES)('первое предложение-заглушка — весь блок не материал: %s', (body) => {
    const post = journalPost([
      { title: 'Первый релиз', body },
      { title: 'Второй релиз', body },
    ]);
    expect(aiPostBodyText(`<b><a href="https://a/1">Первый релиз</a></b>\n${body}`, 'Первый релиз')).toBe('');
    expect(aiPostMaterials(post)).toEqual([]);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  it('заголовок + дата + источник + «подробности по ссылке» — не материал', () => {
    const post = journalPost([
      { title: 'Claude Code 3.0', body: 'Claude Code 3.0 (2026-11-28, Hacker News): подробности по ссылке в заголовке.' },
      { title: 'Другой релиз', body: 'Другой релиз (2026-11-28, Hacker News): подробности по ссылке в заголовке.' },
    ]);
    expect(aiPostMaterials(post)).toEqual([]);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  it('повтор заголовка, затем только дата публикации и источник — не материал', () => {
    const post = journalPost([
      {
        title: 'Anthropic выпустила Claude Code 3.0 для всех',
        body: 'Anthropic выпустила Claude Code 3.0 для всех. Дата публикации 2026-11-28, источник Hacker News.',
      },
      {
        title: 'OpenAI открыла новый API для агентов',
        body: 'OpenAI открыла новый API для агентов. Дата публикации 2026-11-28, источник Reddit.',
      },
    ]);
    expect(aiPostMaterials(post)).toEqual([]);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  it('предложение кончается версией или процентом — выпуск', () => {
    const post = journalPost([
      { title: 'Новый инструмент сборки', body: 'Компания выпустила стабильную ветку инструмента в версии 0.5.1.' },
      { title: 'Рост точности модели', body: 'На открытом бенчмарке точность модели выросла на 72% по сравнению с прошлым выпуском.' },
    ]);
    expect(aiPostMaterials(post)).toHaveLength(2);
    expect(aiPostTooThin(post)).toBeNull();
    expect(endsWithFinishedSentence('Компания выпустила стабильную ветку инструмента в версии 0.5.1.')).toBe(true);
    expect(endsWithFinishedSentence('На открытом бенчмарке точность модели выросла на 72% по сравнению с прошлым выпуском.')).toBe(true);
  });

  it('короткий честный блок с реальной сутью в «Почему важно» — выпуск', () => {
    const post = journalPost([
      {
        title: 'MCP в Cursor',
        body: 'Добавлен MCP.\n<blockquote>Почему важно: локальный сервер поднимается одной командой и не требует облака.</blockquote>',
      },
      {
        title: 'Локальный запуск',
        body: 'Запуск без облака.\n<blockquote>Почему важно: ключ хранится у себя, запросы не уходят на чужой сервер.</blockquote>',
      },
    ]);
    const first = post.split('\n\n')[1];
    const body = aiPostBodyText(first, 'MCP в Cursor');
    expect(body.length).toBeGreaterThanOrEqual(AI_POST_MIN_BODY_CHARS);
    expect(aiPostNewContentWords(body).length).toBeGreaterThanOrEqual(AI_POST_MIN_NEW_WORDS);
    expect(aiPostMaterials(post)).toHaveLength(2);
    expect(aiPostTooThin(post)).toBeNull();
  });

  it('канал вызывает polishDigest в режиме «Журнал», дайджест владельцу — без него', () => {
    const src = readFileSync(join(process.cwd(), 'lib/agents/scout-digest.ts'), 'utf8');
    expect(src).toMatch(/polishDigest\(aiDigest,\s*\{\s*journal:\s*true\s*\}\)/);
    expect(src).toMatch(/polishDigest\(digest\)/);
    expect(src).not.toMatch(/polishDigest\(digest,/);
  });
});

describe('эвристика заглушки и хорошие посты (отчёт читателя №4)', () => {
  it('повтор заголовка с версией 3.0, затем «Подробностей пока нет» — не материал', () => {
    const title = 'Claude Code 3.0 вышел для всех';
    const body = 'Claude Code 3.0 вышел для всех. Подробностей пока нет, ждём официального анонса и документации.';
    const post = journalPost([
      { title, body },
      { title: 'Другой релиз 3.0 вышел для всех', body: `Другой релиз 3.0 вышел для всех. Подробностей пока нет, ждём официального анонса и документации.` },
    ]);
    expect(aiPostBodyText(`<b><a href="https://a/1">${title}</a></b>\n${body}`, title)).toBe('');
    expect(aiPostMaterials(post)).toEqual([]);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  it('повтор заголовка с датой и источником, затем «Подробностей нет» — не материал', () => {
    const title = 'Claude Code 3.0 вышел 2026-11-28 на Hacker News';
    const body = 'Claude Code 3.0 вышел 2026-11-28 на Hacker News. Подробностей нет, ждём анонса и документации от команды.';
    const post = journalPost([
      { title, body },
      {
        title: 'Другой релиз 3.0 вышел 2026-11-28 на Hacker News',
        body: 'Другой релиз 3.0 вышел 2026-11-28 на Hacker News. Подробностей нет, ждём анонса и документации от команды.',
      },
    ]);
    expect(aiPostBodyText(`<b><a href="https://a/1">${title}</a></b>\n${body}`, title)).toBe('');
    expect(aiPostMaterials(post)).toEqual([]);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  const GOOD_READER4: Array<{ id: string; title: string; body: string }> = [
    {
      id: 'G1',
      title: 'Cursor добавил ревью в диффе',
      body: 'Cursor 2.1 (2026-11-27) добавил режим ревью: агент оставляет комментарии прямо в диффе.',
    },
    {
      id: 'G6',
      title: 'Ключи хранятся в keychain',
      body: 'Утечки данных больше нет: с 2026-11-27 ключи хранятся в локальном keychain, а не на сервере.',
    },
    {
      id: 'G7',
      title: 'Zed работает без сети',
      body: 'Ассистент Zed (2026-11-27) теперь работает офлайн, раньше без сети он был недоступен.',
    },
    {
      id: 'G8',
      title: 'mailparse экономит токены',
      body: 'Библиотека mailparse (2026-11-26) читает только заголовок письма, тело не грузит, и так экономит токены.',
    },
  ];

  it.each(GOOD_READER4)('$id: хороший блок не отсекается', ({ title, body }) => {
    const post = journalPost([
      { title, body },
      { title: `${title} ещё раз`, body },
    ]);
    expect(aiPostMaterials(post)).toHaveLength(2);
    expect(aiPostTooThin(post)).toBeNull();
  });

  it('хорошие блоки с «Почему важно» (G6–G8) проходят — не хуже main', () => {
    const withWhy = (b: string) => `${b}\n<blockquote>Почему важно: это меняет сборку агента на своей машине.</blockquote>`;
    const post = journalPost(
      GOOD_READER4.filter((g) => g.id !== 'G1').map((g) => ({ title: g.title, body: withWhy(g.body) })),
    );
    expect(aiPostMaterials(post)).toHaveLength(3);
    expect(aiPostTooThin(post)).toBeNull();
  });

  it.each([
    [
      'данных больше нет',
      'Ключи в keychain',
      'Утечки данных больше нет: с 2026-11-27 ключи хранятся в локальном keychain, а не на сервере.',
    ],
    [
      'был недоступен',
      'Zed офлайн',
      'Ассистент Zed (2026-11-27) теперь работает офлайн, раньше без сети он был недоступен.',
    ],
    [
      'только заголовок письма',
      'mailparse',
      'Библиотека mailparse (2026-11-26) читает только заголовок письма, тело не грузит, и так экономит токены.',
    ],
    [
      'не удалось получить ключ',
      'Сборка падает на старте',
      'Не удалось получить ключ API из keychain, поэтому сборка падает на старте и не доходит до тестов.',
    ],
  ])('слово есть, но это не заглушка: %s', (_label, title, body) => {
    const post = journalPost([
      { title, body },
      { title: `${title} (повтор)`, body },
    ]);
    expect(aiPostBodyText(`<b><a href="https://a/1">${title}</a></b>\n${body}`, title).length)
      .toBeGreaterThanOrEqual(AI_POST_MIN_BODY_CHARS);
    expect(aiPostMaterials(post)).toHaveLength(2);
    expect(aiPostTooThin(post)).toBeNull();
  });

  it('обрывок с многоточием на полуфразе — не законченное предложение', () => {
    expect(endsWithFinishedSentence('…которая позволяет запускать…')).toBe(false);
    expect(endsWithFinishedSentence('которая позволяет запускать…')).toBe(false);
    expect(endsWithFinishedSentence('Компания пока молчит…')).toBe(true);
    const post = journalPost([
      { title: 'Первый релиз', body: 'Компания выпустила стабильную ветку инструмента в версии 0.5.1.' },
      { title: 'Второй', body: '…которая позволяет запускать…' },
    ]);
    expect(aiPostMaterials(post).map((m) => m.title)).toEqual(['Первый релиз']);
    expect(aiPostTooThin(post)).not.toBeNull();
  });

  it('пустые скобки после вычета даты не идут в счёт 40 знаков', () => {
    const body = aiPostBodyText(
      '<b><a href="https://a/1">Cursor добавил ревью в диффе</a></b>\nCursor 2.1 (2026-11-27) добавил режим ревью: агент оставляет комментарии прямо в диффе.',
      'Cursor добавил ревью в диффе',
    );
    expect(body).not.toMatch(/\(\s*\)/);
    expect(body).toMatch(/2\.1/);
    expect(aiPostNewContentWords(body).length).toBeGreaterThanOrEqual(AI_POST_MIN_NEW_WORDS);
  });
});
