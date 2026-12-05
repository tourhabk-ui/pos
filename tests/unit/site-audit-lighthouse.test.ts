// @vitest-environment node
/**
 * Расшифровка Lighthouse в scripts/site-audit.py (14.10) — вызовом на
 * синтетическом отчёте, а не по тексту скрипта (правило 13.10).
 *
 * Прогон 8 показал TBT 11,7 с на /map и 1,3 с на главной, а чьи это секунды,
 * отчёт не говорил: в итог попадали только баллы. Теперь под таблицей —
 * «что тормозит»: элемент LCP и его фазы, главный поток, скрипты по времени
 * выполнения, сторонние, неиспользуемый JS, длинные задачи, вес. Чего нет в
 * отчёте, того нет и в расшифровке: молчание не печатается как «хорошо».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts/site-audit.py');
const PAGE = 'https://vedarai.ru/map';
let dir = '';

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'site-audit-lh-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function run(report: unknown, name: string): { row: string; details: string | null } {
  const json = join(dir, `${name}.json`);
  const md = join(dir, `${name}.md`);
  writeFileSync(json, typeof report === 'string' ? report : JSON.stringify(report));
  const row = execFileSync('python3', [SCRIPT, 'lighthouse', PAGE, json, md], { encoding: 'utf-8' }).trim();
  return { row, details: existsSync(md) ? readFileSync(md, 'utf-8') : null };
}

/** Отчёт формы Lighthouse 12: узел LCP и фазы — внутри списка таблиц. */
const LH12 = {
  categories: {
    performance: { score: 0.33 }, seo: { score: 0.92 }, accessibility: { score: 0.92 }, 'best-practices': { score: 0.96 },
  },
  audits: {
    'largest-contentful-paint': { displayValue: '6.2 s' },
    'cumulative-layout-shift': { displayValue: '0.153' },
    'total-blocking-time': { displayValue: '11,720 ms' },
    'largest-contentful-paint-element': {
      details: {
        type: 'list',
        items: [
          { type: 'table', items: [{ node: { selector: 'main > div.map-hero > img', snippet: '&lt;img src="/images/map.webp" alt="Карта"&gt;' } }] },
          { type: 'table', items: [
            { phase: 'TTFB', timing: 612.4 }, { phase: 'Load Delay', timing: 1203 },
            { phase: 'Load Time', timing: 288 }, { phase: 'Render Delay', timing: 4101 },
          ] },
        ],
      },
    },
    'mainthread-work-breakdown': { details: { items: [
      { group: 'other', groupLabel: 'Прочее', duration: 900 },
      { group: 'scriptEvaluation', groupLabel: 'Выполнение скриптов', duration: 8200 },
      { group: 'styleLayout', groupLabel: 'Стили и вёрстка', duration: 1400 },
      { group: 'garbageCollection', groupLabel: 'Сборка мусора', duration: 100 },
    ] } },
    'bootup-time': { details: { items: [
      { url: 'https://vedarai.ru/_next/static/chunks/app/map/page-1a2b.js', total: 2100 },
      { url: 'https://vedarai.ru/_next/static/chunks/maplibre-9f8e.js', total: 5400 },
      { url: 'https://mc.yandex.ru/metrika/tag.js', total: 310 },
    ] } },
    'third-party-summary': { details: { items: [
      { entity: 'unpkg', blockingTime: 40, transferSize: 51200 },
      { entity: { text: 'Yandex Metrica' }, blockingTime: 290, transferSize: 122880 },
    ] } },
    'unused-javascript': { details: { overallSavingsBytes: 460800, items: [
      { url: 'https://vedarai.ru/_next/static/chunks/maplibre-9f8e.js', wastedBytes: 204800 },
      { url: 'https://mc.yandex.ru/metrika/tag.js', wastedBytes: 40960 },
    ] } },
    'long-tasks': { details: { items: [{ duration: 2100 }, { duration: 640 }, { duration: 95 }] } },
    'layout-shifts': { details: { items: [
      { node: { selector: 'div.chips' }, score: 0.021 },
      { node: { selector: 'div.map-panel > p' }, score: 0.142,
        subItems: { type: 'subitems', items: [{ cause: 'Web font loaded' }, { cause: 'Injected iframe' }] } },
    ] } },
    'total-byte-weight': { numericValue: 3145728 },
  },
};

