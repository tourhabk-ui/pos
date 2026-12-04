// @vitest-environment jsdom
/**
 * /partner — заявка на подключение для знакомых партнёров (23.10, обновлено 01.12).
 *
 * Правила владельца, которые страница обязана держать:
 *  · комиссии нет до апреля 2027 — ни слова о комиссии и процентах;
 *  · ни числа людей в группе;
 *  · партнёры только знакомые или по договору — страница не зазывает всех:
 *    noindex, нет в sitemap;
 *  · ПД заявителя — только в MAX (sendPdAlert.text), в Telegram заглушка без ПД.
 * Форма в тестах НЕ отправляется: fetch подменён и проверяется, что его не звали.
 * Обработчик проверяется отдельно, с подменённой базой и уведомлением.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const { query, sendPdAlert } = vi.hoisted(() => ({
  query: vi.fn(),
  sendPdAlert: vi.fn(),
}));
vi.mock('@/lib/database', () => ({ query }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert }));

import PartnerPage, { metadata } from '@/app/partner/page';
import { POST } from '@/app/api/partner-applications/route';
import { consentWording, PD_CONSENT_PARTNER_APPLY_TEXT } from '@/lib/legal/pd-consent';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Обещания и числа, которых на странице быть не должно. */
const FORBIDDEN = [/комисси/i, /\d\s*%/, /процент/i, /выплат/i, /бесплатн/i, /гарант/i, /человек/i, /\bгрупп/i, /мест[ао]? в групп/i];

