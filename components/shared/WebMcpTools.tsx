'use client';

/**
 * WebMCP: инструменты Ведара на странице (lib/webmcp/page-tools.ts).
 *
 * Нет API в браузере — ничего не происходит: ни запроса, ни ошибки. Есть —
 * описания спрашиваются после загрузки страницы и один раз на вкладку: сперва
 * человеку показывается сама страница. На чужой
 * поверхности (виджет в iframe, сайт партнёра на его домене) — тоже ничего:
 * там витрина партнёра (§0), а инструменты Ведара показали бы туры всех
 * компаний. Уход со страницы снимает инструменты отменой сигнала.
 */
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isForeignSurface } from '@/lib/embed/widget-frame';
import { getModelContext, registerVedarPageTools } from '@/lib/webmcp/page-tools';

/** Хранилища вкладки может не быть вовсе (встроенные браузеры) или доступ к нему закрыт. */
function tabStorage(): Storage | null {
  try { return window.sessionStorage ?? null; } catch { return null; }
}

export function WebMcpTools() {
  const pathname = usePathname();
  const foreign = isForeignSurface(pathname);
  useEffect(() => {
    if (foreign) return;
    const ctx = getModelContext();
    if (!ctx) return;
    const controller = new AbortController();
    const register = () => {
      void registerVedarPageTools({ ctx, fetchFn: (input, init) => fetch(input, init), signal: controller.signal, storage: tabStorage() })
        .then((outcome) => {
          if (outcome.kind === 'failed') console.error('[webmcp] инструменты страницы не зарегистрированы:', outcome.reason);
        });
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true, signal: controller.signal });
    return () => controller.abort();
  }, [foreign]);
  return null;
}
