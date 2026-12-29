/**
 * lib/leads/daily-digest.ts — окно и отметка «отправлено» суточного дайджеста
 * (`/api/cron/digest`).
 *
 * Дайджест уходит раз в камчатские сутки, в окне 09:00–12:00 по Камчатке.
 * Ног две: cron-job.org (по шапке роута — 09:00 КМЧ, 21:00 UTC) и супервизор
 * контейнера (start.js, каждые 30 минут — П1 «Ни одна заявка не лежит молча»,
 * 11.12): до этого дня дайджест зависел от одной чужой панели, и её молчание
 * выглядело как «лидов нет». Супервизор стучится круглые сутки, поэтому роут
 * сам пускает работу только в окно и только если за камчатскую дату ещё не
 * уходило (метка в журнале прогонов, как у утренней сводки ядра).
 *
 * Окно 09:00–12:00 КМЧ целиком лежит в одних UTC-сутках (21:00–24:00 UTC), а
 * повтор после сбоя Telegram возможен в каждом получасе окна.
 */
import { pool } from '@/lib/db-pool';
import { KAMCHATKA_UTC_OFFSET_HOURS, kamchatkaDate, kamchatkaDayStart, ruShort, shiftDate } from '@/lib/analytics/kamchatka-day';
import { cutBeforeRedact, redactChatPD } from '@/lib/security/pii-redact';

/** agent_id в agent_run_history, в аренде окна и в панели «AI и автоматизации». */
export const DAILY_DIGEST_AGENT_ID = 'digest';

const HOUR_MS = 3_600_000;
export const DAILY_DIGEST_FROM_HOUR = 9;
export const DAILY_DIGEST_TO_HOUR = 12;

/** Камчатское «сейчас» внутри окна дайджеста. */
export function isDailyDigestWindow(now: Date): boolean {
  const hour = new Date(now.getTime() + KAMCHATKA_UTC_OFFSET_HOURS * HOUR_MS).getUTCHours();
  return hour >= DAILY_DIGEST_FROM_HOUR && hour < DAILY_DIGEST_TO_HOUR;
}

/** Камчатская дата — ключ «сегодня уже отправлено». */
export function dailyDigestDate(now: Date): string {
  return kamchatkaDate(now);
}

/** Период дайджеста: прошедшие камчатские сутки и семь суток, считая их последними. */
export interface DigestPeriod {
  now: Date;
  dayFrom: Date;
  weekFrom: Date;
  /** Конец обоих периодов — полночь по Камчатке, не «сейчас». */
  to: Date;
  /** «28.12» */
  dayLabel: string;
  /** «22.12–28.12» */
  weekLabel: string;
}

/**
 * За что отчитывается дайджест, отправленный в `now`. Не «сегодня»: утром
 * текущие сутки только начались, и числа за них ничего не говорят. Границы —
 * по Камчатке, а не `CURRENT_DATE` сессии базы (МСК): её полночь — это 09:00
 * КМЧ, час самого дайджеста, и «сегодня» всегда выходило нулём (29.12).
 */
export function digestPeriod(now: Date): DigestPeriod {
  const today = kamchatkaDate(now);
  const day = shiftDate(today, -1);
  const weekStart = shiftDate(today, -7);
  return {
    now,
    dayFrom: kamchatkaDayStart(day),
    weekFrom: kamchatkaDayStart(weekStart),
    to: kamchatkaDayStart(today),
    dayLabel: ruShort(day),
    weekLabel: `${ruShort(weekStart)}–${ruShort(day)}`,
  };
}

/**
 * Слова о поломке. Дайджест сайт не проверяет, поэтому фраза с ними не
 * опирается ни на одно число — что бы модель ни писала вокруг.
 */
const CAUSE_WORDS = /техническ|сбо(?:й|я|ю|и|ем|ев|ями?)(?![а-яё])|слома|неисправн|поломк|не\s+работа(?:ет|ют)|(?<![а-яё])баг(?:а|и|ов|ом)?(?![а-яё])/iu;

