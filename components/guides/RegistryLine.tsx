import type { GuideRegistryView } from '@/lib/guides/registry-235fz';

/**
 * 235-ФЗ: строка «запись в федеральном реестре» у гида / инструктора-проводника.
 * Рисуется только по готовому `GuideRegistryView` (полный набор, сверен
 * администратором) — пустых заглушек нет. ФИО — рядом (заголовок карточки /
 * профиля), здесь — номер, ссылка на запись и, у инструктора-проводника, вид
 * и категория сложности маршрута. Без хуков — годится и серверу, и клиенту.
 */
export default function RegistryLine({ v, compact = false }: { v: GuideRegistryView; compact?: boolean }) {
  const route = v.kind === 'instructor' && v.routeKind && v.routeCategory
    ? `Маршрут: ${v.routeKind}, категория сложности ${v.routeCategory}`
    : null;
  return (
    <div className={compact ? 'text-xs text-[var(--text-secondary)]' : 'text-sm text-[var(--text-secondary)]'} data-testid="guide-registry-line">
      <p>
        {v.kind === 'instructor' ? 'Инструктор-проводник' : 'Экскурсовод (гид)'} · запись №{' '}
        <a href={v.url} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)] underline underline-offset-2 break-all">
          {v.number}
        </a>
      </p>
      {!compact && <p className="text-xs text-[var(--text-muted)] mt-0.5">{v.kindLabel}</p>}
      {route && <p className={compact ? 'mt-0.5' : 'text-xs text-[var(--text-muted)] mt-0.5'}>{route}</p>}
    </div>
  );
}
