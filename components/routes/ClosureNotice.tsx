import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { RouteClosure } from '@/lib/routes/closures';
import { publicExternalHref } from '@/lib/seo/public-external-href';

/** Плашка о закрытии маршрута — в серверном HTML: сначала что сейчас (живая сводка), ниже факты с источниками. */
export function ClosureNotice({ closure }: { closure: RouteClosure }) {
  return (
    <section
      role="alert"
      data-route-closure
      className="rounded-xl p-4 flex gap-3"
      style={{ background: 'rgba(192, 57, 43, 0.08)', border: '1px solid rgba(192, 57, 43, 0.35)' }}
    >
      <AlertTriangle className="w-5 h-5 mt-0.5 flex-shrink-0" style={{ color: '#B03A2E' }} aria-hidden />
      <div className="space-y-1.5 text-sm">
        <p className="font-semibold" style={{ color: '#8E2B21' }}>{closure.title}</p>
        {closure.now && (
          <p className="font-medium" style={{ color: 'var(--text-primary)' }} data-closure-now>
            {closure.now}{' '}
            <a href="/svodka" className="underline whitespace-nowrap">Открыть сводку</a>
          </p>
        )}
        <p style={{ color: 'var(--text-primary)' }}>{closure.text}</p>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Источники:{' '}
          {closure.sources.map((s, i) => (
            <React.Fragment key={s.url}>
              {i > 0 && ', '}
              {publicExternalHref(s.url) ? (
                <a href={publicExternalHref(s.url)} target="_blank" rel="noopener noreferrer" className="underline">{s.label}</a>
              ) : s.label}
            </React.Fragment>
          ))}
        </p>
      </div>
    </section>
  );
}
