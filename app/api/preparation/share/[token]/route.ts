/**
 * GET /api/preparation/share/[token] — прочитать брифинг похода.
 *
 * Публичный по токену: получатель не заводит аккаунт, чтобы узнать, когда
 * ждать человека обратно. Отдаём только снимок (миграция 870) — ни
 * положения, ни личных данных в нём нет по устройству схемы.
 *
 * Просроченная и отозванная ссылка отвечают ЧЕСТНО и по-разному: «срок
 * истёк» — это не «маршрута не существует», и человек снаружи должен
 * понимать, что перед ним, а не гадать по 404.
 *
 * ── Что отдаётся (проверка пишущих маршрутов 02.12) ────────────────────────
 *
 * Не записанный снимок как есть, а снимок, собранный заново тем же правилом,
 * что при создании ссылки (lib/preparation/briefing-compose): в базе лежат
 * ссылки, созданные до 02.12, с текстом, который писало устройство. Название
 * маршрута берётся из его записи, длительность, состав и дата выхода — из
 * записи плана (их сервер проверил при создании), время снимка — время
 * создания ссылки, «не закрыто» и род линии — только слова платформы.
 *
 * Время возврата у ссылок старой формы записано цифрами без пояса. Момент
 * берётся из срока ссылки, когда он с цифрами сходится (legacyReturnInstant),
 * иначе цифры читаются как камчатские.
 */

import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { isUuid } from '@/lib/text/slugify';
import { composeBriefingSnapshot, planAnswers, readStoredSnapshot } from '@/lib/preparation/briefing-compose';
import { legacyReturnInstant } from '@/lib/preparation/briefing';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;

  if (!isUuid(token)) {
    return NextResponse.json({ success: false, error: 'Неверная ссылка' }, { status: 400 });
  }

  try {
    const { rows } = await pool.query<{
      snapshot: unknown;
      expires_at: string;
      revoked_at: string | null;
      created_at: string;
      route_version: number;
      departure_at: string | null;
      duration_type: string | null;
      party_size: string | null;
      route_title: string;
      park_name: string | null;
    }>(
      `SELECT s.snapshot, s.expires_at, s.revoked_at, s.created_at,
              p.route_version, p.departure_at::text AS departure_at, p.duration_type, p.party_size,
              r.title AS route_title, r.park_name
         FROM trip_preparation_shares s
         JOIN trip_preparation_plans p ON p.id = s.plan_id
         JOIN kamchatka_routes r ON r.id = p.route_id
        WHERE s.token = $1::uuid
        LIMIT 1`,
      [token],
    );

    const row = rows[0];
    if (!row) {
      return NextResponse.json({ success: false, error: 'Брифинг не найден' }, { status: 404 });
    }
    if (row.revoked_at) {
      return NextResponse.json(
        { success: false, error: 'Ссылка отозвана автором', reason: 'revoked' },
        { status: 410 },
      );
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return NextResponse.json(
        { success: false, error: 'Срок действия ссылки истёк', reason: 'expired' },
        { status: 410 },
      );
    }

    const stored = readStoredSnapshot(row.snapshot);
    if (!stored) {
      // Снимок не той формы — показать нечего, и выдумывать нули вместо него
      // нельзя (§4.0). Причина — в логе, человеку — прямой отказ.
      console.error('[preparation/share] записанный снимок брифинга не разобран');
      return NextResponse.json({ success: false, error: 'Брифинг не удалось прочитать' }, { status: 500 });
    }

    // Ссылка старой формы хранит время цифрами без пояса. Настоящий момент у
    // неё остался в сроке; не восстановился — цифры читаются как камчатские.
    const createdAt = new Date(row.created_at).getTime();
    const legacy = stored.returnBy === null
      ? null
      : legacyReturnInstant(stored.returnBy, createdAt, new Date(row.expires_at).getTime());

    const { snapshot } = composeBriefingSnapshot(
      stored.device,
      { title: row.route_title, version: row.route_version, parkName: row.park_name },
      {
        departureAt: row.departure_at,
        returnBy: legacy === null ? stored.returnBy : new Date(legacy).toISOString(),
        answers: planAnswers(row.duration_type, row.party_size),
      },
      createdAt,
    );

    return NextResponse.json({
      success: true,
      data: {
        snapshot,
        sharedAt: row.created_at,
        expiresAt: row.expires_at,
      },
    });
  } catch (err) {
    logSwallowedFailure('preparation/share', 'чтение брифинга', err);
    return NextResponse.json({ success: false, error: 'Ошибка сервера' }, { status: 500 });
  }
}
