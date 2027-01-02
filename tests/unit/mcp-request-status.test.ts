// @vitest-environment node
/**
 * get_request_status — состояние заявки для агента по ключу (ступень 1
 * агентного контура #2371, 12.10; миграция 1220).
 *
 * Держит: инструмент в публичном реестре с английским слоем и подсказкой
 * «читает»; ключ выдаётся на каждый вызов пишущего инструмента и в базу
 * уходит только его хеш (срок — без конкатенации интервала); словарь
 * состояний закрытый и одинаковый у лида и запроса мест; в ответе нет ни
 * имени, ни телефона, ни номера лида, ни ссылки на бронь; чужой ключ — отказ
 * по входу с объяснением, база не ответила — исключение, не «ждёт оператора»
 * (§4.0); роут выдаёт ключ во всех ответах пишущих инструментов и
 * диспетчеризует инструмент сам.
 *
 * Заявка на жильё (14.10, миграция 1238): ключ смотрит в строку
 * stay_requests; состояние — кому она доставлена (`delivered`), а не «ждёт
 * ответа», которого платформа не увидит; согласие человек подтверждает
 * текстом «владельцу жилья», заявки на машину — «перевозчику».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import {
  GET_REQUEST_STATUS_TOOL, REQUEST_STATUS_TOOL_NAME, issueRequestKey, keyLine, readRequestStatus, runRequestStatusTool,
  leadState, seatState, stayDelivery, stayState, REQUEST_KEY_TTL_DAYS, REQUEST_STATUS_SQL,
  consentBy, confirmConsent, CONFIRM_CONSENT_SQL, AGENT_CONSENT_SOURCE, HUMAN_CONSENT_SOURCE, requestStatusPageUrl, REQUEST_STATUS_PAGE_PATH,
  consentPurposeForTool, consentWordingOf, readConsentPurpose, CONSENT_PURPOSE_SQL,
  bookingState, buildRequestView, catalogTourOf, REQUEST_STATUS_BY_KEY_IDS_SQL, shownAnswerRef, type StatusRow,
} from '@/lib/mcp/request-status';
import { BOOKING_STATUSES, LEAD_STATUSES, UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { REQUEST_STATES, REQUEST_KINDS, REQUEST_KEY_MIN_CHARS, CONSENT_PURPOSES, ADDRESSEE_WORDS, ANSWER_RELAY_RULE, ANSWER_RELAY_RULE_EN } from '@/lib/mcp/request-status-schema';
import { NOTICE_ANSWERS } from '@/lib/requests/chat-answer';
import { LISTED_REQUEST_TOOL_NAMES,
  PUBLIC_MCP_TOOLS, TOOL_ANNOTATIONS, TOOL_ENGLISH, PARAM_ENGLISH, WRITE_TOOL_NAMES,
  CREATE_LEAD_TOOL, BOOKING_REQUEST_TOOL, STAY_REQUEST_TOOL, REQUEST_CHARTER_TOOL,
} from '@/lib/mcp/public-tools';
import { consentWording } from '@/lib/legal/pd-consent';
import { getPublicBaseUrl } from '@/lib/config';
import { McpUserError } from '@/lib/mcp/jsonrpc';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const ROUTE = read('app/api/mcp/route.ts');
const KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

beforeEach(() => { query.mockReset(); });

describe('объявление', () => {
  it('в публичном реестре, читает, с английским слоем и подсказкой параметра', () => {
    const tool = PUBLIC_MCP_TOOLS.find((t) => t.name === REQUEST_STATUS_TOOL_NAME);
    expect(tool).toBeDefined();
    expect(tool!.annotations?.readOnlyHint).toBe(true);
    expect(TOOL_ANNOTATIONS[REQUEST_STATUS_TOOL_NAME]?.readOnlyHint).toBe(true);
    expect(WRITE_TOOL_NAMES.has(REQUEST_STATUS_TOOL_NAME)).toBe(false);
    // «No personal data» было бы неправдой с 13.11: partner_messages несёт слова
    // адресата как есть. Обещание точное — имени и телефона человека нет.
    expect(TOOL_ENGLISH[REQUEST_STATUS_TOOL_NAME]?.lead).toMatch(/No client name or phone\.$/);
    expect(TOOL_ENGLISH[REQUEST_STATUS_TOOL_NAME]?.lead).not.toMatch(/No personal data/);
    expect(PARAM_ENGLISH[REQUEST_STATUS_TOOL_NAME]?.key?.lead).toMatch(/key/i);
    expect(GET_REQUEST_STATUS_TOOL.inputSchema.required).toEqual(['key']);
    expect(GET_REQUEST_STATUS_TOOL.outputSchema.properties.state.enum).toEqual([...REQUEST_STATES]);
  });

  it('описание называет заявку и срок ключа — иначе агент не знает, откуда ключ', () => {
    // Судится то, что видит агент: описание наружу — английская фраза и
    // правила (withAnnotations, с 26.11). Описание обязано помещаться в 1024
    // знака моста вместе с правилом доставки ответа (vedar-mcp-bridge.test.ts).
    const published = PUBLIC_MCP_TOOLS.find((t) => t.name === REQUEST_STATUS_TOOL_NAME)?.description ?? '';
    for (const w of LISTED_REQUEST_TOOL_NAMES) {
      expect(published, w).toContain(w);
      expect(TOOL_ENGLISH[REQUEST_STATUS_TOOL_NAME]?.lead).toContain(w);
    }
    expect(LISTED_REQUEST_TOOL_NAMES).toEqual(['create_trip_request']);
    expect(GET_REQUEST_STATUS_TOOL.description).toContain(`${REQUEST_KEY_TTL_DAYS} дней`);
    expect(GET_REQUEST_STATUS_TOOL.outputSchema.properties.kind.enum).toEqual([...REQUEST_KINDS]);
  });
});

describe('выдача ключа', () => {
  it('в базу — хеш, не ключ; срок — умножением интервала, не конкатенацией; ключ достаточно длинный', async () => {
    query.mockResolvedValue({ rows: [] });
    const key = await issueRequestKey({ leadId: '11111111-1111-1111-1111-111111111111' }, 'create_lead');
    expect(key).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(key!.length).toBeGreaterThanOrEqual(REQUEST_KEY_MIN_CHARS);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('INSERT INTO agent_request_keys');
    expect(sql).toContain("INTERVAL '1 day'");
    expect(sql).not.toMatch(/\|\|/);
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[0]).not.toBe(key);
    // Переписку (1350) ключ открывает, только когда дверь это сказала явно.
    expect(params).toEqual([params[0], '11111111-1111-1111-1111-111111111111', null, null, 'create_lead', REQUEST_KEY_TTL_DAYS, false]);
  });

  it('ключ новой заявки открывает переписку только по слову двери (opensChat)', async () => {
    query.mockResolvedValue({ rows: [] });
    await issueRequestKey({ leadId: '11111111-1111-1111-1111-111111111111' }, 'request_charter', { opensChat: true });
    await issueRequestKey({ leadId: '11111111-1111-1111-1111-111111111111' }, 'request_charter', { opensChat: false });
    await issueRequestKey({ leadId: '11111111-1111-1111-1111-111111111111' }, 'request_charter');
    expect(query.mock.calls.map((c) => (c[1] as unknown[]).at(-1))).toEqual([true, false, false]);
  });

  it('заявка на жильё — третья цель ключа: в колонку stay_request_id, остальные цели пусты', async () => {
    query.mockResolvedValue({ rows: [] });
    const key = await issueRequestKey({ stayRequestId: '33333333-3333-3333-3333-333333333333' }, STAY_REQUEST_TOOL.name);
    expect(key).not.toBeNull();
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('stay_request_id');
    expect(params.slice(1)).toEqual([null, null, '33333333-3333-3333-3333-333333333333', 'create_stay_request', REQUEST_KEY_TTL_DAYS, false]);
  });

  it('база отказала — null и SQLSTATE в логе, заявка не страдает', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('relation missing'), { code: '42P01' }));
    expect(await issueRequestKey({ seatRequestId: '22222222-2222-2222-2222-222222222222' }, 'create_booking_request')).toBeNull();
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('ключ не выдан'), 'create_booking_request', expect.stringContaining('42P01'), expect.any(String));
    spy.mockRestore();
  });

  it('хвост ответа: с ключом — как спросить статус, без ключа — что ключа нет', () => {
    expect(keyLine(KEY)).toContain(KEY);
    expect(keyLine(KEY)).toContain('get_request_status');
    // Ссылка человеку — та же страница, что в page ответа; ключ во фрагменте, не в пути.
    expect(keyLine(KEY)).toContain(`${REQUEST_STATUS_PAGE_PATH}#${KEY}`);
    expect(keyLine(KEY)).toContain(requestStatusPageUrl(KEY));
    expect(keyLine(null)).toMatch(/не выдан/);
    expect(keyLine(null)).not.toContain('get_request_status');
    expect(keyLine(null)).not.toContain(REQUEST_STATUS_PAGE_PATH);
  });

  it('хвост заявки на жильё не обещает ответа, которого платформа не увидит', () => {
    const line = keyLine(KEY, 'stay');
    expect(line).toContain(KEY);
    expect(line).toContain(requestStatusPageUrl(KEY));
    expect(line).toContain('владельцу жилья');
    // Слова владельца из переписки агент получит (13.11) — хвост называет поле,
    // а не говорит прежнее «текст не отдаёт».
    expect(line).toMatch(/его слова get_request_status отдаёт в partner_messages/);
    expect(line).not.toMatch(/не отдаёт/);
    expect(keyLine(KEY, 'request', true)).toMatch(/что адресат ответил в переписке \(partner_messages/);
    expect(keyLine(KEY, 'request', true)).not.toMatch(/не отдаёт/);
    // Ключ без переписки её и не обещает.
    expect(keyLine(KEY)).not.toMatch(/partner_messages|переписк/);
    expect(line).not.toMatch(/ответил ли оператор|видит ответ оператора/);
    expect(keyLine(null, 'stay')).toMatch(/не выдан/);
    expect(keyLine(null, 'stay')).not.toMatch(/звонку оператора/);
  });
});

describe('чтение состояния', () => {
  it('кривой ключ — отказ по входу без запроса к базе', async () => {
    await expect(readRequestStatus('short')).rejects.toBeInstanceOf(McpUserError);
    await expect(readRequestStatus('a'.repeat(200))).rejects.toBeInstanceOf(McpUserError);
    await expect(readRequestStatus(undefined)).rejects.toBeInstanceOf(McpUserError);
    expect(query).not.toHaveBeenCalled();
  });

  it('ключ не найден или истёк — отказ с объяснением; запрос отмечает прочтение только живых ключей', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(readRequestStatus(KEY)).rejects.toThrow(/не найден или истёк/);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('expires_at > NOW()');
    expect(sql).toContain('read_count = read_count + 1');
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('лид: new → ждёт оператора; бронь по лиду важнее статуса лида', async () => {
    query.mockResolvedValue({ rows: [{
      tool_name: 'create_booking_request', lead_id: 'L', seat_request_id: null,
      lead_status: 'new', route_title: 'Сплав по реке Быстрая',
      booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
      seat_status: null, deadline_at: null, answered_at: null, seat_date: null, seat_participants: null, alt_date: null, failure_kind: null, seat_tour: null,
    }] });
    const v = await readRequestStatus(KEY);
    expect(v).toMatchObject({ state: 'awaiting_operator', kind: 'lead', tour: 'Сплав по реке Быстрая', date: null });
    expect(leadState('new', 'confirmed')).toBe('confirmed');
    expect(leadState('lost', null)).toBe('declined');
    expect(leadState('converted', null)).toBe('confirmed');
    expect(leadState('new', 'cancelled')).toBe('cancelled');
    expect(leadState('weird', null)).toBe('unknown');
  });

  it('запрос мест: pending → ждёт с дедлайном; просроченный pending → нет ответа; other_date несёт дату', async () => {
    const future = new Date(Date.now() + 3_600_000);
    query.mockResolvedValue({ rows: [{
      tool_name: 'create_booking_request', lead_id: null, seat_request_id: 'S',
      lead_status: null, route_title: null, booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
      seat_status: 'pending', deadline_at: future, answered_at: null, seat_date: '2027-07-15', seat_participants: 2, alt_date: null, failure_kind: null, seat_tour: 'Вулкан Горелый',
    }] });
    const v = await readRequestStatus(KEY);
    expect(v).toMatchObject({ state: 'awaiting_operator', kind: 'seat_request', tour: 'Вулкан Горелый', date: '2027-07-15', participants: 2, deadline: future.toISOString() });

    query.mockResolvedValue({ rows: [{
      tool_name: 'create_booking_request', lead_id: null, seat_request_id: 'S',
      lead_status: null, route_title: null, booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
      seat_status: 'pending', deadline_at: new Date(Date.now() - 3_600_000), answered_at: null, seat_date: '2027-07-15', seat_participants: 2, alt_date: null, failure_kind: null, seat_tour: 'Вулкан Горелый',
    }] });
    expect((await readRequestStatus(KEY)).state).toBe('no_answer');
    expect(seatState('other_date')).toBe('other_date');
    expect(seatState('failed')).toBe('failed');
  });

  it('в ответе нет ПД: ни имени, ни телефона, ни номера лида, ни ссылки на бронь — SQL их не выбирает', async () => {
    expect(REQUEST_STATUS_SQL).not.toMatch(/\bl\.(name|phone|comment)\b/);
    expect(REQUEST_STATUS_SQL).not.toMatch(/tourist_(name|phone|email)|access_token|status_token/);
    query.mockResolvedValue({ rows: [{
      tool_name: 'create_lead', lead_id: 'L', seat_request_id: null, lead_status: 'contacted', route_title: null,
      booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
      seat_status: null, deadline_at: null, answered_at: null, seat_date: null, seat_participants: null, alt_date: null, failure_kind: null, seat_tour: null,
    }] });
    const text = await runRequestStatusTool({ key: KEY });
    const obj = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(obj).sort()).toEqual([
      'accommodation', 'accommodation_url', 'alt_date', 'check_out', 'consent', 'consent_purpose', 'consent_wording', 'date', 'deadline',
      'human', 'kind', 'max_link', 'next', 'notify', 'other_offers', 'other_stays', 'page', 'participants', 'partner_last_reply_at', 'partner_messages', 'partner_replies', 'requested_date', 'state', 'tour',
    ]);
    // Вид не из отказа туроператора — о других компаниях речи нет (4а).
    expect(obj.other_offers).toBeNull();
    // Переписки по этому ключу нет — и слов адресата нет (13.11).
    expect(obj.partner_messages).toBeNull();
    // Подписки на уведомления не заводилось — null, а не выдуманная (1348).
    expect(obj.notify).toBeNull();
    // Каждое поле ответа объявлено в схеме — агент не получает необъявленного.
    expect(Object.keys(obj).sort()).toEqual(Object.keys(GET_REQUEST_STATUS_TOOL.outputSchema.properties).sort());
    expect(obj.page).toBe(requestStatusPageUrl(KEY));
    expect(obj.state).toBe('operator_contacted');
    expect(text).not.toMatch(/\+7|@|lead_id|"L"/);
  });

  it('заявке на жильё SQL не берёт ни имени гостя, ни телефона, ни комментария', () => {
    expect(REQUEST_STATUS_SQL).not.toMatch(/\bs\.(guest_name|guest_phone|comment|pd_consent_ip)\b/);
    expect(REQUEST_STATUS_SQL).not.toMatch(/\ba\.(contact_phone|contact_email)\b/);
    // Переписка (1349): вид заявки берёт только число и время сообщений
    // владельца. Слова адресата агенту читает отдельный запрос
    // (lib/mcp/partner-messages) — сверка уведомлений, «Моя поездка» и очередь
    // менеджера, которые читают тем же SQL, текста не получают.
    expect(REQUEST_STATUS_SQL).not.toMatch(/\bbody\b/);
  });

  it('база не ответила — исключение с SQLSTATE в логе, не «ждёт оператора»', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('boom'), { code: '57P01' }));
    await expect(readRequestStatus(KEY)).rejects.not.toBeInstanceOf(McpUserError);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('статус не прочитан'), expect.stringContaining('57P01'), expect.any(String));
    spy.mockRestore();
  });
});

const STAY_ROW = {
  tool_name: 'create_stay_request', lead_id: null, seat_request_id: null, stay_request_id: 'SR',
  lead_status: null, route_title: null, booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
  seat_status: null, deadline_at: null, answered_at: null, seat_date: null, seat_participants: null, alt_date: null, failure_kind: null, seat_tour: null,
  stay_accommodation_id: '3b2551c7-ed5c-47c8-bb93-41ca6a278c1e', stay_name: 'Кутха',
  stay_check_in: '2027-07-10', stay_check_out: '2027-07-12', stay_guests: 9,
  stay_owner_channel: 'max', stay_platform_channel: 'max', stay_delivery_recorded_at: new Date('2027-07-01T03:00:00Z'),
  stay_consent_at: new Date('2027-07-01T03:00:00Z'), stay_consent_source: 'mcp',
};

describe('заявка на жильё (14.10, миграция 1238)', () => {
  it('доставка — только MAX; пустое время записи — «не записано», а не «не дошло»', () => {
    expect(stayDelivery('max', 'max', new Date())).toBe('owner');
    expect(stayDelivery('no_address', 'max', new Date())).toBe('platform');
    // Заглушка в Telegram идёт без телефона: перезвонить по ней нельзя.
    expect(stayDelivery('telegram-stub', 'telegram-stub', new Date())).toBe('none');
    expect(stayDelivery('none', 'none', new Date())).toBe('none');
    expect(stayDelivery(null, null, null)).toBe('not_recorded');
    expect(stayState('owner')).toBe('delivered');
    expect(stayState('platform')).toBe('delivered');
    expect(stayState('none')).toBe('failed');
    expect(stayState('not_recorded')).toBe('unknown');
  });

  it('передана владельцу: объект, даты, гости, карточка; согласие агента и род «владельцу жилья»', async () => {
    query.mockResolvedValue({ rows: [{ ...STAY_ROW }] });
    const v = await readRequestStatus(KEY);
    expect(v).toMatchObject({
      state: 'delivered', kind: 'stay_request', tour: null, accommodation: 'Кутха',
      accommodation_url: `${getPublicBaseUrl()}/accommodations/3b2551c7-ed5c-47c8-bb93-41ca6a278c1e`,
      date: '2027-07-10', check_out: '2027-07-12', participants: 9, alt_date: null, deadline: null,
      consent: 'agent', consent_purpose: 'stay', page: requestStatusPageUrl(KEY),
    });
    expect(v.human).toMatch(/владельцу жилья/);
    // Слова для человека не говорят «текст здесь не показывается»: страница
    // показывает переписку сама, агенту слова адресата идут полем (13.11).
    expect(v.human).toMatch(/сообщением в переписке заявки\.$/);
    expect(v.human).not.toMatch(/не показывается/);
    // Обещания «ждём ответа» нет: статус после передачи не меняется.
    expect(v.next).toMatch(/незачем/);
    expect(v.human + v.next).not.toMatch(/оператор ещё не ответил/);
  });

  it('владелец без мессенджера — заявка у оператора Ведара; не дошла никому — failed; не записано — unknown', async () => {
    query.mockResolvedValue({ rows: [{ ...STAY_ROW, stay_owner_channel: 'no_address' }] });
    const platform = await readRequestStatus(KEY);
    expect(platform.state).toBe('delivered');
    expect(platform.human).toMatch(/оператора Ведара/);

    query.mockResolvedValue({ rows: [{ ...STAY_ROW, stay_owner_channel: 'none', stay_platform_channel: 'telegram-stub' }] });
    const failed = await readRequestStatus(KEY);
    expect(failed.state).toBe('failed');
    expect(failed.next).toMatch(/позвонить владельцу самому/);

    query.mockResolvedValue({ rows: [{ ...STAY_ROW, stay_owner_channel: null, stay_platform_channel: null, stay_delivery_recorded_at: null }] });
    expect((await readRequestStatus(KEY)).state).toBe('unknown');

    // Строки заявки нет (удалена между отметкой ключа и чтением) — unknown без карточки.
    query.mockResolvedValue({ rows: [{ ...STAY_ROW, stay_accommodation_id: null, stay_name: null }] });
    const gone = await readRequestStatus(KEY);
    expect(gone).toMatchObject({ state: 'unknown', kind: 'stay_request', accommodation_url: null });
  });

  it('согласие человека, подтверждённое на странице, видно агенту', async () => {
    query.mockResolvedValue({ rows: [{ ...STAY_ROW, stay_consent_source: HUMAN_CONSENT_SOURCE }] });
    expect((await readRequestStatus(KEY)).consent).toBe('human');
  });
});

describe('на передачу кому согласие (14.10)', () => {
  it('жильё — владельцу, машина — перевозчику, остальное — туроператору: по именам из реестра инструментов', () => {
    expect(consentPurposeForTool(STAY_REQUEST_TOOL.name)).toBe('stay');
    expect(consentPurposeForTool(REQUEST_CHARTER_TOOL.name)).toBe('carrier');
    expect(consentPurposeForTool(CREATE_LEAD_TOOL.name)).toBe('operator');
    expect(consentPurposeForTool(BOOKING_REQUEST_TOOL.name)).toBe('operator');
    expect(GET_REQUEST_STATUS_TOOL.outputSchema.properties.consent_purpose.enum).toEqual([...CONSENT_PURPOSES]);
    // У каждого рода свой текст и своя версия — иначе по записи не понять, на что согласились.
    const versions = CONSENT_PURPOSES.map((p) => consentWording(p).version);
    expect(new Set(versions).size).toBe(CONSENT_PURPOSES.length);
  });

  it('текст согласия: у заявки туроператору без адресата — «туроператорам», у прочих — по роду', () => {
    expect(consentWordingOf('operator', true)).toBe('operators');
    expect(consentWordingOf('operator', false)).toBe('operator');
    for (const p of ['stay', 'carrier', 'rental'] as const) {
      expect(consentWordingOf(p, true)).toBe(p);
      expect(consentWordingOf(p, false)).toBe(p);
    }
  });

  it('статус и дверь согласия берут адресат лида из базы, а не из ключа', async () => {
    expect(CONSENT_PURPOSE_SQL).toMatch(/l\.operator_id IS NULL\) AS lead_unaddressed/);
    expect(REQUEST_STATUS_SQL).toMatch(/l\.operator_id IS NULL\) AS lead_unaddressed/);
    query.mockResolvedValue({ rows: [{ tool_name: CREATE_LEAD_TOOL.name, lead_unaddressed: true }] });
    expect(await readConsentPurpose(KEY)).toBe('operators');
    query.mockResolvedValue({ rows: [{ tool_name: CREATE_LEAD_TOOL.name, lead_unaddressed: false }] });
    expect(await readConsentPurpose(KEY)).toBe('operator');
    query.mockResolvedValue({ rows: [{ ...LEAD_ROW, lead_unaddressed: true }] });
    expect((await readRequestStatus(KEY)).consent_wording).toBe('operators');
  });

  it('статус несёт род согласия: заявка на машину — перевозчику', async () => {
    query.mockResolvedValue({ rows: [{ ...LEAD_ROW, tool_name: REQUEST_CHARTER_TOOL.name }] });
    expect((await readRequestStatus(KEY)).consent_purpose).toBe('carrier');
  });

  it('род по ключу читается без отметки прочтения; ключа нет — отказ по входу; база не ответила — исключение', async () => {
    query.mockResolvedValue({ rows: [{ tool_name: STAY_REQUEST_TOOL.name }] });
    expect(await readConsentPurpose(KEY)).toBe('stay');
    const [sql, params] = query.mock.calls[0];
    expect(sql).toBe(CONSENT_PURPOSE_SQL);
    expect(sql).not.toMatch(/UPDATE|read_count/);
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);

    query.mockResolvedValue({ rows: [] });
    await expect(readConsentPurpose(KEY)).rejects.toThrow(/не найден или истёк/);
    await expect(readConsentPurpose('short')).rejects.toBeInstanceOf(McpUserError);

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('boom'), { code: '57P01' }));
    await expect(readConsentPurpose(KEY)).rejects.not.toBeInstanceOf(McpUserError);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('род заявки не прочитан'), expect.stringContaining('57P01'), expect.any(String));
    spy.mockRestore();
  });
});

const LEAD_ROW = {
  tool_name: 'create_lead', lead_id: 'L', seat_request_id: null, lead_status: 'new', route_title: null,
  booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
  seat_status: null, deadline_at: null, answered_at: null, seat_date: null, seat_participants: null, alt_date: null, failure_kind: null, seat_tour: null,
};

describe('согласие человека (вторая половина ступени 1)', () => {
  it('чьё согласие: нет времени — none; источник агента — agent; форма сайта или страница заявки — human', () => {
    expect(consentBy(null, null)).toBe('none');
    expect(consentBy(AGENT_CONSENT_SOURCE, null)).toBe('none');
    expect(consentBy(AGENT_CONSENT_SOURCE, new Date())).toBe('agent');
    expect(consentBy(HUMAN_CONSENT_SOURCE, new Date())).toBe('human');
    expect(consentBy('seat-request', '2026-10-12T00:00:00Z')).toBe('human');
    expect(HUMAN_CONSENT_SOURCE).not.toBe(AGENT_CONSENT_SOURCE);
    // Новых согласий со слов агента роут не пишет (#5111), а прежние заявки с ними в базе лежат.
    expect(ROUTE).not.toMatch(new RegExp(`buildConsentRecord\\([^)]*'${AGENT_CONSENT_SOURCE}'`));
  });

  it('в ответе инструмента поле consent берётся из колонок согласия лида и запроса мест', async () => {
    query.mockResolvedValue({ rows: [{ ...LEAD_ROW, lead_consent_at: new Date(), lead_consent_source: AGENT_CONSENT_SOURCE }] });
    expect((await readRequestStatus(KEY)).consent).toBe('agent');
    query.mockResolvedValue({ rows: [{ ...LEAD_ROW, lead_consent_at: new Date(), lead_consent_source: HUMAN_CONSENT_SOURCE }] });
    expect((await readRequestStatus(KEY)).consent).toBe('human');
    query.mockResolvedValue({ rows: [{ ...LEAD_ROW }] });
    expect((await readRequestStatus(KEY)).consent).toBe('none');
    expect(REQUEST_STATUS_SQL).toContain('l.pd_consent_source');
    expect(REQUEST_STATUS_SQL).toContain('r.pd_consent_source');
    // Словарь схемы совпадает с кодом.
    expect(GET_REQUEST_STATUS_TOOL.outputSchema.properties.consent.enum).toEqual(['human', 'agent', 'none']);
    expect(GET_REQUEST_STATUS_TOOL.outputSchema.required).toEqual(expect.arrayContaining(['consent', 'page']));
  });

  it('запись согласия: поверх записи агента в лид, запрос мест или заявку на жильё, одним запросом, без INSERT и без ПД', () => {
    expect(CONFIRM_CONSENT_SQL).toContain('UPDATE leads');
    expect(CONFIRM_CONSENT_SQL).toContain('UPDATE tour_seat_requests');
    expect(CONFIRM_CONSENT_SQL).toContain('UPDATE stay_requests');
    expect(CONFIRM_CONSENT_SQL).not.toMatch(/INSERT/);
    // Пишется только туда, где согласия нет или его записал агент: согласие
    // человека (страница, галочка формы) ключ повтора не перезапишет (1350).
    expect(CONFIRM_CONSENT_SQL.match(/AND \(pd_consent_at IS NULL OR pd_consent_source = \$6::varchar\)/g)).toHaveLength(3);
    expect(CONFIRM_CONSENT_SQL).toContain('expires_at > NOW()');
    expect(CONFIRM_CONSENT_SQL).not.toMatch(/\b(name|phone|tourist_name|tourist_phone)\b/);
    expect(CONFIRM_CONSENT_SQL).not.toMatch(/\|\|/);
  });

  it('исходы записи: обновил — recorded; уже стояло своё — already; заявки нет — gone; ключа нет — отказ по входу', async () => {
    const record = { at: new Date(), ip: '203.0.113.5', source: HUMAN_CONSENT_SOURCE, version: '2026-10-08' };
    query.mockResolvedValue({ rows: [{ updated: 1, prior_source: AGENT_CONSENT_SOURCE, target_exists: true }] });
    expect(await confirmConsent(KEY, record)).toBe('recorded');
    const [sql, params] = query.mock.calls[0];
    expect(sql).toBe(CONFIRM_CONSENT_SQL);
    expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(params.slice(1)).toEqual([record.at, record.ip, HUMAN_CONSENT_SOURCE, '2026-10-08', AGENT_CONSENT_SOURCE]);

    query.mockResolvedValue({ rows: [{ updated: 0, prior_source: HUMAN_CONSENT_SOURCE, target_exists: true }] });
    expect(await confirmConsent(KEY, record)).toBe('already');
    query.mockResolvedValue({ rows: [{ updated: 0, prior_source: null, target_exists: false }] });
    expect(await confirmConsent(KEY, record)).toBe('gone');
    query.mockResolvedValue({ rows: [] });
    await expect(confirmConsent(KEY, record)).rejects.toThrow(/не найден или истёк/);
    await expect(confirmConsent('short', record)).rejects.toBeInstanceOf(McpUserError);
  });

  it('база не ответила — исключение с SQLSTATE в логе, не «записано»', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(Object.assign(new Error('boom'), { code: '40001' }));
    await expect(confirmConsent(KEY, { at: new Date(), ip: 'x', source: HUMAN_CONSENT_SOURCE, version: 'v' })).rejects.not.toBeInstanceOf(McpUserError);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('согласие не записано'), expect.stringContaining('40001'), expect.any(String));
    spy.mockRestore();
  });
});

describe('роут MCP', () => {
  it('диспетчеризует инструмент и кладёт объект в structuredContent', () => {
    expect(ROUTE).toContain('if (name === REQUEST_STATUS_TOOL_NAME) return runRequestStatusTool(rawArgs);');
    expect(ROUTE).toMatch(/toolName === REQUEST_STATUS_TOOL_NAME \|\| toolName === CHANGE_REQUEST_TOOL_NAME\s+\? parseStructured\(text\)/);
  });

  it('ключ выдаётся во всех ответах пишущих инструментов: бронь (новая и повтор), запрос мест, подбор, вахтовка, жильё, прокат', () => {
    // Бронь и вахтовка: повтор и новая заявка выходят одним return, ключ
    // выдаётся в нём — на существующий лид или только что созданный. С 29.10
    // ключ и подписка на уведомления (notify_url) выдаются одной функцией
    // issueKeyWithNotify; без адреса это прежний keyLine(issueRequestKey(...)).
    // Жильё (14.10) проверено вызовом роута: tests/unit/mcp-stay-request.test.ts;
    // notify_url — вызовом роута: tests/unit/mcp-write-path-truth.test.ts.
    const issued = ROUTE.match(/await issueKeyWithNotify\(/g) ?? [];
    expect(issued.length).toBe(6);
    expect(ROUTE).toContain("issueKeyWithNotify({ seatRequestId: result.requestId }, BOOKING_REQUEST_TOOL.name, a.notifyUrl, 'request', { onIssued: collectIssued(a.ctx, BOOKING_REQUEST_TOOL.name) })");
    expect(ROUTE).toContain("issueKeyWithNotify({ leadId }, CREATE_LEAD_TOOL.name, parsed.data.notify_url, 'request', { onIssued: collectIssued(ctx, CREATE_LEAD_TOOL.name) })");
    // Переписку (1350) открывает только ключ новой заявки, адресованной
    // партнёру: бронь, вахтовка, прокат; жильё — всегда (склейки нет).
    expect(ROUTE).toContain("issueKeyWithNotify({ leadId }, BOOKING_REQUEST_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, BOOKING_REQUEST_TOOL.name) })");
    expect(ROUTE).toContain("issueKeyWithNotify({ leadId: saved.id }, REQUEST_CHARTER_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, REQUEST_CHARTER_TOOL.name) })");
    expect(ROUTE).toContain("issueKeyWithNotify({ leadId }, CAR_RENTAL_REQUEST_TOOL.name, parsed.data.notify_url, 'request', { opensChat: saved.created && offersChat, offersChat, onIssued: collectIssued(ctx, CAR_RENTAL_REQUEST_TOOL.name) })");
    expect(ROUTE).toContain("issueKeyWithNotify({ stayRequestId: r.requestId }, STAY_REQUEST_TOOL.name, parsed.data.notify_url, 'stay', { opensChat: true, onIssued: collectIssued(ctx, STAY_REQUEST_TOOL.name) })");
    expect((ROUTE.match(/const saved = existing \? \{ id: existing, created: false \} : await createLeadDetailed\(/g) ?? []).length).toBe(1);
    // Вахтовка: повтор и новая — одним путём saveCharterLeadDetailed (общим с
    // формой на странице перевозчика, 13.10), он отдаёт прежний лид или новый;
    // ключ — в том же return. Переписку открывает только ключ новой заявки
    // (1350) — исполнением: tests/unit/mcp-request-charter.test.ts.
    expect(ROUTE).toContain('const saved = await saveCharterLeadDetailed(');
  });
});

// ── Одна правда (29.10, слово владельца «делай, я не знал про эту дыру») ──
// До 29.10 запрос мест не смотрел на свою бронь: после переноса агент видел
// старую дату, после отмены — «подтверждена» навсегда; лид после разбора
// ИИ-конвейером читался «не распознано», неявка — «ждёт оператора».

const NOW = Date.parse('2027-07-01T00:00:00Z');
const SEAT_BASE: StatusRow = {
  key_id: 'K', tool_name: 'create_booking_request', lead_id: null, seat_request_id: 'S',
  lead_status: null, route_title: null, booking_status: null, booking_date: null, booking_participants: null, booking_tour: null,
  seat_status: 'confirmed', deadline_at: new Date(NOW - 3_600_000), answered_at: new Date(NOW - 7_200_000),
  seat_date: '2027-07-15', seat_participants: 2, alt_date: null, failure_kind: null, seat_tour: 'Вулкан Горелый',
  seat_booking_id: '501', seat_booking_status: 'confirmed', seat_booking_date: '2027-07-15', seat_booking_participants: 2, seat_booking_tour: 'Вулкан Горелый',
  lead_consent_at: null, lead_consent_source: null, seat_consent_at: null, seat_consent_source: null,
  stay_request_id: null, stay_accommodation_id: null, stay_name: null, stay_check_in: null, stay_check_out: null, stay_guests: null,
  stay_owner_channel: null, stay_platform_channel: null, stay_delivery_recorded_at: null, stay_consent_at: null, stay_consent_source: null,
};

describe('запрос мест смотрит на свою бронь', () => {
  it('подтверждён и бронь на месте — подтверждена, дата из брони, фразы о переносе нет', () => {
    const v = buildRequestView(SEAT_BASE, NOW);
    expect(v).toMatchObject({ state: 'confirmed', date: '2027-07-15', requested_date: '2027-07-15', tour: 'Вулкан Горелый', participants: 2 });
    expect(v.human).not.toMatch(/отличается/);
  });

  it('бронь перенесена — новая дата, тур и состав из брони; запрошенная дата прежняя; фраза называет обе', () => {
    const v = buildRequestView({ ...SEAT_BASE, seat_booking_date: '2027-07-20', seat_booking_tour: 'Вулкан Мутновский', seat_booking_participants: 3 }, NOW);
    expect(v).toMatchObject({ state: 'confirmed', date: '2027-07-20', requested_date: '2027-07-15', tour: 'Вулкан Мутновский', participants: 3 });
    expect(v.human).toContain('в заявке 2027-07-15, в брони 2027-07-20');
  });

  it('бронь отменена — отменена, а не «подтверждена» навсегда', () => {
    expect(buildRequestView({ ...SEAT_BASE, seat_booking_status: 'cancelled' }, NOW).state).toBe('cancelled');
  });

  it('неявка — отказ/не состоялась, без слов о человеке', () => {
    const v = buildRequestView({ ...SEAT_BASE, seat_booking_status: 'no_show' }, NOW);
    expect(v.state).toBe('declined');
    expect(v.human).not.toMatch(/не пришёл|не явил/);
  });

  it('номер брони есть, строки нет (удалена) — не «подтверждена», а «не найдена»', () => {
    const v = buildRequestView({ ...SEAT_BASE, seat_booking_status: null, seat_booking_date: null, seat_booking_tour: null, seat_booking_participants: null }, NOW);
    expect(v.state).toBe('unknown');
    expect(v.human).toMatch(/Бронь по заявке не найдена/);
  });

  it('подтверждение не прошло (failed/system), бронь осталась new — говорит запрос; оператор подтвердил в кабинете — бронь; перенёс — новая дата', () => {
    const failed = { ...SEAT_BASE, seat_status: 'failed' as const, failure_kind: 'system' as const, seat_booking_status: 'new' };
    expect(buildRequestView(failed, NOW).state).toBe('failed');
    expect(buildRequestView({ ...failed, seat_booking_status: 'confirmed' }, NOW).state).toBe('confirmed');
    const moved = buildRequestView({ ...failed, seat_booking_status: 'confirmed', seat_booking_date: '2027-08-01' }, NOW);
    expect(moved).toMatchObject({ state: 'confirmed', date: '2027-08-01', requested_date: '2027-07-15' });
  });

  it('без брони — как прежде: pending до срока ждёт, после срока — нет ответа; время берётся из аргумента', () => {
    const pending = { ...SEAT_BASE, seat_status: 'pending' as const, answered_at: null, deadline_at: new Date(NOW + 3_600_000), seat_booking_id: null, seat_booking_status: null };
    expect(buildRequestView(pending, NOW).state).toBe('awaiting_operator');
    expect(buildRequestView(pending, NOW + 2 * 3_600_000).state).toBe('no_answer');
  });
});

describe('словари целиком: ни одного «не распознано» у слова из словаря', () => {
  it('каждый статус лида и каждый статус брони — своё состояние, не unknown', () => {
    for (const s of LEAD_STATUSES) expect(leadState(s, null), s).not.toBe('unknown');
    for (const s of BOOKING_STATUSES) expect(bookingState(s), s).not.toBe('unknown');
    // Разбор конвейером — не ответ человека.
    expect(leadState('ai_qualified', null)).toBe('awaiting_operator');
    expect(leadState('ai_processing', null)).toBe('awaiting_operator');
    expect(leadState('proposal_sent', null)).toBe('in_progress');
    expect(bookingState('no_show')).toBe('declined');
    expect(bookingState('completed')).toBe('confirmed');
    // Слово вне словаря — честное «не распознано».
    expect(bookingState('rejected')).toBe('unknown');
    expect(leadState('weird', null)).toBe('unknown');
  });
});

describe('лид: запрошенная дата и перенос брони', () => {
  const LEAD: StatusRow = { ...SEAT_BASE, seat_request_id: null, seat_status: null, lead_id: 'L', lead_status: 'converted', lead_requested_date: '2027-07-15' };

  it('заявка на бронь тура: бронь на другую дату — фраза; запрошенная дата из заявки', () => {
    const v = buildRequestView({ ...LEAD, booking_status: 'confirmed', booking_date: '2027-07-18', booking_tour: 'Вулкан Горелый', booking_participants: 2 }, NOW);
    expect(v).toMatchObject({ state: 'confirmed', date: '2027-07-18', requested_date: '2027-07-15' });
    expect(v.human).toContain('в заявке 2027-07-15, в брони 2027-07-18');
  });

  it('дата из source_data не той формы — «не записано»; у подбора (create_lead) запрошенной даты нет', () => {
    expect(buildRequestView({ ...LEAD, lead_requested_date: '15.07.2027' }, NOW).requested_date).toBeNull();
    expect(buildRequestView({ ...LEAD, tool_name: 'create_lead' }, NOW).requested_date).toBeNull();
  });

  it('название тура для уведомления — только из каталога, не направление человека из route_title', () => {
    const charter = { ...LEAD, tool_name: 'request_charter', route_title: 'Забрать у дома на ул. Тестовой', booking_tour: null };
    expect(buildRequestView(charter, NOW).tour).toBe('Забрать у дома на ул. Тестовой');
    expect(catalogTourOf(charter)).toBeNull();
    expect(catalogTourOf({ ...charter, booking_tour: 'Вулкан Горелый' })).toBe('Вулкан Горелый');
    expect(catalogTourOf({ ...SEAT_BASE, seat_booking_tour: 'Вулкан Мутновский' })).toBe('Вулкан Мутновский');
  });

  // Ревью 29.10: статус называл тур заявки на бронь с создания (route_title),
  // а уведомление — только после брони, и первая бронь на ТОТ ЖЕ тур приходила
  // с changed: tour. Тур из каталога по номеру — один у вида и у снимка.
  it('заявка на бронь: тур из каталога по номеру — один у вида и у снимка, до брони и после неё', () => {
    const before = { ...LEAD, lead_status: 'new', route_title: 'Вулкан Горелый', lead_tour: 'Вулкан Горелый (переименован)' };
    expect(buildRequestView(before, NOW).tour).toBe('Вулкан Горелый (переименован)');
    expect(catalogTourOf(before)).toBe('Вулкан Горелый (переименован)');
    const after = { ...before, booking_status: 'confirmed', booking_date: '2027-07-15', booking_tour: 'Вулкан Горелый (переименован)' };
    expect(catalogTourOf(after)).toBe(catalogTourOf(before));
    expect(buildRequestView(after, NOW).tour).toBe(catalogTourOf(after));
    // Номер тура у других инструментов не читается: их tour_id не пишет роут.
    expect(catalogTourOf({ ...before, tool_name: 'create_lead' })).toBeNull();
    // Тура в каталоге нет — вид падает на route_title, снимок молчит.
    expect(buildRequestView({ ...before, lead_tour: null }, NOW).tour).toBe('Вулкан Горелый');
    expect(catalogTourOf({ ...before, lead_tour: null })).toBeNull();
  });
});

describe('обёртка для сверки', () => {
  it('по номерам ключей — без отметки прочтения, только живые ключи, та же выборка', () => {
    expect(REQUEST_STATUS_BY_KEY_IDS_SQL).not.toMatch(/UPDATE|read_count|last_read_at/);
    expect(REQUEST_STATUS_BY_KEY_IDS_SQL).toContain('id = ANY($1::uuid[])');
    expect(REQUEST_STATUS_BY_KEY_IDS_SQL).toContain('expires_at > NOW()');
    // Хвост выборки общий: две обёртки не расходятся в том, ЧТО читают.
    const tail = (sql: string) => sql.slice(sql.indexOf('SELECT k.id::text'));
    expect(tail(REQUEST_STATUS_BY_KEY_IDS_SQL)).toBe(tail(REQUEST_STATUS_SQL));
    expect(REQUEST_STATUS_SQL).toContain('sb.id = r.booking_id AND sb.deleted_at IS NULL');
    // Подписка (1348) читается только номером и причиной отключения: ни адреса, ни ключа подписи.
    expect(REQUEST_STATUS_SQL).toContain('LEFT JOIN agent_request_notify n ON n.key_id = k.id');
    expect(REQUEST_STATUS_SQL).not.toMatch(/\bn\.(url_enc|secret_enc|url_host|last_error)\b/);
    expect(REQUEST_STATUS_SQL).not.toMatch(/tourist_(name|phone)|access_token/);
  });
});

// ── Ответ адресата кнопкой (11.11, план «после отказа», этап 1) ────────────
// До этого дня статус читал только leads.status: после «Нет мест» человек и
// агент слышали «ждём ответа», после «Беру» перевозчика — «оператор связался».

const TOUR_LEAD: StatusRow = {
  ...SEAT_BASE, seat_request_id: null, seat_status: null, seat_booking_id: null, seat_booking_status: null,
  lead_id: 'L', lead_status: 'new', lead_requested_date: '2027-01-15', lead_tour: 'Облёт вулканов',
};

/** Заявка без адресата, которую очередь отдала менеджеру Ведара. */
const ESCALATED: StatusRow = { ...TOUR_LEAD, tool_name: 'create_lead', lead_escalated: true, lead_addressed: false };

