/**
 * MCP Apps (#5018): карточка туров для get_tours прямо в чате клиента.
 *
 * Расширение MCP Apps (спецификация 2026-01-26): инструмент объявляет
 * `_meta.ui.resourceUri` на ресурс `ui://`, клиент (Claude, ChatGPT, VS Code,
 * Goose) берёт HTML ресурсом и рисует его в изолированном iframe, а результат
 * вызова передаёт туда сообщением `ui/notifications/tool-result`. Клиент без
 * расширения получает тот же текст и те же поля, что и без карточки.
 *
 * Карточка рисуется из `structuredContent` (#5017), а не из текста:
 *   - порядок туров — тот, что отдал инструмент (правило 1в), без поднятий;
 *   - цена — теми же словами, что у сайта (словарь PRICE_UNIT_LABELS
 *     подставляется в HTML при сборке, а не переписан руками);
 *   - наличие — только словами, без числа мест и размера группы (как в тексте
 *     ответа после #5116: «Есть места», «Мест: нет свободных»);
 *   - ссылка «Открыть на Ведаре» — только на адрес Ведара; заявка из карточки
 *     не отправляется: её отправляет человек на сайте (§0, правило сервера 6).
 *
 * HTML без внешних скриптов, шрифтов и картинок; данные вставляются через
 * textContent, не разметкой: название тура пишет оператор, и в чужом чате
 * оно не должно стать кодом. CSP ресурса не пускает запросы наружу.
 *
 * Живьём в Claude и ChatGPT не проверено: песочница сборки до клиентов не
 * достаёт. Сторож поведения — tests/unit/mcp-tours-app.test.ts (jsdom:
 * рукопожатие, отрисовка, слова цены, ссылка только на Ведар).
 */
import { PRICE_UNIT_LABELS } from '@/lib/tours/labels';
import { PRICE_AT_OPERATOR, PRICE_UNIT_NOT_RECORDED } from '@/lib/tours/price-label';
import { VEDAR_SEATS_CATALOG_WORDS } from '@/lib/tours/seats-origin';
import type { SeatsNote } from '@/lib/mcp/tours-structured';

/** MIME ресурса MCP Apps — единственный, который спецификация определяет. */
export const MCP_APP_MIME = 'text/html;profile=mcp-app';
/** Ключ расширения в capabilities.extensions. */
export const MCP_APPS_EXTENSION_ID = 'io.modelcontextprotocol/ui';
/** Версия протокола iframe ↔ клиент, которую карточка называет в ui/initialize. */
export const MCP_APPS_PROTOCOL = '2026-01-26';

export const TOURS_APP_URI = 'ui://vedar/tours.html';

/**
 * Слова о наличии — по причине из seats_note, без числа мест: число мест,
 * размер группы и цена на человека при полной группе публично не отдаются
 * (#5105, #5116). Только «есть места» или «нет свободных».
 */
export const SEATS_NOTE_WORDS: Readonly<Record<SeatsNote, string>> = {
  calendar: 'Есть места',
  vedar_opened: `Мест: ${VEDAR_SEATS_CATALOG_WORDS}`,
  no_schedule: 'Расписания в системе нет — дату и места подтверждает оператор',
  none_free: 'Мест: нет свободных',
  unknown: 'Места не записаны',
};

/**
 * Слова о ближайшей дате. Дату, которую открыл Ведар (seats_note
 * vedar_opened), оператор не подтверждал — «со свободными местами» про неё
 * было бы неправдой (ревью Bugbot после #5115).
 */
export const DATE_FREE_WORDS = 'Ближайшая дата со свободными местами';
export const DATE_VEDAR_WORDS = 'Ближайшая дата, которую открыл Ведар';

/** Что карточка пишет, когда туров на странице нет. */
export const TOURS_APP_EMPTY = 'На этой странице туров нет. Подробности — в ответе выше.';
/** Подпись порядка — та же суть, что у сайта: место в списке не продаётся. */
export const TOURS_APP_ORDER_NOTE = 'Порядок — правило Ведара для всех: сначала свободные места по ближайшей дате. Место в списке не продаётся.';

