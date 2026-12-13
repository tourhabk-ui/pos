/**
 * Напоминание менеджеру «свяжитесь с туристом» по закрытой заявке не уходит
 * (разбор 11.12, П1 «Ни одна заявка не лежит молча»).
 *
 * До П1 крон `/api/cron/followups` знал закрытую заявку по двум статусам:
 * `converted` и `rejected`. Второго в `LEAD_STATUSES` нет, и его никто не
 * пишет. Отсюда две беды разом:
 *  - по заявке, которой отказали (`lost`), и по заявке, с которой уже
 *    связались (`contacted`), менеджеру уходили напоминания дня 1, 2 и 5 с
 *    именем и телефоном человека;
 *  - по отменённой клиентом и по конвертированной напоминание не выбиралось
 *    вовсе и висело `pending` без срока.
 *
 * Теперь список закрытых один — `LEAD_FOLLOWUP_CLOSED_STATUSES`, и такое
 * напоминание закрывается `skipped` без сообщения. `qualified` и
 * `proposal_sent` в список не входят намеренно: их ставит и автомат, и по
 * ним нельзя сказать, что с человеком говорили (lib/types/statuses.ts).
 *
 * Судится вызовом настоящего GET роута: что ушло в `sendPdAlert` и что
 * записано в `lead_followups`. Подменены база и отправка. Перечень закрытых
 * статусов записан в самом тесте: убрать статус из списка кода или добавить
 * в него лишний — красный. Отбор строк — запрос к базе, подмена его не
 * судит: он исполняется в сцене «lead_followups: по lost/contacted/cancelled/
 * converted…» файла tests/integration/leads-followup.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ poolQuery: vi.fn(), sendPdAlert: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.sendPdAlert }));
// Замок окна (14.12) судит tests/unit/followups-quiet-hours.test.ts; здесь окно свободно.
vi.mock('@/lib/agents/cron-lease', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/cron-lease')>()),
  claimCronWindow: async () => 'claimed',
}));

// Тихие часы (14.12, 21:00–09:00 по Камчатке) судит tests/unit/followups-quiet-hours.test.ts;
// здесь прогон — днём, в какой бы час ни шёл CI.
vi.mock('@/lib/crm/reminders', async (orig) => ({
  ...(await orig<typeof import('@/lib/crm/reminders')>()),
  isQuietHour: () => false,
}));

import { LEAD_FOLLOWUP_CLOSED_STATUSES, LEAD_STATUSES } from '@/lib/types/statuses';

/** Закрытые для напоминаний статусы — как их задумал разбор 11.12, а не как их отдаёт код. */
const CLOSED = ['contacted', 'converted', 'lost', 'cancelled'];
/** `ai_processing` отсекает сам запрос отбора: до цикла такая строка не доходит. */
const REACHES_THE_LOOP = LEAD_STATUSES.filter((status) => status !== 'ai_processing');
const OPEN = REACHES_THE_LOOP.filter((status) => !CLOSED.includes(status));

interface Row {
  id: string; lead_id: string; followup_type: string; message_text: string | null;
  lead_name: string; lead_phone: string; ai_score: number | null; lead_status: string;
}

let queue: Row[] = [];

function reminder(n: number, leadStatus: string): Row {
  return {
    id: `f-${n}`, lead_id: `lead-${n}`, followup_type: 'day1', message_text: `Напомнить про заявку ${n}`,
    lead_name: `Турист ${n}`, lead_phone: `+7000000000${n}`, ai_score: 40, lead_status: leadStatus,
  };
}

/** Записи в очередь напоминаний по порядку: какой статус поставлен какому напоминанию. */
function writes(): Array<{ status: string; id: unknown }> {
  return h.poolQuery.mock.calls
    .filter((call) => /UPDATE lead_followups/.test(String(call[0])))
    .map((call) => ({
      status: String(call[0]).match(/SET status = '(\w+)'/)?.[1] ?? 'не разобрано',
      id: (call[1] as unknown[])[0],
    }));
}

/** Тексты, ушедшие менеджеру (сообщение с ПД и заглушка без них). */
function alerts(): Array<{ text: string; stub: string }> {
  return h.sendPdAlert.mock.calls.map((call) => call[0] as { text: string; stub: string });
}

interface Body { ok: boolean; processed: number; sent?: number; skipped?: number; failed?: number; stubbed?: number }

async function run(): Promise<{ status: number; body: Body }> {
  const { GET } = await import('@/app/api/cron/followups/route');
  const res = await GET(new NextRequest('https://vedarai.ru/api/cron/followups', { headers: { authorization: 'Bearer test-cron' } }));
  return { status: res.status, body: await res.json() as Body };
}

