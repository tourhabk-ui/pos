/**
 * Заглянуть в OCR-markdown паспорта прежде, чем строить парсер трека.
 * Роут вызывается с подменённой базой: судится ответ, а не текст исходника.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import { GET } from '@/app/api/cron/route-core-ocr-peek/route';

const ROW = {
  asked: 'inner-1', route_id: 'inner-1', title: 'К озеру', slug: 'k-ozeru', by_own_id: true, by_slug: false, pdf_url: 'https://example.test/p.pdf',
  markdown: 'абвгдежзик', pages: 1, processed_at: '2026-07-10',
};

function call(qs: string, secret = 'test-secret') {
  return GET(new NextRequest(`https://vedarai.ru/api/cron/route-core-ocr-peek?${qs}`, {
    headers: { authorization: `Bearer ${secret}` },
  }));
}

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  query.mockReset();
  query.mockResolvedValue({ rows: [ROW] });
});

describe('чей это паспорт, сказано в ответе', () => {
  it('один номер у двух строк: паспорт живого маршрута не выдаётся за паспорт двойника', async () => {
    query.mockResolvedValue({ rows: [
      { ...ROW, asked: 'x', route_id: 'x', title: 'Статья-двойник', slug: 'kl-x', pdf_url: null, markdown: null, pages: null, processed_at: null },
      { ...ROW, asked: 'x', by_own_id: false },
    ] });
    const body = await (await call('ids=x,nobody')).json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ asked: 'x', route_id: 'inner-1', title: 'К озеру', matched_by: 'card_id' });
    expect(body.ocr_missing).toEqual([
      { asked: 'x', route_id: 'x', title: 'Статья-двойник', slug: 'kl-x', matched_by: 'route_id' },
    ]);
    expect(body.route_not_found).toEqual(['nobody']);
    expect(query.mock.calls[0][1]).toEqual([['x', 'nobody']]);
  });
});

describe('маршрут можно назвать слагом', () => {
  it('ответ говорит, что нашёлся по слагу, а не по номеру карточки', async () => {
    query.mockResolvedValue({ rows: [{ ...ROW, asked: 'k-ozeru', by_own_id: false, by_slug: true }] });
    const body = await (await call('ids=k-ozeru')).json();
    expect(body.items[0]).toMatchObject({ asked: 'k-ozeru', route_id: 'inner-1', matched_by: 'slug' });
    expect(body.route_not_found).toEqual([]);
  });
});

describe('текст листается', () => {
  it('from и chars отдают кусок и называют начало следующего', async () => {
    const body = await (await call('ids=inner-1&from=2&chars=3')).json();
    expect(body.items[0]).toMatchObject({ preview: 'вгд', from: 2, next_from: 5, chars: 10 });
  });

  it('последний кусок: дальше читать нечего', async () => {
    const body = await (await call('ids=inner-1')).json();
    expect(body.items[0]).toMatchObject({ preview: ROW.markdown, next_from: null });
  });

  it.each(['from=-1', 'chars=0', 'chars=999999', 'from=x'])('%s — отказ, базу не спрашивали', async (bad) => {
    expect((await call(`ids=inner-1&${bad}`)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('id явные, доступ закрыт, запись запрещена', () => {
  it('без ids — отказ, а не выборка наугад', async () => {
    expect((await call('')).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('чужой ключ — 401', async () => {
    expect((await call('ids=inner-1', 'wrong')).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('ни одного изменяющего запроса', () => {
    const src = readFileSync(join(process.cwd(), 'app/api/cron/route-core-ocr-peek/route.ts'), 'utf-8');
    expect(src).not.toMatch(/\b(INSERT INTO|UPDATE |DELETE FROM)\b/);
  });
});