/**
 * Разбор модели без фраз о поломке и число убранных. Убирается предложение
 * целиком; строка, от которой остался один номер или маркер, — тоже. Точка
 * после цифры («1. Обработать…») предложение не кончает.
 */
export function dropUnsupportedCauses(text: string): { text: string; dropped: number } {
  let dropped = 0;
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split(/(?<=[^\d\s][.!?…])\s+/u);
    const kept = parts.filter((p) => !CAUSE_WORDS.test(p));
    if (kept.length === parts.length) { lines.push(line); continue; }
    dropped += parts.length - kept.length;
    const rest = kept.join(' ');
    if (/[\p{L}]/u.test(rest)) lines.push(rest);
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped };
}

/** Уходил ли дайджест за эту камчатскую дату (отметка пишется после ответа Telegram). */
export async function dailyDigestAlreadySent(digestDate: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM agent_run_history
      WHERE agent_id = $2 AND metadata->>'digest_date' = $1 AND metadata->>'delivered' = 'true'
      LIMIT 1`,
    [digestDate, DAILY_DIGEST_AGENT_ID],
  );
  return rows.length > 0;
}

/** Сколько знаков свободного текста заявки читает дайджест: маска на длинной строке дорога. */
export const DIGEST_TEXT_READ_MAX = 300;
/**
 * Сколько знаков отдаёт база (`LEFT(..., n)`): на один больше предела. По
 * лишнему знаку `digestLeadInterest` видит, что текст длиннее предела и срез
 * мог разрезать телефон или почту. Строка ровно в предел без него читалась
 * бы целой, и обрубок контакта уходил в Telegram и в промпт (ревью 11.12).
 */
export const DIGEST_TEXT_SQL_READ = DIGEST_TEXT_READ_MAX + 1;
/** Сколько знаков «что просят» дайджест показывает. */
export const DIGEST_INTEREST_MAX = 80;

/**
 * «Что просят» в строке заявки дайджеста — без персональных данных.
 *
 * Название маршрута и комментарий — свободный ввод публичной формы: человек
 * пишет туда «Перезвоните: +7 914 …, Иван Петров». Дайджест уходит в Telegram
 * и в промпт зарубежной модели, а комментарии рядом с обоими местами обещали,
 * что имени и телефона там нет. Пока дайджест показывал только статус `new`,
 * список почти всегда был пуст (конвейер за секунды ставит `ai_qualified`); с
 * П1 (11.12) он показывает все заявки без ответа человека, и текст пошёл бы
 * наружу каждый день (проверка 11.12).
 *
 * Маска — та же, что у текста, уходящего партнёру в Telegram (`redactChatPD`):
 * телефон, почта, ссылки, ники, имя, которым человек представился, и имя из
 * заявки. Имя заявки нужно только здесь, чтобы убрать его из текста; дальше
 * строки оно не идёт.
 *
 * Порядок: прочитать из базы не больше `DIGEST_TEXT_SQL_READ` знаков (маска на
 * длинной строке дорога), срезать до `DIGEST_TEXT_READ_MAX` и убрать хвост
 * обрезанного текста (`cutBeforeRedact`), затем маска, и только потом
 * укоротить до показа. Хвост убирается, потому что срез мог разрезать телефон
 * или почту пополам, а половину маска уже не узнаёт.
 */
export function digestLeadInterest(row: { route_title: string | null; comment: string | null; name: string | null }): string {
  const read = row.route_title ?? row.comment ?? '';
  const raw = cutBeforeRedact(read, DIGEST_TEXT_READ_MAX).text;
  const masked = redactChatPD(raw, [row.name]).replace(/\s+/g, ' ').trim();
  if (masked === '') return '—';
  if (masked.length <= DIGEST_INTEREST_MAX) return masked;
  // Половина суррогатной пары в конце — не символ: Telegram такой текст не примет.
  return `${masked.slice(0, DIGEST_INTEREST_MAX).replace(/[\uD800-\uDBFF]$/, '')}…`;
}
