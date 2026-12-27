import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { BESIDE_PHOTO_HEIGHT, splitTwoColumns } from '@/lib/places/place-columns';

/** Блок карточки с прикидкой высоты (lib/places/place-columns). Сам ничего не рисует. */
export function PlaceColumnItem({ children }: { height: number; children: ReactNode }) {
  return <>{children}</>;
}

/** Хвост карточки: вопросы, отзывы, источник. Последний ребёнок PlaceColumns. */
export function PlaceColumnTail({ children }: { children: ReactNode }) {
  return <div data-place-col="tail" className="min-w-0 lg:[grid-area:3/2/4/3] xl:[grid-area:2/3/3/4]">{children}</div>;
}

/** Место первого экрана в сетке <main>: с xl — две трети ширины. */
export const PLACE_FIRST_AREA = 'lg:[grid-area:1/1/2/2] xl:[grid-area:1/1/2/3]';

/** Сетка <main>: до lg — одна лента, с lg — два столбца, с xl — три. */
export const PLACE_GRID =
  'lg:grid lg:grid-cols-2 lg:grid-rows-[auto_auto_1fr] lg:items-start xl:grid-cols-3 xl:grid-rows-[auto_auto]';

/**
 * Разделы карточки в сетке <main>. Порядок в HTML — порядок чтения на телефоне:
 * рядом со снимком, левый столбец, средний, хвост (вопросы, отзывы, источник).
 * `besideMax` — сколько первых блоков вправе встать рядом со снимком.
 */
export function PlaceColumns({ besideMax, children }: { besideMax: 1 | 2; children: ReactNode }) {
  const all = Children.toArray(children);
  const items = all.filter(
    (c): c is ReactElement<{ height: number }> => isValidElement(c) && c.type === PlaceColumnItem,
  );
  // Всё, что не блок с высотой, — хвост: молча не теряется ничего.
  const tail = all.filter((c) => !(isValidElement(c) && c.type === PlaceColumnItem));
  const h = (list: typeof items) => list.map((i) => i.props.height);
  const pair = h(items.slice(0, 2)).reduce((a, b) => a + b, 0);
  const beside = besideMax === 2 && pair <= BESIDE_PHOTO_HEIGHT ? 2 : 1;
  const rest = items.slice(beside);
  const cut = splitTwoColumns(h(rest));
  return (
    <>
      <div data-place-col="beside" className="min-w-0 lg:[grid-area:1/2/2/3] xl:[grid-area:1/3/2/4]">{items.slice(0, beside)}</div>
      <div data-place-col="left" className="min-w-0 lg:[grid-area:2/1/4/2] xl:[grid-area:2/1/3/2]">{rest.slice(0, cut)}</div>
      <div data-place-col="middle" className="min-w-0 lg:[grid-area:2/2/3/3]">{rest.slice(cut)}</div>
      {tail}
    </>
  );
}
