// @vitest-environment node
/**
 * Загрузка файла в базу знаний (админка): имя, размер и тип в хранилище
 * (проверка пишущих маршрутов 02.12).
 *
 * Имя файла шло в ключ хранилища как есть («../», «?» и прочее), размер не
 * ограничивался, а тип объекта, открытого всем по ссылке, задавала форма:
 * присланный как text/html, файл отдавался бы с нашего хранилища страницей.
 * Судится вызовом роута: вход, хранилище и выгрузка подменены.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => {
  process.env.S3_ACCESS_KEY = 'test-s3-access-placeholder';
  process.env.S3_SECRET_KEY = 'test-s3-secret-placeholder';
  process.env.S3_BUCKET = 'test-bucket';
  // Выгрузка в Timeweb включена: её тело сцена читает из подменённой сети.
  process.env.TIMEWEB_AI_KB_ID = 'test-kb';
  return { put: [] as Array<Record<string, unknown>> };
});
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin-1', role: 'admin' }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class { async send(cmd: { input: Record<string, unknown> }) { mocks.put.push(cmd.input); return {}; } },
  PutObjectCommand: class { constructor(public input: Record<string, unknown>) {} },
  ListObjectsV2Command: class { constructor(public input: Record<string, unknown>) {} },
}));

import { POST } from '@/app/api/ai/knowledge-base/route';

function upload(name: string, body: string | Uint8Array, type = 'text/plain') {
  const form = new FormData();
  form.append('type', 'file');
  form.append('file', new File([body], name, { type }));
  return POST(new NextRequest('http://localhost/api/ai/knowledge-base', { method: 'POST', body: form }));
}

/** Тела запросов выгрузки в Timeweb. */
const sent: Array<{ documents: Array<{ url: string }> }> = [];
beforeEach(() => {
  mocks.put.length = 0;
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)) as { documents: Array<{ url: string }> });
    return new Response('{}', { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /api/ai/knowledge-base — файл', () => {
  it('имя с путём и знаками адреса — в ключе только буквы, цифры, «.», «_» и «-»', async () => {
    await upload('../../секреты/план?v=1#x.md', '# план');
    expect(mocks.put).toHaveLength(1);
    const key = String(mocks.put[0]!.Key);
    expect(key).toMatch(/^knowledge-base\/\d+_секретыпланv1x\.md$/);
    expect(key).not.toMatch(/\.\.|\/\.|\?|#/);
  });

  it('ссылка на файл в выгрузке закодирована: буквы любого алфавита в адресе не ломают его', async () => {
    await upload('Памятка по медведям.md', '# памятка');
    const key = String(mocks.put[0]!.Key);
    const url = sent[0]!.documents[0]!.url;
    expect(url).toMatch(/^https:\/\/[^ ]+\/test-bucket\/knowledge-base\/\d+_%D0%9F/);
    expect(decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))).toBe(key.slice('knowledge-base/'.length));
    expect(url).not.toMatch(/[^\x21-\x7e]/);
  });

  it('объект открыт всем по ссылке — его тип всегда текст, а не то, что назвала форма', async () => {
    await upload('page.html', '<script>alert(1)</script>', 'text/html');
    expect(mocks.put[0]!.ContentType).toBe('text/plain; charset=utf-8');
  });

  it('имя из одних запрещённых знаков — «document»', async () => {
    await upload('../..', 'текст');
    expect(String(mocks.put[0]!.Key)).toMatch(/^knowledge-base\/\d+_document$/);
  });

  it('файл больше 2 МБ — 413 словами, в хранилище не пишется', async () => {
    const res = await upload('big.md', new Uint8Array(2 * 1024 * 1024 + 1));
    expect(res.status).toBe(413);
    expect((await res.json() as { error: string }).error).toContain('2 МБ');
    expect(mocks.put).toHaveLength(0);
  });

  it('файла нет — 400 по-русски', async () => {
    const form = new FormData();
    form.append('type', 'file');
    form.append('file', 'не файл');
    const res = await POST(new NextRequest('http://localhost/api/ai/knowledge-base', { method: 'POST', body: form }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('Файл не передан');
  });
});
