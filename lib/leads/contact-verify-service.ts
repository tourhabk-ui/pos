/**
 * lib/leads/contact-verify-service.ts — подтверждение контакта заявки: ключ
 * для формы, подтверждение «Стартом» в боте и выдача заявки адресату.
 * Правила и тексты — `lib/leads/contact-verify`.
 *
 * Заявка с формы записывается с `contact_verify_required` (1551) и до
 * подтверждения видна только администратору: карточка в рабочий чат и копия
 * без ПД в Telegram уходят как раньше (lib/notifications/pd-alert), а лично
 * оператору — нет. Подтвердил человек контакт в боте — заявка отпускается:
 * адресованная компании уходит ей лично (тем же notifyPartnerNewLeadPersonally,
 * что и форма до 1551), ничейная попадает в очередь добивки.
 */
import { createHash, randomBytes } from 'crypto';
import { pool } from '@/lib/db-pool';
import { maxBot, telegramBot } from '@/lib/partners/channel-link';
import { linkContactQuietly } from '@/lib/crm/contacts';
import { notifyPartnerNewLeadPersonally } from '@/lib/notifications/lead-notify';
import { recordPartnerDelivery } from '@/lib/leads/delivery-outcome';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { leadOrigin } from '@/lib/leads/origin';
import { NOT_CLIENT_CANCELLED_SQL } from '@/lib/leads/client-cancelled';
import {
  LEAD_VERIFY_TTL_DAYS,
  leadVerifyLinks,
  type LeadVerifyChannel,
  type LeadVerifyLinks,
  type LeadVerifyResult,
} from '@/lib/leads/contact-verify';

/** Новый ключ подтверждения и его хэш для базы (тот же вид, что ключ sr_ запроса мест). */
export function newLeadVerifyToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashLeadVerifyToken(token) };
}

export function hashLeadVerifyToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function logFail(what: string, err: unknown): void {
  const e = err as { code?: string; message?: string } | null;
  console.error(`[leads/contact-verify] ${what}: SQLSTATE ${e?.code ?? 'нет'}`, e?.message ?? String(err));
}

/**
 * Выдать ключ подтверждения заявке, которой оно нужно и ещё не пройдено.
 * Заявке без требования (прежняя, из чата Кузьмича, дверь без подтверждения)
 * ключ не выдаётся — null, и форма не просит подтверждать то, что не держится.
 * Повтор той же заявки получает новый ключ: прежний гаснет (хэш один).
 */
export async function issueLeadContactVerify(leadId: string): Promise<LeadVerifyLinks | null> {
  const { token, hash } = newLeadVerifyToken();
  try {
    const { rowCount } = await pool.query(
      `UPDATE leads
          SET contact_verify_token_hash = $2,
              contact_verify_expires_at = NOW() + make_interval(days => $3::int)
        WHERE id = $1::uuid
          AND contact_verify_required = TRUE
          AND contact_verified_at IS NULL`,
      [leadId, hash, LEAD_VERIFY_TTL_DAYS],
    );
    if (!rowCount) return null;
  } catch (err) {
    logFail(`ключ подтверждения заявке ${leadId} не записан`, err);
    return null;
  }
  return leadVerifyLinks(token, maxBot(), telegramBot());
}

interface ReleasedLead {
  id: string;
  operator_id: string | null;
  name: string;
  phone: string;
  comment: string | null;
  route_title: string | null;
  source_url: string | null;
  source_data: Record<string, unknown> | null;
  is_self: boolean;
  pd_consent_source: string | null;
}

/**
 * «Старт» с ключом lv_ в боте (только заверенный апдейт, личный диалог —
 * проверяет вызывающий). Подтверждает ровно один раз; повтор по уже
 * подтверждённой — `already`, без второй выдачи адресату.
 */
export async function verifyLeadContact(token: string, channel: LeadVerifyChannel): Promise<LeadVerifyResult> {
  const hash = hashLeadVerifyToken(token);
  let lead: ReleasedLead | undefined;
  try {
    const { rows } = await pool.query<ReleasedLead>(
      `UPDATE leads
          SET contact_verified_at = NOW(),
              contact_verified_via = $2,
              updated_at = NOW()
        WHERE contact_verify_token_hash = $1
          AND contact_verify_required = TRUE
          AND contact_verified_at IS NULL
          AND contact_verify_expires_at > NOW()
        RETURNING id::text AS id, operator_id::text AS operator_id, name, phone, comment,
                  route_title, source_url, source_data, is_self, pd_consent_source`,
      [hash, channel],
    );
    lead = rows[0];
  } catch (err) {
    logFail('подтверждение не записано', err);
    return { ok: false, reason: 'db_error' };
  }
  if (!lead) {
    try {
      const { rows } = await pool.query<{ verified: boolean; expired: boolean }>(
        `SELECT contact_verified_at IS NOT NULL AS verified,
                COALESCE(contact_verify_expires_at <= NOW(), TRUE) AS expired
           FROM leads WHERE contact_verify_token_hash = $1`,
        [hash],
      );
      const row = rows[0];
      if (!row) return { ok: false, reason: 'not_found' };
      if (row.verified) return { ok: true, already: true };
      return { ok: false, reason: row.expired ? 'expired' : 'not_found' };
    } catch (err) {
      logFail('заявка по ключу не прочитана', err);
      return { ok: false, reason: 'db_error' };
    }
  }

  await pool.query(
    `INSERT INTO lead_activity_log (lead_id, actor, action, details)
     VALUES ($1::uuid, 'system', 'contact_verified', jsonb_build_object('via', $2::text))`,
    [lead.id, channel],
  ).catch((err: unknown) => logFail(`журнал подтверждения заявки ${lead?.id}`, err));

  // Ответ человеку не ждёт выдачи адресату: отказ — в лог, не в тишину.
  void releaseVerifiedLead(lead, channel).catch((err: unknown) => {
    console.error(`[leads/contact-verify] заявка ${lead?.id} после подтверждения не выдана:`, err instanceof Error ? err.message : err);
  });
  return { ok: true, already: false };
}

