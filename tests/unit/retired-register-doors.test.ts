/**
 * #3958, шаг 1, второй PR: два мёртвых входа регистрации партнёра сняты.
 *
 * `POST /api/auth/register-operator` и `POST /api/partners/register` интерфейс
 * не звал; регистрация партнёра — одной дверью `POST /api/auth/register`.
 * Решение в #3957: входы отвечают 410 и считают каждый вызов без ПД; удалить
 * совсем — отдельным PR, если за 14 дней на проде ни одного вызова.
 *
 * Судится вызовом: 410 словами со ссылкой на /operators/join; в базу —
 * только счётчик (сутки и адрес), ни пользователя, ни карточки, ни тела
 * запроса; отказ счёта ответ не меняет и пишется в лог с SQLSTATE.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn(), connect: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: db.query, connect: db.connect } }));

import { POST as registerOperator, REGISTER_OPERATOR_RETIRED_TEXT } from '@/app/api/auth/register-operator/route';
import { POST as partnersRegister, PARTNERS_REGISTER_RETIRED_TEXT } from '@/app/api/partners/register/route';
import { RETIRED_HIT_SQL } from '@/lib/http/retired-route';

beforeEach(() => {
  db.query.mockReset();
  db.connect.mockReset();
  db.query.mockResolvedValue({ rows: [], rowCount: 1 });
});

describe('снятые входы регистрации партнёра', () => {
  it.each([
    ['/api/auth/register-operator', registerOperator, REGISTER_OPERATOR_RETIRED_TEXT],
    ['/api/partners/register', partnersRegister, PARTNERS_REGISTER_RETIRED_TEXT],
  ] as const)('%s: 410 словами, в базу — только счётчик вызова', async (path, post, text) => {
    const res = await post();
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ success: false, error: text });
    expect(text).toMatch(/\/operators\/join/);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query).toHaveBeenCalledWith(RETIRED_HIT_SQL, [path]);
    // Ни транзакции, ни пользователя, ни карточки партнёра.
    expect(db.connect).not.toHaveBeenCalled();
  });

  it('счётчик — сутки и адрес; тела запроса, адреса клиента и человека в нём нет', () => {
    expect(RETIRED_HIT_SQL).toMatch(/INSERT INTO retired_route_hits \(day, path\) VALUES \(CURRENT_DATE, \$1\)/);
    expect(RETIRED_HIT_SQL).not.toMatch(/\$2/);
  });

  it('счёт не записался — ответ тот же 410, отказ в логе с адресом и SQLSTATE', async () => {
    db.query.mockRejectedValueOnce(Object.assign(new Error('нет таблицы'), { code: '42P01' }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await registerOperator();
    expect(res.status).toBe(410);
    expect(errors).toHaveBeenCalledWith('[retired-route] вызов снятого адреса не записан', '/api/auth/register-operator', '42P01');
    errors.mockRestore();
  });
});
