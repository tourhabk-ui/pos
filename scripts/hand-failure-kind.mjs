#!/usr/bin/env node
/**
 * Чем кончилась рука или ночной разбор: нет кредитов у провайдера, лимит ходов
 * или другая причина.
 *
 * Читает файл выполнения Claude Code (JSON-транскрипт) как текст и ищет
 * известные признаки. Ничего не пишет и никуда не ходит.
 *
 * Печатает одну строку: spending_limit | max_turns | other.
 * Файла нет или он не читается — other.
 *
 * Запуск: node scripts/hand-failure-kind.mjs <файл выполнения>
 */
import { readFileSync } from 'node:fs';

export function failureKind(text) {
  if (typeof text !== 'string' || text === '') return 'other';
  if (/spending-limit|API Error: 402|"api_error_status":\s*402/.test(text)) return 'spending_limit';
  if (/error_max_turns|Reached maximum number of turns|maximum number of turns/i.test(text)) return 'max_turns';
  return 'other';
}

const file = process.argv[2];
if (process.argv[1] && process.argv[1].endsWith('hand-failure-kind.mjs')) {
  let text = '';
  try {
    text = file ? readFileSync(file, 'utf8') : '';
  } catch {
    text = '';
  }
  process.stdout.write(failureKind(text) + '\n');
}
