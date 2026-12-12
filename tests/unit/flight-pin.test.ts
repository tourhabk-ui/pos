// @vitest-environment jsdom
/**
 * Закрепление рейса: идентификатор, подпись, запись только в localStorage.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  FLIGHT_PIN_KEY, flightPinId, flightPinLabel, isFlightPinId,
  readFlightPin, writeFlightPin,
} from '@/lib/flights/flight-pin';

afterEach(() => {
  try { localStorage.removeItem(FLIGHT_PIN_KEY); } catch { /* ignore */ }
});

describe('идентификатор и подпись', () => {
  it('собирает id из направления, номера и расписания', () => {
    expect(flightPinId({ direction: 'dep', flight: 'HZ-5685', scheduledAt: '2026-12-06T04:45:00.000Z' }))
      .toBe('dep|HZ-5685|2026-12-06T04:45:00.000Z');
    expect(isFlightPinId('arr|PTK-139|2026-12-05T22:20:00.000Z')).toBe(true);
    expect(isFlightPinId('dep|HZ-5685')).toBe(false);
    expect(isFlightPinId('side|HZ-5685|2026-12-06T04:45:00.000Z')).toBe(false);
    expect(isFlightPinId('')).toBe(false);
  });

  it('даёт разные подписи для закрепить и открепить', () => {
    const p = { flight: 'HZ-5685', city: 'Хабаровск', time: '16:45' };
    expect(flightPinLabel(p, false)).toBe('Закрепить рейс HZ-5685, Хабаровск, 16:45');
    expect(flightPinLabel(p, true)).toBe('Открепить рейс HZ-5685, Хабаровск, 16:45');
  });
});

describe('localStorage', () => {
  it('пишет и читает один идентификатор; повторная очистка — пусто', () => {
    const id = 'dep|HZ-5685|2026-12-06T04:45:00.000Z';
    expect(writeFlightPin(id)).toBe(true);
    expect(localStorage.getItem(FLIGHT_PIN_KEY)).toBe(id);
    expect(readFlightPin()).toBe(id);
    expect(writeFlightPin(null)).toBe(true);
    expect(localStorage.getItem(FLIGHT_PIN_KEY)).toBeNull();
    expect(readFlightPin()).toBeNull();
  });

  it('битую запись тихо выбрасывает', () => {
    localStorage.setItem(FLIGHT_PIN_KEY, 'not-an-id');
    expect(readFlightPin()).toBeNull();
    expect(localStorage.getItem(FLIGHT_PIN_KEY)).toBeNull();
  });

  it('отказывается писать кривой идентификатор и ничего не затирает', () => {
    const id = 'dep|HZ-5685|2026-12-06T04:45:00.000Z';
    writeFlightPin(id);
    expect(writeFlightPin('nope')).toBe(false);
    expect(readFlightPin()).toBe(id);
  });

  it('если хранилище недоступно, не бросает и возвращает false / null', () => {
    const proto = Object.getPrototypeOf(localStorage);
    const set = proto.setItem;
    proto.setItem = () => { throw new Error('quota'); };
    expect(writeFlightPin('dep|HZ-5685|2026-12-06T04:45:00.000Z')).toBe(false);
    proto.setItem = set;
    const get = proto.getItem;
    proto.getItem = () => { throw new Error('denied'); };
    expect(readFlightPin()).toBeNull();
    proto.getItem = get;
  });
});
