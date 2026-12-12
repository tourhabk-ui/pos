/**
 * my_tours_schedule — свои туры продавца и открытые даты по ним, для
 * Кузьмича в привязанном чате (MAX, Telegram). Продавец — туроператор и, с
 * 29.10, гид с авторскими турами (lib/partners/tour-seller): его туры лежат
 * в той же таблице с operator_id его карточки гида, запрос тот же.
 *
 * Владелец 24.10 («разве это мы планировали?»): оператор спросил в MAX
 * «какие даты открыты?», а помощник ответил, что инструменты расписания не
 * возвращают и туров нет. Инструментов про туры у него не было вовсе — только
 * CRM. Здесь — свои туры оператора ЦЕЛИКОМ, включая скрытые с витрины
 * (is_published = false): это его собственные туры, не выдача туристу, и
 * шлюз витрины (publicTourSql) к ним не относится. Оператор — из
 * привязанного чата, не из аргументов модели: чужой тур не найти.
 *
 * Занятость — ТОЛЬКО fetchAvailabilityForTour (тот же расчёт, что у гейта
 * брони); свой SQL по tour_availability запрещён — разойдётся с гейтом.
 */

import { pool } from '@/lib/db-pool';
import { createPlannerCache, fetchAvailabilityForTour } from '@/lib/planner';
import { tourTitleMatchesQuery } from '@/lib/operators/chat-dates/parse';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { VEDAR_SEATS_OPERATOR_CHAT_NOTE, VEDAR_SEATS_OPERATOR_TAG, vedarSeatsChatTag } from '@/lib/tours/seats-origin';
import type { SlotInfo } from '@/lib/planner/data';

/**
 * Дата партнёру помощником: свободные места остаются (это его тур), а на
 * дате, где общее число мест назвал Ведар (метка 1543, пункт 0.8), — рядом
 * общее число с пометкой: Ведар назвал его, а не свободные.
 */
const slotWords = (s: SlotInfo): string =>
  `${s.date}: свободно ${s.remaining}${s.vedarSeats === true ? ` (${vedarSeatsChatTag(s.availableSlots)})` : ''}`;

export const MY_TOURS_TOOL_NAME = 'my_tours_schedule';

export const MY_TOURS_TOOL = {
  type: 'function' as const,
  function: {
    name: MY_TOURS_TOOL_NAME,
    description:
      'Свои туры партнёра — туроператора или гида со своими турами (включая скрытые с витрины и неактивные) — и открытые даты со свободными местами по каждому. '
      + 'Зови на «мои туры», «какие даты открыты», «сколько мест на субботу».',
    parameters: {
      type: 'object',
      properties: {
        tour: { type: 'string', description: 'Необязательно: часть названия или номер тура' },
        days: { type: 'string', description: 'Необязательно: на сколько дней вперёд смотреть, 1–120 (по умолчанию 60)' },
      },
    },
  },
};

// 30, не 10 (05.11): у гида 13 туров, и «список моих туров» показывал 10.
const TOURS_LIMIT = 30;
// Свой тур с запросом ищется словами (из #3039): «вачкажец озерки» — это
// «Вачкажец + Озёрки». Окончания и ё судит JS, а не ILIKE целой фразы,
// поэтому с запросом читаются все свои туры, до этого предела.
const OWN_READ_LIMIT = 200;
const DATES_LIMIT = 20;

interface OwnTour {
  id: number;
  title: string;
  is_active: boolean;
  is_published: boolean;
  max_participants: number | null;
  season_start: string | null;
  season_end: string | null;
  /** Сколько своих туров подошло всего, до LIMIT (05.11). */
  total_count?: string;
  /** Ближайшая дата со свободными местами в пределах года (правило 1в); null — нет. */
  nearest_free?: string | null;
}

/** Свой тур под запрос: номер («67», «ID67»), часть названия или слова названия. */
export function ownTourMatches(q: string, t: { id: number; title: string }): boolean {
  const qId = q.replace(/^id\s*/i, '');
  return String(t.id) === qId
    || t.title.toLowerCase().includes(q.toLowerCase())
    || tourTitleMatchesQuery(q, t.title);
}

export function parseDays(v: unknown): number {
  const n = parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return 60;
  return Math.min(n, 120);
}

