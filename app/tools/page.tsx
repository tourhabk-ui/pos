import type { Metadata } from 'next';
import { Backpack, ShieldCheck } from 'lucide-react';
import { ToolCard } from '@/components/tools/ToolCard';
import { pageContainer } from '@/lib/layout/page-width';

export const metadata: Metadata = {
  title: 'Инструменты путешественника',
  description: 'Бесплатные AI-утилиты для подготовки к поездке на Камчатку: чек-лист снаряжения и анализатор безопасности.',
  robots: { index: true, follow: true },
  alternates: { canonical: '/tools' },
};

const TOOLS = [
  {
    href: '/tools/equipment',
    icon: Backpack,
    title: 'Чек-лист снаряжения',
    description: 'Укажи маршрут и дату — список из паспорта маршрута: снаряжение, опасности, обязательные шаги и общий минимум.',
    tag: 'Бесплатно',
  },
  {
    href: '/tools/safety',
    icon: ShieldCheck,
    title: 'Анализатор безопасности',
    description: 'Выбери место или маршрут либо нажми GPS — увидишь обстановку на сегодня, записанные опасности и что знать перед выходом.',
    tag: 'Бесплатно',
  },
] as const;

export default function ToolsPage() {
  return (
    <section className="py-20 bg-[var(--bg-primary)]">
      <div className={pageContainer('showcase')}>
        <div className="mb-12">
          <span className="text-[var(--accent)] font-bold tracking-[0.4em] uppercase text-[10px] mb-4 inline-block">
            Мини-инструменты
          </span>
          <h1 className="font-playfair text-4xl md:text-6xl font-bold leading-tight text-[var(--text-primary)]">
            Инструменты <br />
            <span className="text-[var(--accent)] italic">путешественника</span>
          </h1>
          <p className="text-[var(--text-secondary)] mt-4 text-lg font-light max-w-2xl">
            Быстрые AI-утилиты для подготовки к поездке. Без регистрации, бесплатно.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {TOOLS.map(tool => (
            <ToolCard key={tool.href} {...tool} />
          ))}
        </div>
      </div>
    </section>
  );
}
