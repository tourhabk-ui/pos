import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { resolveMiniappMe, rolesFromCategories } from '@/lib/miniapp/me';
import { bodyAllowed } from '@/app/api/miniapp/me/route';
import {
  issueMiniappSession, readMiniappSession, sessionSetCookie, MINIAPP_SESSION_COOKIE, MINIAPP_SESSION_TTL_SEC,
} from '@/lib/miniapp/session';

const TOKEN = 'test-bot-token-p1a';
const SECRET = 'x'.repeat(40);
const NOW = 1_790_000_000;
const ENV = { MAX_BOT_TOKEN: TOKEN, TELEGRAM_BOT_TOKEN: 'tg-' + TOKEN, JWT_SECRET: SECRET } as unknown as NodeJS.ProcessEnv;
const UID = '11111111-2222-3333-4444-555555555555';

function sign(fields: Record<string, string>, token = TOKEN): string {
  const line = Object.keys(fields).sort().map((k) => k + '=' + fields[k]).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', key).update(line).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
const init = (ageSec: number) => sign({ auth_date: String(NOW - ageSec), user: JSON.stringify({ id: 4242, first_name: 'Гид' }) });

/** Поддельная база: аккаунт по max_user_id и категории карточек. */
function db(opts: { user?: string | null; categories?: string[]; fail?: boolean } = {}) {
  const query = async <T,>(text: string): Promise<{ rows: T[] }> => {
    if (opts.fail) throw Object.assign(new Error('db'), { code: '08006' });
    if (text.includes('FROM users WHERE')) return { rows: (opts.user ? [{ id: opts.user }] : []) as T[] };
    if (text.includes('vedar_messenger_owner')) return { rows: [{ id: null }] as T[] };
    if (text.includes('FROM partners p')) return { rows: (opts.categories ?? []).map((c) => ({ category: c })) as T[] };
    return { rows: [] as T[] };
  };
  return { query };
}

const h = (init_: Record<string, string> = {}) => new Headers(init_);

describe('сессия мини-приложения', () => {
  it('TTL не меньше часа (4 часа), cookie HttpOnly; Secure; SameSite=None; Path=/', () => {
    expect(MINIAPP_SESSION_TTL_SEC).toBeGreaterThanOrEqual(3600);
    const c = sessionSetCookie('tok');
    for (const part of ['HttpOnly', 'Secure', 'SameSite=None', 'Path=/', 'Max-Age=' + MINIAPP_SESSION_TTL_SEC]) expect(c).toContain(part);
  });

  it('подпись проверяется, подделка и срок — отказ', () => {
    const s = issueMiniappSession({ platform: 'max', messengerId: 4242, userId: UID }, { nowSec: NOW, env: ENV })!;
    expect(readMiniappSession(s.token, { nowSec: NOW + 3600, env: ENV })?.userId).toBe(UID);
    expect(readMiniappSession(s.token, { nowSec: NOW + MINIAPP_SESSION_TTL_SEC + 1, env: ENV })).toBeNull();
    const [v, p] = s.token.split('.');
    expect(readMiniappSession(v + '.' + p + '.' + 'A'.repeat(43), { nowSec: NOW, env: ENV })).toBeNull();
    const other = { ...ENV, JWT_SECRET: 'y'.repeat(40) } as NodeJS.ProcessEnv;
    expect(readMiniappSession(s.token, { nowSec: NOW, env: other })).toBeNull();
  });
});

describe('/api/miniapp/me', () => {
  it('сессия другого человека не переживает запуск с чужой подписью', async () => {
    const s0 = issueMiniappSession({ platform: 'max', messengerId: 999, userId: null }, { nowSec: NOW - 60, env: ENV })!;
    const cookie = MINIAPP_SESSION_COOKIE + '=' + s0.token;
    // свежая подпись другого человека — новая сессия ему
    const fresh = await resolveMiniappMe(h({ cookie, 'x-vedar-platform': 'max', 'x-vedar-init-data': init(30) }), null,
      { query: db({ categories: ['guide'] }).query, env: ENV, nowSec: NOW });
    expect(fresh.me.via).toBe('init_data');
    expect(readMiniappSession(fresh.setCookie!.token, { nowSec: NOW, env: ENV })!.messengerId).toBe(4242);
    // протухшая (час) подпись другого человека — старая сессия снимается, вход не выдаётся
    const stale = await resolveMiniappMe(h({ cookie, 'x-vedar-platform': 'max', 'x-vedar-init-data': init(3600) }), null,
      { query: db({ categories: ['guide'] }).query, env: ENV, nowSec: NOW });
    expect(stale.me.outcome).toBe('anonymous');
    expect(stale.clearCookie).toBe(true);
    expect(stale.setCookie).toBeUndefined();
  });

  it('подпись того же человека не мешает сессии', async () => {
    const s0 = issueMiniappSession({ platform: 'max', messengerId: 4242, userId: UID }, { nowSec: NOW - 60, env: ENV })!;
    const r = await resolveMiniappMe(h({ cookie: MINIAPP_SESSION_COOKIE + '=' + s0.token, 'x-vedar-platform': 'max', 'x-vedar-init-data': init(3600) }), null,
      { query: db({ user: UID, categories: ['guide'] }).query, env: ENV, nowSec: NOW });
    expect(r.me.via).toBe('session');
  });

  it('тело POST принимается только как JSON (форма с чужого сайта — нет)', async () => {
    const req = (ct: string) => ({ headers: new Headers({ 'content-type': ct }) }) as unknown as Parameters<typeof bodyAllowed>[0];
    expect(bodyAllowed(req('application/json'))).toBe(true);
    expect(bodyAllowed(req('application/x-www-form-urlencoded'))).toBe(false);
    expect(bodyAllowed(req('text/plain'))).toBe(false);
  });

  it('вне MAX и без сессии — anonymous турист, без ошибки', async () => {
    const r = await resolveMiniappMe(h(), null, { query: db().query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ outcome: 'anonymous', roles: ['tourist'], partner: false, home: null });
    expect(r.setCookie).toBeUndefined();
  });

  it('свежая initData гида — партнёр, выдаётся сессия на 4 часа', async () => {
    const r = await resolveMiniappMe(h({ 'x-vedar-platform': 'max', 'x-vedar-init-data': init(30) }), null,
      { query: db({ user: UID, categories: ['guide'] }).query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ outcome: 'ok', via: 'init_data', partner: true, roles: ['guide'], home: '/m/cabinet/guide', linked: true });
    expect(r.setCookie).toBeDefined();
    const s = readMiniappSession(r.setCookie!.token, { nowSec: NOW, env: ENV })!;
    expect(s.expiresAt - s.issuedAt).toBeGreaterThanOrEqual(3600);
  });

  it('initData в теле POST тоже принимается', async () => {
    const r = await resolveMiniappMe(h(), { initData: init(30), platform: 'max' },
      { query: db({ categories: ['stay'] }).query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ partner: true, roles: ['stay'], home: '/m/cabinet/partner' });
  });

  it('сессия читается, даже когда initData протухла (> 5 минут)', async () => {
    const s = issueMiniappSession({ platform: 'max', messengerId: 4242, userId: UID }, { nowSec: NOW - 1800, env: ENV })!;
    const r = await resolveMiniappMe(
      h({ cookie: 'a=1; ' + MINIAPP_SESSION_COOKIE + '=' + s.token, 'x-vedar-platform': 'max', 'x-vedar-init-data': init(3600) }), null,
      { query: db({ user: UID, categories: ['operator', 'transfer'] }).query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ outcome: 'ok', via: 'session', partner: true, roles: ['operator', 'carrier'] });
    expect(r.me.session.active).toBe(true);
  });

  it('протухшая initData без сессии — anonymous с причиной expired', async () => {
    const r = await resolveMiniappMe(h({ 'x-vedar-platform': 'max', 'x-vedar-init-data': init(3600) }), null,
      { query: db().query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ outcome: 'anonymous', reason: 'expired' });
  });

  it('турист с аккаунтом — не партнёр; ответ без ПД и id', async () => {
    const r = await resolveMiniappMe(h({ 'x-vedar-platform': 'max', 'x-vedar-init-data': init(10) }), null,
      { query: db({ user: UID }).query, env: ENV, nowSec: NOW });
    expect(r.me).toMatchObject({ outcome: 'ok', partner: false, roles: ['tourist'], home: null });
    const json = JSON.stringify(r.me);
    expect(json).not.toContain(UID);
    expect(json).not.toContain('4242');
    expect(json).not.toContain('Гид');
  });

  it('сбой базы — anonymous, без исключения', async () => {
    const r = await resolveMiniappMe(h({ 'x-vedar-platform': 'max', 'x-vedar-init-data': init(10) }), null,
      { query: db({ fail: true }).query, env: ENV, nowSec: NOW });
    expect(r.me.outcome).toBe('anonymous');
  });

  it('категории → роли без дублей, в порядке оператор, гид, жильё, перевозчик', () => {
    expect(rolesFromCategories(['gear', 'stay', 'guide', 'cars', 'operator', 'souvenir', null])).toEqual(['operator', 'guide', 'stay', 'carrier']);
  });
});
