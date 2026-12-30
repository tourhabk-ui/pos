import { NotFoundLinks } from '@/components/shared/NotFoundLinks';
import NotFoundMarker from '@/components/shared/NotFoundMarker';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center px-4 py-16">
      {/* Счётчик должен отличать «не нашёл» от «посмотрел»: адрес при 404 не меняется */}
      <NotFoundMarker />
      <div className="text-center max-w-xl">
        <h1 className="text-6xl font-bold text-[var(--text-primary)] mb-4">404</h1>
        <h2 className="text-2xl font-bold text-[var(--text-primary)] mb-4">Страница не найдена</h2>
        <p className="text-base text-[var(--text-muted)] mb-8">
          Такой страницы нет. Ведар — информационный портал: здесь можно посмотреть туры операторов,
          карту и сведения о безопасности, а заявку и оплату вы оформляете напрямую с оператором.
        </p>
        <NotFoundLinks />
      </div>
    </div>
  );
}