describe('ответ туроператора кнопкой', () => {
  it('«Нет мест» при лиде new — отказ с датой, а не «ждём ответа»', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_answer: 'no_seats' }, NOW);
    expect(v.state).toBe('declined');
    expect(v.human).toBe('Оператор ответил: на 15.01.2027 мест нет.');
    expect(v.next).toMatch(/get_tour_availability/);
    expect(v.human + v.next).not.toMatch(/ещё не ответил/);
  });

  it('без ответа — прежнее «ждём ответа»', () => {
    expect(buildRequestView(TOUR_LEAD, NOW)).toMatchObject({ state: 'awaiting_operator', human: 'Заявка принята, оператор ещё не ответил.' });
  });

  it('«Отказать» с причиной — причина словами; погода — без туров на ту же дату', () => {
    const dates = buildRequestView({ ...TOUR_LEAD, lead_status: 'lost', lead_answer: 'decline', lead_decline_reason: 'dates' }, NOW);
    expect(dates).toMatchObject({ state: 'declined', human: 'Оператор отказал по заявке. Причина: даты не подходят.' });
    const weather = buildRequestView({ ...TOUR_LEAD, lead_status: 'lost', lead_answer: 'decline', lead_decline_reason: 'weather' }, NOW);
    expect(weather.human).toBe('Оператор отказал по заявке. Причина: погода, безопасность.');
    // Слово владельца 11.11: другие варианты — только безопасные и с причиной замены.
    // Обстановка и место знают «сейчас»; на дату — только прогноз, дальше него проверить нельзя.
    expect(weather.next).toMatch(/только если проверили их безопасность/);
    expect(weather.next).toMatch(/safety_status/);
    expect(weather.next).toMatch(/get_guardian_context/);
    expect(weather.next).toMatch(/прогноз на эту дату — get_weather/);
    expect(weather.next).toMatch(/Дата дальше прогноза — проверить нельзя/);
    expect(weather.next).toMatch(/почему замена/);
    expect(dates.next).not.toMatch(/безопасн/);
  });

  it('«Подтвердить» — в работе, «брони ещё нет», а не «связался с человеком»', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_status: 'contacted', lead_answer: 'accept' }, NOW);
    expect(v.state).toBe('in_progress');
    expect(v.human).toMatch(/берёт заявку. Брони ещё нет/);
    expect(v.human).not.toMatch(/связался/);
  });

  it('«Другая дата» — оператор предложит дату, своей даты нет', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_status: 'contacted', lead_answer: 'other_date' }, NOW);
    expect(v).toMatchObject({ state: 'other_date', alt_date: null });
    expect(v.human).toBe('Оператор ответил: на 15.01.2027 не может и предложит другую дату — напишет или позвонит человеку.');
  });

  it('«Уточнить» и «Свяжусь сам» — в работе, а не «ждём ответа»', () => {
    expect(buildRequestView({ ...TOUR_LEAD, lead_answer: 'clarify' }, NOW)).toMatchObject({ state: 'in_progress', human: 'Оператор ответил: уточнит детали и свяжется с человеком.' });
    expect(buildRequestView({ ...TOUR_LEAD, lead_answer: 'self' }, NOW)).toMatchObject({ state: 'in_progress', human: 'Оператор ответил: свяжется с человеком сам.' });
  });

  it('статус перерос ответ — говорит статус: после «Нет мест» оператор связался на сайте', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_status: 'contacted', lead_answer: 'no_seats' }, NOW);
    expect(v).toMatchObject({ state: 'operator_contacted', human: 'Оператор связался с человеком по заявке.' });
    const closed = buildRequestView({ ...TOUR_LEAD, lead_status: 'converted', lead_answer: 'accept' }, NOW);
    expect(closed.state).toBe('confirmed');
  });

  it('бронь по лиду главнее ответа кнопкой', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_answer: 'no_seats', booking_status: 'confirmed', booking_date: '2027-01-16' }, NOW);
    expect(v.state).toBe('confirmed');
  });

  it('ответ без даты в заявке — «на запрошенную дату», не выдуманная дата', () => {
    const v = buildRequestView({ ...TOUR_LEAD, tool_name: 'create_lead', lead_answer: 'no_seats' }, NOW);
    expect(v.human).toBe('Оператор ответил: на запрошенную дату мест нет.');
  });

  it('незнакомый ответ — говорит статус', () => {
    expect(buildRequestView({ ...TOUR_LEAD, lead_answer: 'maybe' }, NOW).state).toBe('awaiting_operator');
  });

  it('эскалация кроном добивки — менеджер Ведара, а не «оператор связался»', () => {
    // Прежняя строка: до П1 (11.12) очередь при передаче сама ставила
    // `contacted`, а причины передачи не писала.
    const v = buildRequestView({ ...ESCALATED, lead_status: 'contacted' }, NOW);
    expect(v.state).toBe('in_progress');
    expect(v.human).toBe('Заявка передана менеджеру Ведара для ручной обработки.');
    expect(v.next).toBe('Менеджер Ведара свяжется с человеком по телефону из заявки.');
    expect(v.human).not.toMatch(/связался/);
    // Почему отдал, не утверждается: операторов могли и не спросить.
    expect(v.human).not.toMatch(/не ответили/);
  });

  it('П1 (11.12): эскалация статус не меняет — заявка без ответа человека с меткой тоже «у менеджера Ведара», а не «ждёт оператора»', () => {
    for (const status of UNATTENDED_LEAD_STATUSES) {
      const v = buildRequestView({ ...ESCALATED, lead_status: status, lead_escalated_reason: 'no_consent' }, NOW);
      expect(v.state, status).toBe('in_progress');
      expect(v.human, status).toMatch(/менеджеру Ведара/);
    }
    // Без метки — прежние слова: заявка ждёт оператора.
    expect(buildRequestView({ ...ESCALATED, lead_status: 'ai_qualified', lead_escalated: false }, NOW).state).toBe('awaiting_operator');
  });

  // Метку передачи ничто не снимает. Одной метки для «менеджер свяжется» мало:
  // это слова в будущем времени о заявке, которую уже ведёт кто-то другой.
  it('заявку после передачи взяла компания — её ведёт компания, «менеджер свяжется» не говорится', () => {
    for (const status of UNATTENDED_LEAD_STATUSES) {
      const v = buildRequestView({ ...ESCALATED, lead_status: status, lead_escalated_reason: 'no_consent', lead_addressed: true }, NOW);
      expect(v.state, status).toBe('awaiting_operator');
      expect(v.human + v.next, status).not.toMatch(/менеджер/i);
    }
    // У прежней строки то же: адресат есть — говорит статус.
    const old = buildRequestView({ ...ESCALATED, lead_status: 'contacted', lead_addressed: true }, NOW);
    expect(old).toMatchObject({ state: 'operator_contacted', human: 'Оператор связался с человеком по заявке.' });
  });

  it('после передачи отметили «Связался» — «менеджер свяжется» в будущем времени больше не говорится', () => {
    // Строка с П1: причина передачи записана, значит `contacted` поставил человек.
    const v = buildRequestView({ ...ESCALATED, lead_status: 'contacted', lead_escalated_reason: 'no_consent' }, NOW);
    expect(v.state).toBe('operator_contacted');
    expect(v.human + v.next).not.toMatch(/Менеджер Ведара свяжется/);
  });

  it('есть ли у заявки адресат, не прочитано — «у менеджера» не утверждается', () => {
    for (const addressed of [undefined, null]) {
      const v = buildRequestView({ ...ESCALATED, lead_status: 'new', lead_addressed: addressed }, NOW);
      expect(v.human, String(addressed)).not.toMatch(/менеджер/i);
    }
  });

  it('статус после передачи ушёл дальше (предложение, бронь, закрытие) — говорит статус, а не «у менеджера»', () => {
    for (const status of ['proposal_sent', 'converted', 'lost', 'cancelled', 'qualified']) {
      const v = buildRequestView({ ...ESCALATED, lead_status: status, lead_escalated_reason: 'no_consent' }, NOW);
      expect(v.human, status).not.toBe('Заявка передана менеджеру Ведара для ручной обработки.');
    }
  });

  it('ответ кнопкой не теряется, когда адресат ещё и написал в переписке', () => {
    const v = buildRequestView({ ...TOUR_LEAD, lead_status: 'lost', lead_answer: 'decline', lead_decline_reason: 'weather',
      opens_chat: true, lead_addressed: true, chat_partner_replies: 2 }, NOW);
    expect(v.human).toMatch(/Причина: погода, безопасность/);
    expect(v.next).toMatch(/только если проверили их безопасность/);
    // Общие слова (уведомление, чат Кузьмича) шлют на страницу заявки и имён
    // полей не называют: слова адресата получает только чтение агента.
    expect(v.next).toMatch(/страницу заявки/);
    expect(v.next).not.toMatch(/partner_messages/);
    expect(v.human).toMatch(/Адресат заявки ответил в переписке \(сообщений: 2\); текст — на странице заявки\.$/);
  });
});

