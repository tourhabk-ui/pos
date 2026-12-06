/**
 * «Что дополнит гид» на странице компании — часть 4 шаблона лендинга
 * (задание Фло 05.12, слово владельца 04.12 «Да, передавай Фло»).
 *
 * Пустые заглушки: заголовок и метка «Заполнит гид», без выдуманного текста
 * (§0: чего не знаем — так и говорим). Заглушка стоит только там, где на
 * странице этого правда нет (свежий взгляд #4194: блок говорил «данных нет»
 * под особенностью «С 2009 года»):
 *   - биография и стаж — нет ни описания, ни особенностей, ни записанного стажа;
 *   - отзывы — когда и счёт компании, и живые отзывы о её турах равны нулю;
 *     не прочиталось или не ноль — ничего не утверждаем;
 *   - фото гида — только у гида: снимки туров вместо него не подставляются; у
 *     компании в галерее может быть и команда, «нет» о ней не говорим.
 * Нечего дополнить — блока нет.
 */
import type { ReactNode } from 'react';

interface Props {
  /** «гид» / «оператор». */
  who: string;
  isGuide: boolean;
  /** На странице уже есть рассказ о себе: описание, особенности или стаж. */
  hasBio: boolean;
  /** Отзывов нет — и по счёту компании, и по живым отзывам о турах; не знаем — false. */
  noReviews: boolean;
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

const COLS: Record<number, string> = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' };

export function LandingGuideStubs({ who, isGuide, hasBio, noReviews }: Props) {
  const stubs: ReactNode[] = [];
  if (!hasBio) stubs.push(<Stub key="bio" title={isGuide ? 'Биография и стаж' : 'История и опыт компании'} who={who} />);
  if (noReviews) {
    stubs.push(
      <Stub key="reviews" title="Отзывы туристов" who={who}>
        <p className="text-sm text-[var(--text-secondary)]">Отзывов о турах на Ведаре пока нет.</p>
      </Stub>,
    );
  }
  if (isGuide) stubs.push(<Stub key="photo" title="Фото гида" who={who} />);
  if (stubs.length === 0) return null;
  return (
    <section className="ds-card p-5" aria-labelledby="landing-stubs-title">
      <h2 id="landing-stubs-title" className="ds-h2 mb-2">Что дополнит {who}</h2>
      <p className="text-sm text-[var(--text-secondary)] mb-4">
        {isGuide
          ? 'Этого на странице пока нет. Ведар не пишет за гида — дополнит он сам.'
          : 'Этого на странице пока нет. Ведар не пишет за компанию — дополнит она сама.'}
      </p>
      <div className={`grid grid-cols-1 ${COLS[stubs.length] ?? ''} gap-4`}>{stubs}</div>
    </section>
  );
}
