/**
 * Markdown-версии четырёх пилотных страниц (Accept: text/markdown, 26.12.2026).
 *
 * Тексты НЕ дублируются и не правятся: всё берётся из тех же источников, что
 * рисуют HTML, — lib/seo/fish-page.ts (/fish), FISH_BY_ID.forel
 * (lib/fish-species.ts), before/after посадочных (lib/landings/*). Живые цены,
 * число туров и статусы «сейчас в сезоне» сюда не попадают: FAQ /fish берётся
 * статический (FISH_FAQ, без диапазона цен из базы), метки {{…}} посадочных
 * заменяются отсылкой к канонической странице, а не числом.
 */

import {
  FISH_FAQ,
  FISH_FAQ_HEADING,
  FISH_KING_SALMON_ANSWER,
  FISH_LEAD,
  FISH_PAGE_H1,
  FISH_RELATED_HEADING,
  FISH_RELATED_INTRO,
  FISH_RELATED_LINKS,
  FISH_SECTIONS,
  FISH_SOURCES,
  FISH_SOURCES_HEADING,
} from '@/lib/seo/fish-page';
import { FISH_BY_ID, FISH_SPECIES } from '@/lib/fish-species';
import { landingBySlug } from '@/lib/landings/landings';
import { isMarkdownPilotPath, markdownCanonicalUrl } from '@/lib/seo/markdown-negotiation';
import { addAvachinskyMarkdownBlocks, fishFormatsMarkdown } from '@/lib/seo/eskiz-markdown';

const SITE = 'https://vedarai.ru';

/** Ссылки вида [текст](/путь) → [текст](https://vedarai.ru/путь): агент читает файл вне страницы. */
export function absolutizeLinks(md: string): string {
  return md.replace(/\]\(\/(?!\/)/g, `](${SITE}/`);
}

/**
 * Метки живых чисел посадочных (lib/landings/live-text) в Markdown не
 * подставляются: цена и число туров меняются, а Markdown не должен их
 * замораживать. Вместо числа — куда смотреть.
 */
export function replaceLiveMarks(md: string, path: string): string {
  const where = `см. на странице ${markdownCanonicalUrl(path)}`;
  return md
    // «стоит {{tour_price:…}}» → «указана на странице …»: фраза остаётся читаемой.
    .replace(/стоит\s+\{\{(?:tour_price|day_price)(?::[^|}]+)?\}\}/g, `указана на странице ${markdownCanonicalUrl(path)}`)
    // Файл лежит неделями: сегодняшние запреты в него не пишем, а говорим, где они.
    .replace(/\{\{(?:region_now|access_[a-z]+):[^}]+\}\}/g, 'Какие запреты и закрытия действуют сейчас, смотрите в [сводке Ведара](/svodka).')
    .replace(/\{\{([a-z_]+)(?::[^|}]+)?(?:\|[^}]+)?\}\}/g, (_all, key: string) => {
      if (key === 'tour_season') return 'сезон указан в карточке тура';
      return where;
    });
}

function link(label: string, href: string): string {
  const url = href.startsWith('/') ? `${SITE}${href}` : href;
  return `[${label}](${url})`;
}

function sourcesList(sources: ReadonlyArray<{ title?: string; label?: string; url?: string; href?: string }>): string {
  return sources
    .map((s) => `- ${link(s.title ?? s.label ?? '', s.url ?? s.href ?? '')}`)
    .join('\n');
}

function canonicalFooter(path: string): string {
  return `---\n\nКаноническая страница: ${markdownCanonicalUrl(path)}`;
}

function finish(parts: Array<string | null | undefined>, path: string): string {
  const body = parts
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => p.trim())
    .join('\n\n');
  return `${absolutizeLinks(body)}\n\n${canonicalFooter(path)}\n`;
}

function buildFishMarkdown(): string {
  const path = '/fish';
  const sections = FISH_SECTIONS.map(
    (s) => `## ${s.heading}\n\n${s.paragraphs.join('\n\n')}`,
  );
  const species = FISH_SPECIES.map((s) => `- ${link(s.name, `/fish/${s.id}`)} — сезон: ${s.season}`).join('\n');
  const faq = FISH_FAQ.map((f) => `### ${f.question}\n\n${f.answer}`).join('\n\n');
  const related = FISH_RELATED_LINKS.map((l) => `- ${link(l.label, l.href)}`).join('\n');
  return finish(
    [
      `# ${FISH_PAGE_H1}`,
      FISH_LEAD,
      FISH_KING_SALMON_ANSWER,
      fishFormatsMarkdown(),
      ...sections,
      `## Виды рыб в справочнике\n\n${species}`,
      `## ${FISH_FAQ_HEADING}\n\n${faq}`,
      `## ${FISH_RELATED_HEADING}\n\n${FISH_RELATED_INTRO}\n\n${related}`,
      `## ${FISH_SOURCES_HEADING}\n\n${sourcesList(FISH_SOURCES)}`,
    ],
    path,
  );
}

