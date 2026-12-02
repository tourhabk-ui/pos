/**
 * WhatsApp Business API — Kuzmich bot
 *
 * Настройка:
 *   1. Meta for Developers → WhatsApp → Webhooks → URL: vedarai.ru/api/whatsapp/kuzmich
 *   2. Env: WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN,
 *      META_APP_SECRET (секрет приложения Meta — им подписан каждый вебхук)
 *
 * GET  — webhook verification (hub.challenge handshake)
 * POST — входящие сообщения (text + image); подпись Meta (X-Hub-Signature-256)
 *        сверяется до разбора тела — lib/meta/webhook-signature.ts. Адрес на
 *        проде закрыт Edge: его нет в реестре публичных API.
 */

import { NextRequest, NextResponse } from 'next/server';
import { processMessage, type PendingBooking } from '@/lib/kuzmich/core';
import { describeKuzmichPhoto } from '@/lib/kuzmich/photo-vision';
import {
  META_APP_SECRET_ENV, META_SIGNATURE_HEADER, metaHandshakeOk, verifyMetaSignature,
} from '@/lib/meta/webhook-signature';
import { refuseUnconfiguredWebhook } from '@/lib/telegram/webhook-secret';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

// In-memory pending bookings (same pattern as Telegram handler)
const pending = new Map<number, PendingBooking>();

// ── Helpers ───────────────────────────────────────────────────────

function getEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing env: ${key}`);
  return val;
}

async function sendWhatsApp(to: string, text: string): Promise<void> {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const token   = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!phoneId || !token) return;

  // Номер получателя в лог не идёт: это телефон человека.
  try {
    const res = await fetch(`https://graph.facebook.com/v19.0/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text.slice(0, 4096) },
      }),
    });
    // Graph API отвечает 4xx (истёк токен, закрылось окно 24 часов), не бросая.
    if (!res.ok) logSwallowedFailure('whatsapp/kuzmich', 'ответ человеку в WhatsApp', new Error(`HTTP ${res.status}`));
  } catch (err) {
    logSwallowedFailure('whatsapp/kuzmich', 'ответ человеку в WhatsApp', err);
  }
}

async function downloadWhatsAppMedia(mediaId: string): Promise<{ base64: string; mimeType: string } | null> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) return null;
  try {
    // Получить URL медиа
    const metaRes = await fetch(`https://graph.facebook.com/v19.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!metaRes.ok) return null;
    const meta = await metaRes.json() as { url?: string; mime_type?: string };
    if (!meta.url) return null;

    // Скачать файл
    const fileRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!fileRes.ok) return null;

    const buffer = await fileRes.arrayBuffer();
    const base64 = Buffer.from(buffer).toString('base64');
    return { base64, mimeType: meta.mime_type ?? 'image/jpeg' };
  } catch {
    return null;
  }
}

// ── GET: webhook verification ──────────────────────────────────────

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const mode      = searchParams.get('hub.mode');
  const token     = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  if (metaHandshakeOk(mode, token, challenge, process.env.WHATSAPP_VERIFY_TOKEN)) {
    return new Response(challenge, { status: 200 });
  }
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

// ── POST: входящие сообщения ───────────────────────────────────────

interface WAMessage {
  from: string;
  id: string;
  type: 'text' | 'image' | 'audio' | 'document' | 'unknown';
  text?: { body: string };
  image?: { id: string; mime_type: string };
  contacts?: Array<{ profile: { name: string } }>;
}

interface WAUpdate {
  object: string;
  entry: Array<{
    changes: Array<{
      value: {
        messages?: WAMessage[];
        contacts?: Array<{ profile: { name: string }; wa_id: string }>;
        statuses?: unknown[];
      };
    }>;
  }>;
}

export async function POST(req: NextRequest) {
  // Подпись — до разбора тела: подделке тело не разбирается и Кузьмич не зовётся.
  let raw: Buffer;
  try {
    raw = Buffer.from(await req.arrayBuffer());
  } catch (err) {
    console.error('[whatsapp/kuzmich] тело не прочиталось:', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const verdict = verifyMetaSignature(raw, req.headers.get(META_SIGNATURE_HEADER), process.env[META_APP_SECRET_ENV]);
  if (verdict === 'not_configured') return refuseUnconfiguredWebhook('whatsapp/kuzmich', META_APP_SECRET_ENV);
  if (verdict === 'forbidden') {
    console.error('[whatsapp/kuzmich] подпись X-Hub-Signature-256 не сошлась — запрос не обработан');
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  try {
    const body = JSON.parse(raw.toString('utf8')) as WAUpdate;

    if (body.object !== 'whatsapp_business_account') {
      return NextResponse.json({ ok: true });
    }

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value?.messages?.length) continue;

        for (const msg of value.messages) {
          const phone = msg.from; // e.g. "79001234567"
          // Use phone as numeric chatId (WhatsApp phones fit in bigint)
          const chatId = parseInt(phone.replace(/\D/g, '').slice(-10), 10);
          if (!chatId) continue;

          // Имя из contacts
          const contactName = value.contacts?.find(c => c.wa_id === phone)?.profile.name ?? null;

          // Функция отправки ответа
          const reply = async (_: number, text: string) => {
            await sendWhatsApp(phone, text);
          };

          // Обработка изображения
          if (msg.type === 'image' && msg.image?.id) {
            const media = await downloadWhatsAppMedia(msg.image.id);
            let imageDescription = '';
            if (media) {
              // Что видно и факты места из базы — одно правило на все каналы.
              const desc = await describeKuzmichPhoto(media.base64, media.mimeType, `wa:${chatId}`).catch(() => null);
              imageDescription = desc ? `[Фото: ${desc}]` : '[Пользователь прислал фото]';
            }
            await processMessage({
              chatId,
              text: imageDescription || '[Фото]',
              userName: contactName,
              mode: 'whatsapp',
              createdVia: 'whatsapp',
              pending,
              reply,
            });
            continue;
          }

          // Обработка текста
          if (msg.type === 'text' && msg.text?.body) {
            await processMessage({
              chatId,
              text: msg.text.body,
              userName: contactName,
              mode: 'whatsapp',
              createdVia: 'whatsapp',
              pending,
              reply,
            });
          }
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    // Подписанному запросу — 200 и при сбое: на череду ошибок Meta отключает
    // вебхук. Сбой не глушится — он в логе (§4.0).
    console.error('[whatsapp/kuzmich] сбой обработки:', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ ok: true });
  }
}
