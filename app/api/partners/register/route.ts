/**
 * POST /api/partners/register — снят 01.12.2026 (#3958, шаг 1, второй PR;
 * решение в #3957: «мёртвые входы отвечают 410 и пишут каждый вызов в журнал
 * без ПД; удаление — отдельным маленьким PR, если за 14 дней на проде не было
 * ни одного вызова»).
 *
 * Интерфейс этот вход не звал. Это была регистрация партнёра юридической
 * формой: ИНН, юридический адрес, БИК и расчётный счёт сразу, своя запись
 * `users` и `partners` в одной транзакции и свой JWT. Регистрация партнёра
 * идёт одной дверью — `POST /api/auth/register` со страницы `/operators/join`;
 * реквизиты оператор вносит в кабинете, когда они нужны.
 *
 * 410, а не удаление файла: 404 неотличим от опечатки в пути. Вызов
 * считается в `retired_route_hits` (`lib/http/retired-route.ts`).
 *
 * Считается только вызов с входом. Гостя Edge останавливает раньше — 401,
 * как и до снятия: реестр публичных адресов (`lib/auth/public-api-routes.ts`,
 * зона §7) пускает анонима под `/api/partners` только с GET. Значит, для
 * гостя эта регистрация не работала и прежде; открыть адрес гостю ради
 * счёта — правка зоны, только по слову владельца.
 */
import { retiredRouteResponse } from '@/lib/http/retired-route';

export const dynamic = 'force-dynamic';

export const PARTNERS_REGISTER_RETIRED_TEXT =
  'Этот адрес регистрации снят. Зарегистрируйтесь на странице /operators/join.';

export async function POST() {
  return retiredRouteResponse('/api/partners/register', PARTNERS_REGISTER_RETIRED_TEXT);
}
