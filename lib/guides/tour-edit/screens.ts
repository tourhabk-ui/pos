/**
 * Экраны «Мои туры» гида в кабинете в чате (MAX и Telegram) — тексты и
 * кнопки, без базы. Персональных данных здесь нет: тур, цена, даты и
 * сколько мест записано числом — поэтому экраны идут и в Telegram.
 *
 * Всё, что ввёл человек (название и тексты тура), экранируется: HTML
 * разбирает мессенджер.
 */

import { tourTextLines } from './text-ask';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';
import { cabinetNavRows, type CabinetButton, type CabinetScreen } from '@/lib/chat-cabinet/screens';
import { cabinetPayload, TOUR_DATES_MAX_PAGE } from '@/lib/chat-cabinet/payload';
import { ruShort } from '@/lib/analytics/kamchatka-day';
import { formatRub } from '@/lib/transfers/charter-format';
import { PRICE_UNIT_LABELS } from '@/lib/tours/labels';
import { tourPath } from '@/lib/tours/tour-url';
import { GUIDE_OWN_PATH } from '@/lib/partners/cabinet-links';
import type { TourProgramStep } from '@/lib/tours/tour-write';
import { FIELD_LABEL, LIMITS, type EditField, type EditReject, type EditValue } from './parse';
import { DRAFT_TTL_HOURS, type ChatTour, type TourDay } from './store';
import { ownTourStateWords, publishBlockerLabel } from '@/lib/guides/own-tour-words';
import { VEDAR_SEATS_OPERATOR_CHAT_NOTE, vedarSeatsChatTag } from '@/lib/tours/seats-origin';

const BUTTON_TEXT_MAX = 40;
/** Дней на странице дат. */
export const DAYS_PER_PAGE = 14;
/** Сколько туров-кнопок в выборе (по числу в payload: 0–7). */
export const CHOOSE_MAX = 8;

