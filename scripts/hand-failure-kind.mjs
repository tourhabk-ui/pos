#!/usr/bin/env node
/**
 * Чем кончилась рука или ночной разбор: нет кредитов у провайдера, лимит ходов
 * или другая причина.
 *
 * Читает только итоговый результат Claude Code (JSON). Текст задач и вывод
 * инструментов не учитываются: они могут упоминать те же слова.
 * Ничего не пишет и никуда не ходит.
 *
 * Печатает одну строку: spending_limit | max_turns | other.
 * Файла нет или он не читается — other.
 *
 * Запуск: node scripts/hand-failure-kind.mjs <файл выполнения>
 */
import { readFileSync } from 'node:fs';

const credits = (s) => typeof s === 'string' && /^\s*(?:Failed to authenticate\.\s*)?API Error:\s*(?:402\b|(?:400|403|429)\b.*(?:spending[- _]?limit|credit balance))/is.test(s);
const turns = (s) => typeof s === 'string' && /^(?:Claude execution failed: )?Reached maximum number of turns \(\d+\)\.?\s*$/i.test(s.trim());

function apiError(e) {
  const content = e?.message?.content;
  const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.map((c) => c?.text) : [];
  return e?.api_error_status === 402 || texts.some(credits) ? 'spending_limit' : 'other';
}

export function failureKind(text) {
  if (typeof text !== 'string' || text.trim() === '') return 'other';
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const t = text.trim();
    try {
      parsed = t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      if (credits(t)) return 'spending_limit';
      if (turns(t)) return 'max_turns';
      return 'other';
    }
  }
  const list = (Array.isArray(parsed) ? parsed : [parsed]).filter((e) => e && typeof e === 'object');
  const result = [...list].reverse().find((e) => e.type === 'result');
  if (result) {
    if (result.subtype === 'error_max_turns') return 'max_turns';
    if (result.is_error !== true) return 'other';
    if (result.api_error_status === 402) return 'spending_limit';
    const messages = [result.result, ...(Array.isArray(result.errors) ? result.errors : [])];
    if (messages.some(credits)) return 'spending_limit';
    if (messages.some(turns)) return 'max_turns';
    return 'other';
  }
  const last = [...list].reverse().find((e) => e.type === 'assistant' || e.type === 'user' || e.type === 'error');
  if (last?.is_api_error_message === true) return apiError(last);
  // Совместимость с отдельным полем статуса без оболочки result.
  if (!Array.isArray(parsed) && parsed && !parsed.type && parsed.api_error_status === 402) return 'spending_limit';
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
