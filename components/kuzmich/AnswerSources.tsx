/**
 * Источники под ответом Кузьмича (#3412, п. 1): что проверено за этот ход и
 * страница Ведара, если она есть. Список строит сервер из вывода инструментов
 * (lib/kuzmich/answer-sources) — модель его не пишет.
 */
import Link from 'next/link';
import type { AnswerSource } from '@/lib/kuzmich/answer-sources';

export default function AnswerSources({
  sources,
  line,
  compact = false,
}: {
  sources?: readonly AnswerSource[];
  /** Строка источника и времени. Вместе со ссылками — один блок, без второй подписи «Источники». */
  line?: string | null;
  compact?: boolean;
}) {
  const links = sources ?? [];
  if (!line && links.length === 0) return null;
  return (
    <div data-answer="sources" className={`${compact ? 'text-[11px]' : 'text-xs'} max-w-full break-words text-[var(--text-muted)]`}>
      {line ? <p className="whitespace-pre-line break-words">{line}</p> : <span className="font-medium text-[var(--text-secondary)]">Источники: </span>}
      {links.length > 0 && (
        <p className={line ? 'mt-1 break-words' : 'inline'}>
          {links.map((s, i) => (
            <span key={`${s.title}|${s.href ?? ''}`}>
              {i > 0 && ' · '}
              {s.href
                ? <Link href={s.href} className="text-[var(--ocean)] hover:underline">{s.title}</Link>
                : s.title}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