describe('lighthouse_summary: строка таблицы и «что тормозит»', () => {
  it('строка таблицы — баллы и метрики; замера раннера в отчёте нет — «—», а не ноль', () => {
    const { row } = run(LH12, 'lh12');
    expect(row).toBe(`| ${PAGE} | 33 | 92 | 92 | 96 | 6.2 s | — | 0.153 | 11,720 ms |`);
  });

  it('расшифровка называет элемент LCP, фазы, главный поток и самые тяжёлые скрипты по убыванию', () => {
    const { details } = run(LH12, 'lh12-det');
    const d = details ?? '';
    expect(d).toContain(`**${PAGE}** — TBT 11,720 ms, LCP 6.2 s`);
    expect(d).toContain('элемент LCP: `main > div.map-hero > img` — `<img src="/images/map.webp" alt="Карта">`');
    expect(d).toContain('фазы LCP: ответ сервера 612 мс, задержка загрузки 1 203 мс, загрузка 288 мс, задержка отрисовки 4 101 мс');
    // Главный поток — три самые тяжёлые группы по убыванию.
    expect(d).toContain('главный поток: Выполнение скриптов 8 200 мс, Стили и вёрстка 1 400 мс, Прочее 900 мс');
    // Свой скрипт — путём, чужой — с хостом; порядок — по времени выполнения.
    const line = d.split('\n').find((l) => l.includes('скрипты по времени выполнения')) ?? '';
    expect(line.indexOf('maplibre-9f8e.js 5 400 мс')).toBeGreaterThan(-1);
    expect(line.indexOf('maplibre-9f8e.js')).toBeLessThan(line.indexOf('page-1a2b.js'));
    expect(line).toContain('/_next/static/chunks/app/map/page-1a2b.js 2 100 мс');
    expect(line).toContain('mc.yandex.ru/metrika/tag.js 310 мс');
  });

  it('сторонние — по времени блокировки, неиспользуемый JS, длинные задачи и вес', () => {
    const { details } = run(LH12, 'lh12-tail');
    const d = details ?? '';
    expect(d).toContain('сторонние: Yandex Metrica — блокировка 290 мс, 120 КБ; unpkg — блокировка 40 мс, 50 КБ');
    expect(d).toContain('неиспользуемый JS: 450 КБ (/_next/static/chunks/maplibre-9f8e.js 200 КБ; mc.yandex.ru/metrika/tag.js 40 КБ)');
    expect(d).toContain('длинных задач: 3, самая длинная 2 100 мс');
    expect(d).toContain('вес страницы: 3 072 КБ');
  });

  it('сдвиги вёрстки: самый сильный первым, с долей и причиной', () => {
    const { details } = run(LH12, 'lh12-cls');
    const line = (details ?? '').split('\n').find((l) => l.startsWith('- сдвиги вёрстки')) ?? '';
    expect(line).toBe('- сдвиги вёрстки (CLS 0.153): `div.map-panel > p` 0.142 (Web font loaded); `div.chips` 0.021');
  });

  it('у сдвинутого узла — где он стоит в итоге: по этому его узнают в сдвигах трассы', () => {
    const withBox = { ...LH12, audits: { ...LH12.audits, 'layout-shifts': { details: { items: [
      { node: { selector: 'div.min-h-screen > div.px-4', boundingRect: { top: 316.4, height: 682.2 } }, score: 0.171 },
    ] } } } };
    const { details } = run(withBox, 'lh12-box');
    expect(details ?? '').toContain('- сдвиги вёрстки (CLS 0.153): `div.min-h-screen > div.px-4` 0.171 [y 316, h 682]');
  });

  it('сдвиги в формате Lighthouse 10–11 (layout-shift-elements, без причин) — тоже названы', () => {
    const { ['layout-shifts']: _drop, ...rest } = LH12.audits;
    void _drop;
    const old = { ...LH12, audits: { ...rest,
      'layout-shift-elements': { details: { items: [{ node: { nodeLabel: 'Панель места' }, score: 0.09 }] } } } };
    const { details } = run(old, 'lh11-cls');
    expect(details ?? '').toContain('- сдвиги вёрстки (CLS 0.153): `Панель места` 0.090');
  });

  it('отчёт Lighthouse 10–11: узел LCP прямо в таблице — тоже найден', () => {
    const old = { ...LH12, audits: { ...LH12.audits,
      'largest-contentful-paint-element': { details: { type: 'table', items: [{ node: { nodeLabel: 'Карта края', snippet: '<canvas>' } }] } } } };
    const { details } = run(old, 'lh11');
    expect(details ?? '').toContain('элемент LCP: `Карта края` — `<canvas>`');
  });

  // Прогон 20 (01.12): у фото первой карточки /catalog фаза «загрузка» 1,8 с
  // при весе 46 КБ, у героя главной (51 КБ) — 0,95 с. Чьи это секунды —
  // ожидание ответа сервера или передача, — фазы не говорили. Lighthouse 12.8
  // конца заголовков в отчёте не даёт (проверено настоящим прогоном), поэтому
  // разбиение — по трассе, форма событий взята из настоящей трассы того же
  // прогона: ResourceSendRequest → ResourceReceiveResponse.timing → ResourceFinish.
  describe('запрос картинки LCP', () => {
    const IMG = 'https://vedarai.ru/api/images/s3/photos/a/cover.640.webp';
    const NODE = { selector: 'div.grid > img', snippet: '<img alt="Тур" src="/api/images/s3/photos/a/cover.640.webp" fetchpriority="high">' };
    const withRequests = (node: unknown, requests: unknown[], extra: Record<string, unknown> = {}) => ({ ...LH12, audits: { ...LH12.audits,
      'largest-contentful-paint-element': { details: { type: 'list', items: [{ type: 'table', items: [{ node }] }] } },
      'network-requests': { details: { items: requests } }, ...extra } });
    const block = (d: string | null) => {
      const lines = (d ?? '').split('\n');
      const i = lines.findIndex((l) => l.startsWith('- запрос LCP'));
      if (i < 0) return null;
      const out = [lines[i]];
      for (let j = i + 1; j < lines.length && lines[j].startsWith('  - '); j++) out.push(lines[j]);
      return out;
    };
    /** Запрос в трассе: секунды requestTime и finishTime, отметки timing — мс от requestTime. */
    const req = (id: string, url: string, requestTime: number, t: Record<string, number>, finishTime?: number) => [
      { name: 'ResourceSendRequest', args: { data: { requestId: id, url } } },
      { name: 'ResourceReceiveResponse', args: { data: { requestId: id, timing: {
        requestTime, dnsStart: -1, dnsEnd: -1, connectStart: -1, connectEnd: -1, sendStart: 0.5, sendEnd: 1, ...t } } } },
      ...(finishTime === undefined ? [] : [{ name: 'ResourceFinish', args: { data: { requestId: id, finishTime } } }]),
    ];
    const TRACE = { traceEvents: [
      ...req('1', 'https://vedarai.ru/map', 100.0, { dnsStart: 0.5, dnsEnd: 2, connectStart: 2, connectEnd: 60, receiveHeadersStart: 700, receiveHeadersEnd: 701 }, 100.9),
      ...req('2', 'https://vedarai.ru/_next/static/chunks/a.js', 100.95, { receiveHeadersStart: 41, receiveHeadersEnd: 42 }, 101.1),
      ...req('3', 'https://vedarai.ru/_next/static/chunks/b.js', 100.96, { receiveHeadersStart: 31, receiveHeadersEnd: 32 }, 101.1),
      ...req('4', 'https://vedarai.ru/_next/static/css/c.css', 100.97, { receiveHeadersStart: 81, receiveHeadersEnd: 82 }, 101.1),
      ...req('5', IMG, 100.812, { receiveHeadersStart: 840, receiveHeadersEnd: 841 }, 101.704),
      // Чужой хост со своим /_next/static/ в медиану статики не входит.
      ...req('6', 'https://cdn.example.com/_next/static/x.js', 100.99, { receiveHeadersStart: 901, receiveHeadersEnd: 902 }, 102),
    ] };

    function runTraced(report: unknown, trace: unknown, name: string): string | null {
      const json = join(dir, `${name}.json`);
      const md = join(dir, `${name}.md`);
      const tr = join(dir, `${name}.trace.json`);
      writeFileSync(json, JSON.stringify(report));
      writeFileSync(tr, JSON.stringify(trace));
      execFileSync('python3', [SCRIPT, 'lighthouse', PAGE, json, md, tr], { encoding: 'utf-8' });
      return existsSync(md) ? readFileSync(md, 'utf-8') : null;
    }

    it('по трассе: когда начат, ожидание ответа сервера и передача — и рядом статика той же страницы', () => {
      const d = runTraced(withRequests(NODE, [
        { url: 'https://vedarai.ru/map', transferSize: 90000, networkRequestTime: 0, networkEndTime: 900 },
        { url: IMG, transferSize: 47104, statusCode: 200, priority: 'High', isLinkPreload: true, networkRequestTime: 812, networkEndTime: 1704 },
      ]), TRACE, 'lcp-trace');
      expect(block(d)).toEqual([
        '- запрос LCP: /api/images/s3/photos/a/cover.640.webp — 46 КБ, код 200, приоритет High, предзагрузка ссылкой',
        '  - по трассе: начат через 812 мс от первого запроса, ожидание ответа сервера 839 мс, передача 51 мс, '
          + 'у статических файлов страницы ожидание 40 мс (медиана 3) (без замедления, как увидел раннер)',
      ]);
    });

    it('соединение называется, когда оно было у самого запроса', () => {
      const fresh = { traceEvents: req('9', IMG, 5, { dnsStart: 1, dnsEnd: 3, connectStart: 3, connectEnd: 121, sendEnd: 122, receiveHeadersStart: 300, receiveHeadersEnd: 301 }, 5.4) };
      const d = runTraced(withRequests(NODE, [{ url: IMG, transferSize: 1024 }]), fresh, 'lcp-connect');
      expect(block(d)?.[1]).toBe('  - по трассе: начат через 0 мс от первого запроса, соединение 120 мс, ожидание ответа сервера 178 мс, '
        + 'передача 99 мс (без замедления, как увидел раннер)');
    });

    it('без трассы — время запроса целиком из отчёта и прямо сказано, что разбиения нет', () => {
      const { details } = run(withRequests(NODE, [{ url: IMG, networkRequestTime: 100, networkEndTime: 1100 }]), 'lcp-report');
      expect(block(details)).toEqual([
        '- запрос LCP: /api/images/s3/photos/a/cover.640.webp',
        '  - по отчёту: начат через 100 мс от первого запроса, запрос целиком 1 000 мс (без замедления, как увидел раннер; '
          + 'ожидание и передачу разделяет только трасса)',
      ]);
    });

    it('найден по кандидату srcset, когда браузер взял не src', () => {
      const hero = { selector: 'header > img', snippet: '<img src="https://vedarai.ru/images/hero/h.768.webp" srcset="/images/hero/h.320.webp 320w, /images/hero/h.1024.webp 1024w">' };
      const { details } = run(withRequests(hero, [{ url: 'https://vedarai.ru/images/hero/h.1024.webp', transferSize: 88064 }]), 'lcp-srcset');
      expect(block(details)).toEqual(['- запрос LCP: /images/hero/h.1024.webp — 86 КБ']);
    });

    it('как браузер нашёл картинку — по проверкам Lighthouse, да и нет словами', () => {
      const insight = { 'lcp-discovery-insight': { details: { type: 'list', items: [{ type: 'checklist', items: {
        priorityHinted: { label: 'fetchpriority=high should be applied', value: true },
        requestDiscoverable: { label: 'Request is discoverable in initial document', value: false },
        eagerlyLoaded: { label: 'lazy load not applied', value: true },
      } }] } } };
      const { details } = run(withRequests(NODE, [{ url: IMG }], insight), 'lcp-disc');
      expect(block(details)).toEqual(['- запрос LCP: /api/images/s3/photos/a/cover.640.webp',
        '  - как браузер нашёл картинку: fetchpriority=high применён — да; адрес есть в исходной разметке — нет; без ленивой загрузки — да']);
    });

    it('запроса с адресом узла нет или узел не картинка — строк нет', () => {
      const other = run(withRequests(NODE, [{ url: 'https://vedarai.ru/api/images/s3/photos/b/other.640.webp', networkRequestTime: 1 }]), 'lcp-miss');
      expect(block(other.details)).toBeNull();
      const text = run(withRequests({ selector: 'h1', snippet: '<h1 class="ds-h1">' }, [{ url: 'https://vedarai.ru/map', networkRequestTime: 0 }]), 'lcp-text');
      expect(block(text.details)).toBeNull();
    });

    // Ревью #4040: пять мест, где разбор врал или падал.
    it('перенаправление: запрос находится по последнему адресу, число шагов названо', () => {
      const moved = { traceEvents: [
        { name: 'ResourceSendRequest', args: { data: { requestId: '7', url: 'https://vedarai.ru/old/cover.webp' } } },
        ...req('7', IMG, 3, { receiveHeadersStart: 101, receiveHeadersEnd: 102 }, 3.2),
      ] };
      const d = runTraced(withRequests(NODE, [{ url: IMG }]), moved, 'lcp-redirect');
      expect(block(d)?.[1]).toBe('  - по трассе: начат через 0 мс от первого запроса, перенаправлений перед ним 1, времена — последнего шага, '
        + 'ожидание ответа сервера 100 мс, передача 98 мс (без замедления, как увидел раннер)');
    });

    it('конец 0 (ответ из кэша) — передачи нет, а не «передача 0 мс»', () => {
      const cached = { traceEvents: req('8', IMG, 3, { receiveHeadersStart: 11, receiveHeadersEnd: 12 }, 0) };
      const d = runTraced(withRequests(NODE, [{ url: IMG }]), cached, 'lcp-cache');
      expect(block(d)?.[1]).toBe('  - по трассе: начат через 0 мс от первого запроса, ожидание ответа сервера 10 мс (без замедления, как увидел раннер)');
    });

    it('data-src — не src: берётся адрес, который браузер грузит', () => {
      const lazy = { selector: 'img', snippet: '<img data-src="/api/images/s3/photos/b/other.640.webp" src="/api/images/s3/photos/a/cover.640.webp">' };
      const { details } = run(withRequests(lazy, [{ url: 'https://vedarai.ru/api/images/s3/photos/b/other.640.webp', transferSize: 2048 }, { url: IMG, transferSize: 1024 }]), 'lcp-datasrc');
      expect(block(details)?.[0]).toBe('- запрос LCP: /api/images/s3/photos/a/cover.640.webp — 1 КБ');
    });

    // Прогон 21 (01.12): Lighthouse режет значения атрибутов длиннее 75 знаков
    // до 74 и «…», а адрес фото тура в каталоге — 87 знаков. Строки о запросе
    // не было ровно у той страницы, ради которой её добавляли.
    it('адрес из проверки Lighthouse «приоритет картинки LCP» — даже когда в разметке src обрезан', () => {
      const cut = { selector: 'img', snippet: '<img alt="Тур" class="object-cover" src="/api/images/s3/photos/laguna-expedition/pitomnik-ezdovykh-sobak-snezhnye-ps…">' };
      const full = 'https://vedarai.ru/api/images/s3/photos/laguna-expedition/pitomnik-ezdovykh-sobak-snezhnye-psy-cover.640.webp';
      const twin = 'https://vedarai.ru/api/images/s3/photos/laguna-expedition/pitomnik-ezdovykh-sobak-snezhnye-psy-1.640.webp';
      const prio = { 'prioritize-lcp-image': { details: { type: 'opportunity', items: [], debugData: { type: 'debugdata',
        initiatorPath: [{ url: full, initiatorType: 'parser' }, { url: PAGE, initiatorType: 'other' }] } } } };
      const { details } = run(withRequests(cut, [{ url: twin, transferSize: 2048 }, { url: full, transferSize: 47104 }], prio), 'lcp-prio');
      // Начало «…snezhnye-ps» есть у обоих запросов: по разметке не угадать,
      // нашёлся — значит, по проверке Lighthouse.
      expect(block(details)?.[0]).toBe('- запрос LCP: /laguna-expedition/pitomnik-ezdovykh-sobak-snezhnye-psy-cover.640.webp — 46 КБ');
    });

    it('обрезанный src без проверки Lighthouse: по началу адреса, если оно у одного запроса; у двух — не угадывает', () => {
      const cut = { selector: 'img', snippet: '<img src="/api/images/s3/photos/a/cover…">' };
      const one = run(withRequests(cut, [{ url: IMG, transferSize: 1024 }, { url: 'https://vedarai.ru/api/images/s3/photos/b/x.webp' }]), 'lcp-cut1');
      expect(block(one.details)?.[0]).toBe('- запрос LCP: /api/images/s3/photos/a/cover.640.webp — 1 КБ');
      const two = run(withRequests(cut, [{ url: IMG }, { url: 'https://vedarai.ru/api/images/s3/photos/a/cover.320.webp' }]), 'lcp-cut2');
      expect(block(two.details)).toBeNull();
    });

    it('битый адрес в разметке — строка «не разобран», таблица и остальная расшифровка на месте', () => {
      const broken = { selector: 'img', snippet: '<img src="http://[x/cover.webp">' };
      const { row, details } = run(withRequests(broken, [{ url: IMG }]), 'lcp-broken');
      expect(row).toBe(`| ${PAGE} | 33 | 92 | 92 | 96 | 6.2 s | — | 0.153 | 11,720 ms |`);
      expect(details ?? '').toMatch(/^- запрос LCP: не разобран \(ValueError: /m);
      expect(details ?? '').toContain('- вес страницы: 3 072 КБ');
    });

    it('трасса — JSON null: «трасса не прочитана» с причиной, а не пустые скобки', () => {
      const d = runTraced(withRequests(NODE, [{ url: IMG }]), null, 'lcp-null');
      expect(d ?? '').toContain('- горячие функции: трасса не прочитана (трасса пуста)');
    });
  });

  it('аудитов нет — расшифровки нет: молчание не печатается как «хорошо»', () => {
    const { row, details } = run({ categories: { performance: { score: 0.9 } }, audits: {} }, 'empty');
    expect(row).toBe(`| ${PAGE} | 90 | — | — | — | — | — | — | — |`);
    expect(details).toBeNull();
  });

  it('отчёт не читается — строка «не измерено», а не тишина и не падение', () => {
    const { row, details } = run('{"categories": ', 'broken');
    expect(row).toMatch(new RegExp(`^\\| ${PAGE.replace(/[.]/g, '\\.')} \\| не измерено: отчёт Lighthouse не прочитан`));
    expect(details).toBeNull();
  });
});

/**
 * Не засчитанные пункты SEO, доступности и практик (14.10).
 *
 * Прогон 12: SEO 92 у /catalog и /map, доступность 92–95, а какой пункт не
 * прошёл — отчёт молчал. Теперь под расшифровкой — пункты с весом, которые
 * Lighthouse не засчитал, с узлами. Пункт без балла (проверить руками, не про
 * эту страницу) провалом не считается, а «не смог проверить» — отдельно.
 */
describe('lighthouse_summary: какие пункты SEO, доступности и практик не пройдены', () => {
  const REPORT = {
    categories: {
      performance: { score: 0.5 },
      seo: { score: 0.92, auditRefs: [
        { id: 'crawlable-anchors', weight: 1 }, { id: 'document-title', weight: 1 }, { id: 'meta-description', weight: 0 },
        { id: 'structured-data', weight: 1 }, { id: 'hreflang', weight: 1 }, { id: 'link-text', weight: 1 },
      ] },
      accessibility: { score: 0.92, auditRefs: [{ id: 'color-contrast', weight: 7 }, { id: 'link-name', weight: 7 }] },
      'best-practices': { score: 1, auditRefs: [{ id: 'errors-in-console', weight: 1 }] },
    },
    audits: {
      'crawlable-anchors': { title: 'Links are not crawlable', score: 0, scoreDisplayMode: 'binary', details: { items: [
        { node: { selector: 'div.chips > a', snippet: '&lt;a href="javascript:void(0)"&gt;' } },
        { node: { selector: 'nav > a.more' } },
        { node: { selector: 'footer a' } },
      ] } },
      'document-title': { title: 'Document has a <title> element', score: 1, scoreDisplayMode: 'binary' },
      // Вес ноль — в балл не входит, даже если не засчитан.
      'meta-description': { title: 'Document does not have a meta description', score: 0, scoreDisplayMode: 'binary' },
      // Ручной пункт — не провал, какой бы балл ни стоял.
      'structured-data': { title: 'Structured data is valid', score: 0, scoreDisplayMode: 'manual' },
      hreflang: { title: 'Document has a valid hreflang', score: null, scoreDisplayMode: 'notApplicable' },
      'link-text': { title: 'Links do not have descriptive text', score: 0, scoreDisplayMode: 'binary', displayValue: '1 link found',
        details: { items: [{ href: 'https://vedarai.ru/catalog?page=2', text: 'Подробнее' }] } },
      'color-contrast': { title: 'Background and foreground colors do not have a sufficient contrast ratio.', score: 0,
        scoreDisplayMode: 'binary', details: { items: [{ node: { selector: 'p.text-xs', snippet: '<p class="text-xs">' } }] } },
      'link-name': { title: 'Links have a discernible name', score: null, scoreDisplayMode: 'error' },
      'errors-in-console': { title: 'No browser errors logged to the console', score: 1, scoreDisplayMode: 'binary' },
    },
  };

  it('пункт с весом и без зачёта — названием и узлами; «и ещё N» — сколько не показано', () => {
    const lines = (run(REPORT, 'fail').details ?? '').split('\n');
    expect(lines).toContain('- не пройдено (SEO 92): «Links are not crawlable» (crawlable-anchors) — '
      + '`div.chips > a` `<a href="javascript:void(0)">`, `nav > a.more` и ещё 1; '
      + '«Links do not have descriptive text» (link-text, 1 link found) — «Подробнее» → https://vedarai.ru/catalog?page=2');
    expect(lines).toContain('- не пройдено (доступность 92): «Background and foreground colors do not have a sufficient '
      + 'contrast ratio.» (color-contrast) — `p.text-xs` `<p class="text-xs">`');
  });

  it('засчитанное, ручное, неприменимое и без веса — не провал; «не смог проверить» — отдельно', () => {
    const d = run(REPORT, 'fail-quiet').details ?? '';
    for (const id of ['document-title', 'meta-description', 'structured-data', 'hreflang', 'errors-in-console']) {
      expect(d).not.toContain(id);
    }
    expect(d).not.toContain('не пройдено (практики');
    expect(d).not.toContain('(link-name)');
    expect(d).toContain('- Lighthouse не смог проверить (доступность): link-name');
  });
});

/**
 * Горячие функции по трассе Lighthouse (14.10) — вызовом на синтетической
 * трассе и локальном сервере со «своим» чанком.
 *
 * «Скрипты по времени выполнения» называют файл, а файл чанка — сотни модулей:
 * прогон 9 показал 1,4 с на главной в общем чанке 31255 и 7,7 с на /map в
 * ca4dcb09, и править было не по чему. Профиль ЦП называет функцию и место;
 * по месту в своём чанке видны номер модуля webpack и кусок кода.
 */
describe('hot_functions: функции, которые держат главный поток', () => {
  const CHUNK = '(self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[31255],{'
    + '7676:(e,t,r)=>{function eB(e){return JSON.parse(e)}},'
    + '8100:function(e,t){function parseModel(){return 1}}}]);';
  const at = (needle: string) => CHUNK.indexOf(needle);
  let server: Server;
  let base = '';
  const seen: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req.url ?? '');
      if (req.url === '/_next/static/chunks/31255-abc.js') {
        res.writeHead(200, { 'content-type': 'application/javascript' });
        res.end(CHUNK);
        return;
      }
      res.writeHead(404);
      res.end('нет');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); });

  /** Трасса Chrome: профиль ЦП приходит кусками ProfileChunk, время — дельтами в мкс. */
  function trace(own: string) {
    const frame = (id: number, functionName: string, url = '', columnNumber = 0, parent?: number) =>
      ({ id, callFrame: { functionName, url, lineNumber: 0, columnNumber }, ...(parent ? { parent } : {}) });
    const main = {
      nodes: [
        frame(1, '(root)'), frame(2, '(program)', '', 0, 1), frame(3, '(idle)', '', 0, 1),
        frame(4, 'eB', `${own}/_next/static/chunks/31255-abc.js`, at('eB('), 1),
        frame(5, 'parseModel', `${own}/_next/static/chunks/31255-abc.js`, at('parseModel('), 1),
        frame(6, '', 'https://mc.yandex.ru/metrika/tag.js', 10, 1),
        frame(7, 'render', `${own}/`, 5, 1),
        frame(8, 'gone', `${own}/_next/static/chunks/missing-1.js`, 3, 1),
      ],
    };
    // Время выборки i — это дельта i+1 (так считают DevTools); длины равны,
    // как в настоящем профиле. Последняя выборка времени не получает.
    const samples = [4, 4, 4, 5, 3, 2, 6, 7, 8, 4];
    const deltas = [0, 100_000, 100_000, 100_000, 100_000, 5_000_000, 50_000, 50_000, 30_000, 10_000];
    return { traceEvents: [
      { name: 'Profile', pid: 1, id: '0x1', args: { data: { startTime: 0 } } },
      { name: 'ProfileChunk', pid: 1, id: '0x1', args: { data: { cpuProfile: { nodes: main.nodes, samples: samples.slice(0, 5) }, timeDeltas: deltas.slice(0, 5) } } },
      { name: 'ProfileChunk', pid: 1, id: '0x1', args: { data: { cpuProfile: { samples: samples.slice(5) }, timeDeltas: deltas.slice(5) } } },
      // Воркер занят меньше главного потока — его профиль не берётся.
      { name: 'ProfileChunk', pid: 2, id: '0x2', args: { data: {
        cpuProfile: { nodes: [frame(1, '(root)'), frame(2, 'workerFn', `${own}/w.js`, 0, 1)], samples: [2, 2] },
        timeDeltas: [0, 30_000] } } },
    ] };
  }

  function runWithTrace(page: string, traceBody: unknown | null, name: string): Promise<string> {
    const json = join(dir, `${name}.json`);
    const md = join(dir, `${name}.md`);
    const tr = join(dir, `${name}.trace.json`);
    writeFileSync(json, JSON.stringify(LH12));
    if (traceBody !== null) writeFileSync(tr, typeof traceBody === 'string' ? traceBody : JSON.stringify(traceBody));
    return new Promise((ok, fail) => {
      // Асинхронно: сервер в этом же процессе должен успеть ответить скрипту.
      execFile('python3', [SCRIPT, 'lighthouse', page, json, md, tr], { encoding: 'utf-8' }, (err) => {
        if (err) return fail(err);
        ok(existsSync(md) ? readFileSync(md, 'utf-8') : '');
      });
    });
  }

  const hotLines = (d: string) => {
    const lines = d.split('\n');
    const head = lines.findIndex((l) => l.startsWith('- горячие функции'));
    if (head < 0) return [];
    const out = [lines[head]];
    for (const l of lines.slice(head + 1)) { if (!l.startsWith('  - ')) break; out.push(l); }
    return out;
  };

  it('самые затратные функции — первыми, с долей; простой и служебные узлы не в счёт', async () => {
    const d = await runWithTrace(`${base}/`, trace(base), 'hot');
    const [head, first, second, ...rest] = hotLines(d);
    // 300 + 100 + 50 + 30 + 10 мс; (idle) 5 с и (program) не считаются, воркер не взят.
    expect(head).toBe('- горячие функции (самовремя по профилю ЦП, без замедления; занято всего 490 мс):');
    expect(first).toMatch(/^ {2}- 300 мс \(61%\) `eB` — \/_next\/static\/chunks\/31255-abc\.js:1:\d+, модуль 7676: `.*JSON\.parse.*`$/);
    expect(second).toMatch(/^ {2}- 100 мс \(20%\) `parseModel` — \/_next\/static\/chunks\/31255-abc\.js:1:\d+, модуль 8100: `.*parseModel.*`$/);
    expect(rest.join('\n')).toContain('50 мс (10%) `(аноним)` — mc.yandex.ru/metrika/tag.js:1:11');
    expect(d).not.toContain('workerFn');
    expect(d).not.toContain('(idle)');
  });

  it('чужой хост и документ страницы не читаются: место в них не то же между запросами', async () => {
    seen.length = 0;
    const d = await runWithTrace(`${base}/`, trace(base), 'hot-fetch');
    // Свой чанк прочитан один раз на оба места, документ «/» — ни разу.
    expect(seen.filter((u) => u === '/_next/static/chunks/31255-abc.js')).toHaveLength(1);
    expect(seen).not.toContain('/');
    // Чужой скрипт — только место, без чтения и без «не прочитан».
    const yandex = hotLines(d).find((l) => l.includes('mc.yandex.ru')) ?? '';
    expect(yandex).toBe('  - 50 мс (10%) `(аноним)` — mc.yandex.ru/metrika/tag.js:1:11');
    const doc = hotLines(d).find((l) => l.includes('`render`')) ?? '';
    expect(doc).toBe('  - 30 мс (6%) `render` — /:1:6');
  });

  it('свой скрипт не прочитался — так и сказано, а не кусок пустоты', async () => {
    const d = await runWithTrace(`${base}/`, trace(base), 'hot-404');
    const gone = hotLines(d).find((l) => l.includes('missing-1.js')) ?? '';
    expect(gone).toBe('  - 10 мс (2%) `gone` — /_next/static/chunks/missing-1.js:1:4, скрипт не прочитан');
  });

  it('строка встаёт внутрь расшифровки страницы, остальное на месте', async () => {
    const d = await runWithTrace(`${base}/`, trace(base), 'hot-order');
    const lines = d.split('\n');
    const boot = lines.findIndex((l) => l.startsWith('- скрипты по времени выполнения'));
    const hot = lines.findIndex((l) => l.startsWith('- горячие функции'));
    expect(boot).toBeGreaterThan(-1);
    expect(hot).toBeGreaterThan(boot);
    expect(d).toContain('- вес страницы: 3 072 КБ');
  });

  it('трассы нет или она битая — «не прочитана», а не тишина', async () => {
    const missing = await runWithTrace(`${base}/`, null, 'hot-none');
    expect(missing).toMatch(/- горячие функции: трасса не прочитана \(/);
    const broken = await runWithTrace(`${base}/`, '{"traceEvents": [', 'hot-broken');
    expect(broken).toMatch(/- горячие функции: трасса не прочитана \(/);
  });

  it('в трассе нет профиля ЦП — сказано словами', async () => {
    const d = await runWithTrace(`${base}/`, { traceEvents: [{ name: 'TracingStartedInBrowser' }] }, 'hot-noprof');
    expect(d).toContain('- горячие функции: в трассе нет профиля ЦП');
  });

  it('без трассы в аргументах расшифровка прежняя: строки о функциях нет', () => {
    const { details } = run(LH12, 'hot-absent');
    expect(details ?? '').not.toContain('горячие функции');
    expect(details ?? '').not.toContain('сдвиги в трассе');
  });
});

