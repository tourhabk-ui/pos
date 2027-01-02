'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { MapPin, Phone, Loader2, CheckCircle, AlertTriangle, WifiOff, RotateCw, BookOpen } from 'lucide-react';
import { enqueueSOSFirst, dropPendingSOS, registerSOSSync } from '@/lib/offline/pending-queue';
import { buildRelayUrl } from '@/lib/mesh/qr-relay';
import { SatelliteDictationCard } from '@/components/safety/SatelliteDictationCard';
import { MeshStatusWidget } from '@/components/mesh/MeshStatusWidget';
import { SosQrScanner } from '@/components/safety/SosQrScanner';
import { useMesh } from '@/hooks/use-mesh';
import { SOS_FIELD_CSS } from '@/components/safety/sos-field-css';
import { EMERGENCY_PRIMARY } from '@/lib/safety/emergency-numbers';
import { PushSafetyOffer } from '@/components/PWA/PushSafetyOffer';
import RescueChat from '@/components/safety/RescueChat';
import { geolocationOnce } from '@/lib/geo/current-position';
import { reportClientError } from '@/lib/client-errors/report';
import { dedupId } from '@/lib/security/random-uuid';
import { pageBehindSos } from '@/lib/offline/page-behind-sos';
import { SavedPages } from '@/components/PWA/SavedPages';
import { CLOSE_SMS_LABEL, closeSmsHint, closeSmsHref } from '@/lib/safety/sos-close-sms';
import { SOS_SMS_LABEL, SOS_SMS_STEP, sosSmsHint, sosSmsHref } from '@/lib/safety/sos-sms';

const SYSTEM_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// Светлая высококонтрастная тема на токенах дизайн-системы: фон/текст/рамки
// из :root (светлая по умолчанию), без хардкод-цветов и без стекла — на
// экране SOS поверхности только непрозрачные.
const CARD: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border-strong)',
  borderRadius: '12px',
  boxSizing: 'border-box',
  minWidth: 0,
};

const FIELD_LABEL: React.CSSProperties = {
  fontSize: '12px',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  display: 'block',
  marginBottom: '4px',
};

const ONLINE_LINK: React.CSSProperties = {
  ...CARD,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: '48px',
  padding: '8px 16px',
  color: 'var(--text-primary)',
  textDecoration: 'none',
  fontWeight: 600,
  fontSize: '14px',
  textAlign: 'center',
};

/** Строка под заголовком: экран открыли сами, вместо страницы без сети, и сеть вернулась. */
const SUBTITLE = {
  own: 'Звонок, SMS и координаты работают без интернета',
  noNetwork: 'Нет интернета, страница не открылась. Звонок, SMS и координаты работают без него.',
  networkBack: 'Интернет появился, страницу можно открыть снова.',
} as const;

type SendStatus = 'idle' | 'locating' | 'sending' | 'sent' | 'queued' | 'error';

// Единый источник номеров — работает офлайн, без зависимостей (см. lib/safety/emergency-numbers.ts).
// На экране SOS — только главный номер (112): список прочих служб снят 04.10.
const PRIMARY = EMERGENCY_PRIMARY;

// ── Общий модуль семантики деградации GPS (public/safety/geo-degradation.js) ──
// Тот же модуль обслуживает /emergency. Единственный источник поведения при
// недоступной геолокации: /sos и /emergency больше не расходятся (#897).
type GeoErrorInfo = { code: number | string; reason: string; hint: string; retryable: boolean };

type LocatorState =
  | { phase: 'locating'; seconds: number }
  | { phase: 'found'; seconds: number; refining?: boolean; coords: { lat: number; lng: number; acc: number; timestamp: number | null } }
  | { phase: 'error'; seconds: number; error: GeoErrorInfo };

type LastKnown = {
  lat: number; lng: number; acc: number | null; t: number;
  minsAgo: number; ageLabel: string; distanceKm?: number; distanceLabel?: string;
};

interface VedarGeoAPI {
  LAST_POS_KEY: string;
  readLastKnown: (now?: number) => LastKnown | null;
  // Нет у копии модуля из кеша прежней версии: страница новая, модуль старый.
  // Подсказка тогда не показывается, а поиск координат обязан запуститься.
  readLastPlace?: (now?: number) => LastKnown | null;
  lastPlaceNote?: (place: LastKnown) => string;
  attachDistance: (last: LastKnown | null, curLat: number | null, curLng: number | null) => LastKnown | null;
  progressLabel: (seconds: number) => string;
  accuracyLabel: (acc: number | null, refining?: boolean) => string;
  createLocator: (opts: { onState: (s: LocatorState) => void; onFix?: (p: GeolocationPosition) => void })
    => { start: () => void; retry: () => void; stop: () => void };
}

