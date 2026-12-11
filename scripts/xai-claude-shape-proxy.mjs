// Проба xai-claude-path-probe: прозрачный прокси между Claude Code и api.x.ai,
// который пишет в stdout ФОРМУ каждого запроса (роли, типы блоков, имена
// инструментов, верхние ключи) и статус ответа. Текст сообщений и заголовки
// авторизации не печатаются. Нужен, чтобы увидеть, какое поле запроса Claude
// Code api.x.ai принимает за «неверную роль» (400 «Invalid message role»).
import http from 'node:http';

const UPSTREAM = 'https://api.x.ai';
const PORT = Number(process.env.SHAPE_PROXY_PORT || 8787);
const FIX = process.env.SHAPE_PROXY_FIX || 'none'; // none | string | merge | user
let n = 0;

// Проверка гипотезы: api.x.ai отвергает сообщение с role=system из массива
// messages, которое шлёт Claude Code. Три способа чинить — какой принят.
function applyFix(raw) {
  if (FIX === 'none') return raw;
  let j;
  try { j = JSON.parse(raw); } catch { return raw; }
  // Второй отказ api.x.ai: «/required: null is not of type array» — у
  // инструмента без обязательных полей Claude Code не шлёт required, а xAI
  // требует массив. Чиним во всех режимах, кроме none.
  const fixRequired = (sch) => {
    if (!sch || typeof sch !== 'object') return;
    if (sch.type === 'object' && !Array.isArray(sch.required)) sch.required = [];
    for (const v of Object.values(sch.properties || {})) fixRequired(v);
    if (sch.items) fixRequired(sch.items);
  };
  if (Array.isArray(j.tools)) for (const t of j.tools) fixRequired(t.input_schema);
  if (!Array.isArray(j.messages)) return JSON.stringify(j);
  const textOf = (c) => (typeof c === 'string' ? c : (c || []).map((b) => b.text || '').join('\n'));
  const sys = j.messages.filter((m) => m.role === 'system');
  if (sys.length === 0) return JSON.stringify(j);
  if (FIX === 'string') {
    for (const m of sys) m.content = textOf(m.content);
  } else if (FIX === 'merge') {
    const extra = sys.map((m) => ({ type: 'text', text: textOf(m.content) }));
    j.system = [...(Array.isArray(j.system) ? j.system : j.system ? [{ type: 'text', text: j.system }] : []), ...extra];
    j.messages = j.messages.filter((m) => m.role !== 'system');
  } else if (FIX === 'user') {
    for (const m of sys) m.role = 'user';
  }
  return JSON.stringify(j);
}

function shape(body) {
  let j;
  try { j = JSON.parse(body); } catch { return { unparsable: true, bytes: body.length }; }
  const msgs = Array.isArray(j.messages) ? j.messages : [];
  return {
    keys: Object.keys(j),
    model: j.model,
    stream: j.stream,
    max_tokens: j.max_tokens,
    thinking: j.thinking,
    system: Array.isArray(j.system)
      ? j.system.map((b) => ({ type: b.type, cache_control: b.cache_control ? 'yes' : undefined, chars: (b.text || '').length }))
      : typeof j.system,
    tools: Array.isArray(j.tools) ? j.tools.length : 0,
    tool_names: Array.isArray(j.tools) ? j.tools.map((t) => t.name).slice(0, 40) : undefined,
    tool_choice: j.tool_choice,
    roles: msgs.map((m) => m.role),
    blocks: msgs.map((m) => (Array.isArray(m.content) ? m.content.map((b) => b.type + (b.cache_control ? '+cc' : '')) : typeof m.content)),
    msg_keys: [...new Set(msgs.flatMap((m) => Object.keys(m)))],
  };
}

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const id = ++n;
    const body = Buffer.from(applyFix(Buffer.concat(chunks).toString('utf8')), 'utf8');
    console.log(`#${id} [fix=${FIX}] ${req.method} ${req.url} shape=${JSON.stringify(shape(body.toString('utf8')))}`);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (!['host', 'content-length', 'connection', 'accept-encoding'].includes(k)) headers[k] = v;
    }
    try {
      const up = await fetch(UPSTREAM + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
      const buf = Buffer.from(await up.arrayBuffer());
      console.log(`#${id} → HTTP ${up.status}${up.status >= 400 ? ' ' + buf.toString('utf8').slice(0, 300).replace(/\s+/g, ' ') : ''}`);
      const out = {};
      up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) out[k] = v; });
      res.writeHead(up.status, out);
      res.end(buf);
    } catch (e) {
      console.log(`#${id} прокси: ${e.message}`);
      res.writeHead(502); res.end(String(e.message));
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log('прокси слушает', PORT));
