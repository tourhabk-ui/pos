/**
 * Каждый, кто трогает статус брони, отвечает: возвращает ли он места.
 *
 * ── Чем это оплачено (#1816) ──────────────────────────────────────────────
 *
 * 11.09 счётчик `tour_availability.booked_slots` сделали двусторонним: до того
 * он умел только расти, и ОДНОГО цикла «дату выкупили — дату отменили»
 * хватало, чтобы эта дата тура больше не приняла ни одной оплаты (CHECK
 * `booked_valid` роняет транзакцию платежа изнутри).
 *
 * Первый заход подключил вычитание к ДВУМ путям — тем, что нашлись глазами.
 * Перепись нашла ещё один живой (`/api/operator/bookings/[id]`: отменял без
 * возврата мест, без `cancelled_at` и вообще без транзакции) и ЧЕТВЁРТУЮ,
 * ничейную реализацию отмены (`bookingService.cancel()`) с выдуманным
 * `refundAmount: 0` внутри. Правило, которое держится на том, что автор
 * вспомнил все места, ломается на пятом. Сам ничейный сервис
 * (`lib/services/tours/booking.service.ts`, его `update` писал любой статус
 * мимо возврата мест) удалён 05.12 — пункт 0.3 плана броней; вернётся писатель
 * статуса под любым именем — перепись ниже потребует от него ответа.
 *
 * Она же нашла и мою ошибку в обратную сторону: я подключил вычитание к
 * OCTO — и был неправ. Там контракт «счётчик не трогаем» заморожен отдельно и
 * раньше (#336, `octo-no-counter-writes`), потому что канал пишет ХОЛДЫ, а
 * счётчик несёт смысл «оплаченные участники». Вызов был холостым по
 * построению и молча переезжал чужое обдуманное решение; чужой сторож меня и
 * поймал. Посылка теперь не в памяти, а строкой в реестре — вместе с
 * условием, при котором её придётся пересмотреть.
 *
 * ── Почему реестр широкий, а не умный регексп ─────────────────────────────
 *
 * Первая версия этого сторожа искала писателей регекспом и МОЛЧА пропускала
 * два самых важных роута: `\$` внутри двойных кавычек доезжал до grep как
 * якорь конца строки, и `booking_status = $` не находилось нигде. Сторож при
 * этом был зелёным — то есть ровно тот дефект, ради которого он писался:
 * проверка, которая выглядит работающей и не работает.
 *
 * Вторая версия читала контекст `SET` — и пропускала уже другое: два роута
 * собирают `SET ${updateFields.join(', ')}` шаблоном, и слова
 * `booking_status` в тексте запроса нет вовсе.
 *
 * Оба промаха — один урок, записанный в CLAUDE.md ценой 42P08: **статикой
 * судить нельзя**. Поэтому сеть здесь нарочно широкая (файл трогает
 * `operator_bookings` и упоминает `booking_status`), а решение принимает
 * человек и записывает строкой. Лишняя запись стоит одной строки; пропущенный
 * писатель стоит мёртвой даты тура.
 */
import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
const parse = (rel: string, src: string) =>
  ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const codeCache = new Map<string, string>();
/**
 * Код файла без комментариев — по синтаксическому дереву, а не регуляркой.
 * Комментарий заменяется пробелами (строки остаются на местах), строки и
 * шаблоны кода не трогаются. Обе регулярки, что стояли здесь раньше, ошибались:
 * - блок «слеш-звёздочка … звёздочка-слеш» по всему файлу съедал код после
 *   `*` + `/*` или `image/*` внутри строки — до следующего конца блока (ревью #4176);
 * - снятие одних строк, которые НАЧИНАЮТСЯ комментарием, оставляло в коде тело
 *   многострочного блока и комментарий после кода, и проверка «releases»
 *   зеленела на выключенном вызове вычитания (ревью #4177).
 */
function codeOf(rel: string): string {
  const hit = codeCache.get(rel);
  if (hit !== undefined) return hit;
  const src = read(rel);
  const file = parse(rel, src);
  const ranges = new Map<number, number>();
  const add = (rs: ts.CommentRange[] | undefined) => {
    for (const r of rs ?? []) ranges.set(r.pos, r.end);
  };
  const visit = (n: ts.Node): void => {
    // Внутрь JSDoc не заходим: он уже снят как комментарий узла, а `//` в его
    // тексте прочиталось бы комментарием до конца строки — вместе с кодом за ним.
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
    add(ts.getLeadingCommentRanges(src, n.pos));
    add(ts.getTrailingCommentRanges(src, n.end));
    add(ts.getLeadingCommentRanges(src, n.end));
    for (const c of n.getChildren(file)) visit(c);
  };
  visit(file);
  let code = src;
  for (const [pos, end] of [...ranges].sort((a, b) => b[0] - a[0])) {
    code = code.slice(0, pos) + src.slice(pos, end).replace(/[^\n]/g, ' ') + code.slice(end);
  }
  codeCache.set(rel, code);
  return code;
}

