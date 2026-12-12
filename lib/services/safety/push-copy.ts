/**
 * lib/services/safety/push-copy.ts
 *
 * Текст пуша по типу тревоги.
 *
 * Раньше это была лестница из трёх `?:` внутри крона: цунами, пожар, дорога —
 * и ВСЁ ОСТАЛЬНОЕ уезжало заголовком «Землетрясение M? — Камчатка» с телом
 * «Если у берега — немедленно вверх ≥30 м». То есть предупреждение о вулкане,
 * паводке или метели приходило человеку как землетрясение с командой бежать
 * от воды.
 *
 * Это не опечатка в копирайте. Инструкция в пуше — это действие, которое
 * человек совершит, не открывая приложение. Ошибиться в ней хуже, чем
 * промолчать: в метель «уходите вверх от воды» уводит с маршрута в склон.
 *
 * Отсюда правило, ради которого модуль вообще отдельный: **у неизвестного
 * типа НЕТ инструкции**. Заголовок нейтральный, тело — заголовок самой
 * тревоги, и ни слова о том, что делать. Придуманное действие опаснее
 * отсутствующего, а список типов будет расти (сегодня добавился `weather`) —
 * и каждый новый обязан попадать в безопасную ветку по умолчанию, а не
 * наследовать чужую команду.
 *
 * Чистая функция: тестируется без сети и без БД.
 */

export interface PushCopy {
  title: string;
  body: string;
}

import { alertGuidance } from '@/lib/safety/alert-guidance';
import { decodeAlertText, decodeAlertTextOpt } from '@/lib/safety/alert-text';

/**
 * Обрезка описания до размера, который переживёт уведомление на телефоне.
 *
 * Режется по границе слова с многоточием: срез посреди слова дал 29.10 пуш
 * «…по Камчатскому краю поступала . Уходите вверх» — оборванная фраза и точка
 * за ней читались как текст тревоги, у которого потеряли главное.
 */
function short(text: string | null | undefined, limit = 100): string {
  const t = (text ?? '').trim().replace(/\s+/g, ' ');
  if (t.length <= limit) return t;
  const room = t.slice(0, limit - 1);
  const space = room.lastIndexOf(' ');
  const head = (space > limit / 2 ? room.slice(0, space) : room).replace(/[\s,;:—–-]+$/u, '');
  return `${head}…`;
}

/** «Текст» + «. Действие»: точка не ставится после многоточия и знака конца фразы. */
function sentence(text: string): string {
  return /[.!?…]$/u.test(text) ? text : `${text}.`;
}

/**
 * Заголовок и тело пуша.
 *
 * `magnitude` нужна только землетрясениям; для остальных типов игнорируется.
 */
