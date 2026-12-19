// @vitest-environment node
/**
 * /llms.txt называет агенту три правила заявки прямо (#2968, 03.11):
 * заявка — не бронь; согласие на ПД даёт сам человек; Ведар не продавец.
 * И как понять исход: по странице заявки, а не по вызову (форма открывает
 * страницу заявки, MCP — ссылку на `/confirm`). Прямой вызов адреса брони
 * агенту не предлагается с пункта 0.1 плана броней (docs/BOOKING_SYSTEM_PLAN.md).
 * Судит вызов роута /llms.txt (база подложена пустой).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { GET } from '@/app/llms-full.txt/route';
import { agentRequestRulesRu, agentRequestRulesEn } from '@/lib/mcp/agent-request-rules';
import { paymentRule } from '@/lib/mcp/payment-rule';

describe('/llms.txt: три правила заявки для агента', () => {
  it('правила по-русски стоят в разделе «Как ИИ-агенту оставить заявку без MCP», английские — в сводке', async () => {
    const text = await (await GET()).text();
    const section = text.split('## Как ИИ-агенту оставить заявку без MCP')[1]?.split('\n## ')[0] ?? '';
    expect(section).toContain(agentRequestRulesRu(false));
    expect(text).toContain(agentRequestRulesEn(false));
  });
  it.each([false, true])('слова правил при выключателе оплаты %s', (accepts) => {
    const ru = agentRequestRulesRu(accepts);
    expect(ru).toMatch(/Заявка — не бронь/);
    expect(ru).toMatch(/Согласие на обработку персональных данных даёт сам человек/);
    expect(ru).toMatch(/Агент не ставит его за человека/);
    expect(ru).toMatch(/Ведар не продавец/);
    expect(ru).toContain(paymentRule(accepts));
    expect(ru).toMatch(/отказ словами — \*\*заявка не создана\*\*/);
    expect(ru).toMatch(/нажмёт «Отправить» на странице `\/confirm`/);
    const en = agentRequestRulesEn(accepts);
    expect(en).toMatch(/not a booking/);
    expect(en).toMatch(/never by the agent/);
    expect(en).toMatch(/Vedar is not the seller/);
    expect(en).toMatch(/no request was created/);
    expect(en).toMatch(/presses Send on the `\/confirm` page themselves/);
  });
});

describe('/llms.txt и /llms-en.txt: вызов заявки не отправляет её — ссылка на /confirm (16.11)', () => {
  it('русский файл в разделе MCP и английский файл говорят порядок /confirm', async () => {
    const { agentSendRuleRu, agentSendRuleEn } = await import('@/lib/mcp/human-confirmation');
    const { llmsEnFile } = await import('@/lib/mcp/en-layer');
    const ru = await (await GET()).text();
    expect(ru).toContain(agentSendRuleRu('https://vedarai.ru'));
    expect(agentSendRuleRu('https://vedarai.ru')).toMatch(/НЕ отправляет.*https:\/\/vedarai\.ru\/confirm.*сам нажимает «Отправить»/s);
    const en = llmsEnFile('https://vedarai.ru', false);
    expect(en).toContain(agentSendRuleEn('https://vedarai.ru'));
    expect(agentSendRuleEn('https://vedarai.ru')).toMatch(/does NOT send.*https:\/\/vedarai\.ru\/confirm.*themselves/s);
    // Прежняя строка велела сказать «Request created» сразу после вызова.
    expect(en).not.toMatch(/After a successful request, tell the person: "Request created/);
  });

  it('исключений нет: прокат с 17.11 идёт тем же путём /confirm', async () => {
    const { agentSendRuleRu, agentSendRuleEn } = await import('@/lib/mcp/human-confirmation');
    expect(agentSendRuleRu('https://vedarai.ru')).not.toMatch(/Исключение|create_car_rental_request|код/);
    expect(agentSendRuleEn('https://vedarai.ru')).not.toMatch(/exception|create_car_rental_request|code/i);
  });
});

// Пункт 0.1 плана броней (ответ владельца 06.12 на вопрос 5): агенту больше
// не предлагается прямой вызов адреса брони. Бронь, присланная так, автомат
// не подтверждает; дверь при этом открыта — её закрывает вариант 2 вопроса 5,
// он не выбран. Судится то, что агент читает: собранные файлы и правила.
describe('агенту не предлагается прямой вызов адреса брони (пункт 0.1)', () => {
  const DIRECT = /\/api\/hub\/bookings\/create|pd_consent/;

  it('собранные /llms.txt, /llms-en.txt и /llms-zh.txt не называют адрес и поле согласия запроса', async () => {
    const { llmsEnFile } = await import('@/lib/mcp/en-layer');
    const { llmsZhFile } = await import('@/lib/mcp/zh-layer');
    const ru = await (await GET()).text();
    expect(ru).toContain('## Как ИИ-агенту оставить заявку без MCP');
    expect(ru).not.toMatch(DIRECT);
    for (const accepts of [false, true]) {
      expect(llmsEnFile('https://vedarai.ru', accepts), `en ${accepts}`).not.toMatch(DIRECT);
    }
    for (const accepts of [false, true]) {
      expect(llmsZhFile('https://vedarai.ru', accepts), `zh ${accepts}`).not.toMatch(DIRECT);
    }
  });

  it.each([false, true])('правила на двух языках при выключателе оплаты %s — без адреса брони', (accepts) => {
    expect(agentRequestRulesRu(accepts)).not.toMatch(DIRECT);
    expect(agentRequestRulesEn(accepts)).not.toMatch(DIRECT);
  });

  // Согласие на обоих путях агента ставится до отправки: галочка формы или
  // галочка на /confirm. Отдельного шага «подтвердить на странице статуса»
  // у этих заявок нет — правило его не обещает (ревью пункта 0.1).
  it.each([false, true])('согласие на двух языках — галочка формы и /confirm, без шага на странице статуса (%s)', (accepts) => {
    const ru = agentRequestRulesRu(accepts);
    const en = agentRequestRulesEn(accepts);
    expect(ru).not.toMatch(/странице статуса/);
    expect(en).not.toMatch(/status page/i);
    expect(ru).toMatch(/на странице `\/confirm` галочку ставит сам человек/);
    expect(en).toMatch(/on the `\/confirm` page the person ticks it themselves/);
  });

  it('путь, который остаётся агенту, назван: форма тура по ссылке и MCP со страницей /confirm', async () => {
    const ru = await (await GET()).text();
    const section = ru.split('## Как ИИ-агенту оставить заявку без MCP')[1]?.split('\n## ')[0] ?? '';
    expect(section).toMatch(/\/catalog\/tours\/<slug>\?date=ГГГГ-ММ-ДД&guests=N#booking/);
    expect(section).toMatch(/`\/confirm`/);
  });
});
