/**
 * Новая заявка — лично оператору, которому она адресована (13.10).
 *
 * Что было: форма на странице оператора (vedarai.ru/<slug>, #2414) и виджет
 * на его сайте клали лид в ЕГО кабинет (lead.operator_id), а уведомление
 * уходило только в рабочий чат платформы. Оператор узнавал о заявке, когда
 * заходил в кабинет сам. Личная доставка оператору на платформе уже была —
 * у брони (notifyNewBooking: reachForPartner → sendPdAlert({ to })).
 *
 * Что держит сторож:
 *  - адрес берётся у ОПЕРАТОРА (`to`), без отката на рабочий чат: ПД туриста
 *    в чужой чат — не доставка (pd-alert, строгий режим);
 *  - ПД — только в тексте для MAX, в заглушке для Telegram их нет;
 *  - туроператору кнопка одна и это ссылка: кнопки лида рабочего чата
 *    (`lead_*`) бот принимает лишь оттуда; гиду со своими турами (29.10) —
 *    ещё «Связался» / «Договорились» / «Отказ» (`ld:`), их принимает его
 *    личный чат кабинета (tests/unit/guide-chat-lead-action.test.ts);
 *  - исходов четыре: доставлено / заглушка / нет канала / адрес не прочитался
 *    — «не смог» не выдаётся за «доставлено»;
 *  - рабочий чат видит, дошло ли до оператора лично и кого привязывать;
 *  - роут /api/leads зовёт личную доставку, а slug страницы оператора
 *    резолвится по публичности карточки, не только по включённому виджету.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { reachMock, pdMock, teamMock } = vi.hoisted(() => ({ reachMock: vi.fn(), pdMock: vi.fn(), teamMock: vi.fn() }));
vi.mock('@/lib/partners/reach', () => ({ reachForPartner: reachMock }));
// Копия команде кабинета (CRM 2г-4) — своим модулем со своим сторожем.
vi.mock('@/lib/operators/team-notify', () => ({ notifyTeam: teamMock }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: pdMock }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));

import { notifyPartnerNewLeadPersonally, notifyOperatorNewLead } from '@/lib/notifications/lead-notify';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

const LEAD = { operatorId: 'op-mestechko', leadId: 'lead-1', name: 'Анна', phone: '+79990000000', comment: 'Толбачик, двое' };
const BOUND = { maxChatId: '111', telegramChatId: '222', telegramSource: 'partner' as const, reachable: true };

type PdArgs = { text: string; stub: string; buttons?: Array<Record<string, string>>; to?: { maxChatId?: unknown; telegramChatId?: unknown } };
const lastPdArgs = () => pdMock.mock.calls[pdMock.mock.calls.length - 1][0] as PdArgs;

beforeEach(() => {
  reachMock.mockReset();
  pdMock.mockReset();
  pdMock.mockResolvedValue({ channel: 'max', delivered: true, reason: 'ok' });
  teamMock.mockReset();
  teamMock.mockResolvedValue({ state: 'sent', members: 0, delivered: 0, stubbed: 0 });
});

describe('notifyPartnerNewLeadPersonally — адрес оператора, ПД только в MAX', () => {
  it('привязанный оператор: ПД в его MAX, заглушка без ПД, кнопка — только ссылка в кабинет', async () => {
    reachMock.mockResolvedValue(BOUND);
    const outcome = await notifyPartnerNewLeadPersonally({ ...LEAD, origin: 'форма на вашей странице на Ведаре', sourceUrl: 'https://vedarai.ru/mestechko' });
    expect(outcome).toEqual({ state: 'delivered', channel: 'max' });
    expect(reachMock).toHaveBeenCalledWith('op-mestechko');
    expect(pdMock).toHaveBeenCalledTimes(1);
    const args = lastPdArgs();
    expect(args.to).toEqual({ maxChatId: '111', telegramChatId: '222' });
    expect(args.text).toContain('Анна');
    expect(args.text).toContain('+79990000000');
    expect(args.text).toContain('Толбачик');
    expect(args.stub).not.toContain('Анна');
    expect(args.stub).not.toContain('+79990000000');
    expect(args.stub).toContain('lead-1');
    expect(args.text).toContain('форма на вашей странице на Ведаре');
    expect(args.stub).toContain('https://vedarai.ru/mestechko');
    expect(args.buttons).toHaveLength(1);
    expect(args.buttons?.[0].url).toBe('https://vedarai.ru/hub/operator/leads/lead-1');
    expect(args.buttons?.some((b) => 'payload' in b)).toBe(false);
  });

  it('гид (28.10): кнопка ведёт в «Свои туры» — кабинет оператора его не пустит; продавцу своих туров над ней — кнопки ответа (29.10)', async () => {
    reachMock.mockResolvedValue({ ...BOUND, category: 'guide' });
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'delivered', channel: 'max' });
    expect(lastPdArgs().buttons).toEqual([{ text: 'Открыть заявку', url: 'https://vedarai.ru/hub/guide/own' }]);
    reachMock.mockResolvedValue({ ...BOUND, category: 'guide', sellsTours: true });
    await notifyPartnerNewLeadPersonally(LEAD);
    expect(lastPdArgs().buttons?.map((b) => b.payload ?? b.url)).toEqual([
      'ld:k:lead-1', 'ld:w:lead-1', 'ld:l:lead-1', 'https://vedarai.ru/hub/guide/own',
    ]);
    // Та же ссылка у копии команде.
    const [, msg] = teamMock.mock.calls[0] as [string, { buttons: Array<Record<string, string>> }];
    expect(msg.buttons).toEqual([{ text: 'Открыть заявку', url: 'https://vedarai.ru/hub/guide/own' }]);
  });

  it('«Ответить клиенту» (1350): переписка с клиентом в этом же чате — первой кнопкой, только в MAX; своей пробе — нет', async () => {
    const id = 'aaaaaaaa-1111-4222-8333-444444444444';
    reachMock.mockResolvedValue(BOUND);
    await notifyPartnerNewLeadPersonally({ ...LEAD, leadId: id });
    expect(lastPdArgs().buttons).toEqual([
      { text: 'Ответить клиенту', payload: `lq:o:${id}` },
      { text: 'Открыть заявку', url: `https://vedarai.ru/hub/operator/leads/${id}` },
    ]);
    expect(lastPdArgs().text).toContain('кнопка «Ответить клиенту»');
    expect(lastPdArgs().stub).not.toContain('Ответить клиенту');
    // Копия команде — ссылка, без действия и без подсказки про кнопку: отвечает тот, кто подключил чат кабинета.
    const [, msg] = teamMock.mock.calls[0] as [string, { text: string; buttons: Array<Record<string, string>> }];
    expect(msg.buttons.some((b) => 'payload' in b)).toBe(false);
    expect(msg.text).not.toContain('Ответить клиенту');
    await notifyPartnerNewLeadPersonally({ ...LEAD, leadId: id, chat: false });
    expect(lastPdArgs().buttons).toEqual([{ text: 'Открыть заявку', url: `https://vedarai.ru/hub/operator/leads/${id}` }]);
    expect(lastPdArgs().text).not.toContain('Ответить клиенту');
  });

  it('адрес не прочитался — категория неизвестна: ссылка прежняя, в кабинет оператора', async () => {
    reachMock.mockResolvedValue(null);
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'unknown' });
    const [, msg] = teamMock.mock.calls[0] as [string, { buttons: Array<Record<string, string>> }];
    expect(msg.buttons).toEqual([{ text: 'Открыть заявку', url: 'https://vedarai.ru/hub/operator/leads/lead-1' }]);
  });

  it('оператор не привязан → no_channel, кабинету ничего не шлётся; команде — тот же текст своим адресом', async () => {
    reachMock.mockResolvedValue({ maxChatId: null, telegramChatId: null, telegramSource: null, reachable: false });
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'no_channel' });
    expect(pdMock).not.toHaveBeenCalled();
    // Заявка доходит до менеджеров, даже если у кабинета канала нет (2г-4).
    expect(teamMock).toHaveBeenCalledTimes(1);
    const [partnerId, msg] = teamMock.mock.calls[0] as [string, { text: string; stub: string; buttons: Array<Record<string, string>> }];
    expect(partnerId).toBe('op-mestechko');
    expect(msg.text).toContain('+79990000000');
    expect(msg.stub).not.toContain('+79990000000');
    expect(msg.buttons.every((b) => 'url' in b && !('payload' in b))).toBe(true);
  });

  it('адрес не прочитался → unknown, а не «адреса нет»', async () => {
    reachMock.mockResolvedValue(null);
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'unknown' });
    expect(pdMock).not.toHaveBeenCalled();
  });

  it('заглушка и отказ — не доставка', async () => {
    reachMock.mockResolvedValue(BOUND);
    pdMock.mockResolvedValueOnce({ channel: 'telegram-stub', delivered: false, reason: 'у получателя нет max_chat_id' });
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'stub', channel: 'telegram-stub' });
    pdMock.mockResolvedValueOnce({ channel: 'none', delivered: false, reason: 'MAX ответил 500' });
    expect(await notifyPartnerNewLeadPersonally(LEAD)).toEqual({ state: 'failed', channel: 'none', reason: 'MAX ответил 500' });
  });
});

describe('рабочий чат платформы видит исход личной доставки', () => {
  it('не привязан → строка о привязке в тексте и в заглушке; адрес рабочего чата — по умолчанию', async () => {
    await notifyOperatorNewLead({ leadId: 'lead-1', name: 'Анна', phone: '+79990000000', forPartner: { name: 'Местечко Камчатка', outcome: { state: 'no_channel' } } });
    const args = lastPdArgs();
    expect(args.to).toBeUndefined();
    for (const body of [args.text, args.stub]) {
      expect(body).toContain('Оператор «Местечко Камчатка» не привязан');
      expect(body).toContain('Привязать мессенджер');
    }
    expect(args.stub).not.toContain('+79990000000');
  });

  it('доставлено лично → так и написано; без forPartner строки нет', async () => {
    await notifyOperatorNewLead({ leadId: 'lead-1', name: 'Анна', phone: '+79990000000', forPartner: { name: 'Местечко Камчатка', outcome: { state: 'delivered', channel: 'max' } } });
    expect(lastPdArgs().text).toContain('Оператор «Местечко Камчатка»: доставлено лично в MAX');
    await notifyOperatorNewLead({ leadId: 'lead-2', name: 'Анна', phone: '+79990000000' });
    expect(lastPdArgs().text).not.toContain('Оператор «');
  });
});

describe('роут /api/leads — по исходнику', () => {
  const ROUTE = read('app/api/leads/route.ts');
  const NOTIFY = read('lib/notifications/lead-notify.ts');

  it('заявка с оператором: лично ему — только после подтверждения контакта (1551), рабочему чату — сразу с пометкой', () => {
    expect(ROUTE).not.toMatch(/notifyPartnerNewLeadPersonally\(\{/);
    expect(ROUTE).toMatch(/contact_verify: session\.messenger \?\? 'required'/);
    expect(ROUTE).toMatch(/awaitingContact: !session\.messenger/);
    const SVC = read('lib/leads/contact-verify-service.ts');
    expect(SVC).toMatch(/notifyPartnerNewLeadPersonally\(\{/);
    expect(SVC).toMatch(/recordPartnerDelivery\(lead\.id, lead\.operator_id, outcome\)/);
  });

  it('slug со страницы оператора резолвится по публичности карточки, не только по виджету', () => {
    expect(ROUTE).toMatch(/FROM partners WHERE slug = \$1 AND \(widget_enabled = true OR is_public = true\)/);
  });

  it('личное уведомление — по адресу оператора: кнопки лида рабочего чата (lead_*) в его личный чат не идут', () => {
    const fn = NOTIFY.slice(NOTIFY.indexOf('export async function notifyPartnerNewLeadPersonally'));
    expect(fn).toMatch(/to: \{ maxChatId: reach\.maxChatId, telegramChatId: reach\.telegramChatId \}/);
    expect(fn).not.toMatch(/lead_(ai|send|contacted|qualified|converted|lost):/);
    expect(fn).toMatch(/reachForPartner\(params\.operatorId\)/);
  });

  it('отказ уведомлений не глушится пустым catch', () => {
    const block = ROUTE.slice(ROUTE.indexOf('const verify = await issueLeadContactVerify'), ROUTE.indexOf('void autoProcessLead'));
    expect(block).not.toMatch(/catch\(\(\) => undefined\)/);
    expect(block).toMatch(/console\.error/);
  });
});
