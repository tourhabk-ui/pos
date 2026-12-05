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
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (f: string) => readFileSync(join(ROOT, f), 'utf-8');
// Снимаются только строки, которые НАЧИНАЮТСЯ комментарием (//, /*, * у JSDoc).
// Блок `/* … */` по всему файлу снимать нельзя: `/*` внутри строки кода
// (`accept="image/*"`, `*/*` в заголовке Accept) съел бы код до следующего `*/`,
// и писатель статуса в этом куске выпал бы из переписи (ревью #4176).
const strip = (s: string) => s.replace(/^[ \t]*(\/\/|\/\*|\*).*$/gm, '');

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
 *   проверяется: в его `UPDATE operator_bookings … SET` нет `booking_status =`,
 *   а подстановка `${…}` — только из названных в записи (`setTemplates`).
 *
 * Причина есть у каждой записи и обязана быть ПРОВЕРЯЕМОЙ по коду рядом, а не
 * «кажется, тут не бывает оплаченных». Две причины прежней редакции к 05.12
 * устарели молча: выдача QR давно не ставит `pending_payment`, а приёмник
 * оплаты кабинета с #3444 (16.11) не отменяет бронь при отказе платежа.
 */
type Answer =
  | { kind: 'releases' | 'cancels-unpaid' | 'never-cancels'; reason: string }
  | { kind: 'reads-only'; reason: string; setTemplates?: readonly string[] };

const ANSWERS: Readonly<Record<string, Answer>> = {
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
  },

  // ── Пишут отмену, но вычитать нечего ────────────────────────────────────
  'app/api/cron/abandoned-bookings/route.ts': {
    kind: 'cancels-unpaid',
    reason: 'отменяет только pending_payment при paid_at IS NULL и payment_status <> paid — счётчик наполняет платёжный вебхук, у неоплаченной брони в нём ничего нет',
  },
  'app/api/cron/health/route.ts': {
    kind: 'cancels-unpaid',
    reason: 'гасит истёкшие OCTO-холды в статусе new: по построению не были оплачены',
  },
  'lib/octo/service.ts': {
    kind: 'cancels-unpaid',
    reason: 'канал пишет ХОЛДЫ (new → confirmed → cancelled), а счётчик несёт смысл «оплаченные участники»: инкремента на этих бронях нет по построению. Контракт заморожен отдельно и раньше — #336, сторож tests/unit/octo-no-counter-writes.test.ts. ' +
      'ПЕРЕСМОТРЕТЬ, если канальная бронь начнёт доходить до оплаты на нашей стороне: тогда инкремент появится, и вычитание станет обязательным',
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

/** SET-части каждого `UPDATE operator_bookings` в коде файла. */
function setClauses(code: string): string[] {
  const re = /UPDATE\s+(?:public\.)?operator_bookings\b([\s\S]*?)(?:\bWHERE\b|\bRETURNING\b|`)/gi;
  return [...code.matchAll(re)].map((m) => m[1]);
}

/** Широкая сеть: файл трогает брони И упоминает их статус. */
function statusTouchers(): string[] {
  return execSync(
    'grep -rl "operator_bookings" app lib --include=*.ts || true',
    { cwd: ROOT, encoding: 'utf-8' },
  ).trim().split('\n').filter(Boolean)
    .filter((f) => {
      const c = strip(read(f));
      return /UPDATE\s+operator_bookings/i.test(c) && /booking_status/.test(c);
    });
}

describe('отмена возвращает места — и это держит перепись, а не память', () => {
  it('каждый файл, трогающий статус брони, есть в реестре', () => {
    const files = statusTouchers();
    expect(files.length, 'перепись ничего не нашла — сломался сам поиск').toBeGreaterThan(8);

    const unanswered = files.filter((f) => !(f in ANSWERS));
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
    const writers = Object.entries(ANSWERS).filter(([, a]) => isWriter(a)).map(([f]) => f);
    expect(
      writers.length,
      writers.length > STATUS_WRITERS_CEILING
        ? `писателей статуса брони стало ${writers.length} при потолке ${STATUS_WRITERS_CEILING}. ` +
          'Новый переход статуса идёт через lib/bookings/booking.service.ts или lib/bookings/owner-status.ts ' +
          '(пункт 4.1 плана броней); поднять потолок — только словом владельца'
        : `писателей статуса брони стало ${writers.length} — опусти STATUS_WRITERS_CEILING до ${writers.length}`,
    ).toBe(STATUS_WRITERS_CEILING);
  });

  it('кто объявлен «releases» — действительно вычитает, и в чужой транзакции', () => {
    const broken: string[] = [];
    for (const [f, answer] of Object.entries(ANSWERS)) {
      if (answer.kind !== 'releases') continue;
      const code = strip(read(f));
      if (!/releaseSlotsForCancelledBooking\(\s*client/.test(code)) {
        broken.push(`${f}: объявлен как возвращающий места, а вызова с client нет`);
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('кто объявлен «вычитать нечего» — не вычитает: иначе причина устарела', () => {
    const contradicting = Object.entries(ANSWERS)
      .filter(([f, a]) => a.kind !== 'releases' && /releaseSlotsForCancelledBooking/.test(strip(read(f))))
      .map(([f]) => f);
    expect(
      contradicting,
      'файл значится как «вычитать нечего», но вычитает — причина в реестре больше не верна:\n'
      + contradicting.join('\n'),
    ).toEqual([]);
  });

  it('кто объявлен «только читает» — статус в UPDATE не пишет и подстановок в SET не прячет', () => {
    const broken: string[] = [];
    for (const [f, a] of Object.entries(ANSWERS)) {
      if (a.kind !== 'reads-only') continue;
      const allowed = new Set(a.setTemplates ?? []);
      const used = new Set<string>();
      for (const set of setClauses(strip(read(f)))) {
        if (/\bbooking_status\s*=/.test(set)) broken.push(`${f}: значится «только читает», а SET пишет booking_status`);
        for (const m of set.matchAll(/\$\{([^}]*)\}/g)) {
          used.add(m[1]);
          if (!allowed.has(m[1])) broken.push(`${f}: подстановка \${${m[1]}} в SET не названа в setTemplates — статус может прийти через неё`);
        }
      }
      for (const t of allowed) {
        if (!used.has(t)) broken.push(`${f}: setTemplates называет \${${t}}, а в SET её больше нет — убрать`);
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('реестр самоустаревающий: записи про несуществующий файл нет', () => {
    const stale = Object.keys(ANSWERS).filter((f) => !existsSync(join(ROOT, f)));
    expect(stale, `запись про несуществующий файл:\n${stale.join('\n')}`).toEqual([]);
  });
});
