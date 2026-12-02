/**
 * Кого пускать к записи через публичный MCP (policy v3, аудит 07.09).
 *
 * ── Что было ──────────────────────────────────────────────────────────────
 *
 * Публичный MCP без авторизации — решение владельца, и оно остаётся: манифест
 * объявляет `"authentication": "none"`, чтение открыто. Но на записи стоял
 * счётчик в памяти процесса (`lib/rate-limit.ts`, `new Map`): он обнуляется
 * при каждом рестарте контейнера и не существует между инстансами. То есть
 * анонимный приём персональных данных удерживался ограничением, которого
 * фактически не было, — и по виду кода это выглядело защитой.
 *
 * ── Три вопроса, а не один ────────────────────────────────────────────────
 *
 * Решение собирается из трёх независимых проверок, и каждая ловит свой поток:
 *
 *   1. СОГЛАСИЕ. Анонимный клиент присылает чужой телефон и имя. Без явного
 *      согласия это приём ПД без основания. Раньше MCP не записывал согласие
 *      ВООБЩЕ — `buildConsentRecord` честно возвращал null («не спрашивали»),
 *      и это было верно как факт, но негодно как позиция.
 *
 *      ЧТО ЗДЕСЬ ОСТАЁТСЯ ДОЛГОМ, И ЭТО НАДО НАЗЫВАТЬ ДОЛГОМ. `consent: true`
 *      ставит АГЕНТ, а не человек: модель может прислать true, не показав
 *      человеку ни текста, ни ссылки на политику. Значит запись честно
 *      означает «агент утверждает, что согласие получено; версия текста
 *      такая-то; источник mcp» — и НЕ означает «человек поставил галочку».
 *      Для 152-ФЗ это основание слабее формы сайта. Мост построен 12.10
 *      (вторая половина ступени 1 контура, #2371): каждый пишущий инструмент
 *      отдаёт ключ и ссылку `/request-status#<ключ>`, где человек ставит ТУ
 *      ЖЕ галочку, что на формах сайта, и согласие пишется поверх записи
 *      агента с источником `request-page` (`confirmConsent` в
 *      lib/mcp/request-status). Пока человек не нажал, запись остаётся
 *      утверждением агента — это видно полем `consent` у get_request_status
 *      и в `pd_consent_source`. Долг закрывается ПО КАЖДОЙ ЗАЯВКЕ, когда
 *      человек подтвердил, а не объявлением: заявка с `source = 'mcp'` так
 *      и числится подтверждённой лишь агентом.
 *      Решение владельца 11.11 («оставь как есть»): заявка уходит адресату
 *      сразу, на слово агента, — ждать галочки значило бы терять заявки тех,
 *      кто ссылку не открыл. Взамен оператор видит в карточке заявки,
 *      отмечено ли согласие на странице заявки или есть только слово агента
 *      (`CONSENT_WORDS`, lib/leads/origin).
 *      ОТМЕТКА НА СТРАНИЦЕ — НЕ ДОКАЗАТЕЛЬСТВО, ЧТО НАЖАЛ ЧЕЛОВЕК (ревью
 *      безопасности #3252): страница и `POST /api/requests/consent` открыты
 *      ключом заявки, а ключ выдан агенту, — нажать может и он. Источник
 *      `request-page` значит «отмечено по ключу», не «человек». Доказательство
 *      человека (код на его телефон, подтверждение в его мессенджере) — решение
 *      владельца, не сделано.
 *   2. ЧАСТОТА С АДРЕСА. Поток заявок с одного клиента.
 *   3. ПОВТОР ТЕЛЕФОНА. Тот же номер с разных адресов — так выглядит и
 *      настоящая атака, и сломавшийся агент в цикле.
 *
 * ── Третий исход обязателен (§4.0) ────────────────────────────────────────
 *
 * У проверки три ответа: «можно», «нельзя» и «не смог проверить». Третий
 * ЗДЕСЬ не решает — решает вызывающий. Для анонимной записи ПД вызывающий
 * обязан читать «не смог» как отказ: пропустить непроверенное значит выдать
 * отсутствие проверки за её прохождение. Практически это ничего не теряет —
 * счёт живёт в той же базе, что и сам лид: не смогли посчитать, значит и
 * записать не смогли бы.
 *
 * ── Персональных данных в журнале нет ─────────────────────────────────────
 *
 * Ни телефона, ни имени, ни адреса — только необратимые отпечатки с секретной
 * солью. Защита от утечки ПД, сама ставшая вторым хранилищем ПД, — это не
 * защита.
 */

