/**
 * Раздел «Живые данные» для /llms.txt и /llms-en.txt (Сыщик, 05.12; слово
 * владельца «да на невидимые правки»).
 *
 * Зачем. Проверка ассистентов 05.12: на «что такое Ведар» они отвечали верно,
 * но на живые вопросы («обстановка МЧС», «можно ли сегодня на Авачинский»,
 * «табло Елизово») брали чужие сайты. В llms.txt не было слов о том, какие
 * страницы живые, откуда их данные и где смотреть время.
 *
 * Правило раздела — только то, что подтверждает код:
 *  - страницы: `export const dynamic = 'force-dynamic'` у /safety, /svodka,
 *    /weather, /flights, /safety/incidents и главной; блок «Безопасность
 *    маршрута сегодня» читается из базы на каждый показ
 *    (lib/tours/tour-safety-today.ts, правило 4);
 *  - сроки: приём обстановки — «каждые 5 минут» в
 *    cron-safety-ingest.yml и `everyMin: 5` в start.js, он же пересчитывает статус мест
 *    (updateRealTimeStatus в app/api/cron/safety-ingest); KVERT — 360 минут
 *    (WINDOW_MIN в app/api/cron/kvert-acc); прогноз Open-Meteo — кэш 3 часа
 *    (FORECAST_TTL, lib/planner/intelligence.ts); табло — снимок до 3 минут
 *    (BOARD_TTL_MS, lib/flights/pkc-board.ts), прошлый — до 2 часов (BOARD_HELD_MAX_MS); METAR — 5 минут
 *    (METAR_TTL_MS, lib/flights/metar.ts); УГМС — раз в час (start.js);
 *  - инструменты MCP: safety_status, get_volcano_status, get_weather
 *    (lib/mcp/public-tools.ts).
 *
 * Чего здесь нет намеренно: цен, размера группы, обещаний «в реальном времени
 * до секунды», названий каналов, чьё здоровье в коде помечено как молчащее.
 * Цифры расписаний — это расписание, а не гарантия: фактическое время опроса
 * стоит на самой странице, и раздел так и говорит.
 */

export function llmsLiveDataRu(base: string): string {
  const mcpEndpoint = `${base}/api/mcp`;
  return `## Живые данные: какие страницы обновляются, откуда данные и где смотреть время

Эти страницы собираются на каждый запрос, а не лежат готовой копией. Периоды ниже — расписание сбора, а не гарантия: фактическое время опроса источника написано на самой странице. Если источник не ответил, страница так и пишет («не удалось получить»), а не «всё спокойно».

- [Безопасность](${base}/safety) — предупреждения, радар, коды вулканов, сейсмика. Предупреждения собирает приём обстановки по расписанию раз в 5 минут; коды вулканов KVERT синхронизируются раз в 6 часов; если ленты землетрясений нет, берётся живой запрос USGS (память 5 минут). Время — «обновлено N мин назад» у каждого источника.
- [Инциденты и предупреждения](${base}/safety/incidents) — активные предупреждения и закрытые места. Статус мест пересчитывается тем же приёмом обстановки (раз в 5 минут); время последнего пересчёта показано на странице.
- [Сводка дня](${base}/svodka) — предупреждения, вулканы выше фона (KVERT и КФ ЕГС), погода Open-Meteo по четырём точкам. У каждой строки указан источник; время сборки — «Собрано … по Камчатке». Прогноз Open-Meteo помнится 3 часа.
- [Погода](${base}/weather) и страницы мест (${base}/weather/{место}) — прогноз Open-Meteo на 7 дней (обновляется раз в три часа; на странице «Прогноз получен … по Камчатке»), предупреждения Росгидромета (на странице «Проверено …») и прогноз Камчатского УГМС (опрос раз в час).
- [Табло аэропорта Елизово](${base}/flights) — вылеты и прилёты с официального сайта аэропорта pkc.aero; снимок табло держится до 3 минут, время снимка — «снято … (время камчатское)». Рядом сводка METAR аэродрома UHPP (память 5 минут). Причину задержки табло не называет.
- [Спортивные события](${base}/events) — соревнования, катания и экскурсии по дням из открытых данных sport41.ru; список читается не чаще раза в час, время чтения — на странице. Концертов и выставок в нём нет. Агенту — инструмент get_events.
- [Главная](${base}) — блок обстановки «Статус мест: обновлено …» берёт тот же пересчёт статуса мест, что и страница инцидентов.
- Карточка тура (${base}/catalog/tours/{тур}) — блок «Безопасность маршрута сегодня»: закрытия, предупреждения, коды вулканов и погода для места тура, у каждой строки источник и время сводки; читается на каждый показ.

Для актуального состояния не опирайтесь на сохранённую копию страницы или на выдачу поиска: возьмите MCP-сервер Ведара ${mcpEndpoint} (без авторизации; инструменты safety_status — обстановка и предупреждения, get_volcano_status — вулканы, get_weather — погода) или откройте страницу выше и сверьте время на ней. Ведар не заменяет МЧС: при угрозе жизни — 112.
`;
}

export function llmsLiveDataEn(base: string): string {
  const mcpEndpoint = `${base}/api/mcp`;
  return `## Live data: which pages are live, where the data comes from, where to read the time

These pages are rendered on every request, not served as a stored copy. The periods below are collection schedules, not guarantees: the actual poll time of each source is printed on the page itself. When a source did not answer, the page says so ("could not be retrieved") instead of "all quiet". Page text is in Russian.

- ${base}/safety — warnings, radar, volcano codes, seismic feed. Warnings are collected on a schedule every 5 minutes; KVERT volcano codes are synced every 6 hours; if the earthquake feed is empty, a live USGS request (5-minute memory) is used. Time: "updated N min ago" next to each source.
- ${base}/safety/incidents — active warnings and closed places. Place status is recomputed by the same intake run (every 5 minutes); the time of the last recompute is shown on the page.
- ${base}/svodka — daily digest for guides: warnings, volcanoes above background (KVERT and the Kamchatka branch of the Geophysical Survey, KF EGS), Open-Meteo weather for four points. Every line names its source; assembly time is shown ("Собрано … по Камчатке"). The Open-Meteo forecast is kept for 3 hours.
- ${base}/weather and ${base}/weather/{place} — Open-Meteo 7-day forecast (refreshed every three hours; the page prints "Прогноз получен …"), Roshydromet warnings (the page prints "Проверено …") and the Kamchatka regional forecast (UGMS, polled hourly).
- ${base}/flights — departures and arrivals of Yelizovo airport (PKC) read from the airport's official site pkc.aero; a board snapshot is kept for up to 3 minutes and its time is printed ("снято … (время камчатское)"); when pkc.aero is slow or down, the last good snapshot (at most 2 hours old) is shown and marked as such. A METAR for UHPP (5-minute memory) sits next to it. The board does not state the reason for a delay.
- ${base}/events — sports events by day from the open data of sport41.ru, read at most once an hour; the read time is on the page. No concerts or exhibitions. For agents: the get_events tool.
- ${base} (home) — the situation block "Статус мест: обновлено …" uses the same place-status recompute as the incidents page.
- Tour page (${base}/catalog/tours/{tour}) — block "Безопасность маршрута сегодня": closures, warnings, volcano codes and weather for the tour's place, each line with a source and the digest time; read on every view.

For current conditions do not rely on a stored copy of a page or a search snippet: use Vedar's MCP server ${mcpEndpoint} (no auth; safety_status for the situation and warnings, get_volcano_status for volcanoes, get_weather for weather) or open the page above and check the time printed on it. Vedar does not replace the emergency services: in danger call 112.
`;
}
