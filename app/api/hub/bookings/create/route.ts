import { oneLine } from '@/lib/security/one-line';
import { normalizeToolHeadcount } from '@/lib/agent/headcount';
/**
 * POST /api/hub/bookings/create
 * Бронь тура с формы Ведара + уведомление оператору. Без токена формы — ссылка на /confirm (#4477).
 */

import { NextRequest, NextResponse } from 'next/server';
import { reserveBooking, ReserveError } from '@/lib/bookings/reserve';
import { loadTourCard } from '@/lib/tours/tour-detail-query';
import { z } from 'zod';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { notifyOperatorOfNewBooking } from '@/lib/bookings/notify-operator';
import { sendTouristMail } from '@/lib/notifications/tourist-mail';
import { requireLeadSession } from '@/lib/leads/lead-session';
import { getPublicBaseUrl } from '@/lib/config';
import { bookingConsentSource, buildConsentRecord } from '@/lib/legal/pd-consent';
import { claimBookingFormToken } from '@/lib/bookings/form-token';
import { CONFIRM_REQUIRED_CODE, draftDirectCall } from '@/lib/bookings/direct-call-draft';
import { isSelfVisit } from '@/lib/analytics/self-visit';
import { notifyTouristBookingCreated } from '@/lib/telegram/booking-notify';
import { autoConfirmIfAllowed } from '@/lib/bookings/auto-confirm';
import { escapeLine } from '@/lib/text/escape-html';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { recordFunnelEvent, visitorFromHeaders } from '@/lib/funnel/record';
import type { BookingRejectReason } from '@/lib/funnel/steps';
import { MAX_TRIP_DAYS, tripDatesLabel } from '@/lib/tours/trip-days';

export const dynamic = 'force-dynamic';

const bookingCreateLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });

/**
 * Дата в прошлом — единственная проверка, которая остаётся здесь: она о ФОРМЕ
 * запроса, а не о занятости тура. Все отказы по существу (нет тура, дата
 * закрыта оператором, мест не осталось) формулирует `reserveBooking` — там же,
 * где они устанавливаются, одинаково для формы и для Кузьмича.
 */
const DATE_PAST_MESSAGE = 'Выбранная дата уже прошла. Укажите будущую дату.';

const BookingSchema = z.object({
  // coerce: id тура — bigint, и pg отдаёт его строкой; форма шлёт то, что
  // получила (#1769: 400 «expected number, received string» у всех заявок).
  tour_id:            z.coerce.number().int().positive({ message: 'Укажите тур' }).optional(),
  /** Адрес тура (slug из /catalog/tours/<slug>) — внешним агентам числовой id знать не обязательно. */
  tour_slug:          z.string().regex(/^[a-z0-9][a-z0-9-]{1,120}$/, 'Неверный адрес тура').optional(),
  tourist_name:       z.string().overwrite(oneLine).min(2, 'Имя: минимум 2 символа').max(255),
  tourist_email:      z.string().email('Неверный формат email').optional(),
  tourist_phone:      z.string().min(10, 'Телефон слишком короткий').max(20),
  participants_count: z.number().min(1, 'Минимум 1 участник').max(100),
  booking_date:       z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Формат даты: YYYY-MM-DD'),
  /** Срок в днях — у туров с ценой «за день» (lib/tours/trip-days). */
  days:               z.coerce.number().int().min(1, 'Минимум 1 день').max(MAX_TRIP_DAYS, `Не больше ${MAX_TRIP_DAYS} дней`).optional(),
  special_requests:   z.string().max(2000).optional(),
  /**
   * Согласие на обработку ПД. У эндпоинта пять клиентов: форма тура, корзина,
   * страница Кузьмича, виджет Кузьмича и подборка `/p/[code]`; галочка есть у
   * всех пяти. Отсутствие согласия записывается как NULL — «не спрашивали», а
   * не «отказано» (§4.0).
   */
  pd_consent:         z.boolean().optional(),
  /**
   * Код агентской ссылки (`KH-AGT-...`), пойманный ReferralCapture и
   * запомненный на 30 дней. Живость кода решает reserveBooking внутри
   * транзакции: плохой код даёт бронь без атрибуции, а не отказ туристу.
   */
  referral_code:      z.string().trim().max(32).optional(),
  /** Токен формы (`POST /api/hub/bookings/form-token`, #4477). Без него брони нет — ссылка на /confirm. */
  form_token:         z.string().max(64).optional(),
});

/** Не смогли проверить или записать — заявки нет, и это сказано (§4.0). */
const bookingUnavailable = () => NextResponse.json(
  { created: false, error: 'Не удалось отправить заявку. Попробуйте через минуту.' },
  { status: 503 },
);

