// @vitest-environment node
/**
 * Чужая страница не делает ничего по cookie мини-приложения.
 *
 * Сессия `vedar_miniapp` — SameSite=None, браузер приложит её к запросу с
 * любого сайта. «Прислать ваучер в чат MAX» (#4463) проверку источника не звал:
 * страница злоумышленника могла слать человеку его ваучер (ревью безопасности
 * #4463). Сторож вызывает каждый POST /api/miniapp/* с живой сессией и
 * заголовками чужой страницы: до базы дело дойти не должно. Роуты находятся по
 * файлам — новый попадает сюда сам.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const db = vi.hoisted(() => ({ query: vi.fn(async () => ({ rows: [] })) }));
vi.mock('@/lib/database', () => ({ query: db.query }));
const max = vi.hoisted(() => ({ send: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/max/send-file', () => ({ sendMaxPdfToUser: max.send }));

import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';

process.env.JWT_SECRET = 'x'.repeat(48);
const DIR = 'app/api/miniapp';

/** Не действие по cookie — почему проверка другая. */
const OWN_RULE: Record<string, string> = {
  me: 'отвечает «кто я» и меняет только свою cookie по подписи мессенджера; тело берёт лишь как JSON (bodyAllowed)',
};

const posts = (readdirSync(DIR, { recursive: true }) as string[]).filter((d) => {
  const f = join(DIR, d, 'route.ts');
  return existsSync(f) && /export (async )?function POST|export const POST/.test(readFileSync(f, 'utf8'));
}).sort();

const cookie = `${MINIAPP_SESSION_COOKIE}=${issueMiniappSession({ platform: 'max', messengerId: 777, userId: null })!.token}`;
/** Тело, которое каждая дверь считает настоящим действием. */
const BODY: Record<string, unknown> = {
  voucher: { ref: '101', action: 'send_to_chat' },
  partner: { role: 'stay', action: 'toggle_day', date: '2099-07-05', resource: '33333333-3333-4333-8333-333333333333' },
  'partner/calendar': { role: 'operator', action: 'reopen', id: '33333333-3333-4333-8333-333333333333' },
  'partner/reschedule': { action: 'cancel', offer: '33333333-3333-4333-8333-333333333333' },
};
const HOST = { host: 'vedarai.ru' };
const FOREIGN: Record<string, Record<string, string>> = {
  'text/plain без preflight': { 'content-type': 'text/plain' },
  'форма': { 'content-type': 'application/x-www-form-urlencoded' },
  'JSON с чужим Origin': { 'content-type': 'application/json', origin: 'https://evil.example' },
  'JSON, браузер назвал запрос чужим': { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
  'JSON из фрейма без origin (null)': { 'content-type': 'application/json', origin: 'null' },
};

async function post(route: string, headers: Record<string, string>) {
  const mod = (await import(`@/app/api/miniapp/${route}/route`)) as { POST: (r: NextRequest) => Promise<Response> };
  return mod.POST(new NextRequest(`https://vedarai.ru/api/miniapp/${route}`, { method: 'POST', headers: { ...HOST, cookie, ...headers }, body: JSON.stringify(BODY[route]) }));
}

beforeEach(() => { vi.clearAllMocks(); });

describe('POST /api/miniapp/* с чужой страницы', () => {
  it('роуты найдены (ноль — отказ сканера)', () => {
    expect(posts).toEqual(expect.arrayContaining(['me', 'partner', 'voucher']));
    expect(posts.filter((r) => !(r in OWN_RULE) && !(r in BODY)), 'новой двери нужно тело действия в BODY').toEqual([]);
    expect(Object.keys(OWN_RULE).filter((r) => !posts.includes(r))).toEqual([]);
  });

  for (const route of posts.filter((r) => !(r in OWN_RULE))) {
    for (const [name, headers] of Object.entries(FOREIGN)) {
      it(`${route}: ${name} — отказ до базы`, async () => {
        const res = await post(route, headers);
        expect(res.status).toBe(415);
        expect(db.query).not.toHaveBeenCalled();
        expect(max.send).not.toHaveBeenCalled();
      });
    }

    it(`${route}: своя страница проходит проверку источника`, async () => {
      const res = await post(route, { 'content-type': 'application/json', origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin' });
      expect(res.status).not.toBe(415);
      expect(db.query).toHaveBeenCalled();
    });
  }
});