/**
 * Ответ каждого файла, который трогает статус брони (пункт 0.4 плана броней,
 * docs/BOOKING_SYSTEM_PLAN.md: причина у каждого файла и запрет роста).
 *
 * Род ответа — что файл делает со статусом:
 * - `releases` — пишет `cancelled` и возвращает места; вызов
 *   `releaseSlotsForCancelledBooking(client, …)` проверяется по коду;
 * - `cancels-unpaid` — пишет `cancelled`, но вычитать нечего: такие брони
 *   оплачены не были по построению;
 * - `never-cancels` — пишет статус, но не `cancelled`;
 * - `reads-only` — статус только читает, а пишет другие колонки. Это
 *   проверяется: в SET его `UPDATE operator_bookings` нет `booking_status`,
 *   а подстановка `${…}` — только из названных в записи (`setTemplates`).
 *
 * Род проверяется в обе стороны (ревью #4177): писатель, переставший писать
 * статус, краснеет — его переводят в `reads-only` и опускают потолок;
 * `never-cancels`, записавший `'cancelled'`, краснеет тоже. SET читается
 * синтаксическим деревом и сканером с учётом скобок, кавычек и комментариев
 * SQL, каждый `UPDATE operator_bookings` запроса отдельно; не прочитался или
 * не кончился в своей строке — красный «не смог проверить», а не зелёный.
 * У `never-cancels` значение статуса — строка или CASE со строками; статус из
 * параметра запроса записан в `statusFromParam` с причиной, и строки
 * `'cancelled'` в коде такого файла нет ни в каком регистре — и в сравнении
 * тоже: сравнение сужает вход, и суженное значение уходит в параметр. Ветка
 * CASE, которую не прочитать (скобки с параметром, подзапрос), — «не смог
 * проверить», а не пропуск.
 *
 * У `releases` каждый UPDATE, который может отменить, вычитает клиентом своей
 * транзакции: первый аргумент вычитания — параметр функции, и эта функция
 * сама содержит текст UPDATE. Текст UPDATE в константе модуля, свойстве
 * объекта или обёртке, а вычитание в другом колбэке транзакции — красный «не
 * смог проверить». Тот же UPDATE не меняет `payment_status`. У
 * `cancels-unpaid` у каждой отмены одно из условий WHERE, соединённых AND
 * (не OR, не NOT и не RETURNING; OR или подстановка `${…}` вне скобок
 * делают всё WHERE одним условием), целиком говорит «не оплачена»:
 * `paid_at IS NULL` или `payment_status <> 'paid'`; бронь канала OCTO —
 * `octo_api_key_id = $n` — принимается только у файла с записью `octoChannel`.
 *
 * Чего проверка не видит и что названо: значение из константы другого файла;
 * статус, записанный функцией из другого файла; что пишет подстановка `${…}`
 * в SET — в ней не видно ни статуса, ни `payment_status` (такая подстановка
 * считается возможной отменой, а у «только читает» и «отмену не пишет»
 * обязана быть названа); смена `payment_status` ОТДЕЛЬНЫМ запросом, функцией
 * или запросом к API до отмены — вычитание читает `payment_status` в момент
 * вызова и тогда ничего не вернёт; ветки `if`/`else` одной функции (вычитание
 * в одной ветке засчитывается отмене в другой).
 *
 * Причина есть у каждой записи и обязана быть ПРОВЕРЯЕМОЙ по коду рядом, а не
 * «кажется, тут не бывает оплаченных». Две причины прежней редакции к 05.12
 * устарели молча: выдача QR давно не ставит `pending_payment`, а приёмник
 * оплаты кабинета с #3444 (16.11) не отменяет бронь при отказе платежа.
 */
type Answer =
  | {
    kind: 'releases'; reason: string;
    /**
     * Функции файла, чей UPDATE пишет статус из параметра или подстановки, но
     * отмены не пишет, — с причиной. Исключение покрывает КАЖДЫЙ такой UPDATE
     * этой функции, поэтому причина обязана быть верна для всех; строка
     * `'cancelled'` в значении статуса исключением не прикрывается. Остальной
     * UPDATE, который может записать cancelled, обязан вычитать места.
     */
    notCancellingIn?: Readonly<Record<string, string>>;
  }
  | {
    kind: 'cancels-unpaid'; reason: string;
    /**
     * Отмена брони канала OCTO одного ключа (`octo_api_key_id = $n` в WHERE)
     * засчитывается за «не оплачена» только у файла с этой записью — и с
     * причиной, почему у такой брони оплаты на нашей стороне нет.
     * `octo_uuid` не годится: он есть у каждой брони, и с сайта тоже.
     */
    octoChannel?: string;
  }
  | {
    kind: 'never-cancels'; reason: string; setTemplates?: readonly string[];
    /**
     * Статус пишется из параметра запроса (`booking_status = $1`): какое значение
     * в нём придёт, по тексту SQL не сказать. Запись называет, почему там не
     * бывает cancelled; без неё такое присваивание — «не смог проверить».
     */
    statusFromParam?: string;
  }
  | { kind: 'reads-only'; reason: string; setTemplates?: readonly string[] };

