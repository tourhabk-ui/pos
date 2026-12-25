/**
 * Ответ агенту в A2A: цена тура, названного в ответе, сверяется с каталогом.
 *
 * Выгрузка диалогов A2A 24.12: у тура «Зеленовские озерки» цена в каталоге
 * есть, а в ответе агенту она менялась на «цену не подтверждаю»: проверка
 * ответа в A2A получала только вывод инструментов, а модель назвала цену по
 * данным хода, инструмента не вызывая. В Telegram, MAX и на сайте проверка
 * получает ещё и цены туров, названных в ответе.
 *
 * Вопрос сцен — сравнение туров: к обычному ответу код сам дописывает туры из
 * каталога, и их строки становятся источником цены. К сравнению он не
 * дописывает ничего, и цена остаётся без источника.
 *
 * Сцены идут вызовом answerAgentMessage: модель и база подменены, проверка
 * ответа настоящая.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { waterfall, query } = vi.hoisted(() => ({ waterfall: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...orig, callToolsWaterfall: (...a: unknown[]) => waterfall(...a) };
});
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: vi.fn() }));

import { OFFER_PRICE_LINE } from '@/lib/kuzmich/offer-claim-guard';

/** Строка тура, как её отдаёт SELECT каталога. */
const TOUR = {
  id: 7, title: 'Зеленовские озерки', base_price: 4500, price_unit: 'per_person', multi_day_count: null,
  activity_type: 'hot_springs', location_name: null, duration_type: null, duration_hours: null,
  season_start: null, season_end: null, available_slots: null, next_available_date: null,
  short_description: null, has_schedule: false, has_details: true, operator_name: 'Край Вулканов',
  description: null, program_text: null, main_place_name: null, main_place_type: null,
};
/** Запрос каталога туров узнаётся по колонке, которой нет в других запросах хода. */
const isCatalog = (sql: unknown) => String(sql).includes('any_day_open');

/** Свежий модуль на каждую сцену: каталог туров кэшируется в модуле. */
async function answer(reply: string, catalog: 'есть' | 'не прочитался'): Promise<{ ok: boolean; text: string }> {
  vi.resetModules();
  query.mockReset();
  query.mockImplementation(async (sql: unknown) => {
    if (!isCatalog(sql)) return { rows: [] };
    if (catalog === 'не прочитался') throw new Error('база в тесте закрыта');
    return { rows: [TOUR] };
  });
  waterfall.mockReset();
  waterfall.mockResolvedValue({ content: reply, provider: 'test' });
  const { answerAgentMessage } = await import('@/lib/a2a/chat');
  // Сравнение туров: к такому ответу туры из каталога не дописываются, и вывода инструмента с ценой в ходе нет.
  return answerAgentMessage('Сравни тур на Зеленовские озерки и тур на Горелый по цене', []);
}

describe('A2A: цена названного тура сверяется с каталогом', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('цена из каталога остаётся, хотя инструмент не вызывался', async () => {
    const out = await answer('Тур «Зеленовские озерки» стоит 4 500 ₽ с человека.', 'есть');
    expect(out.ok).toBe(true);
    expect(out.text).toContain('Тур «Зеленовские озерки» стоит 4 500 ₽ с человека.');
    expect(out.text).not.toContain(OFFER_PRICE_LINE);
  });

  it('другая сумма у того же тура не проходит', async () => {
    const out = await answer('Тур «Зеленовские озерки» стоит 9 000 ₽ с человека.', 'есть');
    expect(out.ok).toBe(true);
    expect(out.text).not.toContain('9 000');
  });

  it('каталог не прочитался — цена не подтверждена, ответ уходит', async () => {
    const out = await answer('Тур «Зеленовские озерки» стоит 4 500 ₽ с человека.', 'не прочитался');
    expect(out.ok).toBe(true);
    expect(out.text).not.toContain('4 500');
    expect(out.text).toContain(OFFER_PRICE_LINE);
  });

  it('поиск туров в ответе упал — ответ уходит, цена не подтверждена, отказ записан в лог', async () => {
    vi.doMock('@/lib/ai/answer-tours', () => ({ answerTours: () => Promise.reject(new Error('поиск туров в тесте сломан')) }));
    try {
      const out = await answer('Тур «Зеленовские озерки» стоит 4 500 ₽ с человека.', 'есть');
      expect(out.ok).toBe(true);
      expect(out.text).not.toContain('4 500');
      expect(out.text).toContain(OFFER_PRICE_LINE);
      const logged = vi.mocked(console.error).mock.calls.map((call) => call.join(' '));
      expect(logged.some((line) => line.includes('[a2a] туры, названные в ответе, не прочитались'))).toBe(true);
    } finally {
      vi.doUnmock('@/lib/ai/answer-tours');
    }
  });
});
