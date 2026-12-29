/** Пульс журнала решений: та же новость — не чаще раза в час (владелец 30.12, «нужно чистить»). */
import { describe, it, expect, beforeEach } from 'vitest';
import { pulseDue, pulseOver, resetPulseForTests, PULSE_EVERY_MS } from '@/lib/safety/ledger-pulse';

const MIN = 60_000;
beforeEach(() => resetPulseForTests());

describe('pulseDue', () => {
  it('сутки ровной работы — 24 строки вместо 288', () => {
    let written = 0;
    for (let i = 0; i < 288; i++) if (pulseDue('observed:mchs_rss', 'ok:full', i * 5 * MIN)) written++;
    expect(written).toBe(24);
  });

  it('смена состояния пишется сразу: отказ, другой отказ, источник ожил', () => {
    expect(pulseDue('observed:x', 'ok:full', 0)).toBe(true);
    expect(pulseDue('observed:x', 'ok:partial', 5 * MIN)).toBe(true);
    expect(pulseDue('failed:x', 'HTTP 502', 5 * MIN)).toBe(true);
    expect(pulseDue('failed:x', 'HTTP 502', 10 * MIN)).toBe(false);
    expect(pulseDue('failed:x', 'timeout', 15 * MIN)).toBe(true);
    expect(pulseDue('observed:x', 'ok:full', 20 * MIN)).toBe(true);
  });

  it('упал, ожил и упал снова так же — второй отказ пишется', () => {
    expect(pulseDue('failed:x', 'HTTP 502', 0)).toBe(true);
    pulseOver('failed:x');
    expect(pulseDue('failed:x', 'HTTP 502', 15 * MIN)).toBe(true);
  });

  it('источники не заслоняют друг друга, час прошёл — пишется', () => {
    expect(pulseDue('observed:a', 'ok', 0)).toBe(true);
    expect(pulseDue('observed:b', 'ok', 0)).toBe(true);
    expect(pulseDue('observed:a', 'ok', PULSE_EVERY_MS - 1)).toBe(false);
    expect(pulseDue('observed:a', 'ok', PULSE_EVERY_MS)).toBe(true);
  });
});
