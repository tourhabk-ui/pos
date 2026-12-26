/**
 * Поисковикам адреса сообщает только сайт. 26.12 в Яндексе нашлись 19 туров
 * с ответом 404: их создавал автотест в своей базе, а пинг уходил настоящий.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [{ slug: 'ge-20co8hhl' }] })) }));

import { pingIndexNow, pingPlaceChanged, pingRoutesChanged, pingTourChanged } from '@/lib/seo/indexnow';

const sent = vi.fn(async () => new Response('', { status: 202 }));
beforeEach(() => { sent.mockClear(); vi.stubGlobal('fetch', sent); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const settle = () => new Promise((r) => { setTimeout(r, 20); });

describe('пинг поисковикам — только с прода', () => {
  it.each(['test', 'development'])('NODE_ENV=%s: ни один путь наружу не ходит, и исход — не «отправлено»', async (env) => {
    vi.stubEnv('NODE_ENV', env);
    pingTourChanged(7);
    pingPlaceChanged('gorely');
    pingRoutesChanged(['a']);
    expect(await pingIndexNow(['/catalog'])).toMatchObject({ ok: false, submitted: 0 });
    await settle();
    expect(sent).not.toHaveBeenCalled();
  });

  it('на проде правка тура сообщает адрес карточки', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    pingTourChanged(7);
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).urlList).toContain('https://vedarai.ru/catalog/tours/ge-20co8hhl');
  });
});
