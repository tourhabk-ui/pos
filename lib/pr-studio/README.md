# PR-студия: API агента

Админские роуты `/api/admin/pr-studio/*` по-прежнему требуют сессию администратора.
Агент без браузера ходит на отдельные адреса с `Authorization: Bearer <CRON_SECRET>`
(секрет только из окружения, сравнение timingSafeEqual по SHA-256). Без секрета и с неверным — 401.

Путь `/api/agent/…` не используется: там кабинет турагента с JWT.

## Список

```
curl -sS -H "Authorization: Bearer <CRON_SECRET>" \
  "https://vedarai.ru/api/admin/pr-studio/agent/publications?date1=2026-12-01&date2=2026-12-26&platform=habr&limit=100&offset=0"
```

`limit` — от 1 до 500, без него 500; `offset` — сколько записей пропустить. В ответе
`truncated` (есть ещё записи) и `next_offset` (с чего просить дальше; `null` — страница
последняя).

## Запись

Идемпотентно по URL публикации. Повтор заполняет пустые поля и не затирает ручные правки
(снимок `import_snapshot`). Пропущенное в JSON поле записанное не стирает. Ничего не удаляет.
Площадка и UTM нормализуются тем же кодом, что разбор `publications-list.md`.

Дату старой записи можно дописать тем же запросом: `url`, `platform` и `date`. Пустая дата
заполнится, записанная не изменится. Если дату не прислать, она берётся из адреса — только
у постов X и страниц WordPress, где адрес её называет.

```
curl -sS -X POST -H "Authorization: Bearer <CRON_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"publications":[{"date":"2026-12-26","platform":"Хабр","title":"Текст","url":"https://habr.com/ru/articles/1/","utm_source":"habr","utm_campaign":"zima","target_url":"https://vedarai.ru/tours","status":"published"}]}' \
  https://vedarai.ru/api/admin/pr-studio/agent/publications
```

Тело — до 64 КБ, записей за запрос — до 50.

## Аналитика

То же, что вкладка «Аналитика»: визиты с UTM, привязка к публикациям, визиты без меток
по внешнему рефереру, итоги по площадкам и дням. Только агрегаты.

```
curl -sS -H "Authorization: Bearer <CRON_SECRET>" \
  "https://vedarai.ru/api/admin/pr-studio/agent/analytics?date1=2026-12-01&date2=2026-12-26"
```