describe('большая группа после отказа адресата уходит другим операторам', () => {
  const GROUP: StatusRow = { ...TOUR_LEAD, lead_group_over: true, lead_addressed: true };

  it('«Нет мест» — не «ищите другой тур», а передача; новую заявку не заводить', () => {
    const v = buildRequestView({ ...GROUP, lead_answer: 'no_seats' }, NOW);
    expect(v.state).toBe('awaiting_operator');
    expect(v.human).toMatch(/увидят другие операторы/);
    expect(v.next).toMatch(/Новую заявку на эту группу заводить не нужно/);
    expect(v.next).not.toMatch(/get_tours/);
  });

  it('после передачи кроном (адресата нет, declined_by записан) — то же, без дребезга в «ещё не ответил»', () => {
    const v = buildRequestView({ ...GROUP, lead_addressed: false, lead_declined_by: 'op-a', lead_answer: null }, NOW);
    expect(v.state).toBe('awaiting_operator');
    expect(v.human).toMatch(/передана другим операторам/);
    expect(v.human).not.toMatch(/ещё не ответил/);
  });

  it('обычная заявка на «Нет мест» — по-прежнему отказ', () => {
    expect(buildRequestView({ ...TOUR_LEAD, lead_answer: 'no_seats' }, NOW).state).toBe('declined');
  });

  // Вид «передана другим операторам» построен из отказа прежнего адресата:
  // его прочтение — доставка этого отказа (этап 2б). Вид «передана менеджеру»
  // из отказа не построен. Иначе прочтение записывало отказ доставленным, и
  // менеджеру уходило «звонить не нужно», хотя человеку обещан его звонок.
  it('переданная группа: вид строит отказ прежнего адресата; у менеджера — уже нет', () => {
    const passed: StatusRow = {
      ...GROUP, opens_chat: true, lead_addressed: false, lead_declined_by: 'op-a', lead_answer: null,
      lead_declined_answer_id: '17', lead_declined_answer: 'no_seats', lead_declined_reason: null,
    };
    expect(buildRequestView(passed, NOW).human).toMatch(/передана другим операторам/);
    expect(shownAnswerRef(passed)).toEqual({ source: 'tour', id: '17' });

    for (const status of UNATTENDED_LEAD_STATUSES) {
      const atManager: StatusRow = { ...passed, lead_status: status, lead_escalated: true, lead_escalated_reason: 'no_consent' };
      expect(buildRequestView(atManager, NOW).human, status).toBe('Заявка передана менеджеру Ведара для ручной обработки.');
      expect(shownAnswerRef(atManager), status).toBeNull();
    }
    // Заявку после передачи менеджеру взяла компания: адресат есть, и вид
    // говорит словами её статуса — отказ прежнего адресата его не строит.
    const taken: StatusRow = { ...passed, lead_escalated: true, lead_escalated_reason: 'no_consent', lead_addressed: true };
    expect(shownAnswerRef(taken)).toBeNull();
  });

  it('отказ по погоде или безопасности группу не передаёт (крон её не отдаёт) — отказ с проверкой безопасности', () => {
    const v = buildRequestView({ ...GROUP, lead_status: 'lost', lead_answer: 'decline', lead_decline_reason: 'weather' }, NOW);
    expect(v.state).toBe('declined');
    expect(v.human).not.toMatch(/другие операторы|передана/);
    expect(v.next).toMatch(/safety_status/);
    // Отказ с другой причиной — передача, как и было.
    const other = buildRequestView({ ...GROUP, lead_status: 'lost', lead_answer: 'decline', lead_decline_reason: 'group' }, NOW);
    expect(other.human).toMatch(/увидят другие операторы/);
  });
});

