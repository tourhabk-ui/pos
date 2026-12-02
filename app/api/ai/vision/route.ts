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
 * выдаётся сразу после регистрации. Теперь до вызова модели стоят три
 * проверки:
 *  1. общий суточный стоп расходов на ИИ (тот же, что у чата Кузьмича);
 *  2. потолок аккаунта за камчатские сутки — VISION_PER_ACCOUNT_PER_DAY;
 *  3. потолок процесса за сутки — VISION_PER_DAY: он держит и тогда, когда
 *     аккаунтов заведено много. Нужен ещё и потому, что расход зрения в
 *     книгу трат не пишется, и общий стоп его не видит.
 * Счётчики живут в памяти процесса и обнуляются при перезапуске.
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
import { kamchatkaToday } from '@/lib/seat-requests/core';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 10 });

/** Разборов снимка на аккаунт за камчатские сутки. */
export const VISION_PER_ACCOUNT_PER_DAY = 20;
/** Разборов снимка на весь процесс за сутки — сколько бы аккаунтов ни было. */
export const VISION_PER_DAY = 200;

export const VISION_DAILY_STOP_TEXT =
  'Распознавание снимков на сегодня остановлено: дневной лимит расходов на ИИ исчерпан. Попробуйте завтра.';
export const VISION_ACCOUNT_LIMIT_TEXT =
  `На сегодня распознавание исчерпано: в сутки с одного аккаунта — не больше ${VISION_PER_ACCOUNT_PER_DAY} снимков. Продолжите завтра.`;

let countedDay = '';
let usedToday = 0;
const usedByAccount = new Map<string, number>();

/** Берёт место в суточных потолках. `account` и `site` — какой из двух исчерпан. */
function takeVisionSlot(userId: string): 'ok' | 'account' | 'site' {
  const today = kamchatkaToday();
  if (today !== countedDay) {
    countedDay = today;
    usedToday = 0;
    usedByAccount.clear();
  }
  if (usedToday >= VISION_PER_DAY) return 'site';
  const mine = usedByAccount.get(userId) ?? 0;
  if (mine >= VISION_PER_ACCOUNT_PER_DAY) return 'account';
  usedByAccount.set(userId, mine + 1);
  usedToday += 1;
  return 'ok';
}

/** Только для тестов: сбрасывает суточные счётчики. */
export function resetVisionDailyCounters(): void {
  countedDay = '';
  usedToday = 0;
  usedByAccount.clear();
}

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
    const raw = await req.json();
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Некорректные данные', details: parsed.error.issues },
        { status: 400 },
      );
    }

    const { image, mimeType, question } = parsed.data;

    // Потолки — после разбора тела (кривой запрос место не тратит) и до
    // вызова модели.
    if (await isDailyLlmBudgetStopped()) {
      return NextResponse.json({ error: VISION_DAILY_STOP_TEXT, dailyStop: true }, { status: 429 });
    }
    const slot = takeVisionSlot(user.userId);
    if (slot !== 'ok') {
      console.error(`[ai/vision] суточный потолок исчерпан: ${slot === 'site' ? `процесс, ${VISION_PER_DAY}` : `аккаунт, ${VISION_PER_ACCOUNT_PER_DAY}`}`);
      return NextResponse.json(
        { error: slot === 'site' ? VISION_DAILY_STOP_TEXT : VISION_ACCOUNT_LIMIT_TEXT, dailyStop: true },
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
