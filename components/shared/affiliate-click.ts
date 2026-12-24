import { trackLeadEvent, LEAD_EVENTS } from '@/lib/analytics/lead-tracking';

/** Клик по партнёрской ссылке: цель аналитики и строка в affiliate_clicks. */
export function trackAffiliateClick(c: { partner: string; label: string; source: string; routeId?: string }): void {
  trackLeadEvent({ ...LEAD_EVENTS.CLICK_AFFILIATE_LINK, event_label: c.label, route_id: c.routeId });
  fetch('/api/analytics/affiliate-clicks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Ссылка открывается в новой вкладке; keepalive — чтобы запись дошла и с телефона.
    keepalive: true,
    body: JSON.stringify({
      partner: c.partner,
      source: c.source,
      subId: c.routeId,
      referrer: window.location.href.slice(0, 500),
    }),
  }).catch(() => { /* счётчик не должен мешать переходу */ });
}