import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { tgSend } from '@/lib/notifications/tg-send';
import { CLIENT_WINDOW_MINUTES, CLIENT_MAX_PER_WINDOW, CLIENT_MAX_PER_DAY } from './write-limits';
import { consentProblem, inputRefusalText } from './input-refusal';

/**
 * Квота записи — решение владельца 01.10 (разбор публичного аудита): «квота на
 * запись, не ключ». Ключ сломал бы публичный коннектор — Claude и реестр
 * подключены без авторизации. Пороги: 5 заявок в час и 20 в сутки с адреса,
 * дедуп по телефону за сутки. До 01.10 окно было 10 минут, а на номер
 * пускалось три заявки.
 *
 * Сами числа живут в `./write-limits` — их называет и страница /mcp, которой
 * база на сборке недоступна; здесь они только ре-экспортированы, чтобы
 * источник порога остался один.
 */
export { CLIENT_WINDOW_MINUTES, CLIENT_MAX_PER_WINDOW, CLIENT_MAX_PER_DAY };

/**
 * Отказ без согласия — один текст у заявки и у её пробы (`test: true`,
 * lib/mcp/test-run). На двух языках и с именем поля (13.11): отказ читают
 * китайские и английские агенты, и русская фраза без слова `consent` в начале
 * строки им ничего не говорила. Слова — из общего сборщика отказов.
 */
export const NO_CONSENT_MESSAGE = inputRefusalText([consentProblem('refused')]);
/**
 * Дедуп по телефону: одна ПРИНЯТАЯ заявка на номер за сутки — в пределах
 * одного инструмента. Подбор (create_lead), а потом бронь конкретной даты
 * (create_booking_request) от одного человека — два разных намерения, и
 * второе первым не отменяется.
 *
 * Так — у заявки без предмета (create_lead, жильё). У заявки с предметом
 * (тур и дата, машина и даты) порог ниже.
 */
export const PHONE_MAX_PER_DAY = 1;
/**
 * Заявка с предметом (аудит планировщика 07.11, M5). Порог на паре «телефон +
 * инструмент» отвечал второму туру того же плана «на этот номер уже есть
 * такая заявка», хотя такой не было. Теперь:
 *  - повтор того же предмета за сутки — не новая заявка: допуск без нового
 *    слота, второго лида роут не создаёт и отвечает тем же текстом;
 *  - разных предметов на номер за сутки — не больше этого числа: тур на
 *    каждый день активностей недельного плана с запасом. Сверх него — поток
 *    на чужой номер с разных адресов, то, ради чего порог номера и заведён.
 */
export const PHONE_MAX_SUBJECTS_PER_DAY = 6;
/** Окно, в котором о всплеске сообщается оператору один раз. */
export const BURST_ALERT_WINDOW_MINUTES = 60;

export type WriteOutcome = 'allowed' | 'repeat' | 'rate_limited' | 'quarantined' | 'no_consent' | 'unknown';

export type WriteDecision =
  /**
   * `attemptId` — строка допуска: сбой сохранения после допуска отдаёт её
   * `releaseWriteSlot`, и слот номера не сгорает. `repeat` — тот же предмет
   * уже принят за сутки: новой заявки быть не должно.
   */
  | { decision: 'allow'; attemptId: string | null; repeat: boolean }
  | { decision: 'deny'; outcome: Exclude<WriteOutcome, 'allowed' | 'unknown'>; message: string }
  | { decision: 'unknown'; message: string };

