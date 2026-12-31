'use client';

/**
 * «Назад» закрывает слой, а не уводит со страницы (#4938). Приём тот же, что у
 * просмотра снимков (components/shared/PhotoLightbox): пока слой на экране, в
 * истории лежит своя запись; закрыли иначе — запись снимается, чтобы «Назад»
 * потом не стоял на месте. Ушли по ссылке — верхняя запись уже чужая, её не трогаем.
 */
import { useEffect, useRef } from 'react';

export function useBackToClose(onClose: () => void, mark: string): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    let pushed = false;
    let popped = false;
    const onPop = () => { popped = true; onCloseRef.current(); };
    const timer = setTimeout(() => {
      // Состояние роутера Next копируется: без его пометок «Назад» перезагрузил бы страницу.
      window.history.pushState({ ...(window.history.state ?? {}), [mark]: true }, '');
      pushed = true;
      window.addEventListener('popstate', onPop);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
      if (pushed && !popped && window.history.state?.[mark]) window.history.back();
    };
  }, [mark]);
}
