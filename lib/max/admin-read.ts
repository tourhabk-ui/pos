/**
 * Что администратор видит в MAX — фаза 1, только чтение (слово владельца
 * 23.10: «2б» — смотреть всё, действия с кнопкой — следующим шагом).
 *
 * Ответы детерминированные, без модели: правило отбора — то же, что у
 * сторожей и витрины, а не своё.
 *  - даты    — туры витрины (publicTourSql) и свободные места на 30 дней тем
 *              же расчётом, что гейт брони (fetchAvailabilityForTour);
 *  - брони   — новые, ждут подтверждения оператора; пороги — как у Watchdog
 *              (сутки — «без подтверждения», двое суток — «оператор молчит»);
 *  - заявки  — без ответа человека (UNATTENDED_LEAD_STATUSES), без
 *              псевдолидов чата виджета; порог два часа — как у Watchdog;
 *  - сводка  — readDaySummary, те же числа, что полоса обзора админки;
 *  - здоровье — последний прогон Watchdog: исход, что не проверено, сколько
 *              тревог и каких видов (сами тревоги могут нести координаты SOS —
 *              их здесь нет).
 *
 * ПД туристов (имя, телефон) есть только в бронях и заявках. Эти тексты
 * собираются здесь, отдаются вызывающему с пометкой `pd: true` и уходят
 * ТОЛЬКО в личный чат администратора в MAX (sendPdAlert с явным адресом, без
 * отката на общий чат) — правило владельца 23.08 «ПД только в MAX». В модель
 * и в историю переписки они не попадают.
 *
 * Каждый читатель — три исхода (§4.0): «есть», «нет» словами и «не
 * прочиталось» с SQLSTATE в логе. Пустота при отказе базы — не «ничего нет».
 */

import { pool } from '@/lib/db-pool';
import { createPlannerCache, fetchAvailabilityForTour } from '@/lib/planner';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { readDaySummary } from '@/lib/analytics/day-summary';
import type { Metric } from '@/lib/analytics/day-summary-types';
import { escapeLine } from '@/lib/text/escape-html';
import { VEDAR_SEATS_ADMIN_CHAT_NOTE, vedarSeatsChatTag } from '@/lib/tours/seats-origin';
import { ADMIN_LEAD_BUTTONS, adminBookingOpenButtons, adminLeadOpenButtons } from '@/lib/max/admin-actions';
import { adminQueueButton } from '@/lib/roles/role-menu';
import type { MenuButton } from '@/lib/roles/chat-menu';

/** Предел одного сообщения MAX — с запасом под «и ещё N». */
export const ADMIN_MAX_MESSAGE_CHARS = 3800;
export const ADMIN_DATES_DAYS = 30;
const LIST_LIMIT = 20;
const TOURS_LIMIT = 60;

export type AdminCommand = 'help' | 'dates' | 'bookings' | 'leads' | 'summary' | 'health' | 'queue';

/**
 * Ответ администратору: текст в HTML MAX и есть ли в нём ПД туристов.
 * `buttons` — строки кнопок действий без ПД в подписях («Заявка 1…»): у
 * ответа с ПД они уходят следом отдельным сообщением, у ответа без ПД — под
 * текстом, над строкой меню.
 */
export interface AdminReply {
  text: string;
  pd: boolean;
  buttons?: MenuButton[][];
  /** Подпись сообщения с кнопками, ушедшего следом за списком с ПД: «Открыть бронь из списка выше:». */
  buttonsLabel?: string;
}

/**
 * Команда из текста администратора. null — не понял: отвечает подсказка, а
 * не модель (свободный разговор — следующим шагом, вместе с действиями).
 */
