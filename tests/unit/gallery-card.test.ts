import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { CARD_WIDTH_PX, toCardWebp } from '@/lib/images/gallery-card';

async function jpeg(w: number, h: number) {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 40, g: 90, b: 160 } } })
    .jpeg({ quality: 95 }).toBuffer();
}

describe('toCardWebp — копия кадра галереи для сетки ленты', () => {
  it('большой кадр сжимается до 480 px по ширине, формат webp, вес меньше', async () => {
    const src = await jpeg(2400, 1600);
    const out = await toCardWebp(src);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(CARD_WIDTH_PX);
    expect(meta.height).toBe(320);
    expect(out.byteLength).toBeLessThan(src.byteLength);
  });
  it('малый кадр не растягивается', async () => {
    const meta = await sharp(await toCardWebp(await jpeg(300, 200))).metadata();
    expect(meta.width).toBe(300);
  });
  it('не картинка — исключение (маршрут отдаст оригинал и запишет в лог)', async () => {
    await expect(toCardWebp(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });
});