function buildForelMarkdown(): string {
  const path = '/fish/forel';
  const s = FISH_BY_ID.forel;
  if (!s) throw new Error('нет вида forel');
  const facts = [
    `- Латинское название: ${s.nameLatin}`,
    `- Сезон: ${s.season}`,
    `- Где водится: ${s.habitat}`,
    `- Снасти: ${s.methods.join(', ')}`,
    `- Размер: ${s.recordKg}`,
  ].join('\n');

  const lead = s.leadAnswer
    ? `${s.leadAnswer.text} (Источник: ${link(s.leadAnswer.source.title, s.leadAnswer.source.url)})`
    : null;

  const breakdown = s.speciesBreakdown
    ? [
        `## ${s.speciesBreakdown.heading}`,
        ...s.speciesBreakdown.items.map((item) => {
          const lines = [`### ${item.title}`, `*${item.latin}*`];
          if (item.badge) lines.push(item.badge.label);
          lines.push(item.text);
          if (item.internalLink) lines.push(link(item.internalLink.label, item.internalLink.href));
          if (item.sources.length) lines.push(sourcesList(item.sources));
          return lines.join('\n\n');
        }),
      ].join('\n\n')
    : null;

  const guide = s.guide?.map((g) => {
    const items = g.items
      .map((it) => (g.list ? `- ${it.title ? `**${it.title}.** ` : ''}${it.text}` : `${it.title ? `**${it.title}.** ` : ''}${it.text}`))
      .join(g.list ? '\n' : '\n\n');
    return `## ${g.heading}\n\n${items}`;
  }) ?? [];

  const about = s.about
    ? [`## О виде`, ...s.about.paragraphs, sourcesList(s.about.sources)].join('\n\n')
    : null;

  const rules = s.rulesInfo
    ? [`## Путёвка и правила`, ...s.rulesInfo.paragraphs, s.rulesInfo.sources?.length ? sourcesList(s.rulesInfo.sources) : null]
        .filter(Boolean)
        .join('\n\n')
    : null;

  const faq = s.faq?.length
    ? `## Частые вопросы\n\n${s.faq.map((f) => `### ${f.question}\n\n${f.answer}`).join('\n\n')}`
    : null;

  return finish(
    [
      `# ${s.h1 ?? s.name}`,
      // Видимый лид компактной шапки: heroLead, если задан (#4664), иначе shortDesc.
      s.heroLead ?? s.shortDesc,
      lead,
      `## Коротко\n\n${facts}`,
      breakdown,
      ...guide,
      about,
      rules,
      s.id === 'forel' ? '## Туры на рыбалку\n\nОтдельного тура на форель нет. Условия ловли микижи на рыболовных турах уточняйте у оператора.' : null,
      faq,
      `- ${link('Рыбалка на Камчатке: все виды', '/fish')}`,
    ],
    path,
  );
}

function buildLandingMarkdown(slug: string, path: string): string {
  const l = landingBySlug(slug);
  const content = (text: string) => replaceLiveMarks(
    slug === 'voshozhdenie-na-avachinskij-vulkan' ? addAvachinskyMarkdownBlocks(text) : text,
    path,
  );
  return finish(
    [
      `# ${l.h1}`,
      content(l.before),
      content(l.after),
    ],
    path,
  );
}

/** Markdown пилотной страницы или null, если путь не из пилота. */
export function buildPilotMarkdown(path: string): string | null {
  if (!isMarkdownPilotPath(path)) return null;
  switch (path) {
    case '/fish':
      return buildFishMarkdown();
    case '/fish/forel':
      return buildForelMarkdown();
    case '/voshozhdenie-na-avachinskij-vulkan':
      return buildLandingMarkdown('voshozhdenie-na-avachinskij-vulkan', path);
    case '/kogda-ehat-na-kamchatku':
      return buildLandingMarkdown('kogda-ehat-na-kamchatku', path);
    default:
      return null;
  }
}
