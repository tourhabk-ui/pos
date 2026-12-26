/**
 * PR-студия: помощники редактора. Модель подменена; судится то, что код делает
 * с её ответом: один вызов на нажатие, цена и ссылка не из входа — отказ,
 * метки и оговорку ставит код.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const model = vi.hoisted(() => ({ answer: vi.fn<(m: Array<{ role: string; content: string }>) => Promise<string | null>>() }));
vi.mock('@/lib/ai/providers', () => ({ callAIWaterfallOrNull: model.answer }));

import {
  inventedFacts, parseViralAnswer, prepareLinks, pricesIn, runPlatformAdapter, runViralEditor, styleWarnings,
} from '@/lib/pr-studio/assist';
import { MAX_MINIAPP_DEEPLINK } from '@/lib/pr-studio/linter';
import { FULL_DISCLAIMER, SHORT_DISCLAIMER, SHORT_DISCLAIMER_EN } from '@/lib/pr-studio/platforms';

const NOW = new Date('2026-12-26T10:00:00Z');
const FACTS = 'Факты из базы Ведара.\n\nТур: Рыбалка на Быстрой — Компания\nЦена: 15 000 ₽ за человека\nСсылка: https://vedarai.ru/catalog/tours/rybalka';
const json = (o: Record<string, unknown>) => JSON.stringify({
  title: 'Рыбалка на Быстрой зимой', lead: 'Тур идёт по реке Быстрой. Цена — 15 000 ₽ за человека.',
  checklist: ['Тёплая обувь'], mistakes: ['Ехать без термоса'], question: 'Что вы берёте на зимнюю рыбалку?', ...o,
});

beforeEach(() => model.answer.mockReset());

describe('проверки кода над ответом модели', () => {
  it('цены читаются цифрами, сокращение «тыс.» — другая запись', () => {
    expect(pricesIn('15 000 ₽, 4500 руб. и 300 рублей')).toEqual(['15000', '4500', '300']);
    expect(pricesIn('около 15 тыс. ₽')).toEqual(['15 (сокращённо)']);
    expect(pricesIn('15 000 человек и 2026 год')).toEqual([]);
  });

  it('цена по-английски читается той же цифрой: смена цены на dev.to не проходит (ревью #4667)', () => {
    expect(pricesIn('15,000 RUB, 4500 rubles and 300 rub per person')).toEqual(['15000', '4500', '300']);
    expect(pricesIn('about 15k RUB or 15 thousand rubles')).toEqual(['15 (сокращённо)', '15 (сокращённо)']);
    expect(pricesIn('1,5 тыс. ₽')).toEqual(['1,5 (сокращённо)']);
    expect(pricesIn('the Rubicon and 15 rubrics')).toEqual([]);
    expect(inventedFacts(FACTS, 'The tour costs 15,000 RUB per person.')).toEqual([]);
    expect(inventedFacts(FACTS, 'The tour costs 14,000 rubles per person.')[0]).toContain('14000');
  });

  it('цена и ссылка не из входа названы; свои — нет', () => {
    expect(inventedFacts(FACTS, 'Цена 15 000 ₽, подробнее https://vedarai.ru/catalog/tours/rybalka')).toEqual([]);
    expect(inventedFacts(FACTS, 'Цена 14 000 ₽')[0]).toContain('14000');
    expect(inventedFacts(FACTS, 'Цена 15 тыс. ₽')[0]).toContain('сокращённо');
    expect(inventedFacts(FACTS, 'Смотрите https://example.com/x')[0]).toContain('https://example.com/x');
    expect(inventedFacts(FACTS, 'Смотрите vedarai.ru/planner')[0]).toContain('https://vedarai.ru/planner');
    expect(inventedFacts(FACTS, 'Пост. Текст подготовлен с помощью ИИ.')[0]).toContain('Текст подготовлен с помощью ИИ');
  });

  it('превосходные степени и штампы названы словами', () => {
    expect(styleWarnings('Самый лучший тур. Вы не поверите!')).toEqual(['«самый»', '«лучший»', '«вы не поверите»']);
    expect(styleWarnings('Самолёт садится в Елизове, тур идёт восемь часов.')).toEqual([]);
  });

  it('ответ не JSON или без заголовка — не разобран', () => {
    expect(parseViralAnswer('вот текст')).toBeNull();
    expect(parseViralAnswer('{"lead":"а"}')).toBeNull();
    expect(parseViralAnswer(`Ответ:\n${json({})}`)?.title).toBe('Рыбалка на Быстрой зимой');
  });
});

describe('заход материала', () => {
  it('один вызов модели; факты уходят блоком данных; ответ возвращается с линтером', async () => {
    model.answer.mockResolvedValue(json({}));
    const out = await runViralEditor({ facts: FACTS, topic: 'зимняя рыбалка', platform: 'dzen', now: NOW });
    expect(model.answer).toHaveBeenCalledTimes(1);
    const [system, user] = model.answer.mock.calls[0][0];
    expect(system.role).toBe('system');
    expect(user.content).toContain('15 000 ₽ за человека');
    expect(user.content).toContain('Дзен');
    expect(out.state).toBe('ok');
    if (out.state !== 'ok') return;
    expect(out.draft.checklist).toEqual(['Тёплая обувь']);
    expect(out.lint.blocking).toEqual([]);
    expect(out.style).toEqual([]);
  });

  it('модель сменила цену — отказ, черновика нет', async () => {
    model.answer.mockResolvedValue(json({ lead: 'Тур идёт по реке. Цена — 12 000 ₽.' }));
    const out = await runViralEditor({ facts: FACTS, platform: 'dzen', now: NOW });
    expect(out).toEqual({ state: 'rejected', reasons: [expect.stringContaining('12000')] });
  });

  it('модель добавила ссылку — отказ', async () => {
    model.answer.mockResolvedValue(json({ question: 'Смотрели https://vedarai.ru/planner ?' }));
    const out = await runViralEditor({ facts: FACTS, platform: 'dzen', now: NOW });
    expect(out.state).toBe('rejected');
  });

  it('нарушение правил публикации в ответе видно в линтере, а не прячется', async () => {
    model.answer.mockResolvedValue(json({ lead: 'Группа до 12 человек. Цена — 15 000 ₽.' }));
    const out = await runViralEditor({ facts: FACTS, platform: 'dzen', now: NOW });
    expect(out.state === 'ok' && out.lint.blocking.map((v) => v.ruleId)).toContain('group-size-disclosure');
  });

  it('модель молчит — «не ответила»; предел расхода — свой исход; мусор — «не разобрался»', async () => {
    model.answer.mockResolvedValue(null);
    expect(await runViralEditor({ facts: FACTS, platform: 'dzen' })).toEqual({ state: 'unavailable' });
    model.answer.mockRejectedValue(Object.assign(new Error('отдых'), { code: 'DAILY_LLM_BUDGET_STOPPED' }));
    expect(await runViralEditor({ facts: FACTS, platform: 'dzen' })).toEqual({ state: 'budget_stopped' });
    model.answer.mockRejectedValue(new Error('сеть'));
    expect(await runViralEditor({ facts: FACTS, platform: 'dzen' })).toEqual({ state: 'unavailable' });
    model.answer.mockReset();
    model.answer.mockResolvedValue('просто текст');
    expect((await runViralEditor({ facts: FACTS, platform: 'dzen' })).state).toBe('rejected');
  });
});

describe('модель видит весь вход (ревью #4667)', () => {
  it('факты уходят модели целиком: хвост за двенадцатой тысячей знаков не обрезан', async () => {
    const tail = 'Цена второго тура: 7 700 ₽ за человека';
    const facts = `${FACTS}\n${'Описание места. '.repeat(900)}\n${tail}`;
    expect(facts.length).toBeGreaterThan(12_000);
    model.answer.mockResolvedValue(json({}));
    await runViralEditor({ facts, platform: 'dzen', now: NOW });
    expect(model.answer.mock.calls[0][0][1].content).toContain(tail);
  });

  it('текст под площадку уходит целиком: конец длинного текста не срезан', async () => {
    const tail = 'Последний абзац без ссылок.';
    const text = `${'Абзац текста материала. '.repeat(1300)}${tail}`;
    expect(text.length).toBeGreaterThan(30_000);
    model.answer.mockResolvedValue('Короткий ответ.');
    await runPlatformAdapter({ text, platform: 'dzen', campaign: 'zima', now: NOW });
    expect(model.answer.mock.calls[0][0][1].content).toContain(tail);
  });

  it('заход со ссылкой на запрещённый тур по названию страницы — нарушение в линтере', async () => {
    const facts = `${FACTS}\nСсылка: https://vedarai.ru/catalog/tours/zapretnyj`;
    model.answer.mockResolvedValue(json({ lead: 'Тур идёт по реке. Подробнее: https://vedarai.ru/catalog/tours/zapretnyj' }));
    const withList = await runViralEditor({ facts, platform: 'articles', forbiddenTourSlugs: ['zapretnyj'], now: NOW });
    expect(withList.state === 'ok' && withList.lint.blocking.map((v) => v.ruleId)).toContain('forbidden-tour-ids');
  });
});

describe('контакты и имена не уходят модели (ревью #4667)', () => {
  it('имя автора снимка в заход не передаётся, остальные факты — целиком', async () => {
    const facts = `${FACTS}\nСнимки:\n  https://vedarai.ru/api/images/x?v=1790000000 — Фото: Иван Примеров\n  https://vedarai.ru/y.jpg — автор снимка не записан\nСнимки: ещё у 2 кадров нет согласия\n\nМесто: Мыс Маячный`;
    model.answer.mockResolvedValue(json({}));
    expect((await runViralEditor({ facts, platform: 'dzen', now: NOW })).state).toBe('ok');
    const sent = model.answer.mock.calls[0][0][1].content;
    expect(sent).not.toContain('Примеров');
    expect(sent).not.toContain('Снимки');
    expect(sent).toContain('Цена: 15 000 ₽ за человека');
    expect(sent).toContain('Место: Мыс Маячный');
  });

  it('телефон или почта во входе — отказ до вызова модели', async () => {
    for (const contact of ['+7 900 000-00-01', 'guide@example.test']) {
      expect((await runViralEditor({ facts: `${FACTS}\nЗвонить: ${contact}`, platform: 'dzen', now: NOW })).state, contact).toBe('has_contacts');
      expect((await runViralEditor({ facts: FACTS, topic: contact, platform: 'dzen', now: NOW })).state, contact).toBe('has_contacts');
      expect((await runPlatformAdapter({ text: `Пост о рыбалке. Звонить: ${contact}`, platform: 'dzen', now: NOW })).state, contact).toBe('has_contacts');
    }
    expect(model.answer).not.toHaveBeenCalled();
  });

  it('ссылка на наше мини-приложение в MAX — не телефон, номер рядом с ней — телефон', async () => {
    model.answer.mockResolvedValue(null);
    for (const link of [`${MAX_MINIAPP_DEEPLINK}rybalka`, `[открыть](${MAX_MINIAPP_DEEPLINK}rybalka)`, MAX_MINIAPP_DEEPLINK.replace('https://', '')]) {
      expect((await runPlatformAdapter({ text: `Пост о рыбалке. ${link}`, platform: 'max', now: NOW })).state, link).toBe('unavailable');
    }
    expect((await runPlatformAdapter({ text: `Пост о рыбалке. ${MAX_MINIAPP_DEEPLINK}x, +7 900 000-00-01`, platform: 'max', now: NOW })).state).toBe('has_contacts');
    expect((await runPlatformAdapter({ text: 'Пишите: https://wa.me/79000000001', platform: 'max', now: NOW })).state).toBe('has_contacts');
  });

  it('даты, цены и адрес снимка с отметкой времени за телефон не принимаются', async () => {
    model.answer.mockResolvedValue(null);
    const text = 'Сезон с 01.12.2026 по 31.03.2027, цена 15 000 ₽, проверено 27.12.2026 01:20.\nСнимок: https://vedarai.ru/api/images/route/0b0b0b0b-1111-4222-8333-444455556666?v=1790000000';
    expect((await runPlatformAdapter({ text, platform: 'dzen', now: NOW })).state).toBe('unavailable');
    expect(model.answer).toHaveBeenCalledTimes(1);
  });
});

describe('текст под площадку', () => {
  const TEXT = 'Зимняя рыбалка на Быстрой: 15 000 ₽ за человека. Подробнее: https://vedarai.ru/catalog/tours/rybalka и vedarai.ru/safety.';
  const DZEN_TOUR = 'https://vedarai.ru/catalog/tours/rybalka?utm_source=dzen&utm_medium=article&utm_campaign=zima';
  const DZEN_SAFETY = 'https://vedarai.ru/safety?utm_source=dzen&utm_medium=article&utm_campaign=zima';

  it('метки на ссылки ставит код до модели: и на адрес без https://', () => {
    const prepared = prepareLinks(TEXT, 'dzen', 'Зима');
    expect(prepared).toBe(`Зимняя рыбалка на Быстрой: 15 000 ₽ за человека. Подробнее: ${DZEN_TOUR} и ${DZEN_SAFETY}.`);
    expect(prepareLinks(TEXT, 'articles', 'zima')).toBe(TEXT);
    expect(prepareLinks(TEXT, 'dzen', '')).toBe(TEXT);
    expect(prepareLinks('Чужой сайт https://example.com/a', 'dzen', 'zima')).toBe('Чужой сайт https://example.com/a');
    expect(prepareLinks(TEXT, 'max', 'zima')).toContain('utm_source=max&utm_medium=social&utm_campaign=zima');
    expect(prepareLinks(TEXT, 'iaiforum', 'zima')).toContain('utm_medium=forum');
  });

  it('адрес, начатый с «//», заменяется целиком', () => {
    expect(prepareLinks('[рыбалка](//vedarai.ru/fish) и дальше', 'dzen', 'zima'))
      .toBe('[рыбалка](https://vedarai.ru/fish?utm_source=dzen&utm_medium=article&utm_campaign=zima) и дальше');
  });

  it('модель получает текст уже с метками; оговорку дописывает код; линтер чист', async () => {
    model.answer.mockResolvedValue(`Рыбалка на Быстрой — 15 000 ₽ за человека. ${DZEN_TOUR} Обстановка: ${DZEN_SAFETY}`);
    const out = await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW });
    expect(model.answer).toHaveBeenCalledTimes(1);
    expect(model.answer.mock.calls[0][0][1].content).toContain(DZEN_TOUR);
    expect(out.state).toBe('ok');
    if (out.state !== 'ok') return;
    expect(out.disclaimerAdded).toBe(true);
    expect(out.text.endsWith(SHORT_DISCLAIMER)).toBe(true);
    expect(out.lint.blocking).toEqual([]);
  });

  it('оговорка уже есть — второй не добавляется; статье на сайте — полная; dev.to — по-английски', async () => {
    model.answer.mockResolvedValue(`Рыбалка: 15 000 ₽. ${DZEN_TOUR} ${DZEN_SAFETY} ${SHORT_DISCLAIMER}`);
    const kept = await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW });
    expect(kept.state === 'ok' && kept.disclaimerAdded).toBe(false);

    model.answer.mockResolvedValue('Рыбалка: 15 000 ₽. https://vedarai.ru/catalog/tours/rybalka и https://vedarai.ru/safety');
    const site = await runPlatformAdapter({ text: TEXT, platform: 'articles', now: NOW });
    expect(site.state === 'ok' && site.text.endsWith(FULL_DISCLAIMER)).toBe(true);
    expect(site.state === 'ok' && site.lint.blocking).toEqual([]);

    const en = (u: string) => u.replace('utm_source=dzen', 'utm_source=devto');
    model.answer.mockResolvedValue(`Winter fishing: 15 000 ₽. ${en(DZEN_TOUR)} ${en(DZEN_SAFETY)}`);
    const dev = await runPlatformAdapter({ text: TEXT, platform: 'devto', campaign: 'zima', now: NOW });
    expect(dev.state === 'ok' && dev.text.endsWith(SHORT_DISCLAIMER_EN)).toBe(true);
    expect(dev.state === 'ok' && dev.lint.blocking).toEqual([]);
  });

  it('модель потеряла ссылку, сняла метку или сменила цену — отказ, подготовленный текст возвращён', async () => {
    model.answer.mockResolvedValue(`Рыбалка: 15 000 ₽. ${DZEN_TOUR}`);
    const lost = await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW });
    expect(lost.state).toBe('rejected');
    expect(lost.prepared).toContain(DZEN_SAFETY);
    expect(lost.state === 'rejected' && lost.reasons.join(' ')).toContain('пропала ссылка');

    model.answer.mockResolvedValue(`Рыбалка: 15 000 ₽. https://vedarai.ru/catalog/tours/rybalka ${DZEN_SAFETY}`);
    expect((await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW })).state).toBe('rejected');

    model.answer.mockResolvedValue(`Рыбалка: 9 900 ₽. ${DZEN_TOUR} ${DZEN_SAFETY}`);
    expect((await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW })).state).toBe('rejected');

    model.answer.mockResolvedValue(null);
    const down = await runPlatformAdapter({ text: TEXT, platform: 'dzen', campaign: 'zima', now: NOW });
    expect(down).toEqual({ state: 'unavailable', prepared: expect.stringContaining(DZEN_TOUR) });
  });

  it('MAX: строка «Текст подготовлен с помощью ИИ» от модели — отказ; запрещённый тур по слагу виден в линтере', async () => {
    const maxUrl = (u: string) => u.replace('utm_source=dzen&utm_medium=article', 'utm_source=max&utm_medium=social');
    model.answer.mockResolvedValue(`Рыбалка: 15 000 ₽. [тур](${maxUrl(DZEN_TOUR)}) [обстановка](${maxUrl(DZEN_SAFETY)}) Текст подготовлен с помощью ИИ.`);
    expect((await runPlatformAdapter({ text: TEXT, platform: 'max', campaign: 'zima', now: NOW })).state).toBe('rejected');

    model.answer.mockResolvedValue(`Рыбалка: 15 000 ₽. [тур](${maxUrl(DZEN_TOUR)}) [обстановка](${maxUrl(DZEN_SAFETY)})`);
    const out = await runPlatformAdapter({ text: TEXT, platform: 'max', campaign: 'zima', now: NOW, forbiddenTourSlugs: ['rybalka'] });
    expect(out.state === 'ok' && out.lint.blocking.map((v) => v.ruleId)).toContain('forbidden-tour-ids');
  });
});
