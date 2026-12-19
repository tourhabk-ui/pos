import React from 'react';
import { parseTextWithLinks } from '@/lib/places/inline-links';

const LINK_CLASS = 'text-[var(--ocean)] underline underline-offset-2 hover:opacity-80';

/**
 * Рендерит текст карточки места, превращая голые URL в обычные <a href>
 * с понятной подписью. Работает в SSR без клиентского JS.
 */
export default function PlaceLinkedText({ text }: { text: string }) {
  const segments = parseTextWithLinks(text);
  if (segments.length === 1 && segments[0].type === 'text') {
    return <>{segments[0].text}</>;
  }
  return (
    <>
      {segments.map((seg, i) =>
        seg.type === 'text' ? (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        ) : seg.external ? (
          <a
            key={i}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK_CLASS}
          >
            {seg.label}
          </a>
        ) : (
          <a key={i} href={seg.href} className={LINK_CLASS}>
            {seg.label}
          </a>
        )
      )}
    </>
  );
}
