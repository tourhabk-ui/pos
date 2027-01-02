import { AsyncLocalStorage } from 'node:async_hooks';
import { currentDisplayContext, withPublicDisplay } from '@/lib/text/public-display-context';

/**
 * Публичные ответы MCP и A2A (#3487): как сайт и открытый API, они не называют
 * размер группы и число мест. При показе скрывается и то, что записано в текстах
 * операторов; сохранённые в базе тексты не меняются.
 */
// Один контекст на процесс: динамический импорт может загрузить вторую копию модуля.
const key = Symbol.for('vedar.mcp.public-tour-output');
const globalStore = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<boolean> };
const store = globalStore[key] ??= new AsyncLocalStorage<boolean>();

export function withPublicTourOutput<T>(fn: () => T): T {
  return store.run(true, () => currentDisplayContext() ? fn() : withPublicDisplay(true, 'mcp', fn));
}

export function isPublicTourOutput(): boolean {
  return store.getStore() === true;
}

export function publicCapacityWarning(warning: string | undefined): string | undefined {
  if (!warning || !isPublicTourOutput()) return warning;
  return warning
    .replace(/^На выезд тур берёт до \d+ чел\. \(так записано у тура\), вас (\d+):/, 'На всю группу, вас $1:')
    .replace(/^Свободно \d+ (?:из \d+ мест[ао]?|мест[ао]?), вас (\d+)\./, 'На эту дату мест на всю группу не хватит, вас $1.')
    .replace(/^Осталось \d+ мест[ао]? — высокий спрос$/, 'Высокий спрос');
}
