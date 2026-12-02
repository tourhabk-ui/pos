// @vitest-environment node
/**
 * Загрузка снимка в админке: имя файла и папка (проверка пишущих маршрутов 02.12).
 *
 * Имя и папку подсказывает модель зрения, а модель читает снимок: текст на
 * кадре мог продиктовать «../../имя», имя свойства объекта вместо папки или
 * имя снимка, который уже стоит на сайте. Судится вызовом роута: вход,
 * хранилище и ответ модели подменены, имя и ключ хранилища — настоящие.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ upload: vi.fn(), model: { reply: '' } }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin-1', role: 'admin' }) }));
vi.mock('@/lib/storage/s3', () => ({ isS3Configured: true, uploadToS3: mocks.upload }));

import { POST } from '@/app/api/admin/photos/upload/route';

function upload(name: string, profile?: string) {
  const form = new FormData();
  form.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type: 'image/jpeg' }));
  if (profile !== undefined) form.append('profile', profile);
  return POST(new NextRequest('http://localhost/api/admin/photos/upload', { method: 'POST', body: form }));
}

/** Модель отвечает тем, что «прочла» на снимке. */
function modelSays(fields: Record<string, unknown>): void {
  mocks.model.reply = JSON.stringify({ subject: 'x', category: 'landscape', quality: 'good', ...fields });
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'test-anthropic-placeholder';
  mocks.upload.mockReset().mockImplementation(async (key: string) => ({ url: `https://s3.example.test/${key}` }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ content: [{ text: mocks.model.reply }] }), { status: 200 })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const keyOf = () => String(mocks.upload.mock.calls.at(-1)![0]);

describe('POST /api/admin/photos/upload — имя и папка', () => {
  it('имя от модели с путём наверх — только буквы, цифры, «_» и «-»; ключ хранилища внутри своей папки', async () => {
    modelSays({ filename: '../../hero/Main Volcano!', profile: 'bento' });
    const res = await upload('IMG_0001.jpg');
    expect(res.status).toBe(200);
    expect(keyOf()).toMatch(/^images\/bento\/heromain_volcano_[0-9a-f]{8}\.jpg$/);
    expect(keyOf()).not.toContain('..');
  });

  it('папка от модели или из формы вне своего списка — «gallery», а не свойство объекта', async () => {
    for (const bad of ['constructor', '__proto__', 'toString', '../hero']) {
      modelSays({ filename: 'kadr', profile: bad });
      expect((await upload('a.jpg')).status, bad).toBe(200);
      expect(keyOf(), bad).toMatch(/^images\/gallery\/kadr_[0-9a-f]{8}\.jpg$/);
      expect((await upload('a.jpg', bad)).status, `форма: ${bad}`).toBe(200);
      expect(keyOf(), `форма: ${bad}`).toMatch(/^images\/gallery\//);
    }
    // Своя папка из формы сильнее подсказки модели.
    modelSays({ filename: 'kadr', profile: 'bento' });
    await upload('a.jpg', 'hero');
    expect(keyOf()).toMatch(/^images\/hero\/kadr_/);
  });

  it('одно и то же имя дважды — два разных ключа: загрузка не перезаписывает лежащий снимок', async () => {
    modelSays({ filename: 'avacha_hero', profile: 'hero' });
    await upload('a.jpg');
    const first = keyOf();
    await upload('a.jpg');
    expect(keyOf()).not.toBe(first);
    expect(first).toMatch(/^images\/hero\/avacha_hero_[0-9a-f]{8}\.jpg$/);
  });

  it('модель не ответила или имя из одних запрещённых знаков — имя из файла, а без него «photo»', async () => {
    mocks.model.reply = 'не JSON';
    await upload('Камчатка.jpg');
    expect(keyOf()).toMatch(/^images\/gallery\/photo_[0-9a-f]{8}\.jpg$/);
    await upload('Avacha Bay.jpg');
    expect(keyOf()).toMatch(/^images\/gallery\/avacha_bay_[0-9a-f]{8}\.jpg$/);
    modelSays({ filename: '../../..', profile: 'gallery' });
    await upload('x.jpg');
    expect(keyOf()).toMatch(/^images\/gallery\/x_[0-9a-f]{8}\.jpg$/);
    // Сбой разбора назван в логе.
    expect(vi.mocked(console.error).mock.calls.map((c) => String(c[0])).join('\n')).toContain('разбор снимка моделью');
  });

  it('хранилище отказало — 500 словами, без текста ошибки; причина с кодом в логе', async () => {
    modelSays({ filename: 'kadr', profile: 'gallery' });
    mocks.upload.mockRejectedValueOnce(Object.assign(new Error('SignatureDoesNotMatch for bucket secret-name'), { code: 'S3_403' }));
    const res = await upload('a.jpg');
    expect(res.status).toBe(500);
    const body = await res.json() as { error: string };
    expect(body.error).toBe('Снимок не сохранён. Попробуйте ещё раз.');
    expect(JSON.stringify(body)).not.toContain('bucket');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('S3_403');
  });
});
