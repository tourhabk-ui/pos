/**
 * POST /api/ai/vision
 *
 * Анализ изображений через Gemini Vision.
 * Турист загружает фото → AI определяет что на нём (вулкан, животное, локация)
 * и предлагает релевантные туры.
 *
 * Body: { image: string (base64), mimeType?: string, question?: string }
 * Размер снимка — как у фото в чате Кузьмича (lib/ai/anon-chat-guard).
 *
 * AUTH: вошедший аккаунт (Edge пускает сюда только с JWT; роут читает, чей он).
 *
 * ── Пределы (проверка пишущих маршрутов 02.12) ─────────────────────────────
 *
 * Каждый запрос — платный вызов модели зрения. До этого дня его держали
 * только 10 запросов в минуту с адреса: суточного потолка не было, а вход
 * выдаётся сразу после регистрации. Теперь до вызова модели стоят:
 *  1. общий суточный стоп расходов на ИИ (тот же, что у чата Кузьмича);
 *  2. суточные потолки распознавания — на аккаунт, на все аккаунты сайта
 *     вместе и на процесс. Счёт общий с фото в чате Кузьмича и в мессенджерах
 *     (lib/ai/vision-daily-cap): потолок только на этой двери обходился через
 *     соседнюю.
 *
 * Место в потолке берётся только под снимок, который дойдёт до модели: тело
 * больше предела не читается, а снимок, с которого нечем снять место съёмки
 * (HEIC, битый файл), получает отказ словами раньше, чем тратит место.
 *
 * Сторож: tests/unit/ai-vision-daily-caps.test.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { safeMsg } from '@/lib/errors/sanitize';
import { callVision } from '@/lib/ai/providers';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { requireAuth } from '@/lib/auth/middleware';
import { isDailyBudgetStopped, isDailyLlmBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { MAX_IMAGE_BASE64_CHARS } from '@/lib/ai/anon-chat-guard';
import {
  VISION_BODY_TOO_LARGE_TEXT, VISION_DAILY_STOP_TEXT, VISION_NOT_AN_IMAGE_TEXT, VISION_SENDER_LIMIT_TEXT, takeVisionSlot,
} from '@/lib/ai/vision-daily-cap';
import { readBodyLimited } from '@/lib/mcp/read-body';
import { stripImageMetadata } from '@/lib/images/strip-metadata';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 10 });

/**
 * Тело запроса: снимок в base64 и вопрос до 500 знаков в обёртке JSON.
 * Предел сверяется ДО чтения тела: Zod режет длину уже после разбора, а
 * разбор читает тело целиком.
 */
const VISION_BODY_MAX_BYTES = MAX_IMAGE_BASE64_CHARS + 16 * 1024;

const bodySchema = z.object({
  image: z.string().min(100).max(MAX_IMAGE_BASE64_CHARS),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']).default('image/jpeg'),
  question: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const allowed = limiter.check(ip);
  if (!allowed) {
    return NextResponse.json(
      { error: 'Слишком много запросов. Подождите минуту.' },
      { status: 429 },
    );
  }

  const user = await requireAuth(req);
  if (user instanceof NextResponse) return user;

  try {
    const text = await readBodyLimited(req, VISION_BODY_MAX_BYTES);
    if (text === null) {
      return NextResponse.json({ error: VISION_BODY_TOO_LARGE_TEXT }, { status: 413 });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Некорректные данные', details: parsed.error.issues },
        { status: 400 },
      );
    }

    const { image, mimeType, question } = parsed.data;

    // Снимок, с которого нечем снять место съёмки, в модель не уйдёт:
    // callVision откажет ему до любой платной ступени. Отказ — здесь, словами
    // и до потолка: место под такой снимок не тратится.
    const readable = stripImageMetadata(image);
    if (!readable.ok) {
      return NextResponse.json({ error: VISION_NOT_AN_IMAGE_TEXT }, { status: 400 });
    }

    // Потолки — после разбора тела (кривой запрос место не тратит) и до
    // вызова модели.
    if (await isDailyLlmBudgetStopped()) {
      return NextResponse.json({ error: VISION_DAILY_STOP_TEXT, dailyStop: true }, { status: 429 });
    }
    const slot = takeVisionSlot(`user:${user.userId}`);
    if (slot !== 'ok') {
      console.error(`[ai/vision] суточный потолок распознавания исчерпан: ${slot}`);
      return NextResponse.json(
        { error: slot === 'sender' ? VISION_SENDER_LIMIT_TEXT : VISION_DAILY_STOP_TEXT, dailyStop: true },
        { status: 429 },
      );
    }

    const prompt = question
      ? `${question}\n\nЕсли на фото видна природа Камчатки — определи локацию, вулкан, животное или растение. Предложи подходящий тур.`
      : 'Что изображено на этом фото? Если это природа Камчатки — определи локацию, вулкан, животное или растение. Предложи туристу подходящий тур на vedarai.ru.';

    const result = await callVision(image, mimeType, prompt);

    if (!result) {
      return NextResponse.json(
        { error: 'Не удалось проанализировать изображение. Попробуйте другое фото.' },
        { status: 502 },
      );
    }

    return NextResponse.json({ analysis: result });
  } catch (err: unknown) {
    // Стоп мог закрыться уже внутри вызова — это не сбой, а тот же отказ словами.
    if (isDailyBudgetStopped(err)) {
      return NextResponse.json({ error: VISION_DAILY_STOP_TEXT, dailyStop: true }, { status: 429 });
    }
    // До 02.12 аргументы safeMsg стояли наоборот: на проде клиенту уходил
    // сырой текст ошибки, а «Ошибка анализа изображения» — только в разработке.
    console.error('[ai/vision] сбой разбора снимка:', err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: safeMsg(err, 'Ошибка анализа изображения') },
      { status: 500 },
    );
  }
}
