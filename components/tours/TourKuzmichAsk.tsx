import { KuzmichActions } from '@/components/shared/KuzmichActions';
import { kuzmichAskHref } from '@/lib/kuzmich/ask-link';
import { tourAskQuestion } from '@/lib/kuzmich/tour-ask';

/**
 * «Спросить Кузьмича» на странице тура: чат на сайте и два мессенджера.
 *
 * Чат на сайте открывается с вопросом об этом туре (`tourAskQuestion`), а
 * Telegram и MAX — с параметром запуска `tour_<номер>`: бот открывается, уже
 * зная, с какого тура пришёл человек (05.12, `lib/kuzmich/start-context`). До
 * этого дня обе ссылки вели в бота с общим стартом `lead`, и разговор о туре
 * начинался с нуля.
 *
 * Вынесено из карточки тура, чтобы сторож
 * (tests/unit/kuzmich-start-context-links.test.tsx) проверял ссылки рендером,
 * а не литералом разметки в полуторатысячестрочном клиенте.
 */
export function TourKuzmichAsk({ tourId, title }: { tourId: number; title: string }) {
  return (
    <>
      {/* Обещания про погоду на выбранную дату здесь нет: чат, куда ведёт главная кнопка, о выбранной
          дате не знает (аудит П6, #63). */}
      <p className="text-xs text-[var(--text-secondary)] mb-3">Подходит ли детям, как одеться, что взять — Кузьмич знает Камчатку.</p>
      <KuzmichActions
        primaryHref={kuzmichAskHref(tourAskQuestion(title))}
        primaryLabel="Спросить Кузьмича"
        compact
        labels
        startContext={{ kind: 'tour', tourId }}
      />
    </>
  );
}