export function adminCommandOf(text: string): AdminCommand | null {
  const t = text.trim().toLowerCase().replace(/ё/g, 'е');
  if (/^\/(start|help)\b/.test(t) || /^(помощь|команды|меню|что умеешь)/.test(t)) return 'help';
  // «я админ», «админка», «меню админа» — меню администратора (слово владельца
  // 26.12). Сама фраза прав не даёт: adminCommandOf зовут только там, где
  // администратор уже опознан по привязке (findMaxAdmin / findTelegramAdmin),
  // и adminChatYieldsToPartner — только при admin.outcome === 'admin'.
  // Конец слова — через \p{L}: \b в JS кириллицу не видит.
  if (/^(?:я\s+админ|админ(?:ка|ку)?|меню\s+админа)[\s,.!?…]*$/u.test(t)) return 'help';
  // Раньше «заявок» и «броней»: «очередь заявок после отказа» — это очередь.
  // «В первую очередь покажи даты» — оборот речи, а не команда: его очередью не считаем.
  if (/после отказ/.test(t)
    || (/(^|[^а-я])очеред[ьи]/.test(t) && !/(перв|втор|треть|последн|сво)[а-я]*\s+очеред/.test(t))) return 'queue';
  if (/дат|расписан|свободн.*мест/.test(t)) return 'dates';
  if (/брон/.test(t)) return 'bookings';
  if (/заявк|лид/.test(t)) return 'leads';
  if (/сводк|итог|за сутки|посетител/.test(t)) return 'summary';
  if (/здоров|состояни|сбо|сторож|watchdog/.test(t)) return 'health';
  return null;
}

export const ADMIN_HELP_TEXT = [
  'Что спросить (словами или одним словом):',
  '• <b>даты</b> — открытые даты всех туров витрины на 30 дней, со свободными местами;',
  '• <b>брони</b> — брони, которые ждут подтверждения оператора, с контактами туристов;',
  '• <b>заявки</b> — заявки без ответа человека, с контактами;',
  '• <b>очередь</b> — кому после отказа нужен звонок или замена, с контактами; под списком кнопки «Взял N»;',
  '• <b>сводка</b> — посетители, MCP, A2A и ответы Кузьмича за сегодня и вчера;',
  '• <b>здоровье</b> — последний прогон сторожа платформы: что проверено, сколько тревог.',
  '',
  'Под ответом те же кнопки: Даты, Брони, Заявки, Сводка, Здоровье, Помощь.',
  'Заявку можно отметить: кнопка «Заявка N» под списком, затем «Связался», «Договорились» или «Отказ» и «Да». '
    + 'До «Да» ничего не меняется, вопрос живёт 15 минут.',
  'Даты за оператора — фразой, как пишет оператор: «открой 3 и 5 декабря на Горелый, 6 мест». '
    + 'Покажу, что откроется по каждой дате, и спрошу «Да»; закрытые оператором даты не открываю, '
    + 'оператору сообщу, что даты открыли вы.',
  'Бронь за оператора: кнопка «Бронь N» под списком «Брони», затем «Оператор подтвердил» и «Да» — '
    + 'только если оператор сказал вам «да». Туристу уйдёт подтверждение, оператору — что подтвердили вы.',
  'Пост в канал — «пост» и с новой строки текст. Покажу, как он выйдет, и спрошу «Да»; в вопросе назову, в какие каналы он уйдёт. '
    + 'Текст проходит ту же проверку, что все посты канала.',
].join('\n');

/** «2026-10-25» → «25.10». */
function dm(date: string): string {
  const [, m, d] = date.split('-');
  return `${d}.${m}`;
}

function sqlstate(err: unknown): string {
  return (err as { code?: string })?.code ?? 'нет SQLSTATE';
}

/** Склеить строки, не перешагнув предел сообщения; хвост называется числом. */
export function fitLines(head: string[], items: string[], limit = ADMIN_MAX_MESSAGE_CHARS): string {
  const out = [...head];
  let size = out.join('\n').length;
  let shown = 0;
  for (const line of items) {
    if (size + line.length + 1 > limit - 40) break;
    out.push(line);
    size += line.length + 1;
    shown++;
  }
  if (shown < items.length) out.push(`…и ещё ${items.length - shown} — откройте админку.`);
  return out.join('\n');
}

