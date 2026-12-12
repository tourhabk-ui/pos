/**
 * Safety Self-Check называет, какая проверка красная.
 *
 * 06.12 Watchdog: «Safety Self-Check — 6 прогонов подряд без результата,
 * причина пропуска не записана». Прогон `partial` (warn-проверка на живых
 * данных), а в журнал уезжал один статус. Тот же класс, что у eval Кузьмича.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { selfCheckRunMetadata, type SafetyCheck } from '@/lib/safety/safety-selfcheck';
import { findFruitlessCrons, formatFruitlessCrons } from '@/lib/agents/cron-fruitless';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';

const ok = (id: string): SafetyCheck => ({ id, level: 'warn', pass: true, detail: 'ok' });

describe('selfCheckRunMetadata', () => {
  it('зелёный прогон: причины нет, а не заглушка', () => {
    const m = selfCheckRunMetadata([ok('a'), ok('b')]);
    expect(m.skip_reason).toBeNull();
    expect(m.failed_checks).toEqual([]);
    expect(m.empty_reasons).toEqual([]);
  });

  it('красная warn-проверка названа по id и с деталью', () => {
    const m = selfCheckRunMetadata([
      ok('a'),
      { id: 'mchs_routes_have_phone', level: 'warn', pass: false, detail: '2 из 40 МЧС-маршрутов без телефона' },
    ]);
    expect(m.skip_reason).toBe('safety_warn_failed');
    expect(m.failed_checks).toEqual(['mchs_routes_have_phone']);
    expect(m.empty_reasons[0]).toBe('mchs_routes_have_phone: 2 из 40 МЧС-маршрутов без телефона');
  });

  it('критичный провал идёт первым и даёт свой код', () => {
    const m = selfCheckRunMetadata([
      { id: 'w', level: 'warn', pass: false, detail: 'w' },
      { id: 'c', level: 'critical', pass: false, detail: 'c' },
    ]);
    expect(m.skip_reason).toBe('safety_critical_failed');
    expect(m.failed_checks).toEqual(['c', 'w']);
  });

  it('оба кода имеют человеческое имя', () => {
    expect(SKIP_REASON_LABELS.safety_warn_failed).toBeTruthy();
    expect(SKIP_REASON_LABELS.safety_critical_failed).toBeTruthy();
  });
});

describe('роут пишет свидетельство в журнал', () => {
  it('logAgentRun получает metadata из selfCheckRunMetadata', () => {
    const src = readFileSync(join(process.cwd(), 'app/api/cron/safety-check/route.ts'), 'utf-8');
    expect(src).toMatch(/metadata:\s*selfCheckRunMetadata\(report\.checks\)/);
  });

  it('алерт Watchdog теперь называет проверку вместо «не записана»', () => {
    const entry = CRON_REGISTRY.filter((e) => e.key === 'safety-check');
    const m = selfCheckRunMetadata([
      { id: 'safety_profiles_present', level: 'warn', pass: false, detail: '0 профилей безопасности мест' },
    ]);
    const now = Date.parse('2026-12-06T12:00:00Z');
    const rows = [0, 1, 2].map((i) => ({
      agent_id: 'safety-check',
      status: 'partial',
      ended_at: new Date(now - i * 6 * 3_600_000).toISOString(),
      skip_reason: m.skip_reason,
      detail: m.empty_reasons[0],
    }));
    rows.push({ agent_id: 'safety-check', status: 'success', ended_at: new Date(now - 40 * 3_600_000).toISOString(), skip_reason: null, detail: '' });
    const text = formatFruitlessCrons(findFruitlessCrons(entry, rows, now));
    expect(text).not.toContain('причина пропуска не записана');
    expect(text).toContain('safety_profiles_present');
  });
});