describe('ключ из кода между каналами (handoff:*) — род по самой заявке', () => {
  it('машина: «перевозчик», ответ журнала читается; жильё — «владелец жилья»', () => {
    const v = buildRequestView({ ...TOUR_LEAD, tool_name: 'handoff:telegram', lead_kind: 'charter', lead_status: 'contacted', lead_partner_answer: 'take' }, NOW);
    expect(v.consent_purpose).toBe('carrier');
    expect(v.human).toMatch(/^Перевозчик ответил: берёт заявку/);
    expect(buildRequestView({ ...TOUR_LEAD, tool_name: 'handoff:max', lead_kind: 'car_rental' }, NOW).consent_purpose).toBe('rental');
    expect(buildRequestView({ ...TOUR_LEAD, tool_name: 'handoff:max', lead_kind: null }, NOW).consent_purpose).toBe('operator');
  });

  it('согласие на странице по такому ключу — тому, кому ушла заявка', async () => {
    query.mockResolvedValue({ rows: [{ tool_name: 'handoff:telegram', stay_request_id: null, lead_kind: 'charter' }] });
    expect(await readConsentPurpose(KEY)).toBe('carrier');
    query.mockResolvedValue({ rows: [{ tool_name: 'handoff:max', stay_request_id: 'H', lead_kind: null }] });
    expect(await readConsentPurpose(KEY)).toBe('stay');
    expect(CONSENT_PURPOSE_SQL).toMatch(/LEFT JOIN leads l ON l\.id = k\.lead_id/);
  });
});

