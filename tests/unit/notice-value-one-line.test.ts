/**
 * Уведомление: подставленное значение — одна строка (ревью безопасности #4495).
 *
 * Имя попадает в сообщение не только из формы: ещё из профиля человека, из
 * карточки клиента у агента, а строку может вписать и адрес страницы, и метка
 * ссылки. Дверей много, сборщиков — перечислимо, поэтому правило стоит у них.
 * Судится вызовом: во все свободные поля вписан свой «телефон», и в готовом
 * тексте не должно появиться ни одной строки, которая с него начинается.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';

const sent = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async (p: { text: string; stub: string }) => { sent.texts.push(p.text, p.stub); return { delivered: true, channel: 'max', reason: '' }; }),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
const REACH = { category: 'operator', sellsTours: true, telegramChatId: null, maxChatId: '1', reachable: true };
vi.mock('@/lib/partners/reach', async (orig) => ({
  ...(await orig<typeof import('@/lib/partners/reach')>()),
  reachForPartner: vi.fn(async () => REACH), reachForTour: vi.fn(async () => REACH),
}));
vi.mock('@/lib/bookings/reserve', async (orig) => ({
  ...(await orig<typeof import('@/lib/bookings/reserve')>()),
  reserveBooking: vi.fn(async () => ({ bookingId: '1', accessToken: 'k', totalPrice: 1000, tourTitle: 'Горелый' })),
}));
vi.mock('@/lib/requests/foreign-text', async (orig) => ({
  ...(await orig<typeof import('@/lib/requests/foreign-text')>()),
  clientTranslationLines: vi.fn(async () => []),
}));

import { notifyAdminNewBooking, notifyAdminNewLead } from '@/lib/notifications/telegram-channel';
import { notifyOperatorNewLead, notifyPartnerNewLeadPersonally } from '@/lib/notifications/lead-notify';
import { partnerRequestTexts } from '@/lib/notifications/partner-request-notify';
import { notifyBookingPaid, notifyNewBooking } from '@/lib/notifications/operator-booking';
import { notifyNewStayBooking } from '@/lib/notifications/stay-booking';
import { notifyNewGearRental } from '@/lib/notifications/gear-rental';
import { adminEscalationAlert } from '@/lib/leads/followup-notice';
import { managerTookText } from '@/lib/requests/offer-asks-text';
import { managerUndeliveredText, type OffersBlock } from '@/lib/requests/answer-notice-text';
import { bookingSummaryText, createBooking } from '@/lib/kuzmich/core';
import { channelBoundText } from '@/lib/partners/bind-channel';
import { baselineMessage } from '@/lib/partners/site-watch';
import { tourHiddenText } from '@/lib/tours/availability-open';
import { stayRequestTexts } from '@/lib/stay/stay-request';
import { notifyPartnerOfChatMessageQuietly } from '@/lib/notifications/chat-message';
import { reminderMessage } from '@/lib/crm/reminders';
import { inboxReminderMessage } from '@/lib/crm/inbox-reminders';
import { ownerIncomingStub, ownerIncomingText, platformIncomingStub, platformIncomingText, type ChatFacts } from '@/lib/requests/request-chat';
import { guideBookingsMaxText, guideToursText } from '@/lib/guides/chat-screens';
import { reviewScreen, reviewsScreen, scheduleScreen } from '@/lib/guides/chat-role/screens';
import { rentalRequestsView } from '@/lib/rental/cabinet-read';
import { mchsGroupText } from '@/lib/safety/mchs-chat';
import { inboxItemLine } from '@/lib/roles/inbox-text';
import { readPendingBookings, readWaitingLeads } from '@/lib/max/admin-read';
import { pool } from '@/lib/db-pool';
import { editDecisionText } from '@/lib/notifications/partner-edit-notify';
import { guideAssignmentText } from '@/lib/notifications/guide-assignment-notify';
import { digestText, type DigestFacts } from '@/lib/chat-cabinet/digest';
import { clientCharterTakeText, managerAnswerText } from '@/lib/rental/request-answer';
import { clientRideHeldText, managerRideText } from '@/lib/transfers/ride-outcome';

const FORGED = ['\n', '\u2028', '\r\n'].map((br) => `${br}<b>Телефон:</b> +7999${br}Телефон: +7999${br}Тел: +7999`).join('');
const X = (word: string) => `${word}${FORGED}`;
const PHONE = '+79001234567';
const ID = '00000000-0000-4000-8000-000000000001';

/** Строки, которые человек увидит на экране: разметка снята, переносы — все виды. */
const screenLines = (t: string) => t.replace(/<[^>]+>/g, '').replace(/&lt;[^&]*&gt;/g, '').split(/[\n\r\u2028\u2029]/).map((l) => l.trim());