const ANSWERS: Readonly<Record<string, Answer>> = {
  'lib/requests/reschedule/sources.ts': {
    kind: 'reads-only',
    reason: 'перенос выезда (#5013): после подтверждения партнёра меняются даты брони, статус остаётся прежним; отмены здесь нет',
  },
  // ── Пишут отмену и возвращают места ─────────────────────────────────────
  'app/api/bookings/[id]/cancel/route.ts': {
    kind: 'releases',
    reason: 'отмена туристом: ставит cancelled и в той же транзакции возвращает места; бронь без префикса op- отменяет через cancelBooking из lib/bookings/booking.service.ts',
  },
  'app/api/cron/test-booking-cancel/route.ts': {
    kind: 'releases',
    reason: 'отменяет только НАШУ тестовую неоплаченную бронь («ТЕСТ…», 02.11) и зовёт вычитание в той же транзакции: у неоплаченной оно ничего не меняет, но правило одно',
  },
  'lib/bookings/owner-status.ts': {
    kind: 'releases',
    reason: 'дверь продавца тура (кабинет оператора, «Свои туры» гида, кнопки в чате, администратор за оператора в MAX): статус из запроса по ALLOWED_TRANSITIONS, при отмене места возвращаются в той же транзакции',
  },
  'app/api/operator/bookings/[id]/route.ts': {
    kind: 'releases',
    reason: 'старый PUT оператора, назначен к снятию (пункт 0.2 плана броней): статус из тела запроса, при отмене места возвращаются в той же транзакции под блокировкой строки',
  },
  'lib/bookings/booking.service.ts': {
    kind: 'releases',
    reason: 'подтверждение, отмена, перенос и завершение брони (Telegram-кнопки оператора, /api/bookings/[id]); cancelBooking возвращает места в той же транзакции — и чинит #1814: до 11.09 писала в чужую таблицу bookings',
    notCancellingIn: {
      rescheduleBooking: 'значение $6 — nextStatus = currentStatus: перенос статуса не меняет, а отменённую и завершённую бронь отклоняет раньше (TERMINAL_STATUSES, CANCELLED_STATUSES)',
    },
  },

  // ── Пишут отмену, но вычитать нечего ────────────────────────────────────
  'app/api/cron/abandoned-bookings/route.ts': {
    kind: 'cancels-unpaid',
    reason: 'отменяет только pending_payment при paid_at IS NULL и payment_status <> paid — счётчик наполняет платёжный вебхук, у неоплаченной брони в нём ничего нет',
  },
  'app/api/cron/health/route.ts': {
    kind: 'cancels-unpaid',
    reason: 'гасит истёкшие OCTO-холды в статусе new: по построению не были оплачены, и условие paid_at IS NULL стоит в самом UPDATE',
  },
  'lib/octo/service.ts': {
    kind: 'cancels-unpaid',
    reason: 'канал пишет ХОЛДЫ (new → confirmed → cancelled), а счётчик несёт смысл «оплаченные участники»: инкремента на этих бронях нет по построению. Контракт заморожен отдельно и раньше — #336, сторож tests/unit/octo-no-counter-writes.test.ts. ' +
      'ПЕРЕСМОТРЕТЬ, если канальная бронь начнёт доходить до оплаты на нашей стороне: тогда инкремент появится, и вычитание станет обязательным',
    octoChannel: 'cancelBooking отменяет только бронь, заведённую этим ключом реселлера (octo_api_key_id = $3): это холд канала, оплату за него реселлер берёт у себя, на нашей стороне её нет (#336)',
  },

  // ── Пишут статус, но никогда не отменённый ──────────────────────────────
  'app/api/payments/webhook/route.ts': {
    kind: 'never-cancels',
    reason: 'при успешной оплате ставит confirmed только брони в confirmed или pending_payment, иначе статус не трогает (§7, не трогать)',
  },
  'app/api/hub/operator/payments/webhook/route.ts': {
    kind: 'never-cancels',
    reason: 'при успешной оплате ставит confirmed только брони в confirmed или pending_payment; отказ и ожидание платежа с #3444 (16.11) меняют только payment_status — отменённой бронь не делают',
  },
  'app/api/payments/tochka/webhook/route.ts': {
    kind: 'never-cancels',
    reason: 'при оплате по СБП ставит confirmed брони в confirmed или pending_payment; отмену не пишет',
  },
  'app/api/octo/bookings/[uuid]/status/route.ts': {
    kind: 'never-cancels',
    reason: 'переводит confirmed в completed (REDEEMED в OCTO) или no_show и проверяет это явно; отмену не пишет',
    statusFromParam: 'значение $1 — internalStatus: completed для REDEEMED, иначе no_show; вход ограничен z.enum([REDEEMED, NO_SHOW])',
  },

  // ── Статус только читают, а пишут другое ────────────────────────────────
  'app/api/cron/tour-review-request/route.ts': {
    kind: 'reads-only',
    reason: 'читает booking_status = completed в отборе, пишет только review_requested_at',
  },
  'lib/account/erase.ts': {
    kind: 'reads-only',
    reason: 'статус брони не меняет: читает его в отборе блокирующих заявок, пишет только обезличенные контакты и причину отмены',
    // N — подпись вместо имени; reasonErased — замена причины отмены.
    setTemplates: ['N', "reasonErased('cancellation_reason')"],
  },
  'lib/guides/team-queries.ts': {
    kind: 'reads-only',
    reason: 'статус брони не меняет: читает booking_status только в WHERE (активные брони гида), пишет лишь guide_partner_id',
  },
  'lib/agents/execution/initiative-executor.ts': {
    kind: 'reads-only',
    reason: 'читает booking_status = confirmed в отборе, пишет только пометку admin_notes',
  },
  'app/api/cron/tour-reminder/route.ts': {
    kind: 'reads-only',
    reason: 'пишет только флаг reminder_sent_24h; статус читает в отборе',
  },
  'app/api/cron/payment-test-setup/route.ts': {
    kind: 'reads-only',
    reason: 'служебную бронь пробы оплаты создаёт сразу в pending_payment (INSERT, а не смена статуса), при сносе пишет только deleted_at',
  },
  'lib/bookings/notify-operator.ts': {
    kind: 'reads-only',
    reason: 'статус брони не меняет: пишет только uon_request_id и uon_synced_at, а статус передаёт в уведомление продавцу (кнопки ответа гиду под ждущей бронью)',
  },
  'app/api/payments/tochka/qr/route.ts': {
    kind: 'reads-only',
    reason: 'выдаёт QR только подтверждённой неоплаченной брони и пишет лишь tochka_qr_id: статус при выдаче QR не меняется (§7) — pending_payment отменялся бы кроном через сутки',
  },
};

/**
 * Запрет роста (пункт 0.4 плана броней). Писателей статуса брони — файлов
 * родов `releases`, `cancels-unpaid`, `never-cancels` — сейчас 12, и больше
 * не становится: план ведёт их к одной двери подтверждения (пункт 4.1,
 * остальные писатели переводятся на неё по одному PR), а журнал переходов
 * (пункт 4.2) проверяется на каждом писателе из этой переписи.
 *
 * Новый переход статуса идёт через существующую дверь —
 * `lib/bookings/booking.service.ts` или `lib/bookings/owner-status.ts`.
 * Потолок только опускается: писателей стало меньше — тест требует опустить
 * его. Поднять — только словом владельца, записанным здесь с датой.
 */
const STATUS_WRITERS_CEILING = 12;

const isWriter = (a: Answer) => a.kind !== 'reads-only';

const UPDATE_BOOKINGS = /UPDATE\s+(?:ONLY\s+)?(?:public\.)?"?operator_bookings\b"?/i;

/** Одно присваивание в SET: колонка слева, выражение справа, подстановки `${…}` в нём. */
interface SetItem { column: string; value: string; templates: string[] }
/** SET одного `UPDATE operator_bookings`: прочитан — или названо, почему нет (§4.0). */
type SetRead = { items: SetItem[] } | { unreadable: string };

/** Один `UPDATE operator_bookings`: его SET, остаток запроса после SET и функция кода, где он стоит. */
interface Update { set: SetRead; tail: string; fn: string; scope: ts.Node; node: ts.Node }

const MODULE_LEVEL = '(уровень модуля)';
/** Ближайшая именованная функция над узлом — ей принадлежит запрос. Колбэк транзакции имени не имеет. */
function namedScope(n: ts.Node, file: ts.SourceFile): { fn: string; scope: ts.Node } {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return { fn: p.name.getText(file), scope: p };
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) {
      return { fn: p.parent.name.text, scope: p };
    }
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p))
      && (ts.isPropertyAssignment(p.parent) || ts.isPropertyDeclaration(p.parent))
      && (ts.isIdentifier(p.parent.name) || ts.isStringLiteral(p.parent.name))) {
      return { fn: p.parent.name.text, scope: p };
    }
  }
  return { fn: MODULE_LEVEL, scope: file };
}

