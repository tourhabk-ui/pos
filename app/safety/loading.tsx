import { pageContainer } from '@/lib/layout/page-width';
import { RadarSkeleton } from '@/components/safety/RadarSkeleton';

/**
 * Скелет перехода на /safety — без слов (Эскиз, 07.12).
 *
 * Страница больше не ждёт данные до первого байта: H1, лид и вкладки разделов
 * приходят сразу, а радар — внутри <Suspense> в page.tsx со своим скелетом
 * (components/safety/RadarSkeleton) на том месте, где он будет. Поэтому этот
 * файл виден лишь мгновение, пока страница рисует собственный каркас, а
 * картинка при подмене не прыгает: настоящий радар не уезжает на 265 px.
 *
 * Шапка с SOS и таб-бар — в app/safety/layout.tsx, над этой границей, и
 * остаются настоящими. Лид и H1 — только в page.tsx, иначе в HTML дубль
 * (аудит 23.11). Слов нет: «Загрузка…» агент без JS читал рядом с кодами KVERT.
 */
export default function Loading() {
  return (
    <div
      className={`ds-page ${pageContainer('showcase')}`}
      style={{ paddingBottom: 96 }}
      aria-busy="true"
    >
      <RadarSkeleton />
    </div>
  );
}
