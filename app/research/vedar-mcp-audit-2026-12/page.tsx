/**
 * /research/vedar-mcp-audit-2026-12 — HTML-страница пилотного отчёта
 * Vedar MCP (черновик v0.2) под Google Scholar; PDF — /research/vedar-mcp-audit-2026-12.pdf.
 *
 * Google Scholar индексирует PDF только через HTML-страницу с мета-тегами
 * citation_*. Теги заданы в metadata.other; citation_author — массив, и Next
 * выводит два отдельных <meta name="citation_author">.
 * Сторож: tests/unit/research-vedar-mcp-audit-2026-12.test.ts.
 *
 * Страница на английском, как и отчёт. Корневой <html lang> для этого пути
 * остаётся ru (язык ставит только /en и /zh), поэтому английский текст
 * обёрнут в <article lang="en">.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { JsonLd } from '@/components/seo/JsonLd';
import { pageContainer } from '@/lib/layout/page-width';
import { defaultOgImages } from '@/lib/seo/og-image';
import {
  CITE_APA,
  CITE_BIBTEX,
  REPORT_ABSTRACT,
  REPORT_AUTHORS,
  REPORT_AUTHORSHIP_NOTE,
  REPORT_DATE_LABEL,
  REPORT_PDF_PATH,
  REPORT_PDF_URL,
  REPORT_RUN_DATE_NOTE,
  REPORT_STATUS,
  REPORT_TABLE_1,
  REPORT_TABLE_1_NOTE,
  REPORT_TITLE,
  REPORT_URL,
  SCHOLAR_META,
} from './data';

const DESCRIPTION =
  'Pilot audit of an LLM answering 80 Kamchatka tourism questions with and without the Vedar MCP server. Draft v0.2.';

export const metadata: Metadata = {
  // absolute: шаблон layout дописал бы « | Ведар» к длинному английскому заголовку.
  title: { absolute: `${REPORT_TITLE} | Vedar` },
  description: DESCRIPTION,
  alternates: { canonical: REPORT_URL },
  robots: { index: true, follow: true },
  openGraph: {
    images: defaultOgImages(),
    title: REPORT_TITLE,
    description: DESCRIPTION,
    url: REPORT_URL,
    siteName: 'Vedar Kamchatka',
    locale: 'en_US',
    type: 'article',
  },
  other: { ...SCHOLAR_META, citation_author: [...SCHOLAR_META.citation_author] },
};

const scholarlyArticle = {
  '@context': 'https://schema.org',
  '@type': 'ScholarlyArticle',
  headline: REPORT_TITLE,
  name: REPORT_TITLE,
  inLanguage: 'en',
  datePublished: '2026-12',
  author: REPORT_AUTHORS.map((name) => ({ '@type': name === 'Vedar Kamchatka' ? 'Organization' : 'Person', name })),
  abstract: REPORT_ABSTRACT,
  url: REPORT_URL,
  encoding: { '@type': 'MediaObject', contentUrl: REPORT_PDF_URL, encodingFormat: 'application/pdf' },
  creativeWorkStatus: 'Draft v0.2',
};

export default function ResearchVedarMcpAuditPage() {
  return (
    <>
      <Header />
      <main className="ds-page pb-16">
        <JsonLd data={scholarlyArticle} />
        <article lang="en" className={`${pageContainer('reading')} pt-6`}>
          <nav aria-label="Breadcrumb" className="mb-6 text-sm text-[var(--text-secondary)]">
            <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <li>
                <Link href="/" className="inline-flex min-h-[44px] items-center underline-offset-2 hover:underline">
                  Vedar home
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link href="/mcp" className="inline-flex min-h-[44px] items-center underline-offset-2 hover:underline">
                  Vedar MCP server
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page">Research report</li>
            </ol>
          </nav>

          <p className="ds-label">Research · Pilot report</p>
          <h1 className="ds-h1 mt-2 text-[1.75rem] sm:text-[2.25rem]">{REPORT_TITLE}</h1>

          <p className="mt-4 text-base text-[var(--text-primary)]">
            <span className="text-[var(--text-secondary)]">Authors: </span>
            {REPORT_AUTHORS.join('; ')}
          </p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{REPORT_AUTHORSHIP_NOTE}</p>
          <p className="mt-2 text-base text-[var(--text-primary)]">
            <span className="text-[var(--text-secondary)]">Date: </span>
            {REPORT_DATE_LABEL} <span className="text-[var(--text-secondary)]">({REPORT_RUN_DATE_NOTE})</span>
          </p>

          <p className="mt-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-3 text-sm text-[var(--text-primary)]">
            <span className="font-semibold">Status: </span>
            {REPORT_STATUS}
          </p>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a href={REPORT_PDF_PATH} className="ds-btn ds-btn-primary w-full sm:w-auto" type="application/pdf">
              Download PDF (6 pages, A4)
            </a>
            <Link href="/mcp" className="ds-btn ds-btn-secondary w-full sm:w-auto">
              About the Vedar MCP server
            </Link>
          </div>

          <section aria-labelledby="abstract" className="ds-card mt-10 p-5 sm:p-6">
            <h2 id="abstract" className="ds-h2">
              Abstract
            </h2>
            <p className="mt-3 text-base leading-relaxed text-[var(--text-primary)]">{REPORT_ABSTRACT}</p>
          </section>

          <section aria-labelledby="results" className="mt-10">
            <h2 id="results" className="ds-h2">
              Key pilot results
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              N = 80 questions. Table 1 of the report: overall results (claims labelled by rater 1).
            </p>
            <div className="ds-card mt-4 overflow-x-auto">
              <table className="w-full min-w-[320px] border-collapse text-left text-sm tabular-nums">
                <caption className="sr-only">
                  Overall results for condition A (no tools) and condition B (Vedar MCP)
                </caption>
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
                    <th scope="col" className="px-3 py-3 font-medium sm:px-4">
                      Metric
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium sm:px-4">
                      A: no tools
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium sm:px-4">
                      B: Vedar MCP
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {REPORT_TABLE_1.map(([metric, a, b]) => (
                    <tr key={metric} className="border-b border-[var(--border)] last:border-b-0">
                      <th scope="row" className="px-3 py-3 font-medium text-[var(--text-primary)] sm:px-4">
                        {metric}
                      </th>
                      <td className="px-3 py-3 text-[var(--text-primary)] sm:px-4">{a}</td>
                      <td className="px-3 py-3 text-[var(--text-primary)] sm:px-4">{b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">{REPORT_TABLE_1_NOTE}</p>
          </section>

          <section aria-labelledby="cite" className="mt-10">
            <h2 id="cite" className="ds-h2">
              How to cite
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              The report is a draft and states that it is not for citation in its current form. The entries below
              identify this draft (v0.2).
            </p>
            <h3 className="mt-5 text-base font-semibold text-[var(--text-primary)]">APA</h3>
            <p className="ds-card mt-2 break-words p-4 text-sm leading-relaxed text-[var(--text-primary)]">{CITE_APA}</p>
            <h3 className="mt-5 text-base font-semibold text-[var(--text-primary)]">BibTeX</h3>
            <pre className="ds-card mt-2 overflow-x-auto whitespace-pre p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)] sm:text-sm">
              <code>{CITE_BIBTEX}</code>
            </pre>
          </section>

          <section aria-labelledby="links" className="mt-10">
            <h2 id="links" className="ds-h2">
              Links
            </h2>
            <ul className="mt-3 space-y-1 text-base">
              <li>
                <a href={REPORT_PDF_PATH} className="inline-flex min-h-[44px] items-center underline underline-offset-2">
                  Full report (PDF, 6 pages, A4)
                </a>
              </li>
              <li>
                <Link href="/mcp" className="inline-flex min-h-[44px] items-center underline underline-offset-2">
                  Vedar MCP server for AI agents (vedarai.ru/mcp)
                </Link>
              </li>
              <li>
                <Link href="/" className="inline-flex min-h-[44px] items-center underline underline-offset-2">
                  Vedar Kamchatka home (vedarai.ru)
                </Link>
              </li>
            </ul>
          </section>
        </article>
      </main>
    </>
  );
}