const updatesCache = new Map<string, Update[]>();
/**
 * Каждый `UPDATE operator_bookings` в строках и шаблонах файла. Строки
 * берутся синтаксическим деревом: комментарий кода в них не попадает, а
 * подстановка `${…}` приходит целиком, сколько бы шаблонов в ней ни лежало.
 * Регулярка, стоявшая здесь в первой редакции, обрывала SET на первом WHERE
 * или обратной кавычке — и присваивание статуса после подзапроса, после
 * вложенного шаблона или после комментария SQL со словом where выпадало из
 * проверки молча (ревью #4177).
 */
function updatesOf(rel: string): Update[] {
  const hit = updatesCache.get(rel);
  if (hit) return hit;
  const file = parse(rel, read(rel));
  const out: Update[] = [];
  const visit = (n: ts.Node): void => {
    let text: string | null = null;
    const exprs: string[] = [];
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) text = n.text;
    else if (ts.isTemplateExpression(n)) {
      text = n.head.text + n.templateSpans.map((sp, i) => {
        exprs.push(sp.expression.getText(file));
        return `\u0000${i}\u0000${sp.literal.text}`;
      }).join('');
    }
    if (text !== null && UPDATE_BOOKINGS.test(text)) {
      const where = namedScope(n, file);
      const glued = ts.isBinaryExpression(n.parent) && (
        n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken
        || n.parent.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken
      );
      if (glued) out.push({ set: { unreadable: 'запрос склеен через «+»: часть SET может прийти из другой строки' }, tail: '', ...where, node: n });
      else for (const r of readSets(text, exprs)) out.push({ ...r, ...where, node: n });
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  updatesCache.set(rel, out);
  return out;
}
const setsOf = (rel: string) => updatesOf(rel).map((u) => u.set);

/**
 * SET каждого `UPDATE operator_bookings` в тексте запроса — их бывает
 * несколько в одном запросе (два CTE приёмника оплаты). SET кончается на
 * WHERE, FROM, RETURNING, `;` или закрывающей скобке CTE вне скобок и кавычек.
 * Не кончился в этой строке — «не смог проверить»: остаток SET может прийти из
 * другой строки (`sql += …`, голова запроса в константе, `[…].join`), и
 * «статус не пишет» по половине запроса было бы враньём (§4.0). Остаток
 * запроса (`tail`) — от конца SET до `;` или скобки CTE: в нём WHERE.
 */
function readSets(text: string, exprs: readonly string[]): Array<{ set: SetRead; tail: string }> {
  const sql = stripSqlComments(text);
  const updates = [...sql.matchAll(new RegExp(UPDATE_BOOKINGS.source, 'gi'))];
  if (updates.length === 0) return [{ set: { unreadable: 'UPDATE operator_bookings прятался в комментарии SQL' }, tail: '' }];
  return updates.map((u) => readSet(sql.slice(u.index + u[0].length), exprs));
}

/**
 * Комментарии SQL — пробелом, сканером, который знает кавычки: `--` и `/*`
 * внутри строки SQL (`'см. -- заметку'`, `'/*'`) — текст, а не комментарий.
 * Регулярка, стоявшая здесь, снимала их и вместе с ними присваивание статуса
 * между двумя такими строками (Bugbot, #4177). Блок «слеш-звёздочка …
 * звёздочка-слеш» вложенный, как в PostgreSQL; незакрытый гасит остаток —
 * дальше запроса нет. Перевод строки после `--` остаётся.
 */
function stripSqlComments(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === '"') {
      const close = text.indexOf(ch, i + 1);
      if (close === -1) return out + text.slice(i);
      out += text.slice(i, close + 1);
      i = close;
    } else if (ch === '-' && text[i + 1] === '-') {
      const nl = text.indexOf('\n', i);
      if (nl === -1) return `${out} `;
      out += ' ';
      i = nl - 1;
    } else if (ch === '/' && text[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      for (; j < text.length && depth > 0; j++) {
        if (text[j] === '/' && text[j + 1] === '*') { depth++; j++; } else if (text[j] === '*' && text[j + 1] === '/') { depth--; j++; }
      }
      if (depth > 0) return `${out} `;
      out += ' ';
      i = j - 1;
    } else out += ch;
  }
  return out;
}

/** Сканер SQL: позиция первой `;` или лишней `)` вне скобок и кавычек от `from`; -1 — кавычка не закрыта. */
function statementEnd(body: string, from: number): number {
  let depth = 0;
  for (let i = from; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" || ch === '"') {
      const close = body.indexOf(ch, i + 1);
      if (close === -1) return -1;
      i = close;
    } else if (ch === '(') depth++;
    else if (ch === ')') { if (depth === 0) return i; depth--; } else if (ch === ';' && depth === 0) return i;
  }
  return body.length;
}

/**
 * Условия WHERE остатка запроса, соединённые AND вне скобок, — каждое без
 * внешних скобок и приведения типа. WHERE ищется вне скобок и кавычек и
 * кончается на RETURNING; WHERE нет — пустой список. OR или подстановка `${…}`
 * вне скобок — всё WHERE одним условием, и `flatBy` называет причину:
 * `a AND b OR c AND paid_at IS NULL` PostgreSQL читает как
 * `(a AND b) OR (c AND paid_at IS NULL)`, и отдельное `paid_at IS NULL` в нём
 * бронь не защищает; что принесёт подстановка, не видно. Подстановка сразу
 * после `$` (`$${n}`) — номер параметра, а не текст запроса: WHERE она не сплющивает.
 */
