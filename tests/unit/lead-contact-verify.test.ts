/**
 * Подтверждение контакта заявки с формы (1551, правило владельца 11.12,
 * «да» 14.12): ключ lv_, ссылки в ботов, тексты, условие «отпущена», и что
 * двери и боты подключены. Сторож — по исходникам там, где поведение держит
 * SQL; запись в базе — tests/integration/lead-contact-verify.pg.test.ts.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';
import { repoCodeFiles } from '../helpers/repo-code';
import {
  LEAD_RELEASED_SQL,
  LEAD_VERIFY_START_PREFIX,
  contactVerifyForEntry,
  leadReleasedSql,
  leadVerifyAgentLine,
  leadVerifyLinks,
  leadVerifyReplyText,
  leadVerifyTokenFromStart,
} from '@/lib/leads/contact-verify';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const KEY = 'A'.repeat(16) + 'b_-9'.repeat(4);

describe('ключ lv_ и ссылки', () => {
  it('ключ из «Старта» и из набранного текста; чужое и битое — null', () => {
    expect(KEY).toHaveLength(32);
    expect(leadVerifyTokenFromStart(`lv_${KEY}`)).toBe(KEY);
    expect(leadVerifyTokenFromStart(`/start lv_${KEY}`)).toBe(KEY);
    expect(leadVerifyTokenFromStart(`/start@kuzmichai_bot lv_${KEY}`)).toBe(KEY);
    expect(leadVerifyTokenFromStart(`  lv_${KEY}  `)).toBe(KEY);
    expect(leadVerifyTokenFromStart(`sq_${KEY}`)).toBeNull();
    expect(leadVerifyTokenFromStart(`lv_${KEY}x`)).toBeNull();
    expect(leadVerifyTokenFromStart('lv_короткий')).toBeNull();
    expect(leadVerifyTokenFromStart(`lv_${KEY} ещё слово`)).toBeNull();
    expect(leadVerifyTokenFromStart('')).toBeNull();
  });

  it('ссылки в MAX и Telegram с одним аргументом; код — тот же аргумент текстом', () => {
    const l = leadVerifyLinks(KEY, 'https://max.ru/id4101147649_bot/', '@kuzmichai_bot');
    expect(l.max_link).toBe(`https://max.ru/id4101147649_bot?start=${LEAD_VERIFY_START_PREFIX}${KEY}`);
    expect(l.telegram_link).toBe(`https://t.me/kuzmichai_bot?start=lv_${KEY}`);
    expect(l.code).toBe(`lv_${KEY}`);
    // Telegram принимает в start не больше 64 знаков [A-Za-z0-9_-].
    expect(l.code.length).toBeLessThanOrEqual(64);
    expect(l.code).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('кто подтверждён при записи', () => {
  it('чат Кузьмича в Telegram и MAX — контакт из мессенджера; MCP, A2A, сайт — требуют подтверждения', () => {
    expect(contactVerifyForEntry('kuzmich-tg')).toBe('telegram');
    expect(contactVerifyForEntry('kuzmich-max')).toBe('max');
    for (const e of ['mcp', 'a2a', 'kuzmich-web', null, undefined, 'что-то']) {
      expect(contactVerifyForEntry(e)).toBe('required');
    }
  });
});

describe('условие «отпущена адресатам»', () => {
  it('без псевдонима и с ним', () => {
    expect(LEAD_RELEASED_SQL).toBe('(contact_verify_required IS NOT TRUE OR contact_verified_at IS NOT NULL)');
    expect(leadReleasedSql('l')).toBe('(l.contact_verify_required IS NOT TRUE OR l.contact_verified_at IS NOT NULL)');
  });

  it('держат кабинет, очередь и передачу через сутки', () => {
    const own = read('lib/leads/ownership.ts');
    expect(own).toMatch(/OR operator_id IS NULL\) AND \$\{LEAD_RELEASED_SQL\}/);
    expect(own).toMatch(/AND operator_id = \$\$\{nextIdx\} AND \$\{LEAD_RELEASED_SQL\}/);
    const scope = read('lib/leads/followup-scope.ts');
    const silent = scope.slice(scope.indexOf('export const ADDRESSEE_SILENT_LEAD_SQL'), scope.indexOf('/** Заявка на группу после отказа адресата'));
    expect(silent).toContain('${LEAD_RELEASED_SQL}');
    // Сутки молчания считаются от подтверждения: до него адресат заявки не видел.
    expect(silent).toContain("kamchatkaWorkingTimeSql('COALESCE(leads.contact_verified_at, leads.created_at)', 'NOW()')");
    const where = scope.slice(scope.indexOf('const FOLLOWUP_LEADS_WHERE'), scope.indexOf('export const legacyAtManagerSql'));
    expect(where).toContain('AND ${LEAD_RELEASED_SQL}');
  });
});

/**
 * Перепись читателей: запрос к заявкам с адресатом обязан ответить, что он
 * делает с неподтверждённой. Повод — 30.12: условие стояло у списка заявок, а
 * «Входящие», клиенты и кабинет гида показывали её партнёру сразу. Поведение
 * держит сцена `tests/integration/lead-contact-verify.pg.test.ts`.
 */
