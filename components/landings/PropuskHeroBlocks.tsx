/**
 * Видимые UX/GEO-блоки /propusk-ustoj-m-vilyuchinskij-pereval (19.12.2026,
 * спецификация Эскиза и Сыщика):
 *  1. PropuskLiveStatus — компактная белая карточка живого статуса выше сгиба
 *     (режим проезда, маршруты парка / МЧС, погода у перевала и /svodka).
 *  2. PropuskFactChips — 4 компактных факт-чипа (сетка 2×2 на 375–390 px,
 *     4 в ряд на десктопе; кликабельный mailto: с break-all; спокойный янтарь).
 *  3. PropuskAccessTable — открытая SSR HTML-таблица «Что нужно для поездки
 *     за КПП „Устой-М“» с липкой 1-й колонкой + карточка-чек-лист бланков ustoym.ru.
 *
 * Палитра токены сайта.
 */
import Link from 'next/link';
import { PROPUKS_USTOY_URL, type PropuskAlertTone, type PropuskStatus } from '@/lib/landings/propusk-status';

const STATUS_DOT: Record<PropuskAlertTone, string> = {
  calm: '#1E4D45',
  warning: '#A66332',
  danger: '#B03A2E',
  unknown: 'var(--text-secondary)',
};

export function PropuskLiveStatus({ status }: { status: PropuskStatus }) {
  const dotColor = STATUS_DOT[status.parkSafety.tone];
  const isDanger = status.parkSafety.tone === 'danger';

  return (
    <section
      aria-label="Актуальный статус проезда и парка"
      data-propusk-live-status=""
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3 space-y-1.5 text-[13px] leading-snug text-[var(--text-primary)]"
    >
      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: 'var(--accent)' }}
        />
        <p className="min-w-0">
          <span className="font-medium">{status.roadPermitLabel}</span>{' '}
          <span className="text-[var(--text-secondary)]">({status.roadPermitSource})</span>
        </p>
      </div>

      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
        />
        <p className="min-w-0">
          <span className="font-medium" style={isDanger ? { color: '#B03A2E' } : undefined}>
            {status.parkSafety.label}
          </span>
          {status.parkSafety.detail && (
            <span className="text-[var(--text-secondary)]"> — {status.parkSafety.detail}</span>
          )}
          {' · '}
          <Link href="/svodka" className="underline text-[var(--accent)] font-medium">
            Сводка МЧС
          </Link>
        </p>
      </div>

      <div className="flex items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: status.weather.staleSince || !status.weather.summary ? '#A66332' : '#1E4D45' }}
        />
        <p className="min-w-0">
          <span className="font-medium">Погода у Мутновского (район перевала):</span>{' '}
          {status.weather.summary ? (
            <span>
              {status.weather.summary}
              {status.weather.staleSince && <span className="text-[var(--text-secondary)]"> (архивный прогноз)</span>}
            </span>
          ) : (
            <span className="text-[var(--text-secondary)]">прогноз обновляется</span>
          )}
          {' · '}
          <Link href="/weather/mutnovsky" className="underline text-[var(--accent)] font-medium">
            Прогноз
          </Link>
        </p>
      </div>
    </section>
  );
}

export function PropuskFactChips() {
  return (
    <section
      aria-label="Ключевые факты по пропуску «Устой-М»"
      data-propusk-fact-chips=""
      className="grid grid-cols-2 sm:grid-cols-4 gap-2"
    >
      <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-primary)]">
        Проезд строго по пропускам
      </div>
      <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-primary)]">
        КПП 07–08 · 13–14 · 19–20 (Минтуризм, 20.11)
      </div>
      <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-2.5 py-2 text-[12.5px] leading-snug text-[var(--text-primary)] min-w-0">
        <span className="block text-[var(--text-secondary)]">Почта:</span>
        <a
          href="mailto:Propusk@ustoy-m.ru"
          className="block break-all text-[12px] font-medium underline text-[var(--accent)]"
        >
          Propusk@ustoy-m.ru
        </a>
      </div>
      <div
        className="rounded-lg border px-2.5 py-2 text-[12.5px] leading-snug font-medium"
        style={{
          backgroundColor: '#FBF3E0',
          borderColor: '#E8D5A8',
          color: '#6B4E0F',
        }}
      >
        За перевалом нужно ещё разрешение парка
      </div>
    </section>
  );
}

