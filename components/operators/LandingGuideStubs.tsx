/**
 * «Что дополнит гид» на странице компании — часть 4 шаблона лендинга
 * (задание Фло 05.12, слово владельца 04.12 «Да, передавай Фло»).
 *
 * Пустые заглушки: заголовок и метка «Заполнит гид», без выдуманного текста
 * (§0: чего не знаем — так и говорим). Единственный факт в блоке — из данных:
 * отзывов на Ведаре нет, когда их счёт ноль. Есть отзывы — заглушки отзывов
 * нет: они уже названы в первом экране. Фото гида не подставляется из снимков
 * туров и не генерируется.
 */
import type { ReactNode } from 'react';

/** Заголовки заглушек: у гида — его биография и фото, у компании — её история и команда. */
function stubTitles(isGuide: boolean): { title: string; bio: string; photo: string } {
  return isGuide
    ? { title: 'Что дополнит гид', bio: 'Биография и стаж', photo: 'Фото гида' }
    : { title: 'Что дополнит оператор', bio: 'История и опыт компании', photo: 'Фото команды' };
}

interface Props {
  /** «гид» / «оператор». */
  who: string;
  /** Гид или компания: от этого — заголовки заглушек. */
  isGuide: boolean;
  /** Число отзывов из профиля; 0 — «отзывов пока нет», больше — заглушки отзывов нет. */
  reviewCount: number;
}

function Stub({ title, who, children }: { title: string; who: string; children?: ReactNode }) {
  return (
    <div className="bg-[var(--bg-hover)] rounded-lg p-4 space-y-2">
      <span className="ds-badge">Заполнит {who}</span>
      <h3 className="text-sm font-semibold text-[var(--text-primary)] text-balance">{title}</h3>
      {children}
    </div>
  );
}

export function LandingGuideStubs({ who, isGuide, reviewCount }: Props) {
  const w = stubTitles(isGuide);
  return (
    <section className="ds-card p-5" aria-labelledby="landing-stubs-title">
      <h2 id="landing-stubs-title" className="ds-h2 mb-2">{w.title}</h2>
      <p className="text-sm text-[var(--text-secondary)] mb-4">
        Этих данных на Ведаре пока нет. Мы их не придумываем — страницу дополнит сам {who}.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Stub title={w.bio} who={who} />
        {reviewCount === 0 && (
          <Stub title="Отзывы туристов" who={who}>
            <p className="text-sm text-[var(--text-secondary)]">Отзывов на Ведаре пока нет.</p>
          </Stub>
        )}
        <Stub title={w.photo} who={who} />
      </div>
    </section>
  );
}