/**
 * Соль отпечатков — только своя переменная, без откатов.
 *
 * До 07.09 здесь был откат на CRON_SECRET, и он был оправдан ровно одним:
 * своей переменной ещё не существовало, а запретить запись до похода в
 * панель значило остановить рабочий путь. Теперь MCP_HASH_SALT заведена и
 * доехала до контейнера — подтверждено замером с прода, а не сообщением о
 * нажатой кнопке: `health` отдал `"mcp_hash_salt":true` (проба 453).
 *
 * Почему откат убран, а не оставлен «на всякий случай». Общий секрет
 * связывает две несвязанные вещи: поворот CRON_SECRET молча обнулял бы окно
 * лимита и карантин, а утечка одного секрета давала бы и запуск кронов, и
 * возможность перебрать прежние отпечатки адресов. Запасной путь, который
 * никогда не должен сработать, отличается от отсутствующего только тем, что
 * однажды срабатывает незаметно.
 *
 * Соли нет — отпечаток не строится и решение становится «не смог»
 * (вызывающий читает это как отказ). Считать без соли нельзя: sha256 от
 * адреса IPv4 перебирается за секунды и адресом же и остаётся.
 */
function salt(): string | null {
  return process.env.MCP_HASH_SALT || null;
}

function fingerprint(value: string, s: string): string {
  return createHash('sha256').update(`${s}:${value}`).digest('hex');
}

export interface WriteGuardInput {
  /** Адрес клиента как его видит роут. В журнал не попадает — только отпечаток. */
  ip: string;
  userAgent: string;
  tool: string;
  /** Нормализованный телефон. В журнал не попадает — только отпечаток. */
  phone: string | null;
  /** Прислал ли клиент явное согласие на обработку ПД. */
  consent: boolean;
  /**
   * Предмет заявки — тур и дата, перевозчик и направление с датой, машина и
   * даты. Без предмета (подбор, жильё) действует порог «одна на номер».
   * В журнал не попадает — только отпечаток.
   */
  subject?: string | null;
  /**
   * Чем подтверждено, что заявку отправил человек на странице (lib/mcp/pending-request,
   * ConsentProof): `browser` или `origin`; null — заявка не со страницы
   * подтверждения (прямой вызов, чат Кузьмича). Пишется в журнал попыток, чтобы
   * слабое основание было видно сторожу, а не выглядело доказательством.
   */
  consentProof?: 'browser' | 'origin' | null;
}

export interface Counts {
  by_client_window: number;
  by_client_day: number;
  by_phone_day: number;
  /** Отказов-карантинов этому номеру за окно оповещения: ноль — сообщаем. */
  phone_quarantined_recent: number;
  /** Принятых заявок на тот же номер с тем же предметом за сутки. */
  by_phone_subject_day?: number;
}

/**
 * Решение по одной попытке записи. Ничего не пишет в лиды и ничего не
 * отправляет — только считает и объясняет.
 */
