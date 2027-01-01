/**
 * Карточка туров MCP Apps (#5018). Сторожит поведением:
 *   - get_tours объявляет `_meta.ui.resourceUri`, и ресурс отдаётся
 *     resources/read с MIME MCP Apps; без карточки инструменты как были;
 *   - в HTML нет внешних адресов, кроме адреса Ведара, и нет загрузок;
 *   - карточка делает рукопожатие ui/initialize → ui/notifications/initialized
 *     и рисует туры из structuredContent в том порядке, что пришёл;
 *   - цена — теми же словами, что сайт (priceWithUnitWords), места — с
 *     оговоркой по seats_note; название оператора — текстом, не разметкой;
 *   - ссылка «Открыть на Ведаре» только на адрес Ведара и открывается через
 *     ui/open-link; чужой адрес ссылки не получает;
 *   - цвета карточки совпадают с токенами app/globals.css.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { handleSkillMethod } from '@/lib/mcp/skills/registry';
import {
  MCP_APP_MIME, TOURS_APP_URI, TOOL_APP_URIS, TOURS_APP_TOKENS, SEATS_NOTE_WORDS, toursAppHtml,
} from '@/lib/mcp/apps/tours-app';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import type { StructuredTour } from '@/lib/mcp/tours-structured';

const BASE = 'https://vedarai.ru';

describe('объявление и ресурс', () => {
  it('get_tours объявляет карточку; другие инструменты — без _meta', () => {
    const tours = PUBLIC_MCP_TOOLS.find((t) => t.name === 'get_tours');
    expect(tours?._meta).toEqual({ ui: { resourceUri: TOURS_APP_URI } });
    for (const t of PUBLIC_MCP_TOOLS) if (!TOOL_APP_URIS[t.name]) expect(t._meta, t.name).toBeUndefined();
  });

  it('каждая объявленная карточка читается resources/read с MIME MCP Apps', () => {
    for (const uri of Object.values(TOOL_APP_URIS)) {
      const out = handleSkillMethod('resources/read', { uri });
      expect(out?.ok).toBe(true);
      const c = (out as { ok: true; result: { contents: Array<{ uri: string; mimeType: string; text: string }> } }).result.contents[0]!;
      expect(c.uri).toBe(uri);
      expect(c.mimeType).toBe(MCP_APP_MIME);
      expect(c.text.startsWith('<!DOCTYPE html>')).toBe(true);
    }
  });

  it('в HTML нет внешних адресов и загрузок, кроме адреса Ведара', () => {
    const html = toursAppHtml(BASE);
    const urls = html.match(/https?:\/\/[^\s"'`\\)]+/g) ?? [];
    for (const u of urls) expect(u.startsWith(BASE), u).toBe(true);
    expect(html).not.toMatch(/<(link|img|iframe)\b|\bsrc=|@import|url\(/i);
  });
});

describe('цвета — токены Ведара', () => {
  const css = readFileSync('app/globals.css', 'utf8');
  const block = (sel: string): string => {
    const at = css.indexOf(sel);
    return css.slice(at, css.indexOf('\n}', at));
  };
  for (const [theme, sel] of [['light', ':root[data-theme="light"] {'], ['dark', ':root[data-theme="dark"], [data-theme="dark"] {']] as const) {
    it(`тема ${theme} совпадает с globals.css`, () => {
      const b = block(sel);
      for (const [name, value] of Object.entries(TOURS_APP_TOKENS[theme])) {
        const m = new RegExp(`\\n\\s*${name.replace(/-/g, '\\-')}:\\s*([^;]+);`).exec(b);
        expect(m?.[1]?.trim(), `${theme} ${name}`).toBe(value);
      }
    });
  }
});

function tour(over: Partial<StructuredTour>): StructuredTour {
  return {
    id: 1, title: 'Авачинский вулкан', url: `${BASE}/catalog/tours/1`, operator: 'Местечко Камчатка',
    price: { amount: 15000, unit: 'per_person', per_person_estimate: null }, duration: '1 день',
    nearest_free_date: '2027-07-05', any_day_open: null, seats: 4, seats_note: 'calendar',
    season: { start: null, end: null }, ...over,
  };
}

interface Rpc { jsonrpc: string; id?: number; method?: string; params?: Record<string, unknown> }

function mount(): { dom: JSDOM; sent: Rpc[]; deliver: (m: unknown) => void } {
  const sent: Rpc[] = [];
  const dom = new JSDOM(toursAppHtml(BASE), {
    runScripts: 'dangerously',
    beforeParse(w) {
      (w as unknown as { postMessage: (m: Rpc) => void }).postMessage = (m: Rpc) => { sent.push(m); };
      (w as unknown as { open: () => null }).open = () => null;
    },
  });
  const w = dom.window;
  const deliver = (data: unknown) => w.dispatchEvent(new w.MessageEvent('message', { data, source: w as unknown as MessageEventSource }));
  return { dom, sent, deliver };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('карточка в чате', () => {
  it('рукопожатие, затем туры по порядку, слова цены и мест, ссылка только на Ведар', async () => {
    const { dom, sent, deliver } = mount();
    const init = sent.find((m) => m.method === 'ui/initialize');
    expect(init?.id).toBeTypeOf('number');
    deliver({ jsonrpc: '2.0', id: init!.id, result: { hostContext: { theme: 'dark' } } });
    await flush();
    expect(sent.some((m) => m.method === 'ui/notifications/initialized')).toBe(true);
    expect(dom.window.document.documentElement.getAttribute('data-theme')).toBe('dark');

    const tours = [
      tour({ id: 2, title: '<img src=x onerror=alert(1)>Халактырский', seats: null, seats_note: 'vedar_opened' }),
      tour({ id: 1, price: { amount: 48000, unit: 'per_tour', per_person_estimate: 12000 } }),
      tour({ id: 3, title: 'Чужая ссылка', url: 'https://evil.example/x', price: null, seats: null, seats_note: 'no_schedule', nearest_free_date: null, any_day_open: true }),
    ];
    deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: { text: 't', tours } } });
    const doc = dom.window.document;
    const cards = [...doc.querySelectorAll('article')];
    expect(cards.map((c) => c.querySelector('h2')?.textContent)).toEqual(['<img src=x onerror=alert(1)>Халактырский', 'Авачинский вулкан', 'Чужая ссылка']);
    expect(doc.querySelector('img')).toBeNull();
    expect(cards[0]!.textContent).toContain(priceWithUnitWords(15000, 'per_person')!);
    expect(cards[1]!.textContent).toContain(priceWithUnitWords(48000, 'per_tour')!);
    expect(cards[0]!.textContent).toContain(SEATS_NOTE_WORDS.vedar_opened);
    expect(cards[1]!.textContent).toContain(SEATS_NOTE_WORDS.calendar.replace('{n}', '4'));
    expect(cards[2]!.textContent).toContain(SEATS_NOTE_WORDS.no_schedule);
    expect(cards[2]!.textContent).toContain('Цена у оператора');
    expect(cards[2]!.querySelector('a')).toBeNull();

    const link = cards[1]!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(`${BASE}/catalog/tours/1`);
    link.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    const openReq = sent.find((m) => m.method === 'ui/open-link');
    expect(openReq?.params).toEqual({ url: `${BASE}/catalog/tours/1` });
  });

  it('пустая страница — слова, а не пустота; чужой отправитель не слушается', async () => {
    const { dom, deliver } = mount();
    const w = dom.window;
    w.dispatchEvent(new w.MessageEvent('message', {
      data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { tours: [tour({})] } } },
      source: null,
    }));
    expect(w.document.querySelectorAll('article')).toHaveLength(0);
    deliver({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { tours: [] } } });
    expect(w.document.body.textContent).toContain('туров нет');
  });
});
