'use client';

import { useEffect, useRef, useState } from 'react';
import { askAboutPost, leaveSharedPost, readShared } from '@/lib/kuzmich/shared-post';

type Screen = 'sending' | 'empty' | 'link_only' | 'no_storage';

const WORDS: Record<Exclude<Screen, 'sending'>, string> = {
  empty: 'Вставьте текст поста о Камчатке — Кузьмич подскажет, что это за место и как туда попасть.',
  link_only: 'Пришла одна ссылка. Чужие страницы Ведар не открывает — напишите, что в посте: название места или пару слов.',
  no_storage: 'Этот браузер не дал передать текст в чат. Скопируйте его и вставьте Кузьмичу сами.',
};

/** Переход документом, а не роутером: копии /share и /kuzmich лежат в телефоне и без связи. */
const go = (path: string) => window.location.replace(window.location.origin + path);

export default function SharedPost() {
  const [screen, setScreen] = useState<Screen>('sending');
  const [text, setText] = useState('');
  const done = useRef(false);

  const ask = (question: string) => {
    if (leaveSharedPost(question)) go('/kuzmich');
    else setScreen('no_storage');
  };

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const shared = readShared(new URLSearchParams(window.location.search));
    // Присланный текст уходит из адреса сразу: следующая страница узнала бы его как «откуда пришли».
    window.history.replaceState(null, '', '/share');
    if (shared.kind === 'page') go(shared.path);
    else if (shared.kind === 'ask') { setText(shared.question); ask(shared.question); }
    else setScreen(shared.kind);
  }, []);

  if (screen === 'sending') {
    return <p role="status" className="text-[var(--text-secondary)]">Передаю Кузьмичу…</p>;
  }
  const question = askAboutPost(text);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (question) ask(question); }}>
      <h1 className="ds-h1">Что за место в посте?</h1>
      <p id="shared-hint" className="text-[var(--text-secondary)]">{WORDS[screen]}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        aria-label="Текст поста"
        aria-describedby="shared-hint"
        className="ds-input w-full"
      />
      {screen === 'no_storage'
        ? <a href="/kuzmich" className="ds-btn ds-btn-primary">Открыть Кузьмича</a>
        : <button type="submit" disabled={!question} className="ds-btn ds-btn-primary disabled:opacity-60">Спросить Кузьмича</button>}
    </form>
  );
}
