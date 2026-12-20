/**
 * GET/HEAD /api/map-packs/<файл> — свой домен как посредник к хранилищу пакетов карты.
 *
 * 20.12.2026, скрин владельца с телефона (Samsung, 4G+, VPN): «На маршруте»,
 * точка «Японский мост» — «Своя карта не отрисовалась … mutnovsky-gorely.
 * terrain.pmtiles: нет ответа за 10.0 с; mutnovsky-gorely.contours.geojson:
 * нет ответа за 10.0 с». Сам vedarai.ru при этом открылся, а файлы в
 * хранилище целы (206 за ~0.9 с с раннера). Пакеты лежат на ЧУЖОМ хосте
 * s3.twcstorage.ru: если этот хост с телефона не отвечает (VPN, фильтр
 * оператора, свой DNS), страница жива, а карта пустая.
 *
 * Поэтому страница навигатора просит пакеты у своего домена, а сервер сам
 * забирает их из хранилища. Range передаётся как есть, 206 и Content-Range
 * возвращаются как есть — читатель PMTiles читает архив кусками.
 * Посредник открыт только на чтение и только для map-packs/: имя файла
 * проверяется по белому списку символов, путь наружу не выходит.
 */

import { MAP_PACK_BASE_URL_ENV } from '@/lib/map/pack-source';

export const dynamic = 'force-dynamic';

/** Имя файла пакета: латиница, цифры, точка, дефис, подчёркивание; вложенность только glyphs/<шрифт>/<диапазон>.pbf. */
const SAFE_SEGMENT = /^[A-Za-z0-9._% -]+$/;

const PASS_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'cache-control',
];

function upstreamBase(): string | null {
  const raw = process.env[MAP_PACK_BASE_URL_ENV];
  if (!raw) return null;
  return raw.replace(/\/+$/, '');
}

function safePath(parts: string[]): string | null {
  if (parts.length === 0 || parts.length > 4) return null;
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || !SAFE_SEGMENT.test(p)) return null;
  }
  return parts.map((p) => encodeURIComponent(p)).join('/');
}

async function proxy(req: Request, ctx: { params: Promise<{ path: string[] }> }, method: 'GET' | 'HEAD'): Promise<Response> {
  const base = upstreamBase();
  if (!base) {
    return new Response('Хранилище карт не настроено', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const { path } = await ctx.params;
  const rel = safePath(path ?? []);
  if (!rel) return new Response('Недопустимое имя файла пакета', { status: 400 });

  const search = new URL(req.url).search;
  const target = `${base}/map-packs/${rel}${search}`;
  const headers = new Headers();
  const range = req.headers.get('range');
  if (range) headers.set('range', range);
  const inm = req.headers.get('if-none-match');
  if (inm) headers.set('if-none-match', inm);

  let upstream: Response;
  try {
    upstream = await fetch(target, { method, headers, cache: 'no-store', redirect: 'follow' });
  } catch (err) {
    const name = err instanceof Error ? err.name : 'ошибка';
    return new Response(`Хранилище карт не ответило (${name})`, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }

  const out = new Headers();
  for (const h of PASS_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v !== null) out.set(h, v);
  }
  if (!out.has('cache-control')) out.set('cache-control', 'no-cache');
  out.set('x-vedar-pack-proxy', '1');
  return new Response(method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx, 'GET');
}

export async function HEAD(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, ctx, 'HEAD');
}
