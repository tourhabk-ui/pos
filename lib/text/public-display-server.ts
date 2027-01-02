import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import {
  DISPLAY_KEY, isPublicDisplayRequest, withPublicDisplay,
  type DisplayContext, type DisplayGlobal, type DisplayState,
} from '@/lib/text/public-display-context';

const g = globalThis as DisplayGlobal;
const state: DisplayState = g[DISPLAY_KEY] ??= {
  storage: new AsyncLocalStorage<DisplayContext>(),
  installed: false,
};

export function installPublicDisplayContext(): void {
  if (state.installed) return;
  state.installed = true;
  const proto = http.Server.prototype as unknown as {
    emit: (event: string | symbol, ...args: unknown[]) => boolean;
  };
  const original = proto.emit;
  proto.emit = function (this: unknown, event: string | symbol, ...args: unknown[]) {
    if (event === 'request') {
      const req = args[0] as http.IncomingMessage | undefined;
      if (req && typeof req.url === 'string') {
        const forwarded = req.headers['x-forwarded-host'];
        const host = String((Array.isArray(forwarded) ? forwarded[0] : forwarded) || req.headers.host || '');
        // Заголовок next-action приходит от клиента и не отключает фильтр.
        const enabled = isPublicDisplayRequest(req.url, req.method || 'GET', host);
        return withPublicDisplay(enabled, req.url.split('?')[0], () => original.call(this, event, ...args));
      }
    }
    return original.call(this, event, ...args);
  };
}

state.install = installPublicDisplayContext;
