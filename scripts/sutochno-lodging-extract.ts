
/**
 * Скачивает оба фида Суточно.ру потоком, отбирает Камчатку и пишет
 * маленький JSON для POST /api/cron/sutochno-lodging.
 *
 * Запускается на раннере GitHub Actions (cron-sutochno-lodging.yml):
 *   npx tsx scripts/sutochno-lodging-extract.ts --out sutochno-kamchatka.json
 *
 * Код выхода 2 — фид не скачался или неполон: JSON не пишется, импорт не идёт.
 * Прод-сервер эти файлы (~0,9 + ~2,5 ГБ) не качает.
 */
import { writeFile } from 'node:fs/promises';
import {
  FeedRecordSplitter, parseObjectOffer, parseHotel, dedupeObjectsAgainstHotels,
  type SutochnoLodging, type SutochnoSource,
} from '../lib/lodging/sutochno-feed';

const FEEDS: Record<SutochnoSource, string> = {
  objects: 'https://static.sutochno.ru/doc/files/xml/yrl_searchapp.xml',
  hotels: 'https://static.sutochno.ru/doc/files/xml/hotels.xml',
};

interface FeedResult {
  feed: SutochnoSource;
  url: string;
  http_status: number;
  bytes: number;
  last_modified: string | null;
  feed_date: string;
  generation_date: string | null;
  rows_total: number;
  declared_count: number | null;
  complete: boolean;
  kept: SutochnoLodging[];
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function readFeed(feed: SutochnoSource, fromFile?: string): Promise<FeedResult> {
  const url = FEEDS[feed] + '?t=' + Date.now();
  const splitter = new FeedRecordSplitter(feed);
  const kept: SutochnoLodging[] = [];
  let bytes = 0;
  let status = 200;
  let lastModified: string | null = null;
  const decoder = new TextDecoder('utf-8');

  const handle = (records: string[]) => {
    for (const rec of records) {
      const item = feed === 'objects' ? parseObjectOffer(rec) : parseHotel(rec);
      if (item) kept.push(item);
    }
  };

  if (fromFile) {
    const { createReadStream } = await import('node:fs');
    for await (const chunk of createReadStream(fromFile)) {
      bytes += (chunk as Buffer).length;
      handle(splitter.push(decoder.decode(chunk as Buffer, { stream: true })));
    }
  } else {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        bytes = 0; kept.length = 0;
        const fresh = new FeedRecordSplitter(feed);
        const res = await fetch(url, { headers: { 'User-Agent': 'vedarai.ru lodging import' }, signal: AbortSignal.timeout(30 * 60 * 1000) });
        status = res.status;
        lastModified = res.headers.get('last-modified');
        if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          handle(fresh.push(decoder.decode(value, { stream: true })));
        }
        handle(fresh.push(decoder.decode()));
        fresh.finish();
        return finish(feed, url, status, bytes, lastModified, fresh, kept);
      } catch (e) {
        lastErr = e;
        console.error(feed + ': попытка ' + attempt + ' не удалась: ' + (e instanceof Error ? e.message : String(e)));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
  handle(splitter.push(decoder.decode()));
  splitter.finish();
  return finish(feed, url, status, bytes, lastModified, splitter, kept);
}

function finish(feed: SutochnoSource, url: string, status: number, bytes: number, lastModified: string | null, s: FeedRecordSplitter, kept: SutochnoLodging[]): FeedResult {
  const gen = s.generationDate;
  const lm = lastModified ? new Date(lastModified) : null;
  const dateSrc = gen ? new Date(gen) : lm && !isNaN(lm.getTime()) ? lm : new Date();
  // Дата фида — календарный день по Москве (время сборки указано в МСК).
  const feedDate = new Date(dateSrc.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  return {
    feed, url: FEEDS[feed], http_status: status, bytes,
    last_modified: lm && !isNaN(lm.getTime()) ? lm.toISOString() : null,
    feed_date: feedDate,
    generation_date: gen,
    rows_total: s.rows,
    declared_count: s.declaredCount,
    complete: s.complete,
    kept,
  };
}

async function main() {
  const out = arg('--out') ?? 'sutochno-kamchatka.json';
  const objects = await readFeed('objects', arg('--objects-file'));
  const hotels = await readFeed('hotels', arg('--hotels-file'));

  for (const f of [objects, hotels]) {
    console.log(JSON.stringify({ feed: f.feed, bytes: f.bytes, rows_total: f.rows_total, declared_count: f.declared_count, complete: f.complete, kept: f.kept.length, feed_date: f.feed_date, last_modified: f.last_modified }));
  }
  const bad = [objects, hotels].filter((f) => !f.complete);
  if (bad.length) {
    console.error('Фид неполон: ' + bad.map((f) => f.feed).join(', ') + ' — JSON не записан.');
    process.exit(2);
  }

  const dedup = dedupeObjectsAgainstHotels(objects.kept, hotels.kept);
  const strip = ({ kept, ...meta }: FeedResult) => meta;
  const payload = {
    version: 1,
    generated_at: new Date().toISOString(),
    feeds: [strip(objects), strip(hotels)],
    dedupe_removed: dedup.removed,
    objects: dedup.objects,
    hotels: hotels.kept,
  };
  await writeFile(out, JSON.stringify(payload));
  console.log(JSON.stringify({ out, objects: dedup.objects.length, hotels: hotels.kept.length, dedupe_removed: dedup.removed }));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(1);
});
