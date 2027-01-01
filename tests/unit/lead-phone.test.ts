/**
 * Контакт в форме заявки (14.12): телефон после нормализации или ник Telegram.
 * Судится вызовом правила и вызовом двери POST /api/leads (422 и отсутствие
 * записи на мусоре; нормализованный номер — в запись).
 */
import { describe, it, expect } from 'vitest';
import { leadContact, leadPhone, leadPhoneProblem, telegramHandle, LEAD_PHONE_INVALID, LEAD_PHONE_OR_TG_INVALID } from '@/lib/leads/lead-phone';

describe('leadPhone', () => {
  it.each([
    ['+7 914 202-74-06', '+79142027406'],
    ['8 (914) 202-74-06', '+79142027406'],
    ['89142027406', '+79142027406'],
    ['9142027406', '+79142027406'],
    ['+7 701 123 45 67', '+77011234567'],
    ['+1 415 555 0134', '+14155550134'],
    ['+86 138 0013 8000', '+8613800138000'],
  ])('%s → %s', (raw, e164) => {
    expect(leadPhone(raw)).toBe(e164);
  });

  it.each([
    '0000000', '00000000000', '+7 000 000-00-00', '+71234567890', '+72345678901', '1111111111', '+5555555555',
    // Недописанный или лишний знак в российском номере (01.01): прежде уходил продавцу.
    '+7 900 123 45 6', '8 900 123 45 6', '+7 900 123 45 678', '8 900 123 45 678', '8 383 123 45 678',
    '1234567', 'позвоню сам', 'звоните 89142027406 вечером', '+7 914', '', '   ',
  ])('мусор «%s» — null', (raw) => {
    expect(leadPhone(raw)).toBeNull();
  });
});

describe('telegramHandle и leadContact', () => {
  it('ник и ссылка t.me — @username', () => {
    expect(telegramHandle('@ivan_kam')).toBe('@ivan_kam');
    expect(telegramHandle('https://t.me/ivan_kam')).toBe('@ivan_kam');
    expect(telegramHandle('t.me/ivan_kam')).toBe('@ivan_kam');
  });
  it('короткий, с кириллицей, с цифры, без @ — нет', () => {
    for (const v of ['@abc', '@иван_кам', '@1ivan', 'ivan_kam', '@ivan kam', '@' + 'a'.repeat(30)]) expect(telegramHandle(v), v).toBeNull();
    expect(telegramHandle('@abcde')).toBe('@abcde');
    expect(telegramHandle('@' + 'a'.repeat(29))?.length).toBe(30);
  });
  it('leadContact: телефон или ник', () => {
    expect(leadContact('8 914 202 74 06')).toBe('+79142027406');
    expect(leadContact('@ivan_kam')).toBe('@ivan_kam');
    expect(leadContact('0000000')).toBeNull();
  });
});

describe('leadPhoneProblem — то же правило в формах', () => {
  it('обычная форма ник не принимает, главная — принимает', () => {
    expect(leadPhoneProblem('@ivan_kam')).toBe(LEAD_PHONE_INVALID);
    expect(leadPhoneProblem('@ivan_kam', { telegram: true })).toBeNull();
    expect(leadPhoneProblem('0000000', { telegram: true })).toBe(LEAD_PHONE_OR_TG_INVALID);
    expect(leadPhoneProblem('+7 914 202-74-06')).toBeNull();
  });
});