describe('ответ перевозчика и прокатчика', () => {
  const CHARTER: StatusRow = { ...TOUR_LEAD, tool_name: 'request_charter', lead_requested_date: null, lead_tour: null };
  const RENTAL: StatusRow = { ...CHARTER, tool_name: 'create_car_rental_request' };

  it('до ответа — «перевозчик ещё не ответил», дальше — не туры', () => {
    const v = buildRequestView(CHARTER, NOW);
    expect(v).toMatchObject({ state: 'awaiting_operator', human: 'Заявка принята, перевозчик ещё не ответил.' });
    expect(buildRequestView({ ...CHARTER, lead_status: 'lost' }, NOW).next).toMatch(/search_transfers/);
    expect(buildRequestView({ ...CHARTER, lead_status: 'lost' }, NOW).next).not.toMatch(/get_tours|create_lead/);
  });

  it('«Беру» перевозчика — в работе, машина не закреплена; не «связался»', () => {
    const v = buildRequestView({ ...CHARTER, lead_status: 'contacted', lead_partner_answer: 'take' }, NOW);
    expect(v.state).toBe('in_progress');
    expect(v.human).toBe('Перевозчик ответил: берёт заявку и свяжется с человеком сам. Машина этим не закреплена, сумма не названа.');
  });

  it('«Не могу» перевозчика — отказ и другие перевозчики', () => {
    const v = buildRequestView({ ...CHARTER, lead_status: 'lost', lead_partner_answer: 'decline' }, NOW);
    expect(v.state).toBe('declined');
    expect(v.next).toMatch(/search_transfers/);
  });

  it('«Не могу» прокатчика статус не меняет — и всё равно отказ, а не «ждём ответа»', () => {
    const v = buildRequestView({ ...RENTAL, lead_partner_answer: 'decline' }, NOW);
    expect(v.state).toBe('declined');
    expect(v.human).toMatch(/^Прокатчик ответил: выполнить заявку не может/);
    expect(v.next).toMatch(/search_car_rental/);
  });

  it('ответ кнопкой туроператора у машины не читается (у неё свой журнал)', () => {
    expect(buildRequestView({ ...CHARTER, lead_answer: 'no_seats' }, NOW).state).toBe('awaiting_operator');
  });
});

