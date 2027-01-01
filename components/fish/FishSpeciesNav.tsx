import Link from 'next/link';

/**
 * Строка видов сразу под «На сегодня» (/fish, макет Эскиза 01.01).
 * Сезонный список и чипы разделов ниже не заменяет.
 */
const SPECIES_CHIPS = [
  { href: '/fish/forel', label: 'Форель' },
  { href: '/fish/kundzha', label: 'Кунджа' },
  { href: '/fish/krab', label: 'Краб' },
  { href: '/fish/keta', label: 'Кета' },
  { href: '/fish/losos', label: 'Лосось' },
  { href: '/fish/paltus', label: 'Палтус' },
  { href: '/fish/kharius', label: 'Хариус' },
  { href: '/fish/mikizha', label: 'Микижа' },
  { href: '/fish#kakuyu-rybu', label: 'Все 15 видов', all: true },
] as const;

export function FishSpeciesNav() {
  return (
    <nav className="fish-species-nav" aria-label="Виды рыб" data-fish-species-nav="">
      {SPECIES_CHIPS.map((chip) => (
        <Link
          key={chip.href}
          href={chip.href}
          className={'all' in chip && chip.all ? 'is-all' : undefined}
        >
          {chip.label}
        </Link>
      ))}
    </nav>
  );
}