/**
 * Сдвиги из трассы (14.10). Lighthouse мерил на /map CLS 0,171 у `div.px-4`,
 * а настоящий браузер в его же условиях (map-page-check --lighthouse) —
 * 0,0103. Отчёт называет узел, но не говорит, откуда и куда тот сдвинулся;
 * трасса говорит: события LayoutShift несут прямоугольники узлов до и после.
 */
describe('trace_shift_lines: откуда и куда сдвинулся узел', () => {
  const nav = (url: string, ts: number) =>
    ({ name: 'navigationStart', ts, args: { data: { isLoadingMainFrame: true, documentLoaderURL: url } } });
  const shift = (ts: number, score: number, nodes: unknown[], extra: Record<string, unknown> = {}) =>
    ({ name: 'LayoutShift', ts, args: { data: { score, weighted_score_delta: score, had_recent_input: false,
      is_main_frame: true, impacted_nodes: nodes, ...extra } } });
  const node = (id: number, oldY: number, newY: number, h = 643) =>
    ({ node_id: id, old_rect: [0, oldY, 412, h], new_rect: [0, newY, 412, h] });

  function runTrace(traceBody: unknown, name: string): string {
    const json = join(dir, `${name}.json`);
    const md = join(dir, `${name}.md`);
    const tr = join(dir, `${name}.trace.json`);
    writeFileSync(json, JSON.stringify(LH12));
    writeFileSync(tr, JSON.stringify(traceBody));
    execFileSync('python3', [SCRIPT, 'lighthouse', PAGE, json, md, tr], { encoding: 'utf-8' });
    return existsSync(md) ? readFileSync(md, 'utf-8') : '';
  }
  const shiftLines = (d: string) => {
    const lines = d.split('\n');
    const head = lines.findIndex((l) => l.startsWith('- сдвиги в трассе'));
    if (head < 0) return [];
    const out = [lines[head]];
    for (const l of lines.slice(head + 1)) { if (!l.startsWith('  - ')) break; out.push(l); }
    return out;
  };

  it('крупный первым, время — от начала навигации страницы, а не about:blank', () => {
    const d = runTrace({ traceEvents: [
      nav('about:blank', 100_000),
      nav(PAGE, 1_000_000),
      shift(1_400_000, 0.0103, [node(7, 77, 77, 44)]),
      shift(3_300_000, 0.171, [node(41, 141, 316), node(52, 0, 0, 69)]),
    ] }, 'shift-order');
    expect(shiftLines(d)).toEqual([
      '- сдвиги в трассе (без ввода, крупные первыми; узел — номер DOM трассы, пиксели — как в трассе):',
      '  - 0.1710 на 2.3 с: узел 41 y 141, h 643 → y 316, h 643; узел 52 y 0, h 69 → y 0, h 69',
      '  - 0.0103 на 0.4 с: узел 7 y 77, h 44 → y 77, h 44',
    ]);
  });

  it('сдвиг сразу после ввода и сдвиг во вложенном кадре не в счёт — как у браузера', () => {
    const d = runTrace({ traceEvents: [
      nav(PAGE, 0),
      shift(500_000, 0.5, [node(1, 0, 300)], { had_recent_input: true }),
      shift(600_000, 0.4, [node(2, 0, 300)], { is_main_frame: false }),
      shift(700_000, 0.02, [node(3, 10, 20)]),
    ] }, 'shift-input');
    const lines = shiftLines(d);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('  - 0.0200 на 0.7 с: узел 3 y 10, h 643 → y 20, h 643');
  });

  it('больше трёх записей — три крупных; больше четырёх узлов — «и ещё N»', () => {
    const many = [1, 2, 3, 4, 5, 6].map((i) => node(i, 0, i));
    const d = runTrace({ traceEvents: [
      nav(PAGE, 0),
      shift(100_000, 0.01, [node(9, 0, 1)]),
      shift(200_000, 0.03, many),
      shift(300_000, 0.02, [node(8, 0, 1)]),
      shift(400_000, 0.04, [node(7, 0, 1)]),
    ] }, 'shift-top');
    const lines = shiftLines(d);
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^ {2}- 0\.0400/);
    expect(lines[2]).toMatch(/^ {2}- 0\.0300 на 0\.2 с: (узел \d .*; ){3}узел 4 y 0, h 643 → y 4, h 643 и ещё 2$/);
    expect(lines[3]).toMatch(/^ {2}- 0\.0200/);
  });

  it('сдвигов нет — сказано словами; начала навигации нет — без времени, но с узлами', () => {
    expect(shiftLines(runTrace({ traceEvents: [nav(PAGE, 0)] }, 'shift-none')))
      .toEqual(['- сдвиги в трассе: записей LayoutShift без ввода нет']);
    const d = runTrace({ traceEvents: [shift(5_000_000, 0.05, [node(4, 1, 2)])] }, 'shift-nonav');
    expect(shiftLines(d)[1]).toBe('  - 0.0500: узел 4 y 1, h 643 → y 2, h 643');
  });
});

