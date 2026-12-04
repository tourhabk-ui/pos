#!/usr/bin/env bash
# Тревога о красной проверке по расписанию (слово владельца 04.12, перепись
# автоматов).
#
# Повод. Четыре проверки идут по расписанию, а их итог остаётся в журнале
# прогона: «Периметр с улицы», токен-гейт дизайна, проверка пакетов карты и
# проверка скиллов агентов. Месяц они были зелёными; покраснела бы одна — не
# узнал бы никто. Этот скрипт зовёт workflow scheduled-check-red.yml после
# каждого завершённого прогона такой проверки.
#
# Что делает:
#   красный исход (failure, timed_out, startup_failure) — открывает issue
#     «Проверка по расписанию красная: <имя>» и пишет владельцу в Telegram;
#     issue уже открыта — дописывает в неё, второй раз в Telegram не пишет;
#   зелёный исход (success) — закрывает открытую issue и пишет «снова зелёная»;
#   любой другой исход (cancelled, skipped, пусто) — «не смогли проверить»:
#     issue не открывается и не закрывается (§4.0: третий исход не равен ни
#     первому, ни второму), о нём сказано в журнале.
#
# Зачем скрипт, а не шаг в workflow: его логика исполняется в CI с
# подменёнными gh и curl (tests/unit/scheduled-check-red.test.ts).
#
# Переменные: CHECK_NAME, CONCLUSION, RUN_URL, GITHUB_REPOSITORY — обязательны;
# TELEGRAM_BOT_TOKEN и TELEGRAM_OWNER_ID — по желанию (без них тревога только
# через issue); GH и CURL — подмена в тестах. На раннере нужен jq.
set -euo pipefail

GH="${GH:-gh}"
CURL="${CURL:-curl}"

: "${CHECK_NAME:?CHECK_NAME не задан}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY не задан}"
CONCLUSION="${CONCLUSION:-}"
RUN_URL="${RUN_URL:-}"

TITLE="Проверка по расписанию красная: $CHECK_NAME"
NOW=$(date -u +%Y-%m-%dT%H:%MZ)

# Номер СВОЕЙ открытой тревоги: заголовок совпал точно И задачу открыл этот же
# автомат (github-actions[bot]). Репозиторий публичный: задачу с нужным
# заголовком может заранее открыть кто угодно, и тогда красный исход ушёл бы
# записью в чужую задачу, без сообщения владельцу (ревью безопасности #4124).
# Чужая задача с тем же заголовком поэтому не считается — открывается своя.
# Список читается целиком: поиск GitHub по словам нестрог. В ответе этого
# адреса есть и PR — они отсеиваются.
BOT_LOGIN='github-actions[bot]'
open_issue() {
  "$GH" api --paginate "repos/$GITHUB_REPOSITORY/issues?state=open&per_page=100" \
    | jq -rs --arg t "$TITLE" --arg bot "$BOT_LOGIN" \
        '[.[][] | select(.pull_request == null and .title == $t and .user.login == $bot) | .number] | first // empty'
}

telegram() {
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_OWNER_ID:-}" ]; then
    "$CURL" -s -o /dev/null --max-time 20 -X POST \
      --data-urlencode "chat_id=$TELEGRAM_OWNER_ID" --data-urlencode "text=$1" \
      "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" \
      || echo "::warning::Telegram не ответил — тревога только через issue."
  else
    echo "::warning::Нет TELEGRAM_BOT_TOKEN или TELEGRAM_OWNER_ID в секретах — тревога только через issue."
  fi
}

case "$CONCLUSION" in
  failure|timed_out|startup_failure)
    N=$(open_issue)
    if [ -z "$N" ]; then
      BODY=$(printf 'Проверка по расписанию «%s» закончилась исходом `%s` (%s UTC).\n\nПрогон: %s\n\nСвоего читателя у этой проверки нет: её итог остаётся в журнале прогона, поэтому о красном исходе говорит эта задача. Она закроется сама после следующего зелёного прогона по расписанию.' \
        "$CHECK_NAME" "$CONCLUSION" "$NOW" "$RUN_URL")
      "$GH" issue create --repo "$GITHUB_REPOSITORY" --title "$TITLE" --body "$BODY"
      telegram "Проверка по расписанию красная: $CHECK_NAME ($CONCLUSION, $NOW UTC) $RUN_URL"
    else
      "$GH" issue comment "$N" --repo "$GITHUB_REPOSITORY" \
        --body "Всё ещё красная: исход \`$CONCLUSION\`, $NOW UTC — $RUN_URL"
      echo "Тревога уже открыта (#$N) — дописано, в Telegram повторно не пишем."
    fi
    ;;
  success)
    N=$(open_issue)
    if [ -n "$N" ]; then
      "$GH" issue close "$N" --repo "$GITHUB_REPOSITORY" --reason completed \
        --comment "Снова зелёная: $NOW UTC — $RUN_URL"
      telegram "Проверка по расписанию снова зелёная: $CHECK_NAME ($NOW UTC)"
    else
      echo "Проверка «$CHECK_NAME» зелёная, открытой тревоги нет."
    fi
    ;;
  *)
    echo "::notice::Проверка «$CHECK_NAME»: исход «${CONCLUSION:-пусто}» — не красный и не зелёный. Тревога не открыта и не закрыта."
    ;;
esac