export async function checkMcpWrite(input: WriteGuardInput): Promise<WriteDecision> {
  const s = salt();
  // Ключ клиента — только доверенный адрес. User-Agent в ключе делал лимит
  // клиента (5 за 10 минут, 20 за сутки) обходимым сменой заголовка на
  // каждый запрос, а разделить агентов за общим выходным адресом (все
  // пользователи claude.ai) он и не мог — у них один и тот же UA (проверка
  // MCP 29.09). userAgent остаётся во входе: он нужен журналу вызовов.
  const clientKey = s ? fingerprint(input.ip, s) : null;
  const phoneHash = s && input.phone ? fingerprint(input.phone, s) : null;
  const subjectHash = s && phoneHash && input.subject ? fingerprint(`${input.tool}:${input.subject}`, s) : null;

  // Согласие спрашивается ПЕРВЫМ и не зависит ни от базы, ни от настроек.
  //
  // Порядок здесь не косметика. В первой редакции проверка соли стояла выше,
  // и в среде без соли отказ «нет согласия» подменялся ответом «не смог
  // посчитать поток»: агенту сообщали про нашу конфигурацию вместо того, что
  // от него требуется. Основание отказа обязано быть настоящим — иначе агент
  // будет чинить не то и повторять запрос, который никогда не пройдёт.
  //
  // Запись попытки при этом может не получиться (без соли отпечатка нет) —
  // решение от этого не меняется, а пропуск строки в журнале виден в логе.
  if (!input.consent) {
    if (clientKey) await record(clientKey, input.tool, phoneHash, 'no_consent');
    else console.error('[mcp-write-guard] отказ по согласию не записан: соль отпечатков не настроена');
    return {
      decision: 'deny',
      outcome: 'no_consent',
      message: NO_CONSENT_MESSAGE,
    };
  }

  if (!s || !clientKey) {
    return {
      decision: 'unknown',
      message: 'Соль отпечатков не настроена (MCP_HASH_SALT) — посчитать поток нечем.',
    };
  }

  // ── Считаем и записываем ПОД ЗАМКОМ, одной транзакцией ──────────────────
  //
  // Первая редакция считала запросом, а писала следующим — то самое
  // check-then-act, которое в этом репозитории уже чинили дважды
  // (recordPrEventOnce, idempotencyKey у code-merge-task). Три параллельных
  // create_lead с одним телефоном успевали посчитать ДО того, как хоть одна
  // строка коммитилась, и все три видели ноль. Лимит «после факта» на
  // параллели не работает вовсе, а именно параллелью и выглядит поток.
  //
  // Замки берутся в ОТСОРТИРОВАННОМ порядке: два клиента с одним телефоном
  // берут одни и те же два замка, и без общего порядка это классическая
  // взаимная блокировка. Пространства имён разные, чтобы отпечаток клиента
  // и отпечаток телефона не столкнулись случайным совпадением чисел.
  const locks: Array<[number, number]> = [[LOCK_NS_CLIENT, lockKey(clientKey)]];
  if (phoneHash) locks.push([LOCK_NS_PHONE, lockKey(phoneHash)]);
  locks.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));

  // Соединение берётся внутри try: отказ пула — тоже «не смог посчитать»,
  // с логом, а не исключение наверх (до 29.09 его текст — адрес базы —
  // уходил анонимному MCP-клиенту ответом инструмента).
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    for (const [ns, key] of locks) {
      // xact-замок снимается коммитом или откатом сам — забыть его нельзя.
      await client.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [ns, key]);
    }

    // По номеру считаются только ПРИНЯТЫЕ заявки. Раньше — все исходы, и три
    // вызова с чужим номером и consent:false (согласие для отказа не нужно,
    // в лимит клиента помещаются) отправляли настоящие заявки владельца
    // номера в карантин на сутки, а каждая его попытка продлевала окно
    // (проверка MCP 29.09). Потолок номера — про заявки, созданные на него;
    // поток отказов держит лимит клиента, который считает всё.
    //
    // Приведения у параметров явные: форма «сравнение с колонкой внутри
    // FILTER» выводом типов не покрыта так же надёжно, как обычный WHERE,
    // а цена ошибки здесь — 42P08 на живом пути (случай 24.08 в CLAUDE.md).
    // Дедуп номера — в пределах инструмента ($4): подбор и бронь даты от
    // одного человека — разные намерения (см. PHONE_MAX_PER_DAY).
    const { rows } = await client.query<{ a: string; b: string; c: string; d?: string; e?: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE client_key = $1::char(64)
                            AND created_at > NOW() - (INTERVAL '1 minute' * $3::int))::text AS a,
         COUNT(*) FILTER (WHERE client_key = $1::char(64))::text AS b,
         COUNT(*) FILTER (WHERE $2::char(64) IS NOT NULL AND phone_hash = $2::char(64)
                            AND tool = $4::varchar(64)
                            AND outcome = 'allowed')::text AS c,
         COUNT(*) FILTER (WHERE $2::char(64) IS NOT NULL AND phone_hash = $2::char(64)
                            AND outcome = 'quarantined'
                            AND created_at > NOW() - (INTERVAL '1 minute' * $5::int))::text AS d,
         COUNT(*) FILTER (WHERE $6::char(64) IS NOT NULL AND phone_hash = $2::char(64)
                            AND tool = $4::varchar(64)
                            AND subject_hash = $6::char(64)
                            AND outcome = 'allowed')::text AS e
       FROM mcp_write_attempts
       WHERE created_at > NOW() - INTERVAL '24 hours'`,
      [clientKey, phoneHash, String(CLIENT_WINDOW_MINUTES), input.tool, String(BURST_ALERT_WINDOW_MINUTES), subjectHash],
    );
    const counts: Counts = {
      by_client_window: Number(rows[0]?.a ?? 0),
      by_client_day: Number(rows[0]?.b ?? 0),
      by_phone_day: Number(rows[0]?.c ?? 0),
      phone_quarantined_recent: Number(rows[0]?.d ?? 0),
      by_phone_subject_day: Number(rows[0]?.e ?? 0),
    };

    const verdict = decide(counts, subjectHash !== null);
    // Пишется ВСЯКИЙ исход, включая отказ, и пишется в той же транзакции,
    // что и счёт: иначе поток отказов не занимает слот и обходит лимит
    // повторением того, что уже отвергли.
    const inserted = await insertAttempt(client, [clientKey, input.tool, phoneHash, verdict.outcome, subjectHash], input.consentProof ?? null);
    await client.query('COMMIT');
    await sweepOld();
    const burst = burstToReport(counts, verdict.outcome);
    if (burst) await reportBurst(burst, input.tool, clientKey);
    // Слот держит только принятая заявка: строку повтора освобождать нечего.
    if (verdict.decision.decision === 'allow' && verdict.outcome === 'allowed') {
      return { ...verdict.decision, attemptId: inserted.rows[0]?.id ?? null };
    }
    return verdict.decision;
  } catch (err) {
    await client?.query('ROLLBACK').catch(() => {});
    // Молчать нельзя: отказ проверки, выданный за её прохождение, — ровно тот
    // дефект, ради которого §4.0 и написан.
    console.error('[mcp-write-guard] не смог посчитать поток:', err);
    return {
      decision: 'unknown',
      message: 'Не удалось проверить ограничения — заявка не создана. Повторите позже.',
    };
  } finally {
    client?.release();
  }
}

/**
 * Запись попытки в журнал — внутри транзакции проверки.
 *
 * Заявка со страницы подтверждения несёт `consent_proof` (миграция 1537). Код
 * и миграция выкладываются не одним мгновением: если колонки ещё нет (или её
 * уже откатили), INSERT с ней падает 42703, а падение здесь — решение
 * 'unknown', то есть отказ ВСЕМ заявкам. Поэтому запись с колонкой идёт под
 * SAVEPOINT: на 42703 откат к нему и тот же INSERT без колонки (транзакция,
 * счёт и замок целы). Любая другая ошибка уходит наверх, как раньше. Заявка
 * без основания (прямой вызов, чат) колонки не трогает вовсе.
 */
async function insertAttempt(
  client: PoolClient,
  base: [string, string, string | null, string, string | null],
  proof: 'browser' | 'origin' | null,
): Promise<{ rows: Array<{ id: string }> }> {
  const plain = () => client.query<{ id: string }>(
    `INSERT INTO mcp_write_attempts (client_key, tool, phone_hash, outcome, subject_hash)
     VALUES ($1::char(64), $2::varchar(64), $3::char(64), $4::varchar(16), $5::char(64))
     RETURNING id::text AS id`,
    base,
  );
  if (proof === null) return plain();
  await client.query('SAVEPOINT attempt_proof');
  try {
    const out = await client.query<{ id: string }>(
      `INSERT INTO mcp_write_attempts (client_key, tool, phone_hash, outcome, subject_hash, consent_proof)
       VALUES ($1::char(64), $2::varchar(64), $3::char(64), $4::varchar(16), $5::char(64), $6::varchar(16))
       RETURNING id::text AS id`,
      [...base, proof],
    );
    await client.query('RELEASE SAVEPOINT attempt_proof');
    return out;
  } catch (err) {
    if ((err as { code?: string }).code !== '42703') throw err;
    console.error('[mcp-write-guard] колонки consent_proof нет — попытка записана без неё (миграция 1537 не применена?)');
    await client.query('ROLLBACK TO SAVEPOINT attempt_proof');
    return plain();
  }
}

/** Разные пространства: отпечаток клиента и отпечаток телефона не сталкиваются. */
const LOCK_NS_CLIENT = 1;
const LOCK_NS_PHONE = 2;

/** 32-разрядный ключ замка из отпечатка. Знак не важен — важна одинаковость. */
function lockKey(hash: string): number {
  return parseInt(hash.slice(0, 8), 16) | 0;
}

/** Решение по посчитанному. Отделено от ввода-вывода, чтобы читалось целиком. */
function decide(counts: Counts, hasSubject = false): { outcome: WriteOutcome; decision: WriteDecision } {
  const clientOver = counts.by_client_window >= CLIENT_MAX_PER_WINDOW || counts.by_client_day >= CLIENT_MAX_PER_DAY;
  // Повтор того же предмета — не новая заявка: допуск без нового слота, а
  // второго лида роут не создаёт (дубль заявки узнаётся там же) и отвечает
  // тем же текстом, что на новую. До 07.11 повтор упирался в порог номера и
  // слышал «уже есть такая заявка» — ветка «на повтор тот же ответ» в роуте
  // была недостижима. Поток повторов с одного адреса держит лимит клиента.
  if (hasSubject && (counts.by_phone_subject_day ?? 0) >= 1 && !clientOver) {
    return { outcome: 'repeat', decision: { decision: 'allow', attemptId: null, repeat: true } };
  }
  if (counts.by_phone_day >= (hasSubject ? PHONE_MAX_SUBJECTS_PER_DAY : PHONE_MAX_PER_DAY)) {
    return {
      outcome: 'quarantined',
      decision: {
        decision: 'deny',
        outcome: 'quarantined',
        message: hasSubject
          ? `На этот номер за сутки уже ${PHONE_MAX_SUBJECTS_PER_DAY} заявок этого вида на разные даты и предметы — `
            + 'новую через ИИ-ассистента не создаю. Принятые заявки остаются в силе; ещё одну человек может назвать при звонке.'
          : 'На этот номер уже есть такая заявка за последние сутки — повторную не создаю. '
            + 'Менеджер свяжется по первой.',
      },
    };
  }
  if (clientOver) {
    return {
      outcome: 'rate_limited',
      decision: {
        decision: 'deny',
        outcome: 'rate_limited',
        message: counts.by_client_window >= CLIENT_MAX_PER_WINDOW
          ? 'Слишком много заявок с этого адреса — подождите час и повторите.'
          : 'Достигнут суточный предел заявок с этого адреса — повторите завтра.',
      },
    };
  }
  return { outcome: 'allowed', decision: { decision: 'allow', attemptId: null, repeat: false } };
}

/**
 * Допуск был, а заявка не сохранилась — попытка не считается принятой
 * (аудит планировщика 07.11, M6). Без этого сбой сохранения сжигал суточный
 * слот номера: повтор слышал «такая заявка уже есть», а заявки не было.
 * Отказ самой правки не глушится, но и решения не меняет: заявки нет при
 * любом исходе.
 */
export async function releaseWriteSlot(attemptId: string | null): Promise<void> {
  if (!attemptId) return;
  try {
    await pool.query(
      `UPDATE mcp_write_attempts SET outcome = 'save_failed'
        WHERE id = $1::bigint AND outcome = 'allowed'`,
      [attemptId],
    );
  } catch (err) {
    console.error('[mcp-write-guard] слот не освобождён после сбоя сохранения:', err);
  }
}

export type BurstKind = 'client_window' | 'client_day' | 'phone_repeat';

/**
 * Всплеск, о котором надо сказать оператору, — или null.
 *
 * Решение владельца 01.10: «всплеск — в лог оператору, не в тихий отказ».
 * Сообщается ПЕРВЫЙ отказ, а не каждый: поток в сотню запросов не должен
 * становиться сотней сообщений в Telegram.
 *   - окно клиента: счёт перед этой попыткой ровно равен потолку — значит
 *     это первая попытка сверх него (отказы тоже занимают слот);
 *   - сутки клиента: то же для суточного потолка, при непробитом окне;
 *   - повтор номера: карантинов этому номеру за час ещё не было (принятых
 *     заявок отказ не добавляет, поэтому счёт нужен свой).
 */
export function burstToReport(counts: Counts, outcome: WriteOutcome): BurstKind | null {
  if (outcome === 'quarantined') return counts.phone_quarantined_recent === 0 ? 'phone_repeat' : null;
  if (outcome !== 'rate_limited') return null;
  if (counts.by_client_window === CLIENT_MAX_PER_WINDOW) return 'client_window';
  if (counts.by_client_window < CLIENT_MAX_PER_WINDOW && counts.by_client_day === CLIENT_MAX_PER_DAY) return 'client_day';
  return null;
}

const BURST_TEXT: Record<BurstKind, string> = {
  client_window: `${CLIENT_MAX_PER_WINDOW} заявок за час с одного адреса — следующие отклоняются до конца часа`,
  client_day: `${CLIENT_MAX_PER_DAY} заявок за сутки с одного адреса — следующие отклоняются до завтра`,
  phone_repeat: 'повтор заявки на тот же номер за сутки — повтор не создан',
};

/**
 * Сообщение оператору. Без персональных данных: ни телефона, ни адреса —
 * только первые 8 знаков отпечатка клиента, чтобы связать повторные сигналы.
 * Отказ отправки не глушится и решения не меняет — оно уже принято.
 */
async function reportBurst(kind: BurstKind, tool: string, clientKey: string): Promise<void> {
  try {
    const sent = await tgSend(
      'mcp-write-burst',
      `MCP: всплеск записи (${tool}). ${BURST_TEXT[kind]}. Клиент ${clientKey.slice(0, 8)}.`,
    );
    if (!sent.ok) console.error('[mcp-write-guard] сигнал о всплеске не отправлен:', sent.reason);
  } catch (err) {
    console.error('[mcp-write-guard] сигнал о всплеске не отправлен:', err);
  }
}

/**
 * Уборка попутно и редко: счёт смотрит только на сутки, хранить год незачем,
 * а отдельный крон ради одной таблицы — лишняя сущность в реестре. Раз в
 * полсотни записей дешевле ежедневного прогона. Вне транзакции: замок под
 * удаление старья держать незачем.
 */
async function sweepOld(): Promise<void> {
  if (Math.random() >= 0.02) return;
  try {
    await pool.query(`DELETE FROM mcp_write_attempts WHERE created_at < NOW() - INTERVAL '30 days'`);
  } catch (err) {
    console.error('[mcp-write-guard] уборка журнала не прошла:', err);
  }
}

/**
 * Запись попытки ВНЕ транзакции решения — только для отказа по согласию.
 *
 * Остальные исходы пишутся внутри транзакции вместе со счётом: иначе отказ не
 * занимает слот. Отказу по согласию сериализация не нужна — он не зависит от
 * счёта и не может «проскочить» параллелью.
 *
 * Отказ самой записи не ломает решение — оно уже принято. Но и не глушится:
 * без строки в логе журнал, переставший писаться, выглядел бы как «попыток
 * не было».
 */
async function record(
  clientKey: string,
  tool: string,
  phoneHash: string | null,
  outcome: WriteOutcome,
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO mcp_write_attempts (client_key, tool, phone_hash, outcome)
       VALUES ($1::char(64), $2::varchar(64), $3::char(64), $4::varchar(16))`,
      [clientKey, tool, phoneHash, outcome],
    );
  } catch (err) {
    console.error('[mcp-write-guard] не смог записать попытку:', err);
  }
}