beforeEach(() => {
  process.env.CRON_SECRET = 'test-cron';
  queue = [];
  h.poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM lead_followups f/.test(sql)) return { rows: queue.map((row) => ({ ...row })) };
    return { rows: [] };
  });
  h.sendPdAlert.mockReset().mockResolvedValue({ channel: 'max', delivered: true, reason: '' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('перечень закрытых статусов', () => {
  it('тот, что задуман разбором: связались, конвертирована, отказ, отменена клиентом', () => {
    expect([...LEAD_FOLLOWUP_CLOSED_STATUSES].sort()).toEqual([...CLOSED].sort());
  });

  it('тест судит каждый статус заявки, который доходит до цикла', () => {
    expect([...CLOSED, ...OPEN].sort()).toEqual([...REACHES_THE_LOOP].sort());
    // Открытые записаны поимённо: новый статус в LEAD_STATUSES сам встал бы в
    // «напоминать», и этот список заставляет решить, так ли это.
    expect([...OPEN].sort()).toEqual(['ai_qualified', 'awaiting_confirm', 'new', 'proposal_sent', 'qualified']);
  });
});

describe('напоминание по закрытой заявке', () => {
  it.each(CLOSED)('%s: менеджеру ничего не уходит, напоминание закрыто skipped', async (status) => {
    queue = [reminder(1, status)];
    const { status: http, body } = await run();

    expect(http).toBe(200);
    expect(h.sendPdAlert).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ status: 'skipped', id: 'f-1' }]);
    // Пропуск — не отказ: прогон зелёный, и пропущенное не считается отправленным.
    expect(body).toEqual({ ok: true, processed: 1, sent: 0, skipped: 1, failed: 0, stubbed: 0 });
  });

  it('закрытую заявку отправка не трогает, даже когда канал не работает', async () => {
    h.sendPdAlert.mockResolvedValue({ channel: 'none', delivered: false, reason: 'нет каналов' });
    queue = [reminder(1, 'lost'), reminder(2, 'cancelled')];
    const { body } = await run();

    expect(h.sendPdAlert).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ status: 'skipped', id: 'f-1' }, { status: 'skipped', id: 'f-2' }]);
    expect(body).toMatchObject({ ok: true, skipped: 2, failed: 0 });
  });
});

describe('заявка, которую прежняя очередь отдала менеджеру со «связались»', () => {
  // До П1 очередь при передаче сама ставила `contacted`. С человеком никто не
  // говорил, и вид заявки обещает «менеджер свяжется» — напоминание уходит
  // (ревью 11.12). Признак считает запрос отбора (`legacyAtManagerSql`): его
  // исполняет сцена lead_followups в tests/integration/leads-followup.pg.test.ts.
  it('напоминание уходит менеджеру и отмечено sent', async () => {
    queue = [{ ...reminder(1, 'contacted'), lead_legacy_at_manager: true } as Row];
    const { body } = await run();
    expect(h.sendPdAlert).toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([{ status: 'sent', id: 'f-1' }]);
    expect(body).toMatchObject({ processed: 1, sent: 1, skipped: 0 });
  });

  it('признак есть только у «связались»: закрытую иначе заявку он не открывает', async () => {
    queue = [{ ...reminder(1, 'lost'), lead_legacy_at_manager: false } as Row, { ...reminder(2, 'contacted'), lead_legacy_at_manager: false } as Row];
    const { body } = await run();
    expect(h.sendPdAlert).not.toHaveBeenCalled();
    expect(body).toMatchObject({ processed: 2, sent: 0, skipped: 2 });
  });
});

describe('напоминание по заявке, с которой человек ещё не говорил', () => {
  it.each(OPEN)('%s: менеджеру уходит напоминание, оно отмечено sent', async (status) => {
    queue = [reminder(1, status)];
    const { body } = await run();

    expect(h.sendPdAlert).toHaveBeenCalledTimes(1);
    const [alert] = alerts();
    // Имя и телефон — только в сообщении для MAX; заглушка для Telegram их не несёт.
    expect(alert!.text).toContain('Турист 1');
    expect(alert!.text).toContain('+70000000001');
    expect(alert!.stub).not.toContain('Турист 1');
    expect(alert!.stub).not.toContain('+70000000001');
    expect(alert!.stub).toContain('lead-1');
    expect(writes()).toEqual([{ status: 'sent', id: 'f-1' }]);
    expect(body).toEqual({ ok: true, processed: 1, sent: 1, skipped: 0, failed: 0, stubbed: 0 });
  });
});

describe('очередь из закрытых и открытых заявок', () => {
  it('каждое напоминание получает свой исход, закрытое не задерживает следующее', async () => {
    queue = [reminder(1, 'lost'), reminder(2, 'ai_qualified'), reminder(3, 'cancelled'), reminder(4, 'new'), reminder(5, 'contacted')];
    const { body } = await run();

    expect(alerts().map((alert) => alert.stub.match(/lead-\d+/)?.[0])).toEqual(['lead-2', 'lead-4']);
    expect(writes()).toEqual([
      { status: 'skipped', id: 'f-1' },
      { status: 'sent', id: 'f-2' },
      { status: 'skipped', id: 'f-3' },
      { status: 'sent', id: 'f-4' },
      { status: 'skipped', id: 'f-5' },
    ]);
    expect(body).toEqual({ ok: true, processed: 5, sent: 2, skipped: 3, failed: 0, stubbed: 0 });
  });

  it('недоставленное открытое остаётся в очереди, а закрытое рядом всё равно закрывается', async () => {
    h.sendPdAlert.mockResolvedValue({ channel: 'none', delivered: false, reason: 'нет каналов' });
    queue = [reminder(1, 'converted'), reminder(2, 'qualified')];
    const { body } = await run();

    expect(h.sendPdAlert).toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([{ status: 'skipped', id: 'f-1' }]);
    expect(body).toEqual({ ok: false, processed: 2, sent: 0, skipped: 1, failed: 1, stubbed: 0 });
  });
});
