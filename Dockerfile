# syntax=docker/dockerfile:1
#
# Node 22, а не 20 — версия обязана совпадать с той, на которой мы проверяем.
# 04.08: CI и разработка шли на 22, образ собирался на 20, и расхождение никто
# не видел, пока dependabot не поднял jsdom 29 → 30. Тот притащил undici 8,
# который зовёт `webidl.util.markAsUncloneable` — на Node 20 такой функции нет.
# `next build` падал на сборе данных страниц (/api/cron/import-routes тянет
# jsdom через lib/agents/*-importer), и КАЖДЫЙ деплой пяти подряд смерженных PR
# заканчивался ошибкой. Проверка «локально зелено» была честной и бесполезной:
# она гонялась на другом рантайме, чем прод.
# Версию держит сторож tests/unit/node-version-parity.test.ts.
FROM node:22-alpine AS base

# ── 1. Dependencies ─────────────────────────────────────────────
FROM base AS deps
# Устойчивость к недоступности dl-cdn.alpinelinux.org (Fastly; с билд-серверов
# Timeweb периодически TLS-ошибки — деплой 19.07 падал именно здесь): при
# провале переключаем apk-репозитории на зеркало Яндекса, оно из РФ стабильно.
RUN apk add --no-cache libc6-compat || \
    (sed -i 's#https://dl-cdn.alpinelinux.org#https://mirror.yandex.ru/mirrors#g' /etc/apk/repositories \
     && apk add --no-cache libc6-compat)
WORKDIR /app

COPY package.json package-lock.json* ./
# Skip onnxruntime GPU binary download (times out on Timeweb build servers)
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
# Устойчивость к флапу сети на билд-серверах Timeweb: реестр npm иногда
# отваливается по таймауту (ETIMEDOUT / "Exit handler never called"), и весь
# деплой падает. Ретраи с бэкоффом + длинные таймауты переживают такой обрыв;
# --no-audit/--no-fund убирают лишние сетевые походы.
RUN npm ci --no-audit --no-fund \
  --fetch-retries=5 \
  --fetch-retry-factor=3 \
  --fetch-retry-mintimeout=20000 \
  --fetch-retry-maxtimeout=120000

# ── 2. Build ─────────────────────────────────────────────────────
FROM base AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
# 03.01: три попытки next build подряд упали на пределе кучи 3072 МБ
# (JavaScript heap out of memory). У сборки — 4096 МБ, как в CI.
# Только стадия builder: рабочий контейнер эту настройку не получает.
ENV NODE_OPTIONS="--max-old-space-size=4096"
ENV WEBPACK_PARALLELISM=1

# Версионный маркер деплоя: vedarai.ru/version.json — какой коммит и когда
# собран. Workflows ждут нужную версию вместо слепых таймеров (deploy-race).
#
# Разыменование ссылки живёт в scripts/write-version.js: до 23.08 здесь стояла
# однострочная версия, которая ждала в .git/HEAD голый sha (detached-сборка).
# Сборка идёт с веткой — в HEAD `ref: refs/heads/main`, sha не находился, и
# маркер был `unknown` ВСЕГДА. Из-за этого шаг «Verify deploy reached
# production» падал на каждом деплое, а «доехало ли» оставалось неизвестным.
#
# 10.09 (#1762): на проде маркер по-прежнему отвечает `no_git_head` — значит
# `.git` не доезжает до `COPY . .` вовсе (контекст сборки Timeweb — архив, а
# не клон), и обе прежние починки к этому отношения не имеют. Поэтому sha
# спрашивается сперва у ОКРУЖЕНИЯ сборки: переменная переживает и архив.
#
# Внутрь сборки Docker передаёт только объявленные ARG — необъявленный
# --build-arg молча игнорируется. Отсюда список ниже: имена те же, что в
# SHA_ENV_NAMES (scripts/write-version.js), паритет держит сторож
# tests/unit/build-sha-source.test.ts. Незаданный ARG — просто пустая
# переменная, сборку он не ломает; какие ПРИШЛИ, видно в env_probe маркера.
ARG BUILD_COMMIT_SHA
ARG SOURCE_COMMIT
ARG GIT_COMMIT
ARG COMMIT_SHA
ARG GIT_SHA
ARG VCS_REF
ARG CI_COMMIT_SHA
ARG GITHUB_SHA
RUN node scripts/write-version.js
# Список файлов репо для Scout-Innovator: в standalone-образе исходников нет
# (scripts/write-repo-manifest.js, lib/agents/scout-path-guard.ts).
RUN node scripts/write-repo-manifest.js

# Вызываем локальный бинарь next напрямую, а НЕ через npx: npx при неполном
# node_modules лезет в реестр за next и виснет по ETIMEDOUT. Локальный путь
# гарантированно не ходит в сеть на этапе сборки.
# Следом — список файлов карты для офлайна: имена знает только сборка.
RUN rm -rf .next && node_modules/.bin/next build && node scripts/write-offline-assets.js

# ── 3. Runner ─────────────────────────────────────────────────────
FROM base AS runner
WORKDIR /app

# libc6-compat needed for sharp / native modules at runtime
#
# Тот же обход, что в стадии deps выше, и по той же причине. 19.07 фолбэк на
# зеркало Яндекса завели ТОЛЬКО там — пока dl-cdn отвечал, разницы не было.
# 17.08 он снова отдал TLS-ошибку, и сборка легла здесь, на строке без
# страховки: «unable to select packages: libc6-compat (no such package)».
#
# Страховка, поставленная в одном из двух мест, — это не страховка, а отсрочка.
RUN apk add --no-cache libc6-compat || \
    (sed -i 's#https://dl-cdn.alpinelinux.org#https://mirror.yandex.ru/mirrors#g' /etc/apk/repositories \
     && apk add --no-cache libc6-compat)

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Процесс работает не от root (25.09). Пользователь `node` уже есть в базовом
# образе node:alpine, заводить своего не нужно. Права раздаются флагом
# --chown на самих COPY, а не `RUN chown -R` после: тот переписал бы все файлы
# отдельным слоем и удвоил бы образ — при лимите standalone в 50 МБ (§6.1).
#
# Писать процессу нужно в двух местах, и оба под /app: `.next/cache` (кэш
# Next) и подкаталоги `public/` — запасной путь загрузок, когда S3 не ответил
# (app/api/upload*, admin/photos, admin/videos). Сама /app отдаётся node
# отдельной строкой: WORKDIR создаёт её от root, а chown одного каталога
# слоя не раздувает.
# Сторож: tests/unit/dockerfile-non-root.test.ts.
RUN chown node:node /app

COPY --from=builder --chown=node:node /app/public           ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static     ./.next/static
COPY --from=builder --chown=node:node /app/migrations                       ./migrations
COPY --from=builder --chown=node:node /app/scripts/migrate-standalone.js    ./scripts/migrate-standalone.js
COPY --from=builder --chown=node:node /app/start.js                         ./start.js
COPY --from=builder --chown=node:node /app/repo-manifest.json               ./repo-manifest.json

USER node

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# start.js: lightweight health proxy on :3000 that instantly answers
# /api/health while Next.js boots on :3001. Critical for Timeweb
# healthcheck which times out after 3 minutes.
CMD ["node", "start.js"]
