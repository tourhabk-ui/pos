'use client';

/**
 * Вошёл ли человек — для форм заявки (слово владельца 11.12: без входа заявку
 * не оставить, «на всех страницах»). Четыре состояния, не два: пока спрашиваем,
 * вошёл, не вошёл и «не смогли проверить» — последнее не равно «не вошёл»
 * (§4.0). Ответ берётся у общего sessionState (один запрос на экран).
 */
import { useCallback, useEffect, useState } from 'react';
import { sessionState, resetSessionState } from '@/lib/auth/session-state';

export type LeadSignInState = 'checking' | 'signed_in' | 'sign_in' | 'unchecked';

export function useLeadSignIn(): { state: LeadSignInState; signedOut: () => void } {
  const [state, setState] = useState<LeadSignInState>('checking');
  useEffect(() => {
    let alive = true;
    void sessionState().then((v) => {
      if (!alive) return;
      setState(v === true ? 'signed_in' : v === false ? 'sign_in' : 'unchecked');
    });
    return () => { alive = false; };
  }, []);
  // Дверь ответила 401: сессия кончилась между проверкой и отправкой.
  const signedOut = useCallback(() => {
    resetSessionState();
    setState('sign_in');
  }, []);
  return { state, signedOut };
}
