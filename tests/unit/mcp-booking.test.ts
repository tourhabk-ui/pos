/**
 * MCP-бронирование (Эволюция 3.0, п.4; план согласован владельцем 08.08:
 * «делай»).
 *
 * Витрина в мир агентов: внешний AI ищет туры, проверяет РЕАЛЬНУЮ занятость
 * и оставляет заявку на бронь. Границы согласованного плана:
 *   - занятость — только движок планера (fetchAvailabilityForTour), тот же
 *     расчёт, что у гейта брони; свой SQL — разойдётся и агент пообещает
 *     места, по которым бронь отклонят;
 *   - запись — ЗАЯВКА через общий createLead (скоринг, дедуп), не бронь и
 *     не оплата: никакого INSERT в operator_bookings (§7 — брони живут по
 *     правилам комиссий) и ничего из app/api/payments;
 *   - анонимный вход тормозится rate-limit по IP: чтение щедрое, запись
 *     жёсткая (заявка создаёт работу живому менеджеру).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOL_REGISTRY } from '@/lib/kuzmich/tool-schemas';
import { CALLABLE_MCP_TOOL_NAMES, PUBLIC_MCP_TOOL_NAMES, BOOKING_REQUEST_TOOL, MCP_SERVER_INFO, MCP_READ_PER_MINUTE } from '@/lib/mcp/public-tools';
import { CLIENT_WINDOW_MINUTES, CLIENT_MAX_PER_WINDOW } from '@/lib/mcp/write-guard';

const ROOT = process.cwd();
const ROUTE = readFileSync(join(ROOT, 'app/api/mcp/route.ts'), 'utf-8');
const AVAIL_TOOL = readFileSync(join(ROOT, 'lib/kuzmich/tour-availability-tool.ts'), 'utf-8');
const CORE = readFileSync(join(ROOT, 'lib/kuzmich/core.ts'), 'utf-8');

describe('п.4: занятость тура — инструмент одного мозга', () => {
  it('get_tour_availability в реестре Кузьмича и в диспетчере', () => {
    expect(TOOL_REGISTRY.get_tour_availability).toBeDefined();
    expect(TOOL_REGISTRY.get_tour_availability!.definition.function.parameters.required).toEqual(['tour']);
    expect(CORE).toMatch(/getTourAvailabilityForKuzmich/);
  });

  it('наружу в MCP инструмент виден автоматически (реестр — один список)', () => {
    expect(PUBLIC_MCP_TOOL_NAMES.has('get_tour_availability')).toBe(true);
  });

  it('занятость — только движок планера, без своего SQL по tour_availability', () => {
    expect(AVAIL_TOOL).toMatch(/fetchAvailabilityForTour/);
    expect(AVAIL_TOOL).not.toMatch(/FROM tour_availability/);
  });
});

describe('п.4: заявка на бронь — не бронь и не оплата', () => {
  it('create_booking_request скрыт из списка, исполняется и требует тур, дату, имя и телефон', () => {
    expect(PUBLIC_MCP_TOOL_NAMES.has('create_booking_request')).toBe(false);
    expect(CALLABLE_MCP_TOOL_NAMES.has('create_booking_request')).toBe(true);
    // consent добавлен policy v3 (07.09): анонимный приём чужого телефона без
    // явного согласия — приём ПД без основания. Список обязателен целиком,
    // чтобы выпадение согласия из схемы краснило сборку.
    expect([...BOOKING_REQUEST_TOOL.inputSchema.required]).toEqual(['tour', 'date', 'name', 'phone', 'consent']);
  });

  it('перед заявкой — реальная занятость; нет мест → отказ с ближайшими датами', () => {
    expect(ROUTE).toMatch(/fetchAvailabilityForTour\(String\(tour\.id\), date, date, cache\)/);
    expect(ROUTE).toMatch(/remaining < participants/);
    expect(ROUTE).toMatch(/заявка не создана/);
  });

  it('запись — только createLead: ни броней, ни платежей из MCP', () => {
    expect(ROUTE).toMatch(/createLead\(\{/);
    expect(ROUTE).not.toMatch(/INSERT INTO operator_bookings/i);
    // Единственный допустимый импорт из lib/payments — флаг «платформа принимает
    // оплату» (accepting.ts, 05.10): он только читается ради честной фразы про
    // оплату в ответе. Всё остальное (приёмники, книга, комиссия) — запрещено.
    expect(ROUTE).not.toMatch(/from '@\/lib\/payments\/(?!accepting')/);
    expect(ROUTE).not.toMatch(/from '@\/lib\/payments'/);
    expect(ROUTE).not.toMatch(/recordCommissionFromBooking/);
  });

  it('в ответе агенту прямо сказано, что это заявка, а не оплата', () => {
    expect(ROUTE).toMatch(/Это заявка, не оплата/);
  });
});

describe('п.4: rate-limit по IP', () => {
  it('чтение и запись тормозятся раздельно, запись жёстче', () => {
    // Числа живут константами (16.10): их же показывает /mcp, и страница не
    // может разойтись с сервером. Чтение — 30 в минуту.
    expect(MCP_READ_PER_MINUTE).toBe(30);
    expect(ROUTE).toMatch(/readLimiter = createRateLimiter\(\{ windowMs: 60_000, max: MCP_READ_PER_MINUTE \}\)/);
    // Окно записи — час (решение владельца 01.10: 5 заявок в час с адреса).
    expect(CLIENT_WINDOW_MINUTES * 60_000).toBe(3_600_000);
    expect(CLIENT_MAX_PER_WINDOW).toBe(5);
    expect(ROUTE).toMatch(/writeLimiter = createRateLimiter\(\{ windowMs: CLIENT_WINDOW_MINUTES \* 60_000, max: CLIENT_MAX_PER_WINDOW \}\)/);
    // С 17.09 состав пишущих задаёт аннотация `readOnlyHint: false` в
    // lib/mcp/public-tools.ts, а роут берёт готовое множество: свой список из
    // двух имён здесь разошёлся бы с подсказкой хосту. Что множество — ровно
    // две заявки, держит mcp-registry-publish.test.ts.
    expect(ROUTE).toMatch(/WRITE_TOOLS = /);
  });

  it('лимит проверяется ДО исполнения инструмента', () => {
    expect(ROUTE.indexOf('limiter.check')).toBeLessThan(ROUTE.indexOf('await executeTool(toolName'));
  });
});

describe('п.4: манифест не отстаёт', () => {
  it('версия сервера поднята и описание упоминает заявку на бронь', () => {
    expect(MCP_SERVER_INFO.version).not.toBe('2.1.0');
    expect(MCP_SERVER_INFO.description).toContain('create_trip_request');
  });
});