/** Текст для модели. Отказ базы — «не смог проверить», не «дат нет» (§4.0). */
export async function runMyToursSchedule(
  partnerId: string,
  args: Record<string, unknown>,
  nowMs: number = Date.now(),
): Promise<string> {
  const q = typeof args.tour === 'string' ? args.tour.trim().slice(0, 100) : '';
  const days = parseDays(args.days);

  let all: OwnTour[];
  try {
    const { rows } = await pool.query<OwnTour>(
      `SELECT id, title, is_active, is_published, max_participants,
              season_start::text, season_end::text,
              COUNT(*) OVER ()::text AS total_count,
              ${nearestFreeDateSql('ot')} AS nearest_free
         FROM operator_tours ot
        WHERE operator_id = $1::uuid
          AND deleted_at IS NULL
        ORDER BY is_active DESC, created_at DESC, id
        LIMIT ${q ? OWN_READ_LIMIT : TOURS_LIMIT}`,
      [partnerId],
    );
    all = rows;
  } catch (err) {
    console.error('[my-tours] свои туры партнёра не прочитаны, SQLSTATE', (err as { code?: string })?.code ?? 'нет');
    return 'НЕ УДАЛОСЬ ПРОЧИТАТЬ свои туры — не утверждай, что туров или дат нет; предложи спросить позже.';
  }
  if (all.length === 0) return 'Своих туров нет ни одного (удалённые не считаются).';

  const ownTotal = parseInt(all[0].total_count ?? String(all.length), 10);
  // Прочитаны не все свои туры — отбор по запросу неполон, и «нет» про
  // непрочитанный тур было бы неправдой.
  const unread = q && ownTotal > all.length
    ? `Свои туры прочитаны не все (${all.length} из ${ownTotal}) — не утверждай, что тура нет.`
    : '';
  const found = q ? all.filter((t) => ownTourMatches(q, t)) : all;
  if (found.length === 0) {
    const listed = all.slice(0, TOURS_LIMIT).map((t) => `ID${t.id} «${t.title}»`).join('; ');
    const more = all.length > TOURS_LIMIT ? `; и ещё ${all.length - TOURS_LIMIT}` : '';
    return [
      `Среди своих туров нет подходящего под «${q}». Свои туры (${ownTotal}): ${listed}${more}. Уточни у партнёра, какой из них он имел в виду.`,
      unread,
    ].filter(Boolean).join('\n');
  }
  const tours = found.slice(0, TOURS_LIMIT);

  const from = kamchatkaToday(nowMs);
  const to = new Date(Date.parse(from) + (days - 1) * 86400000).toISOString().slice(0, 10);
  const cache = createPlannerCache();
  const total = q ? found.length : ownTotal;
  const lines = [`Свои туры и открытые даты с ${from} по ${to} (свободные места — с учётом броней):`];
  // Предел сработал — так и сказано (05.11): иначе «тура нет» про отрезанный.
  if (total > tours.length) {
    lines.push(`Показаны ${tours.length} из ${total} — остальные не перечислены; не утверждай, что тура нет, спроси с его названием.`);
  }
  if (unread) lines.push(unread);
  let vedarShown = false;
  for (const t of tours) {
    const flags = [t.is_active ? 'активен' : 'неактивен', t.is_published ? 'на витрине' : 'скрыт с витрины'];
    const season = t.season_start || t.season_end ? ` | сезон ${t.season_start ?? '…'} — ${t.season_end ?? '…'}` : '';
    lines.push(`- ID${t.id} «${t.title}» | ${flags.join(', ')}${t.max_participants ? ` | до ${t.max_participants} чел` : ''}${season}`);
    try {
      const slots = await fetchAvailabilityForTour(String(t.id), from, to, cache);
      if (slots.length === 0 && t.nearest_free && t.nearest_free > to) {
        // Окно пусто, а даты дальше есть (05.11: в ноябре гид открыл июль
        // 2027-го, и «дат нет» было бы неправдой). Показываем первые после окна.
        const from2 = t.nearest_free;
        const to2 = new Date(Date.parse(from2) + (days - 1) * 86400000).toISOString().slice(0, 10);
        const later = await fetchAvailabilityForTour(String(t.id), from2, to2, cache);
        const shownSlots = later.slice(0, DATES_LIMIT);
        if (shownSlots.some((s) => s.vedarSeats === true)) vedarShown = true;
        const shown = shownSlots.map(slotWords).join('; ');
        lines.push(`  В окне до ${to} открытых дат нет. Даты ОТКРЫТЫ дальше — ближайшая ${from2}: `
          + `${shown}${later.length > DATES_LIMIT ? `; и ещё ${later.length - DATES_LIMIT} дат до ${to2}` : ''}. Не говори, что дат нет.`);
      } else if (slots.length === 0) {
        lines.push('  Открытых дат со свободными местами нет ни в этом окне, ни в ближайший год: расписание не заведено или места разобраны. '
          + 'Без расписания запросы мест всё равно принимаются по сезону.');
      } else {
        const shownSlots = slots.slice(0, DATES_LIMIT);
        if (shownSlots.some((s) => s.vedarSeats === true)) vedarShown = true;
        const shown = shownSlots.map(slotWords).join('; ');
        lines.push(`  ${shown}${slots.length > DATES_LIMIT ? `; и ещё ${slots.length - DATES_LIMIT} дат` : ''}`);
      }
    } catch (err) {
      // Отказ называется в логе (§4.0), модели — «не удалось», не «дат нет».
      logSwallowedFailure('my-tours', `открытые даты тура ${t.id}`, err);
      lines.push('  Даты НЕ УДАЛОСЬ ПРОВЕРИТЬ — не утверждай, что их нет.');
    }
  }
  if (vedarShown) {
    lines.push(`Пометка «${VEDAR_SEATS_OPERATOR_TAG}» стоит у ОБЩЕГО числа мест на дате, а не у свободных: его назвал Ведар, а не партнёр. `
      + 'Называя партнёру места на такой дате, называй и общее число с пометкой и объясни словами: '
      + VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  }
  return lines.join('\n');
}
