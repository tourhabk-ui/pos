import Link from 'next/link';

interface CalendarRow {
  id: string;
  links: ReadonlyArray<{ href: string; label: string }>;
  badge?: string;
  season: string;
  where: string;
  permit: string;
  tackle: string;
}

const CALENDAR_ROWS: readonly CalendarRow[] = [
  {
    id: 'chavycha',
    links: [{ href: '/fish/chavycha', label: 'Чавыча' }],
    season: '1 июня — 15 июля',
    where: 'Реки Камчатка, Жупанова, Опала',
    permit: 'По путёвке, 1 шт./сут',
    tackle: 'Спиннинг, нахлыст, тролинг',
  },
  {
    id: 'nerka',
    links: [{ href: '/fish/nerka', label: 'Нерка' }],
    season: 'Июль — август',
    where: 'Озёрно-речные системы (оз. Курильское)',
    permit: 'По путёвке, 5 шт./сут',
    tackle: 'Нахлыст, мушка, малые блёсны',
  },
  {
    id: 'kizuch',
    links: [{ href: '/fish/kizuch', label: 'Кижуч' }],
    season: 'Август — октябрь',
    where: 'Реки Камчатка, Жупанова, Опала, побережье',
    permit: 'По путёвке, 5 шт./сут',
    tackle: 'Спиннинг, нахлыст, воблеры',
  },
  {
    id: 'gorbuscha-keta',
    links: [
      { href: '/fish/gorbuscha', label: 'Горбуша' },
      { href: '/fish/keta', label: 'кета' },
    ],
    season: 'Июль — октябрь',
    where: 'Все реки полуострова, перекаты',
    permit: 'По путёвке: горбуша 20, кета 10 шт./сут',
    tackle: 'Спиннинг, нахлыст',
  },
  {
    id: 'mikizha-forel',
    links: [
      { href: '/fish/mikizha', label: 'Микижа' },
      { href: '/fish/forel', label: 'форель' },
    ],
    badge: 'Красная книга',
    season: 'Круглый год, зимой — подлёдная рыбалка',
    where: 'Горные реки, ручьи, озёра',
    permit: 'Проходная микижа и остроголовая форель — в Красной книге, лов запрещён; жилая микижа — по правилам края',
    tackle: 'Нахлыст, малые блёсны, сухая мушка',
  },
  {
    id: 'golets-kharius',
    links: [
      { href: '/fish/golets', label: 'Голец' },
      { href: '/fish/kharius', label: 'хариус' },
    ],
    season: 'Голец — круглый год; хариус — июнь–сентябрь',
    where: 'Реки, озёра, чистые перекаты',
    permit: 'По правилам любительского лова',
    tackle: 'Спиннинг, нахлыст, мормышка',
  },
  {
    id: 'more-paltus-treska',
    links: [
      { href: '/fish/paltus', label: 'Море: палтус' },
      { href: '/fish/treska', label: 'треска' },
    ],
    season: 'Палтус — июнь–сентябрь; треска — круглый год',
    where: 'Авачинский залив, бухты, шельф',
    permit: 'Вне участков — без путёвки, по нормам',
    tackle: 'Глубоководная и донная снасть, джиг',
  },
  {
    id: 'zima-koryushka-navaga',
    links: [
      { href: '#koryushka-podledka', label: 'Зима: корюшка' },
      { href: '/fish/navaga', label: 'навага' },
    ],
    season: 'Декабрь — апрель (навага ноябрь–март)',
    where: 'Замерзающие бухты и заливы',
    permit: 'Вне участков — без путёвки, по нормам',
    tackle: 'Подлёдная снасть, мормышка, донная снасть',
  },
];

export function FishCalendarTable() {
  return (
    <section className="mt-8" id="kalendar-rybalki" aria-labelledby="h-cal-table" data-fish-calendar-table="">
      <h2
        id="h-cal-table"
        className="ds-h2 mb-2"
        style={{ fontFamily: 'var(--font-playfair)', fontSize: 18 }}
      >
        Календарь рыбалки на Камчатке: кого, когда и где ловят
      </h2>
      <p className="sm:hidden text-[11px] text-[var(--text-secondary)] mb-1.5" data-testid="fish-table-hint">
        Листайте таблицу влево →
      </p>
      <div className="overflow-x-auto max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg-card)]">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="bg-[var(--bg-primary)] text-[var(--text-primary)]">
              <th
                scope="col"
                className="sticky left-0 z-20 min-w-[118px] bg-[var(--bg-primary)] px-2.5 py-2 text-[12px] font-semibold leading-snug shadow-[2px_0_4px_-2px_rgba(15,43,54,0.12)]"
              >
                Вид / группа
              </th>
              <th scope="col" className="px-2.5 py-2 text-[12px] font-semibold leading-snug">
                Сезон
              </th>
              <th scope="col" className="px-2.5 py-2 text-[12px] font-semibold leading-snug">
                Где ловят
              </th>
              <th scope="col" className="px-2.5 py-2 text-[12px] font-semibold leading-snug">
                Путёвка / норма
              </th>
              <th scope="col" className="px-2.5 py-2 text-[12px] font-semibold leading-snug">
                Снасти
              </th>
            </tr>
          </thead>
          <tbody>
            {CALENDAR_ROWS.map((row) => (
              <tr key={row.id} className="border-t border-[var(--border)]">
                <th
                  scope="row"
                  className="sticky left-0 z-10 min-w-[118px] bg-[var(--bg-card)] px-2.5 py-2 align-top text-[13px] font-semibold leading-snug text-[var(--text-primary)] shadow-[2px_0_4px_-2px_rgba(15,43,54,0.12)]"
                >
                  <div>
                    {row.links.map((l, idx) => (
                      <span key={l.href}>
                        {idx > 0 ? ' и ' : ''}
                        <Link
                          href={l.href}
                          className="text-[var(--accent)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text-primary)]"
                        >
                          {l.label}
                        </Link>
                      </span>
                    ))}
                  </div>
                  {row.badge && (
                    <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium bg-[#FBF3E0] text-[#6B4E0F]">
                      {row.badge}
                    </span>
                  )}
                </th>
                <td className="px-2.5 py-2 align-top text-[13px] leading-snug text-[var(--text-primary)]">
                  {row.season}
                </td>
                <td className="px-2.5 py-2 align-top text-[13px] leading-snug text-[var(--text-primary)]">
                  {row.where}
                </td>
                <td className="px-2.5 py-2 align-top text-[13px] leading-snug text-[var(--text-primary)]">
                  {row.permit}
                </td>
                <td className="px-2.5 py-2 align-top text-[13px] leading-snug text-[var(--text-primary)]">
                  {row.tackle}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
