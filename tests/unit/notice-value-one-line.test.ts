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
import { managerUndeliveredText } from '@/lib/requests/answer-notice-text';
import { createBooking } from '@/lib/kuzmich/core';
import { stayRequestTexts } from '@/lib/stay/stay-request';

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
      { leadId: ID, partnerName: 'Компания', tourTitle: 'Горелый', price: null, date: '2027-07-01', people: 2, url: 'https://vedarai.ru/x', tried: [] },
      { name: X('Иван'), phone: PHONE },
    ),
    'ответ не дошёл': () => managerUndeliveredText(
      { leadId: ID, kind: 'tour', tourTitle: 'Горелый', date: '2027-07-01', people: 2, operatorName: 'Компания', answer: 'confirm', reason: null } as unknown as Parameters<typeof managerUndeliveredText>[0],
      { name: X('Иван'), phone: PHONE }, [], [],
    ),
  };
  for (const [name, build] of Object.entries(builders)) {
    it(name, () => { const r = build(); honest([r.text, r.stub ?? ''], name); });
  }
});