interface Where { conds: string[]; flatBy: 'OR' | '${…}' | null }
function whereConjuncts(tail: string): Where {
  const out: string[] = [];
  const word = (i: number, w: string) => (i === 0 || !/\w/.test(tail[i - 1] ?? ''))
    && new RegExp(`^${w}\\b`, 'i').test(tail.slice(i, i + w.length + 1));
  let depth = 0;
  let from = -1;
  let start = -1;
  let flatBy: Where['flatBy'] = null;
  let i = 0;
  for (; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === "'" || ch === '"') {
      const close = tail.indexOf(ch, i + 1);
      if (close === -1) break;
      i = close;
    } else if (ch === '\u0000') {
      const close = tail.indexOf('\u0000', i + 1);
      if (close === -1) break;
      if (depth === 0 && from !== -1 && tail[i - 1] !== '$') flatBy ??= '${…}';
      i = close;
    } else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && from === -1) {
      if (word(i, 'WHERE')) { from = i + 5; start = from; i += 4; }
    } else if (depth === 0) {
      if (word(i, 'AND')) { out.push(tail.slice(from, i)); from = i + 3; i += 2; } else if (word(i, 'RETURNING')) break;
      else if (word(i, 'OR')) flatBy ??= 'OR';
    }
  }
  if (flatBy) return { conds: [unwrap(tail.slice(start, i))].filter((c) => c !== ''), flatBy };
  if (from !== -1) out.push(tail.slice(from, i));
  return { conds: out.map(unwrap).filter((c) => c !== ''), flatBy: null };
}

function readSet(rest: string, exprs: readonly string[]): { set: SetRead; tail: string } {
  const no = (why: string) => ({ set: { unreadable: why }, tail: '' });
  const set = /^\s*(?:(?:AS\s+)?[a-z_]\w*\s+)?SET\b/i.exec(rest);
  if (!set) return no('после UPDATE operator_bookings не найден SET');
  const body = rest.slice(set[0].length);
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  let i = 0;
  let ended = false;
  for (; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" || ch === '"') {
      const close = body.indexOf(ch, i + 1);
      if (close === -1) return no(`незакрытая кавычка ${ch} в SET`);
      i = close; // '' внутри строки SQL — две кавычки подряд, сканер проходит их как две строки
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) { ended = true; break; } // скобка CTE закрыла сам UPDATE
      depth--;
    } else if (depth === 0 && ch === ',') {
      parts.push(body.slice(from, i));
      from = i + 1;
    } else if (depth === 0 && ch === ';') { ended = true; break; }
    else if (
      depth === 0 && !/\w/.test(body[i - 1] ?? ' ')
      && /^(?:WHERE|FROM|RETURNING)\b/i.test(body.slice(i))
      && !/\bDISTINCT\s*$/i.test(body.slice(0, i)) // «IS DISTINCT FROM» — сравнение, а не FROM запроса
    ) { ended = true; break; }
  }
  if (!ended) {
    return no(depth !== 0
      ? 'незакрытая скобка в SET'
      : 'SET не кончается в этой строке (нет WHERE, FROM, RETURNING): остаток может прийти из другой строки');
  }
  parts.push(body.slice(from, i));
  const end = statementEnd(body, i);
  const templatesOf = (s: string) => [...s.matchAll(/\u0000(\d+)\u0000/g)].map((m) => exprs[Number(m[1])]);
  return {
    set: {
      items: parts.map((p) => {
        const eq = p.indexOf('=');
        return {
          column: eq === -1 ? '' : p.slice(0, eq).trim(),
          value: (eq === -1 ? p : p.slice(eq + 1)).trim(),
          templates: templatesOf(p),
        };
      }),
    },
    tail: end === -1 ? '' : body.slice(i, end),
  };
}

/**
 * Какие значения запишет присваивание статуса: строка SQL или CASE, у которого
 * каждая ветка THEN и ELSE — строка или сам booking_status. Условия WHEN не
 * записываются и не считаются. Параметр, подстановка, функция — null: по
 * тексту не сказать.
 */
function statusValues(value: string): string[] | null {
  const v = unwrap(value);
  const one = new RegExp(`^'((?:[^']|'')*)'${CAST}$`).exec(v);
  if (one) return [one[1]];
  const kase = /^CASE\b([\s\S]*)\bEND$/i.exec(v);
  if (!kase) return null;
  // Ветка в скобках читается без них; любое другое начало ветки — «не прочитать»,
  // а не пропуск: молча выпавшая ветка `THEN ('cancelled')` читалась бы как «нет отмены».
  // Строка условия WHEN проходится целиком первой альтернативой: иначе then/else
  // в её конце (`WHEN note = 'someone else' THEN 'cancelled'`) читались бы
  // началом ветки, и настоящая ветка терялась.
  const branches = [...kase[1].matchAll(new RegExp(
    `'(?:[^']|'')*'|\\b(?:THEN|ELSE)\\b\\s*('(?:[^']|'')*'${CAST}|\\((?:[^()']|'(?:[^']|'')*')*\\)${CAST}|[^\\s,()']+|\\S)`, 'gi',
  ))].filter((m) => m[1] !== undefined).map((m) => unwrap(m[1]));
  if (branches.length === 0) return null;
  const out: string[] = [];
  for (const b of branches) {
    if (/^(?:\w+\.)?booking_status$/i.test(b)) continue;
    const m = new RegExp(`^'((?:[^']|'')*)'${CAST}$`).exec(b);
    if (!m) return null;
    out.push(m[1]);
  }
  return out;
}

/** Приведение типа SQL после значения: `::text`, `::varchar(32)`, `::numeric(10, 2)`. */
const CAST_ONE = String.raw`::\w+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?`;
const CAST = `(?:${CAST_ONE})?`;
/**
 * Значение без внешних скобок, охватывающих его целиком, и без приведения типа
 * в конце: `(CASE … END)::varchar(32)` и `($1::text)` — те же CASE и `$1`.
 */
function unwrap(value: string): string {
  let v = value.trim();
  for (let prev = ''; prev !== v; ) {
    prev = v;
    v = v.replace(new RegExp(`\\s*${CAST_ONE}$`), '').trim();
    if (v.startsWith('(') && statementEnd(v, 1) === v.length - 1) v = v.slice(1, -1).trim();
  }
  return v;
}
/** Статус из параметра запроса: `$1`, `$1::text`, `($1)`. */
const isParam = (value: string) => new RegExp(`^\\$\\d+${CAST}$`).test(unwrap(value));

/**
 * Присваивание может записать отмену: значение — cancelled или по тексту не
 * сказать (параметр, подстановка, функция), либо колонку не видно вовсе.
 */
const mayCancel = (it: SetItem) => opaque(it) || (writesStatus(it) && (statusValues(it.value)?.includes('cancelled') ?? true));

