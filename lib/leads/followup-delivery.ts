/**
 * Исход отправки напоминания по заявке (cron /api/cron/followups).
 *
 * Разбор 11.12: пока MAX недоступен, sendPdAlert отправляет в Telegram
 * заглушку без ПД и честно отвечает delivered: false (ПД не доставлены). Cron
 * читал это как «не дошло» и оставлял напоминание в очереди — и каждые
 * 30 минут слал ту же заглушку снова. Заглушка — доставленный сигнал
 * «заявка ждёт ответа»; ПД остаются в кабинете. Три исхода, не два (§4.0):
 *  - sent   — ушло в MAX с ПД;
 *  - stub   — ушла заглушка в Telegram: напоминание закрыто, повтора нет;
 *  - failed — не ушло никуда: напоминание остаётся в очереди.
 */
import type { PdAlertResult } from '@/lib/notifications/pd-alert';

export type FollowupDeliveryOutcome = 'sent' | 'stub' | 'failed';

export function followupDeliveryOutcome(res: Pick<PdAlertResult, 'channel' | 'delivered'>): FollowupDeliveryOutcome {
  if (res.delivered) return 'sent';
  if (res.channel === 'telegram-stub') return 'stub';
  return 'failed';
}
