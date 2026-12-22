'use client';

/**
 * 08 «Нет связи». Показывается на месте любого экрана, когда браузер говорит
 * «нет сети» (переход по экранам без связи всё равно не загрузится), и по
 * адресу /m/offline. Крупная «Позвонить 112» — звонок идёт по сотовой сети.
 *
 * «Моя поездка» здесь — только то, что уже загружено в ЭТОЙ открытой
 * странице (в памяти, не в хранилище): тур, дата и, у подтверждённой брони,
 * звонок оператору. Дополнительно показываем сохранённые публичные снимки
 * просмотренных маршрутов (строго без ПД — lib/miniapp/route-snapshot.ts).
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { WifiOff, Ticket, Mountain } from 'lucide-react';
import { MiniAppCall112 } from '@/components/shared/EmergencyAction';
import { Alert, Screen, kamchatkaTime, ruDay } from './ui';
import { lastLoadedTrip, primaryItem, useMiniApp } from './state';
import { pickedTrip, TelOperator } from './trip';
import type { MiniappTripItem } from '@/lib/miniapp/trip-item';
import { loadPublicRouteSnapshots, type PublicRouteSnapshot } from '@/lib/miniapp/route-snapshot';

export function OfflineScreen({
  trip,
  routes: initialRoutes,
}: {
  trip: { items: MiniappTripItem[]; loadedAt: number } | null;
  routes?: PublicRouteSnapshot[];
}) {
  const [savedRoutes, setSavedRoutes] = useState<PublicRouteSnapshot[]>(initialRoutes ?? []);
  useEffect(() => {
    if (initialRoutes !== undefined) return;
    setSavedRoutes(loadPublicRouteSnapshots());
  }, [initialRoutes]);

  const it = trip ? (pickedTrip(trip.items) ?? primaryItem(trip.items)) : null;
  return (
    <Screen title="Нет связи" back="/m">
      <Alert
        kind="am"
        icon={WifiOff}
        title="Нет связи"
        text={trip
          ? `Показано то, что загружено в ${kamchatkaTime(trip.loadedAt)} по Камчатке. Погода и закрытия могли измениться — это не значит, что спокойно.`
          : 'Погода и закрытия могли измениться — это не значит, что спокойно.'}
      />
      <MiniAppCall112 compact />
      {it && (
        <>
          <h1 className="t">Моя поездка</h1>
          <p className="sub">{it.tour}{it.date ? ` · ${ruDay(it.date)}` : ''} · {it.human}</p>
          {it.operatorPhone && <TelOperator phone={it.operatorPhone} />}
          {it.voucher && (
            <div className="btn" aria-disabled="true">
              <Ticket size={24} aria-hidden className="ic" />
              <span>Ваучер<small>если отправляли в чат Кузьмича MAX — откройте PDF там</small></span>
            </div>
          )}
        </>
      )}
      {savedRoutes.length > 0 && (
        <div className="card" data-offline-routes>
          <h2>Сохранённые маршруты</h2>
          <p className="sm">Публичный статус из последнего просмотра. Без сети обстановка могла измениться.</p>
          {savedRoutes.map((r) => (
            <div key={r.id} style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--vm-bd)' }}>
              <p>
                <Mountain size={16} aria-hidden style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
                <b><Link className="lk" href={`/m/route/${r.id}`}>{r.title}</Link></b>
                {r.distanceKm !== null ? ` · ${String(r.distanceKm).replace('.', ',')} км` : ''}
              </p>
              <p className="sm" style={{ marginTop: 4 }}>
                <b>{r.verdictTitle}:</b> {r.verdictReason}
              </p>
              {r.closures.length > 0 && (
                <p className="sm" style={{ marginTop: 4 }}>
                  Закрытия: {r.closures.map((c) => (c.reason ? `${c.place} (${c.reason})` : c.place)).join('; ')}
                </p>
              )}
              {(r.startLat !== null && r.startLng !== null) && (
                <p className="sm" style={{ marginTop: 4 }}>
                  Старт: {r.startLat.toFixed(4)}, {r.startLng.toFixed(4)}
                </p>
              )}
              {r.checkedAt !== null && (
                <p className="sm" style={{ marginTop: 2 }}>
                  данные на {kamchatkaTime(r.checkedAt)} по Камчатке
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </Screen>
  );
}

/** Экран вместо содержимого, пока нет сети. */
export function OfflineGate({ children }: { children: React.ReactNode }) {
  const { online } = useMiniApp();
  if (!online) return <OfflineScreen trip={lastLoadedTrip()} />;
  return <>{children}</>;
}

export function OfflinePage() {
  return <OfflineScreen trip={lastLoadedTrip()} />;
}
