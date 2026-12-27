/**
 * «Когда ехать на рыбалку» — по месяцам (#4589). Своих сроков здесь нет: месяцы
 * берутся из справочника видов (`FISH_SPECIES.seasonMonths`), корюшка — из окна
 * подлёдного лова (`isIceMonth`). Соседние месяцы с одним составом — одна строка.
 */
import { FISH_SPECIES } from '@/lib/fish-species';
import { isIceMonth } from '@/lib/fish/kamchatka-now';

/**
 * Кого строка месяца не называет: «лосось» — общая карточка, а не вид; голец ловится
 * весь год и назван под списком; у микижи и форели часть форм в Красной книге, а
 * у краба свои правила — про них говорят таблица и карточки.
 */
const NOT_IN_ROWS: ReadonlySet<string> = new Set(['losos', 'golets', 'mikizha', 'forel', 'krab']);

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'] as const;

export interface FishMonthRow {
  from: number;
  to: number;
  label: string;
  fish: Array<{ name: string; href: string }>;
}

export function fishMonthRows(): FishMonthRow[] {
  const rows: FishMonthRow[] = [];
  for (let m = 1; m <= 12; m += 1) {
    const fish = FISH_SPECIES
      .filter((s) => !NOT_IN_ROWS.has(s.id) && s.seasonMonths.includes(m))
      .map((s) => ({ name: s.name.toLowerCase(), href: `/fish/${s.id}` }));
    if (isIceMonth(m)) fish.push({ name: 'корюшка', href: '#koryushka-podledka' });
    const prev = rows[rows.length - 1];
    if (prev && prev.fish.map((f) => f.href).join() === fish.map((f) => f.href).join()) {
      prev.to = m;
      prev.label = `${MONTHS[prev.from - 1]} — ${MONTHS[m - 1].toLowerCase()}`;
    } else rows.push({ from: m, to: m, label: MONTHS[m - 1], fish });
  }
  return rows;
}
