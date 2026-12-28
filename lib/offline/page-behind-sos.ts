/**
 * Какую страницу человек открывал, когда вместо неё без сети открылся экран SOS
 * (слово владельца 28.12). Адрес кладёт service worker (`sosInstead` в
 * public/sw.js) во фрагмент: `/sos#from=<адрес>`. Фрагмент на сервер не уходит.
 *
 * null — экран SOS открыли сами, либо адрес чужой или нечитаемый: кнопка
 * «Открыть страницу снова» ведёт только на страницу Ведара.
 */
export function pageBehindSos(hash: string): string | null {
  const raw = /^#from=(.+)$/.exec(hash)?.[1];
  if (!raw) return null;
  let path: string;
  try { path = decodeURIComponent(raw); } catch { return null; }
  if (!/^\/(?![/\\])[^\s\\\u0000-\u001f\u007f]*$/.test(path)) return null;
  return /^\/(sos|emergency|api)(\/|\?|#|$)/.test(path) ? null : path;
}
