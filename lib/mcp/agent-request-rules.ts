/**
 * lib/mcp/agent-request-rules.ts — три правила заявки для внешнего агента (#2968).
 *
 * Агенты-браузеры оставляют заявку формой тура, остальные — через MCP со
 * страницей `/confirm`. Прямой вызов адреса брони агенту больше не
 * предлагается (пункт 0.1 плана броней, docs/BOOKING_SYSTEM_PLAN.md): бронь,
 * присланную так, автомат не подтверждает. Что агенты говорят человеку после
 * заявки, решают правила, а правила читают из /llms.txt. До 03.11 они были
 * рассыпаны по абзацам: «не бронь» стояло в одном, согласие — в другом,
 * кто продавец — в шапке файла. Здесь — одним списком, на двух языках.
 *
 * Модуль чистый (без базы): /llms.txt собирается и без неё.
 */
import { paymentRule, paymentRuleEn } from '@/lib/mcp/payment-rule';

export function agentRequestRulesRu(acceptsPayments: boolean): string {
  return [
    'Три правила для агента:',
    '1. **Заявка — не бронь.** Даты, места и цену подтверждает человек — оператор тура; мгновенного бронирования нет. Ответ «заявка создана» значит «оператор её получил», а не «место закреплено».',
    '2. **Согласие на обработку персональных данных даёт сам человек.** Агент не ставит его за человека: галочку в форме — только после явного согласия туриста; на странице `/confirm` галочку ставит сам человек.',
    `3. **Ведар не продавец.** Тур продаёт и проводит оператор под своим именем. ${paymentRule(acceptsPayments)}`,
    'Есть ли заявка, видно по странице, а не по вызову. Форма тура после отправки открывает страницу заявки с её номером; если форма показала отказ словами — **заявка не создана**. Через MCP вызов заявку не отправляет: она появится, только когда человек сам нажмёт «Отправить» на странице `/confirm`. Пока этого не было, человеку не говорят, что заявка есть.',
  ].join('\n');
}

export function agentRequestRulesEn(acceptsPayments: boolean): string {
  return [
    'Three rules for agents: (1) a request is not a booking — a human (the tour operator) confirms dates, seats and price; there is no instant booking;',
    '(2) consent to personal-data processing is given by the person, never by the agent — tick the consent box on the form only after the tourist explicitly agreed; on the `/confirm` page the person ticks it themselves;',
    `(3) Vedar is not the seller — the operator sells and runs the tour under its own name. ${paymentRuleEn(acceptsPayments)}`,
    'Whether a request exists is shown by the page, not by the call: after sending, the tour form opens the request page with its number; if the form shows a refusal in words, no request was created. Via MCP the call does not send the request: it exists only after the person presses Send on the `/confirm` page themselves. Until then, do not tell the person a request exists.',
  ].join(' ');
}
