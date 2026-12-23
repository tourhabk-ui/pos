'use client';

import Link from 'next/link';
import { chatBlocks, chatLinkChunks, type ChatChunk } from '@/lib/kuzmich/chat-links';

function Chunks({ text, ownLinksOnly }: { text: string; ownLinksOnly: boolean }) {
  return (
    <>
      {chatLinkChunks(text).map((c: ChatChunk, i) => {
        if (!c.href) return <span key={i}>{c.text}</span>;
        if (c.external && ownLinksOnly) return <span key={i} className="break-all">{c.text === c.href ? c.text : `${c.text} (${c.href})`}</span>;
        const cls = 'underline underline-offset-2 break-all text-[var(--ocean)]';
        return c.external
          ? <a key={i} href={c.href} target="_blank" rel="noopener noreferrer nofollow" className={cls}>{c.text}</a>
          : <Link key={i} href={c.href} className={cls}>{c.text}</Link>;
      })}
    </>
  );
}

/**
 * Текст ответа Кузьмича: ссылки кликабельны, пункты «- » и «Заголовок: …» —
 * списком, «1.» — нумерованным списком с номерами из ответа.
 *
 * `ownLinksOnly` — для сохранённых переписок в панели администратора: историю
 * присылает браузер гостя, и подпись «Доступ к панели» над чужим адресом стояла
 * бы там рабочей ссылкой (ревью безопасности #4531). Чужой адрес — текстом.
 */
export default function ChatText({ text, ownLinksOnly = false }: { text: string; ownLinksOnly?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {chatBlocks(text).map((block, i) => {
        if (block.kind === 'list') {
          return (
            <ul key={i} className="list-disc pl-5 flex flex-col gap-1">
              {block.items.map((item, j) => <li key={j}><Chunks text={item} ownLinksOnly={ownLinksOnly} /></li>)}
            </ul>
          );
        }
        if (block.kind === 'ordered') {
          return (
            <ol key={i} className="list-decimal pl-5 flex flex-col gap-1">
              {block.items.map((item, j) => <li key={j} value={item.n}><Chunks text={item.text} ownLinksOnly={ownLinksOnly} /></li>)}
            </ol>
          );
        }
        return <p key={i}><Chunks text={block.text} ownLinksOnly={ownLinksOnly} /></p>;
      })}
    </div>
  );
}
