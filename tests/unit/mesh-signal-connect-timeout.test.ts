// @vitest-environment jsdom
/**
 * Поток сигналинга меша — fetch, не EventSource: ключ прошлого потока
 * уходит заголовком, а не адресом запроса.
 *
 * Зависший fetch сам не отклоняется. Без своего предела канал до соседа
 * (в том числе для SOS) не собирается. Открывшийся поток этот предел
 * снимает: живое соединение переподключение не рвёт.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESH_SIGNAL_CONNECT_TIMEOUT_MS, MESH_SIGNAL_RELAY_TIMEOUT_MS, VolcanoMesh } from '@/lib/mesh/volcano-mesh';

interface Call {
  url: string;
  method: string;
  headers: Headers;
  signal: AbortSignal | null;
}

const calls: Call[] = [];
let fetchMock: ReturnType<typeof vi.fn>;

function hang(signal: AbortSignal | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException('aborted', 'AbortError'));
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function sse(frames: string[], closeAfter = true): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      for (const frame of frames) controller.enqueue(enc.encode(frame));
      if (closeAfter) controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

let mesh: VolcanoMesh;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const signal = (init?.signal as AbortSignal | undefined) ?? null;
    const method = init?.method ?? 'GET';
    calls.push({ url: String(input), method, headers, signal });
    if (method === 'POST') return Promise.resolve(new Response('{"acked":true}', { status: 200 }));
    return hang(signal);
  });
  vi.stubGlobal('fetch', fetchMock);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mesh = new VolcanoMesh();
});

afterEach(() => {
  mesh.stop();
  warn.mockRestore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function gets(): Call[] {
  return calls.filter((c) => c.method === 'GET');
}

describe('поток сигналинга не висит без ответа', () => {
  it('зависший поток обрывается и ставится заново, с предупреждением', async () => {
    await mesh.start(53.02, 158.65);
    expect(gets()).toHaveLength(1);
    const first = gets()[0]!;
    expect(first.url).toContain('/api/mesh/signal');
    expect(new URL(first.url, 'http://localhost').searchParams.get('hold')).toBeNull();
    expect(first.headers.get('X-Mesh-Hold')).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(first.headers.get('X-Mesh-Attempt')).toBe('1');

    await vi.advanceTimersByTimeAsync(MESH_SIGNAL_CONNECT_TIMEOUT_MS);
    expect(first.signal?.aborted).toBe(true);
    expect(warn).toHaveBeenCalledWith('[volcano-mesh] поток сигналинга не открылся, переподключение');

    await vi.advanceTimersByTimeAsync(1000);
    expect(gets()).toHaveLength(2);
    const second = gets()[1]!;
    expect(second.signal?.aborted).toBe(false);
    expect(second.headers.get('X-Mesh-Hold')).toBe(first.headers.get('X-Mesh-Hold'));
    expect(second.url).not.toContain(first.headers.get('X-Mesh-Hold') ?? 'missing-hold');
    expect(second.headers.get('X-Mesh-Attempt')).toBe('2');
  });

  it('повторный поток после кадра session передаёт ключ заголовком, не адресом', async () => {
    const token = 'abcdefghijklmnopqrstuvwx';
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (method === 'POST') return Promise.resolve(new Response('{"acked":true}', { status: 200 }));
      if (gets().length === 1) {
        return Promise.resolve(sse([
          `data: ${JSON.stringify({ type: 'session', token, attempt: 1 })}\n\n`,
        ]));
      }
      return hang(signal);
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    const second = gets()[1]!;
    const hold = gets()[0]!.headers.get('X-Mesh-Hold');
    expect(second.headers.get('X-Mesh-Hold')).toBe(hold);
    expect(second.headers.get('X-Mesh-Hold')).not.toBe(token);
    expect(second.headers.get('X-Mesh-Attempt')).toBe('2');
    expect(second.url).not.toContain(token);
    expect(second.url).not.toContain(hold ?? 'missing-hold');
  });

  it('открывшийся поток таймер не рвёт и не предупреждает', async () => {
    let open: (res: Response) => void = () => {};
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      calls.push({ url: String(input), method, headers, signal: (init?.signal as AbortSignal | undefined) ?? null });
      if (method === 'POST') return Promise.resolve(new Response('{"acked":true}', { status: 200 }));
      return new Promise<Response>((resolve) => { open = resolve; });
    });

    await mesh.start(53.02, 158.65);
    open(sse([], false));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(MESH_SIGNAL_CONNECT_TIMEOUT_MS + 5_000);
    expect(gets()).toHaveLength(1);
    expect(gets()[0]!.signal?.aborted).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('ошибка ответа переподключает один раз: запасной таймер второй поток не плодит', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (method === 'POST') return Promise.resolve(new Response('{"acked":true}', { status: 200 }));
      if (gets().length === 1) return Promise.resolve(new Response('no', { status: 503 }));
      return hang(signal);
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gets()).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(gets()).toHaveLength(2);
    expect(gets()[1]!.signal?.aborted).toBe(false);
    expect(warn).not.toHaveBeenCalledWith('[volcano-mesh] поток сигналинга не открылся, переподключение');
  });

  it('ответ 409 называет номер следующей попытки', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (gets().length === 1) {
        return Promise.resolve(new Response('busy', { status: 409, headers: { 'X-Mesh-Next-Attempt': '4' } }));
      }
      return hang(signal);
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(gets()[1]!.headers.get('X-Mesh-Attempt')).toBe('4');
  });

  it('зависшая отправка соседу не держит следующие кадры дольше своего предела', async () => {
    class TinyPC {
      onicecandidate: ((ev: { candidate: null }) => void) | null = null;
      ondatachannel: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      close(): void {}
      createDataChannel(): { close(): void } { return { close() {} }; }
      async createOffer(): Promise<RTCSessionDescriptionInit> { return { type: 'offer', sdp: 'o' }; }
      async setLocalDescription(): Promise<void> {}
    }
    vi.stubGlobal('RTCPeerConnection', TinyPC);

    const token = 'abcdefghijklmnopqrstuvwx';
    const posts: string[] = [];
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (method === 'POST') {
        posts.push(String(init?.body ?? ''));
        return hang(signal);
      }
      if (gets().length === 1) {
        return Promise.resolve(sse([
          `data: ${JSON.stringify({ type: 'room-peers', peers: ['peer-1'] })}\n\n`,
          `data: ${JSON.stringify({ type: 'session', token, attempt: 1 })}\n\n`,
          `data: ${JSON.stringify({ type: 'room-peers', peers: ['peer-2'] })}\n\n`,
        ], false));
      }
      return hang(signal);
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0]!).token).toBeNull();

    await vi.advanceTimersByTimeAsync(MESH_SIGNAL_RELAY_TIMEOUT_MS);
    expect(JSON.parse(posts[1]!).to).toBe('peer-2');
    expect(JSON.parse(posts[1]!).token).toBe(token);
  });

  it('кадры одного потока не обгоняют друг друга', async () => {
    let release: () => void = () => {};
    const order: string[] = [];
    class TinyPC {
      onicecandidate: ((ev: { candidate: null }) => void) | null = null;
      ondatachannel: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      close(): void {}
      createDataChannel(): { close(): void } { return { close() {} }; }
      async setRemoteDescription(): Promise<void> {
        order.push('wait');
        await new Promise<void>((resolve) => { release = resolve; });
      }
      async createAnswer(): Promise<RTCSessionDescriptionInit> { return { type: 'answer', sdp: 'a' }; }
      async setLocalDescription(): Promise<void> {}
    }
    vi.stubGlobal('RTCPeerConnection', TinyPC);
    mesh.onPeer((_id, peer) => { if (!peer) order.push('left'); });

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (method === 'POST') {
        order.push('post');
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      return Promise.resolve(sse([
        `data: ${JSON.stringify({ type: 'offer', from: 'peer-1', sdp: { type: 'offer', sdp: 'x' } })}\n\n`,
        `data: ${JSON.stringify({ type: 'peer-left', deviceId: 'peer-1' })}\n\n`,
      ], false));
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['wait']);

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['wait', 'post', 'left']);
  });

  it('кадр оборванного потока не отправляет ответ уже новому', async () => {
    let release: () => void = () => {};
    let failStream: () => void = () => {};
    const posts: string[] = [];
    class TinyPC {
      onicecandidate: ((ev: { candidate: null }) => void) | null = null;
      ondatachannel: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      close(): void {}
      createDataChannel(): { close(): void } { return { close() {} }; }
      async setRemoteDescription(): Promise<void> {
        await new Promise<void>((resolve) => { release = resolve; });
      }
      async createAnswer(): Promise<RTCSessionDescriptionInit> { return { type: 'answer', sdp: 'a' }; }
      async setLocalDescription(): Promise<void> {}
    }
    vi.stubGlobal('RTCPeerConnection', TinyPC);

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? 'GET';
      const signal = (init?.signal as AbortSignal | undefined) ?? null;
      calls.push({ url: String(input), method, headers, signal });
      if (method === 'POST') {
        posts.push(String(init?.body ?? ''));
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      if (gets().length > 1) return hang(signal);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(
            `data: ${JSON.stringify({ type: 'offer', from: 'peer-1', sdp: { type: 'offer', sdp: 'x' } })}\n\n`,
          ));
          failStream = () => controller.error(new Error('closed'));
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    });

    await mesh.start(53.02, 158.65);
    await vi.advanceTimersByTimeAsync(0);
    failStream();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(posts).toHaveLength(0);
  });
});
