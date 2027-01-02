import { describe, expect, it, vi } from 'vitest';
import {
  decideMiniAppStart, isSameScreen, miniAppScreenForStartParam, startParamFromMaxBridge, startParamFromSearch, startScreenHref,
} from '@/lib/miniapp/start-param';
import { attachBackButton, callMaxReady, isMiniAppRoot, maxApp, miniAppParent } from '@/components/miniapp/MiniAppMaxBridge';

const UUID = '0b6f1c2e-3d4a-4b5c-8d6e-7f8091a2b3c4';

describe('единые startapp-диплинки /m', () => {
  it.each([
    ['sos', '/m/sos'], ['solo', '/m/solo'], ['safety', '/m/solo'], ['tours', '/m/solo'], ['trip', '/m/trip'],
    ['trip_123', '/m/trip'], ['tour_55', '/m/trip'], ['site_tour_55', '/m/trip'],
    ['partner', '/m/cabinet'], ['site_partner', '/m/cabinet'],
    ['op_cal', '/m/cabinet/operator/calendar'], ['op-cal', '/m/cabinet/operator/calendar'],
    ['guide_today', '/m/cabinet/guide'], ['guide-cal', '/m/cabinet/guide/calendar'],
    ['stay_cal', '/m/cabinet/stay'], ['rental_cal', '/m/cabinet/carrier'],
    ['site', '/m'], ['site_safety', '/m/solo'], ['site_flights', '/m/trip'],
    ['route_' + UUID, '/m/route/' + UUID], ['sh_route_' + UUID, '/m/route/' + UUID],
    ['sh_tour_9', '/m/trip'], ['m04_solo', '/m/solo'], ['m05_route_' + UUID, '/m/route/' + UUID],
    ['place_avalinsky', '/m/solo'], ['voucher', '/m/voucher'],
  ])('%s → %s', (p, href) => {
    expect(decideMiniAppStart(p)).toEqual({ kind: 'screen', payload: p, href });
  });

  it('метки источника и карта не меняются', () => {
    for (const p of ['pin', 'm04', 'm10', 'bio', 'channel']) expect(decideMiniAppStart(p)).toEqual({ kind: 'source', payload: p });
    for (const p of ['map', 'map-safety', 'place-mutnovsky', 'volcano-klyuchevskoy']) expect(decideMiniAppStart(p).kind).toBe('map');
    expect(miniAppScreenForStartParam('route_not-a-uuid')).toBeNull();
  });

  it('читается и ?startapp=, и initDataUnsafe.start_param', () => {
    expect(startParamFromSearch('?startapp=sos&utm_source=max')).toBe('sos');
    expect(startParamFromMaxBridge({ WebApp: { initDataUnsafe: { start_param: 'trip' } } })).toBe('trip');
  });

  it('переход сохраняет UTM и startapp, повтор на том же экране не нужен', () => {
    expect(startScreenHref('/m/sos', '?startapp=sos&utm_source=max&utm_campaign=bio', '#x')).toBe('/m/sos?startapp=sos&utm_source=max&utm_campaign=bio#x');
    expect(startScreenHref('/m/sos', '')).toBe('/m/sos');
    expect(isSameScreen('/m/sos', '/m/sos')).toBe(true);
    expect(isSameScreen('/m/sos/', '/m/sos')).toBe(true);
    expect(isSameScreen('/m', '/m/sos')).toBe(false);
  });
});

describe('мост MAX: ready() и BackButton', () => {
  it('нативная «Назад» ведёт туда же, куда стрелка шапки', () => {
    expect(miniAppParent('/m')).toBeNull();
    expect(miniAppParent('/m/sos')).toBe('/m');
    expect(miniAppParent('/m/route/' + UUID)).toBe('/m/solo');
    expect(miniAppParent('/m/voucher')).toBe('/m/trip');
    expect(miniAppParent('/m/cabinet/guide')).toBe('/m/cabinet');
  });

  it('вне MAX ничего не делает и не падает', () => {
    expect(maxApp({})).toBeNull();
    expect(callMaxReady(null)).toBe(false);
    const c = attachBackButton({}, () => {});
    expect(() => { c.update(false); c.detach(); }).not.toThrow();
  });

  it('ready() вызывается; бросок ready не ломает экран', () => {
    const ready = vi.fn();
    expect(callMaxReady({ ready })).toBe(true);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(callMaxReady({ ready: () => { throw new Error('x'); } })).toBe(false);
  });

  it('BackButton: на корне скрыта, на вложенном показана, клик зовёт обработчик, снятие отписывает', () => {
    let handler: (() => void) | null = null;
    const b = {
      show: vi.fn(), hide: vi.fn(),
      onClick: vi.fn((cb: () => void) => { handler = cb; }),
      offClick: vi.fn(() => { handler = null; }),
    };
    const onBack = vi.fn();
    const c = attachBackButton({ BackButton: b }, onBack);
    c.update(isMiniAppRoot('/m'));
    expect(b.hide).toHaveBeenCalledTimes(1);
    c.update(isMiniAppRoot('/m/sos'));
    expect(b.show).toHaveBeenCalledTimes(1);
    (handler as unknown as () => void)();
    expect(onBack).toHaveBeenCalledTimes(1);
    c.detach();
    expect(b.offClick).toHaveBeenCalledWith(onBack);
    expect(b.hide).toHaveBeenCalledTimes(2);
    expect(isMiniAppRoot('/m/')).toBe(true);
  });
});
