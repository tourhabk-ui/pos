/**
 * Окно брони догружает форму по нажатию (30.12). Связь пропала — человек видит
 * слова и ссылку на тур, а не экран ошибки вместо всей страницы.
 */
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import TourPaymentModal from '@/components/booking/TourPaymentModal';

vi.mock('@/components/marketplace/BookingFormClient', () => { throw new Error('ChunkLoadError'); });

it('форма не загрузилась — сказано словами, есть ссылка на тур, окно закрывается', async () => {
  const onClose = vi.fn();
  render(<TourPaymentModal open onClose={onClose} tourId={77} tourName="Бухты" operatorName="Компания"
    priceBase={9000} maxGroupSize={6} nextDeparture={null} />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/Форма не загрузилась/);
  expect(screen.getByRole('link', { name: 'откройте карточку тура' }).getAttribute('href')).toBe('/catalog/tours/77');
  screen.getByRole('button', { name: 'Закрыть' }).click();
  expect(onClose).toHaveBeenCalled();
});
