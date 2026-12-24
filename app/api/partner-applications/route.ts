/**
 * POST /api/partner-applications — заявка на подключение со страницы /partner.
 *
 * Слово владельца (23.10): «давай сделаем форму принятия заявки на
 * подключение … я опубликую в истории в тг … для потенциальных партнеров кто
 * в турбизнесе».
 *
 * Пишем в partner_prospects (миграция 816): у заявителя нет ни партнёра, ни
 * аккаунта, а operator_applications требует оба. По той же причине нет и
 * записи в crm_events — там partner_id NOT NULL. Заявка — заметка отдела
 * продаж, договорённость подтверждает человек.
 *
 * ПД (контактное лицо, телефон) уходят только в MAX через sendPdAlert;
 * в Telegram — заглушка без ПД.
 *
 * 01.12: страница /partner — для знакомых партнёров по ссылке владельца
 * (noindex, без sitemap). Edge пускает анонима только на POST
 * (lib/auth/public-api-routes). Сторож: tests/unit/partner-apply-page.test.tsx.
 *
 * ── Пределы (проверка пишущих маршрутов 02.12) ─────────────────────────────
 *
 * Предел был один — три заявки за десять минут с адреса. Сменой адресов
 * аноним дописывал к одной компании заявку за заявкой без конца (каждая
 * дописка переписывает всю строку) и слал владельцу в MAX сообщение на
 * каждую. Теперь ещё два предела:
 *  - к одной компании — не больше APPLICATIONS_PER_COMPANY заявок. Сверх —
 *    заявка не пишется и уведомления нет, а человеку сказано это прямо;
 *    условие стоит в самом запросе, поэтому одновременные заявки его не
 *    обходят (tests/integration/register.pg.test.ts);
 *  - на всю страницу — APPLICATIONS_PER_HOUR заявок в час. Страница открыта
 *    по ссылке владельца, настоящих заявок в час единицы.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { oneLine } from '@/lib/security/one-line';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { buildConsentRecord } from '@/lib/legal/pd-consent';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { getPublicBaseUrl } from '@/lib/config';
import { BUSINESS_TYPES, BUSINESS_TYPE_KEYS } from '@/lib/partners/application';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 10 * 60_000, max: 3 });

/** Заявок к одной компании: дальше новые не пишутся и уведомления не идут. */
const APPLICATIONS_PER_COMPANY = 20;
/** Заявок со страницы за час — со всех адресов вместе. */
const APPLICATIONS_PER_HOUR = 30;
const hourly = createRateLimiter({ windowMs: 3_600_000, max: APPLICATIONS_PER_HOUR });

const Schema = z.object({
  company: z.string().overwrite(oneLine).min(2, 'Укажите название').max(200),
  business_type: z.enum(BUSINESS_TYPE_KEYS, { message: 'Выберите вид деятельности' }),
  contact_name: z.string().overwrite(oneLine).min(2, 'Укажите контактное лицо').max(120),
  contact: z.string().overwrite(oneLine).min(5, 'Укажите телефон, MAX или Telegram').max(120),
  wants: z.string().trim().max(1000).optional(),
  utm: z.record(z.string(), z.string().overwrite(oneLine).max(100)).optional(),
  website: z.string().max(200).optional(), // honeypot
  pd_consent: z.literal(true, { message: 'Необходимо согласие на обработку персональных данных' }),
});