export async function POST(req: NextRequest) {
  const ip = getTrustedClientIp(req.headers);
  if (!bookingCreateLimiter.check(ip)) {
    return NextResponse.json(
      { created: false, error: 'Слишком много запросов. Попробуйте через минуту.' },
      { status: 429 },
    );
  }

  // Бронь тура — заявка оператору: только после входа (слово владельца 14.12,
  // lib/leads/login-gate). Гостевой брони больше нет; аноним получает 401 до
  // разбора тела, ничего не записывается.
  const session = await requireLeadSession(req);
  if (session instanceof NextResponse) return session;

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ created: false, error: 'Невалидный JSON' }, { status: 400 });
  }
  // Число людей под любым именем (guests, participants, passengers …) —
  // в participants_count; строка-число — в число (break-map 01.11).
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const nb = normalizeToolHeadcount('rest_booking_create', body as Record<string, unknown>);
    if (typeof nb.participants_count === 'string' && /^\d+$/.test(nb.participants_count.trim())) {
      nb.participants_count = Number(nb.participants_count.trim());
    }
    body = nb;
  }

  // Воронка брони (#2882): отказы двери сайта до общего модуля — дата в
  // прошлом, форма не прошла проверку — тоже след, иначе
  // «0 броней» неотличимо от «все, кто дошёл до формы, получили отказ».
  // Отказы по существу (нет мест, дата закрыта …) и саму заявку пишет
  // reserveBooking. Без ПД: id тура, код и суточный хэш.
  const visitor = visitorFromHeaders(req.headers, ip);
  const rejected = (reason: BookingRejectReason, tourId: unknown) => recordFunnelEvent({
    step: 'booking_rejected', reason, source: 'website', visitor,
    entityId: typeof tourId === 'number' || typeof tourId === 'string' ? String(tourId) : null,
  });

  const parsed = BookingSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    await rejected('INVALID_FORM', (body as { tour_id?: unknown } | null)?.tour_id);
    // Свои сообщения — русские; у ошибок типа Zod пишет по-английски, и
    // турист видел «Invalid input: expected number…» (§4: понятные сообщения).
    const message = first && first.code === 'invalid_type'
      ? `Поле «${String(first.path?.[0] ?? '')}» заполнено неверно`
      : first?.message ?? 'Неверные данные формы';
    return NextResponse.json(
      { created: false, error: message, field: first?.path?.[0] },
      { status: 400 },
    );
  }

  const data = parsed.data;
  let tourId = data.tour_id ?? null;
  if (tourId === null && data.tour_slug) {
    const card = await loadTourCard(data.tour_slug).catch(() => null);
    tourId = card ? Number(card.tour.id) : null;
  }
  if (tourId === null) {
    await rejected('INVALID_FORM', data.tour_slug ?? null);
    return NextResponse.json({ created: false, error: 'Укажите тур: tour_id или tour_slug', field: 'tour_id' }, { status: 400 });
  }

  if (new Date(data.booking_date) < new Date(new Date().toISOString().slice(0, 10))) {
    await rejected('DATE_PAST', tourId);
    return NextResponse.json({ created: false, error: DATE_PAST_MESSAGE }, { status: 422 });
  }

  // Бронь линкуется к аккаунту сессии: по нему её находят «Мои поездки» и
  // рекомендации.
  const userId = String(session.user.userId);
  const tripDays = data.days ?? 1;
  /** Даты словами — для писем и сообщений, когда поездка дольше дня. */
  const tripDates = tripDays > 1 ? tripDatesLabel(data.booking_date, tripDays) : null;

  // Что бронь прислала форма Ведара, решает сервер: токен выдан этому аккаунту
  // на этот тур и гасится здесь (#4477, lib/bookings/form-token). Нет токена —
  // брони нет и места не заняты: человек отправит заявку сам на /confirm
  // (решение владельца 22.12, вариант 2 вопроса 5 плана броней).
  const form = await claimBookingFormToken(data.form_token, userId, tourId);
  if (form === 'failed') return bookingUnavailable();
  if (form === 'refused') {
    const draft = await draftDirectCall({
      tourId, date: data.booking_date, participants: data.participants_count,
      name: data.tourist_name, phone: data.tourist_phone,
      // У заявки-черновика поля срока нет — даты едут словами в пожеланиях.
      comment: [tripDates && `Даты: ${tripDates}.`, data.special_requests].filter(Boolean).join(' ') || undefined,
      isSelf: isSelfVisit(req.headers.get('cookie')),
    });
    if (draft.kind === 'failed') return bookingUnavailable();
    if (draft.kind === 'invalid') {
      await rejected('INVALID_FORM', tourId);
      return NextResponse.json({ created: false, error: draft.message, field: draft.field }, { status: 400 });
    }
    if (draft.kind === 'not_found') {
      await rejected('NOT_FOUND', tourId);
      return NextResponse.json({ created: false, error: 'Тур не найден или снят с витрины.', code: 'NOT_FOUND' }, { status: 404 });
    }
    // 428: вызов верный, но нужен шаг человека. Ссылка стоит и в тексте — форма,
    // закэшированная до 22.12, показывает только его.
    return NextResponse.json({
      created: false,
      code: CONFIRM_REQUIRED_CODE,
      error: `Заявка ещё не отправлена. Откройте страницу и нажмите «Отправить»: ${draft.url}`,
      confirm_url: draft.url,
      expires_in_min: draft.expiresInMin,
    }, { status: 428 });
  }

  // Канал согласия — какая из пяти форм; прав он не даёт, их дал токен.
  const channel = bookingConsentSource(req.headers.get('x-vedar-client'));

  try {
    // Бронь заводит общий модуль — тот же самый, которым бронирует Кузьмич.
    // Раньше здесь лежала своя копия транзакции, и копии разошлись: чат не
    // читал календарь оператора и писал другой статус. Ключ доступа
    // (миграция 943) отдаётся ОДИН раз — тому, кто бронь создал; номер брони
    // больше не открывает ни подтверждение, ни PDF.
    const result = await reserveBooking({
      tourId:          tourId,
      touristName:     data.tourist_name,
      touristPhone:    data.tourist_phone,
      touristEmail:    data.tourist_email ?? null,
      participants:    data.participants_count,
      date:            data.booking_date,
      days:            data.days ?? null,
      specialRequests: data.special_requests ?? '',
      createdVia:      'website',
      visitor,
      userId,
      // Обстоятельства согласия, а не булево: время, адрес, канал и версия
      // формулировки. Канал — форма, на которой поставили галочку. null —
      // галочки не было: честное «не спрашивали».
      pdConsent:       buildConsentRecord(data.pd_consent, ip, channel),
      referralCode:    data.referral_code ?? null,
    });

    // Автоподтверждение по выбору оператора (решение владельца 04.10): дата
    // из его расписания, места есть, настройка включена — бронь сразу
    // 'confirmed', и оплата открывается на странице брони. Иначе — 'new',
    // как раньше (lib/bookings/auto-confirm). Токен формы погашен выше: вызов
    // без него досюда не доходит.
    // Срок выбрал турист — подтверждает человек: автоподтверждение сверяет с
    // расписанием день выезда, а не всю выбранную поездку.
    const bookingStatus = tripDays > 1
      ? 'new'
      : await autoConfirmIfAllowed(result.bookingId, tourId, data.booking_date, { fromVedarForm: true });
    const autoConfirmed = bookingStatus === 'confirmed';

    // Турист узнаёт, что заявка дошла. Раньше уведомление шло только
    // ОПЕРАТОРУ: человек отправлял бронь и молчал до подтверждения, а
    // Watchdog бьёт тревогу лишь через сутки. Функция для этого была написана
    // и не звалась ниоткуда (перепись 22.08.2026); её соседи о подтверждении
    // и отмене подключены давно.
    // accessToken — тот же ключ, что уходит письмом (#1889): без него ссылка
    // на оплату из Telegram-уведомления вела бы в тупик, хотя канал есть.
    notifyTouristBookingCreated(userId, {
      id: String(result.bookingId),
      tourTitle: String(result.tourTitle),
      date: new Date(data.booking_date),
      participants: data.participants_count,
      totalAmount: result.totalPrice,
      accessToken: result.accessToken,
    });

    // Уведомление оператору + U-ON sync — fire-and-forget, не блокирует ответ.
    // Хвост общий с запросом мест (lib/bookings/notify-operator): копия этого
    // кода во второй двери уже однажды осталась без уведомления оператору.
    void notifyOperatorOfNewBooking({
      bookingId:       result.bookingId,
      operatorId:      result.operatorId,
      tourTitle:       result.tourTitle,
      date:            data.booking_date,
      days:            tripDays,
      participants:    data.participants_count,
      totalPrice:      result.totalPrice,
      touristName:     data.tourist_name,
      touristPhone:    data.tourist_phone,
      touristEmail:    data.tourist_email,
      specialRequests: data.special_requests,
      via:             autoConfirmed ? 'website_auto_confirmed' : 'website',
      bookingStatus,
    });

    // Email туристу — не блокирует ответ. Отказ не глушится: sendEmail не
    // бросает, а возвращает { success: false }, и прежний .catch не ловил
    // ничего (04.10). Лог, повтор и тревога — lib/notifications/tourist-mail.
    if (data.tourist_email) {
      void sendTouristMail('bookings/create', result.bookingId, {
        to: data.tourist_email,
        subject: autoConfirmed
          ? `Заявка №${result.bookingId} подтверждена оператором — ${result.tourTitle}`
          : `Заявка №${result.bookingId} — ${result.tourTitle}`,
        // Письмо — носитель политики, а не квитанция. До 14.09 оно говорило
        // «перейдите по ссылке и ОПЛАТИТЕ ТУР» кнопкой «Оплатить тур» — то
        // есть торопило с оплатой ДО того, как оператор подтвердил дату. На
        // форме при этом написано обратное: «сначала фиксируем заявку, условия
        // подтверждаются перед оплатой». Два голоса об одном, и громче звучал
        // тот, который человек читает без нас.
        html: `
          <h2>${autoConfirmed ? 'Заявка подтверждена оператором' : 'Заявка принята'}</h2>
          <p><strong>Номер заявки:</strong> ${result.bookingId}</p>
          <p><strong>Тур:</strong> ${escapeLine(String(result.tourTitle))}</p>
          <p><strong>${tripDates ? 'Даты' : 'Дата'}:</strong> ${tripDates ?? data.booking_date}</p>
          <p><strong>Участники:</strong> ${data.participants_count}</p>
          <p><strong>Сумма:</strong> ${result.totalPrice.toLocaleString('ru-RU')} ₽</p>
          ${autoConfirmed && !platformAcceptsPayments()
            ? `<p>Дата есть в расписании оператора, места есть — оператор подтверждает такие заявки автоматически. Оплата — напрямую оператору: Ведар платежи не принимает, реквизиты сообщит оператор.</p>
          <p><a href="${getPublicBaseUrl()}/booking-success/${result.bookingId}?t=${result.accessToken}">Открыть заявку</a></p>
          <p>Сохраните эту ссылку: по одному номеру заявка не открывается.</p>`
            : autoConfirmed
            ? `<p>Дата есть в расписании оператора, места есть — оператор подтверждает такие брони автоматически. Оплатить можно сразу:</p>
          <p><a href="${getPublicBaseUrl()}/booking-success/${result.bookingId}?t=${result.accessToken}">Открыть бронь и перейти к оплате</a></p>
          <p>Сохраните эту ссылку: по одному номеру бронь не открывается.</p>`
            : `<p>Оператор получил заявку и свяжется с вами, чтобы подтвердить дату и детали поездки.</p>
          <p><a href="${getPublicBaseUrl()}/booking-success/${result.bookingId}?t=${result.accessToken}">Открыть заявку</a></p>
          <p>Сохраните эту ссылку: по одному номеру заявка не открывается. ${platformAcceptsPayments() ? 'Оплатить можно будет на этой же странице — оператор всё равно подтвердит детали.' : 'Оплата — напрямую оператору: он сообщит реквизиты после подтверждения.'}</p>`}
        `,
      });
    }

    return NextResponse.json({
      // Явный признак для агента (#2968): заявка записана. Ответ без него
      // или с false — заявки нет, что бы ни говорил текст.
      created:      true,
      id:           result.bookingId,
      booking_id:   result.bookingId,
      access_token: result.accessToken,
      total_price:  result.totalPrice,
      booking_status: bookingStatus,
      message:     autoConfirmed
        ? (platformAcceptsPayments()
          ? 'Бронь подтверждена: оператор подтверждает даты из своего расписания автоматически. Оплатить можно сразу.'
          : 'Заявка подтверждена: оператор подтверждает даты из своего расписания автоматически. Оплата — ему напрямую.')
        : (platformAcceptsPayments()
          ? 'Заявка создана. Перед оплатой проверьте детали и условия тура.'
          : 'Заявка создана. Оператор подтвердит дату; оплата — ему напрямую.'),
    });

  } catch (err) {
    // Отказ по существу: тур снят, дата закрыта, мест нет. Текст приходит из
    // общего модуля — тот же самый, что услышит турист в чате у Кузьмича.
    if (err instanceof ReserveError) {
      // Код отказа — рядом со словами: по нему форма узнаёт дату, закрытую
      // Ведаром, и предлагает спросить оператора (этап 6б). Слова по-прежнему
      // главные: код их не заменяет.
      // Повторная бронь того же аккаунта — 409: заявка уже есть, и это её
      // состояние, а не ошибка ввода.
      return NextResponse.json(
        { created: false, error: err.message, code: err.code },
        { status: err.code === 'NOT_FOUND' ? 404 : err.code === 'DUPLICATE' ? 409 : 422 },
      );
    }
    console.error(
      '[bookings/create] бронь не заведена, тур',
      String(tourId),
      err instanceof Error ? err.message : err,
    );
    await rejected('SERVER_ERROR', tourId);
    return NextResponse.json(
      { created: false, error: 'Не удалось отправить заявку. Попробуйте позже или свяжитесь с оператором напрямую.' },
      { status: 500 },
    );
  }
}