describe('ответ владельца жилья кнопкой (1359)', () => {
  const STAY: StatusRow = {
    ...SEAT_BASE, seat_request_id: null, seat_status: null, seat_booking_id: null, seat_booking_status: null,
    tool_name: 'create_stay_request', stay_request_id: 'H', stay_accommodation_id: 'A', stay_name: 'Кутха',
    stay_check_in: '2027-07-10', stay_check_out: '2027-07-12', stay_guests: 2,
    stay_owner_channel: 'max', stay_platform_channel: null, stay_delivery_recorded_at: new Date(NOW),
  };

  it('до ответа — «передана», и статус ещё может измениться', () => {
    const v = buildRequestView(STAY, NOW);
    expect(v.state).toBe('delivered');
    expect(v.next).not.toMatch(/не меняется/);
    expect(v.next).toMatch(/ответит кнопкой/);
  });

  it('«Занято» — отказ и другое жильё', () => {
    expect(buildRequestView({ ...STAY, stay_owner_answer: 'busy' }, NOW)).toMatchObject({ state: 'declined', human: 'Владелец ответил: на эти даты занято.' });
  });

  it('«Свободно, беру» и «Позвоню сам» — в работе, не бронь', () => {
    expect(buildRequestView({ ...STAY, stay_owner_answer: 'free' }, NOW)).toMatchObject({ state: 'in_progress' });
    expect(buildRequestView({ ...STAY, stay_owner_answer: 'free' }, NOW).human).toMatch(/Это не бронь/);
    expect(buildRequestView({ ...STAY, stay_owner_answer: 'call' }, NOW)).toMatchObject({ state: 'in_progress', human: 'Владелец ответил: позвонит человеку сам.' });
  });

  it('описание инструмента называет у жилья каждое состояние, которое статус отдаёт', () => {
    // До этой правки описание знало у жилья одно состояние — delivered, а
    // владелец с 1359 отвечает кнопкой: агент, читавший описание, не ждал
    // ни «в работе», ни «отказ».
    const states = new Set([null, 'free', 'busy', 'call'].map((a) => buildRequestView({ ...STAY, stay_owner_answer: a }, NOW).state));
    expect([...states].sort()).toEqual(['declined', 'delivered', 'in_progress']);
    const sentence = GET_REQUEST_STATUS_TOOL.description.split('. ').find((x) => x.startsWith('Заявка на жильё')) ?? '';
    for (const state of states) expect(sentence, state).toContain(`(${state})`);
  });
});