// ── даты ────────────────────────────────────────────────────────────────

export async function readOpenDates(nowMs: number = Date.now()): Promise<AdminReply> {
  let tours: Array<{ id: string; title: string; operator: string | null }>;
  try {
    const { rows } = await pool.query<{ id: string; title: string; operator: string | null }>(
      `SELECT ot.id::text AS id, ot.title, COALESCE(p.company_name, p.name) AS operator
         FROM operator_tours ot
         LEFT JOIN partners p ON p.id = ot.operator_id
        WHERE ${publicTourSql('ot')}
        ORDER BY operator NULLS LAST, ot.title
        LIMIT ${TOURS_LIMIT}`,
    );
    tours = rows;
  } catch (err) {
    console.error('[max/admin] туры витрины не прочитаны, SQLSTATE', sqlstate(err));
    return { text: 'Даты не прочитались: база не ответила. Это не «дат нет» — спросите чуть позже.', pd: false };
  }
  if (tours.length === 0) return { text: 'На витрине нет ни одного тура — открытых дат нет.', pd: false };

  const from = kamchatkaToday(nowMs);
  const to = new Date(Date.parse(from) + (ADMIN_DATES_DAYS - 1) * 86400000).toISOString().slice(0, 10);
  const cache = createPlannerCache();
  // Строка — тур целиком, с оператором впереди: «и ещё N» считает туры, и
  // заголовок оператора не остаётся без туров под ним, когда список обрезан.
  const items: string[] = [];
  let withDates = 0;
  let unchecked = 0;
  // Строки с пометкой «число назвал Ведар»: объяснение к ним — одно, в шапке.
  const tagged: string[] = [];
  for (const t of tours) {
    const who = `${escapeLine(t.operator ?? 'оператор не указан')} · ${escapeLine(t.title)}`;
    try {
      const slots = await fetchAvailabilityForTour(t.id, from, to, cache);
      if (slots.length === 0) {
        items.push(`• ${who}: открытых дат нет`);
      } else {
        withDates++;
        // Число — свободные; общее число назвал Ведар (метка 1543, пункт 0.8) —
        // пометка у общего числа, не у свободных, объяснение — одно в шапке.
        const head8 = slots.slice(0, 8);
        const shown = head8.map((s) => `${dm(s.date)} — ${s.remaining}${s.vedarSeats === true ? ` (${vedarSeatsChatTag(s.availableSlots)})` : ''}`).join(', ');
        const line = `• ${who}: ${shown}${slots.length > 8 ? ` и ещё ${slots.length - 8}` : ''}`;
        items.push(line);
        if (head8.some((s) => s.vedarSeats === true)) tagged.push(line);
      }
    } catch (err) {
      console.error('[max/admin] даты тура не проверены, SQLSTATE', sqlstate(err));
      unchecked++;
      items.push(`• ${who}: даты не проверились`);
    }
  }
  const head = [
    `<b>Открытые даты ${dm(from)}–${dm(to)}</b> (по Камчатке; число — свободные места с учётом броней)`,
    `Туров на витрине: ${tours.length}${tours.length === TOURS_LIMIT ? ' (показаны первые)' : ''}, с открытыми датами: ${withDates}`
      + (unchecked > 0 ? `, не проверились: ${unchecked}` : '') + '.',
  ];
  const plain = fitLines(head, items);
  if (tagged.length === 0) return { text: plain, pd: false };
  // Объяснение — в шапке, а не под списком: список режется по пределу
  // сообщения, шапка — нет. Строка с пометкой могла не войти в сообщение —
  // тогда объяснять нечего. Пометка без объяснения хуже лишнего объяснения:
  // если без него в сообщение входит строка с пометкой, объяснение остаётся.
  const withNote = fitLines([...head, VEDAR_SEATS_ADMIN_CHAT_NOTE], items);
  // Строка входит в сообщение целиком или не входит (`fitLines`), поэтому
  // ищется вхождением, а не по строкам: в названии тура бывает перевод строки.
  const showsTag = (text: string) => tagged.some((l) => text.includes(l));
  return { text: showsTag(withNote) || showsTag(plain) ? withNote : plain, pd: false };
}

