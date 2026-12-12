/**
 * Страница пилотного отчёта Vedar MCP v0.2 под Google Scholar
 * (/research/vedar-mcp-audit-2026-12).
 *
 * Держит: мета-теги citation_* в metadata, два отдельных citation_author,
 * canonical и robots, PDF в public/research с тем же SHA-256, что у
 * проверенного отчёта, и рендер страницы (один h1, ссылка на PDF, таблица).
 * Итоговый HTML после next build проверяется отдельно — см. описание PR.
 */
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import Page, { metadata } from '@/app/research/vedar-mcp-audit-2026-12/page';
import {
  REPORT_ABSTRACT,
  REPORT_PDF_URL,
  REPORT_TITLE,
  REPORT_URL,
  SCHOLAR_META,
} from '@/app/research/vedar-mcp-audit-2026-12/data';

const ROOT = process.cwd();
const PDF = join(ROOT, 'public/research/vedar-mcp-audit-2026-12.pdf');
const PDF_SHA256 = '69240d7db533ef71f1b158f8dfb36023883d0679aaaf3b3b20d8d35b702b15d3';

describe('research: пилотный отчёт Vedar MCP v0.2', () => {
  it('metadata: canonical, robots index/follow и все citation_* теги Google Scholar', () => {
    expect(metadata.alternates?.canonical).toBe(REPORT_URL);
    expect(metadata.robots).toEqual({ index: true, follow: true });
    const other = metadata.other as Record<string, unknown>;
    expect(other.citation_title).toBe(REPORT_TITLE);
    expect(other.citation_publication_date).toBe('2026/12');
    expect(other.citation_language).toBe('en');
    expect(other.citation_pdf_url).toBe(REPORT_PDF_URL);
    expect(REPORT_PDF_URL).toBe('https://vedarai.ru/research/vedar-mcp-audit-2026-12.pdf');
  });

  it('citation_author — массив из двух авторов, а не одна строка через запятую', () => {
    const other = metadata.other as Record<string, unknown>;
    expect(Array.isArray(other.citation_author)).toBe(true);
    expect(other.citation_author).toEqual(['Aseev, Andrey', 'Vedar Kamchatka']);
    expect(SCHOLAR_META.citation_author).toHaveLength(2);
  });

  it('PDF лежит в public/research и совпадает с проверенным отчётом по SHA-256', () => {
    expect(existsSync(PDF)).toBe(true);
    expect(statSync(PDF).size).toBeLessThan(2 * 1024 * 1024);
    const buf = readFileSync(PDF);
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(createHash('sha256').update(buf).digest('hex')).toBe(PDF_SHA256);
  });

  it('страница: один h1 с заголовком отчёта, Abstract дословно, ссылка на PDF, ключевые цифры', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0].textContent).toBe(REPORT_TITLE);
    expect(container.querySelector('article')?.getAttribute('lang')).toBe('en');
    expect(container.textContent).toContain(REPORT_ABSTRACT);
    const pdfLinks = [...container.querySelectorAll('a[href="/research/vedar-mcp-audit-2026-12.pdf"]')];
    expect(pdfLinks.length).toBeGreaterThanOrEqual(1);
    expect(pdfLinks[0].textContent).toBe('Download PDF (6 pages, A4)');
    expect(screen.getByText('84 (29.6%)')).toBeTruthy();
    expect(screen.getByText('224 (79.4%)')).toBeTruthy();
    expect(container.querySelector('a[href="/mcp"]')).toBeTruthy();
  });

  it('страница есть в карте сайта', () => {
    const src = readFileSync(join(ROOT, 'lib/seo/sitemap-entries.ts'), 'utf8');
    expect(src).toContain('${BASE}/research/vedar-mcp-audit-2026-12');
  });
});
