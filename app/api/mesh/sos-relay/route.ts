/**
 * POST /api/mesh/sos-relay
 *
 * Приём SOS, ретранслированного соседним устройством VolcanoMesh.
 * Один сигнал бедствия расходится по мешу всем соседям — каждый онлайн-сосед
 * ретранслирует его сюда. Без дедупликации МЧС-канал получал бы 3-5 копий
 * одного SOS. Дедуп — по sos_id (генерируется устройством-отправителем
 * в момент нажатия SOS), окно 10 минут, in-memory (один Docker-процесс).
 *
 * После дедупа сигнал форвардится в канонический POST /api/safety/sos
 * (не трогаем — CLAUDE.md §7): вся логика записи и алертов остаётся там.
 *
 * Принципы (жизнекритично, потерять SOS хуже, чем задублировать):
 * - дедуп ДО лимитера: повторные копии одного sos_id не жгут бюджет узла;
 * - rate-limit снимает дедуп-метку: не форварднули — не помечаем доставленным;
 * - x-forwarded-for форварда — синтетический IP ПОСТРАДАВШЕГО (из UUID его
 *   устройства, а если оно не названо — из номера сигнала), а не ретранслятора:
 *   повтор в каноническом роуте (app/api/safety/sos/repeat) судится per-жертва, и
 *   один занятой узел-ретранслятор не глушит SOS второго пострадавшего. QR
 *   устройства не несёт: до 23.12 ключом был телефон попутчика, и второй QR за 10
 *   минут получал 429 первого — «доставлено», которого не было;
 * - форвард ретраится до 3 раз до признания неудачи;
 * - негодное поле сигнал не отвергает (23.12): поля уходят в канон как пришли, и
 *   правило для них одно — app/api/safety/sos/intake. 400 здесь только телу, в
 *   котором сигнала (`sos`) нет вовсе.
 */

import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { syntheticVictimIp } from '@/lib/mesh/victim-ip';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { oneLine } from '@/lib/security/one-line';

export const dynamic = 'force-dynamic';

/** Номер сигнала или устройства: негодный — «не назван», а не отказ. */
const deviceId = z.string().transform(oneLine).catch('');

const RelaySchema = z.object({
  sos_id:        deviceId,
  relayed_by:    deviceId,
  origin_device: deviceId,
  sos:           z.record(z.string(), z.unknown()),
});

/**
 * Ключ дедупа. Короче 8 знаков — номера нет: «1» мог прийти от двух разных
 * людей, и второй сигнал сошёл бы за копию первого. Без номера дедупа нет: дубль
 * лучше потери. Длинный — отпечатком целиком: у обрезанных совпало бы начало.
 */
function dedupKey(sosId: string): string | null {
  if (sosId.length < 8) return null;
  return sosId.length <= 64 ? sosId : createHash('sha256').update(sosId).digest('hex');
}

const DEDUP_WINDOW_MS = 10 * 60 * 1000;
const seenSosIds = new Map<string, number>();

// Защита от абьюза: 30 РАЗНЫХ сигналов / 10 мин с одного IP.
// Дубли (тот же sos_id) сюда не доходят — дедуп срабатывает раньше,
// поэтому большая группа за одним NAT не выжигает бюджет копиями.
const relayLimiter = createRateLimiter({ windowMs: DEDUP_WINDOW_MS, max: 30 });

function isDuplicate(sosId: string): boolean {
  const now = Date.now();
  for (const [id, ts] of seenSosIds.entries()) {
    if (now - ts > DEDUP_WINDOW_MS) seenSosIds.delete(id);
  }
  if (seenSosIds.has(sosId)) return true;
  seenSosIds.set(sosId, now);
  return false;
}

export async function POST(request: NextRequest) {
  const relayerIp = getClientIp(request.headers);

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Невалидный JSON' }, { status: 400 });
  }

  const parsed = RelaySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Некорректные данные ретрансляции' }, { status: 400 });
  }

  const { relayed_by, origin_device, sos } = parsed.data;
  const sosKey = dedupKey(parsed.data.sos_id);

  // 1. Дедуп — раньше лимитера: копии одного сигнала бесплатны
  if (sosKey && isDuplicate(sosKey)) {
    // Сигнал уже дошёл через другого соседа — это успех, не ошибка
    return NextResponse.json({ success: true, deduped: true });
  }

  // 2. Лимитер — только для реально новых сигналов
  if (!relayLimiter.check(relayerIp)) {
    // Не форвардим → снимаем метку, чтобы другой ретранслятор мог доставить
    if (sosKey) seenSosIds.delete(sosKey);
    return NextResponse.json(
      { success: false, error: 'Слишком много ретрансляций с этого устройства' },
      // Не 429: офлайн-очередь читает 429 как «уже принят» и стирает сигнал.
      { status: 503 },
    );
  }

  // 3. Форвард в канонический SOS-роут от имени ПОСТРАДАВШЕГО (синтетический
  //    IP из его device id): rate-limit канона остаётся per-жертва.
  //    Устройство не названо — ключ от самого сигнала, а не от ретранслятора:
  //    он один на всех, кого он передаёт. От ложных тревог relayed_by в ключе не
  //    защищал: его, как и origin_device, пишет отправитель. Потолок держит
  //    relayLimiter выше — 30 разных сигналов за 10 минут с одного адреса.
  const victimKey = syntheticVictimIp(origin_device || sosKey || randomUUID());
  const forwardBody = JSON.stringify({
    lat:           sos.lat ?? undefined,
    lng:           sos.lng ?? undefined,
    accuracy:      sos.accuracy ?? undefined,
    message:       sos.message ?? undefined,
    tourist_name:  sos.tourist_name ?? undefined,
    tourist_phone: sos.tourist_phone ?? undefined,
    source:        'mesh_relay',
    relayed_by:    relayed_by || undefined,
  });

  const res = await (async () => {
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(`${new URL(request.url).origin}/api/safety/sos`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': victimKey,
            'user-agent': 'VedarMeshRelay/1.0',
          },
          body: forwardBody,
        });
        // 429 канона теперь означает «эта жертва уже доставлена <10 мин назад»
        // (ключ per-жертва) — это успех дедупа, не сбой.
        if (r.ok || r.status === 429) return r;
        logSwallowedFailure('mesh/sos-relay', `пересылка SOS в канон, попытка ${i + 1}`, new Error(`HTTP ${r.status}`));
      } catch (err) {
        // Сетевой сбой — ретраим, но попытка названа в логе: три немых
        // отказа подряд выглядели бы как «ретранслятор молчит».
        logSwallowedFailure('mesh/sos-relay', `пересылка SOS в канон, попытка ${i + 1}`, err);
      }
      if (i < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (i + 1)));
    }
    return null;
  })();

  if (!res) {
    // Форвард не прошёл после ретраев — снимаем дедуп-метку,
    // чтобы копия от другого соседа могла доставить сигнал
    if (sosKey) seenSosIds.delete(sosKey);
    return NextResponse.json(
      { success: false, error: 'Не удалось передать SOS. Позвоните 112.' },
      { status: 502 },
    );
  }

  return NextResponse.json({ success: true, deduped: false });
}
