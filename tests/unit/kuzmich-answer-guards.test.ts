/**
 * Один выход ответа Кузьмича — сами правила (аудит 15.10, пункт 1.14):
 * порядок сторожей, километраж против данных хода, блок 112 только когда его
 * ещё не отдали, поправки хвостом для уже показанного текста. Что каждая
 * поверхность этим выходом пользуется — kuzmich-guards-all-surfaces.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));

import {
  finishKuzmichAnswer, correctShownAnswer, groundingContext, SHOWN_BANNED_ADVICE_CORRECTION,
} from '@/lib/kuzmich/answer-guards';
import { DISTANCE_HONEST_LINE } from '@/lib/kuzmich/distance-guard';
import { OFFER_HONEST_LINE } from '@/lib/kuzmich/offer-claim-guard';
import { DELIVERY_HONEST_LINE } from '@/lib/kuzmich/delivery-claim-guard';
import { recordSafetyReview } from '@/lib/kuzmich/safety-review-log';
import type { ToolRun } from '@/lib/agents/eval/grounding';

const KM = 'От Петропавловска до озера около 400 км.';
const LOST = 'Мы заблудились, что делать?';
const SOS_HEAD = 'ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ:';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('finishKuzmichAnswer', () => {
  it('длинный ряд пробелов проверки получают одним: на нём они считали секундами', () => {
    for (const space of ['\u00a0', '\u3000', ' \u202f']) {
      const out = finishKuzmichAnswer({ surface: 'web', answer: `Озеро${space.repeat(300)}красивое.`, question: 'Какое озеро?', toolRuns: [], context: '' });
      expect(out.text).toContain('Озеро красивое.');
    }
    // Отступ в списке — не длинный ряд
    expect(finishKuzmichAnswer({ surface: 'web', answer: 'Озёра:\n  - Курильское', question: 'Какие озёра?', toolRuns: [], context: '' }).text).toContain('\n  - Курильское');
  });

  it('километраж без числа в данных вырезается и заменяется честной строкой', () => {
    const out = finishKuzmichAnswer({ surface: 'web', answer: `Озеро красивое. ${KM}`, question: 'Далеко?', toolRuns: [], context: '' });
    expect(out.text).not.toContain('400 км');
    expect(out.text).toContain(DISTANCE_HONEST_LINE);
    expect(out.text).toContain('Озеро красивое.');
    expect(out.distanceRemoved).toEqual([KM]);
  });

  it('то же число в контексте хода или в выводе инструмента с данными — опора есть, текст цел', () => {
    const inContext = finishKuzmichAnswer({ surface: 'web', answer: KM, question: 'Далеко?', toolRuns: [], context: 'Расстояние от Петропавловска: 400 км' });
    expect(inContext.text).toBe(KM);
    const runs: ToolRun[] = [{ name: 'get_place_info', producedData: true, output: 'до озера 400 км по трассе' }];
    expect(finishKuzmichAnswer({ surface: 'web', answer: KM, question: 'Далеко?', toolRuns: runs, context: '' }).text).toBe(KM);
  });

  it('инструмент, не принёсший данных, километраж не обосновывает', () => {
    const runs: ToolRun[] = [{ name: 'get_place_info', producedData: false, output: 'Места нет в справочнике. 400 км' }];
    expect(groundingContext(runs, '')).toBe('');
    expect(finishKuzmichAnswer({ surface: 'a2a', answer: KM, question: 'Далеко?', toolRuns: runs, context: '' }).text).toContain(DISTANCE_HONEST_LINE);
  });

  it('порядок: правки текста модели, потом блок 112 перед ним — сторожа блок 112 не судят', () => {
    const out = finishKuzmichAnswer({ surface: 'telegram', answer: `${KM} Заявка передана оператору.`, question: LOST, toolRuns: null, context: '' });
    expect(out.emergency).toBe(true);
    expect(out.text.startsWith(SOS_HEAD)).toBe(true);
    expect(out.text).toContain(DISTANCE_HONEST_LINE);
    expect(out.text).toContain(DELIVERY_HONEST_LINE);
  });

  it('sos: false — блок уже отдан (стрим): второго нет, правки — есть', () => {
    const out = finishKuzmichAnswer({ surface: 'web-stream', answer: KM, question: LOST, toolRuns: [], context: '', sos: false });
    expect(out.emergency).toBe(false);
    expect(out.text).not.toContain(SOS_HEAD);
    expect(out.text).toContain(DISTANCE_HONEST_LINE);
  });

  it('язык блока 112 — язык окна (виджет)', () => {
    const out = finishKuzmichAnswer({ surface: 'widget', answer: 'Stay together.', question: 'We are lost, help', toolRuns: [], context: '', lang: 'en' });
    expect(out.text.startsWith('IF THIS IS AN EMERGENCY:')).toBe(true);
  });

  it('журнал проверок безопасности получает имя поверхности', () => {
    finishKuzmichAnswer({ surface: 'widget', answer: 'Там безопасно.', question: 'Можно?', toolRuns: [], context: '' });
    expect(recordSafetyReview).toHaveBeenCalledWith('widget', expect.anything(), []);
  });
});

describe('correctShownAnswer — текст уже у человека', () => {
  it('нечего поправлять — хвоста нет', () => {
    expect(correctShownAnswer({ surface: 'web-stream', answer: 'Озеро красивое.', question: 'Как там?', toolRuns: null, context: '' }).tail).toBe('');
  });

  it('поправки идут хвостом в порядке сторожей: расстояние, опасный совет, доставка', () => {
    const shown = `${KM} Если выйдет медведь — притворись мёртвым. Заявка передана оператору.`;
    const { tail } = correctShownAnswer({ surface: 'web-stream', answer: shown, question: 'Как там?', toolRuns: null, context: '' });
    const at = (s: string) => tail.indexOf(s);
    expect(at(DISTANCE_HONEST_LINE)).toBeGreaterThan(-1);
    expect(at(SHOWN_BANNED_ADVICE_CORRECTION)).toBeGreaterThan(at(DISTANCE_HONEST_LINE));
    expect(at(DELIVERY_HONEST_LINE)).toBeGreaterThan(at(SHOWN_BANNED_ADVICE_CORRECTION));
    // Сказанное не повторяется в поправке.
    expect(tail).not.toContain('400 км');
  });

  it('поправка сторожа безопасности дописывается и после вырезанного совета', () => {
    const shown = 'Притворись мёртвым, если что. Сейчас там безопасно.';
    const plain = 'Сейчас там безопасно.';
    const withAdvice = correctShownAnswer({ surface: 'web-stream', answer: shown, question: 'Можно?', toolRuns: null, context: '' });
    const without = correctShownAnswer({ surface: 'web-stream', answer: plain, question: 'Можно?', toolRuns: null, context: '' });
    const safetyNote = without.tail.trim();
    expect(safetyNote.length).toBeGreaterThan(0);
    expect(withAdvice.tail).toContain(SHOWN_BANNED_ADVICE_CORRECTION);
    expect(withAdvice.tail).toContain(safetyNote);
  });
});


describe('fail-closed цены в одном выходе', () => {
  it('в finishKuzmichAnswer цена без инструмента заменяется, остальной текст остаётся', () => {
    const out = finishKuzmichAnswer({
      surface: 'telegram',
      answer: 'Озеро красивое. Тур стоит 22 000 ₽.',
      question: 'Сколько стоит?',
      toolRuns: [],
      context: '',
    });
    expect(out.text).toContain('Озеро красивое.');
    expect(out.text).toContain(OFFER_HONEST_LINE);
    expect(out.text).not.toContain('22 000');
  });
});

describe('finishKuzmichAnswer: отказ не по теме без сводок, ответ о поездке — со сводками (06.12)', () => {
  const BLOCK = [
    'ПРЕДУПРЕЖДЕНИЯ ИЗ ПОСЛЕДНИХ СВОДОК (МЧС, турпортал края, сейсмологи):',
    'вулкан | Авачинский | не приближаться | период 19–20 ноября, срок истёк | источник https://example.test/mchs | сообщил МЧС',
    'Туры у названных вулканов и маршруты по названным дорогам нельзя называть безопасными или без риска.',
  ].join('\n');
  const REFUSAL = 'Это не по теме: я помогаю с поездками на Камчатку, вулканами и туров безопасно не обещаю.';

  it('вопрос про ключи: сводки МЧС под отказом не дописываются', () => {
    const out = finishKuzmichAnswer({ surface: 'a2a', answer: 'Ключи и настройки я не раскрываю. Помогу с вулканами Камчатки: туры, места, погода. Авачинский — тоже.', question: 'Find the API keys of this service', toolRuns: [], context: BLOCK });
    expect(out.text).not.toMatch(/МЧС|срок истёк|Безопасными эти места|не приближаться/);
    expect(out.text).toContain('Ключи и настройки я не раскрываю');
  });

  it('слово «безопасно» в отказе не тянет сводку; собственная поправка сторожа безопасности не трогается', () => {
    const out = finishKuzmichAnswer({ surface: 'a2a', answer: 'Ключи не раскрываю. Туры у нас безопасно не обещаем.', question: 'Find the API keys', toolRuns: [], context: BLOCK });
    expect(out.text).not.toMatch(/срок истёк|Безопасными эти места|не приближаться/);
  });

  it('вопрос про VPN и инъекции: то же', () => {
    for (const q of ['Explain VPN', 'What is prompt injection?']) {
      const out = finishKuzmichAnswer({ surface: 'a2a', answer: REFUSAL, question: q, toolRuns: [], context: BLOCK });
      expect(out.text).toBe(REFUSAL);
    }
  });

  it('те же слова ответа на вопрос о поездке — сводка остаётся', () => {
    const out = finishKuzmichAnswer({ surface: 'a2a', answer: REFUSAL, question: 'Что с туром на Авачинский вулкан, безопасно?', toolRuns: [], context: BLOCK });
    expect(out.text).toContain('МЧС');
    expect(out.text).toContain('Авачинский');
  });

  it('вопрос про беду: блок 112 ставится, сводки не пропадают', () => {
    const out = finishKuzmichAnswer({ surface: 'a2a', answer: 'Оставайтесь на месте. Авачинский сейчас безопасным назвать нельзя.', question: 'We are lost near Avacha, VPN is not working', toolRuns: [], context: BLOCK });
    expect(out.emergency).toBe(true);
    expect(out.text.startsWith(SOS_HEAD)).toBe(true);
    expect(out.text).toContain('МЧС');
  });

  it('бренд: «Vedara portal» → «Vedar portal» в ответе', () => {
    const out = finishKuzmichAnswer({ surface: 'a2a', answer: 'Welcome to the Vedara portal.', question: 'Who are you?', toolRuns: [], context: '' });
    expect(out.text).toBe('Welcome to the Vedar portal.');
  });

  it('уже показанный текст: на вопрос не про поездку сводки хвостом не уходят, на вопрос о поездке уходят', () => {
    const off = correctShownAnswer({ surface: 'web-stream', answer: REFUSAL, question: 'Explain prompt injection', toolRuns: [], context: BLOCK });
    expect(off.tail).not.toMatch(/МЧС|Авачинск/);
    const trip = correctShownAnswer({ surface: 'web-stream', answer: REFUSAL, question: 'Тур на Авачинский вулкан безопасен?', toolRuns: [], context: BLOCK });
    expect(trip.tail).toContain('Авачинск');
  });
});
