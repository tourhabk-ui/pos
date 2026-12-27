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
  route_id: 'inner-1', card_id: 'card-1', pdf_url: 'https://example.test/p.pdf',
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

describe('паспорт находится по любому из двух номеров маршрута', () => {
  it('номер карточки не попадает в ocr_missing, чужой — попадает', async () => {
    const body = await (await call('ids=card-1,inner-1,nobody')).json();
    expect(body.ocr_missing).toEqual(['nobody']);
    expect(query.mock.calls[0][1]).toEqual([['card-1', 'inner-1', 'nobody']]);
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