/** Минимальный интерфейс вендоренного офлайн-энкодера public/safety/qrcode.js. */
interface QrFactory {
  (typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H'): {
    addData: (data: string) => void;
    make: () => void;
    createSvgTag: (opts: { cellSize?: number; margin?: number }) => string;
  };
}

declare global {
  interface Window { VedarGeo?: VedarGeoAPI; qrcode?: QrFactory }
}

/**
 * Гарантирует, что общий модуль загружен, и отдаёт его API. Файл лежит в
 * CRITICAL_URLS precache, поэтому доступен и офлайн (через service worker).
 */
function ensureGeoModule(): Promise<VedarGeoAPI | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.VedarGeo) return Promise.resolve(window.VedarGeo);
  return new Promise((resolve) => {
    const done = () => resolve(window.VedarGeo ?? null);
    const existing = document.querySelector<HTMLScriptElement>('script[data-vedar-geo]');
    if (existing) {
      existing.addEventListener('load', done);
      existing.addEventListener('error', () => resolve(null));
      if (window.VedarGeo) done();
      return;
    }
    const s = document.createElement('script');
    s.src = '/safety/geo-degradation.js';
    s.async = true;
    s.setAttribute('data-vedar-geo', '');
    s.onload = done;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

/**
 * Загрузчик офлайн-QR-энкодера — тот же паттерн, что ensureGeoModule:
 * файл в CRITICAL_URLS precache, доступен без сети; не загрузился → null,
 * QR просто не рисуется (координаты текстом остаются).
 */
function ensureQrModule(): Promise<QrFactory | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.qrcode) return Promise.resolve(window.qrcode);
  return new Promise((resolve) => {
    const done = () => resolve(window.qrcode ?? null);
    const existing = document.querySelector<HTMLScriptElement>('script[data-vedar-qr]');
    if (existing) {
      existing.addEventListener('load', done);
      existing.addEventListener('error', () => resolve(null));
      if (window.qrcode) done();
      return;
    }
    const s = document.createElement('script');
    s.src = '/safety/qrcode.js';
    s.async = true;
    s.setAttribute('data-vedar-qr', '');
    s.onload = done;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

export default function SosPage() {
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  // Когда определено показанное место — для «SMS близким»; неизвестно — null.
  const [fixAt, setFixAt] = useState<number | null>(null);
  const [coordsText, setCoordsText] = useState('Определяем...');
  // Точность показанной точки словами: «±1,2 км — уточняем» у быстрой точки
  // по вышкам, «±8 м» у спутниковой. Без неё грубая точка выглядела бы
  // такой же уверенной, как точная (03.10, см. geo-degradation.js).
  const [accText, setAccText] = useState<string | null>(null);
  // Последняя точка локатора — её и шлёт SOS, не заставляя человека ждать
  // ещё один поиск, когда место уже известно.
  const bestFixRef = useRef<{ lat: number; lng: number; acc: number | null } | null>(null);
  const [geoError, setGeoError] = useState<GeoErrorInfo | null>(null);
  const [lastKnown, setLastKnown] = useState<LastKnown | null>(null);
  // Последнее известное место — пока текущих координат нет, с сетью и без неё.
  // Только подсказка человеку: ни в сигнал, ни в SMS, ни в QR она не идёт.
  const [lastPlace, setLastPlace] = useState<{ lat: number; lng: number; note: string } | null>(null);
  // Блок «последний сигнал сети» — страховка для ОФЛАЙНА. При живой сети он
  // зовёт к точке многочасовой давности за десятки километров от человека.
  const [isOnline, setIsOnline] = useState(true);
  const [sendStatus, setSendStatus] = useState<SendStatus>('idle');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const locatorRef = useRef<{ start: () => void; retry: () => void; stop: () => void } | null>(null);

  // VolcanoMesh: соседние устройства группы. Включается при появлении
  // координат. Если сеть есть у соседа, а не у нас — SOS уйдёт через него.
  const {
    status: meshStatus,
    peers: meshPeers,
    relayedCount: meshRelayedCount,
    sendSOS: meshSendSOS,
  } = useMesh(!!coords, coords);

  // Поиск координат через общий модуль — та же честная деградация, что на
  // /emergency: прогресс поиска, причина отказа (code 1/2/3), повтор и
  // последняя известная позиция ТОЛЬКО когда она реально есть (#897).
  useEffect(() => {
    let cancelled = false;
    let ageTimer: ReturnType<typeof setInterval> | null = null;
    void ensureGeoModule().then((api) => {
      if (cancelled) return;
      if (!api) {
        // Модуль не загрузился — честно говорим, что не ищем, а не «Определяем…».
        setGeoError({ code: 'unsupported', reason: 'GPS недоступен', hint: 'Позвони 112 напрямую', retryable: false });
        return;
      }
      // Последнюю позицию показываем только если она реально существует.
      setLastKnown(api.readLastKnown() ?? null);
      const refreshLastPlace = () => {
        const place = api.readLastPlace?.();
        setLastPlace(place && api.lastPlaceNote ? { lat: place.lat, lng: place.lng, note: api.lastPlaceNote(place) } : null);
      };
      refreshLastPlace();
      // Возраст точки растёт, пока экран открыт: «2 мин назад» не должно висеть час.
      ageTimer = setInterval(refreshLastPlace, 30_000);
      const locator = api.createLocator({
        onState: (s) => {
          if (cancelled) return;
          if (s.phase === 'locating') {
            setGeoError(null);
            setAccText(null);
            setCoordsText(api.progressLabel(s.seconds));
          } else if (s.phase === 'found') {
            setGeoError(null);
            setCoords({ lat: s.coords.lat, lng: s.coords.lng });
            setFixAt(s.coords.timestamp ?? null);
            bestFixRef.current = {
              lat: s.coords.lat, lng: s.coords.lng,
              acc: Number.isFinite(s.coords.acc) ? s.coords.acc : null,
            };
            setCoordsText(`${s.coords.lat.toFixed(5)}°N, ${s.coords.lng.toFixed(5)}°E`);
            // Точка из кеша браузера приходит мгновенно, но может быть снята
            // раньше (03.10): её возраст пишется словами, как на /emergency.html,
            // чтобы старое место не выдавало себя за текущее.
            const ageMin = s.coords.timestamp != null ? Math.round((Date.now() - s.coords.timestamp) / 60000) : 0;
            const agePrefix = ageMin >= 1 ? `точка ${ageMin} мин назад · ` : '';
            setAccText(agePrefix + api.accuracyLabel(Number.isFinite(s.coords.acc) ? s.coords.acc : null, s.refining === true));
            const fresh = api.readLastKnown();
            setLastKnown(fresh ? api.attachDistance(fresh, s.coords.lat, s.coords.lng) : null);
          } else if (s.phase === 'error') {
            setGeoError(s.error);
          }
        },
      });
      locatorRef.current = locator;
      locator.start();
    });
    return () => {
      cancelled = true;
      if (ageTimer) clearInterval(ageTimer);
      locatorRef.current?.stop();
    };
  }, []);

  // Экран открылся вместо страницы, которая без сети не пришла. Сам он никуда
  // не уходит, даже когда сеть вернулась: человек мог уже звонить.
  const [missedPage, setMissedPage] = useState<string | null>(null);

  useEffect(() => {
    setMissedPage(pageBehindSos(window.location.hash));
    setIsOnline(navigator.onLine);
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const retryGeo = () => {
    setGeoError(null);
    setCoordsText('Определяем...');
    locatorRef.current?.retry();
  };

  // QR — ТОЛЬКО при реальных координатах (никакого QR на last-known или при
  // ошибке: сканирующий получил бы не то место, где человек стоит). Энкодер
  // не загрузился → QR нет, координаты текстом есть. Свежесть через ключ:
  // SVG от прежней точки никогда не рендерится с новой — ключи не совпадут.
  //
  // Два режима кода:
  // - «Эстафета» (по умолчанию) — URL /sos/relay со ВСЕМ сигналом (координаты,
  //   имя, телефон) в hash. Попутчик сканирует ОФЛАЙН; когда его телефон
  //   доберётся до связи, открытие ссылки доставит SOS на сервер (а с
  //   закэшированной PWA — положит в его офлайн-очередь сразу). Это
  //   единственный браузерный транспорт «между двумя офлайн телефонами»:
  //   камера. См. lib/mesh/qr-relay.ts.
  // - «Точка (geo:)» — как раньше: любой телефон откроет точку в картах.
  // sos_id стабилен на сессию экрана: сколько бы людей ни отсканировали QR,
  // сервер дедуплицирует их доставки в один сигнал.
  const [qrState, setQrState] = useState<{ key: string; svg: string } | null>(null);
  const [qrMode, setQrMode] = useState<'relay' | 'geo'>('relay');
  const qrSosIdRef = useRef<string>('');
  // Не `crypto.randomUUID()` напрямую: в Chrome до 92 его нет, и экран SOS
  // падал при открытии (экран в машине, 21.11). dedupId не падает никогда.
  if (!qrSosIdRef.current) {
    qrSosIdRef.current = dedupId('sos');
  }
  const relayUrl = useMemo(() => {
    if (!coords) return null;
    return buildRelayUrl(
      typeof window !== 'undefined' ? window.location.origin : 'https://vedarai.ru',
      {
        sos_id: qrSosIdRef.current,
        lat: coords.lat,
        lng: coords.lng,
        accuracy: bestFixRef.current?.acc ?? null,
        tourist_name: name.trim() || null,
        tourist_phone: phone.trim() || null,
        message: null,
        shown_at: Date.now(),
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coords?.lat, coords?.lng, name, phone]);
  const qrKey = coords
    ? (qrMode === 'relay' && relayUrl ? relayUrl : `geo:${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`)
    : null;
  useEffect(() => {
    if (!qrKey) return;
    let cancelled = false;
    void ensureQrModule().then((qrFactory) => {
      if (cancelled || !qrFactory) return;
      try {
        const qr = qrFactory(0, 'M');
        qr.addData(qrKey);
        qr.make();
        setQrState({ key: qrKey, svg: qr.createSvgTag({ cellSize: 4, margin: 0 }) });
      } catch (err) {
        // QR не рисуем — координаты текстом уже на экране. Но сбой рисования
        // уходит в ловушку ошибок: иначе QR пропал бы у всех, и никто не узнал.
        reportClientError('error', err);
      }
    });
    return () => { cancelled = true; };
  }, [qrKey]);
  const qrSvg = qrState && qrState.key === qrKey ? qrState.svg : null;

  const handleSendSos = async () => {
    if (sendStatus === 'sending' || sendStatus === 'sent') return;
    setSendStatus('locating');

    let position: GeolocationPosition | null = null;
    // Место уже известно локатору — шлём его сразу. Прежде отправка всякий
    // раз начинала свой поиск (до 8 секунд) даже при координатах на экране.
    const known = bestFixRef.current;
    const geo = known ? null : geolocationOnce();
    if (geo) {
      try {
        position = await new Promise<GeolocationPosition>((resolve, reject) => {
          geo.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 8000,
            maximumAge: 0,
          });
        });
        setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
        setFixAt(position.timestamp || null);
      } catch { /* координаты недоступны — отправляем без них */ }
    }

    setSendStatus('sending');

    const sosPayload = {
      lat: known?.lat ?? position?.coords.latitude ?? null,
      lng: known?.lng ?? position?.coords.longitude ?? null,
      accuracy: known ? known.acc : position?.coords.accuracy ?? null,
      tourist_name: name.trim() || null,
      tourist_phone: phone.trim() || null,
    };

    // СНАЧАЛА на диск, потом в сеть (#2802). До этой правки порядок был
    // обратный: очередь писалась только в ветке отказа `fetch`. Пока запрос
    // висел, сигнал не существовал нигде — ни на сервере, ни на телефоне, — и
    // телефон, умерший в эту секунду (а умирает он в поле ровно тогда, когда
    // человек жмёт SOS), уносил его без следа. Теперь запись ложится до
    // первого байта в сеть, и дальше её в любом случае дошлёт очередь.
    const queued = await enqueueSOSFirst(sosPayload);
    // Background Sync может быть недоступен (весь iOS/WebKit) — это НЕ ошибка:
    // очередь дошлёт глобальный installSOSFlush (ставится в
    // ServiceWorkerRegistrar) при возврате сети или следующей загрузке.
    // Регистрируем сразу после записи, а не в ветке отказа: если вкладку убьют
    // во время `fetch`, досылать будет уже некому.
    // БЕЗ await — намеренно: внутри `navigator.serviceWorker.ready`, а этот
    // промис не отклоняется никогда и ждёт живого воркера бесконечно. Не
    // установился SW — ожидание здесь не дало бы уйти самому сигналу.
    if (queued.kind === 'queued') void registerSOSSync();

    // Прямой путь не подтвердил приём (сеть оборвалась ИЛИ сервер честно
    // ответил, что не смог записать сигнал — 502, см. правку роута 28.08).
    // Страховок две: 1) меш — сосед с живой сетью ретранслирует немедленно;
    // 2) офлайн-очередь — она уже написана выше. Меш НЕ зовём при
    // подтверждённом успехе прямого пути — иначе каждый онлайн-SOS приходил бы
    // спасателям дважды (прямой + через соседа).
    // Диска нет (приватный режим, переполненное хранилище) — говорим правду:
    // сигнал не сохранён, и сам он не уйдёт.
    const fallbackToMesh = () => {
      try {
        meshSendSOS(sosPayload);
      } catch (err) {
        // Меш не решает, что сказать человеку, — статус ниже ставится как
        // прежде. Но отказ меша уходит в ловушку ошибок, а не глотается.
        reportClientError('error', err);
      }
      setSendStatus(queued.kind === 'queued' ? 'queued' : 'error');
    };

    try {
      const res = await fetch('/api/safety/sos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sosPayload),
      });
      // 429 — сервер уже принял этот сигнал (ровно так его читает досыл
      // flushPendingItems). Запись не снимаем: её снимет досыл, получив тот же
      // ответ; снять её здесь значило бы поверить коду, а не приёму.
      if (res.status === 429) { setSendStatus('error'); return; }
      if (!res.ok) { fallbackToMesh(); return; }
      // Приём подтверждён — запись в очереди больше не нужна, иначе досыл
      // отправил бы тот же SOS второй раз.
      await dropPendingSOS(queued.id);
      setSendStatus('sent');
    } catch {
      fallbackToMesh();
    }
  };

  const subtitle = !missedPage ? SUBTITLE.own : isOnline ? SUBTITLE.networkBack : SUBTITLE.noNetwork;
  const closeFix = coords && { ...coords, at: fixAt };
  const sendBusy = sendStatus === 'sending' || sendStatus === 'locating';
  const sendLocked = sendBusy || sendStatus === 'sent' || sendStatus === 'queued';
  // Цвет текста на яркой заливке статуса: --on-danger — контрастная к заливке
  // пара в обеих темах (белая на тёмной заливке светлой темы, тёмная — тёмной).
  const sendBg = sendStatus === 'sent' ? 'var(--success)'
    : sendStatus === 'queued' ? 'var(--ocean)'
    : sendStatus === 'error' ? 'var(--warning)'
    : 'var(--ocean)';

  return (
    <main style={{
      minHeight: '100dvh',
      background: 'var(--bg-primary)',
      color: 'var(--text-primary)',
      fontFamily: SYSTEM_FONT,
      boxSizing: 'border-box',
      width: '100%',
      maxWidth: '640px',
      margin: '0 auto',
      // Safe-area: вырез и жестовая полоса не закрывают кнопки.
      padding: '16px max(16px, env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left))',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
    }}>
      <style>{SOS_FIELD_CSS}</style>

      {/* Шапка — без анимации и без красного: красный на экране один, на «Позвонить 112». */}
      <header style={{ minWidth: 0 }}>
        <h1 style={{ fontSize: '22px', fontWeight: 700, lineHeight: 1.2, margin: 0, fontFamily: 'var(--font-playfair), Georgia, serif', overflowWrap: 'anywhere' }}>
          Экстренная помощь
        </h1>
        {/* Все варианты строки лежат в одной клетке, виден один: высота всегда по
            самому длинному, и кнопка 112 не сдвигается ни при какой ширине и шрифте. */}
        <div style={{ display: 'grid', fontSize: '14px', color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: 1.4 }}>
          {Object.values(SUBTITLE).map((text) => (
            <p key={text} aria-hidden={text !== subtitle || undefined}
              style={{ gridArea: '1 / 1', margin: 0, visibility: text === subtitle ? 'visible' : 'hidden' }}>
              {text}
            </p>
          ))}
        </div>
      </header>

      {/* ПЕРВЫМ — позвонить. Прогулка 10.09 (#1779): tel:112 стоял на
          1473 px, первый экран занимали QR-эстафета и слово «меш». Человек
          в беде должен видеть кнопку звонка, не читая. Непрозрачно (§5:
          критичное действие), 112 работает без SIM, баланса и интернета.
          Единственный красный акцент экрана. */}
      <a
        href={'tel:' + PRIMARY.phone}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          padding: '14px 16px',
          borderRadius: '14px',
          background: 'var(--danger)',
          color: 'var(--on-danger)',
          textDecoration: 'none',
          minHeight: '72px',
          boxSizing: 'border-box',
        }}
      >
        <div style={{
          width: '44px', height: '44px', borderRadius: '12px',
          background: 'color-mix(in srgb, var(--on-danger) 20%, transparent)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <Phone size={22} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '19px', fontWeight: 800, lineHeight: 1.15 }}>Позвонить {PRIMARY.phone}</div>
          <div style={{ fontSize: '13px', marginTop: '3px', lineHeight: 1.3 }}>{PRIMARY.hint ?? PRIMARY.name}</div>
        </div>
        <div style={{ fontSize: '26px', fontWeight: 800, fontFamily: 'monospace', flexShrink: 0 }}>{PRIMARY.phone}</div>
      </a>

      {/* Обычная ссылка, не next/link: без сети переход нужен документом. */}
      {missedPage && <a href={missedPage} style={ONLINE_LINK}>Открыть страницу снова</a>}
      {missedPage && <SavedPages />}

      {/* Координаты — честная деградация: прогресс, причина отказа, повтор */}
      <div style={{
        ...CARD,
        padding: '12px 14px',
        borderColor: geoError ? 'var(--warning)' : 'var(--border-strong)',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
      }}>
        <MapPin size={20} style={{ color: geoError ? 'var(--warning)' : 'var(--ocean)', flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: 0, fontWeight: 600 }}>
            Ваши координаты
          </p>
          {geoError ? (
            <>
              <p style={{ fontSize: '15px', fontWeight: 700, margin: '2px 0 0', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {geoError.reason}
              </p>
              <p style={{ fontSize: '13px', margin: '2px 0 0', color: 'var(--text-secondary)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                {geoError.hint}
              </p>
            </>
          ) : (
            <>
              <p style={{ fontSize: '16px', fontWeight: 700, fontFamily: 'monospace', margin: '2px 0 0', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {coordsText}
              </p>
              {accText && (
                <p style={{ fontSize: '13px', margin: '2px 0 0', color: 'var(--text-secondary)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                  {accText}
                </p>
              )}
            </>
          )}
          {!coords && lastPlace && (
            <div data-testid="sos-last-place" style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-strong)' }}>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: 0, fontWeight: 600 }}>
                Последнее известное место
              </p>
              <p style={{ fontSize: '15px', fontWeight: 700, fontFamily: 'monospace', margin: '2px 0 0', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {lastPlace.lat.toFixed(5)}, {lastPlace.lng.toFixed(5)}
              </p>
              <p style={{ fontSize: '13px', margin: '2px 0 0', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                {lastPlace.note}
              </p>
            </div>
          )}
        </div>
        {geoError && geoError.retryable && (
          <button
            onClick={retryGeo}
            aria-label="Повторить поиск координат"
            style={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minHeight: '44px',
              padding: '0 12px',
              borderRadius: '10px',
              border: '1px solid var(--warning)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RotateCw size={14} />
            Повторить
          </button>
        )}
      </div>

      {/* Данные + отправка в Telegram + SMS на 112 */}
      <div style={{ ...CARD, padding: '14px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginBottom: '12px' }}>
          <div style={{ minWidth: 0 }}>
            <label htmlFor="sos-name" style={FIELD_LABEL}>Ваше имя</label>
            <input
              id="sos-name"
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Например: Анна"
              disabled={sendStatus === 'sending' || sendStatus === 'sent'}
              className="sos-field"
            />
          </div>
          <div style={{ minWidth: 0 }}>
            <label htmlFor="sos-phone" style={FIELD_LABEL}>Телефон</label>
            <input
              id="sos-phone"
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="+7 900 123-45-67"
              disabled={sendStatus === 'sending' || sendStatus === 'sent'}
              className="sos-field"
            />
          </div>
        </div>

        {/* Кнопка отправки координат — синяя, не красная: красный на экране
            только у «Позвонить 112». */}
        <button
          onClick={handleSendSos}
          disabled={sendLocked}
          style={{
            width: '100%',
            minHeight: '48px',
            padding: '12px',
            borderRadius: '10px',
            border: 'none',
            background: sendBg,
            color: 'var(--on-danger)',
            fontWeight: 700,
            fontSize: '15px',
            cursor: sendLocked ? 'default' : 'pointer',
            opacity: sendBusy ? 0.8 : 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            transition: 'opacity 0.15s',
          }}
        >
          {(sendStatus === 'locating' || sendStatus === 'sending') && <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />}
          {sendStatus === 'sent' && <CheckCircle size={16} />}
          {sendStatus === 'queued' && <WifiOff size={16} />}
          {sendStatus === 'error' && <AlertTriangle size={16} />}
          {sendStatus === 'idle' && 'Отправить координаты в Telegram'}
          {sendStatus === 'locating' && 'Определяю координаты...'}
          {sendStatus === 'sending' && 'Отправляю...'}
          {sendStatus === 'sent' && 'Координаты отправлены'}
          {sendStatus === 'queued' && 'Сохранено — отправим при появлении сети'}
          {sendStatus === 'error' && 'Ошибка — позвоните 112 напрямую'}
        </button>
        <p style={{
          margin: '8px 0 0',
          fontSize: '12px',
          lineHeight: 1.45,
          color: 'var(--text-secondary)',
          textAlign: 'center',
        }}>
          Координаты, имя и телефон уйдут дежурным Ведара в Telegram — не в МЧС.{' '}
          <a href="/legal/privacy" style={{ color: 'var(--ocean)', textDecoration: 'underline' }}>
            Как обрабатываем данные
          </a>
        </p>

        {/* SMS на 112 — есть всегда, с координатами и без них (21.11:
            кнопка появлялась только после того, как нашлись координаты, а
            шаг «Что делать» звал её чужим именем; lib/safety/sos-sms.ts).
            112 официально принимает SMS во всех сетях РФ — раньше здесь
            стоял плейсхолдер +79000000000, сигнал бедствия уходил в никуда. */}
        <a
          href={!isOnline && fixAt !== null ? sosSmsHref(coords, fixAt) : sosSmsHref(coords)}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '2px',
            width: '100%',
            boxSizing: 'border-box',
            minHeight: '48px',
            marginTop: '10px',
            padding: '8px 10px',
            borderRadius: '10px',
            border: '2px solid var(--ocean)',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            fontWeight: 700,
            fontSize: '14px',
            textDecoration: 'none',
            textAlign: 'center',
          }}
        >
          <span>{SOS_SMS_LABEL}</span>
          <span style={{ fontWeight: 400, fontSize: '12px', color: 'var(--text-secondary)' }}>
            {sosSmsHint(coords !== null, !isOnline && fixAt !== null)}
          </span>
        </a>

        {/* SMS близким — только без интернета и ниже 112 (слово владельца 02.01,
            #5042). Отправляет сам человек: lib/safety/sos-close-sms.ts. */}
        {!isOnline && (
          <a
            href={closeSmsHref(closeFix)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2px',
              width: '100%',
              boxSizing: 'border-box',
              minHeight: '44px',
              marginTop: '10px',
              padding: '6px 10px',
              borderRadius: '10px',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              fontWeight: 600,
              fontSize: '14px',
              textDecoration: 'none',
              textAlign: 'center',
            }}
          >
            <span>{CLOSE_SMS_LABEL}</span>
            <span style={{ fontWeight: 400, fontSize: '12px', color: 'var(--text-secondary)', textWrap: 'balance' }}>
              {closeSmsHint(closeFix)}
            </span>
          </a>
        )}
      </div>

      {/* AI Спасатель — в блоке инструментов, не в хвосте (владелец 04.10:
          «AI спасателя очень сложно найти на экране»). Список прочих служб
          снят по слову владельца: «есть общий номер 112». */}
      <RescueChat surface="sos" />

      {/* Если связи нет. Эстафета через попутчика, меш соседних телефонов,
          последняя точка связи, сканер чужого SOS. Всё работает и офлайн,
          но человеку без сети сначала нужно понять, что это за инструменты —
          отсюда заголовок словами. Статус меша виден и без координат. */}
      <section style={{ ...CARD, padding: '14px' }}>
        <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, fontFamily: SYSTEM_FONT }}>
          Если связи нет
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '4px 0 12px', lineHeight: 1.45 }}>
          Передай сигнал через попутчика или соседний телефон — он доставит его, когда поймает сеть.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Меш-статус: сколько телефонов группы рядом, ретрансляции SOS.
              Без координат меш не стартует — виджет честно говорит об этом. */}
          <MeshStatusWidget
            status={meshStatus}
            peers={meshPeers}
            relayedCount={meshRelayedCount}
            geo={coords ? 'ready' : geoError ? 'failed' : 'waiting'}
          />

          {/* QR: показать спасателю/попутчику. Режим «эстафета» — попутчик
              сканирует ДАЖЕ БЕЗ СЕТИ у обоих; его телефон доставит сигнал,
              когда доберётся до связи. Режим «точка» — geo:-ссылка для любых
              карт. Белая подложка обязательна (в тёмной теме сканеры не
              читают инверсный код). Рендерится только при реальных координатах. */}
          {qrSvg && coords && (
            <div style={{ textAlign: 'center' }}>
              <div
                style={{
                  display: 'inline-block',
                  background: '#fff',
                  padding: '8px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-strong)',
                  lineHeight: 0,
                }}
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '6px 0 0', lineHeight: 1.45 }}>
                {qrMode === 'relay'
                  ? 'Дай отсканировать попутчику — работает даже без сети у обоих. Его телефон передаст твой SOS спасателям, как только поймает связь'
                  : 'Покажи этот код спасателю — на его телефоне откроется твоя точка на карте'}
              </p>
              <button
                type="button"
                onClick={() => setQrMode(qrMode === 'relay' ? 'geo' : 'relay')}
                style={{
                  marginTop: '6px',
                  minHeight: '44px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--text-muted)',
                  borderRadius: '10px',
                  padding: '0 14px',
                }}
              >
                {qrMode === 'relay' ? 'Показать код-точку для карт' : 'Показать код-эстафету SOS'}
              </button>
            </div>
          )}

          {/* Последняя известная позиция — рендерится ТОЛЬКО когда она реально
              есть (readLastKnown вернул точку) И сети нет: онлайн эта подсказка
              вредна — уводит к устаревшей точке вместо текущих координат. */}
          {lastKnown && !isOnline && (
            <div style={{
              padding: '10px 14px',
              borderRadius: '12px',
              background: 'var(--bg-primary)',
              border: '1px solid var(--success)',
            }}>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: 0, fontWeight: 600 }}>
                Последний сигнал сети
              </p>
              <p style={{ fontSize: '15px', fontWeight: 700, fontFamily: 'monospace', margin: '2px 0 0', color: 'var(--success)', overflowWrap: 'anywhere' }}>
                {lastKnown.lat.toFixed(5)}, {lastKnown.lng.toFixed(5)}
              </p>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '2px 0 0', lineHeight: 1.4 }}>
                {lastKnown.ageLabel}{lastKnown.distanceLabel ? ' · ~' + lastKnown.distanceLabel + ' от тебя' : ''} — не текущее место, а где была связь
              </p>
            </div>
          )}

          {/* Обратная сторона эстафеты: этот же экран открывает тот, кто НАШЁЛ
              пострадавшего. Без кнопки сканирования попутчику оставалось выйти
              из приложения в штатную камеру — а она ведёт в браузер, где нашей
              PWA может не быть, и офлайн страница эстафеты не откроется. */}
          <SosQrScanner />
        </div>
      </section>

      {/* Карточка диктовки через спутниковый телефон (раскрывается) */}
      <SatelliteDictationCard
        coords={coords}
        touristPhone={phone}
      />

      {/* Справочник выживания — офлайн, всегда доступен */}
      <a
        href="/safety/offline"
        style={{
          ...CARD,
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          padding: '12px 14px',
          minHeight: '56px',
          boxSizing: 'border-box',
          textDecoration: 'none',
          color: 'var(--text-primary)',
        }}
      >
        <BookOpen size={20} style={{ color: 'var(--ocean)', flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '15px', fontWeight: 700 }}>Справочник выживания</div>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
            Работает офлайн · Медведь · Травма · Потерялся · Переохлаждение · Вулкан
          </div>
        </div>
      </a>

      {/* Шаги — прямо на экране, человек в панике не уйдёт читать */}
      <section style={{ ...CARD, padding: '14px' }}>
        <h2 style={{ fontSize: '14px', fontWeight: 700, margin: '0 0 10px', fontFamily: SYSTEM_FONT }}>
          Что делать
        </h2>
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {[
            { n: 1, text: 'Позвони 112 — назови координаты с экрана' },
            { n: 2, text: 'Нажми кнопку «Отправить координаты» выше' },
            // Владельцы маяков в панике забывают про маяк — напоминание спасает.
            { n: 3, text: 'Есть спутниковый маяк (PLB, inReach) или трекер — активируй его сейчас' },
            { n: 4, text: SOS_SMS_STEP },
            { n: 5, text: 'Оставайся на месте, если оно безопасно, и жди помощи' },
          ].map(({ n, text }) => (
            <li key={n} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
              <span style={{
                flexShrink: 0, width: '24px', height: '24px',
                borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '13px', fontWeight: 800, background: 'var(--ocean)', color: 'var(--on-danger)',
              }}>{n}</span>
              <span style={{ fontSize: '14px', color: 'var(--text-primary)', lineHeight: 1.45, paddingTop: '2px', minWidth: 0, overflowWrap: 'anywhere' }}>{text}</span>
            </li>
          ))}
        </ol>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '12px 0 0', lineHeight: 1.5 }}>
          Приложение не заменяет спутниковый трекер. SMS и SOS уйдут только при наличии сотового сигнала.
          Если нет связи: оставайтесь на месте · свисток 3 сигнала · сохраняйте тепло.
        </p>
      </section>

      {/* ОНЛАЙН-БЛОК — в самом конце: он нужен, когда сеть есть, и не должен
          вклиниваться между инструментами, которые работают без неё. */}
      <section aria-label="Когда есть связь" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <p style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-secondary)', margin: '4px 0 0' }}>
          Когда есть связь
        </p>
        {/* Хаб безопасности — погода, вулканы, сейсмика (AI Спасатель — выше, на этом экране) */}
        <a href="/hub/safety" style={ONLINE_LINK}>
          Вулканы · Погода · Сейсмика
        </a>
        <a href="/register" style={ONLINE_LINK}>
          Зарегистрировать маршрут перед выходом
        </a>
        {/* Подписка на предупреждения — здесь тоже (владелец 05.09: искал
            «включить уведомления» на этом экране и не нашёл). Последним
            блоком: действие SOS первым, подписка — когда до неё дошли. */}
        <PushSafetyOffer />
      </section>

      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </main>
  );
}
