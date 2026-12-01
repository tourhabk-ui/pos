// @vitest-environment node
/**
 * #3959, третий PR: сообщение администратору о новых правках туров.
 *
 * Здесь — текст одного сообщения и исходы двери крона. Захват, повтор и
 * снятие захвата при недоставке судит настоящий PostgreSQL
 * (tests/integration/tour-moderation.pg.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EDIT_SIGNAL_CLAIM_SQL, EDIT_SIGNAL_RELEASE_SQL, SIGNAL_TITLES_MAX, tourEditSignalText,
} from '@/lib/tours/edit-signal';

/** Колонки, которым запрос присваивает значения: всё между SET и WHERE, по запятым верхнего уровня. */
function assignedColumns(sql: string): string[] {
  const set = /\bset\b([\s\S]*?)\bwhere\b/i.exec(sql)?.[1];
  if (set === undefined) return [];
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of set) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((a) => a.split('=')[0].trim().replace(/^"?\w+"?\./, '').replace(/"/g, '').toLowerCase());
}

/** Исходник без комментариев: слово «UPDATE» в шапке модуля — не запись. */
function codeOf(rel: string): string {
  return readFileSync(join(process.cwd(), rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('сигнал пишет только свою отметку: ни содержания, ни статуса правки (ревью безопасности #4033)', () => {
  it('каждый его запрос присваивает только admin_signalled_at — все колонки после SET, в любом регистре', () => {
    for (const sql of [EDIT_SIGNAL_CLAIM_SQL, EDIT_SIGNAL_RELEASE_SQL]) expect(assignedColumns(sql), sql).toEqual(['admin_signalled_at']);
  });

  it('в коде модуля ровно два UPDATE — это два запроса выше; других глаголов записи нет, в любом регистре и с любыми пробелами', () => {
    const code = codeOf('lib/tours/edit-signal.ts');
    expect(code.match(/\bupdate\b/gi) ?? []).toHaveLength(2);
    expect(code.match(/\b(insert|delete|truncate|alter|copy|merge|drop|create)\b/gi) ?? []).toEqual([]);
  });

  it('разбор присваиваний ловит то, что проходило мимо прежней проверки', () => {
    expect(assignedColumns('UPDATE t SET admin_signalled_at = NULL, patch = $2::jsonb WHERE id = $1')).toEqual(['admin_signalled_at', 'patch']);
    expect(assignedColumns("update t set moderation_status = 'approved' where id = $1")).toEqual(['moderation_status']);
    expect(assignedColumns('UPDATE t e SET e.admin_signalled_at = COALESCE(e.updated_at, now()), "status" = 1 WHERE TRUE')).toEqual(['admin_signalled_at', 'status']);
  });
});

describe('текст сообщения о правках одного оператора', () => {
  it('новые туры и правки — числом, названия — в кавычках, разметка из названий экранирована', () => {
    expect(tourEditSignalText({
      partnerName: 'Камчатка <b>Тур</b>',
      items: [{ title: 'Вулкан & гейзеры', isNew: true }, { title: 'Сплав', isNew: false }, { title: '  ', isNew: false }],
    })).toBe([
      '<b>Туры ждут проверки</b>',
      'Компания: Камчатка &lt;b&gt;Тур&lt;/b&gt;',
      'Новых туров на публикацию: 1, правок туров на сайте: 2.',
      '«Вулкан &amp; гейзеры»',
      '«Сплав»',
      '«без названия»',
    ].join('\n'));
  });

  it(`не больше ${SIGNAL_TITLES_MAX} названий, остальные — числом`, () => {
    const items = Array.from({ length: SIGNAL_TITLES_MAX + 3 }, (_, i) => ({ title: `Тур ${i + 1}`, isNew: true }));
    const text = tourEditSignalText({ partnerName: null, items });
    expect(text.split('\n').filter((l) => l.startsWith('«'))).toHaveLength(SIGNAL_TITLES_MAX);
    expect(text).toContain('Компания: без названия');
    expect(text.endsWith('и ещё 3')).toBe(true);
  });
});

const h = vi.hoisted(() => ({
  run: vi.fn(),
  lease: { run: true } as unknown,
  recorded: [] as unknown[][],
}));
vi.mock('@/lib/tours/edit-signal', async (orig) => ({
  ...(await orig<typeof import('@/lib/tours/edit-signal')>()),
  runTourEditSignal: h.run,
}));
vi.mock('@/lib/agents/cron-lease', () => ({
  claimCronWindow: vi.fn(async () => h.lease),
  shouldRun: (l: { run?: boolean }) => l.run === true,
  leaseSkipBody: (key: string, min: number) => ({ skipped: true, key, window_min: min }),
}));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => { h.recorded.push(a); } }));

describe('дверь /api/cron/tour-edit-signal', () => {
  const call = async () => {
    const { GET } = await import('@/app/api/cron/tour-edit-signal/route');
    return GET(new Request('http://localhost/api/cron/tour-edit-signal', { headers: { Authorization: 'Bearer s' } }));
  };
  beforeEach(() => {
    process.env.CRON_SECRET = 's';
    h.run.mockReset();
    h.lease = { run: true };
    h.recorded.length = 0;
  });

  it('ноль новых правок — 200, прогон записан успехом с нулём', async () => {
    h.run.mockResolvedValue({ status: 'ok', claimed: 0, partners: 0, delivered: 0, failed: 0, reasons: [] });
    const res = await call();
    expect(res.status).toBe(200);
    expect(h.recorded[0]?.[2]).toBe('success');
  });

  it('отказ базы — 500, не «успех»', async () => {
    h.run.mockResolvedValue({ status: 'db_error' });
    expect((await call()).status).toBe(500);
    expect(h.recorded[0]?.[2]).toBe('failed');
  });

  it('сообщение не доставлено — 502; часть доставлена — прогон «частичный»', async () => {
    h.run.mockResolvedValue({ status: 'ok', claimed: 3, partners: 2, delivered: 1, failed: 1, reasons: ['http_403'] });
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ success: false, failed: 1, reasons: ['http_403'] });
    expect(h.recorded[0]?.[2]).toBe('partial');
    h.recorded.length = 0;
    h.run.mockResolvedValue({ status: 'ok', claimed: 1, partners: 1, delivered: 0, failed: 1, reasons: ['http_403'] });
    expect((await call()).status).toBe(502);
    expect(h.recorded[0]?.[2]).toBe('failed');
  });

  it('окно часа уже занято — пропуск без прогона', async () => {
    h.lease = { run: false };
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: true, key: 'tour-edit-signal', window_min: 60 });
    expect(h.run).not.toHaveBeenCalled();
  });
});
