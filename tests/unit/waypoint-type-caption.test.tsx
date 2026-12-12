/**
 * Подпись типа в «Точках маршрута»: имя, которое уже содержит тип,
 * не дублируется в доступном тексте ссылки («Озеро Озеро Икар»).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import Link from 'next/link';
import {
  locationTypeCaption,
  locationTypeLabel,
  placeNameStartsWithTypeLabel,
} from '@/lib/places/location-types';
import { WaypointTypeCaption } from '@/components/routes/WaypointTypeCaption';

afterEach(cleanup);

function WaypointLink({ type, name, href }: { type?: string | null; name: string; href: string }) {
  return (
    <Link href={href}>
      <WaypointTypeCaption type={type} name={name} />
      <span>{name}</span>
    </Link>
  );
}

describe('placeNameStartsWithTypeLabel', () => {
  it('совпадает по границе слова, без регистра', () => {
    expect(placeNameStartsWithTypeLabel('Озеро Икар', 'Озеро')).toBe(true);
    expect(placeNameStartsWithTypeLabel('озеро Икар', 'Озеро')).toBe(true);
    expect(placeNameStartsWithTypeLabel('Вулкан Козельский', 'Вулкан')).toBe(true);
    expect(placeNameStartsWithTypeLabel('Долина Каньон Опасный', 'Долина')).toBe(true);
    expect(placeNameStartsWithTypeLabel('Озеро', 'Озеро')).toBe(true);
    expect(placeNameStartsWithTypeLabel('Озеро: Икар', 'Озеро')).toBe(true);
  });

  it('не отрезает более длинное слово с тем же началом', () => {
    expect(placeNameStartsWithTypeLabel('Озерки', 'Озеро')).toBe(false);
    expect(placeNameStartsWithTypeLabel('Вулканчик', 'Вулкан')).toBe(false);
    expect(placeNameStartsWithTypeLabel('Горный массив Вачкажец', 'Гора')).toBe(false);
  });
});

describe('locationTypeCaption', () => {
  it('без типа — ничего', () => {
    expect(locationTypeCaption(null, 'Озеро Икар')).toBeNull();
    expect(locationTypeCaption(undefined, 'Озеро Икар')).toBeNull();
    expect(locationTypeCaption('', 'Озеро Икар')).toBeNull();
  });

  it('прячет подпись, если она уже в имени', () => {
    expect(locationTypeCaption('lake', 'Озеро Икар')).toBeNull();
    expect(locationTypeCaption('volcano', 'Вулкан Козельский')).toBeNull();
    expect(locationTypeCaption('valley', 'Долина Каньон Опасный')).toBeNull();
  });

  it('оставляет подпись, если имени её не хватает', () => {
    expect(locationTypeCaption('volcano', 'Козельский')).toBe('Вулкан');
    expect(locationTypeCaption('viewpoint', 'Вид на озеро Икар')).toBe('Смотровая площадка');
    expect(locationTypeCaption('lake', 'Карымовские')).toBe('Озеро');
    expect(locationTypeLabel('volcano')).toBe('Вулкан');
  });
});

describe('WaypointTypeCaption в ссылке (как в «Точках маршрута»)', () => {
  it('«Озеро Икар» не читается как «Озеро Озеро Икар»', () => {
    render(<WaypointLink type="lake" name="Озеро Икар" href="/places/ozero-ikar" />);
    const link = screen.getByRole('link', { name: 'Озеро Икар' });
    expect(link.getAttribute('href')).toBe('/places/ozero-ikar');
    expect(link.textContent).toBe('Озеро Икар');
    expect(screen.queryByText('Озеро', { selector: 'span' })).toBeNull();
  });

  it('«Вулкан Козельский» не удваивается; короткое имя оставляет тип', () => {
    const first = render(<WaypointLink type="volcano" name="Вулкан Козельский" href="/places/kozelskij" />);
    expect(screen.getByRole('link', { name: 'Вулкан Козельский' }).textContent).toBe('Вулкан Козельский');
    first.unmount();
    render(<WaypointLink type="volcano" name="Козельский" href="/places/kozelskij" />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/places/kozelskij');
    expect(link.textContent).toBe('ВулканКозельский');
    expect(screen.getByText('Вулкан')).toBeTruthy();
    expect(screen.getByText('Козельский')).toBeTruthy();
  });

  it('смотровая «Вид на озеро Икар» сохраняет подпись типа', () => {
    render(<WaypointLink type="viewpoint" name="Вид на озеро Икар" href="/places/vid-na-ozero-ikar" />);
    const link = screen.getByRole('link');
    expect(link.textContent).toBe('Смотровая площадкаВид на озеро Икар');
    expect(screen.getByText('Смотровая площадка')).toBeTruthy();
  });

  it('без типа рисуется только имя', () => {
    render(<WaypointLink name="Безымянная точка" href="/places/x" />);
    expect(screen.getByRole('link', { name: 'Безымянная точка' }).textContent).toBe('Безымянная точка');
  });
});
