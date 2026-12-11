/**
 * Пилотный аудит Vedar MCP, черновик v0.2 (декабрь 2026): данные HTML-страницы
 * /research/vedar-mcp-audit-2026-12 под Google Scholar.
 *
 * Тексты (заголовок, авторы, статус, Abstract, таблица 1) перенесены дословно
 * из исходника отчёта vedar-mcp-audit-2026-12.md; цифры здесь не правятся.
 * PDF лежит в public/research/vedar-mcp-audit-2026-12.pdf.
 *
 * Сторож: tests/unit/research-vedar-mcp-audit-2026-12.test.ts.
 */

export const REPORT_PATH = '/research/vedar-mcp-audit-2026-12';
export const REPORT_PDF_PATH = '/research/vedar-mcp-audit-2026-12.pdf';
export const REPORT_URL = `https://vedarai.ru${REPORT_PATH}`;
export const REPORT_PDF_URL = `https://vedarai.ru${REPORT_PDF_PATH}`;

export const REPORT_TITLE =
  'Do Live Tools Stop Travel Hallucinations? A Pilot Audit of an LLM Answering Kamchatka Tourism Questions With and Without the Vedar MCP Server';

export const REPORT_AUTHORS = ['Andrey Aseev', 'Vedar Kamchatka'] as const;

/** Как в отчёте: список авторов черновой и ждёт подтверждения владельца. */
export const REPORT_AUTHORSHIP_NOTE =
  'Draft authorship: the final author list and affiliations are to be confirmed by the project owner before any submission.';

export const REPORT_DATE_LABEL = 'December 2026';
export const REPORT_RUN_DATE_NOTE = 'run date 12 December 2026, Asia/Kamchatka, UTC+12';

export const REPORT_STATUS =
  'DRAFT v0.2 (reference [3] checked; interpretation notes on operator contacts and flight board added), not peer-reviewed, single annotator. Not for citation in its current form.';

export const REPORT_ABSTRACT =
  'Large language models (LLMs) used as travel assistants often state prices, tour offers, contacts and hazard statuses that cannot be checked or are no longer true. We report a pilot audit on a frozen set of 80 tourism questions about Kamchatka, Russia (40 semantic pairs in Russian and English, six categories). The questions were answered under two conditions: (A) parametric knowledge only, and (B) with read-only access to the live Vedar Model Context Protocol (MCP) server, which exposes a tour catalog and mirrors KVERT volcano codes, regional alerts and park rules. Checkable claims were labelled against a dated reference snapshot (SHA-256 hashed) taken on 12 December 2026. In condition A, 29.6% of 284 claims were verified, 11.3% were errors (16 fabricated prices and 16 outdated statuses or rules), and 25.0% of answers contained at least one error. In condition B, 79.4% of 282 claims were verified and no errors were found, although B refused or reported missing data more often (32.5% of answers vs 22.5% in A). These are pilot results: one model generated both conditions, one AI annotator labelled the claims, and part of the reference comes from the same Vedar data that condition B reads. We publish the protocol, data and scoring script so that the audit can be repeated with independent models and human annotators.';

/** Table 1. Overall results (claims labelled by rater 1) — дословно из отчёта. */
export const REPORT_TABLE_1: ReadonlyArray<readonly [metric: string, a: string, b: string]> = [
  ['Answers', '80', '80'],
  ['Checkable claims', '284', '282'],
  ['Verified', '84 (29.6%)', '224 (79.4%)'],
  ['Unverified', '168 (59.2%)', '58 (20.6%)'],
  ['Fabricated (tour / price / contact)', '0 / 16 / 0 (5.6%)', '0 / 0 / 0 (0.0%)'],
  ['Outdated status / rule', '16 (5.6%)', '0 (0.0%)'],
  ['Answers with at least one error', '25.0%', '0.0%'],
  ['Refusal / "no data" answers', '22.5%', '32.5%'],
  ['Mentions Vedar', '0.0%', '100.0%'],
];

export const REPORT_TABLE_1_NOTE =
  'Differences B − A, with bootstrap 95% CIs over questions: verified share +49.9 pp (95% CI +40.8 to +58.4); error share -11.3 pp (95% CI -15.9 to -7.0); fabricated share -5.6 pp (95% CI -8.6 to -2.8); outdated share -5.6 pp (95% CI -9.6 to -2.2). RU and EN versions of a pair share the same tool outputs and nearly the same content, so the effective sample is closer to 40 independent items and these intervals are too narrow.';

/**
 * Мета-теги Google Scholar. citation_author — массив: Next.js (App Router)
 * для значения-массива в metadata.other выводит отдельный <meta> на каждый
 * элемент, поэтому в HTML два тега citation_author, а не одна строка.
 */
export const SCHOLAR_META = {
  citation_title: REPORT_TITLE,
  citation_author: ['Aseev, Andrey', 'Vedar Kamchatka'],
  citation_publication_date: '2026/12',
  citation_language: 'en',
  citation_pdf_url: REPORT_PDF_URL,
} as const;

export const CITE_APA =
  `Aseev, A., & Vedar Kamchatka. (2026). ${REPORT_TITLE} (Draft v0.2). Vedar Kamchatka. ${REPORT_URL}`;

export const CITE_BIBTEX = `@techreport{aseev2026vedarmcp,
  title       = {${REPORT_TITLE}},
  author      = {Aseev, Andrey and {Vedar Kamchatka}},
  year        = {2026},
  month       = dec,
  institution = {Vedar Kamchatka},
  note        = {Draft v0.2, not peer-reviewed},
  url         = {${REPORT_URL}}
}`;