/**
 * Вызовы вычитания для этого UPDATE. В счёт идёт вызов, первый аргумент
 * которого — параметр функции (клиент транзакции, как бы он ни звался: client,
 * db, c), и эта функция сама содержит текст UPDATE: запись и вычитание идут
 * одним клиентом в одной транзакции. Вычитание с `pool` (`notClient`) или
 * клиентом другой транзакции (`otherTx`) — не то же вычитание. Ищется по
 * всему файлу; для слов отказа считаются вызовы в функции самого UPDATE.
 */
function releaseCalls(u: Update): { inTx: number; notClient: number; otherTx: number } {
  const r = { inTx: 0, notClient: 0, otherTx: 0 };
  const inside = (outer: ts.Node, inner: ts.Node) => outer.pos <= inner.pos && inner.end <= outer.end;
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression;
      if (ts.isIdentifier(callee) && callee.text === 'releaseSlotsForCancelledBooking') {
        const arg = n.arguments[0];
        let owner: ts.SignatureDeclaration | undefined;
        if (arg && ts.isIdentifier(arg)) {
          for (let p: ts.Node | undefined = n.parent; p && !owner; p = p.parent) {
            if (ts.isFunctionLike(p) && p.parameters.some((pr) => ts.isIdentifier(pr.name) && pr.name.text === arg.text)) owner = p;
          }
        }
        if (owner && inside(owner, u.node)) r.inTx++;
        else if (inside(u.scope, n)) {
          if (owner) r.otherTx++;
          else r.notClient++;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(u.node.getSourceFile());
  return r;
}

/**
 * Строки кода файла (литералы и куски шаблонов) — по дереву, без комментариев.
 * Операнды сравнения и метки case тоже в счёте: сравнение сужает вход
 * (`status !== 'CANCELLED'` → `status.toLowerCase()`), и суженное значение
 * уходит в параметр.
 */
function tsStrings(rel: string): string[] {
  const file = parse(rel, read(rel));
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) out.push(n.head.text, ...n.templateSpans.map((sp) => sp.literal.text));
    ts.forEachChild(n, visit);
  };
  visit(file);
  return out;
}

