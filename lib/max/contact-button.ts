/**
 * Чистые помощники для кнопки «Отправить контакт» (request_contact) и разбора
 * VCF-контакта в боте Кузьмича MAX (P2).
 */
import { CONTACT_REQUEST_LABEL } from '@/lib/kuzmich/quick-replies';

export type MaxQuickButton =
  | { type: 'request_contact'; text: string }
  | { type: 'message'; text: string };

/**
 * Превращает быстрые кнопки шага заявки в кнопки inline_keyboard MAX:
 * кнопка запроса телефона становится нативной request_contact,
 * остальные отправляют свой текст как обычное сообщение.
 */
export function buildMaxQuickReplyButtons(quick: readonly (readonly string[])[]): MaxQuickButton[][] {
  return quick.map((row) =>
    row.map((label): MaxQuickButton =>
      label === CONTACT_REQUEST_LABEL
        ? { type: 'request_contact', text: label }
        : { type: 'message', text: label },
    ),
  );
}

/**
 * Разбор телефона из VCF-строки контакта MAX.
 * Поддерживает TEL:+7..., TEL;TYPE=CELL:+7..., TEL;VALUE=uri:tel:+7...,
 * переносы CRLF и пробелы внутри номера.
 */
export function parsePhoneFromVcf(vcf: string): string | null {
  if (!vcf) return null;
  const match = vcf.match(/^TEL[^:]*:([^\r\n]+)$/m);
  if (!match) return null;
  const cleaned = match[1].trim().replace(/^tel:/i, '').replace(/\s+/g, '');
  return cleaned.length > 0 ? cleaned : null;
}