const ACCESS_ROWS = [
  {
    destination: 'Вилючинский перевал',
    permit: 'Нужен (проезд через стройку от п. Термальный)',
    park: 'На сам перевал отдельно не требуется',
    source: 'Минтуризм края (20.11.2026), ustoym.ru (19.12.2026)',
  },
  {
    destination: 'Вилючинский водопад, оз. Зелёное, сопка Бархатная',
    permit: 'Нужен',
    park: 'Нужно разрешение регионального природного парка «Вилючинский» (остался в региональной Сети природных парков «Вулканы Камчатки»)',
    source: 'Сеть природных парков «Вулканы Камчатки» (16.07.2025; статус после 17.12.2026)',
  },
  {
    destination: 'Вулканы Горелый и Мутновский',
    permit: 'Нужен (если ехать через Вилючинский перевал)',
    park: 'Федеральный нацпарк «Вулканы Камчатки» (передан Кроноцкому заповеднику в декабре 2026; правила посещения объявят после утверждения паспортов маршрутов Минприроды РФ)',
    source: 'Кроноцкий заповедник / СМИ (17–18.12.2026)',
  },
  {
    destination: 'Авачинский перевал (для сравнения)',
    permit: 'Не нужен',
    park: 'Не нужно (зона свободного посещения)',
    source: 'Сеть природных парков «Вулканы Камчатки»',
  },
] as const;

export function PropuskAccessTable() {
  return (
    <section
      aria-labelledby="propusk-access-table-heading"
      data-propusk-access-table=""
      className="space-y-3"
    >
      <div className="space-y-1">
        <h2
          id="propusk-access-table-heading"
          className="ds-h2 landing-h2"
          style={{ fontFamily: 'var(--font-playfair)' }}
        >
          Что нужно для поездки за КПП «Устой-М»
        </h2>
        <p className="text-xs text-[var(--text-secondary)] sm:hidden" aria-hidden="true">
          Листайте таблицу влево →
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-card)]">
        <table className="w-full min-w-[560px] border-collapse text-left text-[13px] leading-snug text-[var(--text-primary)]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]">
              <th
                scope="col"
                className="sticky left-0 z-20 min-w-[124px] border-r border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2.5 font-semibold"
              >
                Направление
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Пропуск «Устой-М»
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Разрешение парка
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Источник и статус
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {ACCESS_ROWS.map((row) => (
              <tr key={row.destination}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 min-w-[124px] border-r border-[var(--border)] bg-[var(--bg-card)] px-3 py-2.5 font-semibold text-[var(--text-primary)] align-top"
                >
                  {row.destination}
                </th>
                <td className="px-3 py-2.5 align-top">{row.permit}</td>
                <td className="px-3 py-2.5 align-top">{row.park}</td>
                <td className="px-3 py-2.5 align-top text-[var(--text-secondary)]">{row.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        data-propusk-blanks-checklist=""
        className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-2.5 text-[13px] leading-snug text-[var(--text-primary)]"
      >
        <p className="font-semibold text-[var(--text-primary)]">
          Чек-лист бланков на ustoym.ru (по регламенту 2023 и бланкам 2026)
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>«Расписка 2026»</strong> — актуальный бланк заявителя с сайта подрядчика.
          </li>
          <li>
            <strong>«Регламент»</strong> — правила проезда по стройке; по пункту 2.9 при неполном пакете в проезде отказывают.
          </li>
          <li>
            <strong>«Обязательство»</strong> — подписывается и отправляется вместе с копией документа личности и документом о праве на ТС (для туроператоров — копия лицензии на перевозку пассажиров; для проезда к недвижимости — документ о праве собственности или владения).
          </li>
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[13px]">
          <a
            href={PROPUKS_USTOY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium underline text-[var(--accent)]"
          >
            Бланки на ustoym.ru/ustoy-m ↗
          </a>
          <a
            href="mailto:Propusk@ustoy-m.ru"
            className="font-medium underline text-[var(--accent)] break-all"
          >
            Propusk@ustoy-m.ru
          </a>
          <a
            href="tel:+74152305307"
            className="font-medium underline text-[var(--accent)] whitespace-nowrap"
          >
            +7 (4152) 305-307
          </a>
        </div>
      </div>
    </section>
  );
}