describe('SQL статуса читает ответ того, кто сейчас адресат', () => {
  it('ответ кнопкой — только текущего адресата лида; журнал машины — последняя запись', () => {
    expect(REQUEST_STATUS_SQL).toMatch(/partner_incoming_answers pa\s+ON pa\.subject_kind = 'lead' AND pa\.subject_id = k\.lead_id::text\s+AND pa\.partner_id::text = l\.operator_id::text/);
    expect(REQUEST_STATUS_SQL).toMatch(/action = 'partner_answered'\s+ORDER BY pal\.id DESC\s+LIMIT 1/);
    expect(REQUEST_STATUS_SQL).toContain('s.owner_answer AS stay_owner_answer');
    // Причина отказа — код; свободного текста оператора (decline_note) наружу нет.
    expect(REQUEST_STATUS_SQL).not.toMatch(/decline_note/);
  });
});

describe('правило доставки ответа: слова агенту и отметка чтения (план «после отказа», 2б)', () => {
  /** Ответ «Нет мест» по заявке на тур; ключ выдан дверью, создавшей заявку. */
  const ANSWERED: StatusRow = { ...TOUR_LEAD, lead_answer: 'no_seats', lead_answer_id: '77', opens_chat: true };

  /** Отметки «ответ дошёл», которые чтение записало в базу: [номер ответа, чем дошёл]. */
  async function marksAfter(row: StatusRow, read: () => Promise<unknown>): Promise<unknown[]> {
    const { NOTICE_SHOWN_SQL } = await import('@/lib/requests/answer-notice-mark');
    query.mockReset();
    query.mockImplementation(async (sql: string) => (sql === NOTICE_SHOWN_SQL ? { rows: [], rowCount: 1 } : { rows: [row] }));
    await read();
    return query.mock.calls.filter((c) => c[0] === NOTICE_SHOWN_SQL).map((c) => c[1]);
  }

  it('get_request_status по ключу созданной заявки отмечает ответ дошедшим — и описание инструмента говорит это агенту', async () => {
    // Связка «слова → механизм» (CLAUDE.md §4, правило 10.09): отметка без
    // слов — доставка, о которой агент не знает; слова без отметки — обещание.
    expect(await marksAfter(ANSWERED, () => runRequestStatusTool({ key: KEY }))).toEqual([['77', 'agent_read']]);
    const tool = PUBLIC_MCP_TOOLS.find((t) => t.name === REQUEST_STATUS_TOOL_NAME);
    // Наружу (tools/list) правило идёт по-английски, у Кузьмича, A2A и llms.txt — по-русски.
    expect(tool?.description).toContain(ANSWER_RELAY_RULE_EN);
    expect(ANSWER_RELAY_RULE_EN).toContain('to the person yourself');
    expect(ANSWER_RELAY_RULE_EN).toContain('counts as delivered');
    expect(ANSWER_RELAY_RULE_EN).toContain('Vedar will not tell them again');
    expect(ANSWER_RELAY_RULE).toContain('передайте человеку сами');
    expect(ANSWER_RELAY_RULE).toContain('считается дошедшим');
    expect(ANSWER_RELAY_RULE).toContain('Ведар человеку о нём больше не сообщает');
  });

  it('чтение отмечает каждый ответ, по которому человеку уходит сообщение, — правило говорит «ответ туроператора» без исключений', async () => {
    // Новый вид ответа с сообщением (NOTICE_ANSWERS) без строки здесь — красный.
    const ROWS: Record<(typeof NOTICE_ANSWERS)[number], Partial<StatusRow>> = {
      no_seats: {},
      decline: { lead_status: 'lost' },
      other_date: { lead_status: 'contacted' },
    };
    expect(Object.keys(ROWS).sort()).toEqual([...NOTICE_ANSWERS].sort());
    for (const [answer, row] of Object.entries(ROWS)) {
      const marks = await marksAfter({ ...ANSWERED, ...row, lead_answer: answer }, () => runRequestStatusTool({ key: KEY }));
      expect(marks, answer).toEqual([['77', 'agent_read']]);
    }
    expect(ANSWER_RELAY_RULE).toMatch(/^Ответ туроператора, перевозчика или прокатчика из статуса передайте человеку сами/);
  });

  it('«Не могу» перевозчика и прокатчика (этап 2б-2): чтение отмечает запись журнала, а не кнопку туроператора, — и правило называет обоих', async () => {
    const { NOTICE_SHOWN_BY_ACTIVITY_SQL, NOTICE_SHOWN_SQL } = await import('@/lib/requests/answer-notice-mark');
    const vehicleMarks = async (row: StatusRow, read: () => Promise<unknown> = () => runRequestStatusTool({ key: KEY })) => {
      query.mockReset();
      query.mockImplementation(async (sql: string) => (sql === NOTICE_SHOWN_BY_ACTIVITY_SQL || sql === NOTICE_SHOWN_SQL ? { rows: [], rowCount: 1 } : { rows: [row] }));
      await read();
      // Отметка по кнопке туроператора у заявки на машину — ошибка источника: её быть не должно.
      expect(query.mock.calls.filter((c) => c[0] === NOTICE_SHOWN_SQL)).toEqual([]);
      return query.mock.calls.filter((c) => c[0] === NOTICE_SHOWN_BY_ACTIVITY_SQL).map((c) => c[1]);
    };
    const CHARTER: StatusRow = {
      ...TOUR_LEAD, tool_name: 'request_charter', lead_requested_date: null, lead_tour: null, opens_chat: true,
      lead_status: 'lost', lead_partner_answer: 'decline', lead_partner_answer_id: '901',
    };
    const RENTAL: StatusRow = { ...CHARTER, tool_name: 'create_car_rental_request', lead_status: 'new' };
    expect(await vehicleMarks(CHARTER)).toEqual([['901', 'agent_read']]);
    expect(await vehicleMarks(RENTAL)).toEqual([['901', 'agent_read']]);
    // Заявка из кода между каналами: род — по самой заявке.
    expect(await vehicleMarks({ ...CHARTER, tool_name: 'handoff:max', lead_kind: 'charter' })).toEqual([['901', 'agent_read']]);
    // Ключ повтора, чтение без читателя, статус перерос ответ, «Беру» без строки сообщения — отметки нет.
    expect(await vehicleMarks({ ...CHARTER, opens_chat: false })).toEqual([]);
    expect(await vehicleMarks(CHARTER, () => readRequestStatus(KEY))).toEqual([]);
    expect(await vehicleMarks({ ...RENTAL, lead_status: 'contacted' })).toEqual([]);
    expect(await vehicleMarks({ ...CHARTER, lead_partner_answer_id: null })).toEqual([]);
    // По заявке заведена бронь — говорит она, а не прежний отказ.
    expect(await vehicleMarks({ ...CHARTER, booking_status: 'confirmed' })).toEqual([]);
    for (const who of ['перевозчика', 'прокатчика']) expect(ANSWER_RELAY_RULE, who).toContain(who);
    for (const who of ['carrier', 'rental company']) expect(ANSWER_RELAY_RULE_EN, who).toContain(who);
  });

  it('ключ повтора и чтение без читателя доставкой не считаются — оговорка о ключе в правиле не лишняя', async () => {
    expect(await marksAfter({ ...ANSWERED, opens_chat: false }, () => runRequestStatusTool({ key: KEY }))).toEqual([]);
    // Кузьмич по вставленному ключу: человек спросил сам.
    expect(await marksAfter(ANSWERED, () => readRequestStatus(KEY))).toEqual([]);
    expect(ANSWER_RELAY_RULE).toContain('по ключу, выданному при создании заявки');
    expect(ANSWER_RELAY_RULE_EN).toContain('by the key from the request');
  });

  it('заявка ещё ждёт ответа — отмечать нечего', async () => {
    expect(await marksAfter({ ...TOUR_LEAD, opens_chat: true }, () => runRequestStatusTool({ key: KEY }))).toEqual([]);
  });
});

describe('consent_purpose: описание называет каждого получателя из списка значений', () => {
  it('значение и слово получателя — у всех, прокатчик в том числе', () => {
    // До этой правки значений было четыре, а в описании — три: без rental.
    // Описание схемы наружу — по-английски (26.11): слово получателя — английское.
    const d = GET_REQUEST_STATUS_TOOL.outputSchema.properties.consent_purpose.description;
    const EN: Record<(typeof CONSENT_PURPOSES)[number], string> = { operator: 'tour operator', stay: 'stay owner', carrier: 'carrier', rental: 'rental company' };
    for (const p of CONSENT_PURPOSES) {
      expect(d, p).toContain(`${p} — ${EN[p]}`);
      expect(ADDRESSEE_WORDS[p].dat, p).toBeTruthy();
    }
  });
});