describe('страница /partner', () => {
  it('один h1, форма с согласием на ПД и ссылкой на политику; fetch не вызывается', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const c = render(<PartnerPage />).container;
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    const box = c.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.required).toBe(true);
    expect(box.checked).toBe(false);
    expect(c.textContent).toContain(PD_CONSENT_PARTNER_APPLY_TEXT);
    expect([...c.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/legal/privacy')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('нет комиссии, процентов, числа людей в группе', () => {
    const text = render(<PartnerPage />).container.textContent ?? '';
    for (const re of FORBIDDEN) expect(text, String(re)).not.toMatch(re);
    const meta = `${String(metadata.title)} ${metadata.description}`;
    for (const re of FORBIDDEN) expect(meta, String(re)).not.toMatch(re);
  });

  it('не зазывает всех: noindex и нет в sitemap', () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(read('lib/seo/sitemap-entries.ts')).not.toMatch(/\/partner[`'"]/);
  });

  it('стекла и 3D нет, цвета — токены', () => {
    const src = read('app/partner/_PartnerApplyClient.tsx') + read('app/hub/admin/partner-applications/_PartnerApplicationsClient.tsx');
    expect(src).not.toMatch(/backdrop-blur|backdrop-filter|glass|perspective|rotate[XY]|preserve-3d/i);
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(src).not.toMatch(/\bbg-white\b|\btext-white\b/);
  });
});

describe('POST /api/partner-applications (база и уведомление подменены)', () => {
  beforeEach(() => {
    query.mockReset().mockResolvedValue({ rows: [{ id: 'p-1', repeat: false }] });
    sendPdAlert.mockReset().mockResolvedValue({ channel: 'max', delivered: true, reason: '' });
  });

  const req = (body: unknown, ip = '203.0.113.7') =>
    new Request('http://localhost/api/partner-applications', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': ip, 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    }) as unknown as Parameters<typeof POST>[0];

  const good = {
    company: 'Тестовая база', business_type: 'stay', contact_name: 'Иван Тестов',
    contact: '+7 900 000-00-00', pd_consent: true, utm: { utm_source: 'test', evil: 'x' },
  };

  it('без согласия — 422 и ничего не пишет', async () => {
    const res = await POST(req({ ...good, pd_consent: false }, '203.0.113.1'));
    expect(res.status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });

  it('honeypot — «принято», но ни записи, ни уведомления', async () => {
    const res = await POST(req({ ...good, website: 'http://spam' }, '203.0.113.2'));
    expect(res.status).toBe(200);
    expect(query).not.toHaveBeenCalled();
    expect(sendPdAlert).not.toHaveBeenCalled();
  });

  it('ПД только в тексте для MAX; заглушка Telegram без имени и контакта; согласие записано', async () => {
    const res = await POST(req(good, '203.0.113.3'));
    expect(res.status).toBe(201);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO partner_prospects/);
    expect(sql).not.toMatch(/INSERT INTO partners\b/);
    const app = JSON.parse(params[1] as string);
    expect(app.pd_consent.version).toBe(consentWording('partner-apply').version);
    expect(app.utm).toEqual({ utm_source: 'test' });
    const alert = sendPdAlert.mock.calls[0][0] as { text: string; stub: string };
    expect(alert.text).toContain('Иван Тестов');
    expect(alert.text).toContain('+7 900 000-00-00');
    expect(alert.stub).not.toContain('Иван');
    expect(alert.stub).not.toContain('+7 900');
    expect(alert.stub).not.toContain('Тестовая база');
  });

  it('utm_source только в базе и в MAX, в заглушку Telegram не попадает', async () => {
    const res = await POST(req({ ...good, utm: { utm_source: 'metka-ot-zayavitelya' } }, '203.0.113.4'));
    expect(res.status).toBe(201);
    const app = JSON.parse((query.mock.calls[0] as [string, unknown[]])[1][1] as string);
    expect(app.utm.utm_source).toBe('metka-ot-zayavitelya');
    const alert = sendPdAlert.mock.calls[0][0] as { text: string; stub: string };
    expect(alert.text).toContain('metka-ot-zayavitelya');
    expect(alert.stub).not.toContain('metka-ot-zayavitelya');
  });

  it('совпадение по названию: уникальность LOWER(name) в 816 есть — заявка только дописывается в applications, имя, источник, статус и заметки старой записи не трогает', async () => {
    // Новую запись «возможный дубль» без миграции не создать: индекс
    // idx_partner_prospects_name ON partner_prospects(LOWER(name)) уникальный.
    expect(read('migrations/816_partner_prospects.sql')).toMatch(/CREATE UNIQUE INDEX[^;]*partner_prospects\(LOWER\(name\)\)/);
    await POST(req(good, '203.0.113.5'));
    const [sql] = query.mock.calls[0] as [string, unknown[]];
    const update = sql.slice(sql.indexOf('DO UPDATE'));
    expect(update).toMatch(/SET details = jsonb_set\(partner_prospects\.details, '\{applications\}'/);
    const setPart = update.slice(update.indexOf('SET'), update.indexOf('RETURNING'));
    for (const col of ['name', 'source', 'status', 'notes', 'website']) {
      expect(setPart, col).not.toMatch(new RegExp(`\\b${col}\\s*=`));
    }
  });

  it('частота: четвёртая заявка с одного IP за 10 минут — 429', async () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < 3; i++) expect((await POST(req(good, ip))).status).toBe(201);
    expect((await POST(req(good, ip))).status).toBe(429);
  });

  it('Edge пускает анонима только на POST', () => {
    expect(isPublicApiPath('/api/partner-applications', 'POST')).toBe(true);
    expect(isPublicApiPath('/api/partner-applications', 'GET')).toBe(false);
  });

  it('к компании заявок уже предел — база строки не вернула: 409 словами, уведомления в MAX нет', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    const res = await POST(req(good, '203.0.113.21'));
    expect(res.status).toBe(409);
    const body = await res.json() as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(body.error).toContain('не сохранена');
    expect(sendPdAlert).not.toHaveBeenCalled();
    // Предел передан запросу числом: условие держит сам сервер (сцена — в register.pg).
    const params = (query.mock.calls[0] as [string, unknown[]])[1];
    expect(params[2]).toBe(20);
  });

  it('за час со всех адресов — не больше 30 заявок: дальше 429 словами, в базу не идёт', async () => {
    // Свежий модуль: у счёта часа своя память, другие сцены его не тратили.
    vi.resetModules();
    const { POST: fresh } = await import('@/app/api/partner-applications/route');
    for (let i = 0; i < 30; i++) {
      expect((await fresh(req(good, `198.51.100.${i + 1}`))).status, `заявка ${i + 1}`).toBe(201);
    }
    query.mockClear();
    const res = await fresh(req(good, '198.51.100.200'));
    expect(res.status).toBe(429);
    expect((await res.json() as { error: string }).error).toContain('слишком много заявок');
    expect(query).not.toHaveBeenCalled();
  });
});
