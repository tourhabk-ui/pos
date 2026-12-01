// @vitest-environment node
/**
 * #3959, третий PR: сообщение администратору о новых правках туров.
 *
 * Здесь — текст одного сообщения и исходы двери крона. Захват, повтор и
 * снятие захвата при недоставке судит настоящий PostgreSQL
 * (tests/integration/tour-moderation.pg.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SIGNAL_TITLES_MAX, tourEditSignalText } from '@/lib/tours/edit-signal';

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
