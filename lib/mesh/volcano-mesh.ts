'use client';

import type { MeshMessage, MeshMessageType, MeshPeer, MeshStatus, SosBroadcastPayload } from './types';
import { roomOf } from './rooms';
import { queueSOS, registerSOSSync } from '@/lib/offline/pending-queue';
import { reportClientError } from '@/lib/client-errors/report';
import { dedupId } from '@/lib/security/random-uuid';

// STUN пробивает обычные NAT; за CGNAT мобильных операторов (типичный
// случай в поле) соединение без TURN не собирается вовсе — обе стороны
// онлайн, а канала нет. TURN подключается переменными окружения, когда
// владелец поднимет relay-сервер; без них поведение прежнее (только STUN).
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  ...(process.env.NEXT_PUBLIC_TURN_URL
    ? [{
        urls: process.env.NEXT_PUBLIC_TURN_URL,
        username: process.env.NEXT_PUBLIC_TURN_USERNAME ?? '',
        credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL ?? '',
      }]
    : []),
];

/**
 * Зависший fetch не отклоняется сам: соседний канал для SOS так и не
 * собирается. 45 секунд — предел ожидания ответа потока. Пришедший ответ
 * таймер снимает.
 */
export const MESH_SIGNAL_CONNECT_TIMEOUT_MS = 45_000;
/** Предел одной отправки соседу. Дольше — кадры за ней не ждут бесконечно. */
export const MESH_SIGNAL_RELAY_TIMEOUT_MS = 15_000;

/** Ключ удержания потока: 24 случайных байта, соседям не показывается. */
function newHoldKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function genDeviceId(): string {
  // Не `crypto.randomUUID()` напрямую: в Chrome до 92 его нет (экран в машине,
  // 21.11) — меш на /sos падал бы вместе со страницей.
  return dedupId('mesh');
}

/**
 * Хранилище устройства может отсутствовать вовсе: во встроенных браузерах
 * (экран в машине, 21.11) `window.localStorage` равен null, и
 * `localStorage.getItem` бросал «Cannot read properties of null» прямо в
 * конструкторе — меш стартует, когда у /sos появились координаты, и экран
 * SOS падал в «Произошла ошибка». Без хранилища id устройства живёт, пока
 * открыта страница: соседи увидят новый id после перезагрузки — это лучше
 * упавшего SOS.
 */
/** Может бросить (запрет хранилища) — зовут только из try ниже. */
function deviceStorage(): Storage | null {
  return typeof window !== 'undefined' ? window.localStorage ?? null : null;
}

function readDeviceId(): string | null {
  try {
    return deviceStorage()?.getItem('mesh-device-id') ?? null;
  } catch {
    // Хранилище закрыто — id будет новым на эту страницу.
    return null;
  }
}

function saveDeviceId(id: string): void {
  try {
    deviceStorage()?.setItem('mesh-device-id', id);
  } catch (err) {
    // Квота или запрет хранилища — id живёт до перезагрузки страницы.
    console.warn('[volcano-mesh] id устройства не сохранён:', err instanceof Error ? err.name : 'неизвестно');
  }
}

/**
 * Позиция для соседей по мешу — с точностью около километра (скан
 * безопасности 25.11). Сосед в меше — любой, кто открыл карту рядом: ни
 * группы, ни проверки у меша нет, а точная позиция раз в 10 секунд позволяла
 * постороннему вести туриста по маршруту. Соседу хватает «кто-то рядом»;
 * точные координаты уходят только в SOS (sendSOS), там они спасают.
 */
export function coarsePosition(p: PeerPosition | undefined): PeerPosition | undefined {
  if (!p) return p;
  const round = (v: number) => Math.round(v * 100) / 100;
  return { lat: round(p.lat), lng: round(p.lng), accuracy: Math.max(p.accuracy, 1000), timestamp: p.timestamp };
}

type PeerHandler = (peerId: string, peer: MeshPeer) => void;
type MessageHandler = (msg: MeshMessage) => void;

export interface PeerPosition {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
}

