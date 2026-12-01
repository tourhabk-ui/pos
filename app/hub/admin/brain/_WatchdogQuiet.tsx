/**
 * «Сторож не повторяет» — ВНИМАНИЕ, о которых Watchdog уже написал и молчит
 * до конца окна (слово Фло 01.12).
 *
 * Сообщение сторожа кончается строкой «и ещё N без изменений — писали в
 * последние 12 ч, не повторяю». Что именно без изменений, читается здесь:
 * текст каждой тревоги лежит в памяти сторожа (lib/agents/watchdog.ts,
 * `debounceMemoryText` — без телефонов и почт, до 300 знаков). Общая лента
 * памяти показывает последние 30 записей всех агентов, и запись сторожа из
 * неё уходит — поэтому список свой.
 *
 * Три состояния: список, «сейчас ничего не замалчивает» и «не загрузилось»
 * (§4.0 — не прочитали ≠ пусто).
 */

export interface WatchdogQuietItem {
  key: string;
  type: string | null;
  text: string | null;
  sent_at: string | null;
  expires_at: string;
}

function hhmm(iso: string | null): string {
  if (!iso) return 'время не записано';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'время не записано';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kamchatka' });
}

export default function WatchdogQuiet({ items }: { items: WatchdogQuietItem[] | null | undefined }) {
  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--border)]">
        <span className="text-xs font-medium text-[var(--text-secondary)]">
          Сторож не повторяет{Array.isArray(items) ? ` (${items.length})` : ''}
        </span>
      </div>
      {items == null ? (
        <p className="px-4 py-4 text-xs text-[var(--warning)]">Не загрузилось: память сторожа не прочитана</p>
      ) : items.length === 0 ? (
        <p className="px-4 py-4 text-xs text-[var(--text-muted)]">Сейчас сторож ничего не замалчивает</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((it) => (
            <li key={it.key} className="px-4 py-3">
              <p className="text-xs text-[var(--text-primary)] break-words">
                {it.text ?? 'Текст не записан (запись сделана до 01.12)'}
              </p>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                {it.type ?? 'тип не записан'} · написал {hhmm(it.sent_at)} · молчит до {hhmm(it.expires_at)} (по Камчатке)
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