function clip(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function buttonText(s: string): string {
  return clip(s.replace(/\s+/g, ' '), BUTTON_TEXT_MAX);
}

function screen(lines: Array<string | null | undefined>, rows: CabinetButton[][]): CabinetScreen {
  return {
    text: lines.filter((l): l is string => typeof l === 'string').join('\n'),
    rows: [...rows.filter((r) => r.length > 0), ...cabinetNavRows()],
    pd: false,
  };
}

function storefrontWords(t: ChatTour): string {
  if (!t.isActive) return 'скрыт';
  if (!t.isPublished) return 'черновик — туристы не видят';
  return 'на витрине';
}

export function priceWords(price: number | null, unit: string | null): string {
  if (price === null) return 'цена не записана';
  const u = unit ? PRICE_UNIT_LABELS[unit] : undefined;
  return u ? `${formatRub(price)} ${u}` : formatRub(price);
}

function base(url: string): string {
  return url.replace(/\/$/, '');
}

/** Образец фразы правки — с коротким именем тура гида. */
export function shortTourName(title: string): string {
  const words = title.replace(/[«»"]/g, '').split(/\s+/).filter((w) => w.length >= 4 && /^[А-ЯЁA-Z]/.test(w));
  const pick = words.find((w) => !/^(Восхождение|Экскурсия|Тур|Поход|Сплав|Вулкан)$/i.test(w)) ?? words[0];
  return pick ?? clip(title, 20);
}

export const FORMAT_LINES = (name: string): string[] => [
  'Править текст тура — одним сообщением, тур и поле через двоеточие:',
  `• <code>${escapeLine(name)}: описание: …</code>`,
  `• <code>${escapeLine(name)}: анонс: …</code> — короткая строка под названием`,
  `• <code>${escapeLine(name)}: цена 16000</code>`,
  `• <code>${escapeLine(name)}: программа:</code> и шаги с новой строки: «1. Дорога: выезд в 7:00…»`,
  `• <code>${escapeLine(name)}: что взять: ботинки, куртка, перчатки</code>`,
  '• ещё поля: название, что включено, не входит, безопасность.',
  'Я покажу, что было и что станет, — запишется только после кнопки «Сохранить».',
];

// ── Мои туры ────────────────────────────────────────────────────────────────

/** Кнопка «Новый тур» — под «Моими турами» и в подсказке. */
const NEW_TOUR_ROW: CabinetButton[] = [{ text: 'Новый тур', payload: cabinetPayload.tourNew() }];

/** Как создать тур (31.10): фраза или документ; запись — только кнопкой. */
export const NEW_TOUR_LINES: readonly string[] = [
  'Новый тур — одним сообщением:',
  '<code>новый тур: Восхождение на Горелый; цена 15000; группа 4; описание: Подъём на действующий вулкан…</code>',
  '• цена — в рублях, за человека; если за всю группу — «цена 60000 за группу»;',
  '• группа — сколько человек вы берёте максимум;',
  '• описание — последним, можно с абзацами.',
  'Или документом Word (.docx) в MAX: первая строка — название в «ёлочках», подпись к файлу — «цена 15000; группа 4».',
  'Я покажу, что получится, — тур создаст только кнопка «Создать черновик». Черновик туристы не видят; на сайт он выходит после проверки администратором — кнопка «На проверку» у тура.',
];

export function newTourHintScreen(): CabinetScreen {
  return screen(['<b>Новый тур</b>', ...NEW_TOUR_LINES], [[{ text: '‹ Мои туры', payload: cabinetPayload.myTours() }]]);
}

/** Закрыть даты сразу у нескольких туров и увидеть уже закрытые (#5013). */
const CLOSE_ROW: CabinetButton[] = [{ text: 'Закрыть даты', payload: cabinetPayload.closureNew() }, { text: 'Закрытые даты', payload: cabinetPayload.closureList() }];

export function myToursScreen(tours: readonly ChatTour[], siteBase: string, notice?: string | null): CabinetScreen {
  if (tours.length === 0) {
    return screen(
      [notice ?? null, '<b>Мои туры</b>', 'Своих туров пока нет — создайте первый.', ...NEW_TOUR_LINES, `Раздел на сайте: ${base(siteBase)}${GUIDE_OWN_PATH}`],
      [NEW_TOUR_ROW],
    );
  }
  const lines: string[] = [];
  if (notice) lines.push(notice);
  lines.push('<b>Мои туры</b>');
  for (const t of tours) lines.push(`• ${escapeLine(t.title)} — ${storefrontWords(t)} · ${priceWords(t.basePrice, t.priceUnit)}`);
  lines.push('Нажмите тур: даты, правка текста и цены, на сайт или с сайта. «Новый тур» — завести ещё один.');
  return screen(lines, [...tours.slice(0, 12).map((t) => [{ text: buttonText(t.title), payload: cabinetPayload.tour(t.id) }]), CLOSE_ROW, NEW_TOUR_ROW]);
}

function filled(t: ChatTour, f: EditField): string {
  const v = t.fields[f];
  if (v === null || v === undefined) return 'не записано';
  if (typeof v === 'string') return `${v.length} знаков`;
  if (Array.isArray(v)) return f === 'program' ? `шагов: ${v.length}` : `пунктов: ${v.length}`;
  return 'есть';
}

/** Витринный гейт тура для экрана: ответ базы или «не проверилось». */
export type TourGateView = { onStorefront: boolean; blockers: readonly string[] } | 'unknown';

export function tourScreen(t: ChatTour, siteBase: string, notice?: string | null, gate: TourGateView = 'unknown'): CabinetScreen {
  const lines: string[] = [];
  if (notice) lines.push(notice);
  const onSite = gate === 'unknown' ? t.isActive && t.isPublished : gate.onStorefront;
  lines.push(
    `<b>${escapeLine(t.title)}</b>`,
    `Состояние: ${gate === 'unknown' ? storefrontWords(t) : ownTourStateWords(gate.onStorefront)}. Цена: ${priceWords(t.basePrice, t.priceUnit)}.`,
    `Группа: ${t.maxParticipants === null ? 'не записана' : `до ${t.maxParticipants} чел.`}`,
    `Анонс — ${filled(t, 'short_description')}; описание — ${filled(t, 'description')}; программа — ${filled(t, 'program')}.`,
    `Что включено — ${filled(t, 'included')}; не входит — ${filled(t, 'not_included')}; что взять — ${filled(t, 'what_to_bring')}; безопасность — ${filled(t, 'safety_notes')}.`,
  );
  // Чего не хватает до сайта — тем же SQL, что проверяет кнопка
  // (lib/guides/own-tour-publish); не проверилось — так и сказано (§4.0).
  // Публикацию ставит одобрение администратора (план готовности 23.11, этап 4):
  // кнопка гида — просьба. Одобренный и скрытый тур возвращается сразу.
  const askText = t.isPublished ? 'Вернуть на сайт' : 'На проверку';
  // Не опубликован, но «идёт через проверку» — значит просьба уже ждёт.
  const asked = !t.isPublished && t.throughReview;
  const publish: CabinetButton[] = [];
  if (asked && !onSite) {
    lines.push('Тур ждёт проверки администратором: на сайт он выйдет после одобрения.');
  } else if (gate === 'unknown') {
    lines.push(`Чего не хватает до сайта — не проверилось: база не ответила. Кнопка «${askText}» проверит сама.`);
    if (!onSite) publish.push({ text: askText, payload: cabinetPayload.tourPublish(t.id), intent: 'positive' });
  } else if (gate.onStorefront) {
    publish.push({ text: 'Снять с сайта', payload: cabinetPayload.tourUnpublish(t.id), intent: 'negative' });
  } else if (gate.blockers.length > 0) {
    lines.push('Чего не хватает до сайта:', ...gate.blockers.map((b) => `• ${escapeLine(publishBlockerLabel(b))}`));
  } else {
    lines.push(t.isPublished
      ? 'До сайта всего хватает: «Вернуть на сайт» — и тур снова увидят туристы.'
      : 'До сайта всего хватает: отправьте тур на проверку — туристы увидят его после одобрения администратором.');
    publish.push({ text: askText, payload: cabinetPayload.tourPublish(t.id), intent: 'positive' });
  }
  const rows: CabinetButton[][] = [
    [{ text: 'Даты', payload: cabinetPayload.tourDates(t.id) }, { text: 'Править текст', payload: cabinetPayload.tourHint(t.id) }],
    publish,
  ];
  if (onSite) rows.push([{ text: 'Страница тура', url: `${base(siteBase)}${tourPath({ id: t.id, slug: t.slug })}` }]);
  rows.push([{ text: '‹ Мои туры', payload: cabinetPayload.myTours() }]);
  return screen(lines, rows);
}

export function hintScreen(t: ChatTour): CabinetScreen {
  return screen(
    [
      `<b>${escapeLine(t.title)}</b> — правка текста`, ...FORMAT_LINES(shortTourName(t.title)),
      'Весь текст тура сразу — документом Word (.docx) в диалог с ботом в MAX: разложу по полям и покажу, что было и что станет.',
    ],
    [[{ text: '‹ Тур', payload: cabinetPayload.tour(t.id) }]],
  );
}

// ── Предпросмотр правки ─────────────────────────────────────────────────────

const PREVIEW_LIVE_MAX = 700;
const PREVIEW_NEW_MAX = 2200;
const PREVIEW_STEP_MAX = 300;

function renderValue(field: EditField, v: unknown, max: number, unit: string | null): { text: string; clipped: boolean } {
  if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) return { text: '<i>не записано</i>', clipped: false };
  if (field === 'base_price') return { text: priceWords(typeof v === 'number' ? v : Number(v), unit), clipped: false };
  let clipped = false;
  let out: string;
  if (field === 'program' && Array.isArray(v)) {
    out = (v as TourProgramStep[]).map((s, i) => {
      const text = s.text ?? '';
      if (text.length > PREVIEW_STEP_MAX) clipped = true;
      return `${i + 1}. <b>${escapeLine(s.title)}</b>${text ? ` — ${escapeHtml(clip(text, PREVIEW_STEP_MAX))}` : ''}`;
    }).join('\n');
  } else if (Array.isArray(v)) {
    out = v.map((x) => `• ${escapeHtml(String(x))}`).join('\n');
  } else {
    const s = String(v);
    if (s.length > max) clipped = true;
    return { text: escapeHtml(clip(s, max)), clipped };
  }
  if (out.length > max) {
    // Режем по строкам: обрезанная HTML-сущность сломала бы сообщение.
    const keep: string[] = [];
    let len = 0;
    for (const line of out.split('\n')) {
      if (len + line.length > max) break;
      keep.push(line);
      len += line.length + 1;
    }
    return { text: `${keep.join('\n')}\n…`, clipped: true };
  }
  return { text: out, clipped };
}

/**
 * Что будет с правкой после «Сохранить» (план готовности 23.11, этап 4).
 * «Сразу на сайте» было правдой, пока правка писалась в живую строку; теперь
 * содержание опубликованного тура выходит на витрину только после одобрения.
 */
export function afterSaveWords(tour: { throughReview: boolean }): string {
  return tour.throughReview
    ? 'Правка уйдёт на проверку администратору: на сайте до одобрения — прежняя версия.'
    : 'Тур не на витрине: правка запишется сразу, туристы увидят её после публикации.';
}

export function previewScreen(args: {
  draftId: string;
  tour: ChatTour;
  field: EditField;
  newValue: EditValue;
  liveValue: unknown;
  /** Тур поменяли после прежнего предпросмотра — сказать это сверху. */
  changedNotice?: boolean;
}): CabinetScreen {
  const { tour, field } = args;
  const lines: string[] = [];
  if (args.changedNotice) {
    lines.push('Пока черновик ждал, это поле тура изменили (на сайте или другой кнопкой). Ничего не записал — вот что в нём сейчас.');
  }
  lines.push(`<b>${escapeLine(tour.title)}</b> — ${FIELD_LABEL[field]}`);
  if (field === 'base_price') {
    lines.push(`Было: ${priceWords(typeof args.liveValue === 'number' ? args.liveValue : null, tour.priceUnit)}`);
    lines.push(`Станет: <b>${priceWords(Number(args.newValue), tour.priceUnit)}</b>`);
    lines.push('Цена на уже записанные брони не меняется — только для новых.');
  } else {
    const was = renderValue(field, args.liveValue, PREVIEW_LIVE_MAX, tour.priceUnit);
    const next = renderValue(field, args.newValue, PREVIEW_NEW_MAX, tour.priceUnit);
    lines.push('<b>Было:</b>', was.text, '', '<b>Станет:</b>', next.text);
    if (was.clipped || next.clipped) lines.push('(Здесь сокращено для чата — сохранится полностью.)');
  }
  lines.push('', `Ничего не записано, пока вы не нажмёте «Сохранить». ${afterSaveWords(tour)} Черновик ждёт ${DRAFT_TTL_HOURS} часа.`);
  return screen(lines, [[
    { text: 'Сохранить', payload: cabinetPayload.editSave(args.draftId), intent: 'positive' },
    { text: 'Отмена', payload: cabinetPayload.editCancel(args.draftId), intent: 'negative' },
  ]]);
}

export function chooseTourScreen(draftId: string, field: EditField, tours: readonly ChatTour[], words: string | null): CabinetScreen {
  const lines = [
    words ? `«${escapeHtml(words)}» — подходит несколько ваших туров.` : 'Тур в сообщении не назван.',
    `Какой тур правим (${FIELD_LABEL[field].toLowerCase()})? Нажмите — покажу, что было и что станет.`,
  ];
  if (tours.length > CHOOSE_MAX) lines.push(`Показаны первые ${CHOOSE_MAX}. Другой — назовите точнее перед двоеточием.`);
  return screen(lines, [
    ...tours.slice(0, CHOOSE_MAX).map((t, i) => [{ text: buttonText(t.title), payload: cabinetPayload.editTour(draftId, i) }]),
    [{ text: 'Отмена', payload: cabinetPayload.editCancel(draftId), intent: 'negative' as const }],
  ]);
}

export function savedScreen(args: {
  field: EditField; title: string; tourId: string; slug: string | null; siteBase: string; published: boolean;
  /**
   * Правка ушла на проверку администратору, а не на витрину (план готовности
   * 23.11, этап 4): строка — что сказать. null — записано сразу.
   */
  pending?: string | null;
  /** Туроператору — «‹ Календарь» вместо кнопок «Моих туров» гида (09.11). */
  back?: DatesBack;
}): CabinetScreen {
  const url = `${base(args.siteBase)}${tourPath({ id: args.tourId, slug: args.slug })}`;
  const what = `${FIELD_LABEL[args.field].toLowerCase()} тура «${escapeLine(args.title)}»`;
  const lines = args.pending
    // «На сайте — сразу» при правке на проверке было бы неправдой.
    ? [`Принято: ${what}.`, escapeHtml(args.pending)]
    : [
      `Сохранено: ${what}.`,
      args.published ? `На сайте — сразу: ${url}` : 'Тур не на витрине: туристы увидят правку, когда он будет опубликован.',
    ];
  return screen(lines, [args.back === 'calendar'
    ? backRow('calendar', null)
    : [{ text: 'К туру', payload: cabinetPayload.tour(args.tourId) }, { text: '‹ Мои туры', payload: cabinetPayload.myTours() }]]);
}

export const EDIT_TEXT = {
  noAccount: 'Править тур из чата может карточка с кабинетом на сайте. Ничего не записал.',
  toursFailed: 'Туры не прочитались — база не ответила. Это не «туров нет». Ничего не записал, попробуйте ещё раз.',
  draftFailed: 'Черновик правки не записался — база не ответила. В туре ничего не изменено, попробуйте ещё раз.',
  saveFailed: 'Не сохранилось — база не ответила. В туре ничего не изменено, нажмите «Сохранить» ещё раз.',
  notFound: 'Этот черновик не найден в этом чате — в туре ничего не изменено.',
  savedBefore: 'Эта правка уже сохранена.',
  cancelledBefore: 'Эту правку уже отменили — в туре ничего не изменено.',
  superseded: 'Эту правку заменило ваше следующее сообщение — сохраняется только последняя. В туре ничего не изменено.',
  expired: `Черновик ждал больше ${DRAFT_TTL_HOURS} часов и устарел. В туре ничего не изменено — пришлите правку ещё раз.`,
  cancelled: 'Отменено. В туре ничего не изменено.',
  needTour: 'Сначала выберите тур кнопкой выше.',
  tourGone: 'Тур удалён или больше не ваш — ничего не записал.',
  staleButton: 'Кнопка устарела — пришлите правку ещё раз.',
  sameValue: 'Это ровно то, что уже записано в туре, — сохранять нечего.',
  notGuide: 'Туры в чате правит гид со своими турами. Ничего не записал.',
  operatorOwnerOnly: 'Цену и тексты тура из чата меняет только владелец карточки. Ничего не записал.',
  operatorNotHere: 'Эта кнопка — для гида, туроператору она не открыта. Ничего не записал. У туроператора в чате — «Календарь» и правка тура одной фразой, например «Название: цена 18 000».',
  tourNotFound: 'Тур не найден среди ваших.',
} as const;

export function rejectText(field: EditField, r: EditReject): string {
  const name = FIELD_LABEL[field];
  switch (r.reason) {
    case 'empty': return `${name}: после двоеточия пусто. Ничего не записал.`;
    case 'too_short': return `${name}: нужно хотя бы ${r.max} знаков. Ничего не записал.`;
    case 'too_long': return `${name}: ${r.got} знаков, а помещается ${r.max}. Сократите — ничего не записал.`;
    case 'bad_price': return 'Цена — одним числом в рублях: «цена 16000» или «цена 16 000». Ничего не записал.';
    case 'price_range': return `Цена — от ${formatRub(LIMITS.priceMin)} до ${formatRub(LIMITS.priceMax)}. Ничего не записал.`;
    case 'too_many': return `${name}: ${r.got} пунктов, а помещается ${r.max}. Ничего не записал.`;
    case 'item_too_long': return `${name}: пункт ${r.index} длиннее ${r.max} знаков. Ничего не записал.`;
    case 'step_no_title': return `${name}: у шага ${r.index} нет заголовка. Пишите «Заголовок: текст» — ничего не записал.`;
  }
}

/** Текст тура из базы (05.11): поля в форме фразы правки. */
/**
 * Кнопка «назад» экранов правки: гиду — его тур или «Мои туры», туроператору
 * — «Календарь» (09.11): «Мои туры» с кнопками тура у него нет, а чужая
 * кнопка ответила бы отказом.
 */
function backRow(back: DatesBack, tourId: string | null): CabinetButton[] {
  if (back === 'calendar') return [{ text: '‹ Календарь', payload: cabinetPayload.calendar() }];
  return tourId
    ? [{ text: '‹ Тур', payload: cabinetPayload.tour(tourId) }]
    : [{ text: 'Мои туры', payload: cabinetPayload.myTours() }];
}

export function tourTextScreen(t: ChatTour, siteOwnUrl: string, back: DatesBack = 'tour'): CabinetScreen {
  return screen(tourTextLines(t, shortTourName(t.title), siteOwnUrl), [backRow(back, t.id)]);
}

export function noticeWithTours(text: string, tours: readonly ChatTour[] | null, back: DatesBack = 'tour'): CabinetScreen {
  const lines = [text];
  if (tours && tours.length) {
    lines.push('Ваши туры:', ...tours.slice(0, 30).map((t) => `• ${escapeLine(t.title)}`));
    lines.push(...FORMAT_LINES(shortTourName(tours[0]!.title)));
  }
  return screen(lines, [backRow(back, null)]);
}

// ── Даты ────────────────────────────────────────────────────────────────────

const WEEKDAY = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function weekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAY[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()]!;
}

/** Куда ведёт «назад» из дат: к карточке тура гида или к календарю оператора. */
export type DatesBack = 'tour' | 'calendar';

/**
 * «Календарь» оператора (02.11): свои туры, кнопка каждого — его даты на 14
 * дней с «Открыть» / «Закрыть». Туры — только этой карточки (operator_id).
 */
export function calendarScreen(tours: readonly ChatTour[]): CabinetScreen {
  const lines: string[] = ['<b>Календарь</b>'];
  const live = tours.filter((t) => t.isActive);
  if (live.length === 0) {
    lines.push('Своих действующих туров нет — открывать даты нечему.');
    return screen(lines, []);
  }
  lines.push('«Закрыть даты» — день, период или дни недели у всех туров или выбранных. Или нажмите тур — его даты на 14 дней: открыть на всю группу или закрыть. Брони при закрытии не отменяются.');
  const rows: CabinetButton[][] = [CLOSE_ROW, ...live.slice(0, 20).map((t) => [{ text: t.title.slice(0, 40), payload: cabinetPayload.tourDates(t.id) }])];
  if (live.length > 20) lines.push(`Показаны первые 20 туров из ${live.length}.`);
  return screen(lines, rows);
}

/**
 * «Как вы выезжаете» на экране дат (#3476 шаг 4, слово владельца 17.11
 * «Сайт и чат»): строка о режиме тура и кнопка смены. Тот же выбор, что в
 * карточке тура на сайте (components/operator/Tours/TourScheduleKind).
 */
export function scheduleKindLine(t: Pick<ChatTour, 'scheduleKind' | 'seasonStart' | 'seasonEnd'>): string {
  if (t.scheduleKind === 'any_day') {
    if (!t.seasonStart || !t.seasonEnd) {
      return 'Как вы выезжаете: в любой день сезона — но сезон у тура не записан, и туристы этого не увидят. Начало и конец сезона — в карточке тура на сайте.';
    }
    return `Как вы выезжаете: в любой день сезона (${ruShort(t.seasonStart)}–${ruShort(t.seasonEnd)}). Даты ниже — исключения: закрыть день, ограничить места.`;
  }
  if (t.scheduleKind === 'departures') return 'Как вы выезжаете: только в свои даты — туристы выбирают из открытых ниже.';
  return 'Как вы выезжаете: не указано — без расписания туристы оставляют заявку на дату внутри сезона, а если сезон не записан или прошёл — на любую дату. Места подтверждаете вы.';
}

function scheduleKindButtons(t: Pick<ChatTour, 'id' | 'scheduleKind'>): CabinetButton[] {
  const out: CabinetButton[] = [];
  if (t.scheduleKind !== 'any_day') out.push({ text: 'Выезжаю в любой день сезона', payload: cabinetPayload.scheduleKind(t.id, 'any_day') });
  if (t.scheduleKind !== 'departures') out.push({ text: 'Только мои даты', payload: cabinetPayload.scheduleKind(t.id, 'departures') });
  return out;
}

function inSeason(t: Pick<ChatTour, 'seasonStart' | 'seasonEnd'>, date: string): boolean {
  return Boolean(t.seasonStart && t.seasonEnd && date >= t.seasonStart && date <= t.seasonEnd);
}

export function datesScreen(args: { tour: ChatTour; days: readonly TourDay[]; page: number; notice?: string | null; back?: DatesBack }): CabinetScreen {
  const { tour, days, page } = args;
  const lines: string[] = [];
  if (args.notice) lines.push(args.notice);
  lines.push(`<b>${escapeLine(tour.title)}</b> — даты`, scheduleKindLine(tour));
  const anyDay = tour.scheduleKind === 'any_day';
  const buttons: CabinetButton[] = [];
  let vedarShown = false;
  for (const d of days) {
    const day = `${ruShort(d.date)} ${weekday(d.date)}`;
    const open = d.slots !== null && !d.closed && d.slots > 0;
    let state: string;
    if (open) {
      // Общее число мест назвал Ведар (метка 1543, пункт 0.8) — те же слова,
      // что у свободных мест в других сообщениях чата: «всего мест N — …».
      const vedar = d.vedarSeats === true;
      if (vedar) vedarShown = true;
      state = `открыта: ${vedar ? vedarSeatsChatTag(d.slots) : `мест ${d.slots}`}${d.taken > 0 ? `, записано ${d.taken}` : ''}`;
    }
    else if (d.closed) state = `закрыта${d.taken > 0 ? `, записано ${d.taken}` : ''}`;
    // В любой день сезона день без строки календаря свободен для заявки (lib/tours/request-window).
    else if (anyDay && d.slots === null) state = inSeason(tour, d.date) ? 'свободна для заявки' : 'вне сезона';
    else state = 'не открыта';
    lines.push(`• ${day} — ${state}`);
    const requestDay = anyDay && d.slots === null && !d.closed && inSeason(tour, d.date);
    if (open || requestDay) buttons.push({ text: `Закрыть ${ruShort(d.date)}`, payload: cabinetPayload.dateClose(tour.id, d.date) });
    else if (tour.maxParticipants !== null && tour.maxParticipants > 0) {
      buttons.push({ text: `Открыть ${ruShort(d.date)}`, payload: cabinetPayload.dateOpen(tour.id, d.date) });
    }
  }
  if (vedarShown) lines.push(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  // Под объяснением о числе Ведара фраза читалась бы вторым способом его
  // поправить, а уже открытую дату она не переписывает (`chatOpenInput`,
  // `skipExisting = true`) — это сказано прямо (находка проверки 06.12).
  const phraseKeepsOpen = vedarShown ? ' Уже открытую дату фраза не переписывает.' : '';
  if (tour.maxParticipants !== null && tour.maxParticipants > 0) {
    lines.push(`«Открыть» — на всю группу, ${tour.maxParticipants} мест. Другое число — фразой «открой 5 августа, 4 места» (в MAX).${phraseKeepsOpen}`);
  } else {
    lines.push(`Размер группы у тура не записан — открыть дату кнопкой нечем. Фразой «открой 5 августа, 4 места» — в MAX.${phraseKeepsOpen}`);
  }
  lines.push('Закрытие снимает дату с продажи; брони на неё не отменяются.');
  const rows: CabinetButton[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  rows.push(scheduleKindButtons(tour));
  const nav: CabinetButton[] = [];
  if (page > 0) nav.push({ text: '‹ Раньше', payload: cabinetPayload.tourDates(tour.id, page - 1) });
  if (page < TOUR_DATES_MAX_PAGE) nav.push({ text: 'Позже ›', payload: cabinetPayload.tourDates(tour.id, page + 1) });
  rows.push(nav);
  rows.push([args.back === 'calendar'
    ? { text: '‹ Календарь', payload: cabinetPayload.calendar() }
    : { text: '‹ Тур', payload: cabinetPayload.tour(tour.id) }]);
  return screen(lines, rows);
}
