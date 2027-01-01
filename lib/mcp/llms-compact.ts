/**
 * Компактный /llms.txt (19.12): полный манифест (lib/mcp/llms-full.ts) вырос
 * до ~99 КБ, а часть ИИ-ботов читает только первые 64 КБ и молча обрезает
 * хвост. /llms.txt — выжимка по стандарту llmstxt.org: всё о Ведаре, живых
 * данных, MCP и правилах — целиком, длинные списки (туры, места, летопись) —
 * первые строки и ссылка на полный индекс /llms-full.txt.
 */

export const LLMS_TXT_MAX_BYTES = 65536;
/** Цель с запасом: каталог туров растёт, а лимит у ботов жёсткий. */
const LLMS_TXT_TARGET_BYTES = 56 * 1024;

const PLACE_HEADINGS = new Set([
  'Вулканы', 'Гейзеры и термальные долины', 'Горячие источники', 'Озёра',
  'Горы и перевалы', 'Леса, природные парки и заповедники', 'Пляжи',
  'Бухты и морские маршруты', 'Реки (рыбалка, сплав)', 'Исторические места',
  'Этнокультурные места и стойбища', 'Музеи', 'Смотровые точки', 'Скалы', 'Прочие объекты',
]);

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function keepItems(section: string, n: number, note: string): string {
  let count = 0;
  const lines = section.split('\n').filter((line) => {
    if (!line.startsWith('- [')) return true;
    count += 1;
    return count <= n;
  });
  return `${lines.join('\n').trimEnd()}\n\n${note}\n`;
}

function compactWith(full: string, base: string, placesPerType: number, toursShown: number): string {
  const fullUrl = `${base}/llms-full.txt`;
  const sections = full.split(/\n(?=## )/).map((section, i) => {
    const heading = section.split('\n')[0].replace(/^## /, '');
    if (i === 0) {
      return `${section.trimEnd()}\n\n> Это компактная версия (до 64 КБ). Полный каталог туров, мест и статей — ${fullUrl}\n`;
    }
    if (PLACE_HEADINGS.has(heading)) {
      if (placesPerType <= 0) return '';
      return keepItems(section, placesPerType, `Все места раздела: ${fullUrl}`);
    }
    if (heading.startsWith('Актуальные туры операторов')) {
      return keepItems(section, toursShown, `Весь живой каталог туров: ${fullUrl} и ${base}/catalog`);
    }
    if (heading === 'Markdown-версии статей') return '';
    if (heading.startsWith('Летопись')) return keepItems(section, 3, `Все статьи: ${fullUrl}`);
    if (heading.startsWith('中文说明')) return `## 中文说明\n\n- 中文版：${base}/llms-zh.txt\n`;
    if (heading.startsWith('For AI agents (English')) {
      return `## For AI agents (English summary)\n\n- English version: ${base}/llms-en.txt\n- Full index: ${fullUrl}\n`;
    }
    return section;
  });
  const body = sections.filter(Boolean).join('\n');
  return `${body.trimEnd()}\n\n## Полная версия\n\n- [llms-full.txt](${fullUrl}): полный индекс — все туры, места, жильё, перевозчики и статьи\n`;
}

/** Компактный /llms.txt из полного: гарантированно ≤ 64 КБ в UTF-8. */
export function compactLlms(full: string, base: string): string {
  const steps: [number, number][] = [[3, 6], [2, 4], [0, 3], [0, 0]];
  let text = '';
  for (const [places, tours] of steps) {
    text = compactWith(full, base, places, tours);
    if (utf8Bytes(text) <= LLMS_TXT_TARGET_BYTES) return text;
  }
  if (utf8Bytes(text) <= LLMS_TXT_MAX_BYTES) return text;
  // Крайний случай: обрезаем по байтам, ссылка на полную версию — в начале файла.
  const bytes = new TextEncoder().encode(text).slice(0, LLMS_TXT_MAX_BYTES - 200);
  const cut = new TextDecoder().decode(bytes).replace(/\uFFFD+$/, '');
  return `${cut.slice(0, cut.lastIndexOf('\n'))}\n\n## Полная версия\n\n- ${base}/llms-full.txt\n`;
}
