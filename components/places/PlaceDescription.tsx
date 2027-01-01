'use client';

import { useState } from 'react';
import type { DescriptionSource } from '@/lib/text/description-source';
import type { TextMaterial } from '@/lib/text/text-materials';
import { descriptionLead } from '@/lib/places/description-lead';

interface Props {
  name: string;
  essence: string | null;
  description: string | null;
  /** Подпись источника текста (#1830); null — подписывать нечего. */
  descriptionSource?: DescriptionSource | null;
  /** Описание написала модель (журнал происхождения, lib/places/description-by-model). */
  byModel?: boolean;
  /** Описание написано голосом впечатления, и источника у него нет (lib/places/description-voice). */
  impression?: boolean;
  /** Чьи материалы под текстом — ссылками. */
  materials?: readonly TextMaterial[];
  placeId: string;
}

export default function PlaceDescription({ essence, description, descriptionSource, byModel, impression, materials = [], placeId }: Props) {
  const [expanded, setExpanded] = useState(false);

  // На первом экране нужен первый абзац, а не шесть строк за «Сейчас»
  // (владелец 02.12, карточка места). Свёрнуто: вводный абзац (essence,
  // иначе первый абзац описания) и «Читать полностью», если есть продолжение.
  const { lead, rest } = descriptionLead(essence, description);
  const isLong = rest.length > 0;

  if (!lead) return null;

  return (
    <section className="space-y-3">
      {/* Essence / lede — и вводный абзац, если отдельного essence нет. */}
      {lead && (
        <p
          className="text-[14.5px] sm:text-base text-[var(--text-secondary)] leading-[1.5] font-normal"
          style={{ maxWidth: '66ch' }}
        >
          {lead}
        </p>
      )}

      {/* Description body.
          Обрезка по СТРОКАМ, а не выцветанием в фон (правка 14.09). Маска-
          градиент растворяла последние две строки в подложку посреди
          предложения — читалось ровно как то, чем и было: текст, тающий в
          муть. `line-clamp` режет честно и по границе строки; что текст
          продолжается, говорит кнопка под ним, а не спецэффект. */}
      {isLong && expanded && (
        <div className="space-y-3">
          {rest.map((p, i) => (
            <p
              key={i}
              className="text-sm sm:text-[15px] font-normal leading-[1.55] text-[var(--text-secondary)]"
              style={{ maxWidth: '68ch' }}
            >
              {p}
            </p>
          ))}
        </div>
      )}
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          className="mt-1 inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)] hover:text-[var(--accent)] transition-colors"
        >
          {expanded ? 'Свернуть' : 'Читать полностью'}
        </button>
      )}
      {(byModel || impression || descriptionSource || materials.length > 0) && (
        <div className="space-y-1">

          {/* Источник ТЕКСТА — под самим текстом, а не в подвале карточки
              (#1830, шаг 4): подпись относится к этим абзацам, и человек
              должен видеть её там, где читает. Приглушённо: это сноска, а не
              часть рассказа о месте.
              Адрес подтвердил владелец из браузера 14.09 — с раннера он
              отдавал 403 (см. description-source.ts). Нет адреса — остаётся
              текст: подпись называет источник и без ссылки. */}
          {/* Кто писал текст — сказано, когда это знает журнал (15.10, §0):
              машинный текст читался наравне с текстом из справочника. */}
          {byModel && (
            <p className="text-xs text-[var(--text-muted)] pt-1" style={{ maxWidth: '68ch' }}>
              Описание написала модель по данным платформы — на месте сверяйтесь.
            </p>
          )}

          {/* Впечатление без источника (15.10, §0): «тишина», «запах», «плеск»
              читались как наблюдение о месте, а наблюдения не было. Кузьмич и
              MCP помечают такой текст с 26.09 — карточка говорит то же. */}
          {impression && (
            <p className="text-xs text-[var(--text-muted)] pt-1" style={{ maxWidth: '68ch' }}>
              Описание написано как впечатление, а не по наблюдению: его подробности не сверены с источниками.
            </p>
          )}

          {materials.length > 0 && (
            <p className="text-xs text-[var(--text-muted)] pt-1" style={{ maxWidth: '68ch' }} data-place-materials>
              По материалам:{' '}
              {materials.map((m, i) => (
                <span key={m.url}>
                  {i > 0 && ', '}
                  <a href={m.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 transition-colors hover:text-[var(--ocean)]">
                    {m.label}
                  </a>
                </span>
              ))}
            </p>
          )}

          {descriptionSource && (
            <p className="text-xs text-[var(--text-muted)] pt-1" style={{ maxWidth: '68ch' }}>
              {descriptionSource.url ? (
                <a
                  href={descriptionSource.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[var(--ocean)] transition-colors"
                >
                  {descriptionSource.label}
                </a>
              ) : descriptionSource.label}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
