/**
 * Фильтры списка — в адрес, без лишнего похода на сервер (28.12).
 *
 * `router.replace` просит у сервера данные страницы, даже когда адрес не
 * изменился. Каталог и «Маршруты» звали его при каждом открытии: со связью это
 * лишний запрос, без связи — отказ, а на отказ роутер Next отвечает
 * перезагрузкой документа, и сохранённая страница перезагружалась по кругу.
 *
 * Поэтому: тот же адрес — ничего; сети нет — меняется только строка адреса
 * (фильтр, который считает сам телефон, остаётся на экране); иначе — роутер.
 */
export type ListUrlOutcome = 'same' | 'address-only' | 'router';

export function replaceListUrl(router: { replace(href: string, options?: { scroll?: boolean }): void }, nextUrl: string): ListUrlOutcome {
  if (window.location.pathname + window.location.search === nextUrl) return 'same';
  // Строка адреса — сразу: пока роутер ждёт сервер, сравнение выше обязано
  // видеть уже новый адрес, иначе быстрое «выбрал — снял» оставит снятое.
  window.history.replaceState(null, '', nextUrl);
  if (navigator.onLine === false) return 'address-only';
  router.replace(nextUrl, { scroll: false });
  return 'router';
}
