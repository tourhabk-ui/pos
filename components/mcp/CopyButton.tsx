'use client';

import { useState } from 'react';
import { Copy, Check } from 'lucide-react';

/**
 * Кнопка «Скопировать» для блоков подключения на /mcp.
 *
 * `ariaLabel` — полное название действия для читалки (план Firecrawl 07.12,
 * Эскиз): на экране короткая подпись одним текстовым узлом, полное — в
 * aria-label, пока кнопка в покое. После нажатия aria-label снимается, и
 * aria-live читает «Скопировано» как раньше.
 */
export function CopyButton({ text, label = 'Скопировать', doneLabel = 'Скопировано', ariaLabel }: { text: string; label?: string; doneLabel?: string; ariaLabel?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
      setTimeout(() => setState('idle'), 2000);
    } catch {
      setState('failed');
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="ds-btn inline-flex items-center gap-1.5 text-xs"
      aria-live="polite"
      aria-label={state === 'idle' ? ariaLabel : undefined}
      data-copy
    >
      {/* sr-only пробелы по краям: на /mcp кнопка стоит вплотную к адресу и
          заголовкам, и текст страницы читался «…/api/mcpСкопировать»,
          «Claude CodeСкопировать» (план Firecrawl 07.12). absolute — в gap
          кнопки не входят; видимая подпись — один текстовый узел. */}
      <span className="sr-only"> </span>
      {state === 'done' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {state === 'done' ? doneLabel : state === 'failed' ? 'Выделите вручную' : label}
      <span className="sr-only"> </span>
    </button>
  );
}
