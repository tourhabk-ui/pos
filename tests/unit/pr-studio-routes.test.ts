/**
 * PR-студия: роуты админки вызовом. Без входа администратора ни база, ни
 * модель не трогаются; отказ одобрения и три исхода помощника отвечают своими
 * кодами и словами.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  list: vi.fn(), create: vi.fn(), update: vi.fn(), approve: vi.fn(), archive: vi.fn(), lintCtx: vi.fn(),
  registry: vi.fn(), preview: vi.fn(), apply: vi.fn(), analytics: vi.fn(),
  facts: vi.fn(), cards: vi.fn(), viral: vi.fn(), adapt: vi.fn(),
}));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: h.admin }));
vi.mock('@/lib/pr-studio/materials', async (orig) => ({
  ...(await orig<typeof import('@/lib/pr-studio/materials')>()),
  listMaterials: h.list, createMaterial: h.create, updateMaterial: h.update, approveMaterial: h.approve,
  archiveMaterial: h.archive, loadLintContext: h.lintCtx,
}));
vi.mock('@/lib/pr-studio/registry', () => ({ loadRegistry: h.registry }));
vi.mock('@/lib/pr-studio/registry-import', () => ({ previewImport: h.preview, applyImport: h.apply }));
vi.mock('@/lib/pr-studio/analytics', () => ({ loadAnalytics: h.analytics }));
vi.mock('@/lib/pr-studio/facts', () => ({ buildFacts: h.facts, searchCards: h.cards, FACTS_MAX_CARDS: 8 }));
vi.mock('@/lib/pr-studio/assist', () => ({ runViralEditor: h.viral, runPlatformAdapter: h.adapt, VIRAL_FACTS_MAX: 20_000, ADAPT_TEXT_MAX: 30_000 }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(() => { throw new Error('база не должна вызываться'); }) } }));

import * as materials from '@/app/api/admin/pr-studio/materials/route';
import * as material from '@/app/api/admin/pr-studio/materials/[id]/route';
import * as registry from '@/app/api/admin/pr-studio/registry/route';
import * as analytics from '@/app/api/admin/pr-studio/analytics/route';
import * as factBuilder from '@/app/api/admin/pr-studio/fact-builder/route';
import * as cards from '@/app/api/admin/pr-studio/cards/route';
import * as viral from '@/app/api/admin/pr-studio/viral-editor/route';
import * as adapter from '@/app/api/admin/pr-studio/platform-adapter/route';

const req = (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
  new NextRequest(`http://localhost${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const id = (v: string) => ({ params: Promise.resolve({ id: v }) });
const MATERIAL = { title: 'Зимняя рыбалка', body_text: 'Текст.', target_platform: 'dzen' };
const LINT_BAD = { ok: false, blocking: [{ ruleId: 'required-disclaimer', severity: 'blocking', message: 'нет оговорки' }], warnings: [] };

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.admin.mockResolvedValue({ userId: 'admin-1', email: 'a@test', role: 'admin' });
  h.lintCtx.mockResolvedValue({ forbiddenTourSlugs: ['zapret'] });
});

describe('без входа администратора', () => {
  it('каждый роут отвечает отказом входа и ничего не зовёт', async () => {
    h.admin.mockResolvedValue(NextResponse.json({ error: 'нет входа' }, { status: 401 }));
    const calls = [
      materials.GET(req('/api/admin/pr-studio/materials')),
      materials.POST(req('/api/admin/pr-studio/materials', MATERIAL)),
      material.PATCH(req('/api/admin/pr-studio/materials/1', { action: 'approve' }, 'PATCH'), id('1')),
      registry.GET(req('/api/admin/pr-studio/registry')),
      registry.POST(req('/api/admin/pr-studio/registry', { action: 'apply', text: 'x', source_keys: ['k'] })),
      analytics.GET(req('/api/admin/pr-studio/analytics?days=30')),
      factBuilder.POST(req('/api/admin/pr-studio/fact-builder', { tour_ids: [1], platform: 'dzen' })),
      cards.GET(req('/api/admin/pr-studio/cards?q=мыс')),
      viral.POST(req('/api/admin/pr-studio/viral-editor', { facts: 'x'.repeat(30), platform: 'dzen' })),
      adapter.POST(req('/api/admin/pr-studio/platform-adapter', { text: 'x'.repeat(30), platform: 'dzen' })),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(401);
    const { admin: _admin, ...work } = h;
    for (const [name, f] of Object.entries(work)) expect(f, name).not.toHaveBeenCalled();
  });
});

describe('материалы', () => {
  it('список: вид по умолчанию — очередь; неизвестный вид — 400; сбой базы — 500 словами', async () => {
    h.list.mockResolvedValue({ materials: [], pending: 0, lintContext: { forbiddenTourSlugs: [] } });
    expect((await materials.GET(req('/api/admin/pr-studio/materials'))).status).toBe(200);
    expect(h.list).toHaveBeenLastCalledWith(['pending_approval']);
    await materials.GET(req('/api/admin/pr-studio/materials?view=drafts'));
    expect(h.list).toHaveBeenLastCalledWith(['idea', 'draft']);
    expect((await materials.GET(req('/api/admin/pr-studio/materials?view=чужой'))).status).toBe(400);
    h.list.mockRejectedValue(new Error('connection refused'));
    const res = await materials.GET(req('/api/admin/pr-studio/materials'));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Материалы не прочитались');
  });

  it('создание: Zod называет ошибку словами; площадка вне списка не проходит', async () => {
    const short = await materials.POST(req('/api/admin/pr-studio/materials', { ...MATERIAL, title: 'я' }));
    expect(short.status).toBe(400);
    expect((await short.json()).error).toBe('Заголовок — не короче 3 знаков');
    expect((await materials.POST(req('/api/admin/pr-studio/materials', { ...MATERIAL, target_platform: 'vk' }))).status).toBe(400);
    expect(h.create).not.toHaveBeenCalled();
    h.create.mockResolvedValue({ id: 7 });
    const ok = await materials.POST(req('/api/admin/pr-studio/materials', MATERIAL));
    expect(ok.status).toBe(201);
    expect(h.create.mock.calls[0][0]).toMatchObject({ title: 'Зимняя рыбалка', to_queue: false, is_partner_material: false, linked_tour_ids: [] });
  });

  it('одобрение: кто одобрил — из входа, не из тела; блокирующее нарушение — 422 с линтером', async () => {
    h.approve.mockResolvedValue({ state: 'ok', material: { id: 1, status: 'approved' } });
    const ok = await material.PATCH(req('/x', { action: 'approve', approved_by: 'самозванец', userId: 'чужой' }, 'PATCH'), id('1'));
    expect(ok.status).toBe(200);
    expect(h.approve).toHaveBeenCalledWith(1, 'admin-1');

    h.approve.mockResolvedValue({ state: 'blocked', lint: LINT_BAD });
    const blocked = await material.PATCH(req('/x', { action: 'approve' }, 'PATCH'), id('1'));
    expect(blocked.status).toBe(422);
    const body = await blocked.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('Одобрить нельзя: блокирующих нарушений — 1');
    expect(body.lint.blocking[0].ruleId).toBe('required-disclaimer');
  });

  it('правка, архив и отказы: 404, 409 словами, 400 на неверный номер и действие', async () => {
    h.update.mockResolvedValue({ state: 'ok', material: { id: 1 } });
    const seen = '2026-12-27T01:00:00.123Z';
    const save = () => material.PATCH(req('/x', { action: 'save', material: MATERIAL, seen_updated_at: seen }, 'PATCH'), id('1'));
    expect((await save()).status).toBe(200);
    expect(h.update.mock.calls[0][0]).toBe(1);
    expect(h.update.mock.calls[0][2]).toBe(seen);
    expect((await material.PATCH(req('/x', { action: 'save', material: MATERIAL }, 'PATCH'), id('1'))).status).toBe(400);
    expect(h.update).toHaveBeenCalledTimes(1);
    h.update.mockResolvedValue({ state: 'stale', status: 'approved' });
    const stale = await save();
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toMatch(/материал изменился.*сейчас он одобрен/);
    h.archive.mockResolvedValue({ state: 'locked', status: 'published' });
    const locked = await material.PATCH(req('/x', { action: 'archive' }, 'PATCH'), id('1'));
    expect(locked.status).toBe(409);
    expect((await locked.json()).error).toBe('Материал уже опубликован — действие не выполнено');
    h.archive.mockResolvedValue({ state: 'not_found' });
    expect((await material.PATCH(req('/x', { action: 'archive' }, 'PATCH'), id('9'))).status).toBe(404);
    expect((await material.PATCH(req('/x', { action: 'archive' }, 'PATCH'), id('1; DROP'))).status).toBe(400);
    expect((await material.PATCH(req('/x', { action: 'publish' }, 'PATCH'), id('1'))).status).toBe(400);
    h.approve.mockRejectedValue(new Error('deadlock'));
    expect((await material.PATCH(req('/x', { action: 'approve' }, 'PATCH'), id('1'))).status).toBe(500);
  });
});

describe('реестр', () => {
  it('разбор не пишет; запись требует подтверждённых ключей', async () => {
    h.preview.mockResolvedValue({ records: [], skipped: [], unparsed: [], duplicates: 0 });
    expect((await registry.POST(req('/x', { action: 'preview', text: '- строка' }))).status).toBe(200);
    expect(h.apply).not.toHaveBeenCalled();
    const noKeys = await registry.POST(req('/x', { action: 'apply', text: '- строка', source_keys: [] }));
    expect(noKeys.status).toBe(400);
    expect((await noKeys.json()).error).toBe('Не выбрано ни одной строки');
    expect((await registry.POST(req('/x', { action: 'apply', text: '- строка' }))).status).toBe(400);
    h.apply.mockResolvedValue({ inserted: 1, updated: 0, existed: 0, skipped: 0, unknown: 0 });
    expect((await registry.POST(req('/x', { action: 'apply', text: '- строка', source_keys: ['k1'] }))).status).toBe(200);
    expect(h.apply).toHaveBeenLastCalledWith('- строка', ['k1'], []);
    const updates = [{ id: 7, fields: ['title', 'utmSets'] }];
    expect((await registry.POST(req('/x', { action: 'apply', text: '- строка', updates }))).status).toBe(200);
    expect(h.apply).toHaveBeenLastCalledWith('- строка', [], updates);
    // Поля, которого загрузка не меняет, в запросе быть не может.
    expect((await registry.POST(req('/x', { action: 'apply', text: '- строка', updates: [{ id: 7, fields: ['notes'] }] }))).status).toBe(400);
    h.apply.mockRejectedValue(new Error('сбой'));
    const failed = await registry.POST(req('/x', { action: 'apply', text: '- строка', source_keys: ['k1'] }));
    expect([failed.status, (await failed.json()).error]).toEqual([500, 'Список не записан']);
  });
});

describe('предел загрузки списка', () => {
  it('400 000 знаков проходят целиком, 400 001 — отказ словами, без обрезки', async () => {
    h.preview.mockResolvedValue({ records: [], skipped: [], unparsed: [], duplicates: 0 });
    const full = 'я'.repeat(400_000);
    expect((await registry.POST(req('/x', { action: 'preview', text: full }))).status).toBe(200);
    expect(h.preview.mock.calls[0][0]).toHaveLength(400_000);
    const over = await registry.POST(req('/x', { action: 'preview', text: `${full}я` }));
    expect([over.status, (await over.json()).error]).toEqual([400, 'Список длиннее 400 000 знаков']);
    expect(h.preview).toHaveBeenCalledTimes(1);
  });
});

describe('аналитика', () => {
  it('период по умолчанию — 30 дней; чужой период — 400; площадка доходит до счёта', async () => {
    h.analytics.mockResolvedValue({ days: 30 });
    expect((await analytics.GET(req('/x'))).status).toBe(200);
    expect(h.analytics).toHaveBeenLastCalledWith(30, null);
    await analytics.GET(req('/x?days=7&platform=vk'));
    expect(h.analytics).toHaveBeenLastCalledWith(7, 'vk');
    expect((await analytics.GET(req('/x?days=14'))).status).toBe(400);
    expect(h.analytics).toHaveBeenCalledTimes(2);
  });
});

describe('факты и карточки', () => {
  it('пустой запрос — 400; площадка и кампания доходят до сборщика', async () => {
    const empty = await factBuilder.POST(req('/x', { platform: 'dzen' }));
    expect([empty.status, (await empty.json()).error]).toEqual([400, 'Выберите тур, место или обстановку']);
    expect((await factBuilder.POST(req('/x', { tour_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9], platform: 'dzen' }))).status).toBe(400);
    h.facts.mockResolvedValue({ text: 'факты' });
    expect((await factBuilder.POST(req('/x', { tour_ids: [5], include_safety: true, platform: 'max', campaign: 'zima' }))).status).toBe(200);
    expect(h.facts).toHaveBeenCalledWith({ tourIds: [5], placeIds: [], includeSafety: true, platform: 'max', campaign: 'zima' });
    expect((await cards.GET(req('/api/admin/pr-studio/cards?q=м'))).status).toBe(400);
    h.cards.mockResolvedValue([]);
    expect((await cards.GET(req('/api/admin/pr-studio/cards?q=мыс'))).status).toBe(200);
  });
});

describe('помощники', () => {
  const FACTS = 'Факты из базы Ведара: тур, цена 15 000 ₽.';

  it('каждый отказ — свой ответ; текст при отказе не меняется', async () => {
    h.viral.mockResolvedValue({ state: 'budget_stopped' });
    const budget = await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }));
    expect(budget.status).toBe(429);
    expect((await budget.json()).error).toContain('Суточный предел расхода');
    h.viral.mockResolvedValue({ state: 'unavailable' });
    expect((await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }))).status).toBe(503);
    h.viral.mockResolvedValue({ state: 'rejected', reasons: ['в ответе цена, которой нет в исходном тексте: 12000'] });
    const rejected = await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }));
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).reasons).toEqual(['в ответе цена, которой нет в исходном тексте: 12000']);
    h.viral.mockResolvedValue({ state: 'has_contacts' });
    const contacts = await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }));
    expect(contacts.status).toBe(422);
    expect((await contacts.json()).error).toContain('телефон или почта');
    expect((await viral.POST(req('/x', { facts: 'мало', platform: 'dzen' }))).status).toBe(400);
    expect(h.viral).toHaveBeenCalledTimes(4);
  });

  it('заход: список запрещённых туров читается до модели и уходит помощнику; не прочитался — модель не зовётся (ревью #4667)', async () => {
    h.viral.mockReset();
    h.viral.mockResolvedValue({ state: 'ok', draft: { title: 'т', lead: 'л', checklist: [], mistakes: [], question: '' }, lint: { ok: true, blocking: [], warnings: [] }, style: [] });
    expect((await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }))).status).toBe(200);
    expect(h.viral).toHaveBeenCalledWith(expect.objectContaining({ platform: 'dzen', forbiddenTourSlugs: ['zapret'] }));

    h.viral.mockClear();
    h.lintCtx.mockRejectedValueOnce(new Error('база не ответила'));
    const failed = await viral.POST(req('/x', { facts: FACTS, platform: 'dzen' }));
    expect(failed.status).toBe(500);
    expect(h.viral).not.toHaveBeenCalled();
  });

  it('адаптация: список запрещённых туров читается до модели; не прочитался — модель не зовётся', async () => {
    h.adapt.mockResolvedValue({ state: 'ok', text: 'готово', prepared: 'подготовлено', lint: { ok: true, blocking: [], warnings: [] }, style: [], disclaimerAdded: true });
    const ok = await adapter.POST(req('/x', { text: 'Текст материала о зимней рыбалке.', platform: 'max', campaign: 'zima' }));
    expect(ok.status).toBe(200);
    expect(h.adapt).toHaveBeenCalledWith(expect.objectContaining({ platform: 'max', campaign: 'zima', forbiddenTourSlugs: ['zapret'], isPartnerMaterial: false }));

    h.adapt.mockResolvedValue({ state: 'rejected', reasons: ['из ответа пропала ссылка: https://vedarai.ru/x'], prepared: 'подготовлено' });
    const rejected = await adapter.POST(req('/x', { text: 'Текст материала о зимней рыбалке.', platform: 'max' }));
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({ success: false, prepared: 'подготовлено', reasons: [expect.stringContaining('пропала ссылка')] });

    h.adapt.mockClear();
    h.lintCtx.mockRejectedValue(new Error('база'));
    expect((await adapter.POST(req('/x', { text: 'Текст материала о зимней рыбалке.', platform: 'max' }))).status).toBe(500);
    expect(h.adapt).not.toHaveBeenCalled();
  });
});