// ── брони ───────────────────────────────────────────────────────────────

interface BookingRow {
  id: string; booking_date: string; participants: number; tourist_name: string | null; tourist_phone: string | null;
  age_h: number; title: string | null; operator: string | null; total: number;
}

export async function readPendingBookings(): Promise<AdminReply> {
  let rows: BookingRow[];
  try {
    ({ rows } = await pool.query<BookingRow>(
      `SELECT ob.id::text AS id, ob.booking_date::text AS booking_date, ob.participants,
              ob.tourist_name, ob.tourist_phone,
              FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - ob.created_at)) / 3600)::int AS age_h,
              ot.title, COALESCE(p.company_name, p.name) AS operator,
              COUNT(*) OVER ()::int AS total
         FROM operator_bookings ob
         LEFT JOIN operator_tours ot ON ot.id = ob.operator_tour_id
         LEFT JOIN partners p ON p.id = ot.operator_id
        WHERE ob.booking_status = 'new' AND ob.deleted_at IS NULL
        ORDER BY ob.created_at ASC
        LIMIT ${LIST_LIMIT}`,
    ));
  } catch (err) {
    console.error('[max/admin] брони не прочитаны, SQLSTATE', sqlstate(err));
    return { text: 'Брони не прочитались: база не ответила. Это не «броней нет» — спросите чуть позже.', pd: false };
  }
  if (rows.length === 0) return { text: 'Броней, которые ждут подтверждения оператора, нет.', pd: false };
  const total = rows[0].total;
  // Номер строки — номер кнопки «Бронь N» под списком (первые ADMIN_LEAD_BUTTONS).
  const items = rows.map((r, i) => {
    const age = r.age_h >= 48 ? `ждёт ${r.age_h} ч — оператор молчит больше двух суток`
      : r.age_h >= 24 ? `ждёт ${r.age_h} ч — больше суток` : `ждёт ${r.age_h} ч`;
    const who = [r.tourist_name, r.tourist_phone].filter(Boolean).map(escapeLine).join(', ') || 'контакт не записан';
    return `${i < ADMIN_LEAD_BUTTONS ? `${i + 1}.` : '•'} №${r.id} · ${escapeLine(r.title ?? 'тур удалён')} · `
      + `${escapeLine(r.operator ?? 'оператор не указан')} · ${dm(r.booking_date)} · ${r.participants} чел · ${who} · ${age}`;
  });
  const head = [`<b>Ждут подтверждения оператора: ${total}</b>${total > rows.length ? ` (показаны ${rows.length} старших)` : ''}`];
  return {
    text: fitLines(head, items), pd: true,
    buttons: adminBookingOpenButtons(rows.map((r) => r.id)), buttonsLabel: 'Открыть бронь из списка выше:',
  };
}

// ── заявки ──────────────────────────────────────────────────────────────

interface LeadRow {
  id: string; name: string | null; phone: string | null; route_title: string | null;
  age_h: number; addressee: string | null; kind: string; total: number;
}