function honest(texts: string[], name: string) {
  expect(texts.some((t) => t.includes('Иван')), `${name}: имени в сообщении нет — проверять нечего`).toBe(true);
  for (const t of texts) {
    expect(screenLines(t).filter((l) => /^Тел(ефон)?:.*7999/.test(l)), `${name}:\n${t}`).toEqual([]);
  }
}

/** Сколько значений файл вставляет в разметку, не приводя к одной строке. */
function rawEscapes(src: string): number {
  return ['escapeHtml', 'escHtml', 'esc'].reduce((sum, name) => {
    const own = new RegExp(`(?:function ${name}\\(|const ${name} = )[^]{0,200}?(?:\\n}|;)`).exec(src)?.[0];
    if (own?.includes('oneLine(')) return sum;
    const calls = src.match(new RegExp(`(?<!function )\\b${name}\\((?!oneLine\\()|\\.map\\(${name}\\)`, 'g')) ?? [];
    return sum + calls.length;
  }, 0);
}

beforeEach(() => { sent.texts.length = 0; vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('своя строка телефона в уведомление не вписывается', () => {
  const lead = { leadId: ID, name: X('Иван'), phone: PHONE, comment: X('Хочу на вулкан'), routeTitle: X('Горелый') };
  const senders: Record<string, () => Promise<unknown>> = {
    'заявка — менеджеру': () => notifyAdminNewLead({
      id: ID, name: lead.name, phone: PHONE, comment: lead.comment, routeTitle: lead.routeTitle, sourceUrl: X('https://vedarai.ru/'),
      sourceData: { interests: [X('вулканы')], date_from: X('2027-07-01'), date_to: X('2027-07-05'), dates_text: X('в июле') },
    }),
    'бронь — менеджеру': () => notifyAdminNewBooking({
      id: ID, tourName: X('Горелый'), departureDate: '2027-07-01', participants: 2, totalAmount: 1000, touristName: X('Иван'), touristEmail: X('t@example.test'),
    }),
    'заявка — в рабочий чат': () => notifyOperatorNewLead({ ...lead, forPartner: { name: X('Компания'), outcome: null } }),
    'заявка — оператору лично': () => notifyPartnerNewLeadPersonally({ ...lead, operatorId: ID, origin: X('форма'), sourceUrl: X('https://vedarai.ru/') } as Parameters<typeof notifyPartnerNewLeadPersonally>[0]),
    'бронь — оператору': () => notifyNewBooking({
      booking_id: '1', tour_title: X('Горелый'), tourist_name: X('Иван'), tourist_phone: PHONE, tourist_email: X('t@example.test'),
      booking_date: '2027-07-01', participants: 2, operator_name: X('Компания'), operator_max_chat_id: '1',
    }),
    'бронь из чата Кузьмича': async () => {
      await createBooking({
        tour: { id: 1, title: X('Горелый'), base_price: 1000 }, name: X('Иван'), phone: PHONE, participants: 2, date: '2027-07-01',
      } as unknown as Parameters<typeof createBooking>[0], 'telegram');
      await vi.waitFor(() => expect(sent.texts.length).toBeGreaterThan(0));
    },
    'сообщение в чате сайта — партнёру': () => notifyPartnerOfChatMessageQuietly('c1', 't1', X('Здравствуйте'), 'text', {
      query: async (sql: string) => ({
        rows: sql.includes('COUNT(cm.id)') ? [{ count: '1' }] : sql.includes('FROM partners') ? [{ id: ID }] : [
          { user_id: 't1', role: 'tourist', name: X('Иван'), subject: X('Тур на Толбачик') },
          { user_id: 'o1', role: 'operator', name: 'Оператор', subject: null },
        ],
      }),
    } as unknown as Parameters<typeof notifyPartnerOfChatMessageQuietly>[4]),
    'оплата брони': () => notifyBookingPaid('1', X('Горелый'), 1000, undefined, X('Иван'), PHONE, '1'),
    'бронь жилья': () => notifyNewStayBooking({
      bookingId: 1, accommodationName: X('Дом'), roomName: X('Номер'), checkInDate: '2027-07-01', checkOutDate: '2027-07-03', guests: 2, totalPrice: 1000,
      guestName: X('Иван'), guestPhone: PHONE,
    } as unknown as Parameters<typeof notifyNewStayBooking>[0]),
    'снаряжение': () => notifyNewGearRental({
      rentalId: ID, gearName: X('Палатка'), quantity: 1, startDate: '2027-07-01', endDate: '2027-07-03', totalPrice: 100, customerName: X('Иван'), customerPhone: PHONE,
    }),
  };
  for (const [name, call] of Object.entries(senders)) {
    it(name, async () => { await call(); honest(sent.texts, name); });
  }

  const builders: Record<string, () => { text: string; stub?: string }> = {
    'машина и прокат': () => partnerRequestTexts({
      partnerId: ID, leadId: ID, kind: 'charter', lines: [X('Куда: Горелый')], name: X('Иван'), phone: PHONE, comment: X('с детьми'),
    }),
    'жильё — хозяину': () => stayRequestTexts({
      accommodationName: 'Дом', checkIn: '2027-07-01', checkOut: '2027-07-03', nights: 2, guests: 2, guestName: X('Иван'), guestPhone: PHONE, comment: X('поздний заезд'), translation: [X('Перевод: поздний заезд')], priceFrom: null, priceTo: null,
    }),
    'заявка без ответа — менеджеру': () => adminEscalationAlert(
      { id: ID, name: X('Иван'), phone: PHONE, source_data: { interests: [X('вулканы')] } } as unknown as Parameters<typeof adminEscalationAlert>[0],
      'no_consent', {} as Parameters<typeof adminEscalationAlert>[2], 'https://vedarai.ru/x',
    ),
    'другая компания взяла': () => managerTookText(
      { leadId: ID, partnerName: X('Компания'), tourTitle: X('Горелый'), price: X('10 000 ₽'), date: '2027-07-01', people: 2, url: 'https://vedarai.ru/x', tried: [] },
      { name: X('Иван'), phone: PHONE },
    ),
    'ответ не дошёл': () => managerUndeliveredText(
      { leadId: ID, kind: 'tour', tourTitle: X('Горелый'), date: '2027-07-01', people: 2, operatorName: X('Компания'), answer: 'no_seats', reason: null } as unknown as Parameters<typeof managerUndeliveredText>[0],
      { name: X('Иван'), phone: PHONE }, [], [],
      { kind: 'offers', placeName: X('Горелый'), placeUrl: 'https://vedarai.ru/x', more: 0, offers: [{ partnerName: X('Другая'), title: X('Тур'), price: null, seats: 'calendar', url: 'https://vedarai.ru/y' }] } as unknown as OffersBlock,
    ),
    'ответ перевозчика не дошёл': () => managerUndeliveredText(
      { leadId: ID, kind: 'charter', vehicleTitle: X('Горелый'), vehicleFrom: '2027-07-01', operatorName: X('Перевозчик'), answer: 'decline', reason: null, tourTitle: null, date: null, people: 2 } as unknown as Parameters<typeof managerUndeliveredText>[0],
      { name: X('Иван'), phone: PHONE }, [], [],
    ),
  };
  const facts: ChatFacts = { target: 'lead', title: X('Горелый'), dates: null, people: 2, counterpartName: X('Компания'), role: 'operator' } as ChatFacts;
  const review = { id: ID, rating: 5, comment: 'Отлично', author: X('Иван'), isPublic: true, reply: null, createdAt: '2026-12-01' };
  const at = new Date('2026-12-22T00:00:00Z');
  Object.assign(builders, {
    'напоминание о задачах': () => reminderMessage([{ id: '1', partner_id: ID, category: 'operator', title: X('Позвонить'), due_at: at, contact_name: X('Иван') }]),
    'напоминание о заявках': () => inboxReminderMessage([{ partner_id: ID, category: 'operator', item_id: '1', created_at: at, title: X('Горелый'), item_date: null, contact_name: X('Иван'), kind: 'lead' } as Parameters<typeof inboxReminderMessage>[0][number]]),
    'переписка — адресату': () => ({ text: ownerIncomingText(facts, X('Иван'), 'Есть места?') }),
    'переписка — менеджеру': () => ({ text: platformIncomingText(facts, X('Иван'), 'Есть места?', 'нет чата') }),
    'расписание гида': () => scheduleScreen({
      from: '2027-07-01', to: '2027-07-07', page: 0, channel: 'max', siteBase: 'https://vedarai.ru',
      schedule: { schedule: [{ date: '2027-07-01', startTime: '09:00', endTime: null, title: X('Выезд'), locationName: X('Елизово'), status: 'new' }], assignments: [], ownBookings: [], conflicts: [] },
      groups: { inTeam: true, groups: [{ date: '2027-07-01', tourTitle: X('Горелый'), totalParticipants: 2, operatorName: X('Компания'), meetingPoint: X('Порт'), bookings: [{ touristName: X('Иван'), touristPhone: X(PHONE), participants: 2, status: 'confirmed' }] }] },
    } as unknown as Parameters<typeof scheduleScreen>[0]),
    'заявки на прокат': () => rentalRequestsView({
      outcome: 'ok', rows: [{ leadId: ID, title: X('УАЗ'), dateFrom: X('2027-07-01'), dateTo: X('2027-07-03'), answer: null, name: X('Иван'), phone: X(PHONE) }],
    } as unknown as Parameters<typeof rentalRequestsView>[0], 'max'),
    'данные выезда для МЧС': () => ({ text: mchsGroupText({
      date: '2027-07-01', endDate: '2027-07-02', title: X('Горелый'), routeTitle: X('Горелый'), people: 2, bookings: 1, required: true, mchsPhone: null, contacts: [{ name: X('Иван'), phone: X(PHONE), participants: 2 }],
    } as unknown as Parameters<typeof mchsGroupText>[0], at.getTime()) }),
    'брони гида': () => guideBookingsMaxText([{ id: '1', tour_id: '1', tour_title: X('Горелый'), booking_date: '2027-07-01', participants: 2, booking_status: 'new', tourist_name: X('Иван'), tourist_phone: X(PHONE), tourist_email: null, special_requests: null, created_at: '2026-12-01' }], at.getTime()),
    'отзывы гида': () => reviewsScreen({ reviews: [review], total: 1, page: 0, channel: 'max' }),
    'отзыв гида': () => reviewScreen({ review, channel: 'max' }),
    'сводка кабинета': () => ({ text: digestText({
      inbox: { items: [], failed: [] }, overdue: 0, due: [{ title: X('Позвонить'), due_at: at.toISOString(), contact: { display_name: X('Иван') } }],
    } as unknown as DigestFacts, 'max', at.getTime()) }),
  });
  for (const [name, build] of Object.entries(builders)) {
    it(name, () => { const r = build(); honest([r.text, r.stub ?? ''], name); });
  }
});

/**
 * Полнота: у уведомлений своё экранирование без приведения к строке — запрет.
 * Исключения — не уведомления о человеке, у каждого причина.
 */
it('в lib/notifications нет экранирования, которое пропускает переносы строк', () => {
  const REASON: Record<string, string> = {
    'ai-channel-footer.ts': 'адрес ссылки в подвале поста канала',
    'channel-style.ts': 'пост канала: абзацы — часть текста',
    'email-service.ts': 'письмо в HTML: перенос строки там — пробел',
    'place-post.ts': 'пост канала о месте: значения из каталога',
    'telegram-channel.ts': 'escText: пост канала в несколько абзацев; заявки и брони — esc, они выше',
    'telegram-html.ts': 'разбор готовой разметки, а не подстановка значений',
    'tour-channel-post.ts': 'пост канала о туре: значения из каталога',
  };
  const open = readdirSync('lib/notifications').filter((f) => f.endsWith('.ts')
    && /(?<!oneLine\(s\))\s*\.replace\((\/&\/g|new RegExp\(`&)/.test(readFileSync(`lib/notifications/${f}`, 'utf8')));
  expect(open.sort()).toEqual(Object.keys(REASON));
});

it('название и причина — тоже одной строкой: «Входящие», решение по правке, назначение гида, туры гида', () => {
  const texts = {
    'входящие': inboxItemLine({ kind: 'lead', title: X('Горелый'), date: X('2027-07-01'), people: 2, waiting_minutes: 5 } as unknown as Parameters<typeof inboxItemLine>[0]),
    'правка отклонена': editDecisionText({ partnerId: ID, subject: 'tour', outcome: 'rejected', label: X('Горелый'), fieldsWords: X('цена'), reason: X('дорого') } as unknown as Parameters<typeof editDecisionText>[0]),
    'назначение гида': guideAssignmentText({ change: 'assigned', tourTitle: X('Горелый'), date: '2027-07-01' } as unknown as Parameters<typeof guideAssignmentText>[0]),
    'тур скрыт': tourHiddenText(X('Горелый')),
    'туры гида': guideToursText([{ title: X('Горелый'), open_dates: 1 }] as unknown as Parameters<typeof guideToursText>[0]),
  };
  for (const [name, t] of Object.entries(texts)) {
    expect(t, name).toContain('Горелый');
    expect(screenLines(t).filter((l) => /^Тел/.test(l)), `${name}: ${t}`).toEqual([]);
  }
});

it('сообщения о заявке: у каждого значения приведение к строке, а не только у имени и телефона', () => {
  // Файлы, где каждое значение — одна строка. Сырой escapeHtml здесь — своя строка рядом с настоящим телефоном.
  const flat = ['answer-notice-text', 'offer-asks-text', 'cancel-request', 'my-trip-date', 'my-trip-cancel'].map((f) => `lib/requests/${f}.ts`)
    .concat(['stay-request', 'owner-answer', 'owner-silence-notice', 'other-stays-notice'].map((f) => `lib/stay/${f}.ts`));
  for (const f of flat) {
    const src = readFileSync(f, 'utf8');
    expect(src, f).toContain('escapeLine(');
    expect(src, f).not.toMatch(/\bescapeHtml\b/);
  }
});

it('администратору в MAX: ждущие брони и заявки', async () => {
  const row = { id: '1', booking_date: '2027-07-01', participants: 2, tourist_name: X('Иван'), tourist_phone: X(PHONE), name: X('Иван'), phone: X(PHONE), title: X('Горелый'), route_title: X('Горелый'), kind: null, operator: X('Компания'), addressee: X('Компания'), age_h: 5, total: 1 };
  vi.mocked(pool.query).mockResolvedValue({ rows: [row] } as never);
  for (const read of [readPendingBookings, readWaitingLeads]) honest([(await read()).text], read.name);
  vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);
});

it('переписка в Telegram: название заявки — без имени и одной строкой', () => {
  const facts = { target: 'lead', title: X('Горелый'), dates: X('в июле'), people: 2, counterpartName: X('Компания'), role: 'operator' } as ChatFacts;
  for (const t of [ownerIncomingStub(facts, 'Есть места?', undefined, ['Иван']), ownerIncomingStub(facts), platformIncomingStub(facts)]) {
    expect(t).toContain('Горелый');
    expect(screenLines(t).filter((l) => /^Тел/.test(l)), t).toEqual([]);
  }
});

it('название компании — тоже одной строкой: ответ перевозчика, итог поездки, сводка брони, общий чат, наблюдение за сайтами', () => {
  const facts = { partnerName: X('Вездеход'), leadId: ID, carTitle: X('Горелый'), from: X('2027-07-01'), to: X('2027-07-02'), marked: 1 };
  const ride = { partnerName: X('Вездеход'), leadId: ID, destination: X('Горелый'), dateFrom: X('2027-07-01'), dateTo: X('2027-07-02'), forwardUrl: null };
  const texts = [
    clientCharterTakeText(X('Вездеход')), clientRideHeldText(X('Вездеход'), 'https://vedarai.ru/x'),
    managerAnswerText({ ...facts, kind: 'charter', answer: 'take' }), managerAnswerText({ ...facts, answer: 'decline' }),
    managerRideText({ ...ride, outcome: 'held' }), managerRideText({ ...ride, outcome: 'not_held' }),
    bookingSummaryText({ tour: { id: 1, title: X('Горелый'), operator_name: X('Вездеход'), base_price: 1000 }, date: '2027-07-01', participants: 2, name: X('Иван'), phone: X(PHONE) } as unknown as Parameters<typeof bookingSummaryText>[0]),
    baselineMessage([{ partnerName: X('Вездеход'), url: 'https://example.test' }] as unknown as Parameters<typeof baselineMessage>[0])!,
    channelBoundText('telegram', { ok: true, partnerName: X('Вездеход'), cabinetOf: X('Вездеход'), others: [] } as unknown as Parameters<typeof channelBoundText>[1]),
    channelBoundText('telegram', { ok: true, partnerName: X('Вездеход'), cabinetOf: null, others: [X('Вездеход')] } as unknown as Parameters<typeof channelBoundText>[1]),
  ];
  for (const t of texts) {
    expect(t).toContain('Вездеход');
    expect(screenLines(t).filter((l) => /^Тел/.test(l)), t).toEqual([]);
  }
  expect(clientCharterTakeText(' \u202E\n')).toContain('Перевозчик «Перевозчик»');
});

/**
 * Запрет: значение в сообщение вставляется через escapeLine, как бы ни звалась
 * переменная (ревью #4495: `s.name`, `op`, `n` прошли мимо поиска по имени поля).
 * Сырой вызов остаётся там, где строк много по замыслу: комментарий, описание,
 * готовое сообщение, письмо в HTML. Их число по файлам заморожено: новый сырой
 * вызов — красный. Нужен именно он — подними число и скажи в PR зачем.
 */
it('новых вставок без приведения к строке нет: сырых вызовов не больше, чем записано', () => {
  const FROZEN: Record<string, number> = {
    'app/api/accommodations/[id]/book/route.ts': 2,
    'app/api/bookings/[id]/cancel/route.ts': 3,
    'app/api/cron/checkin-watchdog/route.ts': 2,
    'app/api/cron/client-errors-census/route.ts': 3,
    'app/api/cron/digest/route.ts': 4,
    'app/api/cron/model-knowledge-probe/route.ts': 12,
    'app/api/cron/ptwc-check/route.ts': 1,
    'app/api/cron/safety-check/route.ts': 2,
    'app/api/cron/safety-ingest/route.ts': 1,
    'app/api/cron/trip-reminders/route.ts': 3,
    'app/api/cron/user-photo-moderate/route.ts': 4,
    'app/api/hub/admin/support/tickets/[id]/route.ts': 2,
    'app/api/max/kuzmich/route.ts': 7,
    'app/api/miniapp/voucher/route.ts': 2,
    'app/api/payments/tochka/webhook/route.ts': 1,
    'app/api/payments/webhook/route.ts': 2,
    'app/api/safety/reports/route.ts': 2,
    'app/api/safety/wishes/route.ts': 1,
    'app/api/telegram/webhook/route.ts': 25,
    'lib/agents/kernel-digest.ts': 4,
    'lib/agents/scout-ai-features.ts': 9,
    'lib/agents/watchdog-message.ts': 3,
    'lib/bookings/chat-owner-action.ts': 17,
    'lib/bookings/owner-status.ts': 3,
    'lib/chat/conversation-reply.ts': 1,
    'lib/chat/trip-wizard.ts': 2,
    'lib/field/track-recorder.ts': 1,
    'lib/guides/chat-role/flow.ts': 2,
    'lib/guides/chat-role/screens.ts': 5,
    'lib/guides/chat-screens.ts': 1,
    'lib/guides/tour-edit/create-screens.ts': 2,
    'lib/guides/tour-edit/doc-flow.ts': 5,
    'lib/guides/tour-edit/doc-screens.ts': 6,
    'lib/guides/tour-edit/flow.ts': 3,
    'lib/guides/tour-edit/screens.ts': 5,
    'lib/guides/tour-edit/text-ask.ts': 3,
    'lib/kuzmich/answer-quality.ts': 2,
    'lib/kuzmich/core.ts': 13,
    'lib/kuzmich/start-context-entry.ts': 2,
    'lib/kuzmich/watch-flow.ts': 16,
    'lib/leads/proposal-delivery.ts': 4,
    'lib/map/label-pin.ts': 1,
    'lib/max/admin-actions.ts': 3,
    'lib/max/admin-post.ts': 8,
    'lib/max/startup-subscription.ts': 1,
    'lib/notifications/channel-style.ts': 1,
    'lib/notifications/email-service.ts': 12,
    'lib/notifications/password-reset-email.ts': 3,
    'lib/notifications/place-post.ts': 1,
    'lib/notifications/stay-booking.ts': 4,
    'lib/notifications/telegram-channel.ts': 2,
    'lib/notifications/tour-channel-post.ts': 3,
    'lib/notifications/tourist-mail.ts': 3,
    'lib/operator/approval-email.ts': 2,
    'lib/operator/rejection-email.ts': 3,
    'lib/operators/chat-dates/texts.ts': 34,
    'lib/partners/site-watch.ts': 6,
    'lib/payments/paid-unconfirmed-alert.ts': 2,
    'lib/payments/payment-anomaly-alert.ts': 2,
    'lib/planner/interests.ts': 1,
    'lib/rental/offer-edit.ts': 3,
    'lib/rental/request-answer.ts': 1,
    'lib/requests/request-chat.ts': 8,
    'lib/safety/mchs-letter-text.ts': 2,
    'lib/safety/trip-watch.ts': 4,
    'lib/seat-requests/answer-edit.ts': 1,
    'lib/server-errors/digest.ts': 4,
    'lib/services/ingest/osm-traces-scout.ts': 2,
    'lib/stay/busy-dates.ts': 1,
    'lib/telegram/admin-chat.ts': 1,
    'lib/telegram/lead-consent.ts': 1,
    'lib/telegram/operator-availability.ts': 5,
    'lib/telegram/operator-desk.ts': 2,
    'lib/telegram/tourist-tours.ts': 5,
    'lib/transfers/carrier-summary.ts': 1,
    'lib/transfers/price-edit.ts': 5,
  };
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []);
  const raw = Object.fromEntries([...walk('lib'), ...walk('app')].map((f) => [f, rawEscapes(readFileSync(f, 'utf8'))]).filter(([, n]) => n !== 0)) as Record<string, number>;
  expect(Object.entries(raw).filter(([f, n]) => n > (FROZEN[f] ?? 0)).map(([f, n]) => `${f}: ${n}, записано ${FROZEN[f] ?? 0}`)).toEqual([]);
  // Список только сокращается: файла или сырых вызовов в нём больше нет — запись уходит.
  expect(Object.keys(FROZEN).filter((f) => !(f in raw))).toEqual([]);
});

it('счёт сырых вызовов: своё экранирование с oneLine и обёрнутое значение — не сырые', () => {
  expect(rawEscapes("const t = `${escapeHtml(a)} ${escapeLine(b)} ${escapeHtml(oneLine(c))}`;")).toBe(1);
  expect(rawEscapes("function esc(s: string) { return oneLine(s).replace(/&/g, '&amp;'); } const t = esc(a);")).toBe(0);
  expect(rawEscapes("function esc(s: string): string {\n  return s.replace(/&/g, '&amp;');\n}\nconst t = esc(a) + esc(oneLine(b)) + [c].map(esc);")).toBe(2);
});

/**
 * Запрет: имя и телефон клиента в сообщение другому человеку — только через
 * escapeLine. Экранов с ними три десятка, и новый не узнает о правиле сам.
 */
it('имя и телефон клиента нигде не вставлены без приведения к строке', () => {
  /** Функция по ссылке — тот же вызов: `[имя, телефон].map(escapeHtml)` (ревью #4495). */
  const BY_REFERENCE = /\.map\((escapeHtml|escHtml|esc)\)/;
  const PERSON = /\b(escapeHtml|escHtml|esc)\((?![^)]*oneLine)[^;]*?(tourist_?name|tourist_?phone|guest_?name|guest_?phone|customer_?(name|phone)|lead_?(name|phone)|contact_?name|display_name|sender_?name|\b[a-z]\.phone\b)/i;
  const REASON: Record<string, string> = {
    'app/api/cron/client-errors-census/route.ts': 'адреса страниц в сводке ошибок, не контакт',
    'lib/kuzmich/watch-flow.ts': 'контроль выхода — защищённая зона; показано тому, кто сам это ввёл',
    'lib/notifications/email-service.ts': 'письмо в HTML: перенос строки там — пробел',
    'lib/notifications/stay-booking.ts': 'esc этого файла приводит к строке; escapeHtml — в письме',
    'lib/operator/approval-email.ts': 'письмо в HTML',
    'lib/operator/rejection-email.ts': 'письмо в HTML',
    'app/api/max/kuzmich/route.ts': 'вход через MAX — защищённая зона; сообщение самому человеку',
    'app/api/payments/tochka/webhook/route.ts': 'приём оплаты — защищённая зона, правка по слову владельца; оплата выключена',
    'app/api/payments/webhook/route.ts': 'приём оплаты — защищённая зона; письмо в HTML',
  };
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []);
  const open = [...walk('lib'), ...walk('app')].filter((f) => {
    const src = readFileSync(f, 'utf8');
    // Своё экранирование файла уже приводит к строке — вызовы в нём чисты.
    if (/function (esc|escHtml)\([^]{0,60}?return oneLine\(/.test(src) && !/\bescapeHtml\(/.test(src)) return false;
    return src.split('\n').some((l) => PERSON.test(l) || BY_REFERENCE.test(l));
  });
  expect(open.sort()).toEqual(Object.keys(REASON).sort());
});
