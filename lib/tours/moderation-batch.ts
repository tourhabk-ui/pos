/**
 * Пакетное одобрение новых туров одной компании (#3959): предел пакета и
 * слова отказа по каждому туру. Дверь — app/api/admin/moderation/tour-edits/batch.
 */
import type { TourGap } from '@/lib/tours/moderation-gate';

/**
 * Исходы решения, при которых тур из пакета не опубликован. Свой тип, а не
 * импорт из решения: решение по правке подключают только двери администратора.
 */
export type BatchRefusal =
  | { outcome: 'blocked'; blockers: TourGap[] }
  | { outcome: 'changed' | 'bad_photo' | 'place_gone' | 'already' | 'not_found' | 'not_in_batch' | 'db_error' };

/** Больше туров одним нажатием не берём: каждый — своя транзакция. */
export const BATCH_MAX = 30;

/** Почему тур из пакета не опубликован — словами для администратора. */
export function batchRefusalWords(d: BatchRefusal): string {
  switch (d.outcome) {
    case 'blocked': return `не опубликован. ${d.blockers.map((b) => b.label).join(' ')}`;
    case 'changed': return 'владелец изменил правку, пока карточка была открыта — проверьте её отдельно';
    case 'bad_photo': return 'в правке адрес снимка, который снимком не является — верните правку владельцу';
    case 'place_gone': return 'главное место или маршрут из правки скрыты или слиты — верните правку владельцу';
    case 'already': return 'решение по этой правке уже записано';
    case 'not_found': return 'правка не найдена или тур удалён';
    case 'not_in_batch': return 'не новый тур этой компании — решите его отдельно';
    case 'db_error': return 'не смог записать решение, тур не изменён';
  }
}
