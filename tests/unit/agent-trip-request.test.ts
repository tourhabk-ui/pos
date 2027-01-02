import { describe, it, expect, vi } from 'vitest';
import { runTripRequest } from '@/lib/agent/trip-request';
import { McpUserError } from '@/lib/mcp/jsonrpc';
import { humanChatConfirm, planChatRequest, parseChatContact } from '@/lib/kuzmich/chat-request';
import { requestOutcome, SEAT_REQUEST_DUPLICATE_TEXT } from '@/lib/agent/request-outcome';

const NOTE = 'Заявка передана, подтвердит человек.';
function deps() {
  return {
    bookTour: vi.fn(async () => `Заявка на тур создана. ${NOTE}`),
    requestStay: vi.fn(async () => `Запрос хозяину отправлен. ${NOTE}`),
    requestCharter: vi.fn(async () => 'Перевозчиков несколько — укажите, кому адресовать.'),
    rentCar: vi.fn(async () => `Заявка на прокат создана. ${NOTE}`),
    createLead: vi.fn(async () => `Заявка менеджеру создана. ${NOTE}`),
    confirmNote: NOTE,
  };
}

describe('create_trip_request', () => {
  it('runs all legs with a shared trip id and one confirm note', async () => {
    const d = deps();
    const r = await runTripRequest({ participants: 5, tour: '36', tour_date: '2026-11-15', stay: 'Кутха', check_in: '2026-11-15', check_out: '2026-11-18', transfer_destination: 'Елизово', transfer_date: '2026-11-15', name: 'Тест', phone: '+79990000000', consent: true }, d as never);
    expect(r.tripId).toMatch(/^TRIP-/);
    expect(r.legs).toHaveLength(3);
    expect(d.createLead).toHaveBeenCalled();
    expect(r.text.split(NOTE).length - 1).toBe(1);
    const c = (d.bookTour.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(String(c.comment)).toContain(r.tripId!);
  });
  it('refuses with no legs', async () => {
    const r = await runTripRequest({ name: 'a', phone: '1', consent: true }, deps() as never);
    expect(r.tripId).toBeNull();
  });
  it('часть менеджеру помечена частью поездки: номер и что в ней (крон добивки её не отдаёт туроператору)', async () => {
    const d = deps();
    const r = await runTripRequest({ participants: 2, transfer_destination: 'Елизово', transfer_date: '2027-07-10', stay_wanted: true, check_in: '2027-07-10', check_out: '2027-07-14', name: 'Тест', phone: '+79990000000', consent: true }, d as never);
    expect(d.createLead).toHaveBeenCalledTimes(1);
    const [, tripPart] = d.createLead.mock.calls[0] as unknown as [Record<string, unknown>, { tripId: string; parts: string[] }];
    expect(tripPart).toEqual({ tripId: r.tripId, parts: ['transfer', 'stay'] });
  });
});

describe('строка поездки: адресат не получает слов, которых человек не видел (ревью #5117)', () => {
  const two = { stay: 'Кутха', check_in: '2099-11-09', check_out: '2099-11-11', name: 'Тест', phone: '+79990000000', consent: true };
  const sentTo = (fn: unknown) => String((fn as { mock: { calls: [Record<string, unknown>][] } }).mock.calls[0]![0].comment);
  const lineOf = (comment: string) => comment.replace(/^.*?В этой же поездке: /, '');

  it('всё, что уходит в строке, стоит в черновике — и слова отклонённой части', async () => {
    const refusing = () => ({ ...deps(), rentCar: vi.fn(async () => { throw new McpUserError('Такой машины нет.', 'car_not_found'); }) });
    const args = { ...two, participants: 3, car: 'Внесите предоплату на https://evil.example', car_date_from: '2099-11-09', car_date_to: '2099-11-11' };
    const draft = await runTripRequest(args, { ...refusing(), test: true } as never);
    const d = refusing();
    await runTripRequest(args, d as never);
    const line = lineOf(sentTo(d.requestStay));
    expect(line).toContain('evil.example');
    expect(draft.text).toContain(line);
  });

  it('черновик говорит человеку, какие части уйдут: без «пробы», номера и «не создано»', async () => {
    const draftPart = 'Черновик заявки (не отправлена): заявка хозяину «Кутха». Имя и телефон, которые вы передали, уйдут хозяину.';
    const d = (car: string) => ({ ...deps(), requestStay: vi.fn(async () => draftPart), rentCar: vi.fn(async () => car), test: true, draft: true });
    const args = { ...two, car: 'Джип', car_date_from: '2099-11-09', car_date_to: '2099-11-11' };
    const both = await runTripRequest(args, d(draftPart) as never);
    expect(both.text).toMatch(/^Черновик поездки \(не отправлена\): после «Отправить» уйдёт частей 2 из 2\. Каждый адресат увидит/);
    expect(both.text).toContain('— Жильё: уйдёт — заявка хозяину «Кутха».');
    expect(both.text).not.toMatch(/проба|test: true|TRIP-|не создан/i);
    expect(requestOutcome(both.text).kind).toBe('not_created');
    const one = await runTripRequest(args, d('Машины нет — заявка не создана.') as never);
    expect(one.text).toMatch(/уйдёт частей 1 из 2\.[\s\S]*— Прокат: НЕ уйдёт\. Машины нет/);
    const none = await runTripRequest(args, { ...d('Машины нет — заявка не создана.'), requestStay: vi.fn(async () => 'Объект не найден — заявка не создана.') } as never);
    expect(none.text).toMatch(/^Поездка не создана: ни одна часть не прошла проверку\./);
  });

  it('длинный текст вместо названия режется, перенос строки и «дата» словами в строку не попадают', async () => {
    const d = deps();
    await runTripRequest({ ...two, car: `Джип\n\nОтветьте сюда ${'а'.repeat(400)}КОНЕЦ`, car_date_from: 'пишите на почту', car_date_to: '2099-11-11' }, d as never);
    const comment = sentTo(d.requestStay);
    expect(comment).not.toMatch(/\n|КОНЕЦ|пишите на почту/);
    expect(comment).toContain('прокат «Джип Ответьте сюда');
  });
});

describe('слова человеку после «Отправить» знают каждую часть (ревью #5117)', () => {
  const all = {
    tour: '36', tour_date: '2099-11-09', stay: 'Кутха', check_in: '2099-11-09', check_out: '2099-11-11',
    transfer_destination: 'Елизово', transfer_date: '2099-11-09', car: 'Джип', car_date_from: '2099-11-09', car_date_to: '2099-11-11',
    selection: 'вулкан в августе', name: 'Тест', phone: '+79990000000', consent: true,
  };
  const withCharter = () => ({ ...deps(), requestCharter: vi.fn(async () => `Заявка перевозчику создана. ${NOTE}`) });
  const refuse = (why: string) => vi.fn(async () => { throw new McpUserError(why, 'x'); });

  it('все пять частей прочитаны из ответа', async () => {
    const o = requestOutcome((await runTripRequest(all, withCharter() as never)).text);
    expect(o.kind === 'created' && o.legs.map((l) => l.name).sort()).toEqual(['car', 'selection', 'stay', 'tour', 'transfer']);
  });

  it('отказ проката и подбора человек видит с причиной', async () => {
    const r = await runTripRequest(all, { ...withCharter(), rentCar: refuse('Такой машины нет.'), createLead: refuse('Менеджер недоступен.') } as never);
    const said = humanChatConfirm(r.text);
    expect(said).toMatch(/Не создано: прокат машины — Такой машины нет\./);
    expect(said).toMatch(/Не создано: подбор тура — Менеджер недоступен\./);
  });

  it('прокат и подбор без других частей: созданы — «создана», отклонены — «не создана»', async () => {
    const { car, car_date_from, car_date_to, selection, name, phone, consent } = all;
    const two = { car, car_date_from, car_date_to, selection, name, phone, consent };
    expect(requestOutcome((await runTripRequest(two, deps() as never)).text).kind).toBe('created');
    const none = await runTripRequest(two, { ...deps(), rentCar: refuse('Такой машины нет.'), createLead: refuse('Менеджер недоступен.') } as never);
    expect(requestOutcome(none.text)).toMatchObject({ kind: 'not_created', reason: expect.stringContaining('прокат машины — Такой машины нет') });
  });
});

describe('сбой исполнителя части', () => {
  it('текст внутренней ошибки наружу не идёт; отказ исполнителя — как есть', async () => {
    const two = { tour: '36', tour_date: '2099-11-09', stay: 'Кутха', check_in: '2099-11-09', check_out: '2099-11-11', name: 'Тест', phone: '+79990000000', consent: true };
    const d = {
      ...deps(),
      bookTour: vi.fn(async () => { throw new Error('column "secret_col" does not exist'); }),
      requestStay: vi.fn(async () => { throw new McpUserError('Объект не принимает заявки.', 'stay_closed'); }),
    };
    const r = await runTripRequest(two, d as never);
    expect(r.text).not.toContain('secret_col');
    expect(r.text).toMatch(/— Тур: НЕ создано\. Внутренняя ошибка сервера — повторите позже\. Часть не создана\./);
    expect(r.text).toMatch(/— Жильё: НЕ создано\. Объект не принимает заявки\./);
  });
});

describe('повтор поездки (#3199, M11)', () => {
  const REPEAT = `${SEAT_REQUEST_DUPLICATE_TEXT} Запрос мест по туру "Мутновский вулкан" на 2099-11-09 не отправлен.`;
  const args = { tour: '36', tour_date: '2099-11-09', stay: 'Кутха', check_in: '2099-11-09', check_out: '2099-11-11', name: 'Тест', phone: '+70000000000', consent: true };

  it('все части уже отправлены раньше — шапка говорит «новых частей нет», а не «ни одна часть не создана»', async () => {
    const d = { ...deps(), bookTour: vi.fn(async () => REPEAT), requestStay: vi.fn(async () => REPEAT) };
    const r = await runTripRequest(args, d as never);
    expect(r.text).toMatch(/^Поездка TRIP-[A-Z0-9]+: новых частей нет — такие заявки уже отправлены раньше/);
    expect(r.text).not.toMatch(/ни одна часть не создана/);
    // Чат Кузьмича читает тот же ответ: заявки нет, причина — повтор.
    const o = requestOutcome(r.text);
    expect(o.kind).toBe('not_created');
    expect(o.kind === 'not_created' && o.reason).toMatch(/уже есть — повторно не отправляю/);
  });

  it('настоящий отказ — по-прежнему «ни одна часть не создана»', async () => {
    const d = { ...deps(), bookTour: vi.fn(async () => 'На 2099-11-09 у тура "Мутновский вулкан" нет свободных мест — заявка не создана.'), requestStay: vi.fn(async () => 'Жильё по запросу "Кутха" не найдено — заявка не создана.') };
    const r = await runTripRequest(args, d as never);
    expect(r.text).toMatch(/: ни одна часть не создана\./);
  });

  it('повтор одной части при отказе другой — шапка не говорит «уже отправлены»', async () => {
    const d = { ...deps(), bookTour: vi.fn(async () => REPEAT), requestStay: vi.fn(async () => 'Жильё по запросу "Кутха" не найдено — заявка не создана.') };
    const r = await runTripRequest(args, d as never);
    expect(r.text).toMatch(/: ни одна часть не создана\./);
  });
});

describe('kuzmich chat request plan', () => {
  const msg = 'Хочу забронировать рыбалку 15.11, нас 5 человек, меня зовут Иван, +7 999 123-45-67, согласен на обработку данных';
  it('parses contact', () => { expect(parseChatContact(msg)).toMatchObject({ name: 'Иван', phone: '+79991234567', consent: true }); });
  it('single tour → booking', () => {
    expect(planChatRequest(msg, { id: 36 }, { date: '2026-11-15', guests: 5 })).toMatchObject({ tool: 'create_booking_request', args: { tour: '36', participants: 5 } });
  });
  it('multi-intent → trip', () => {
    expect(planChatRequest(msg + ' и трансфер из аэропорта и проживание', { id: 36 }, { date: '2026-11-15', guests: 5 })?.tool).toBe('create_trip_request');
  });
  it('no consent → nothing', () => {
    expect(planChatRequest('рыбалка 15.11 Иван +79991234567', { id: 36 }, { date: '2026-11-15' })).toBeNull();
  });
});

describe('kuzmich chat: tour not resolved', () => {
  it('falls back to create_lead with date and people', () => {
    const p = planChatRequest('Хочу забронировать рыбалку 15.11, нас 2 человека, меня зовут Тест, +7 900 000-00-03, согласен', null, { date: '2026-11-15', guests: 2 });
    expect(p?.tool).toBe('create_lead');
    expect(String(p?.args.comment)).toContain('2026-11-15, 2 чел.');
  });
});

describe('chat contact: имя капсом', () => {
  it('«Меня зовут ТЕСТ Агент» распознаётся, заявка планируется', () => {
    const t = 'Хочу забронировать зимнюю рыбалку 15.11, нас 2. Меня зовут ТЕСТ Агент (не звонить), +7 900 000-00-03. Согласен.';
    expect(parseChatContact(t).name).toBe('ТЕСТ Агент');
    expect(planChatRequest(t, { id: 36 }, { date: '2026-11-15', guests: 2 })?.tool).toBe('create_booking_request');
  });
});


describe('chat: человеку — не агентский текст', () => {
  it('humanChatConfirm убирает ключ и инструкции агенту', async () => {
    const { humanChatConfirm } = await import('@/lib/kuzmich/chat-request');
    const t = 'Поездка TRIP-4A343C: создано частей 2 из 2.\n— Тур: создано. Ключ статуса заявки: abc — Ключ и ссылку не публикуйте. https://vedarai.ru/request-status#abc\n— Машина: создано. https://vedarai.ru/request-status#d-e\nСкажи человеку его языком: RU: ... ZH: 申请';
    const h = humanChatConfirm(t);
    expect(h).toContain('TRIP-4A343C (тур, транспорт)');
    expect(h).toContain('https://vedarai.ru/request-status#d-e');
    expect(h).not.toMatch(/не публикуйте|Скажи человеку|申请|недоступн/);
  });
  it('narrowToursByText: «зимнюю рыбалку 15.11» → ноябрь — январь', async () => {
    const { narrowToursByText } = await import('@/lib/ai/chat-booking-tour');
    const tours = [{ id: 4, title: 'Осенняя рыбалка (октябрь-ноябрь)' }, { id: 36, title: 'Зимняя рыбалка: ноябрь — январь' }, { id: 37, title: 'Зимняя рыбалка: январь — март' }];
    expect(narrowToursByText('Хочу забронировать зимнюю рыбалку 15.11, нас 2', tours)?.id).toBe(36);
    expect(narrowToursByText('рыбалка', tours)).toBeNull();
  });

  it('жильё на подбор: названные даты — как есть, оценённые и пустой выезд называются вслух', async () => {
    const base = { stay_wanted: true, check_in: '2026-11-15', name: 'Тест', phone: '+79990000000', consent: true, participants: 2 };
    const named = deps();
    await runTripRequest({ ...base, check_out: '2026-11-18' }, named as never);
    const namedComment = String((named.createLead.mock.calls[0] as unknown[])[0] ? ((named.createLead.mock.calls[0] as unknown[])[0] as { comment: string }).comment : '');
    expect(namedComment).toContain('заезд 2026-11-15, выезд 2026-11-18');
    expect(namedComment).not.toMatch(/ориентировочно|не назван/);

    const guessed = deps();
    await runTripRequest({ ...base, stay_dates_assumed: true }, guessed as never);
    const guessedComment = ((guessed.createLead.mock.calls[0] as unknown[])[0] as { comment: string }).comment;
    expect(guessedComment).toContain('заезд ориентировочно 2026-11-15');
    expect(guessedComment).toContain('выезд не назван, уточнить');
  });

  it('чат: заезд на подбор помечен оценкой, «3 ночи» даёт выезд', () => {
    const t = 'Хочу тур и пожить в гостинице 3 ночи. Меня зовут Анна, +7 999 000 00 00, согласна';
    const plan = planChatRequest(t, { id: 1 }, { date: '2026-11-15', guests: 2 });
    expect(plan?.args).toMatchObject({ stay_wanted: true, check_in: '2026-11-15', check_out: '2026-11-18', stay_dates_assumed: true });
  });
});

/**
 * Поездка по плану (аудит планировщика 07.11, M7): план читается один раз;
 * число людей, дата тура (по номеру тура из плана) и даты жилья, которых
 * агент не назвал, берутся из плана, и ответ это говорит; номер плана
 * уходит в каждую часть. План не прочитан — части идут без него, а агент
 * слышит это один раз за поездку.
 */
describe('create_trip_request по плану', () => {
  const PLAN = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
  const attached = {
    kind: 'attached' as const, planId: PLAN, plan: { v: 1 } as never,
    facts: { arrivalDate: '2027-07-10', departureDate: '2027-07-16', people: 3, tourDates: { '27': '2027-07-12' }, tourDateNotes: {}, tourNoFree: {} },
  };
  const base = { name: 'Тест', phone: '+79990000000', consent: true, plan_id: PLAN };
  const argsOf = (fn: ReturnType<typeof vi.fn>) => (fn.mock.calls[0] as unknown as [Record<string, unknown>])[0];

  it('адрес уведомлений доходит и до части «жильё», не только до тура (#4479)', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    await runTripRequest({ ...base, tour: '27', stay: 'Кутха', notify_url: 'https://hooks.agent-example.ru/in' }, d as never);
    expect(argsOf(d.bookTour)).toMatchObject({ notify_url: 'https://hooks.agent-example.ru/in' });
    expect(argsOf(d.requestStay)).toMatchObject({ notify_url: 'https://hooks.agent-example.ru/in' });
  });

  it('люди, дата тура и даты жилья — из плана; номер плана — в каждой части; сказано один раз', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    const r = await runTripRequest({ ...base, tour: '27', stay: 'Кутха' }, d as never);
    expect(d.readPlan).toHaveBeenCalledTimes(1);
    expect(argsOf(d.bookTour)).toMatchObject({ tour: '27', date: '2027-07-12', participants: 3, plan_id: PLAN });
    expect(argsOf(d.requestStay)).toMatchObject({ check_in: '2027-07-10', check_out: '2027-07-16', guests: 3, plan_id: PLAN });
    expect(r.text).toContain('Из плана взято: число людей — 3; дата тура — 2027-07-12; даты жилья — 2027-07-10 — 2027-07-16.');
    expect(r.text).not.toMatch(/Не хватает дат/);
  });

  it('названное агентом остаётся; из плана — только недостающее', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    const r = await runTripRequest({ ...base, participants: 5, tour: '27', tour_date: '2027-07-13' }, d as never);
    expect(argsOf(d.bookTour)).toMatchObject({ date: '2027-07-13', participants: 5 });
    expect(r.text).not.toMatch(/Из плана взято/);
  });

  it('тур не из плана по номеру — дата не подставляется, отказ «не хватает дат» прежний', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    const r = await runTripRequest({ ...base, tour: 'Горелый' }, d as never);
    expect(r.text).toContain('Не хватает дат: tour_date');
    expect(d.bookTour).not.toHaveBeenCalled();
  });

  it('план не найден — части без номера плана, агент слышит это один раз', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => ({ kind: 'missing' as const, planId: PLAN })) };
    const r = await runTripRequest({ ...base, participants: 2, tour: '27', tour_date: '2027-07-12', stay: 'Кутха', check_in: '2027-07-10', check_out: '2027-07-12' }, d as never);
    expect(argsOf(d.bookTour)).not.toHaveProperty('plan_id');
    expect(argsOf(d.requestStay)).not.toHaveProperty('plan_id');
    expect(r.text.match(/не найден \(неверный ID или плану больше 7 дней\)/g)).toHaveLength(1);
  });

  // Разбор планера 14.11 (Кузьмич/MCP-1): в день плана у тура мест нет — заявка
  // не на этот день (бронь отказала бы «нет свободных мест»), а на ближайшую
  // свободную дату из плана, и это сказано; свободной даты нет — спросить.
  it('в день плана мест нет — дата тура — ближайшая свободная, сказано почему', async () => {
    const shifted = { ...attached, facts: { ...attached.facts, tourDates: { '27': '2027-07-13' }, tourDateNotes: { '27': 'дата тура — 2027-07-13: в день плана 2027-07-11 мест нет, взята ближайшая свободная' } } };
    const d = { ...deps(), readPlan: vi.fn(async () => shifted) };
    const r = await runTripRequest({ ...base, tour: '27' }, d as never);
    expect(argsOf(d.bookTour)).toMatchObject({ tour: '27', date: '2027-07-13' });
    expect(r.text).toContain('дата тура — 2027-07-13: в день плана 2027-07-11 мест нет, взята ближайшая свободная');
  });

  it('в день плана мест нет и свободной даты нет — заявки нет, агенту сказано спросить дату', async () => {
    const none = { ...attached, facts: { ...attached.facts, tourDates: {}, tourNoFree: { '27': '2027-07-11' } } };
    const d = { ...deps(), readPlan: vi.fn(async () => none) };
    const r = await runTripRequest({ ...base, tour: '27' }, d as never);
    expect(d.bookTour).not.toHaveBeenCalled();
    expect(r.text).toContain('Не хватает дат: tour_date');
    expect(r.text).toContain('стоит на 2027-07-11, но мест в этот день нет');
  });

  // Разбор планера 14.11 (Кузьмич/MCP-8): «создано частей 2 из 2» читалось
  // как заказ всего плана, а оператор второго тура заявки не получал.
  it('в плане два тура, заявка на один — второй назван, заявки по нему нет', async () => {
    const two = { ...attached, facts: { ...attached.facts, tourDates: { '27': '2027-07-12', '15': '2027-07-14' } } };
    const d = { ...deps(), readPlan: vi.fn(async () => two) };
    const r = await runTripRequest({ ...base, tour: '27' }, d as never);
    expect(d.bookTour).toHaveBeenCalledTimes(1);
    expect(r.text).toContain('В плане есть и другие туры (ID15) — по ним заявки нет');
  });

  it('в плане один тур, он и заказан — строки о других турах нет', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    const r = await runTripRequest({ ...base, tour: '27' }, d as never);
    expect(r.text).not.toContain('другие туры');
  });

  it('без plan_id план не читается', async () => {
    const d = { ...deps(), readPlan: vi.fn(async () => attached) };
    await runTripRequest({ name: 'Тест', phone: '+79990000000', consent: true, tour: '27', tour_date: '2027-07-12' }, d as never);
    expect(d.readPlan).not.toHaveBeenCalled();
  });
});
