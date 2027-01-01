# PR-студия: API агента

Админские роуты `/api/admin/pr-studio/*` по-прежнему требуют сессию администратора.
Агент без браузера ходит на отдельные адреса с `Authorization: Bearer <CRON_SECRET>`
(то же сравнение постоянным временем, что у кронов). Без секрета и с неверным — 401.

Путь `/api/agent/…` не используется: там кабинет турагента с JWT.

## Список

```
curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  "https://vedarai.ru/api/admin/pr-studio/agent/publications?date1=2026-12-01&date2=2026-12-26&platform=habr"
```

## Запись

Идемпотентно по URL публикации. Повтор заполняет пустые поля и не затирает ручные правки
(то же правило снимка `import_snapshot`, что у загрузки списка). Ничего не удаляет.
Площадка и UTM нормализуются тем же кодом, что разбор `publications-list.md`.

```
curl -sS -X POST -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"publications":[{"date":"2026-12-26","platform":"Хабр","title":"Текст","url":"https://habr.com/ru/articles/1/","utm_source":"habr","utm_campaign":"zima","target_url":"https://vedarai.ru/tours","status":"published"}]}' \
  https://vedarai.ru/api/admin/pr-studio/agent/publications
```

Тело — до 64 КБ, записей за запрос — до 50.

## Аналитика

То же, что вкладка «Аналитика»: визиты с UTM, привязка к публикациям, визиты без меток
по внешнему рефереру, итоги по площадкам и дням. Только агрегаты.

```
curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  "https://vedarai.ru/api/admin/pr-studio/agent/analytics?date1=2026-12-01&date2=2026-12-26"
```