/**
 * Медиана прогонов (14.10). Прогоны 13–15: главная без единой правки показала
 * производительность 67, 80 и 62 и TBT 780, 240 и 1 060 мс — разброс раннера
 * больше эффекта правок. Теперь на страницу три прогона: в таблицу — прогон с
 * медианой производительности, его трасса — в расшифровку, разброс — строкой.
 */
describe('lighthouse-runs: медиана прогонов и разброс', () => {
  const report = (perf: number, lcp: number, tbt: number, cls: number) => ({
    ...LH12,
    categories: { ...LH12.categories, performance: { score: perf } },
    audits: { ...LH12.audits,
      'largest-contentful-paint': { displayValue: `${(lcp / 1000).toFixed(1)} s`, numericValue: lcp },
      'total-blocking-time': { displayValue: `${tbt} ms`, numericValue: tbt },
      'cumulative-layout-shift': { displayValue: cls.toFixed(3), numericValue: cls },
    },
  });
  /** Трасса прогона: один сдвиг с узлом, по которому видно, чья она. */
  const traceOf = (nodeId: number) => ({ traceEvents: [
    { name: 'LayoutShift', ts: 1, args: { data: { score: 0.1, weighted_score_delta: 0.1, had_recent_input: false,
      is_main_frame: true, impacted_nodes: [{ node_id: nodeId, old_rect: [0, 0, 1, 1], new_rect: [0, 9, 1, 1] }] } } },
  ] });

  function runRuns(reports: Array<unknown | null>, name: string, traces = false): { row: string; details: string | null } {
    const md = join(dir, `${name}.md`);
    const paths = reports.map((r, i) => {
      const p = join(dir, `${name}-${i + 1}.json`);
      if (r !== null) writeFileSync(p, typeof r === 'string' ? r : JSON.stringify(r));
      // Имя трассы — как у lighthouse --save-assets: X.json → X-0.trace.json.
      if (traces && r !== null) writeFileSync(join(dir, `${name}-${i + 1}-0.trace.json`), JSON.stringify(traceOf(100 + i)));
      return p;
    });
    const row = execFileSync('python3', [SCRIPT, 'lighthouse-runs', PAGE, md, ...paths], { encoding: 'utf-8' }).trim();
    return { row, details: existsSync(md) ? readFileSync(md, 'utf-8') : null };
  }

  it('в таблице — прогон с медианой производительности, разброс — сразу под заголовком', () => {
    const { row, details } = runRuns([report(0.62, 3900, 1060, 0), report(0.31, 7500, 450, 0.162), report(0.43, 6100, 15000, 0.009)], 'med3');
    expect(row).toBe(`| ${PAGE} | 43 | 92 | 92 | 96 | 6.1 s | — | 0.009 | 15000 ms |`);
    const lines = (details ?? '').split('\n');
    expect(lines[0]).toBe(`**${PAGE}** — TBT 15000 ms, LCP 6.1 s`);
    expect(lines[1]).toBe('- 3 прогона: производительность 31–62 (в таблице 43), LCP 3.9–7.5 с, TBT 450–15 000 мс, CLS 0.000–0.162');
  });

  it('трасса — того же прогона, что и таблица', () => {
    // Медиана — второй файл (0.43); его трасса несёт узел 101.
    const { details } = runRuns([report(0.62, 3900, 1060, 0), report(0.43, 6100, 900, 0), report(0.31, 7500, 450, 0)], 'medtrace', true);
    expect(details ?? '').toContain('узел 101 ');
    expect(details ?? '').not.toContain('узел 100 ');
    expect(details ?? '').not.toContain('узел 102 ');
  });

  it('не прочитанный прогон назван; из двух — нижний: осторожнее', () => {
    const { row, details } = runRuns([report(0.8, 3000, 200, 0), null, report(0.6, 4000, 300, 0)], 'med2');
    expect(row).toMatch(new RegExp(`^\\| ${PAGE.replace(/[/.]/g, '\\$&')} \\| 60 \\|`));
    expect(details ?? '').toContain('- 2 прогона: производительность 60–80 (в таблице 60), LCP 3.0–4.0 с, TBT 200–300 мс, CLS 0.000; не прочитано 1 из 3');
  });

  it('ни один не прочитан — «не измерено», а не тишина и не пустая строка', () => {
    const { row, details } = runRuns([null, '{"categories": ', '[1]'], 'med0');
    expect(row).toBe(`| ${PAGE} | не измерено: ни один из 3 прогонов Lighthouse не прочитан | | | | | | | |`);
    expect(details).toBeNull();
    // Отчёт прочитан, но балла в нём нет — это не «не прочитан» (ревью #4158).
    const noScore = runRuns([null, '{"categories": ', { categories: {} }], 'med0b');
    expect(noScore.row).toBe(`| ${PAGE} | не измерено: Lighthouse не дал балла ни в одном из 3 прогонов (не прочитано 2) — причина в расшифровке | | | | | | | |`);
  });

  it('одинаковые прогоны — без ложного диапазона', () => {
    const r = report(0.5, 4000, 300, 0.01);
    const { details } = runRuns([r, r, r], 'medsame');
    expect(details ?? '').toContain('- 3 прогона: производительность 50 (в таблице 50), LCP 4.0 с, TBT 300 мс, CLS 0.010');
  });

  // Ревью #4040: ожидание сервера плавает от прогона к прогону, по одной цифре
  // медианного прогона «сервер медленный» не решить.
  it('запрос LCP — ожидание и передача в каждом прогоне по порядку, «—» у не разобранного', () => {
    const img = 'https://vedarai.ru/api/images/s3/photos/a/cover.640.webp';
    const withImg = (perf: number) => ({ ...report(perf, 4000, 300, 0), audits: { ...report(perf, 4000, 300, 0).audits,
      'largest-contentful-paint-element': { details: { type: 'list', items: [{ type: 'table', items: [
        { node: { selector: 'img', snippet: '<img src="/api/images/s3/photos/a/cover.640.webp">' } }] }] } },
      'network-requests': { details: { items: [{ url: img }] } } } });
    const traceFor = (wait: number, transfer: number) => ({ traceEvents: [
      { name: 'ResourceSendRequest', args: { data: { requestId: '1', url: img } } },
      { name: 'ResourceReceiveResponse', args: { data: { requestId: '1', timing: { requestTime: 10, sendEnd: 1, receiveHeadersStart: 1 + wait, receiveHeadersEnd: 1 + wait } } } },
      { name: 'ResourceFinish', args: { data: { requestId: '1', finishTime: 10 + (1 + wait + transfer) / 1000 } } },
    ] });
    const md = join(dir, 'across.md');
    const runs: Array<[number, unknown]> = [[0.7, traceFor(812, 51)], [0.5, traceFor(1490, 60)], [0.6, { traceEvents: [] }]];
    const paths = runs.map(([perf, trace], i) => {
      const p = join(dir, `across-${i + 1}.json`);
      writeFileSync(p, JSON.stringify(withImg(perf)));
      writeFileSync(join(dir, `across-${i + 1}-0.trace.json`), JSON.stringify(trace));
      return p;
    });
    execFileSync('python3', [SCRIPT, 'lighthouse-runs', PAGE, md, ...paths], { encoding: 'utf-8' });
    const lines = readFileSync(md, 'utf-8').split('\n');
    expect(lines[2]).toBe('- запрос LCP по прогонам (3): ожидание ответа сервера 812, 1 490, — мс; передача 51, 60, — мс '
      + '(по трассе каждого прогона, «—» — не разобрано)');
  });
});