export function pushCopy(params: {
  alertType: string | null;
  title: string;
  description?: string | null;
  magnitude?: number | null;
}): PushCopy {
  const { alertType } = params;
  const title = decodeAlertText(params.title);
  const type = (alertType ?? '').toLowerCase();
  const detail = short(decodeAlertTextOpt(params.description)) || title;

  switch (type) {
    case 'tsunami_warning':
      return {
        title: 'УГРОЗА ЦУНАМИ — Камчатка',
        body: `${sentence(detail)} Уходите вверх ≥30 м от воды.`,
      };

    case 'earthquake':
      return {
        title: `Землетрясение M${
          params.magnitude != null && Number.isFinite(params.magnitude)
            ? params.magnitude.toFixed(1)
            : '?'
        } — Камчатка`,
        body: `${sentence(title)} Если у берега — немедленно вверх ≥30 м.`,
      };

    case 'volcanic_eruption':
    case 'ash_cloud':
      return {
        title: 'Вулканическая опасность — Камчатка',
        body: `${sentence(title)} Не приближайтесь к вулкану, сверьте маршрут.`,
      };

    // Погода — та самая ветка, которой не было. Команда одна и та же и для
    // циклона с ливнем, и для метели: не выходить и переждать. Разделять по
    // явлению нельзя — в пуше нет места на разбор, а «переждать» верно для
    // обоих.
    case 'weather':
      return {
        title: 'Опасная погода — Камчатка',
        body: `${sentence(title)} Не выходите на маршрут, переждите в укрытии.`,
      };

    case 'flood':
      return {
        title: 'Паводок — Камчатка',
        body: `${sentence(title)} Не пересекайте реки вброд.`,
      };

    case 'fire_danger':
      return {
        title: 'Природный пожар — Камчатка',
        body: `${sentence(title)} Сверьте маршрут — возможны перекрытия и задымление.`,
      };

    case 'road_closure':
      return {
        title: 'Ограничение проезда — Камчатка',
        body: `${sentence(title)} Проверьте подъезд до выезда.`,
      };

    case 'park_closure':
      return {
        title: 'Маршруты парка закрыты — Камчатка',
        body: `${sentence(title)} Не выходите на маршруты парка до отмены.`,
      };

    case 'avalanche':
      return {
        title: 'Лавинная опасность — Камчатка',
        body: `${sentence(title)} Не выходите на склоны и под них.`,
      };

    case 'landslide':
      return {
        title: 'Сход грунта — Камчатка',
        body: `${sentence(title)} Обойдите склон, не вставайте лагерем под ним.`,
      };

    case 'bear':
      // Инструкция — из alert-guidance, не своя: медвежья доктрина у платформы
      // одна (tests/unit/bear-protocol-unified.test.ts), и второй экземпляр
      // разошёлся бы с первой. Берём первый шаг: он про дистанцию, и это
      // единственное, что помещается в пуш и не требует контекста.
      return {
        title: 'Медведи у людей — Камчатка',
        body: `${sentence(title)} ${alertGuidance('bear').steps[0]}`,
      };

    default:
      // Ни слова об инструкции. Мы не знаем, что это за опасность, и
      // придумывать действие человеку в поле не имеем права.
      return {
        title: 'Предупреждение МЧС — Камчатка',
        body: title,
      };
  }
}

/**
 * Пуш «обстановка обновилась» — слой ПОСЛЕ тревоги (issue #1420).
 *
 * До этого у зоны был только вход в тревогу (pushCopy выше, из
 * external_alerts) и полная тишина потом — турист, получивший «Землетрясение
 * M6, уходите вверх», не узнавал, когда можно перестать об этом думать.
 * Отправляется, когда risk_level зоны падает из high/critical на любой более
 * низкий уровень между двумя соседними прогонами danger-analysis
 * (lib/agents/agencies/danger-analyst-agency.ts) — то есть ровно один раз на
 * переход, без отдельного флага «отправлено».
 *
 * Здесь тоже нет инструкции «идите», «возвращайтесь» и т.п. — риск снизился
 * по нашей оценке за 30 минут, а не по факту на месте; решение возвращаться
 * на маршрут не наше.
 */
export function standDownCopy(zoneHumanName: string): PushCopy {
  return {
    title: `Обстановка обновилась — ${zoneHumanName}`,
    body: 'Риск снизился до обычного уровня по нашей оценке. Прежнее предупреждение больше не действует.',
  };
}

/**
 * Типы, для которых у нас есть своя инструкция.
 *
 * Нужен сторожу: классификатор умеет выдавать типы, и каждый новый обязан
 * либо попасть сюда, либо осознанно уйти в нейтральную ветку. Молчаливое
 * наследование чужой команды — то, что этот модуль и лечит.
 */
export const PUSH_TYPES_WITH_INSTRUCTION = [
  'tsunami_warning', 'earthquake', 'volcanic_eruption', 'ash_cloud',
  'weather', 'flood', 'fire_danger', 'road_closure', 'avalanche', 'landslide',
  'bear', 'park_closure',
] as const;
