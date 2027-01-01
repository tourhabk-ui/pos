/**
 * Маяк воронки (Эволюция 3.0, п.5; шаги — стратегия 14.08). Шлёт
 * ВЗАИМОДЕЙСТВИЕ в POST /api/funnel и НИКОГДА не мешает странице: ошибка
 * уходит в лог с именем шага, ответ не ждётся. sendBeacon переживает уход со страницы;
 * fallback — fetch с keepalive.
 *
 * Имена шагов — из единого словаря lib/funnel/steps.ts (там же их смысл).
 * Просмотры страниц маяком НЕ шлём: их уже пишет собственная метрика
 * (PageViewTracker → page_views), объектив scanFunnel читает её —
 * владелец 08.08: «у нас была настроена своя метрика».
 */

import type { FunnelStep } from '@/lib/funnel/steps';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { ContactChannel } from '@/lib/funnel/contact-channel';

export type { FunnelStep };

/** `channel` — только у `partner_contact`: чем связались, без номера и ссылки. */
export function funnelBeacon(step: Exclude<FunnelStep, 'partner_contact'>, entityId?: string): void;
export function funnelBeacon(step: 'partner_contact', entityId: string, channel: ContactChannel): void;
export function funnelBeacon(step: FunnelStep, entityId?: string, channel?: ContactChannel): void {
  try {
    const body = JSON.stringify({ step, entity_id: entityId ?? null, ...(channel ? { source: channel } : {}) });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      // false — очередь браузера переполнена: событие он не взял, пробуем обычный запрос.
      if (navigator.sendBeacon('/api/funnel', new Blob([body], { type: 'application/json' })) !== false) return;
    }
    void fetch('/api/funnel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch((err: unknown) => { logSwallowedFailure('funnel', `маяк ${step}`, err); });
  } catch (err) {
    // Маяк не ломает страницу, но отказ называется именем шага (§4.0).
    logSwallowedFailure('funnel', `маяк ${step}`, err);
  }
}
