/**
 * OSM Traces Scout: разбор RSS-ленты /traces/rss и фильтр bbox Камчатки.
 * Сетевые/БД-части покрываются прод-запуском (workflow печатает диагностику).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseTracesRss, isInKamchatka } from '@/lib/services/ingest/osm-traces-scout';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:georss="http://www.georss.org/georss">
<channel>
<item>
  <title>avacha_2026-07-10.gpx</title>
  <link>https://www.openstreetmap.org/user/hiker/traces/11862279</link>
  <description>Подъём на Авачинский</description>
  <pubDate>Fri, 10 Jul 2026 08:12:00 +0000</pubDate>
  <georss:point>53.255 158.833</georss:point>
</item>
<item>
  <title><![CDATA[Munich ride]]></title>
  <link>https://www.openstreetmap.org/user/biker/traces/11862280</link>
  <pubDate>Fri, 10 Jul 2026 09:00:00 +0000</pubDate>
  <georss:point>48.137 11.575</georss:point>
</item>
<item>
  <title>без точки — пропускается</title>
  <link>https://www.openstreetmap.org/user/x/traces/11862281</link>
</item>
</channel>
</rss>`;

describe('parseTracesRss', () => {
  it('извлекает id, координату и заголовок; без georss:point — пропуск', () => {
    const items = parseTracesRss(RSS);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: '11862279',
      title: 'avacha_2026-07-10.gpx',
      lat: 53.255,
      lng: 158.833,
    });
    expect(items[0].link).toContain('/traces/11862279');
  });

  it('CDATA в заголовке разворачивается', () => {
    const items = parseTracesRss(RSS);
    expect(items[1].title).toBe('Munich ride');
  });

  it('пустая/невалидная лента — пустой список без падения', () => {
    expect(parseTracesRss('')).toEqual([]);
    expect(parseTracesRss('<html>503</html>')).toEqual([]);
  });
});

describe('isInKamchatka', () => {
  it('Авачинский вулкан — внутри', () => {
    expect(isInKamchatka(53.255, 158.833)).toBe(true);
  });
  it('Мюнхен и Владивосток — снаружи', () => {
    expect(isInKamchatka(48.137, 11.575)).toBe(false);
    expect(isInKamchatka(43.115, 131.885)).toBe(false);
  });
  it('север края (Палана) — внутри', () => {
    expect(isInKamchatka(59.084, 159.966)).toBe(true);
  });
});

/**
 * Исходящий User-Agent для fetch должен быть ByteString (только ASCII).
 * Кириллица в заголовке даёт TypeError ещё до сети — так cron-osm-traces
 * 14 дней писал пустоту, хотя Bright Data как запасной путь был цел.
 */
const ROOT = process.cwd();
const HEADER_UA = /['"]User-Agent['"]\s*:\s*(['"`])([^'"`]*)\1/;
const CONST_UA = /\b(?:export\s+)?(?:const|let)\s+(?:[A-Z0-9_]*USER_AGENT[A-Z0-9_]*|UA)\s*=\s*(['"`])([^'"`]*)\1/;

function walkTs(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return walkTs(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}

function outgoingUserAgents(root: string): { at: string; value: string }[] {
  const found: { at: string; value: string }[] = [];
  for (const file of walkTs(root)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const m = line.match(HEADER_UA) ?? line.match(CONST_UA);
      if (m) found.push({ at: `${relative(ROOT, file)}:${i + 1}`, value: m[2] });
    });
  }
  return found;
}

function isAscii(s: string): boolean {
  return [...s].every((c) => c.charCodeAt(0) < 128);
}

describe('исходящий User-Agent — только ASCII', () => {
  const scoutSrc = readFileSync(join(ROOT, 'lib/services/ingest/osm-traces-scout.ts'), 'utf-8');

  it('HEADERS скаута OSM-треков — ASCII и принимается Headers()', () => {
    const m = scoutSrc.match(HEADER_UA);
    expect(m, 'в osm-traces-scout.ts должен быть литерал User-Agent').toBeTruthy();
    const ua = m![2];
    expect(ua).toMatch(/^VedarBot\/1\.0 \(\+https:\/\/vedarai\.ru;/);
    expect(isAscii(ua), ua).toBe(true);
    expect(() => new Headers({ 'User-Agent': ua })).not.toThrow();
  });

  it('все User-Agent литералы исходящих fetch в lib/ — ASCII', () => {
    const found = outgoingUserAgents(join(ROOT, 'lib'));
    // Сканер жив: если регэксп разъедется, пустой список не должен зеленеть.
    expect(found.length).toBeGreaterThan(20);
    expect(found.some((x) => x.at.startsWith('lib/services/ingest/osm-traces-scout.ts:'))).toBe(true);
    const bad = found.filter((x) => !isAscii(x.value));
    expect(bad, JSON.stringify(bad, null, 2)).toEqual([]);
  });
});
