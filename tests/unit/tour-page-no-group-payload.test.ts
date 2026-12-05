/**
 * Размер группы на странице тура: в браузер не идёт вовсе (слово владельца
 * 04.12, страница тура; условие Сыщика; #3954).
 *
 * Судим поведением: функция, через которую страница отдаёт запись клиентской
 * карточке, не оставляет в ней полей группы — ни на верхнем уровне, ни в
 * сериализации (а RSC-пейлоад строится из пропсов именно так). Что клиентская
 * карточка с остатком записи группу не называет, судит рендер
 * (tests/unit/tour-group-unlimited.test.tsx). Проба живой страницы — после
 * выкладки.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GROUP_SIZE_FIELDS, withoutGroupSize } from '@/lib/tours/client-tour';

const TOUR = {
  id: 62, title: 'Тур', base_price: '15000', max_participants: 12, min_participants: 2,
  group_size_unlimited: true, group_size_max: 9, operator_name: 'Оператор', photos: ['/a.jpg'],
};

describe('запись тура для клиентской карточки', () => {
  it('поля группы вырезаны, остальное нетронуто, исходная запись не изменена', () => {
    const out = withoutGroupSize(TOUR) as Record<string, unknown>;
    for (const f of GROUP_SIZE_FIELDS) expect(f in out, f).toBe(false);
    expect(out).toMatchObject({ id: 62, title: 'Тур', base_price: '15000', operator_name: 'Оператор', photos: ['/a.jpg'] });
    expect(TOUR.max_participants).toBe(12);
  });

  it('в сериализации (так строится RSC-пейлоад) нет ни имён полей группы, ни их значений', () => {
    const json = JSON.stringify(withoutGroupSize(TOUR));
    expect(json).not.toMatch(/max_participants|min_participants|group_size/);
  });

  it('набор полей покрывает все колонки группы записи тура', () => {
    expect([...GROUP_SIZE_FIELDS]).toEqual(expect.arrayContaining(['max_participants', 'min_participants', 'group_size_unlimited']));
  });

  it('страница отдаёт клиенту результат функции, а не запись целиком', () => {
    const page = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf8');
    expect(page).toContain('withoutGroupSize(tour)');
    expect(page).toContain('tour={clientTour}');
    expect(page).not.toContain('tour={tour}');
  });
});
