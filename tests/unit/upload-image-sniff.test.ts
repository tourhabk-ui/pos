// @vitest-environment node
/**
 * POST /api/upload верит байтам, а не словам клиента.
 *
 * До 26.09 роут принимал всё, чей заявленный `File.type` начинался с
 * `image/` (включая image/svg+xml — документ со скриптами, отданный с
 * нашего хранилища), сохранял под расширением из имени файла, а
 * не-картинки молча пропускал и отвечал «успешно» с нулём файлов.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import sharp from 'sharp';

const writeFileMock = vi.fn().mockResolvedValue(undefined);
vi.mock('fs/promises', () => {
  const m = {
    writeFile: (...a: unknown[]) => writeFileMock(...a),
    mkdir: vi.fn().mockResolvedValue(undefined),
  };
  return { ...m, default: m };
});
const uploadToS3Mock = vi.fn();
vi.mock('@/lib/storage/s3', () => ({
  isS3Configured: false,
  uploadToS3: (...a: unknown[]) => uploadToS3Mock(...a),
}));
// Предел загрузок (#3961, шаг 4) открыт: здесь судится разбор файла.
// Сам предел — tests/unit/cabinet-quotas.test.ts.
const uploadGateMock = vi.fn(async () => null);
vi.mock('@/lib/operators/cabinet-quotas', () => ({ uploadGate: (...a: unknown[]) => uploadGateMock(...(a as [])) }));
vi.mock('@/lib/auth/middleware', () => ({
  requireAuth: vi.fn().mockResolvedValue({ userId: 'u', role: 'stay' }),
}));

import { POST as upload, UPLOAD_FILES_PER_REQUEST } from '@/app/api/upload/route';
import { sniffImage } from '@/lib/storage/image-sniff';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function uploadReq(files: File[]): NextRequest {
  const fd = new FormData();
  for (const f of files) fd.append('files', f);
  return new Request('http://localhost/api/upload', { method: 'POST', body: fd }) as unknown as NextRequest;
}

beforeEach(() => {
  writeFileMock.mockClear();
  uploadToS3Mock.mockReset();
  uploadGateMock.mockClear();
});

describe('sniffImage', () => {
  it('JPEG/PNG/WebP по сигнатуре; SVG и текст — нет', () => {
    expect(sniffImage(JPG)?.ext).toBe('jpg');
    expect(sniffImage(PNG)?.ext).toBe('png');
    expect(sniffImage(WEBP)?.ext).toBe('webp');
    expect(sniffImage(SVG)).toBeNull();
    expect(sniffImage(new TextEncoder().encode('hello'))).toBeNull();
  });
});

describe('POST /api/upload', () => {
  it('SVG под видом PNG — 400, ничего не записано', async () => {
    const res = await upload(uploadReq([new File([SVG], 'photo.png', { type: 'image/png' })]));
    expect(res.status).toBe(400);
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('заявленный image/svg+xml — 400', async () => {
    const res = await upload(uploadReq([new File([SVG], 'x.svg', { type: 'image/svg+xml' })]));
    expect(res.status).toBe(400);
  });

  it('не-картинка — отказ с именем файла, а не «успешно, 0 файлов»', async () => {
    const res = await upload(uploadReq([new File(['hello'], 'notes.jpg', { type: 'image/jpeg' })]));
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toContain('notes.jpg');
  });

  it('одна плохая в пачке — не пишется ни одна', async () => {
    const res = await upload(uploadReq([
      new File([PNG], 'a.png', { type: 'image/png' }),
      new File([SVG], 'b.png', { type: 'image/png' }),
    ]));
    expect(res.status).toBe(400);
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('PNG с чужим именем и типом — пишется подготовленный JPEG: расширение из подготовки, а не из имени', async () => {
    // С 07.11 снимок пишется не как прислан, а подготовленным
    // (lib/images/upload-photo): разобранный по байтам и пересобранный в JPEG.
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
    const res = await upload(uploadReq([new File([new Uint8Array(png)], 'evil.html', { type: 'text/html' })]));
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { files: string[] } };
    expect(body.data.files).toHaveLength(1);
    expect(body.data.files[0]).toMatch(/^\/uploads\/[\w-]+\.jpg$/);
    const written = writeFileMock.mock.calls[0]?.[1] as Buffer;
    expect((await sharp(written).metadata()).format).toBe('jpeg');
  });

  // До 02.12 числа файлов в запросе никто не считал: в одно тело умещались
  // сотни мелких файлов, и сервер разбирал и пережимал каждый раньше, чем
  // суточная квота успевала отказать (проверка пишущих маршрутов).
  it('файлов больше предела — 400 до разбора хоть одного, квота не тронута', async () => {
    const png = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer());
    // Первый файл — не снимок: если бы файлы читались до счёта, отказ назвал бы его имя.
    const files = [
      new File([SVG], 'first.png', { type: 'image/png' }),
      ...Array.from({ length: UPLOAD_FILES_PER_REQUEST }, (_, i) => new File([png], `p${i}.png`, { type: 'image/png' })),
    ];
    const res = await upload(uploadReq(files));
    expect(res.status).toBe(400);
    const { error } = await res.json() as { error: string };
    expect(error).toContain(`не больше ${UPLOAD_FILES_PER_REQUEST} файлов`);
    expect(error).toContain(`пришло ${UPLOAD_FILES_PER_REQUEST + 1}`);
    expect(error).not.toContain('first.png');
    expect(uploadGateMock).not.toHaveBeenCalled();
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('ровно предел файлов — принимается, квота спрошена на всю пачку', async () => {
    const png = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer());
    const files = Array.from({ length: UPLOAD_FILES_PER_REQUEST }, (_, i) => new File([png], `p${i}.png`, { type: 'image/png' }));
    const res = await upload(uploadReq(files));
    expect(res.status).toBe(200);
    expect((await res.json() as { data: { count: number } }).data.count).toBe(UPLOAD_FILES_PER_REQUEST);
    expect(uploadGateMock).toHaveBeenCalledTimes(1);
    expect((uploadGateMock.mock.calls[0] as unknown[])[1]).toBe(UPLOAD_FILES_PER_REQUEST);
  });

  it('заголовок PNG без картинки — отказ «не удалось прочитать», ничего не записано', async () => {
    const res = await upload(uploadReq([new File([PNG], 'a.png', { type: 'image/png' })]));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toMatch(/a\.png.*Не удалось прочитать снимок/);
    expect(writeFileMock).not.toHaveBeenCalled();
  });
});