/**
 * Токены Ведара для карточки — значения из app/globals.css (тема «Океан» и
 * тёмная). Iframe чужого клиента нашего CSS не видит, поэтому значения
 * вписаны здесь; сторож сверяет их с globals.css, чтобы палитра не разошлась.
 */
export const TOURS_APP_TOKENS = {
  light: { '--bg-card': '#FFFFFF', '--text-primary': '#16202A', '--text-muted': '#5F6973', '--accent': '#0B6478', '--border': '#E2DFD8' },
  dark: { '--bg-card': '#21262D', '--text-primary': '#F0F6FC', '--text-muted': '#838D9A', '--accent': '#E8734A', '--border': 'rgba(255,255,255,0.08)' },
} as const;

const vars = (t: Readonly<Record<string, string>>): string => Object.entries(t).map(([k, v]) => `${k}:${v}`).join(';');

const STYLE = `
:root{${vars(TOURS_APP_TOKENS.light)}}
:root[data-theme=dark]{${vars(TOURS_APP_TOKENS.dark)}}
*{box-sizing:border-box}
body{margin:0;padding:8px;background:transparent;color:var(--text-primary);font:14px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.list{display:grid;gap:8px}
.card{background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px}
.title{margin:0 0 2px;font-size:14px;font-weight:600;line-height:1.3;text-wrap:balance}
.op,.note,.foot{margin:0;color:var(--text-muted);font-size:12px}
.row{margin:6px 0 0}
.price{font-weight:600}
.open{display:inline-block;margin-top:8px;color:var(--accent);font-weight:600;text-decoration:none;font-size:14px}
.foot{margin-top:8px}
`;

/**
 * Скрипт карточки. Читает только структуру ответа; неизвестное — молча не
 * рисует (текст ответа у модели и так есть). Общение с клиентом — JSON-RPC
 * через postMessage по спецификации MCP Apps.
 */
