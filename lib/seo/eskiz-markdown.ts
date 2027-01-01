/** Markdown-представление блоков Эскиза №15, 17, 68 и 70. Данные общие с HTML. */
import {
  AVACHINSKY_WAYS,
  FISH_FORMATS,
  HOT_SPRINGS,
  WINTER_CLOTHES,
  WINTER_MONTHS,
} from '@/lib/seo/eskiz-blocks';
import { parseArticleMarkdown, type Inline } from '@/lib/articles/markdown';
import type { Article } from '@/lib/articles/queries';

const SITE = 'https://vedarai.ru';

function mdLink(text: string, href: string): string {
  const url = href.startsWith('/') && !href.startsWith('//') ? SITE + href : href;
  return `[${text}](${/[()]/.test(url) ? '<' + url + '>' : url})`;
}

function refs(values?: readonly number[]): string {
  return (values ?? []).map((n) => `[${n}]`).join('');
}

function springValue(field: { text: string; refs?: number[] } | null): string {
  return field ? field.text + refs(field.refs) : '—';
}

function hotSpringsMarkdown(): string {
  return [
    mdLink('Все места подборки «Горячие источники» →', '/collections/goryachie-istochniki'),
    ...HOT_SPRINGS.map((s) => [
      `- **${mdLink(s.name, s.href)}**`,
      `  - По прямой от города: ${springValue(s.distance)}`,
      `  - Купание: ${springValue(s.bathing)}`,
      `  - Как добраться: ${springValue(s.access)}`,
      `  - ${mdLink('Карточка места и карта →', s.href)}`,
    ].join('\n')),
  ].join('\n\n');
}

function winterMonthsMarkdown(): string {
  return [
    '## Какой зимний месяц выбрать?',
    'Средние многолетние температуры, не прогноз: Петропавловск-Камчатский и Эссо.',
    WINTER_MONTHS.map((m) => [
      '- **' + m.name + '**',
      '  - Петропавловск: ' + m.pk,
      '  - Эссо: ' + m.esso,
      '  - Чем заняться: ' + m.act,
      '  - ' + mdLink(m.link, m.href),
    ].join('\n')).join('\n\n'),
  ].join('\n\n');
}

function winterClothesMarkdown(): string {
  return [
    '## Что надеть на Камчатке зимой?',
    'Настоящая зимняя экипировка, а не городская куртка:',
    WINTER_CLOTHES.map((item) => `- ${item}`).join('\n'),
    mdLink('Что взять зимой — полный список →', '/chto-vzyat-s-soboj-na-kamchatku#chto-vzyat-zimoj'),
  ].join('\n\n');
}

export function fishFormatsMarkdown(): string {
  return [
    '## Три формата рыбалки',
    FISH_FORMATS.map((f) => `- **${f.title}** — ${f.text} ${mdLink(f.link, '/fish' + f.href)}`).join('\n'),
  ].join('\n\n');
}

export function addAvachinskyMarkdownBlocks(md: string): string {
  const ways = [
    '### Способы добраться и условия',
    [
      '| Способ добраться | Условия |',
      '|---|---|',
      ...AVACHINSKY_WAYS.map((w) => `| ${w.way} | ${w.cond}${refs(w.refs)} |`),
    ].join('\n'),
  ].join('\n\n');
  const path = '/voshozhdenie-na-avachinskij-vulkan';
  const before = [
    '## Что сделать перед выходом?',
    [
      `1. ${mdLink('Оформить разрешение парка', path + '#nuzhno-li-razreshenie')} — маршрут на вершину в природном парке «Налычево» требует разрешения.`,
      `2. ${mdLink('Зарегистрироваться в МЧС', path + '#nuzhno-li-registrirovatsya-v-mchs')} — не позднее чем за 10 рабочих дней до выхода.`,
      `3. Проверить перед выходом: ${mdLink('Сводка дня', '/svodka')} ${mdLink('Погода на Авачинском', '/weather/avachinsky')}`,
    ].join('\n'),
  ].join('\n\n');

  let result = md;
  const insertions: Array<[string, string]> = [
    ['## Насколько сложно подняться?', ways],
    ['## Что взять с собой: снаряжение', before],
  ];
  for (const [heading, block] of insertions) {
    const lines = result.split('\n');
    const index = lines.indexOf(heading);
    if (index < 0) continue;
    const left = lines.slice(0, index).join('\n').trimEnd();
    const right = lines.slice(index).join('\n');
    result = (left ? left + '\n\n' : '') + block + '\n\n' + right;
  }
  return result;
}

function inline(nodes: Inline[]): string {
  return nodes.map((n) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'strong': return `**${inline(n.c)}**`;
      case 'em': return `*${inline(n.c)}*`;
      case 'ref': return `[${n.n}]`;
      case 'link':
        // У разделов статьи нет id, как и в HTML.
        if (n.href.startsWith('#')) return inline(n.c);
        return mdLink(inline(n.c), n.href);
    }
  }).join('');
}

/** Markdown статьи из той же публичной записи, что рисует HTML (без размеров групп). */
export function buildArticleMarkdown(article: Pick<Article, 'slug' | 'title' | 'body' | 'rewrittenAt'>): string {
  const path = `/articles/${article.slug}`;
  const body = article.body ?? '';
  const out: string[] = [`# ${article.title}`];
  if (article.rewrittenAt) {
    const blocks = parseArticleMarkdown(body);
    blocks.forEach((b, i) => {
      if (article.slug === 'zima' && b.t === 'h2') {
        if (b.text === 'Что делать на Камчатке зимой?') out.push(winterMonthsMarkdown());
        if (b.text === 'Какие риски у зимней поездки?') out.push(winterClothesMarkdown());
      }
      const prev = blocks[i - 1];
      switch (b.t) {
        case 'h2': out.push(`## ${inline(b.c)}`); break;
        case 'h3': out.push(`### ${inline(b.c)}`); break;
        case 'p': out.push(inline(b.c)); break;
        case 'ul':
          if (article.slug === 'goryachie-istochniki' && prev?.t === 'h2' && prev.text === 'Какие горячие источники Камчатки выбрать?') {
            out.push(hotSpringsMarkdown());
          } else {
            out.push(b.items.map((it) => `- ${inline(it)}`).join('\n'));
          }
          break;
        case 'ol': out.push(b.items.map((it, j) => `${j + 1}. ${inline(it)}`).join('\n')); break;
        case 'table': {
          const row = (r: Inline[][]) => `| ${r.map(inline).join(' | ')} |`;
          if (b.head.length) {
            out.push([row(b.head), `|${b.head.map(() => '---').join('|')}|`, ...b.rows.map(row)].join('\n'));
          } else {
            out.push(b.rows.map(row).join('\n'));
          }
          break;
        }
        case 'qa':
          out.push([`**${inline(b.q)}**`, ...b.a.map(inline)].join('\n'));
          break;
      }
    });
  } else {
    const paragraphs = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    out.push(...(paragraphs.length ? paragraphs : ['Текст статьи не сохранился при переносе.']));
  }
  return out.join('\n\n') + `\n\n---\n\nКаноническая страница: ${SITE}${path}\n`;
}
