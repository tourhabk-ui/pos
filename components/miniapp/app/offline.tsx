'use client';

/**
 * 08 «Нет связи». Показывается на месте любого экрана, когда браузер говорит
 * «нет сети» (переход по экранам без связи всё равно не загрузится), и по
 * адресу /m/offline. Крупная «Позвонить 112» — звонок идёт по сотовой сети.
 *
 * «Моя поездка» здесь — только то, что уже загружено в ЭТОЙ открытой
 * странице (в памяти, не в хранилище): тур, дата и, у подтверждённой брони,
 * звонок оператору. Сохранённой на телефоне копии ваучера пока нет — так и
 * сказано, в сеть за ПД экран не ходит.
 */
import { WifiOff, Ticket } from 'lucide-react';
import { MiniAppCall112 } from '@/components/shared/EmergencyAction';
import { Alert, Screen, kamchatkaTime, ruDay } from './ui';
import { lastLoadedTrip, primaryItem, useMiniApp } from './state';
import { pickedTrip } from './trip';
import { TelOperator } from './trip';
import type { MiniappTripItem } from '@/lib/miniapp/trip-item';

export function OfflineScreen({ trip }: { trip: { items: MiniappTripItem[]; loadedAt: number } | null }) {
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
              <span>Ваучер<small>без связи не откроется: копия на телефоне пока не сохраняется</small></span>
            </div>
          )}
        </>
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