export class VolcanoMesh {
  readonly deviceId: string;
  private room = '';
  private signalAbort: AbortController | null = null;
  private signalReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  /** Устаревает оборванное чтение и его кадры, чтобы они не открыли второе переподключение. */
  private signalRead = 0;
  /** Кадры одного потока обрабатываются по одному, чтение их не ждёт. */
  private signalChain: Promise<void> = Promise.resolve();
  /** Обрывает отправку соседу, когда поток сменился. */
  private relayStop = new AbortController();
  /** Ключ текущего потока сигналинга (кадр `session`); без него POST не примут. */
  private signalToken: string | null = null;
  /** Свой ключ удержания. Один на страницу, в адрес запроса не кладётся. */
  private readonly holdKey = newHoldKey();
  /** Номер попытки, который назвал сервер в кадре session. */
  private serverAttempt: number | null = null;
  /** Номер, который ушёл в последний запрос, если кадра session ещё не было. */
  private lastAttemptSent = 0;
  private pcs = new Map<string, RTCPeerConnection>();
  private channels = new Map<string, RTCDataChannel>();
  private peers = new Map<string, MeshPeer>();

  private onStatusChange?: (s: MeshStatus) => void;
  private onPeersChange?: PeerHandler;
  private onMessage?: MessageHandler;

  private positionInterval: ReturnType<typeof setInterval> | null = null;
  private currentPosition?: PeerPosition;

  private currentLat = 0;
  private currentLng = 0;
  private reconnectDelay = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Ждёт открытия потока сигналинга. Снимается на onopen, ошибке и stop. */
  private connectWatch: ReturnType<typeof setTimeout> | null = null;

  // ICE-кандидаты, пришедшие раньше remoteDescription (#1993). В мобильных
  // сетях (LTE/CGNAT — типичный случай в поле) сигнальные сообщения обгоняют
  // друг друга: `ice` приходит до `offer`/`answer`, и addIceCandidate бросает
  // InvalidStateError. Раньше отказ глушился, кандидат терялся, и соединение
  // либо не собиралось, либо собиралось через худший маршрут.
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  // Верхняя граница на peer: кандидатов у соединения обычно меньше тридцати,
  // а буфер по чужому deviceId без offer — иначе бесконечная память.
  private static readonly MAX_PENDING_CANDIDATES = 64;

  // `disconnected` в WebRTC — состояние временное, ICE восстанавливается сам
  // за секунды (смена соты, короткий провал LTE). Убивать peer сразу значило
  // рвать канал у соседа, который через две секунды был бы снова на связи —
  // а он может оказаться единственным ретранслятором SOS.
  private disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly DISCONNECT_GRACE_MS = 4000;

  constructor() {
    if (typeof window === 'undefined') throw new Error('VolcanoMesh: client only');
    this.deviceId = readDeviceId() ?? genDeviceId();
    saveDeviceId(this.deviceId);
  }

  onStatus(fn: (s: MeshStatus) => void): void {
    this.onStatusChange = fn;
  }

  onPeer(fn: PeerHandler): void {
    this.onPeersChange = fn;
  }

  onMsg(fn: MessageHandler): void {
    this.onMessage = fn;
  }