export async function readWaitingLeads(): Promise<AdminReply> {
  let rows: LeadRow[];
  try {
    // Предикат псевдолида — по колонкам leads без алиаса: отбор внутри CTE,
    // до соединения с partners, где `name` есть у обеих таблиц.
    ({ rows } = await pool.query<LeadRow>(
      `WITH l AS (
         SELECT id, name, phone, route_title, created_at, operator_id, source_data
           FROM leads
          WHERE status = ANY($1::text[]) AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}
       )
       SELECT l.id::text AS id, l.name, l.phone, l.route_title,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - l.created_at)) / 3600)::int AS age_h,
              COALESCE(p.company_name, p.name) AS addressee,
              COALESCE(l.source_data->>'type', '') AS kind,
              COUNT(*) OVER ()::int AS total
         FROM l
         LEFT JOIN partners p ON p.id = l.operator_id
        ORDER BY l.created_at ASC
        LIMIT ${LIST_LIMIT}`,
      [[...UNATTENDED_LEAD_STATUSES]],
    ));
  } catch (err) {
    console.error('[max/admin] заявки не прочитаны, SQLSTATE', sqlstate(err));
    return { text: 'Заявки не прочитались: база не ответила. Это не «заявок нет» — спросите чуть позже.', pd: false };
  }
  // «Очередь после отказа» — рядом с заявками: отказ закрывает заявку, и в этом списке её уже нет.
  if (rows.length === 0) return { text: 'Заявок без ответа человека нет.', pd: false, buttons: [[adminQueueButton()]] };
  const total = rows[0].total;
  // Номер строки — номер кнопки «Заявка N» под списком (первые ADMIN_LEAD_BUTTONS).
  const items = rows.map((r, i) => {
    const who = [r.name, r.phone].filter(Boolean).map(escapeLine).join(', ') || 'контакт не записан';
    const what = r.route_title ? escapeLine(r.route_title) : r.kind ? escapeLine(r.kind) : 'без темы';
    const to = r.addressee ? `оператору ${escapeLine(r.addressee)}` : 'без адресата';
    const age = r.age_h >= 2 ? `ждёт ${r.age_h} ч — больше двух часов` : 'меньше двух часов';
    return `${i < ADMIN_LEAD_BUTTONS ? `${i + 1}.` : '•'} ${who} · ${what} · ${to} · ${age}`;
  });
  const head = [`<b>Заявки без ответа человека: ${total}</b>${total > rows.length ? ` (показаны ${rows.length} старших)` : ''}`];
  return {
    text: fitLines(head, items), pd: true,
    buttons: [...adminLeadOpenButtons(rows.map((r) => r.id)), [adminQueueButton()]],
  };
}

// ── сводка ──────────────────────────────────────────────────────────────

function metricLine<T>(label: string, m: Metric<T>, show: (v: T) => string): string {
  return m.ok ? `• ${label}: сегодня ${show(m.today)}, вчера ${show(m.yesterday)}` : `• ${label}: не загрузилось`;
}

/**
 * Поверхность ответа Кузьмича → где спрашивали. Ответ ИИ-агенту по A2A и ответ
 * человеку на сайте — разные вещи (перепись 22.12, prod-check 215: за 7 суток
 * 86 ответов из 123 ушли по A2A ботам каталогов и проверяльщикам), а в сводке
 * они стояли одним числом.
 */
const KUZMICH_SURFACE_GROUP: Record<string, string> = {
  web: 'сайт', 'web-stream': 'сайт', widget: 'сайт',
  a2a: 'агентам по A2A',
  telegram: 'Telegram и MAX', max: 'Telegram и MAX',
};
const KUZMICH_GROUP_ORDER = ['сайт', 'агентам по A2A', 'Telegram и MAX', 'прочее'];

/** «42 ответов (сайт 5, агентам по A2A 37)» — группы с нулём не печатаются. */
export function kuzmichAnswersText(v: { answers: number; by_surface: Record<string, number> }): string {
  const groups = new Map<string, number>();
  for (const [surface, n] of Object.entries(v.by_surface)) {
    const g = KUZMICH_SURFACE_GROUP[surface] ?? 'прочее';
    groups.set(g, (groups.get(g) ?? 0) + n);
  }
  const parts = KUZMICH_GROUP_ORDER.filter((g) => (groups.get(g) ?? 0) > 0).map((g) => `${g} ${groups.get(g)}`);
  return parts.length > 0 ? `${v.answers} ответов (${parts.join(', ')})` : `${v.answers} ответов`;
}

