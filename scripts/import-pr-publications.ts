#!/usr/bin/env tsx
/**
 * import-pr-publications.ts
 *
 * Одноразовый перенос ручного реестра publications-list.md в таблицу
 * pr_publications (миграция 1582, PR-студия этап 1).
 *
 * По умолчанию — dry-run: разбирает файл и печатает, что будет записано.
 * С --apply пишет только новые публикации: уже записанные узнаёт так же, как
 * студия (matchExisting), и не меняет. Исправления существующих записей —
 * через предпросмотр «было → стало» в самой студии.
 *
 * Запуск:
 *   npx tsx scripts/import-pr-publications.ts --file=/home/box/shared/publications-list.md
 *   DATABASE_URL=... npx tsx scripts/import-pr-publications.ts --file=... --apply
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePublicationsList } from '../lib/pr-studio/publications-import';

interface Args {
  file: string;
  apply: boolean;
  json: boolean;
}

export function parseArgs(argv: string[]): Args {
  const fileArg = argv.find((a) => a.startsWith('--file='));
  return {
    file: fileArg ? fileArg.slice('--file='.length) : '/home/box/shared/publications-list.md',
    apply: argv.includes('--apply'),
    json: argv.includes('--json'),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const path = resolve(args.file);
  const parsed = parsePublicationsList(readFileSync(path, 'utf8'));

  const byPlatform = new Map<string, number>();
  const byStatus = new Map<string, number>();
  for (const r of parsed.records) {
    byPlatform.set(r.platform, (byPlatform.get(r.platform) ?? 0) + 1);
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  }

  const summary = {
    file: path,
    mode: args.apply ? 'apply' : 'dry-run',
    parsed: parsed.records.length + parsed.duplicates.length,
    unique: parsed.records.length,
    duplicates: parsed.duplicates,
    skipped: parsed.skipped.length,
    unparsed: parsed.unparsed,
    byPlatform: Object.fromEntries([...byPlatform].sort((a, b) => b[1] - a[1])),
    byStatus: Object.fromEntries(byStatus),
  };

  if (args.json) {
    console.log(JSON.stringify({ ...summary, records: parsed.records }, null, 2));
  } else {
    console.log(`Файл: ${path}`);
    console.log(`Режим: ${summary.mode}`);
    console.log(`Разобрано записей: ${summary.parsed} (уникальных ${summary.unique}, повторов ${parsed.duplicates.length})`);
    console.log(`Пропущено (раздел «не вошло»): ${summary.skipped}`);
    console.log(`Не распознано: ${parsed.unparsed.length}`);
    for (const u of parsed.unparsed) console.log(`  строка ${u.line}: ${u.text.slice(0, 160)}`);
    for (const d of parsed.duplicates) console.log(`  повтор: строка ${d.line} = строка ${d.firstLine} (${d.sourceKey})`);
    console.log('По площадкам:', JSON.stringify(summary.byPlatform));
    console.log('По статусам:', JSON.stringify(summary.byStatus));
  }

  if (parsed.unparsed.length > 0) {
    console.error('Есть нераспознанные строки — запись отменена, чтобы не потерять публикации.');
    process.exitCode = 2;
    return;
  }

  if (!args.apply) {
    console.log('Dry-run: в базу ничего не записано. Для записи добавьте --apply.');
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL не задан — записывать некуда.');
    process.exitCode = 1;
    return;
  }

  const { Pool } = await import('pg');
  const { insertPublication, matchExisting } = await import('../lib/pr-studio/registry-import');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  let inserted = 0;
  try {
    const existing = await matchExisting(pool, parsed.records);
    for (const r of parsed.records) {
      if (!existing.has(r.sourceKey) && await insertPublication(pool, r)) inserted += 1;
    }
  } finally {
    await pool.end();
  }
  console.log(`Записано новых строк: ${inserted}; уже были в реестре: ${parsed.records.length - inserted}`);
}

const isDirect = process.argv[1] && /import-pr-publications\.ts$/.test(process.argv[1]);
if (isDirect) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
