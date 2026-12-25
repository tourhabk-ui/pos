#!/usr/bin/env node
/**
 * Задачи в GitHub из наблюдения за сайтами партнёров (слово владельца 05.12:
 * «го» на «наблюдение само заводит одну задачу в GitHub на партнёра в сутки»).
 *
 * До этого сводка шла только владельцу в Telegram, и в работу её приходилось
 * пересылать руками: сессии Claude Telegram не читают. Теперь шаг workflow
 * `cron-operator-site-audit.yml` после прогона наблюдения читает ответ прода
 * (`issues` — готовые тексты, сборка в lib/partners/site-watch.ts,
 * `partnerIssues`) и:
 *   - у партнёра есть открытая задача с меткой `partner-site` и его меткой в
 *     теле — новый день идёт в неё комментарием;
 *   - нет — заводится новая задача.
 * Одна открытая задача на партнёра: закрыл человек — следующее изменение
 * заведёт новую.
 *
 * Токен — GITHUB_TOKEN самого workflow: события от него GitHub другим
 * workflow не передаёт, и руку (claude.yml) задача не запускает.
 *
 * Запуск: node scripts/partner-site-watch-issues.mjs /tmp/watch.json
 * Нужны gh (GH_TOKEN) и GITHUB_REPOSITORY (на раннере есть всегда).
 * Отказ GitHub — выход с кодом 1: «не завёл» не читается как «нечего заводить».
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LABEL = 'partner-site';
const MARKER_RE = /<!-- partner-site-watch:([^>]*?) -->/;

/** Ключ партнёра из тела задачи; нет метки — null. */
export function markerKey(body) {
  const m = MARKER_RE.exec(String(body ?? ''));
  return m ? m[1] : null;
}

/**
 * Что сделать с каждой задачей прогона: комментарий в открытую задачу
 * партнёра или новая задача. Чистая функция: сеть — у вызывающего.
 */
export function planIssueActions(issues, openIssues) {
  const openByKey = new Map();
  for (const o of openIssues) {
    if (o.pull_request) continue;
    const key = markerKey(o.body);
    // Старшая открытая задача партнёра — основная; список идёт от новых.
    if (key !== null) openByKey.set(key, o.number);
  }
  return issues.map((i) => (openByKey.has(i.key)
    ? { kind: 'comment', number: openByKey.get(i.key), key: i.key, body: i.body }
    : { kind: 'create', key: i.key, title: i.title, body: i.body }));
}

/**
 * Исход чтения Telegram-каналов партнёров в ответе наблюдения (#4580).
 * Поля нет или в нём отказ — каналы не читались: это не «постов нет».
 */
export function channelsVerdict(data) {
  const c = data?.channels;
  if (!c || typeof c !== 'object') return { ok: false, message: 'В ответе наблюдения нет поля channels — каналы партнёров не читались (прод старее правки?).' };
  if (c.error) return { ok: false, message: `Каналы партнёров не прочитаны: ${String(c.error).slice(0, 200)}. Это не «постов нет».` };
  return { ok: true, message: `Каналы партнёров: прочитано ${Number(c.read) || 0}.` };
}

function gh(args, input) {
  const dir = mkdtempSync(join(tmpdir(), 'psw-'));
  const file = join(dir, 'in.json');
  if (input !== undefined) writeFileSync(file, JSON.stringify(input));
  return execFileSync('gh', input !== undefined ? [...args, '--input', file] : args, { encoding: 'utf8' });
}

/** Открытые задачи с меткой наблюдения — все страницы. */
function listOpen(repo) {
  const out = gh(['api', '--paginate', `repos/${repo}/issues?state=open&labels=${LABEL}&per_page=100`, '--jq', '.[] | {number, body, pull_request}']);
  return out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function ensureLabel(repo) {
  try {
    gh(['api', `repos/${repo}/labels/${LABEL}`]);
  } catch {
    gh(['api', `repos/${repo}/labels`], {
      name: LABEL, color: '0e8a16',
      description: 'Наблюдение за сайтами партнёров: сверить наши карточки туров',
    });
  }
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const file = argv[0];
  const repo = env.GITHUB_REPOSITORY;
  if (!file || !repo) {
    console.error('Нужны путь к ответу наблюдения и GITHUB_REPOSITORY — задачи не заведены.');
    return 1;
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`Ответ наблюдения не прочитан (${e instanceof Error ? e.message : e}) — задачи не заведены.`);
    return 1;
  }
  if (!Array.isArray(data.issues)) {
    // Прод до этой правки поля не отдавал: это не «нечего заводить», а «не знаю».
    console.error('В ответе наблюдения нет поля issues — задачи не заведены (прод старее правки?).');
    return 1;
  }
  const channels = channelsVerdict(data);
  const done = () => {
    if (channels.ok) { console.log(channels.message); return 0; }
    console.error(channels.message);
    return 1;
  };
  if (data.issues.length === 0) {
    console.log('Изменений у партнёров нет — задач нет.');
    return done();
  }
  ensureLabel(repo);
  const actions = planIssueActions(data.issues, listOpen(repo));
  for (const a of actions) {
    if (a.kind === 'comment') {
      gh(['api', `repos/${repo}/issues/${a.number}/comments`], { body: a.body });
      console.log(`Комментарий в задачу #${a.number} (${a.key}).`);
    } else {
      const created = JSON.parse(gh(['api', `repos/${repo}/issues`], { title: a.title, body: a.body, labels: [LABEL] }));
      console.log(`Заведена задача #${created.number} (${a.key}).`);
    }
  }
  return done();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exit(main());
  } catch (e) {
    console.error(`GitHub отказал — задачи заведены не все: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