/**
 * Выдача подтверждённой заявки: адресату — лично (как форма до 1551), рабочему
 * чату — строка без ПД, что контакт подтверждён и дошло ли до адресата.
 * Ничейную отдельно никому не шлём: её подберёт очередь добивки
 * (lib/leads/followup-scope), которой до подтверждения она не видна.
 */
export async function releaseVerifiedLead(lead: ReleasedLead, channel: LeadVerifyChannel | 'admin'): Promise<void> {
  const how = channel === 'admin'
    ? 'администратор проверил контакт и передал заявку'
    : `турист подтвердил контакт в ${channel === 'max' ? 'MAX' : 'Telegram'}`;
  let partnerLine = 'Заявка без адресата: теперь её видит очередь компаний.';
  if (lead.operator_id && !lead.is_self) {
    // До подтверждения человек клиентом партнёра не был (lib/crm/source-specs).
    await linkContactQuietly('lead', lead.id);
    const origin = leadOrigin({ source_url: lead.source_url, source_data: lead.source_data, pd_consent_source: lead.pd_consent_source }).label;
    const outcome = await notifyPartnerNewLeadPersonally({
      operatorId: lead.operator_id,
      leadId: lead.id,
      name: lead.name,
      phone: lead.phone,
      comment: lead.comment ?? undefined,
      routeTitle: lead.route_title ?? undefined,
      origin,
      sourceUrl: lead.source_url ?? undefined,
    });
    await recordPartnerDelivery(lead.id, lead.operator_id, outcome);
    partnerLine = outcome.state === 'delivered' || outcome.state === 'stub'
      ? 'Заявка передана адресату лично.'
      : `Адресату лично не доставлено (${outcome.state}): узнает из кабинета.`;
  }
  // Только номер заявки и исходы — без имени и телефона: текст один в MAX и в Telegram.
  const text = [
    '<b>Контакт подтверждён</b>',
    `Заявка <code>${lead.id}</code>: ${how}.`,
    partnerLine,
  ].join('\n');
  const res = await sendPdAlert({ text, stub: text });
  if (!res.delivered) console.error(`[leads/contact-verify] сигнал о подтверждении заявки ${lead.id} не доставлен: ${res.channel}`);
}

/**
 * Заявка записана подтверждённой при записи: турист вошёл через MAX/Telegram
 * (lib/leads/lead-session, слово владельца 14.12). Выдаём её адресату тем же
 * путём, что после «Старта» в боте. Только новую заявку (повтор уже выдан) и
 * только если подтверждение действительно стоит в строке.
 */
export async function releaseLeadVerifiedAtEntry(leadId: string, channel: LeadVerifyChannel): Promise<void> {
  const { rows } = await pool.query<ReleasedLead>(
    `SELECT id::text AS id, operator_id::text AS operator_id, name, phone, comment,
            route_title, source_url, source_data, is_self, pd_consent_source
       FROM leads
      WHERE id = $1::uuid AND contact_verified_at IS NOT NULL AND contact_verified_via = $2
      LIMIT 1`,
    [leadId, channel],
  );
  const lead = rows[0];
  if (!lead) return;
  await pool.query(
    `INSERT INTO lead_activity_log (lead_id, actor, action, details)
     VALUES ($1::uuid, 'system', 'contact_verified', jsonb_build_object('via', $2::text, 'at', 'signed_in'))`,
    [lead.id, channel],
  ).catch((err: unknown) => logFail(`журнал подтверждения заявки ${lead.id}`, err));
  await releaseVerifiedLead(lead, channel);
}

/**
 * Администратор созвонился с туристом и передаёт заявку сам (1653): у человека
 * может не быть ни MAX, ни Telegram. Ровно один раз: условие — в самой записи.
 * Отменённую клиентом заявку не возвращаем.
 */
export async function releaseLeadByAdmin(leadId: string): Promise<'released' | 'nothing' | 'db_error'> {
  let lead: ReleasedLead | undefined;
  try {
    const { rows } = await pool.query<ReleasedLead>(
      `UPDATE leads
          SET contact_verified_at = NOW(),
              contact_verified_via = 'admin',
              updated_at = NOW()
        WHERE id = $1::uuid
          AND contact_verify_required = TRUE
          AND contact_verified_at IS NULL
          AND ${NOT_CLIENT_CANCELLED_SQL}
        RETURNING id::text AS id, operator_id::text AS operator_id, name, phone, comment,
                  route_title, source_url, source_data, is_self, pd_consent_source`,
      [leadId],
    );
    lead = rows[0];
  } catch (err) {
    logFail(`заявка ${leadId} администратором не передана`, err);
    return 'db_error';
  }
  if (!lead) return 'nothing';
  await pool.query(
    `INSERT INTO lead_activity_log (lead_id, actor, action, details)
     VALUES ($1::uuid, 'admin', 'contact_verified', jsonb_build_object('via', 'admin'))`,
    [lead.id],
  ).catch((err: unknown) => logFail(`журнал передачи заявки ${leadId}`, err));
  await releaseVerifiedLead(lead, 'admin').catch((err: unknown) => {
    console.error(`[leads/contact-verify] заявка ${leadId} после передачи администратором не выдана:`, err instanceof Error ? err.message : err);
  });
  return 'released';
}
