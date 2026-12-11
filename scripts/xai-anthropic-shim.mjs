#!/usr/bin/env node
/**
 * Переходник Claude Code → api.x.ai (AGENTS_PROVIDER=xai, слово владельца
 * 11.12 «делай грок», «грок 4.7»).
 *
 * Зачем он нужен. xAI держит адрес POST https://api.x.ai/v1/messages,
 * «совместимый с Anthropic API» (в справочнике xAI помечен deprecated, даты
 * отключения нет). Замер xai-claude-path-probe (11.12, Claude Code 2.1.319,
 * grok-4.7): прямой запрос Claude Code отвергается двумя 400:
 *   1. «Invalid message role» — Claude Code кладёт в messages сообщение
 *      role=system, а api.x.ai его не принимает. Лечится переносом текста в
 *      верхний `system` (проверено: ответ 200, инструмент Read вызван).
 *   2. «/required: null is not of type array» — у инструмента без
 *      обязательных полей схема приходит без `required`, а api.x.ai требует
 *      массив. Лечится `required: []`.
 * Остальные поля (thinking, context_management, output_config, cache_control)
 * api.x.ai принимает или молча игнорирует.
 *
 * Что делает. Слушает только 127.0.0.1, правит тело POST /v1/messages по двум
 * пунктам выше и шлёт на https://api.x.ai как есть: заголовки (в том числе
 * ключ, который клиент прислал сам) и поток ответа идут насквозь. Ключа у
 * переходника нет, в журнал он не пишет ни ключа, ни текста — только метод,
 * путь и статус.
 *
 * Запуск: node scripts/xai-anthropic-shim.mjs   (порт — XAI_SHIM_PORT, 8787)
 * Проверка живости: GET /__health → 200 «ok».
 */
import http from 'node:http';
import { Readable } from 'node:stream';

const UPSTREAM = process.env.XAI_SHIM_UPSTREAM || 'https://api.x.ai';
const PORT = Number(process.env.XAI_SHIM_PORT || 8787);
const HOP = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding', 'keep-alive']);

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).filter(Boolean).join('\n');
}

function fixRequired(schema) {
  if (!schema || typeof schema !== 'object') return;
  if (schema.type === 'object' && !Array.isArray(schema.required)) schema.required = [];
  for (const v of Object.values(schema.properties || {})) fixRequired(v);
  if (schema.items) fixRequired(schema.items);
}

/** Правка тела запроса; разобрать не вышло — тело уходит как есть. */
export function fixBody(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return raw; }
  if (!j || typeof j !== 'object') return raw;
  if (Array.isArray(j.tools)) for (const t of j.tools) fixRequired(t && t.input_schema);
  if (Array.isArray(j.messages)) {
    const sys = j.messages.filter((m) => m && m.role === 'system');
    if (sys.length > 0) {
      const base = Array.isArray(j.system) ? j.system : j.system ? [{ type: 'text', text: String(j.system) }] : [];
      j.system = [...base, ...sys.map((m) => ({ type: 'text', text: textOf(m.content) })).filter((b) => b.text)];
      j.messages = j.messages.filter((m) => !m || m.role !== 'system');
    }
  }
  return JSON.stringify(j);
}

export function start(port = PORT) {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/__health') { res.writeHead(200); res.end('ok'); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let body = Buffer.concat(chunks);
      if (req.method === 'POST' && /^\/v1\/messages(\?|$)/.test(req.url)) body = Buffer.from(fixBody(body.toString('utf8')), 'utf8');
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) headers[k] = v;
      try {
        const up = await fetch(UPSTREAM + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
        console.log(`${req.method} ${req.url.split('?')[0]} → ${up.status}`);
        const out = {};
        up.headers.forEach((v, k) => { if (!HOP.has(k) && k !== 'content-encoding') out[k] = v; });
        res.writeHead(up.status, out);
        if (up.body) Readable.fromWeb(up.body).pipe(res); else res.end();
      } catch (e) {
        console.log(`${req.method} ${req.url.split('?')[0]} → переходник: ${e.message}`);
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `xai shim: ${e.message}` } }));
      }
    });
  });
  server.listen(port, '127.0.0.1', () => console.log(`xai-shim слушает 127.0.0.1:${port} → ${UPSTREAM}`));
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) start();
