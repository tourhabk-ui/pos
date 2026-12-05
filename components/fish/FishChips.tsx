const CHIPS = [
  { href: '#kakuyu-rybu', label: 'Виды' },
  { href: '#putevka', label: 'Путёвка и нормы' },
  { href: '#tury', label: 'Туры' },
  { href: '#koryushka-podledka', label: 'Подлёдный лов' },
  { href: '#faq', label: 'Вопросы' },
] as const;

export function FishChips() {
  return (
    <nav className="fish-chips" aria-label="Разделы страницы">
      {CHIPS.map((c) => (
        <a key={c.href} className="fish-chip" href={c.href}>
          {c.label}
        </a>
      ))}
    </nav>
  );
}