/**
 * Замер раннера рядом с цифрами Lighthouse (05.12).
 *
 * Прогон 23: LCP /catalog в таблице вырос с 5,1 до 7,6 с без правок, которые
 * могли это дать. Наяву картинка первого экрана появилась через 1,70 и 1,71 с:
 * Lighthouse в режиме simulate LCP не мерит, а пересчитывает на медленный
 * телефон, и множитель пересчёта плавает со скоростью раннера. Отчёт не
 * печатал ни замера, ни скорости раннера — сравнивать дни было не по чему.
 * Теперь в таблице рядом с LCP стоит замер, а в расшифровке — замер и
 * скорость раннера в каждом прогоне и во сколько раз пересчёт больше.
 *
 * Форма отчёта (`audits.metrics`, `environment`, `configSettings`,
 * `runWarnings`) снята с настоящего отчёта Lighthouse 12.8.2.
 */
describe('замер раннера и пересчёт Lighthouse', () => {
  type Facts = {
    lcp?: unknown; fcp?: unknown; model?: unknown; bench?: unknown; method?: unknown;
    warnings?: unknown; error?: unknown; version?: unknown; agent?: unknown; perf?: number | null;
  };
  const AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/153.0.0.0 Safari/537.36';
  const TOOL = '(Lighthouse 12.8.2, Chrome 153)';
  const SIMULATE = `- режим simulate ${TOOL}: замер шёл без замедления, а LCP, TBT и большую часть балла `
    + 'производительности в таблице Lighthouse пересчитал на медленный телефон; CLS — замер';
  const COMPARE = '. Пересчёт строится из того, что раннер увидел в этом прогоне (задачи главного потока, ответ сервера), '
    + 'и плавает вместе с загрузкой раннера; скорость раннера — отдельная проба до загрузки страницы, в пересчёт не входит. '
    + 'Дни сравнивают по замеру';

  /** Отчёт с полями замера. Не названное поле в отчёт не попадает вовсе. */
  const measured = (f: Facts) => ({
    lighthouseVersion: 'version' in f ? f.version : '12.8.2',
    environment: { benchmarkIndex: f.bench, hostUserAgent: 'agent' in f ? f.agent : AGENT },
    configSettings: { throttlingMethod: f.method, throttling: { cpuSlowdownMultiplier: 4 } },
    runWarnings: f.warnings,
    runtimeError: f.error,
    categories: {
      performance: { score: 'perf' in f ? f.perf : 0.57 }, seo: { score: 0.92 }, accessibility: { score: 0.92 },
      'best-practices': { score: 0.96 },
    },
    audits: {
      'largest-contentful-paint': { displayValue: typeof f.model === 'number' ? `${(f.model / 1000).toFixed(1)} s` : '7.6 s', numericValue: f.model },
      'cumulative-layout-shift': { displayValue: '0.010', numericValue: 0.01 },
      'total-blocking-time': { displayValue: '650 ms', numericValue: 650 },
      metrics: { details: { type: 'debugdata', items: [
        { firstContentfulPaint: 2900, largestContentfulPaint: f.model, observedFirstContentfulPaint: f.fcp, observedLargestContentfulPaint: f.lcp },
        { lcpInvalidated: false },
      ] } },
    },
  });
  const CATALOG = { lcp: 1702, fcp: 1120, model: 7560, bench: 1480, method: 'simulate' };

  function runMany(reports: Array<unknown | null>, name: string): { row: string; lines: string[] } {
    const md = join(dir, `${name}.md`);
    const paths = reports.map((r, i) => {
      const p = join(dir, `${name}-${i + 1}.json`);
      if (r !== null) writeFileSync(p, typeof r === 'string' ? r : JSON.stringify(r));
      return p;
    });
    const row = execFileSync('python3', [SCRIPT, 'lighthouse-runs', PAGE, md, ...paths], { encoding: 'utf-8' }).trim();
    return { row, lines: existsSync(md) ? readFileSync(md, 'utf-8').split('\n') : [] };
  }
  const one = (f: Facts, name: string): { row: string; lines: string[] } => {
    const { row, details } = run(measured(f), name);
    return { row, lines: (details ?? '').split('\n') };
  };

  it('в таблице рядом с LCP Lighthouse — замер раннера: 7,6 с после пересчёта и 1,7 с наяву', () => {
    const { row } = one(CATALOG, 'obs-row');
    expect(row).toBe(`| ${PAGE} | 57 | 92 | 92 | 96 | 7.6 s | 1.7 s | 0.010 | 650 ms |`);
  });

  it('один прогон, цифры настоящего отчёта: замер, скорость раннера и во сколько раз пересчёт больше', () => {
    // Настоящий отчёт Lighthouse 12.8.2 с локальной страницы (05.12): наяву LCP 370 мс,
    // после пересчёта 1 171 мс, benchmarkIndex 2123.5.
    const { lines } = one({ lcp: 370, fcp: 370, model: 1171, bench: 2123.5, method: 'simulate' }, 'obs-one');
    // Строки о замере — сразу под заголовком страницы, раньше остальной расшифровки.
    expect(lines[0]).toBe(`**${PAGE}**`);
    expect(lines[1]).toBe('- замер раннера: LCP 370 мс; FCP 370 мс; скорость раннера 2 124 (benchmarkIndex: меньше — медленнее)');
    expect(lines[2]).toBe(`${SIMULATE}. LCP после пересчёта: 1 171 мс — ×3.2 к замеру${COMPARE}`);
  });

  it('несколько прогонов — по порядку прогонов; у не прочитанного «—»', () => {
    const { row, lines } = runMany([
      measured(CATALOG), measured({ lcp: 1688, fcp: 1101, model: 5010, bench: 2210, method: 'simulate', perf: 0.71 }), null,
    ], 'obs-runs');
    // В таблице — нижний из двух прочитанных (0.57): его пересчёт и его замер.
    expect(row).toBe(`| ${PAGE} | 57 | 92 | 92 | 96 | 7.6 s | 1.7 s | 0.010 | 650 ms |`);
    expect(lines[1]).toContain('- 2 прогона: производительность 57–71 (в таблице 57)');
    expect(lines[2]).toBe('- замер раннера по прогонам (3): LCP 1 702, 1 688, — мс; FCP 1 120, 1 101, — мс; '
      + 'скорость раннера 1 480, 2 210, — (benchmarkIndex: меньше — медленнее; «—» — в отчёте нет или прогон не прочитан)');
    // Замер почти один и тот же, а пересчёт разошёлся в полтора раза — вместе со скоростью раннера.
    expect(lines[3]).toBe(`${SIMULATE}. LCP после пересчёта по прогонам: 7 560, 5 010, — мс — ×4.4, ×3.0, — к замеру${COMPARE}`);
  });

  it('порядок под заголовком страницы: разброс, запрос LCP по прогонам, замер раннера, режим — и только потом расшифровка', () => {
    const img = 'https://vedarai.ru/api/images/s3/photos/a/cover.640.webp';
    const withImg = (f: Facts) => {
      const r = measured(f);
      return { ...r, audits: { ...r.audits,
        'largest-contentful-paint-element': { details: { type: 'list', items: [{ type: 'table', items: [
          { node: { selector: 'img', snippet: '<img src="/api/images/s3/photos/a/cover.640.webp">' } }] }] } },
        'network-requests': { details: { items: [{ url: img }] } } } };
    };
    const trace = { traceEvents: [
      { name: 'ResourceSendRequest', args: { data: { requestId: '1', url: img } } },
      { name: 'ResourceReceiveResponse', args: { data: { requestId: '1', timing: { requestTime: 10, sendEnd: 1, receiveHeadersStart: 813, receiveHeadersEnd: 813 } } } },
      { name: 'ResourceFinish', args: { data: { requestId: '1', finishTime: 10.864 } } },
    ] };
    const md = join(dir, 'obs-order.md');
    const paths = [withImg(CATALOG), withImg({ ...CATALOG, perf: 0.7 })].map((r, i) => {
      const p = join(dir, `obs-order-${i + 1}.json`);
      writeFileSync(p, JSON.stringify(r));
      writeFileSync(join(dir, `obs-order-${i + 1}-0.trace.json`), JSON.stringify(trace));
      return p;
    });
    execFileSync('python3', [SCRIPT, 'lighthouse-runs', PAGE, md, ...paths], { encoding: 'utf-8' });
    const lines = readFileSync(md, 'utf-8').split('\n');
    expect(lines[0]).toBe(`**${PAGE}** — TBT 650 ms, LCP 7.6 s`);
    expect(lines[1]).toMatch(/^- 2 прогона: производительность 57–70/);
    expect(lines[2]).toMatch(/^- запрос LCP по прогонам \(2\): ожидание ответа сервера 812, 812 мс/);
    expect(lines[3]).toMatch(/^- замер раннера по прогонам \(2\): LCP 1 702, 1 702 мс/);
    expect(lines[4]).toMatch(/^- режим simulate /);
    expect(lines[5]).toMatch(/^- элемент LCP: `img`/);
  });

  it('файл прогона — не отчёт (список, строка): у него «—», а режим остальных прогонов не становится «разным»', () => {
    const { lines } = runMany([measured(CATALOG), '[1, 2]', '"строка"'], 'obs-notreport');
    expect(lines[1]).toContain('не прочитано 2 из 3');
    expect(lines[2]).toMatch(/^- замер раннера по прогонам \(3\): LCP 1 702, —, — мс; FCP 1 120, —, — мс; скорость раннера 1 480, —, — /);
    expect(lines[3]).toBe(`${SIMULATE}. LCP после пересчёта по прогонам: 7 560, —, — мс — ×4.4, —, — к замеру${COMPARE}`);
  });

  it('замер в таблице — того же прогона, что и остальная строка', () => {
    // Медиана по производительности — второй файл: его замер 2,3 с, а не 1,7 и не 1,1.
    const { row } = runMany([
      measured({ ...CATALOG, perf: 0.8 }), measured({ ...CATALOG, lcp: 2290, model: 8040, perf: 0.5 }),
      measured({ ...CATALOG, lcp: 1100, perf: 0.3 }),
    ], 'obs-median');
    expect(row).toBe(`| ${PAGE} | 50 | 92 | 92 | 96 | 8.0 s | 2.3 s | 0.010 | 650 ms |`);
  });

  it('прогон без балла в медиану не идёт, но его замер, ошибка и предупреждение Lighthouse названы', () => {
    const slow = 'The tested device appears to have a slower CPU than Lighthouse expects.';
    const { lines } = runMany([
      measured(CATALOG),
      measured({ lcp: 9000, bench: 640, method: 'simulate', perf: null, warnings: [slow],
        error: { code: 'PAGE_HUNG', message: 'Lighthouse was unable to reliably load the page.' } }),
      measured({ ...CATALOG, perf: 0.6, warnings: [slow] }),
    ], 'obs-failed');
    // Второй прогон прочитан, у него нет балла: «без балла», а не «не прочитано».
    expect(lines[1]).toContain('; без балла 1 из 3');
    expect(lines[1]).not.toContain('не прочитано');
    expect(lines[2]).toContain('LCP 1 702, 9 000, 1 702 мс');
    expect(lines[2]).toContain('скорость раннера 1 480, 640, 1 480');
    expect(lines[4]).toBe('- ошибка Lighthouse (прогон 2): `PAGE_HUNG: Lighthouse was unable to reliably load the page.`');
    // Одинаковое предупреждение — одной строкой с номерами прогонов.
    expect(lines[5]).toBe(`- предупреждение Lighthouse (прогон 2, 3): \`${slow}\``);
    expect(lines.filter((l) => l.includes('Lighthouse (прогон'))).toHaveLength(2);
  });

  it('режимы devtools и provided: цифры таблицы и есть замер — множителя и слова «пересчёт на» нет', () => {
    const dev = one({ ...CATALOG, method: 'devtools' }, 'obs-devtools').lines;
    expect(dev[2]).toBe(`- режим devtools ${TOOL}: замедление включено в самом браузере, цифры таблицы — замер, без пересчёта`);
    const provided = one({ ...CATALOG, method: 'provided' }, 'obs-provided').lines;
    expect(provided[2]).toBe(`- режим provided ${TOOL}: Lighthouse сам не замедлял (было ли замедление снаружи, по отчёту не видно), цифры таблицы — замер, без пересчёта`);
    for (const lines of [dev, provided]) {
      expect(lines.join('\n')).not.toContain('×');
      expect(lines.join('\n')).not.toContain('пересчитал');
    }
  });

  it('режим не назван, незнаком или разный по прогонам — сказано как есть, без вывода о пересчёте', () => {
    const { method: _drop, ...noMethod } = CATALOG;
    expect(one(noMethod, 'obs-nomethod').lines[2])
      .toBe(`- режим замедления ${TOOL} в отчёте не назван: пересчитаны ли цифры таблицы, по отчёту не видно`);
    // Режим записан не строкой — это «не назван», а не режим «4».
    expect(one({ ...CATALOG, method: 4 }, 'obs-nummethod').lines[2])
      .toBe(`- режим замедления ${TOOL} в отчёте не назван: пересчитаны ли цифры таблицы, по отчёту не видно`);
    expect(one({ ...CATALOG, method: '  ' }, 'obs-blankmethod').lines[2])
      .toBe(`- режим замедления ${TOOL} в отчёте не назван: пересчитаны ли цифры таблицы, по отчёту не видно`);
    expect(one({ ...CATALOG, method: 'lantern`2' }, 'obs-newmethod').lines[2])
      .toBe(`- режим замедления ${TOOL}: \`lantern'2\` — что он значит для цифр таблицы, скрипт не знает`);
    const mixed = runMany([measured(CATALOG), measured({ ...CATALOG, method: 'devtools', perf: 0.6 }), measured({ ...noMethod, perf: 0.7 })], 'obs-mixed').lines;
    expect(mixed[3]).toBe(`- режим замедления ${TOOL} по прогонам разный: \`simulate\`, \`devtools\`, — — цифры таблицы между прогонами не сравнимы`);
    for (const text of [one(noMethod, 'obs-nomethod2').lines.join('\n'), mixed.join('\n')]) {
      expect(text).not.toContain('×');
      expect(text).not.toContain('пересчитал');
    }
  });

  it('пересчёта нет или замер — ноль: множителя нет, деления на ноль нет', () => {
    const { model: _drop, ...noModel } = CATALOG;
    expect(one(noModel, 'obs-nomodel').lines[2]).toBe(`${SIMULATE}${COMPARE}`);
    const zero = one({ ...CATALOG, lcp: 0 }, 'obs-zero');
    // Ноль в отчёте — это записанный ноль: он печатается как есть, а делить на него нельзя.
    expect(zero.row.split(' | ')[6]).toBe('0.0\u00a0s');
    expect(zero.lines[1]).toBe('- замер раннера: LCP 0 мс; FCP 1 120 мс; скорость раннера 1 480 (benchmarkIndex: меньше — медленнее)');
    expect(zero.lines[2]).toBe(`${SIMULATE}. LCP после пересчёта: 7 560 мс${COMPARE}`);
    const { lcp: _lcp, ...noSeen } = CATALOG;
    const lines = one(noSeen, 'obs-noseen').lines;
    expect(lines[1]).toBe('- замер раннера: FCP 1 120 мс; скорость раннера 1 480 (benchmarkIndex: меньше — медленнее)');
    expect(lines[2]).toBe(`${SIMULATE}. LCP после пересчёта: 7 560 мс${COMPARE}`);
    // В нескольких прогонах множитель стоит только у прогона, где есть и замер, и пересчёт.
    const many = runMany([measured(noSeen), measured({ ...CATALOG, perf: 0.6 }), measured({ ...noModel, perf: 0.7 })], 'obs-partial').lines;
    expect(many[3]).toBe(`${SIMULATE}. LCP после пересчёта по прогонам: 7 560, 7 560, — мс — —, ×4.4, — к замеру${COMPARE}`);
  });

  it('скорости раннера в отчёте нет — пояснения о ней тоже нет; версии не названы — скобок нет', () => {
    const lines = one({ lcp: 1702, method: 'simulate', version: 12, agent: 'curl/8' }, 'obs-bare').lines;
    expect(lines[1]).toBe('- замер раннера: LCP 1 702 мс');
    expect(lines[2]).toMatch(/^- режим simulate: замер шёл без замедления/);
  });

  it('о замере в отчёте ничего нет — строк нет: молчание не печатается как «хорошо»', () => {
    const { row, details } = run(LH12, 'obs-silent');
    expect(row.split(' | ')[6]).toBe('—');
    for (const word of ['замер раннера', 'режим', 'предупреждение Lighthouse', 'ошибка Lighthouse']) {
      expect(details ?? '').not.toContain(word);
    }
    // Отчёт без единого аудита, но с замером: расшифровка появляется ради него.
    const only = run({ categories: {}, audits: { metrics: { details: { items: [{ observedLargestContentfulPaint: 1702 }] } } } }, 'obs-only');
    expect(only.row).toBe(`| ${PAGE} | — | — | — | — | — | 1.7 s | — | — |`);
    expect(only.details).toBe(`**${PAGE}**\n- замер раннера: LCP 1 702 мс\n- режим замедления в отчёте не назван: пересчитаны ли цифры таблицы, по отчёту не видно\n\n`);
  });

  it.each([
    ['список замеров — строка', { audits: { metrics: { details: { items: 'нет' } } } }],
    ['список замеров пуст', { audits: { metrics: { details: { items: [] } } } }],
    ['первая запись — число', { audits: { metrics: { details: { items: [7] } } } }],
    ['аудит замеров — список', { audits: { metrics: [] } }],
    ['окружение — список', { environment: [1500], audits: {} }],
    ['режим — число', { configSettings: { throttlingMethod: 4 }, audits: {} }],
    ['предупреждения — строка', { runWarnings: 'slow', audits: {} }],
    ['ошибка — строка', { runtimeError: 'PAGE_HUNG', audits: {} }],
  ])('поле не того вида (%s) — строк о замере нет, а не падение', (_name, extra) => {
    const { row, details } = run({ categories: { performance: { score: 0.9 } }, ...extra }, `obs-shape-${_name.length}-${JSON.stringify(extra).length}`);
    expect(row).toBe(`| ${PAGE} | 90 | — | — | — | — | — | — | — |`);
    expect(details).toBeNull();
  });

  it('значение не числом — «—», а не выдуманный ноль: строка, да/нет, отрицательное, NaN и бесконечность', () => {
    for (const [i, bad] of ['"1702"', 'true', '-5', 'NaN', 'Infinity', 'null'].entries()) {
      const text = JSON.stringify(measured({ lcp: '__X__', fcp: '__X__', model: '__X__', bench: '__X__', method: 'simulate' }))
        .replaceAll('"__X__"', bad);
      const { row, details } = run(text, `obs-bad-${i}`);
      expect(row.split(' | ')[6], bad).toBe('—');
      expect(details ?? '', bad).not.toContain('замер раннера');
      expect(details ?? '', bad).not.toContain('nan');
      expect(details ?? '', bad).not.toContain('inf');
    }
    // Нулевая и отрицательная скорость раннера — не скорость.
    for (const [i, bench] of [0, -1500].entries()) {
      expect(one({ lcp: 1702, bench, method: 'simulate' }, `obs-bench-${i}`).lines[1]).toBe('- замер раннера: LCP 1 702 мс');
    }
  });

  it('слова Lighthouse — одной строкой в обратных кавычках, обрезаны, не больше трёх разных', () => {
    const long = `Redirected to https://example.com/[x](y) \`code\`\n# заголовок ${'я'.repeat(300)}`;
    const { lines } = one({ ...CATALOG, warnings: [long, 'второе', '', 7, 'третье', 'четвёртое', 'пятое'] }, 'obs-warn');
    const warn = lines.filter((l) => l.startsWith('- предупреждение Lighthouse'));
    expect(warn).toHaveLength(3);
    // Один прогон — номера прогона нет.
    expect(warn[0].startsWith("- предупреждение Lighthouse: `Redirected to https://example.com/[x](y) 'code' # заголовок яяя")).toBe(true);
    expect(warn[0].endsWith('…`')).toBe(true);
    expect(warn[0]).not.toContain('\n');
    expect([...warn[0]].filter((c) => c === '`')).toHaveLength(2);
    expect(warn[0].length).toBeLessThanOrEqual('- предупреждение Lighthouse: '.length + 202);
    expect(warn.slice(1)).toEqual(['- предупреждение Lighthouse: `второе`', '- предупреждение Lighthouse: `третье`']);
    expect(lines).toContain('- предупреждений Lighthouse ещё 2: названы первые 3');
  });

  it('ошибку Lighthouse предел на предупреждения не вытесняет; повтор в одном прогоне — один номер', () => {
    const { lines } = runMany([
      measured({ ...CATALOG, warnings: ['первое', 'второе', 'третье', 'четвёртое', 'первое'] }),
      measured({ ...CATALOG, perf: 0.6 }),
      measured({ lcp: 9000, method: 'simulate', perf: null, error: { code: 'NO_FCP', message: 'The page did not paint any content.' } }),
    ], 'obs-error-first');
    const said = lines.filter((l) => / Lighthouse/.test(l) && !l.startsWith('- режим'));
    expect(said).toEqual([
      '- ошибка Lighthouse (прогон 3): `NO_FCP: The page did not paint any content.`',
      '- предупреждение Lighthouse (прогон 1): `первое`',
      '- предупреждение Lighthouse (прогон 1): `второе`',
      '- предупреждение Lighthouse (прогон 1): `третье`',
      '- предупреждений Lighthouse ещё 1: названы первые 3',
    ]);
  });

  it('у ошибки только код или только слова — названо то, что есть', () => {
    expect(one({ ...CATALOG, error: { code: 'PAGE_HUNG' } }, 'obs-err-code').lines).toContain('- ошибка Lighthouse: `PAGE_HUNG`');
    expect(one({ ...CATALOG, error: { message: 'Не загрузилась', code: 7 } }, 'obs-err-msg').lines).toContain('- ошибка Lighthouse: `Не загрузилась`');
    expect(one({ ...CATALOG, error: { code: ' ', message: '' } }, 'obs-err-empty').lines.join('\n')).not.toContain('ошибка Lighthouse');
  });

  it('сбой в самих строках о замере шаг не роняет: он назван строкой, таблица и расшифровка на месте', () => {
    // Строки о замере — справка. Шаг Lighthouse идёт под `bash -e`: необработанный
    // сбой здесь оставил бы страницу без строки в таблице. Сбой подставлен в
    // настоящий модуль: на отчётах он не воспроизводится — разбор полей не падает.
    writeFileSync(join(dir, 'obs-boom.json'), JSON.stringify(measured(CATALOG)));
    const out = execFileSync('python3', ['-c', [
      'import importlib.util, sys',
      'spec = importlib.util.spec_from_file_location("site_audit", sys.argv[1])',
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      'def boom(reports): raise TypeError("подставной сбой")',
      'm.runner_lines = boom',
      'print(m.runner_lines_safe([{}]))',
      'print(m.lighthouse_cli(["https://vedarai.ru/map", sys.argv[2], sys.argv[3]]))',
    ].join('\n'), SCRIPT, join(dir, 'obs-boom.json'), join(dir, 'obs-boom.md')], { encoding: 'utf-8' });
    expect(out).toContain("['- замер раннера: не разобран (TypeError: подставной сбой)']");
    expect(out).toContain(`| ${PAGE} | 57 | 92 | 92 | 96 | 7.6 s | 1.7\u00a0s | 0.010 | 650 ms |`);
    expect(readFileSync(join(dir, 'obs-boom.md'), 'utf-8')).toBe(`**${PAGE}**\n- замер раннера: не разобран (TypeError: подставной сбой)\n\n`);
    // Тот же сбой на пути lighthouse-runs — им идёт workflow.
    writeFileSync(join(dir, 'obs-boom-2.json'), JSON.stringify(measured({ ...CATALOG, perf: 0.6 })));
    const runs = execFileSync('python3', ['-c', [
      'import importlib.util, sys',
      'spec = importlib.util.spec_from_file_location("site_audit", sys.argv[1])',
      'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
      'def boom(reports): raise TypeError("подставной сбой")',
      'm.runner_lines = boom',
      'print(m.lighthouse_runs_cli(["https://vedarai.ru/map", sys.argv[2], sys.argv[3], sys.argv[4]]))',
    ].join('\n'), SCRIPT, join(dir, 'obs-boom-runs.md'), join(dir, 'obs-boom.json'), join(dir, 'obs-boom-2.json')], { encoding: 'utf-8' });
    expect(runs).toContain(`| ${PAGE} | 57 | 92 | 92 | 96 | 7.6 s | 1.7\u00a0s | 0.010 | 650 ms |`);
    expect(runs.trim().endsWith('0')).toBe(true);
    const runsLines = readFileSync(join(dir, 'obs-boom-runs.md'), 'utf-8').split('\n');
    expect(runsLines[1]).toMatch(/^- 2 прогона: /);
    expect(runsLines[2]).toBe('- замер раннера: не разобран (TypeError: подставной сбой)');
  });

  it('все прогоны с ошибкой Lighthouse: строка «не измерено» говорит «без балла», а ошибка названа в расшифровке', () => {
    const err = { code: 'NO_FCP', message: 'The page did not paint any content.' };
    const bad = measured({ ...CATALOG, perf: null, error: err, warnings: ['The page loaded too slowly'] });
    const { row, lines } = runMany([bad, bad, bad], 'obs-all-error');
    expect(row).toBe(`| ${PAGE} | не измерено: Lighthouse не дал балла ни в одном из 3 прогонов — причина в расшифровке | | | | | | | |`);
    expect(lines[0]).toBe(`**${PAGE}**`);
    expect(lines).toContain('- ошибка Lighthouse (прогон 1, 2, 3): `NO_FCP: The page did not paint any content.`');
    expect(lines).toContain('- предупреждение Lighthouse (прогон 1, 2, 3): `The page loaded too slowly`');
    expect(lines.some((l) => l.startsWith('- замер раннера по прогонам (3): LCP 1 702, 1 702, 1 702 мс'))).toBe(true);
  });

  it('балл да/нет, NaN или бесконечность — не балл', () => {
    for (const [i, bad] of ['true', 'NaN', 'Infinity'].entries()) {
      const text = JSON.stringify(measured({ ...CATALOG, perf: 0.12345 })).replace('0.12345', bad);
      const { row } = runMany([text, measured({ ...CATALOG, perf: 0.4 })], `obs-badscore-${i}`);
      expect(row, bad).toMatch(new RegExp(`^\\| ${PAGE.replace(/[/.]/g, '\\$&')} \\| 40 \\|`));
    }
  });

  it('число, которое не влезает во float (10**400), — «—», а не падение скрипта', () => {
    const huge = '1' + '0'.repeat(400);
    for (const [i, key] of ['observedLargestContentfulPaint', 'benchmarkIndex', 'numericValue'].entries()) {
      const r = measured({ ...CATALOG, lcp: 1702, bench: 1480 });
      let text = JSON.stringify(r);
      text = key === 'numericValue'
        ? text.replace('"numericValue":7560', `"numericValue":${huge}`)
        : text.replace(key === 'benchmarkIndex' ? '"benchmarkIndex":1480' : '"observedLargestContentfulPaint":1702',
          key === 'benchmarkIndex' ? `"benchmarkIndex":${huge}` : `"observedLargestContentfulPaint":${huge}`);
      expect(text, key).toContain(huge);
      const { row } = runMany([text, measured({ ...CATALOG, perf: 0.6 })], `obs-huge-${i}`);
      expect(row.split(' | ').length, key).toBe(9);
      const single = run(text, `obs-huge-one-${i}`);
      expect(single.row.split(' | ').length, key).toBe(9);
    }
  });

  it('одиночный отчёт — не объект или слишком глубокий JSON: «не измерено», а не падение', () => {
    expect(run('[1, 2]', 'obs-one-list').row).toBe(`| ${PAGE} | не измерено: отчёт Lighthouse не того вида | | | | | | | |`);
    // Новые версии Python разбирают такую глубину и дают список, старые — RecursionError.
    // Оба исхода — «не измерено» с причиной; главное — скрипт не падает.
    expect(run('['.repeat(100000) + ']'.repeat(100000), 'obs-one-deep').row)
      .toMatch(/не измерено: отчёт Lighthouse (не прочитан|не того вида)/);
  });

  it('метрика NaN в отчёте — в разброс не идёт и скрипт не роняет', () => {
    const text = JSON.stringify(measured(CATALOG)).replace('"numericValue":650', '"numericValue":NaN');
    expect(text).toContain('NaN');
    const { lines } = runMany([text, measured({ ...CATALOG, perf: 0.6 })], 'obs-nan-metric');
    expect(lines[1]).toContain('TBT 650 мс');
    // Строки о цифрах — без «nan» (в строке о трассе есть имя временного файла теста).
    expect(lines.filter((l) => !l.startsWith('- горячие функции')).join('\n').toLowerCase()).not.toContain('nan');
  });

  it('JSON слишком глубокой вложенности — прогон не прочитан, а не падение', () => {
    const deep = '['.repeat(100000) + ']'.repeat(100000);
    const { row, lines } = runMany([deep, measured(CATALOG)], 'obs-deep');
    expect(row).toMatch(/\| 57 \|/);
    expect(lines[1]).toContain('не прочитано 1 из 2');
  });

  it('режим назван в части прогонов: это не «разный», не названный — прогоном', () => {
    const { method: _drop, ...noMethod } = CATALOG;
    const { lines } = runMany([measured(CATALOG), measured({ ...noMethod, perf: 0.6 }), measured({ ...CATALOG, perf: 0.7 })], 'obs-partly-named');
    const mode = lines.find((l) => l.startsWith('- режим')) ?? '';
    expect(mode.startsWith(`- режим simulate ${TOOL}; в прогоне 2 режим не назван: замер шёл без замедления`)).toBe(true);
    expect(mode).not.toContain('разный');
  });

  it('длинный незнакомый режим обрезан с «…», а не молча', () => {
    const long = 'x'.repeat(40);
    const line = one({ ...CATALOG, method: long }, 'obs-longmethod').lines[2];
    expect(line).toBe(`- режим замедления ${TOOL}: \`${'x'.repeat(19)}…\` — что он значит для цифр таблицы, скрипт не знает`);
  });

  it('версии Lighthouse и Chrome — по всем прочитанным прогонам, не по первому', () => {
    const other = measured({ ...CATALOG, perf: 0.6, version: '12.8.1', agent: AGENT.replace('153.0.0.0', '152.0.0.0') });
    const { lines } = runMany([measured(CATALOG), other, null], 'obs-versions');
    const mode = lines.find((l) => l.startsWith('- режим')) ?? '';
    expect(mode).toContain('(Lighthouse 12.8.1, Lighthouse 12.8.2, Chrome 152, Chrome 153)');
  });

  it('длинная ошибка Lighthouse — одной строкой, обратные кавычки заменены, обрезана с «…»', () => {
    const msg = `a\`b\nc ${'я'.repeat(300)}`;
    const line = one({ ...CATALOG, error: { code: 'X', message: msg } }, 'obs-err-long').lines.find((l) => l.startsWith('- ошибка')) ?? '';
    expect(line.startsWith("- ошибка Lighthouse: `X: a'b c яя")).toBe(true);
    expect(line.endsWith('…`')).toBe(true);
    expect([...line].filter((c) => c === '`')).toHaveLength(2);
    expect(line.slice(line.indexOf('`') + 1, -1)).toHaveLength(200);
  });

  it('только слова Lighthouse, без замера — названы и они', () => {
    const { details } = run({ categories: {}, audits: {}, runWarnings: ['Страница не успела загрузиться'] }, 'obs-warn-only');
    expect(details).toBe(`**${PAGE}**\n- предупреждение Lighthouse: \`Страница не успела загрузиться\`\n\n`);
  });

  describe('шапка таблицы', () => {
    const header = (): string[] => execFileSync('python3', [SCRIPT, 'lighthouse-header'], { encoding: 'utf-8' }).trimEnd().split('\n');
    const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

    it('называет оба LCP и говорит, чем они разные', () => {
      const [legend, blank, head, rule] = header();
      expect(legend).toContain('«LCP» — цифра Lighthouse: в режиме simulate это пересчёт на медленный телефон, а не замер');
      expect(legend).toContain('«LCP на раннере» — сколько прошло наяву');
      // Между пояснением и таблицей — пустая строка: иначе таблица не разметится.
      expect(blank).toBe('');
      expect(cells(head)).toEqual(['страница', 'производительность', 'SEO', 'доступность', 'практики', 'LCP', 'LCP на раннере', 'CLS', 'TBT']);
      expect(cells(rule).every((c) => c === '---')).toBe(true);
      expect(header()).toHaveLength(4);
    });

    it('столбцов в шапке столько же, сколько в каждой строке: с замером, без него и «не измерено»', () => {
      const [, , head, rule] = header();
      const width = cells(head).length;
      expect(cells(rule)).toHaveLength(width);
      const rows = [
        one(CATALOG, 'head-full').row,
        run(LH12, 'head-lh12').row,
        run('{"categories": ', 'head-broken').row,
        runMany([null, null], 'head-none').row,
        runMany([measured(CATALOG), null], 'head-runs').row,
      ];
      for (const row of rows) expect(cells(row), row).toHaveLength(width);
      // Замер стоит в столбце, который шапка называет «LCP на раннере», сразу за LCP Lighthouse.
      const at = cells(head).indexOf('LCP на раннере');
      expect(cells(head)[at - 1]).toBe('LCP');
      expect(cells(rows[0])[at]).toBe('1.7 s');
      expect(cells(rows[0])[at - 1]).toBe('7.6 s');
    });
  });
});
