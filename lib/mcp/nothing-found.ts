/**
 * Инструмент ответил, но данных по запросу не дал: «тура нет», «места нет»,
 * пустой поиск (#4947). Вызов выполнен, не упал, и до 01.01.2027 журнал писал
 * его так же, как полный ответ. Агент, который получает «ничего нет», не
 * возвращается, поэтому доля таких ответов нужна по каждому инструменту.
 *
 * Различается только у инструментов из списка: у них пустота — одна известная
 * фраза или пустой список, и сравнение идёт с самими фразами инструментов, а
 * не с их пересказом. У прочих пустой ответ от полного здесь не отличить:
 * отчёт говорит «не различаем», а не ноль.
 */
import { toolOutputHasData } from '@/lib/kuzmich/core';
import { CATALOG_AS_SUBSTITUTE } from '@/lib/kuzmich/tour-filter';
import { EMPTY_AWARE_TOOLS } from '@/lib/mcp/source-note';

const AWARE: ReadonlySet<string> = new Set(EMPTY_AWARE_TOOLS);

export function nothingFound(tool: string, text: string): boolean {
  if (!AWARE.has(tool)) return false;
  if (tool === 'search') {
    try {
      const parsed = JSON.parse(text) as { results?: unknown };
      return Array.isArray(parsed.results) && parsed.results.length === 0;
    } catch {
      // Не JSON — форма ответа чужая; «пусто» по ней не утверждаем.
      return false;
    }
  }
  // «Туров „дайвинг“ нет, весь каталог — для замены»: каталог приложен, но
  // спрошенного в нём нет.
  if (tool === 'get_tours') return text.includes(CATALOG_AS_SUBSTITUTE) || !toolOutputHasData(text);
  return !toolOutputHasData(text);
}
