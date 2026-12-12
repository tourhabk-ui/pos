// @vitest-environment jsdom
/**
 * Поток сигналинга меша — EventSource.
 *
 * Пока соединение в CONNECTING, браузер onerror не вызывает. Без своего
 * предела зависший запрос так и висит, и канал до соседа (в том числе для
 * SOS) не собирается. Открывшийся поток этот предел снимает: живое
 * соединение переподключение не рвёт.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESH_SIGNAL_CONNECT_TIMEOUT_MS, VolcanoMesh } from '@/lib/mesh/volcano-mesh';

class FakeES {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeES[] = [];

  readonly url: string;
  readyState = FakeES.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: MessageEvent<string>) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeES.instances.push(this);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeES.CLOSED;
  }

  /** Браузер открыл поток. */
  open(): void {
    this.readyState = FakeES.OPEN;
    this.onopen?.();
  }

  /** Браузер сообщил об ошибке. onerror в коде сам закроет поток. */
  fail(): void {
    this.onerror?.();
  }
}

let mesh: VolcanoMesh;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  FakeES.instances = [];
  vi.stubGlobal('EventSource', FakeES);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mesh = new VolcanoMesh();
});

afterEach(() => {
  mesh.stop();
  warn.mockRestore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('поток сигналинга не висит в CONNECTING', () => {
  it('зависший поток закрывается и ставится заново, с предупреждением', async () => {
    await mesh.start(53.02, 158.65);
    expect(FakeES.instances).toHaveLength(1);
    const first = FakeES.instances[0]!;
    expect(first.closed).toBe(false);
    expect(first.url).toContain('/api/mesh/signal');
    expect(new URL(first.url, 'http://localhost').searchParams.get('supersede')).toBeNull();

    await vi.advanceTimersByTimeAsync(MESH_SIGNAL_CONNECT_TIMEOUT_MS);
    expect(first.closed).toBe(true);
    expect(warn).toHaveBeenCalledWith('[volcano-mesh] поток сигналинга не открылся, переподключение');

    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeES.instances).toHaveLength(2);
    const second = FakeES.instances[1]!;
    expect(second.closed).toBe(false);
    expect(new URL(second.url, 'http://localhost').searchParams.get('supersede')).toBeNull();
  });

  it('повторный поток после кадра session называет ключ предыдущего', async () => {
    await mesh.start(53.02, 158.65);
    const first = FakeES.instances[0]!;
    first.open();
    first.onmessage?.({ data: JSON.stringify({ type: 'session', token: 'ключ-потока-тест-123456' }) } as MessageEvent<string>);
    first.fail();

    await vi.advanceTimersByTimeAsync(1000);
    const second = FakeES.instances[1]!;
    expect(new URL(second.url, 'http://localhost').searchParams.get('supersede')).toBe('ключ-потока-тест-123456');
  });

  it('открывшийся поток таймер не рвёт и не предупреждает', async () => {
    await mesh.start(53.02, 158.65);
    FakeES.instances[0]!.open();

    await vi.advanceTimersByTimeAsync(MESH_SIGNAL_CONNECT_TIMEOUT_MS + 5_000);
    expect(FakeES.instances).toHaveLength(1);
    expect(FakeES.instances[0]!.closed).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('ошибка браузера переподключает один раз: запасной таймер второй поток не плодит', async () => {
    await mesh.start(53.02, 158.65);
    FakeES.instances[0]!.fail();
    expect(FakeES.instances[0]!.closed).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeES.instances).toHaveLength(2);
    const second = FakeES.instances[1]!;

    await vi.advanceTimersByTimeAsync(20_000);
    expect(FakeES.instances).toHaveLength(2);
    expect(second.closed).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