/** Подставленное значение — одна строка: иначе имя «Иван⏎Телефон: …» вписало бы в уведомление свой номер. */
function esc(s: string): string {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function POST(req: NextRequest) {
  const ip = getTrustedClientIp(req.headers);
  if (!limiter.check(ip)) {
    return NextResponse.json({ success: false, error: 'Слишком много заявок. Попробуйте позже.' }, { status: 429 });
  }
  const body = await req.json().catch(() => null);
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Проверьте поля' }, { status: 422 });
  }
  const d = parsed.data;
  // Бот заполнил скрытое поле — отвечаем «принято», ничего не пишем.
  if (d.website) return NextResponse.json({ success: true });
  if (!hourly.check('all')) {
    return NextResponse.json(
      { success: false, error: 'Сейчас приходит слишком много заявок. Попробуйте через час или напишите тому, кто дал вам ссылку на эту страницу.' },
      { status: 429 },
    );
  }

  const utm = Object.fromEntries(
    Object.entries(d.utm ?? {}).filter(([k]) => /^utm_(source|medium|campaign|content|term)$/.test(k)),
  );
  // Пометка теста: utm_source=test. Такие заявки удаляются руками после проверки.
  const isTest = utm.utm_source === 'test';
  const application = {
    at: new Date().toISOString(),
    business_type: d.business_type,
    contact_name: d.contact_name,
    contact: d.contact,
    wants: d.wants ?? null,
    utm,
    test: isTest,
    // Для записи согласия — настоящий адрес или «неизвестен», не запасной ключ лимита.
    pd_consent: buildConsentRecord(true, getTrustedClientIpOrNull(req.headers), 'partner-form', 'partner-apply'),
  };

  let id: string;
  try {
    // Сверх предела условие WHERE не даёт дописать, и запрос не возвращает
    // строки: заявка не записана.
    const res = await query<{ id: string; repeat: boolean }>(
      `INSERT INTO partner_prospects (name, source, details, status)
       VALUES ($1, 'Форма /partner', jsonb_build_object('applications', jsonb_build_array($2::jsonb)), 'new')
       ON CONFLICT (LOWER(name)) DO UPDATE
         SET details = jsonb_set(partner_prospects.details, '{applications}',
               COALESCE(partner_prospects.details->'applications', '[]'::jsonb) || jsonb_build_array($2::jsonb)),
             updated_at = NOW()
         WHERE CASE jsonb_typeof(partner_prospects.details->'applications')
                 WHEN 'array' THEN jsonb_array_length(partner_prospects.details->'applications')
                 ELSE 0
               END < $3::int
       RETURNING id::text, (xmax <> 0) AS repeat`,
      [d.company, JSON.stringify(application), APPLICATIONS_PER_COMPANY],
    );
    const row = res.rows[0];
    if (!row) {
      return NextResponse.json(
        {
          success: false,
          error: 'Новая заявка не сохранена: от этой компании их уже много, и мы их видим. Если нужно что-то добавить, напишите тому, кто дал вам ссылку на эту страницу.',
        },
        { status: 409 },
      );
    }
    id = row.id;
  } catch (e) {
    console.error('[partner-applications] запись не удалась:', (e as { code?: string })?.code ?? e);
    return NextResponse.json({ success: false, error: 'Ошибка сервера. Попробуйте позже.' }, { status: 500 });
  }

  const type = BUSINESS_TYPES[d.business_type];
  const admin = `${getPublicBaseUrl()}/hub/admin/partner-applications`;
  const src = utm.utm_source ? ` · ${esc(utm.utm_source)}` : '';
  void sendPdAlert({
    text: [
      `<b>${isTest ? '[ТЕСТ] ' : ''}Заявка на подключение</b>`,
      `<b>${esc(d.company)}</b> — ${type}${src}`,
      `Контакт: ${esc(d.contact_name)}, ${esc(d.contact)}`,
      d.wants ? `Что подключить: ${esc(d.wants)}` : '',
    ].filter(Boolean).join('\n'),
    // utm_source задаёт сам заявитель — в заглушку Telegram не идёт: только в базу и в MAX.
    stub: `<b>${isTest ? '[ТЕСТ] ' : ''}Заявка на подключение</b>\n${type}\nКонтакты — в MAX и в админке.`,
    buttons: [{ text: 'Открыть заявки', url: admin }],
  }).catch((e: unknown) => console.error('[partner-applications] уведомление:', e instanceof Error ? e.message : e));

  return NextResponse.json({ success: true, id }, { status: 201 });
}