export async function readDaySummaryText(now: Date = new Date()): Promise<AdminReply> {
  try {
    const s = await readDaySummary(now);
    return {
      text: [
        `<b>Сводка суток</b> (по Камчатке, сегодня ${dm(s.today)} — до текущей минуты)`,
        metricLine('Люди', s.people, (v) => `${v.visitors} посетителей, ${v.views} просмотров`),
        metricLine('MCP', s.mcp, (v) => `${v.calls} вызовов от ${v.callers}`),
        metricLine('A2A', s.a2a, (v) => `${v.requests} запросов от ${v.callers}`),
        metricLine('Кузьмич', s.kuzmich, kuzmichAnswersText),
      ].join('\n'),
      pd: false,
    };
  } catch (err) {
    console.error('[max/admin] сводка не собрана:', err instanceof Error ? err.message.slice(0, 200) : String(err));
    return { text: 'Сводка не собралась. Числа — в админке, в полосе обзора.', pd: false };
  }
}

// ── здоровье ────────────────────────────────────────────────────────────

interface RunRow {
  status: string; ended_at: string; age_min: number; error_msg: string | null;
  alerts: number | null; alert_types: string[] | null;
}

export async function readHealth(): Promise<AdminReply> {
  let row: RunRow | undefined;
  try {
    const { rows } = await pool.query<RunRow>(
      `SELECT r.status, r.ended_at::text AS ended_at,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - r.ended_at)) / 60)::int AS age_min,
              r.error_msg,
              CASE WHEN jsonb_typeof(r.metadata->'alerts') = 'array' THEN jsonb_array_length(r.metadata->'alerts') END AS alerts,
              (SELECT array_agg(DISTINCT a->>'type')
                 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.metadata->'alerts') = 'array'
                                                THEN r.metadata->'alerts' ELSE '[]'::jsonb END) a) AS alert_types
         FROM agent_run_history r
        WHERE r.agent_id = 'watchdog'
        ORDER BY r.ended_at DESC
        LIMIT 1`,
    );
    row = rows[0];
  } catch (err) {
    console.error('[max/admin] прогон сторожа не прочитан, SQLSTATE', sqlstate(err));
    return { text: 'Состояние не прочиталось: база не ответила. Это не «всё в порядке».', pd: false };
  }
  if (!row) return { text: 'Сторож платформы (Watchdog) ещё ни разу не записал прогон — состояние неизвестно.', pd: false };
  const when = row.age_min < 60 ? `${row.age_min} мин назад` : `${Math.floor(row.age_min / 60)} ч назад`;
  const late = row.age_min > 85 ? ' — дольше обычного, сторож мог остановиться' : '';
  const verdict = row.status === 'success' ? 'всё проверено'
    : row.status === 'partial' ? `проверено не всё: ${escapeLine(row.error_msg ?? 'причина не записана')}`
      : `прогон упал: ${escapeLine(row.error_msg ?? 'причина не записана')}`;
  const alerts = row.alerts === null ? 'тревоги в прогоне не записаны'
    : row.alerts === 0 ? 'тревог нет'
      : `тревог: ${row.alerts} (${(row.alert_types ?? []).filter(Boolean).map(escapeLine).join(', ') || 'виды не записаны'})`;
  return {
    text: [`<b>Сторож платформы</b>: последний прогон ${when}${late}.`, `• ${verdict};`, `• ${alerts}.`,
      'Подробно — в админке, раздел «Здоровье».'].join('\n'),
    pd: false,
  };
}

/** Ответ на команду. help — текст подсказки. */
export async function adminReplyFor(cmd: AdminCommand, nowMs: number = Date.now()): Promise<AdminReply> {
  switch (cmd) {
    case 'help': return { text: ADMIN_HELP_TEXT, pd: false };
    case 'dates': return readOpenDates(nowMs);
    case 'bookings': return readPendingBookings();
    case 'leads': return readWaitingLeads();
    case 'queue': return (await import('@/lib/max/admin-queue')).readAdminQueue();
    case 'summary': return readDaySummaryText(new Date(nowMs));
    case 'health': return readHealth();
  }
}
