'use client';

/**
 * «Когда какая рыба клюёт?» — сезонная сетка видов рыб на карточке тура.
 *
 * Владелец 06.08: «у них крутая рыбалка и рыбы много разной — нужно сделать
 * карточки интереснее и по сезонам». Виды и месяцы клёва — из единого
 * справочника lib/fish/species-index.ts (тот же, что кормит /fish и ссылки в
 * описаниях); своего списка видов у компонента нет и быть не может.
 *
 * Fail-soft: нет упомянутых видов — компонент не рендерится вовсе.
 */

import Link from 'next/link';
import { ScrollFade } from '@/components/shared/ScrollFade';
import { MONTH_SHORT, speciesOutsideMonths, type FishCore } from '@/lib/fish/species-index';

interface Props {
  species: FishCore[];
  /** Месяцы сезона тура (seasonMonthsBetween); null — сезон не записан. */
  tourMonths?: number[] | null;
}

/** «хариус и кунжа», «хариус, кунжа и голец» — имена в нижнем регистре. */
function joinNames(list: FishCore[]): string {
  const names = list.map(sp => sp.name.toLowerCase());
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]}`;
}

export default function FishSeasonCalendar({ species, tourMonths = null }: Props) {
  if (species.length === 0) return null;

  const now = new Date().getMonth() + 1;
  const rows = [...species].sort(
    (a, b) => a.seasonMonths[0] - b.seasonMonths[0] || a.name.localeCompare(b.name, 'ru'),
  );
  const inSeason = rows.filter(sp => sp.seasonMonths.includes(now));
  // #3467: вид назван в тексте тура, а календарь не даёт ему ни одного месяца
  // сезона тура. Кто прав, Ведар не знает — говорим о расхождении словами.
  const outside = speciesOutsideMonths(rows, tourMonths);

  return (
    <div>
      {/* Сводка текстом, не только заливкой ячеек: предложение читают
          AI-поиск (GEO) и скринридеры. Имена видов — ссылки на их страницы,
          тем же стилем, что в описании тура (владелец 07.08: «почему нет
          ссылок по видам рыб»). */}
      <p className="text-[15px] text-[var(--text-secondary)] leading-relaxed mb-3">
        {rows.map((sp, i) => (
          <span key={sp.id}>
            <Link
              href={`/fish/${sp.id}`}
              className="font-medium underline decoration-dotted underline-offset-2 transition-colors hover:no-underline"
              style={{ color: sp.color, textDecorationColor: `${sp.color}70` }}
            >
              {sp.name}
            </Link>
            {` — ${sp.season.toLowerCase()}`}
            {i < rows.length - 1 ? '; ' : '.'}
          </span>
        ))}
      </p>

      {inSeason.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 mb-4 text-sm text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">Сейчас в сезоне:</span>
          {inSeason.map(sp => (
            <Link
              key={sp.id}
              href={`/fish/${sp.id}`}
              className="text-xs font-semibold px-2.5 py-1 rounded-full transition-opacity hover:opacity-80"
              style={{
                background: `color-mix(in srgb, ${sp.color} 14%, transparent)`,
                color: sp.color,
              }}
            >
              {sp.name}
            </Link>
          ))}
        </p>
      )}

      {/* Все 12 месяцев доступны на 390 px (Эскиз 13.12): лента прокручивается
          вбок внутри карточки, а не обрезается на июне; `min-w-0` не даёт
          минимальной ширине таблицы раздвинуть колонку страницы, справа мягкое
          затухание и подсказка.

          Колонка с названиями рыб закреплена слева (Эскиз 13.12, проверка #4326
          в 390 px: при прокрутке к августу–декабрю не было видно, чья это
          полоса): sticky left-0, непрозрачный фон карточки (var(--bg-card), тот
          же, что у .ds-card — месяцы не просвечивают под названием) и лёгкая
          правая граница. Левый отступ карточки перенесён внутрь закреплённых
          ячеек (pl-4), иначе при прокрутке название «уезжало» бы на 16 px. */}
      <ScrollFade data-testid="fish-calendar-scroll" className="ds-card py-4 overflow-x-auto max-w-full min-w-0">
        <div className="min-w-[540px] pr-4">
          {/* Шапка месяцев */}
          <div className="grid items-center" style={{ gridTemplateColumns: '8rem repeat(12, 1fr)' }}>
            <span aria-hidden className="sticky left-0 z-10 self-stretch bg-[var(--bg-card)] border-r border-[var(--border)]" />
            {MONTH_SHORT.map((m, i) => (
              <span
                key={m}
                className={`text-center text-[10px] uppercase tracking-wide pb-2 ${
                  i + 1 === now ? 'font-bold text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {m}
              </span>
            ))}
          </div>

          {rows.map(sp => (
            <div
              key={sp.id}
              className="grid items-center border-t border-[var(--border)]"
              style={{ gridTemplateColumns: '8rem repeat(12, 1fr)', minHeight: 40 }}
            >
              <Link
                href={`/fish/${sp.id}`}
                data-testid="fish-calendar-name"
                className="sticky left-0 z-10 self-stretch flex items-center gap-2 pl-4 pr-2 bg-[var(--bg-card)] border-r border-[var(--border)] text-sm font-medium text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: sp.color }} />
                <span className="truncate">{sp.name}</span>
              </Link>
              {Array.from({ length: 12 }, (_, i) => {
                const m = i + 1;
                const filled = sp.seasonMonths.includes(m);
                const startOfRun = filled && !sp.seasonMonths.includes(m - 1);
                const endOfRun = filled && !sp.seasonMonths.includes(m + 1);
                return (
                  <span key={m} className="h-full flex items-center px-[1px]">
                    <span
                      className="w-full"
                      style={{
                        height: 12,
                        background: filled
                          ? `color-mix(in srgb, ${sp.color} ${m === now ? 85 : 45}%, transparent)`
                          : 'transparent',
                        borderRadius: `${startOfRun ? 6 : 0}px ${endOfRun ? 6 : 0}px ${endOfRun ? 6 : 0}px ${startOfRun ? 6 : 0}px`,
                      }}
                    />
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </ScrollFade>
      <p className="mt-1.5 text-xs text-[var(--text-muted)] sm:hidden" data-testid="fish-calendar-hint">
        Листайте таблицу вбок — виден весь год, с января по декабрь.
      </p>

      <p className="mt-3 text-sm text-[var(--text-secondary)]">
        <Link href="/fish" className="font-medium text-[var(--ocean)] underline underline-offset-2 hover:no-underline">
          Все виды рыб, сезоны и правила рыбалки на Камчатке →
        </Link>
      </p>

      {outside.length > 0 && tourMonths && (
        <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
          {`В текстах тура названы ${joinNames(outside)}, а календарь в сезон тура (${tourMonths
            .map(m => MONTH_SHORT[m - 1])
            .join(', ')}) ${outside.length === 1 ? 'этот вид' : 'эти виды'} не показывает. Календарь — общий справочник Ведара по сезонам клёва на Камчатке; что ловится в этом туре, говорит оператор — уточняйте у него.`}
        </p>
      )}
    </div>
  );
}
