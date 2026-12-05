import { NextRequest, NextResponse } from 'next/server';
import { loadPkcBoard } from '@/lib/flights/pkc-board';
import { gateEligible, gateService, GATE_ID_RE } from '@/lib/flights/pkc-gate';
import { getTrustedClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

// GET /api/flights/gate?id=dep-… — выход и стойки одного ВЫЛЕТА, по раскрытию
// карточки на /flights (владелец, 05.12.2026).
// AUTH: Public. Данные — с публичной карточки рейса на pkc.aero, ПД нет.
//
// id принимается только вида «dep-…» и только если он есть в ТЕКУЩЕМ снимке
// табло как вылет в окне 4 часов; адрес карточки строится из id снимка, не из
// строки клиента. Лимиты, кэш 2,5 мин, таймаут и выключатель — в
// lib/flights/pkc-gate. Не кэшируется в sw.js (там /api/ не обрабатывается);
// закрыт от индекса X-Robots-Tag (так же, как прочий /api, см. next.config.js);
// в openapi.json не заявлен, поэтому robots.txt его не открывает.
const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow' };
const NO_STORE = { 'Cache-Control': 'no-store', ...NOINDEX };

export async function GET(request: NextRequest) {
  const ip = getTrustedClientIp(request.headers);
  if (!gateService.allowClient(ip)) {
    return NextResponse.json({ error: 'too_many_requests' }, { status: 429, headers: { ...NO_STORE, 'Retry-After': '30' } });
  }

  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!GATE_ID_RE.test(id)) {
    return NextResponse.json({ error: 'not_available' }, { status: 404, headers: NO_STORE });
  }

  const board = await loadPkcBoard();
  if (board.departures.kind !== 'ok') {
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: { ...NO_STORE, 'Retry-After': '60' } });
  }
  const flight = board.departures.flights.find((f) => f.cardId === id);
  if (!flight || !gateEligible(flight, new Date())) {
    return NextResponse.json({ error: 'not_available' }, { status: 404, headers: NO_STORE });
  }

  const read = await gateService.read(flight.cardId as string);
  if (read.kind !== 'ok') {
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: { ...NO_STORE, 'Retry-After': '60' } });
  }
  return NextResponse.json(
    { gate: read.gate, counters: read.counters, fetchedAt: read.fetchedAt },
    { headers: { 'Cache-Control': 'private, max-age=30', ...NOINDEX } },
  );
}