function script(base: string): string {
  const cfg = {
    base,
    units: PRICE_UNIT_LABELS,
    unitMissing: PRICE_UNIT_NOT_RECORDED,
    priceAbsent: PRICE_AT_OPERATOR.charAt(0).toUpperCase() + PRICE_AT_OPERATOR.slice(1),
    seats: SEATS_NOTE_WORDS,
    dateFree: DATE_FREE_WORDS,
    dateVedar: DATE_VEDAR_WORDS,
    empty: TOURS_APP_EMPTY,
    order: TOURS_APP_ORDER_NOTE,
    protocol: MCP_APPS_PROTOCOL,
  };
  // JSON внутри <script>: «</» разбит, чтобы строка данных не закрыла тег.
  const json = JSON.stringify(cfg).replace(/</g, '\\u003c');
  return `(function(){
var C=${json};
var root=document.getElementById('app');
var nextId=1,pending={};
function send(msg){window.parent.postMessage(msg,'*');}
function request(method,params){var id=nextId++;send({jsonrpc:'2.0',id:id,method:method,params:params});return new Promise(function(res,rej){pending[id]={res:res,rej:rej};});}
function notify(method,params){send({jsonrpc:'2.0',method:method,params:params||{}});}
function rub(n){return Number(n).toLocaleString('ru-RU')+' \\u20bd';}
function priceWords(p){
  if(!p||typeof p.amount!=='number'||!(p.amount>0))return C.priceAbsent;
  var u=p.unit&&C.units[p.unit];
  return u?rub(p.amount)+' '+u:rub(p.amount)+' \\u2014 '+C.unitMissing;
}
function day(d){if(typeof d!=='string'||!/^\\d{4}-\\d{2}-\\d{2}$/.test(d))return null;return new Date(d+'T00:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).replace(/\\s*г\\.$/,'');}
function seatsWords(t){return C.seats[t.seats_note]||C.seats.unknown;}
function own(url){return typeof url==='string'&&url.indexOf(C.base+'/')===0;}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
function open(url){if(!own(url))return;request('ui/open-link',{url:url}).catch(function(){window.open(url,'_blank','noopener');});}
function size(){notify('ui/notifications/size-changed',{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight});}
function render(sc){
  root.textContent='';
  var tours=sc&&Array.isArray(sc.tours)?sc.tours:null;
  if(!tours)return size();
  if(tours.length===0){root.appendChild(el('p','note',C.empty));return size();}
  var list=el('div','list');
  tours.forEach(function(t){
    if(!t||typeof t.title!=='string')return;
    var c=el('article','card');
    c.appendChild(el('h2','title',t.title));
    if(t.operator)c.appendChild(el('p','op',t.operator));
    var r=el('p','row');r.appendChild(el('span','price',priceWords(t.price)));
    if(t.duration)r.appendChild(document.createTextNode(' \\u00b7 '+t.duration));
    c.appendChild(r);
    var d=day(t.nearest_free_date);
    if(d)c.appendChild(el('p','row',(t.seats_note==='vedar_opened'?C.dateVedar:C.dateFree)+' \\u2014 '+d));
    else if(t.any_day_open===true)c.appendChild(el('p','row','Оператор принимает заявки на любой день сезона'));
    c.appendChild(el('p','note',seatsWords(t)));
    if(own(t.url)){var a=el('a','open','Открыть на Ведаре');a.href=t.url;a.target='_blank';a.rel='noopener';a.addEventListener('click',function(ev){ev.preventDefault();open(t.url);});c.appendChild(a);}
    list.appendChild(c);
  });
  root.appendChild(list);
  root.appendChild(el('p','foot',C.order));
  size();
}
function theme(ctx){if(ctx&&(ctx.theme==='dark'||ctx.theme==='light'))document.documentElement.setAttribute('data-theme',ctx.theme);}
window.addEventListener('message',function(ev){
  if(ev.source!==window.parent)return;
  var m=ev.data;if(!m||m.jsonrpc!=='2.0')return;
  if(m.id!=null&&pending[m.id]&&!m.method){var p=pending[m.id];delete pending[m.id];if(m.error)p.rej(m.error);else p.res(m.result);return;}
  if(m.method==='ui/notifications/tool-result'){render(m.params&&m.params.structuredContent);return;}
  if(m.method==='ui/notifications/host-context-changed'){theme(m.params);return;}
});
request('ui/initialize',{protocolVersion:C.protocol,appInfo:{name:'vedar-tours',version:'1'},appCapabilities:{}}).then(function(r){theme(r&&r.hostContext);notify('ui/notifications/initialized');}).catch(function(){notify('ui/notifications/initialized');});
})();`;
}

/** HTML карточки туров. base — адрес Ведара без косой черты в конце. */
export function toursAppHtml(base: string): string {
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Туры Ведара</title><style>${STYLE}</style></head><body><div id="app" aria-live="polite"></div><script>${script(base.replace(/\/+$/, ''))}</script></body></html>`;
}

/** _meta ресурса: ни одного внешнего адреса для запросов и загрузок. */
export const TOURS_APP_RESOURCE_META = {
  ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: false },
} as const;

/** Какой инструмент какую карточку объявляет. */
export const TOOL_APP_URIS: Readonly<Record<string, string>> = {
  get_tours: TOURS_APP_URI,
};

export interface McpAppResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  html: (base: string) => string;
  meta: Record<string, unknown>;
}

export const MCP_APP_RESOURCES: readonly McpAppResource[] = [
  {
    uri: TOURS_APP_URI,
    name: 'vedar-tours',
    description: 'Tour cards for get_tours results: price with unit, nearest date, availability in words without seat counts, link to the tour page on Vedar',
    mimeType: MCP_APP_MIME,
    html: toursAppHtml,
    meta: TOURS_APP_RESOURCE_META,
  },
];
