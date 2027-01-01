/** Статья и посадочная отвечают на один вопрос; статья перенесена на посадочную (01.01.2027). */
export const REDIRECTED_ARTICLES: Readonly<Record<string, string>> = {
  'kogda-luchshe-ehat-na-kamchatku': '/kogda-ehat-na-kamchatku',
};

export function isRedirectedArticle(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(REDIRECTED_ARTICLES, slug);
}

/** Адрес статьи для внутренних ссылок: сразу на конечную страницу. */
export function articleHref(slug: string): string {
  return isRedirectedArticle(slug) ? REDIRECTED_ARTICLES[slug] : '/articles/' + slug;
}

/** Ссылка из сохранённого текста статьи: старый адрес заменяется конечным. */
export function redirectedArticleHref(href: string): string {
  const m = href.match(/^\/articles\/([^/?#]+)\/?(?:[?#].*)?$/);
  return m && isRedirectedArticle(m[1]) ? REDIRECTED_ARTICLES[m[1]] : href;
}
