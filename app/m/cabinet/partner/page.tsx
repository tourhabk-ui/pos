import { redirect } from 'next/navigation';

/**
 * 12 Партнёр: прежний адрес дверей. P1b развёл жильё и перевозчика по своим
 * экранам; старые ссылки на /m/cabinet/partner ведут в выбор кабинета.
 */
export default function MiniAppPartnerScreenPage() {
  redirect('/m/cabinet');
}
