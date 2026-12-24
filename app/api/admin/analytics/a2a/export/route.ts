/**
 * GET /api/admin/analytics/a2a/export?kind=requests|dialogs&from=ГГГГ-ММ-ДД&to=ГГГГ-ММ-ДД
 * — журналы A2A файлом за выбранные дни (lib/admin/journal-export).
 *
 *  - requests — a2a_requests: кто, операция, инструмент, исход и причина;
 *  - dialogs  — a2a_dialogs: вопрос агента, ответ Кузьмича и перевод. Телефоны
 *    и почты вычищены при записи (redactPII), хранится 90 суток.
 * Диалог — коротким ключом в 8 знаков, как на странице.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { exportJournal, type JournalSource } from '@/lib/admin/journal-export';
import { a2aAgentKind } from '@/lib/a2a/agent-kind';
import { rejectReasonLabel } from '@/lib/a2a/reject-reason';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface Row extends Record<string, unknown> {
  agent: string; ua_family: string; is_self: boolean; state: string | null; reject_code?: string | null; ok?: boolean;
}

const KIND_WORDS = { external: 'внешний', registry: 'проверка реестра A2A', probe: 'проверка', self: 'свой' } as const;
const STATE_WORDS: Record<string, string> = { completed: 'выполнено', rejected: 'отказ', failed: 'сбой' };

function toFileRow(r: Row): Record<string, unknown> {
  return {
    ...r,
    kind: KIND_WORDS[a2aAgentKind(r.agent, r.ua_family, r.is_self)],
    ok: r.ok ? 'да' : 'нет',
    state: r.state ? STATE_WORDS[r.state] ?? r.state : '',
    reject: r.state === 'rejected' ? rejectReasonLabel(r.reject_code ?? null) : '',
  };
}

const AT = `to_char(created_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI:SS') AS at`;
const PERIOD = `created_at >= $1::timestamptz AND created_at < $2::timestamptz ORDER BY created_at, id LIMIT $3::int`;
const WHO = { at: 'Время по Камчатке', agent: 'Агент', kind: 'Кто это', ua_family: 'Семейство программы', dialog: 'Диалог' };

const REQUESTS: JournalSource<Row> = {
  name: 'a2a-requests',
  table: 'a2a_requests',
  sql: `SELECT ${AT}, agent, ua_family, is_self, LEFT(context_key, 8) AS dialog, binding, op, method, version,
               input, tool, ok, error_code, state, reject_code, duration_ms
          FROM a2a_requests WHERE ${PERIOD}`,
  headers: {
    ...WHO, binding: 'Биндинг', op: 'Операция', method: 'Метод', version: 'Версия', input: 'Вход', tool: 'Инструмент',
    ok: 'Протокол принял', error_code: 'Ошибка протокола', state: 'Исход', reject: 'Причина отказа', duration_ms: 'Длительность, мс',
  },
  toFileRow,
};

const DIALOGS: JournalSource<Row> = {
  name: 'a2a-dialogs',
  table: 'a2a_dialogs',
  sql: `SELECT ${AT}, agent, ua_family, is_self, LEFT(context_key, 8) AS dialog, turn,
               question, question_ru, answer, answer_ru, state, duration_ms
          FROM a2a_dialogs WHERE ${PERIOD}`,
  headers: {
    ...WHO, turn: 'Реплика', question: 'Вопрос', question_ru: 'Вопрос, машинный перевод',
    answer: 'Ответ Кузьмича', answer_ru: 'Ответ, машинный перевод', state: 'Исход', duration_ms: 'Длительность, мс',
  },
  toFileRow,
};

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  return exportJournal(request, (q) => {
    const kind = q.get('kind');
    return kind === 'requests' ? REQUESTS : kind === 'dialogs' ? DIALOGS : null;
  });
}
