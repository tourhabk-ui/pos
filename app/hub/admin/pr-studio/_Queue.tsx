'use client';

/**
 * Очередь одобрения. «Одобрить» у материала с блокирующим нарушением не
 * нажимается, но остаётся в порядке обхода клавиатурой: причина названа рядом
 * и связана с кнопкой. Сервер проверяет то же самое сам.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { findUrls } from '@/lib/pr-studio/linter';
import type { MaterialList, PrMaterial } from '@/lib/pr-studio/materials';
import { platformLabel } from '@/lib/pr-studio/platforms';
import { api } from './_api';
import { LintBadge } from './_LintPanel';
import { BTN, BTN_PRIMARY, CARD } from './_ui';

interface Props {
  /** Сменилось — список перечитывается; занятые карточки остаются занятыми. */
  version: number;
  /** Берётся до запроса; вернёт функцию, которой сообщают число ждущих. */
  askPending: () => (n: number) => void;
  onEdit: (m: PrMaterial) => void;
  say: (text: string) => void;
}

function preview(m: PrMaterial): string {
  const text = (m.lead || m.bodyText).replace(/\s+/g, ' ').trim();
  return text.length > 240 ? `${text.slice(0, 240).trimEnd()}…` : text;
}

function Card({ m, busy, onApprove, onArchive, onEdit }: {
  m: PrMaterial; busy: boolean; onApprove: () => void; onArchive: () => void; onEdit: () => void;
}) {
  const blocked = m.lint.blocking.length > 0;
  const hintId = `pr-material-${m.id}-why`;
  const titleId = `pr-material-${m.id}-title`;
  const links = [...new Set(findUrls(`${m.lead}\n${m.bodyText}`).map((u) => u.url))].slice(0, 4);
  return (
    <article aria-labelledby={titleId} className={`${CARD} flex flex-col gap-4 p-5`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="ds-badge border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-primary)]">{platformLabel(m.platform)}</span>
        <LintBadge lint={m.lint} />
        {m.isPartnerMaterial && <span className="ds-badge border border-[var(--border)] text-[var(--text-secondary)]">для партнёров</span>}
      </div>
      <h2 id={titleId} className="ds-h2">{m.title}</h2>
      {preview(m) && <p className="text-sm text-[var(--text-secondary)]">{preview(m)}</p>}
      {links.length > 0 && (
        <ul className="space-y-1 text-sm">
          {links.map((u) => (
            <li key={u}><a href={u} target="_blank" rel="noopener noreferrer" className="break-all text-[var(--accent)] underline">{u}</a></li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          aria-disabled={blocked || busy}
          aria-describedby={blocked ? hintId : undefined}
          onClick={() => { if (!blocked && !busy) onApprove(); }}
        >
          Одобрить
        </button>
        <button type="button" className={BTN} aria-disabled={busy} onClick={() => { if (!busy) onEdit(); }}>Поправить</button>
        <button type="button" className={BTN} aria-disabled={busy} onClick={() => { if (!busy) onArchive(); }}>В архив</button>
      </div>
      {blocked && (
        <p id={hintId} className="text-sm text-[var(--danger)]">
          Одобрить нельзя, блокирующих нарушений — {m.lint.blocking.length}: {m.lint.blocking[0].message}
          {m.lint.blocking.length > 1 ? ' и другие. Откройте «Поправить», чтобы увидеть все.' : '.'}
        </p>
      )}
    </article>
  );
}

export default function Queue({ version, askPending, onEdit, say }: Props) {
  const [list, setList] = useState<PrMaterial[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Материалы, по которым ответ ещё не пришёл: их может быть несколько сразу. */
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  /** Ответ пришёл, но список ещё прежний: освобождает карточку только чтение, начатое после ответа. */
  const answered = useRef(new Set<number>());
  const lastLoad = useRef(0);

  const load = useCallback(async () => {
    const mine = ++lastLoad.current;
    const report = askPending();
    const settled = Array.from(answered.current);
    const res = await api<MaterialList>('materials?view=queue');
    if (res.ok) report(res.data.pending);
    // Ответ, который обогнал более поздний запрос, вернул бы уже одобренную карточку.
    if (mine !== lastLoad.current) return;
    settled.forEach((id) => answered.current.delete(id));
    setBusy((b) => new Set(Array.from(b).filter((id) => !settled.includes(id))));
    if (!res.ok) { setError(res.error); return; }
    setError(null);
    setList(res.data.materials);
  }, [askPending]);
  useEffect(() => { void load(); }, [load, version]);

  const act = async (m: PrMaterial, action: 'approve' | 'archive') => {
    setBusy((b) => new Set(b).add(m.id));
    const res = await api<PrMaterial>(`materials/${m.id}`, { action }, 'PATCH');
    if (res.ok) say(action === 'approve' ? `Одобрено: «${m.title}».` : `В архиве: «${m.title}».`);
    else say(`Не выполнено: ${res.error}.`);
    answered.current.add(m.id);
    await load();
  };

  if (error) {
    return (
      <div role="alert" className={`${CARD} p-5`}>
        <p className="text-sm">Очередь не загрузилась: {error}. Это сбой чтения, а не пустая очередь.</p>
        <button type="button" className={`${BTN} mt-3`} onClick={() => void load()}>Повторить</button>
      </div>
    );
  }
  if (!list) return <div className="ds-skeleton h-48 rounded-xl" aria-label="Загрузка очереди" />;
  if (list.length === 0) {
    return <p className={`${CARD} p-5 text-sm text-[var(--text-secondary)]`}>Материалов на одобрение нет. Новый начинается во вкладке «Новый черновик».</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {list.map((m) => (
        <Card
          key={m.id}
          m={m}
          busy={busy.has(m.id)}
          onApprove={() => void act(m, 'approve')}
          onArchive={() => void act(m, 'archive')}
          onEdit={() => onEdit(m)}
        />
      ))}
    </div>
  );
}