const READS_UNRELEASED: Readonly<Record<string, string>> = {
  'lib/analytics/widget-census.ts': 'перепись администратора, только числа',
  'lib/leads/unowned-access-census.ts': 'перепись администратора, только числа',
  'lib/manager-queue/queue.ts': 'очередь менеджера Ведара',
  'lib/max/admin-actions.ts': 'чат администратора',
  'lib/mcp/change-request.ts': 'сам клиент по ключу; партнёру пишет notifyRequestOperator',
  'lib/mcp/request-status.ts': 'сам клиент по ключу',
  'lib/requests/answer-notice.ts': 'сообщение клиенту после ответа партнёра',
  'lib/requests/chat-answer.ts': 'кнопка ответа: приходит партнёру только с выданной заявкой',
  'lib/requests/my-trip-date.ts': 'сам клиент; партнёру пишет notifyRequestOperator',
  'lib/rental/request-answer-store.ts': 'сообщение клиенту после записанного ответа; сам ответ — только по выданной',
  'lib/transfers/carrier-reviews.ts': 'менеджер Ведара и отзыв после поездки',
};

/** Каждая строка запроса файла отдельно: условие в одном запросе не оправдывает соседний. */
function sqlTexts(src: string): string[] {
  const out: string[] = [];
  const walk = (n: ts.Node): void => {
    if (ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isStringLiteral(n)) {
      out.push(n.getText());
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(ts.createSourceFile('f.ts', src, ts.ScriptTarget.Latest, true));
  return out;
}

/** Запрос читает заявки по адресату: через псевдоним заявок (любой) или колонкой без псевдонима. */
function byAddressee(q: string): boolean {
  const aliases = [...q.matchAll(/\b(?:FROM|JOIN) leads(?:\s+AS)?(?:\s+([a-z_]\w*))?/g)].map((m) => m[1]).filter(Boolean);
  if (!/\b(FROM|JOIN) leads\b/.test(q)) return false;
  return /(?<![.\w])operator_id\s*=\s*(\$|ANY)/.test(q) || aliases.some((a) => new RegExp(`\\b${a}\\.operator_id`).test(q));
}

const unreleasedReaders = (src: string): string[] => sqlTexts(src)
  .filter((q) => byAddressee(q) && !/leadReleasedSql\(|LEAD_RELEASED_SQL/.test(q));

describe('читатели заявок с адресатом', () => {
  it('каждый запрос спрашивает, отпущена ли заявка, — или файл назван с причиной', () => {
    const silent = repoCodeFiles()
      .filter((f) => /^(app|lib)\/.*\.tsx?$/.test(f))
      .filter((f) => {
        const src = readFileSync(join(process.cwd(), f), 'utf8');
        // Область кабинета собирает leadScopeCond — условие выдачи внутри неё (lib/leads/ownership).
        // Разбор дорогой: сначала — есть ли в файле запрос к заявкам вообще.
        return /\b(FROM|JOIN) leads\b/.test(src) && !/leadScopeCond\(/.test(src) && unreleasedReaders(src).length > 0;
      });
    expect(silent.sort()).toEqual(Object.keys(READS_UNRELEASED).sort());
  });

  it('условие в соседнем запросе того же файла не оправдывает', () => {
    const src = "const A = `SELECT 1 FROM leads l WHERE l.operator_id = $1 AND ${leadReleasedSql('l')}`; const B = `SELECT name FROM leads l WHERE l.operator_id = $1`;";
    expect(unreleasedReaders(src)).toHaveLength(1);
    expect(unreleasedReaders('const C = `SELECT name FROM leads AS x WHERE x.operator_id = $1`;')).toHaveLength(1);
  });
});

describe('тексты', () => {
  it('ответ в боте — на каждый исход свой, без ПД', () => {
    expect(leadVerifyReplyText({ ok: true, already: false })).toContain('контакт подтверждён');
    expect(leadVerifyReplyText({ ok: true, already: true })).toContain('уже подтверждён');
    expect(leadVerifyReplyText({ ok: false, reason: 'expired' })).toContain('устарела');
    expect(leadVerifyReplyText({ ok: false, reason: 'not_found' })).toContain('не найдена');
    expect(leadVerifyReplyText({ ok: false, reason: 'db_error' })).toContain('через минуту');
  });

  it('строка агенту: обе ссылки и код; без ключа — пусто', () => {
    const l = leadVerifyLinks(KEY, 'https://max.ru/b', 'b');
    const line = leadVerifyAgentLine(l);
    expect(line).toContain(l.max_link);
    expect(line).toContain(l.telegram_link);
    expect(line).toContain(l.code);
    expect(line).toContain('только менеджер Ведара');
    expect(leadVerifyAgentLine(null)).toBe('');
  });
});

describe('двери и боты подключены', () => {
  it('форма сайта и вопрос о дате записывают заявку с требованием и выдают ссылки; лично оператору не шлют', () => {
    const leads = read('app/api/leads/route.ts');
    expect(leads).toContain("contact_verify: session.messenger ?? 'required'");
    expect(leads).toContain('const verify = await issueLeadContactVerify(leadId);');
    expect(leads).not.toContain('notifyPartnerNewLeadPersonally');
    const dq = read('app/api/leads/tour-date-question/route.ts');
    expect(dq).toContain('issueLeadContactVerify(outcome.leadId)');
    expect(dq).not.toContain('notifyPartnerNewLeadPersonally');
    expect(read('lib/requests/tour-date-question.ts')).toContain("contact_verify: input.verifiedVia ?? 'required'");
  });

  it('MCP: обе пишущие заявки — с требованием и строкой агенту', () => {
    const mcp = read('app/api/mcp/route.ts');
    expect(mcp.match(/contact_verify: 'required'/g)?.length).toBe(2);
    expect(mcp.match(/leadVerifyAgentLine\(verify\)/g)?.length).toBe(2);
  });

  it('заявки Кузьмича из мессенджера записываются подтверждёнными', () => {
    expect(read('app/api/telegram/webhook/route.ts')).toContain("contact_verify: 'telegram'");
    expect(read('app/api/max/kuzmich/route.ts')).toContain("contact_verify: 'max'");
  });

  it('боты принимают lv_: MAX — «Старт» и текст, Telegram — только личный чат', () => {
    const max = read('app/api/max/kuzmich/route.ts');
    expect(max.match(/verifyLeadContact\([a-zA-Z]+, 'max'\)/g)?.length).toBe(2);
    const tg = read('app/api/telegram/webhook/route.ts');
    const at = tg.indexOf("verifyLeadContact(verifyKey, 'telegram')");
    expect(at).toBeGreaterThan(-1);
    const before = tg.slice(tg.lastIndexOf("if (chatType === 'private') {", at), at);
    expect(before).toContain('leadVerifyTokenFromStart(text)');
  });

  it('копия без ПД: сигнал о подтверждении — один и тот же текст в MAX и в Telegram, без имени и телефона', () => {
    const svc = read('lib/leads/contact-verify-service.ts');
    expect(svc).toContain('sendPdAlert({ text, stub: text })');
    const block = svc.slice(svc.indexOf("const text = ["), svc.indexOf('sendPdAlert({ text, stub: text })'));
    expect(block).not.toMatch(/lead\.(name|phone|comment)/);
  });
});

// ── Сервис на подменённой базе ───────────────────────────────────────────────
const h = vi.hoisted(() => ({
  query: vi.fn(),
  personal: vi.fn(),
  record: vi.fn(),
  alert: vi.fn(),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.query } }));
vi.mock('@/lib/notifications/lead-notify', () => ({ notifyPartnerNewLeadPersonally: h.personal }));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: h.record }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.alert }));
vi.mock('@/lib/partners/channel-link', () => ({ maxBot: () => 'https://max.ru/vedar_bot', telegramBot: () => 'kuzmichai_bot' }));

