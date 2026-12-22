#!/usr/bin/env bash
#
# Записать итог прогона prod-check в постоянную issue «Журнал прогонов
# prod-check» — комментарием на каждый прогон.
#
# Повод (22.12): итоги прогонов жили в голове сессии и в логе Actions, который
# снаружи неудобно читать. В .github/triggers/prod-check.json четыре записи
# «итог у другой сессии, сюда не перенесён» (212, 213, 216, …), а номер 216 в
# один день заняли две сессии. Здесь номер даёт GitHub (run_number), а тело
# ответа ложится туда, где его найдёт любой читатель — и человек, и сессия.
#
# Вход: $1 — файл отчёта, который собрал шаг «Check URLs» (секции «### URL»
# с кодом, числом байт и телом). Нет файла — пишется строка об этом: прогон,
# упавший до первого адреса, тоже прогон (§4.0).
# Окружение: GITHUB_REPOSITORY, GITHUB_RUN_NUMBER, GITHUB_RUN_ID,
# GITHUB_SERVER_URL, GITHUB_SHA, GITHUB_EVENT_NAME, GH_TOKEN;
# TRIGGER_FILE — путь к триггеру (по умолчанию .github/triggers/prod-check.json).
#
# Репозиторий публичный: комментарий виден всем, как и сводка прогона в
# Actions, куда тот же текст ложился и раньше. В отчёт попадает только то,
# что отдают роуты /api/cron/* — переписи без персональных данных by
# construction (pd-guard). Адрес с данными туриста в триггер не ставить.
#
# Сторож: tests/unit/prod-check-records-result.test.ts (исполняет скрипт с
# подставным gh).

set -euo pipefail

REPORT="${1:-/tmp/report.md}"
TITLE="Журнал прогонов prod-check"
TRIGGER_FILE="${TRIGGER_FILE:-.github/triggers/prod-check.json}"
# Комментарий GitHub — до 65536 знаков; оставляем запас на шапку.
MAX_BYTES=60000

RUN_LABEL="ручной запуск"
NOTE=""
if [ "${GITHUB_EVENT_NAME:-}" = "push" ] && [ -f "$TRIGGER_FILE" ]; then
  RUN_LABEL="триггер run $(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("run",""))' "$TRIGGER_FILE")"
  NOTE=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("note",""))' "$TRIGGER_FILE")
fi

BODY=$(mktemp)
{
  echo "## Прогон ${GITHUB_RUN_NUMBER:-?} · ${RUN_LABEL}"
  echo
  echo "Коммит \`${GITHUB_SHA:0:7}\`, событие ${GITHUB_EVENT_NAME:-?}, [лог прогона](${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID:-0})."
  if [ -n "$NOTE" ]; then
    echo
    echo "$NOTE"
  fi
  echo
  if [ -s "$REPORT" ]; then
    SIZE=$(wc -c < "$REPORT")
    if [ "$SIZE" -le "$MAX_BYTES" ]; then
      cat "$REPORT"
    else
      head -c "$MAX_BYTES" "$REPORT"
      echo
      echo
      echo "…ОБРЕЗАНО: показано $MAX_BYTES из $SIZE байт (потолок комментария); целиком — в логе прогона."
    fi
  else
    echo "Отчёта нет: шаг проверки адресов не дошёл до первого ответа. Это отказ прогона, а не «все адреса молчат»."
  fi
} > "$BODY"

# Постоянная issue — одна, по метке и точному заголовку; нет — заводится.
# Список, а не поиск: индекс поиска отстаёт и мог бы не увидеть свежую issue.
# Отказ запроса роняет шаг: «не смог прочитать» — не «issue нет», иначе журнал
# разошёлся бы по двум issue (§4.0). Из двух одноимённых берётся старшая.
NUM=$(gh api "repos/${GITHUB_REPOSITORY}/issues?state=open&labels=monitoring&sort=created&direction=asc&per_page=100" \
  --jq "[.[] | select(.title == \"${TITLE}\" and .pull_request == null) | .number][0] // empty")
if [ -z "$NUM" ]; then
  NUM=$(gh api "repos/${GITHUB_REPOSITORY}/issues" \
    -f title="$TITLE" \
    -f body="Сюда workflow «Diag — проверка URL на проде» пишет итог каждого прогона: номер прогона GitHub, триггер, коммит и тела ответов. Issue держится открытой намеренно; закрытая будет заведена заново при следующем прогоне." \
    -f 'labels[]=monitoring' --jq '.number')
  echo "Заведена issue #$NUM «$TITLE»"
fi

URL=$(gh api "repos/${GITHUB_REPOSITORY}/issues/${NUM}/comments" -F body=@"$BODY" --jq '.html_url')
echo "Итог записан: $URL"