  async start(lat: number, lng: number): Promise<void> {
    this.currentLat = lat;
    this.currentLng = lng;
    this.currentPosition = { lat, lng, accuracy: 10, timestamp: Date.now() };
    this.room = roomOf(lat, lng);
    this.onStatusChange?.('connecting');
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.positionInterval) clearInterval(this.positionInterval);
    this.positionInterval = setInterval(() => this.broadcastPosition(), 10000);
    this.openSignal();
  }

  /** Номер следующей попытки. Серверный номер из кадра session важнее своего счётчика. */
  private nextAttempt(): number {
    const n = (this.serverAttempt ?? this.lastAttemptSent) + 1;
    this.serverAttempt = null;
    this.lastAttemptSent = n;
    return n;
  }

  private openSignal(): void {
    const readId = ++this.signalRead;
    this.signalAbort?.abort();
    const ac = new AbortController();
    this.signalAbort = ac;
    this.armConnectWatch(readId);

    const attempt = this.nextAttempt();
    const params = new URLSearchParams({ deviceId: this.deviceId, room: this.room });
    // Ключ прошлого потока — в заголовке, не в адресе: адрес остаётся в логах.
    // Без ключа сервер отдаёт только ещё не подтверждённый свой поток.
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'X-Mesh-Attempt': String(attempt),
      'X-Mesh-Hold': this.holdKey,
    };

    const pending = fetch(`/api/mesh/signal?${params.toString()}`, {
      headers,
      signal: ac.signal,
      cache: 'no-store',
    });
    void this.consumeSignal(pending, readId);
  }

  private async consumeSignal(pending: Promise<Response>, readId: number): Promise<void> {
    let res: Response;
    try {
      res = await pending;
    } catch (err) {
      if (this.signalRead !== readId) return;
      console.warn('[volcano-mesh] поток сигналинга не открылся:', err instanceof Error ? err.name : 'неизвестно');
      this.scheduleReconnect();
      return;
    }
    if (this.signalRead !== readId) return;
    if (res.status === 409) {
      this.noteNextAttempt(res.headers.get('X-Mesh-Next-Attempt'));
      this.scheduleReconnect();
      return;
    }
    if (!res.ok || !res.body) {
      console.warn('[volcano-mesh] поток сигналинга ответил', res.status);
      this.scheduleReconnect();
      return;
    }
    this.clearConnectWatch();
    this.reconnectDelay = 1000;
    this.onStatusChange?.('connected');
    await this.readSignal(res.body, readId);
  }

  /** Сервер назвал номер, который примет следующим. Кривой заголовок не подхватываем. */
  private noteNextAttempt(raw: string | null): void {
    if (!raw || !/^[1-9]\d{0,15}$/.test(raw)) return;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 1) return;
    this.serverAttempt = n - 1;
    this.lastAttemptSent = n - 1;
  }

  private dropSignalReader(): void {
    const reader = this.signalReader;
    this.signalReader = null;
    if (!reader) return;
    void reader.cancel().catch((err: unknown) => {
      console.warn('[volcano-mesh] чтение потока не закрылось:', err instanceof Error ? err.name : 'неизвестно');
    });
  }

  private async readSignal(body: ReadableStream<Uint8Array>, readId: number): Promise<void> {
    const reader = body.getReader();
    this.signalReader = reader;
    const dec = new TextDecoder();
    let buf = '';
    try {
      while (this.signalRead === readId) {
        const { done, value } = await reader.read();
        if (this.signalRead !== readId || done) break;
        buf += dec.decode(value, { stream: true });
        buf = buf.replace(/\r\n/g, '\n');
        let sep = buf.indexOf('\n\n');
        while (sep >= 0 && this.signalRead === readId) {
          const raw = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          const data = raw
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
          if (data) {
            let msg: Record<string, unknown>;
            try {
              msg = JSON.parse(data) as Record<string, unknown>;
            } catch (err) {
              console.warn('[volcano-mesh] кадр сигналинга не разобран:', err instanceof Error ? err.name : 'неизвестно');
              msg = {};
            }
            if (msg.type) this.enqueueSignal(msg, readId);
          }
          sep = buf.indexOf('\n\n');
        }
      }
    } catch (err) {
      if (this.signalRead !== readId) return;
      console.warn('[volcano-mesh] поток сигналинга оборвался:', err instanceof Error ? err.name : 'неизвестно');
    } finally {
      if (this.signalReader === reader) this.signalReader = null;
    }
    if (this.signalRead === readId) this.scheduleReconnect();
  }

  /** Кадры идут по одному. Чтение потока эту очередь не ждёт. */
  private enqueueSignal(msg: Record<string, unknown>, readId: number): void {
    this.signalChain = this.signalChain.then(async () => {
      if (this.signalRead !== readId) return;
      try {
        await this.handleSignal(msg, readId);
      } catch (err) {
        if (this.signalRead !== readId) return;
        console.warn('[volcano-mesh] кадр сигналинга не обработан:', err instanceof Error ? err.name : 'неизвестно');
      }
    });
  }

  private signalLive(readId: number): boolean {
    return this.signalRead === readId;
  }

  private cutRelay(): void {
    this.relayStop.abort();
    this.relayStop = new AbortController();
  }

  private clearConnectWatch(): void {
    if (this.connectWatch) {
      clearTimeout(this.connectWatch);
      this.connectWatch = null;
    }
  }

  private armConnectWatch(readId: number): void {
    this.clearConnectWatch();
    this.connectWatch = setTimeout(() => {
      this.connectWatch = null;
      if (this.signalRead !== readId) return;
      console.warn('[volcano-mesh] поток сигналинга не открылся, переподключение');
      this.scheduleReconnect();
    }, MESH_SIGNAL_CONNECT_TIMEOUT_MS);
  }

  stop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearConnectWatch();
    this.reconnectDelay = 1000;
    this.signalRead += 1;
    this.cutRelay();
    this.signalAbort?.abort();
    this.signalAbort = null;
    this.dropSignalReader();
    this.signalToken = null;
    this.serverAttempt = null;
    this.lastAttemptSent = 0;
    if (this.positionInterval) clearInterval(this.positionInterval);
    this.disconnectTimers.forEach((t) => clearTimeout(t));
    this.disconnectTimers.clear();
    this.pendingCandidates.clear();
    // Каналы раньше соединений: pc.close() закрывает и их, но явно надёжнее.
    this.channels.forEach((ch) => ch.close());
    this.channels.clear();
    this.pcs.forEach((pc) => pc.close());
    this.pcs.clear();
    this.peers.clear();
    this.onStatusChange?.('idle');
  }

  private scheduleReconnect(): void {
    this.clearConnectWatch();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Чтение этого запроса больше не имеет права открыть своё переподключение.
    this.signalRead += 1;
    this.cutRelay();
    this.signalAbort?.abort();
    this.signalAbort = null;
    this.dropSignalReader();
    // Ключ потока не стираем: им подписывается POST, пока не придёт новый кадр.
    this.onStatusChange?.('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.start(this.currentLat, this.currentLng);
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
  }

  private async handleSignal(msg: Record<string, unknown>, readId = this.signalRead): Promise<void> {
    if (!this.signalLive(readId)) return;
    const type = msg.type as string;

    if (type === 'session') {
      // Первый кадр потока — до room-peers, поэтому ключ уже есть, когда
      // уходят первые offer.
      this.signalToken = typeof msg.token === 'string' ? msg.token : null;
      if (typeof msg.attempt === 'number' && Number.isSafeInteger(msg.attempt) && msg.attempt >= 1) {
        this.serverAttempt = msg.attempt;
        this.lastAttemptSent = msg.attempt;
      }
    } else if (type === 'room-peers') {
      const peers = msg.peers as string[];
      for (const peerId of peers) {
        if (!this.signalLive(readId)) return;
        await this.createOffer(peerId, readId);
      }
    } else if (type === 'peer-left') {
      this.cleanupPeerImmediate(msg.deviceId as string);
    } else if (type === 'offer') {
      await this.handleOffer(
        msg.from as string,
        msg.sdp as RTCSessionDescriptionInit,
        readId,
      );
    } else if (type === 'answer') {
      await this.handleAnswer(
        msg.from as string,
        msg.sdp as RTCSessionDescriptionInit,
        readId,
      );
    } else if (type === 'ice') {
      await this.handleIce(
        msg.from as string,
        msg.candidate as RTCIceCandidateInit,
        readId,
      );
    }
  }

  private async relay(to: string, message: unknown, readId: number): Promise<void> {
    if (!this.signalLive(readId)) return;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), MESH_SIGNAL_RELAY_TIMEOUT_MS);
    const stop = this.relayStop;
    const onStop = () => ac.abort();
    if (stop.signal.aborted) ac.abort();
    else stop.signal.addEventListener('abort', onStop);
    try {
      await fetch('/api/mesh/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: this.signalToken, to, message }),
        signal: ac.signal,
      });
    } catch (err) {
      if (!this.signalLive(readId)) return;
      console.warn('[volcano-mesh] отправка соседу не ушла:', err instanceof Error ? err.name : 'неизвестно');
    } finally {
      clearTimeout(timer);
      stop.signal.removeEventListener('abort', onStop);
    }
  }

  private createPeerConnection(peerId: string, readId: number): RTCPeerConnection {
    // Повторный сигналинг того же peer (быстрый reconnect соседа) без этой
    // уборки оставлял прежний RTCPeerConnection сиротой: из карты его
    // вытесняли, но не закрывали.
    if (this.pcs.has(peerId)) this.cleanupPeerImmediate(peerId);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pcs.set(peerId, pc);

    pc.onicecandidate = ({ candidate }) => {
      if (candidate && this.signalLive(readId) && this.pcs.get(peerId) === pc) {
        void this.relay(peerId, {
          type: 'ice',
          from: this.deviceId,
          candidate: candidate.toJSON(),
        }, readId);
      }
    };

    pc.ondatachannel = ({ channel }) => {
      this.setupChannel(peerId, channel);
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        this.clearDisconnectTimer(peerId);
      } else if (state === 'failed' || state === 'closed') {
        this.cleanupPeerImmediate(peerId);
      } else if (state === 'disconnected') {
        this.scheduleDisconnectCleanup(peerId, pc);
      }
    };

    return pc;
  }

  private scheduleDisconnectCleanup(peerId: string, pc: RTCPeerConnection): void {
    this.clearDisconnectTimer(peerId);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(peerId);
      // За время паузы peer могли пересоздать (createPeerConnection) — тогда
      // в карте уже другой pc, и он не наш.
      if (this.pcs.get(peerId) !== pc) return;
      if (pc.connectionState !== 'connected') this.cleanupPeerImmediate(peerId);
    }, this.DISCONNECT_GRACE_MS);
    this.disconnectTimers.set(peerId, timer);
  }

  private clearDisconnectTimer(peerId: string): void {
    const timer = this.disconnectTimers.get(peerId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.disconnectTimers.delete(peerId);
  }

  /**
   * Освободить всё, что держит peer. Из карт удаляется ДО close(): если
   * браузер на close() дёрнет обработчик состояния, повторный вход найдёт
   * пустоту, а не зациклится.
   */
  private cleanupPeerImmediate(peerId: string): void {
    this.clearDisconnectTimer(peerId);
    const channel = this.channels.get(peerId);
    this.channels.delete(peerId);
    channel?.close();
    const pc = this.pcs.get(peerId);
    this.pcs.delete(peerId);
    pc?.close();
    this.pendingCandidates.delete(peerId);
    this.peers.delete(peerId);
    this.onPeersChange?.(peerId, null as unknown as MeshPeer);
  }

  private setupChannel(peerId: string, channel: RTCDataChannel): void {
    this.channels.set(peerId, channel);

    channel.onopen = () => {
      this.sendToPeer(peerId, {
        type: 'position' as MeshMessageType,
        from: this.deviceId,
        payload: coarsePosition(this.currentPosition),
        timestamp: Date.now(),
      });
      // SOS, нажатый до установления связи, уходит первым же каналом
      this.flushPendingSos();
    };

    channel.onmessage = ({ data }: MessageEvent<string>) => {
      let msg: MeshMessage;
      try {
        msg = JSON.parse(data) as MeshMessage;
      } catch {
        return;
      }
      this.handleDataMessage(peerId, msg);
    };

    channel.onclose = () => {
      this.channels.delete(peerId);
    };
  }

  private async createOffer(peerId: string, readId: number): Promise<void> {
    if (!this.signalLive(readId)) return;
    const pc = this.createPeerConnection(peerId, readId);
    const channel = pc.createDataChannel('volcano', { ordered: false, maxRetransmits: 2 });
    this.setupChannel(peerId, channel);

    const offer = await pc.createOffer();
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await pc.setLocalDescription(offer);
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await this.relay(peerId, { type: 'offer', from: this.deviceId, sdp: offer }, readId);
  }

  private async handleOffer(
    peerId: string,
    sdp: RTCSessionDescriptionInit,
    readId: number,
  ): Promise<void> {
    if (!this.signalLive(readId)) return;
    const pc = this.createPeerConnection(peerId, readId);
    await pc.setRemoteDescription(sdp);
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await this.drainPendingCandidates(peerId, pc);
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    const answer = await pc.createAnswer();
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await pc.setLocalDescription(answer);
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await this.relay(peerId, { type: 'answer', from: this.deviceId, sdp: answer }, readId);
  }

  private async handleAnswer(
    peerId: string,
    sdp: RTCSessionDescriptionInit,
    readId: number,
  ): Promise<void> {
    const pc = this.pcs.get(peerId);
    if (!pc || !this.signalLive(readId)) return;
    await pc.setRemoteDescription(sdp);
    if (!this.signalLive(readId) || this.pcs.get(peerId) !== pc) return;
    await this.drainPendingCandidates(peerId, pc);
  }

  private async handleIce(
    peerId: string,
    candidate: RTCIceCandidateInit,
    readId: number,
  ): Promise<void> {
    if (!this.signalLive(readId)) return;
    const pc = this.pcs.get(peerId);
    if (!pc || !pc.remoteDescription) {
      // Кандидату некуда: SDP ещё не пришёл (у ответчика — и pc ещё нет).
      // Ждёт в буфере, drainPendingCandidates применит после SDP.
      const list = this.pendingCandidates.get(peerId) ?? [];
      if (list.length >= VolcanoMesh.MAX_PENDING_CANDIDATES) list.shift();
      list.push(candidate);
      this.pendingCandidates.set(peerId, list);
      return;
    }
    // После remoteDescription отказ значит «кандидат устарел или битый», а
    // не «потерян»: браузер уже собрал маршрут, потребителя у ошибки нет.
    await pc.addIceCandidate(candidate).catch(() => {});
  }

  private async drainPendingCandidates(peerId: string, pc: RTCPeerConnection): Promise<void> {
    const list = this.pendingCandidates.get(peerId);
    // Снимаем ДО обхода: кандидат, пришедший во время await, уже увидит
    // remoteDescription и уйдёт в pc напрямую, а не в список, который мы льём.
    this.pendingCandidates.delete(peerId);
    if (!list) return;
    for (const candidate of list) {
      await pc.addIceCandidate(candidate).catch(() => {});
    }
  }

  private handleDataMessage(peerId: string, msg: MeshMessage): void {
    if (msg.type === 'position') {
      const payload = msg.payload as PeerPosition | undefined;
      const existing = this.peers.get(peerId);
      const peer: MeshPeer = {
        deviceId: peerId,
        lastSeen: Date.now(),
        ...existing,
      };
      if (payload) peer.position = payload;
      this.peers.set(peerId, peer);
      this.onPeersChange?.(peerId, peer);
    } else if (msg.type === 'ping') {
      this.sendToPeer(peerId, {
        type: 'pong',
        from: this.deviceId,
        payload: null,
        timestamp: Date.now(),
      });
    } else if (msg.type === 'sos') {
      const p = (typeof msg.payload === 'object' && msg.payload !== null
        ? msg.payload
        : {}) as Partial<SosBroadcastPayload> & { position?: PeerPosition };
      const sos = p.sos ?? {
        // Обратная совместимость со старым форматом {position, deviceId}
        lat: p.position?.lat ?? null,
        lng: p.position?.lng ?? null,
        accuracy: p.position?.accuracy ?? null,
      };
      // Фолбэк sos_id для старого формата: from+timestamp дедуплицирует
      // копии одного сообщения; без timestamp — случайный (дубль лучше потери)
      const sosId = p.sos_id
        ?? (typeof msg.timestamp === 'number' ? `${msg.from}-${msg.timestamp}` : dedupId('sos'));

      // Store-and-forward: чужой SOS ложится в мою офлайн-очередь и уходит
      // через /api/mesh/sos-relay (дедуп по sos_id), когда Я доберусь до связи.
      const queueForLater = () => {
        void queueSOS({
          lat: (sos.lat as number | null) ?? null,
          lng: (sos.lng as number | null) ?? null,
          accuracy: (sos.accuracy as number | null) ?? null,
          tourist_name: (('tourist_name' in sos ? sos.tourist_name : null) as string | null) ?? null,
          tourist_phone: (('tourist_phone' in sos ? sos.tourist_phone : null) as string | null) ?? null,
          message: (('message' in sos ? sos.message : null) as string | null) ?? null,
          relay: { sos_id: sosId, relayed_by: this.deviceId, origin_device: msg.from },
        }).then(() => registerSOSSync()).catch((err: unknown) => {
          // Очередь недоступна (приватный режим, квота): сигнал виден в UI
          // через onMessage ниже, а сам отказ уходит в ловушку ошибок —
          // иначе о потерянной ретрансляции не узнал бы никто.
          reportClientError('error', err);
        });
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        // Я сам офлайн. Раньше сигнал соседа здесь МОЛЧА выбрасывался —
        // ретранслятор без сети был дырой в эстафете. Типовой сценарий:
        // сосед по лагерю ловил край соты, у меня пусто, но вниз к покрытию
        // иду я.
        queueForLater();
      } else {
        // Я онлайн — ретранслирую SOS соседа на сервер. Дедуп копий от
        // нескольких ретрансляторов — на /api/mesh/sos-relay (по sos_id).
        // Не дошёл и прямой путь (слабая сота, портал Wi-Fi: флаг браузера
        // «онлайн», а запросы не проходят) — в ту же очередь, что и офлайн.
        // До 16.11 здесь стоял пустой catch, и SOS соседа терялся молча.
        const relayDirect = () => fetch('/api/safety/sos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...sos, relayed_by: this.deviceId, source: 'mesh_relay' }),
        }).then((res) => {
          if (res.status >= 500) queueForLater();
        }).catch(() => queueForLater());
        void fetch('/api/mesh/sos-relay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sos_id: sosId,
            relayed_by: this.deviceId,
            origin_device: msg.from,
            sos,
          }),
        }).then((res) => {
          // Релей-эндпоинт недоступен (откат деплоя, 5xx) — доставляем
          // напрямую в канонический роут: дубль лучше потерянного SOS
          if (res.status === 404 || res.status >= 500) void relayDirect();
        }).catch(() => { void relayDirect(); });
      }
    }

    this.onMessage?.(msg);
  }

  private sendToPeer(peerId: string, msg: MeshMessage): void {
    const ch = this.channels.get(peerId);
    if (ch?.readyState === 'open') {
      ch.send(JSON.stringify(msg));
    }
  }

  private broadcast(msg: Omit<MeshMessage, 'from'>): void {
    const full: MeshMessage = { ...msg, from: this.deviceId };
    for (const [peerId] of this.channels) {
      this.sendToPeer(peerId, full);
    }
  }

  updatePosition(lat: number, lng: number, accuracy: number): void {
    this.currentPosition = { lat, lng, accuracy, timestamp: Date.now() };
  }

  broadcastPosition(): void {
    if (!this.currentPosition) return;
    this.broadcast({ type: 'position', payload: coarsePosition(this.currentPosition), timestamp: Date.now() });
  }

  /**
   * Разослать SOS всем соседям по мешу. sos_id генерируется здесь —
   * по нему сервер дедуплицирует копии от нескольких ретрансляторов.
   *
   * Надёжность поверх ненадёжного канала (maxRetransmits: 2):
   * - если открытых каналов нет — сигнал ждёт в pendingSos и уходит,
   *   как только первый канал откроется (паника: жмут SOS раньше,
   *   чем WebRTC успел договориться);
   * - повторная рассылка через 2с и 6с — дубли бесплатны, сервер
   *   дедуплицирует по sos_id.
   */
  private pendingSos: SosBroadcastPayload | null = null;

  sendSOS(sos?: Partial<SosBroadcastPayload['sos']>): string {
    const sosId = dedupId('sos');
    const fields = {
      // Координаты формы; фолбэк — последняя известная позиция меша
      // (для спасателей устаревший фикс лучше, чем никакого)
      lat: sos?.lat ?? this.currentPosition?.lat ?? null,
      lng: sos?.lng ?? this.currentPosition?.lng ?? null,
      accuracy: sos?.accuracy ?? this.currentPosition?.accuracy ?? null,
      message: sos?.message ?? null,
      tourist_name: sos?.tourist_name ?? null,
      tourist_phone: sos?.tourist_phone ?? null,
    };
    // Поля продублированы на верхнем уровне НАМЕРЕННО: старые
    // закэшированные PWA-ретрансляторы спредят payload прямо в
    // /api/safety/sos — без плоских lat/lng они бы доставили SOS
    // без координат и имени.
    const payload: SosBroadcastPayload = { sos_id: sosId, ...fields, sos: fields };

    this.broadcastSos(payload);
    setTimeout(() => this.broadcastSos(payload), 2000);
    setTimeout(() => this.broadcastSos(payload), 6000);
    return sosId;
  }

  private broadcastSos(payload: SosBroadcastPayload): void {
    if (this.connectedCount === 0) {
      this.pendingSos = payload;
      return;
    }
    this.broadcast({ type: 'sos', payload, timestamp: Date.now() });
  }

  private flushPendingSos(): void {
    if (!this.pendingSos) return;
    const payload = this.pendingSos;
    this.pendingSos = null;
    this.broadcast({ type: 'sos', payload, timestamp: Date.now() });
  }

  getPeers(): MeshPeer[] {
    return Array.from(this.peers.values());
  }

  get connectedCount(): number {
    return Array.from(this.channels.values()).filter((ch) => ch.readyState === 'open').length;
  }
}