describe('contact-verify-service', () => {
  beforeEach(() => {
    h.query.mockReset(); h.personal.mockReset(); h.record.mockReset(); h.alert.mockReset();
    h.personal.mockResolvedValue({ state: 'delivered', channel: 'max' });
    h.record.mockResolvedValue(true);
    h.alert.mockResolvedValue({ channel: 'max', delivered: true, reason: 'ok' });
  });

  it('ключ выдаётся только заявке с требованием; в базу — хэш, не ключ', async () => {
    const { issueLeadContactVerify, hashLeadVerifyToken } = await import('@/lib/leads/contact-verify-service');
    h.query.mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const links = await issueLeadContactVerify('lead-1');
    expect(links?.max_link).toMatch(/^https:\/\/max\.ru\/vedar_bot\?start=lv_[A-Za-z0-9_-]{32}$/);
    const token = links!.code.slice(3);
    const [sql, params] = h.query.mock.calls[0]!;
    expect(sql).toMatch(/contact_verify_required = TRUE/);
    expect(sql).toMatch(/contact_verified_at IS NULL/);
    expect(params).toEqual(['lead-1', hashLeadVerifyToken(token), 7]);
    expect(JSON.stringify(params)).not.toContain(token);

    h.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    expect(await issueLeadContactVerify('lead-old')).toBeNull();
    h.query.mockRejectedValueOnce(Object.assign(new Error('нет базы'), { code: '08006' }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await issueLeadContactVerify('lead-x')).toBeNull();
  });

  it('подтверждение адресованной: один раз, затем лично адресату и сигнал без ПД', async () => {
    const { verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    h.query
      .mockResolvedValueOnce({ rows: [{ id: 'lead-1', operator_id: 'op-1', name: 'Анна', phone: '+79990000000', comment: 'Толбачик', route_title: 'Толбачик', source_url: 'https://vedarai.ru/mestechko', source_data: { source: 'operator_page' }, is_self: false, pd_consent_source: 'web-form' }] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await verifyLeadContact(KEY, 'telegram')).toEqual({ ok: true, already: false });
    expect(h.query.mock.calls[0]![1]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), 'telegram']);
    expect(h.query.mock.calls[1]![0]).toMatch(/'contact_verified'/);
    await vi.waitFor(() => expect(h.alert).toHaveBeenCalledTimes(1));
    expect(h.personal).toHaveBeenCalledWith(expect.objectContaining({ operatorId: 'op-1', leadId: 'lead-1', name: 'Анна', phone: '+79990000000' }));
    expect(h.record).toHaveBeenCalledWith('lead-1', 'op-1', { state: 'delivered', channel: 'max' });
    const sent = h.alert.mock.calls[0]![0] as { text: string; stub: string };
    expect(sent.text).toBe(sent.stub);
    expect(sent.text).not.toContain('Анна');
    expect(sent.text).not.toContain('+79990000000');
    expect(sent.text).toContain('Telegram');
  });

  it('ничейная: адресату никто, очередь подберёт; повтор — «уже», устаревшая — «устарела», нет — «не найдена»', async () => {
    const { verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    h.query
      .mockResolvedValueOnce({ rows: [{ id: 'lead-2', operator_id: null, name: 'Иван', phone: '+79991112233', comment: null, route_title: null, source_url: null, source_data: null, is_self: false, pd_consent_source: 'web-form' }] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await verifyLeadContact(KEY, 'max')).toEqual({ ok: true, already: false });
    await vi.waitFor(() => expect(h.alert).toHaveBeenCalledTimes(1));
    expect(h.personal).not.toHaveBeenCalled();

    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ verified: true, expired: false }] });
    expect(await verifyLeadContact(KEY, 'max')).toEqual({ ok: true, already: true });
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ verified: false, expired: true }] });
    expect(await verifyLeadContact(KEY, 'max')).toEqual({ ok: false, reason: 'expired' });
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect(await verifyLeadContact(KEY, 'max')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('своя проба (is_self) адресату не уходит и после подтверждения', async () => {
    const { verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    h.query
      .mockResolvedValueOnce({ rows: [{ id: 'lead-3', operator_id: 'op-1', name: 'Я', phone: '+79990000001', comment: null, route_title: null, source_url: null, source_data: null, is_self: true, pd_consent_source: 'web-form' }] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await verifyLeadContact(KEY, 'max')).toEqual({ ok: true, already: false });
    await vi.waitFor(() => expect(h.alert).toHaveBeenCalledTimes(1));
    expect(h.personal).not.toHaveBeenCalled();
  });
});
