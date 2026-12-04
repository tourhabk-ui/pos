/**
 * Operator Helper Functions
 * Utilities for working with operator role and partner records
 */

import { query } from '@/lib/database';
import { operatorAccess } from '@/lib/operators/team-access';
import { ensurePartnerForRole } from '@/lib/auth/partner-profile';

/**
 * След неудавшейся проверки.
 *
 * Все проверки в этом файле fail-closed: сбой — отказ в доступе, а не выдача
 * прав. Направление верное, но молчали они одинаково с «прав нет», и разобрать
 * жалобу оператора «не вижу свою бронь» было не по чему. §4.0: ловить можно,
 * молчать нельзя — имя проверки и SQLSTATE в лог.
 */
function logCheckFailure(check: string, error: unknown): void {
  const code = (error as { code?: string } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[operator-helpers] ${check}: отказ проверки${code ? ` SQLSTATE ${code}` : ''} — ${message}`);
}


/**
 * Партнёр кабинета оператора для вошедшего человека: свой кабинет либо
 * кабинет, в команде которого он менеджер (CRM 2г, миграция 1223).
 *
 * Деньги и настройки этим резолвером НЕ закрываются: роуты денег и настроек
 * идут через requireOperatorOwner (lib/operators/team-access.ts), и каждый
 * вызывающий здесь внесён в реестр сторожа operator-team-access.
 */
export async function getOperatorPartnerId(userId: string): Promise<string | null> {
  try {
    const access = await operatorAccess(userId);
    if (access.kind === 'owner' || access.kind === 'manager') return access.partnerId;
    // «Не смогли проверить» — не повод заводить профиль: причина уже в логе.
    if (access.kind === 'unavailable') return null;
    // Менеджеру, которого владелец снял, свой кабинет молча не заводится:
    // иначе он увидел бы пустой кабинет «оператора» вместо «доступ закрыт».
    if (access.reason === 'revoked') return null;

    // ── Карточки нет: почему она заводится здесь, а не отказ (#3961, п. 4) ──
    //
    // Карточку оператора заводят регистрация (в своей транзакции), смена
    // роли (POST /api/auth/switch-role) и администратор. Смена роли сначала
    // меняет роль и только потом заводит карточку; сбой второго шага роль не
    // откатывает, а повторная смена отвечает «уже в этой роли» и карточку не
    // заводит. Отказ здесь оставил бы такого человека с ролью оператора и
    // кабинетом «профиль не найден» без выхода. Поэтому кабинет доводит дело
    // до конца — но тем же создателем, что смена роли (ensurePartnerForRole):
    // одна форма записи, менеджеру команды своя карточка не заводится,
    // гонку двух запросов держит уникальный индекс (user_id, category).
    // До 03.12 здесь была своя вставка, мимо проверки менеджера и молча.
    //
    // Новая карточка не одобрена: на витрину она не выходит (publicPartnerSql),
    // туров до одобрения — не больше десяти (lib/operators/cabinet-quotas).
    const userResult = await query<{ role: string }>(
      `SELECT role FROM users WHERE id = $1`,
      [userId]
    );
    const role = userResult.rows[0]?.role;

    // Карточка оператора — только тому, чья роль в базе сейчас оператор.
    // Администратор, открывший кабинет, — не оператор: до 25.09 ему заводилась
    // карточка, и в каталоге появлялись «операторы» из сотрудников. Токен с
    // ролью оператора у человека, который уже сменил роль в другой вкладке,
    // карточки тоже не получает. Вызывающие отвечают на null «профиль не найден».
    if (role !== 'operator') return null;

    const created = await ensurePartnerForRole(userId, 'operator');
    if (created) {
      console.warn(
        `[operator-helpers] getOperatorPartnerId: карточка оператора ${created} заведена кабинетом, а не регистрацией или сменой роли`
      );
    }
    return created;
  } catch (error) {
    logCheckFailure('getOperatorPartnerId', error);
    return null;
  }
}

// Здесь больше нет getGuidePartnerId и getTransferPartnerId.
//
// Это были ТОЧНЫЕ копии живых функций из lib/auth/guide-helpers.ts и
// lib/auth/transfer-helpers.ts — сверено построчно, различался только
// комментарий у соседа. Зовут те, копии не звал никто, и стоило одной из трёх
// разойтись с остальными — расхождение проявилось бы как «прав нет» у того,
// у кого они есть. Удалены 22.08.2026 (перепись).

// getPartnerByUserId и ensurePartnerExists удалены 11.09 (#1803) вместе со
// своими единственными вызывающими — роутами /api/operator/profile и
// /api/operator/profile/settings, которые отвечали 500 на несуществующем
// operator_settings.id и не были подключены ни к одному экрану. Живой путь
// кабинета — /api/hub/operator/profile поверх getOperatorPartnerId;
// автосоздание профиля делает lib/auth/partner-profile.ts в транзакции
// регистрации (случай 24.08). Экспорт без вызывающего — лишнее слово export.

/**
 * Verify user owns a tour (through partner)
 */
export async function verifyTourOwnership(userId: string, tourId: string): Promise<boolean> {
  try {
    const result = await query(
      `SELECT t.id
       FROM operator_tours t
       JOIN partners p ON t.operator_id = p.id
       WHERE p.user_id = $1 AND t.id = $2 AND t.deleted_at IS NULL`,
      [userId, tourId]
    );
    
    return result.rows.length > 0;
  } catch (error) {
    logCheckFailure('verifyTourOwnership', error);
    return false;
  }
}

// verifyBookingOwnership удалён 13.10 (CRM 2г-2) вместе с единственным
// вызывающим — /api/operator/messages, который не мог сработать ни разу:
// бронь сверялась как operator_bookings.id (bigint), а переписка хранила её
// как client_communications.booking_id (uuid). Владение бронью кабинета —
// operatorOwnsBooking (lib/bookings/operator-owns.ts): свой кабинет или команды.

interface OperatorStats {
  totalTours: number;
  activeTours: number;
  totalBookings: number;
  totalRevenue: number;
  avgRating: number;
  totalReviews: number;
  completionRate: number;
}

// getOperatorStats убрана 22.08.2026 (перепись): читала кэш-таблицу
// operator_stats_cache и не звалась. Кабинет оператора считает свои цифры
// запросами по месту.