/** Присваивание пишет статус брони (в том числе в списке колонок `(a, b) = …`). */
const writesStatus = (it: SetItem) => /\bbooking_status\b/i.test(it.column.replace(/"/g, ''));
/** Какую колонку пишет присваивание, по тексту не сказать: SET или колонка — из подстановки. */
const opaque = (it: SetItem) => it.column === '' || /\u0000/.test(it.column);
const readable = (s: SetRead): s is { items: SetItem[] } => 'items' in s;

/** Широкая сеть: файл трогает брони И упоминает их статус. */
function statusTouchers(): string[] {
  return execSync(
    'grep -rl "operator_bookings" app lib --include=*.ts || true',
    { cwd: ROOT, encoding: 'utf-8' },
  ).trim().split('\n').filter(Boolean)
    .filter((f) => {
      // Снятие комментариев только убирает текст: без обоих слов в сыром файле
      // их нет и в коде, и дерево строить незачем.
      const raw = read(f);
      if (!UPDATE_BOOKINGS.test(raw) || !/booking_status/.test(raw)) return false;
      const c = codeOf(f);
      return UPDATE_BOOKINGS.test(c) && /booking_status/.test(c);
    });
}
const CENSUS = statusTouchers();
const WRITERS = Object.entries(ANSWERS).filter(([, a]) => isWriter(a)).map(([f]) => f);
/**
 * Записи про файлы из переписи. Проверки по коду судят только их: запись про
 * удалённый или выпавший файл называет последний тест — словами, а не ENOENT.
 */
const LIVE: ReadonlyArray<[string, Answer]> = Object.entries(ANSWERS).filter(([f]) => CENSUS.includes(f));

describe('отмена возвращает места — и это держит перепись, а не память', () => {
  it('каждый файл, трогающий статус брони, есть в реестре', () => {
    expect(CENSUS.length, 'перепись ничего не нашла — сломался сам поиск').toBeGreaterThan(8);

    const unanswered = CENSUS.filter((f) => !(f in ANSWERS));
    expect(
      unanswered,
      'Файл меняет брони и знает про booking_status, но не сказал, возвращает ли места.\n' +
      'Без вычитания счётчик booked_slots умеет только расти, и одного цикла ' +
      '«выкупили — отменили» хватает, чтобы дата тура перестала принимать оплату (#1816).\n' +
      'Внеси в ANSWERS род и причину, проверяемую по коду рядом. Если файл ПИШЕТ статус — ' +
      'сначала подумай, нельзя ли пройти через существующую дверь: писателей больше не становится ' +
      `(STATUS_WRITERS_CEILING).\n${unanswered.join('\n')}`,
    ).toEqual([]);
  });

  it('у каждой записи есть причина — проверяемая, а не «пишет статус»', () => {
    const short = Object.entries(ANSWERS)
      .filter(([, a]) => a.reason.trim().length < 40)
      .map(([f, a]) => `${f}: «${a.reason}»`);
    expect(short, `причина короче 40 знаков — по ней нельзя проверить код:\n${short.join('\n')}`).toEqual([]);
  });

  it('писателей статуса не становится больше: потолок только опускается', () => {
    expect(
      WRITERS.length,
      WRITERS.length > STATUS_WRITERS_CEILING
        ? `писателей статуса брони стало ${WRITERS.length} при потолке ${STATUS_WRITERS_CEILING}. ` +
          'Новый переход статуса идёт через lib/bookings/booking.service.ts или lib/bookings/owner-status.ts ' +
          '(пункт 4.1 плана броней); поднять потолок — только словом владельца'
        : `писателей статуса брони стало ${WRITERS.length} — опусти STATUS_WRITERS_CEILING до ${WRITERS.length}`,
    ).toBe(STATUS_WRITERS_CEILING);
  });

  it('у «releases» каждый UPDATE, который может отменить, вычитает в своей функции клиентом транзакции', () => {
    const broken: string[] = [];
    for (const [f, a] of LIVE) {
      if (a.kind !== 'releases') continue;
      const exempt = a.notCancellingIn ?? {};
      const used = new Set<string>();
      let cancelling = 0;
      for (const u of updatesOf(f)) {
        if (!readable(u.set)) continue;
        const items = u.set.items.filter(mayCancel);
        if (items.length === 0) continue;
        // Исключение — только для статуса из параметра или подстановки: строка
        // cancelled в значении исключением не прикрывается, даже рядом с
        // параметром (`CASE … THEN 'cancelled' ELSE $6`, `COALESCE($6, 'cancelled')`).
        // Условие WHEN не записывается: `CASE WHEN booking_status = 'cancelled'
        // THEN booking_status ELSE $6 END` отмену не пишет и исключение не снимает.
        // Прочие строки сначала гасятся, чтобы when/then внутри строки
        // (`THEN 'when'`) не сняли вместе с условием записанное 'cancelled'.
        const written = (v: string) => v
          .replace(/'(?:[^']|'')*'/g, (lit) => (/^'cancelled'$/i.test(lit) ? lit : "''"))
          .replace(/\bWHEN\b[\s\S]*?\bTHEN\b/gi, ' THEN ');
        const literalCancel = items.some((it) => /'cancelled'/i.test(written(it.value)));
        if (u.fn in exempt && !literalCancel) { used.add(u.fn); continue; }
        cancelling++;
        const calls = releaseCalls(u);
        if (calls.inTx === 0) {
          if (u.fn === MODULE_LEVEL) {
            broken.push(`${f}: UPDATE с отменой вне именованной функции (константа модуля, свойство объекта, обёртка) — вычитание не к чему привязать, не смог проверить: держи текст UPDATE в колбэке транзакции рядом с вычитанием`);
          } else if (calls.otherTx > 0) {
            broken.push(`${f}: ${u.fn} может записать cancelled, а вычитание идёт клиентом другой транзакции — функция, чей параметр передан в вычитание, этот UPDATE не содержит`);
          } else if (calls.notClient > 0) {
            broken.push(`${f}: ${u.fn} может записать cancelled, а вычитание зовёт не клиентом транзакции (первый аргумент — не параметр функции)`);
          } else {
            broken.push(`${f}: ${u.fn} может записать cancelled, а вызова releaseSlotsForCancelledBooking в этой функции нет (закомментированный не считается)`);
          }
        }
        // Вычитание считает места только у брони с payment_status = 'paid' на
        // момент вызова (lib/payments/slot-counter.ts): смена payment_status в
        // том же UPDATE делает его холостым.
        if (u.set.items.some((it) => /\bpayment_status\b/i.test(it.column))) {
          broken.push(`${f}: ${u.fn} в одном UPDATE пишет отмену и payment_status — вычитание после него ничего не вернёт: раздели запрос — сначала отмена, по её rowCount вычитание, затем payment_status отдельным UPDATE`);
        }
      }
      if (cancelling === 0 && used.size === 0) broken.push(`${f}: значится «releases», а ни один UPDATE отмену не пишет — род записи устарел`);
      for (const [fn, why] of Object.entries(exempt)) {
        if (!used.has(fn)) broken.push(`${f}: notCancellingIn называет ${fn}, а UPDATE статуса из параметра там больше нет — убрать`);
        if (why.trim().length < 40) broken.push(`${f}: причина notCancellingIn.${fn} короче 40 знаков — по ней нельзя проверить код`);
      }
    }
    expect(
      broken,
      'Отмена без вычитания — #1816: booked_slots только растёт, и дата тура перестаёт принимать оплату.\n' + broken.join('\n'),
    ).toEqual([]);
  });

  it('у «cancels-unpaid» каждый UPDATE, который может отменить, сам говорит «не оплачена»', () => {
    // Условие должно стоять в самом UPDATE: отбор в соседнем SELECT не защищает
    // от брони, оплаченной между отбором и записью. Судится одно из условий
    // WHERE, соединённых AND, — целиком: слово в RETURNING, ветка OR или NOT
    // перед скобкой брони не защищают.
    const UNPAID = [
      /^(?:\w+\.)?paid_at\s+IS\s+NULL$/i,
      /^(?:\w+\.)?payment_status\s*(?:<>|!=|IS\s+DISTINCT\s+FROM)\s*'paid'$/i,
      /^(?:\w+\.)?payment_status\s+IS\s+NULL\s+OR\s+(?:\w+\.)?payment_status\s*(?:<>|!=)\s*'paid'$/i,
    ];
    const OCTO_KEY = new RegExp(`^(?:\\w+\\.)?octo_api_key_id\\s*=\\s*\\$\\d+${CAST}$`, 'i');
    // Ключ канала где-то в сплющенном WHERE — только чтобы не звать запись
    // octoChannel устаревшей, пока ключ в запросе есть; защитой так не засчитывается.
    const OCTO_KEY_ANYWHERE = /\b(?:\w+\.)?octo_api_key_id\s*=\s*\$\d+/i;
    const broken: string[] = [];
    for (const [f, a] of LIVE) {
      if (a.kind !== 'cancels-unpaid') continue;
      let octoUsed = false;
      for (const u of updatesOf(f)) {
        if (!readable(u.set) || !u.set.items.some(mayCancel)) continue;
        const { conds, flatBy } = whereConjuncts(u.tail);
        if (conds.some((c) => UNPAID.some((re) => re.test(c)))) continue;
        if (a.octoChannel && conds.some((c) => OCTO_KEY.test(c))) { octoUsed = true; continue; }
        if (flatBy) {
          if (a.octoChannel && conds.some((c) => OCTO_KEY_ANYWHERE.test(c))) octoUsed = true;
          broken.push(flatBy === 'OR'
            ? `${f}: ${u.fn} — в WHERE вне скобок стоит OR: PostgreSQL связывает AND раньше OR, и отдельное «не оплачена» защищает только свою ветку. Возьми ветки OR в скобки`
            : `${f}: ${u.fn} — в WHERE вне скобок стоит подстановка \${…}: что она принесёт, не видно, и «не оплачена» не смог проверить. Держи условия WHERE текстом запроса (номер параметра $\${n} можно)`);
          continue;
        }
        broken.push(`${f}: ${u.fn} отменяет без условия «не оплачена» в WHERE (отдельным условием через AND: paid_at IS NULL или payment_status <> 'paid')`);
      }
      if (a.octoChannel !== undefined) {
        if (!octoUsed) broken.push(`${f}: octoChannel записан, а отмены брони канала по octo_api_key_id = $n больше нет — убрать`);
        if (a.octoChannel.trim().length < 40) broken.push(`${f}: octoChannel короче 40 знаков — по нему нельзя проверить код`);
      }
    }
    expect(
      broken,
      'Файл значится «вычитать нечего», а его отмена может задеть оплаченную бронь — та потеряет места (#1816). ' +
      'Добавь условие в WHERE самого UPDATE или верни места и переведи запись в releases.\n' + broken.join('\n'),
    ).toEqual([]);
  });

  it('кто объявлен «вычитать нечего» — не вычитает: иначе причина устарела', () => {
    const contradicting = LIVE
      .filter(([f, a]) => a.kind !== 'releases' && /releaseSlotsForCancelledBooking/.test(codeOf(f)))
      .map(([f]) => f);
    expect(
      contradicting,
      'файл значится как «вычитать нечего», но вычитает — причина в реестре больше не верна:\n'
      + contradicting.join('\n'),
    ).toEqual([]);
  });

  it('SET каждого UPDATE operator_bookings в файлах реестра читается — иначе «не смог проверить»', () => {
    const unread = LIVE.flatMap(([f]) => setsOf(f)
      .filter((s): s is { unreadable: string } => !readable(s))
      .map((s) => `${f}: ${s.unreadable}`));
    expect(
      unread,
      'Сторож не смог прочитать SET — значит, не может сказать, пишет ли файл статус. ' +
      'Это не «не пишет» (§4.0): собери запрос одним шаблоном, от UPDATE до WHERE, без склейки строк.\n' + unread.join('\n'),
    ).toEqual([]);
  });

  it('кто объявлен «только читает» — статус в UPDATE не пишет', () => {
    const broken = LIVE
      .filter(([f, a]) => a.kind === 'reads-only' && setsOf(f).filter(readable)
        .some((s) => s.items.some(writesStatus)))
      .map(([f]) => `${f}: значится «только читает», а SET пишет booking_status`);
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('у «только читает» и «отмену не пишет» каждая подстановка в SET названа и статус не прячет', () => {
    const broken: string[] = [];
    for (const [f, a] of LIVE) {
      if (a.kind !== 'reads-only' && a.kind !== 'never-cancels') continue;
      const allowed = new Set(a.setTemplates ?? []);
      const used = new Set<string>();
      for (const item of setsOf(f).filter(readable).flatMap((s) => s.items)) {
        for (const t of item.templates) {
          used.add(t);
          if (/booking_status|cancelled/.test(t)) broken.push(`${f}: подстановка \${${t}} в SET пишет статус — по тексту SQL его не проверить`);
          else if (!allowed.has(t)) broken.push(`${f}: подстановка \${${t}} в SET не названа в setTemplates — статус может прийти через неё`);
        }
      }
      for (const t of allowed) {
        if (!used.has(t)) broken.push(`${f}: setTemplates называет \${${t}}, а в SET её больше нет — убрать`);
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('кто объявлен писателем — статус правда пишет: иначе потолок держит ярлыки, а не код', () => {
    const idle = LIVE.filter(([, a]) => isWriter(a)).map(([f]) => f)
      .filter((f) => !setsOf(f).filter(readable)
        .some((s) => s.items.some((it) => writesStatus(it) || opaque(it))));
    expect(
      idle,
      'Файл значится писателем статуса, а ни один его SET booking_status не пишет. ' +
      'Переведи запись в reads-only с новой причиной и опусти STATUS_WRITERS_CEILING: ' +
      'освободившееся место нового писателя не принимает.\n' + idle.join('\n'),
    ).toEqual([]);
  });

  it('кто объявлен «never-cancels» — не пишет cancelled, а чего не проверить — названо', () => {
    const broken: string[] = [];
    for (const [f, a] of LIVE) {
      if (a.kind !== 'never-cancels') continue;
      let fromParam = false;
      for (const item of setsOf(f).filter(readable).flatMap((s) => s.items)) {
        if (!writesStatus(item)) continue;
        const values = statusValues(item.value);
        if (values?.includes('cancelled')) {
          broken.push(`${f}: значится «отмену не пишет», а SET ставит cancelled`);
        } else if (values === null && isParam(item.value)) {
          fromParam = true;
          if (!a.statusFromParam) broken.push(`${f}: статус пишется из параметра (${item.value}) — запиши в statusFromParam, почему там не бывает cancelled`);
        } else if (values === null) {
          broken.push(`${f}: значение статуса «${item.value}» по тексту SQL не проверить — запиши его строкой, CASE со строками или параметром с записью statusFromParam`);
        }
      }
      if (a.statusFromParam !== undefined) {
        if (!fromParam) broken.push(`${f}: statusFromParam записан, а статуса из параметра в SET больше нет — убрать`);
        if (a.statusFromParam.trim().length < 40) broken.push(`${f}: statusFromParam короче 40 знаков — по нему нельзя проверить код`);
        // Параметр получает значение из кода этого файла: строки cancelled (в
        // любом регистре: CANCELLED из входа превращается в неё toLowerCase) в
        // нём быть не должно — и в сравнении тоже: сравнение сужает вход, а
        // суженное значение уходит в параметр. Константа из другого файла этим
        // не ловится — это названо в шапке.
        if (fromParam && tsStrings(f).some((t) => t.toLowerCase() === 'cancelled')) {
          broken.push(`${f}: статус пишется из параметра, а в коде файла есть значение 'cancelled' — оно может прийти в параметр`);
        }
      }
    }
    expect(
      broken,
      'Файл «отмену не пишет» может записать cancelled, а отмена без возврата мест — #1816. ' +
      'Если отмена здесь нужна — верни места в той же транзакции и переведи запись в releases; ' +
      'если не нужна — убери путь, по которому cancelled приходит в статус.\n' + broken.join('\n'),
    ).toEqual([]);
  });

  it('реестр самоустаревающий: каждая запись — про файл из переписи', () => {
    const stale = Object.keys(ANSWERS).filter((f) => !CENSUS.includes(f));
    expect(
      stale,
      'файла нет или он больше не меняет брони и не знает их статуса — убрать запись ' +
      `(если это писатель — и опустить STATUS_WRITERS_CEILING):\n${stale.join('\n')}`,
    ).toEqual([]);
  });
});
