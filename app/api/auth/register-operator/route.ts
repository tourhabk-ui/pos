/**
 * POST /api/auth/register-operator — снят 01.12.2026 (#3958, шаг 1, второй PR;
 * решение в #3957: «мёртвые входы отвечают 410 и пишут каждый вызов в журнал
 * без ПД; удаление — отдельным маленьким PR, если за 14 дней на проде не было
 * ни одного вызова»).
 *
 * Интерфейс этот вход не звал: регистрация партнёра идёт одной дверью —
 * `POST /api/auth/register` со страницы `/operators/join`, а заявка уходит
 * «на проверку» концом онбординга (`app/api/hub/operator/profile`,
 * `lib/operators/application.ts`), и администратору приходит одно сообщение
 * без контактов. Здесь же жили своя запись `partners` сразу в `pending`, своя
 * строка журнала заявок и сообщение администратору с телефоном и почтой
 * человека через свой `fetch` к Telegram с пустым `catch`. Две логики одного
 * дела расходились: правку одной легко не донести до другой.
 *
 * 410, а не удаление файла: 404 неотличим от опечатки в пути. Вызов
 * считается в `retired_route_hits` (`lib/http/retired-route.ts`).
 */
import { retiredRouteResponse } from '@/lib/http/retired-route';

export const dynamic = 'force-dynamic';

export const REGISTER_OPERATOR_RETIRED_TEXT =
  'Этот адрес регистрации снят. Зарегистрируйтесь на странице /operators/join.';

export async function POST() {
  return retiredRouteResponse('/api/auth/register-operator', REGISTER_OPERATOR_RETIRED_TEXT);
}
