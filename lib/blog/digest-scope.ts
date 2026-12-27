/**
 * Что из agent_knowledge — материал блога. Одно правило на список /blog и на
 * страницу /blog/[slug].
 *
 * agent_knowledge — общая память агентов, а не таблица публикаций: там же
 * лежат оценки ответов Кузьмича (`outcome_kuz_<chatId>_<n>`: «Вопрос: <текст
 * туриста> / Ответ: …»), пробелы базы знаний, черновики. Страница поста
 * искала строку по одному slug без этого условия и отдавала анонимно, со
 * статусом 200, ЛЮБУЮ из них — включая сообщение туриста (152-ФЗ). Найдено
 * при сверке SEO-аудита 29.09, вечер.
 *
 * Сторож: tests/unit/seo-audit-2909-evening.test.ts.
 *
 * Внутренние логи Scout-Innovator (slug proposals/<дата>, type decision)
 * остаются в agent_knowledge, но на публичный /blog не попадают.
 */
export const BLOG_DIGEST_SCOPE_SQL = `type = 'digest'
        AND slug LIKE 'digest/%'`;
