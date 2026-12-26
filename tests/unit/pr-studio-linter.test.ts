import { describe, it, expect } from 'vitest';
import { lintPrMaterial, PR_LINTER_RULES, kamchatkaSeason } from '@/lib/pr-studio/linter';

const NOW = new Date('2026-12-26T10:00:00Z'); // 26.12.2026 22:00 Камчатка, зима
const DISCLAIMER = ' Ведар — информационная система, не туроператор и не турагент, оплату не принимает.';

function lint(text: string, extra: Record<string, unknown> = {}) {
  return lintPrMaterial({ text: text + DISCLAIMER, now: NOW, ...extra });
}

function blockingIds(text: string, extra: Record<string, unknown> = {}): string[] {
  return lint(text, extra).blocking.map((v) => v.ruleId);
}

describe('PR-студия: реестр правил линтера', () => {
  it('правила объявлены один раз, id уникальны, вызовов модели нет', () => {
    const ids = PR_LINTER_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'planner-trip-links', 'mcp-tool-count', 'no-instant-booking', 'verified-operator-badge',
      'partner-free-word', 'forbidden-tour-ids', 'max-ai-disclosure', 'out-of-season-dates',
      'vedar-link-utm', 'group-size-disclosure', 'required-disclaimer', 'approx-price',
      'max-deeplink', 'max-raw-links',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('чистый текст с оговоркой проходит', () => {
    const r = lint('Зимняя рыбалка на реке Камчатке: что взять с собой.');
    expect(r.ok).toBe(true);
    expect(r.blocking).toEqual([]);
  });

  it('нарушение несёт ruleId, severity, message, match и index', () => {
    const r = lint('Тут No instant booking.');
    const v = r.blocking.find((x) => x.ruleId === 'no-instant-booking');
    expect(v).toBeDefined();
    expect(v?.severity).toBe('blocking');
    expect(v?.message).toBeTruthy();
    expect(v?.match?.toLowerCase()).toBe('no instant booking');
    expect(typeof v?.index).toBe('number');
  });
});

describe('PR-студия: блокирующие правила', () => {
  it('ссылки на /planner и /trip', () => {
    expect(blockingIds('Смотрите https://vedarai.ru/planner')).toContain('planner-trip-links');
    expect(blockingIds('Откройте vedarai.ru/trip/12')).toContain('planner-trip-links');
    expect(blockingIds('План: /planner?days=3')).toContain('planner-trip-links');
  });

  it('tripadvisor и /trips не считаются /trip', () => {
    expect(blockingIds('Отзывы есть на tripadvisor, раздел /trips.')).not.toContain('planner-trip-links');
  });

  it('призыв строить план с ИИ', () => {
    expect(blockingIds('Постройте план поездки с ИИ за минуту.')).toContain('planner-trip-links');
    expect(blockingIds('Составьте маршрут через Кузьмича.')).toContain('planner-trip-links');
  });

  it('точное число инструментов MCP', () => {
    expect(blockingIds('У сервера 27 инструментов MCP.')).toContain('mcp-tool-count');
    expect(blockingIds('Our server exposes 25 MCP tools.')).toContain('mcp-tool-count');
    expect(blockingIds('MCP server with 22 tools')).toContain('mcp-tool-count');
    expect(blockingIds('Открытый MCP-сервер Ведара отвечает агентам.')).not.toContain('mcp-tool-count');
  });

  it('«No instant booking»', () => {
    expect(blockingIds('No instant booking.')).toContain('no-instant-booking');
    expect(blockingIds('no-instant-booking')).toContain('no-instant-booking');
  });

  it('бейдж «Проверенный» / «Проверено»', () => {
    expect(blockingIds('Проверенный оператор Край Вулканов.')).toContain('verified-operator-badge');
    expect(blockingIds('Проверенный гид.')).toContain('verified-operator-badge');
    expect(blockingIds('Проверено Ведаром.')).toContain('verified-operator-badge');
  });

  it('«бесплатно» только в партнёрских материалах', () => {
    expect(blockingIds('Консультация бесплатно.', { isPartnerMaterial: true })).toContain('partner-free-word');
    expect(blockingIds('Бесплатный вход.', { isPartnerMaterial: true })).toContain('partner-free-word');
    expect(blockingIds('Консультация бесплатно.')).not.toContain('partner-free-word');
  });

  it('запрещённые туры 42, 43, 86, 120, 114 и сервис 33', () => {
    for (const id of [42, 43, 86, 120, 114]) {
      expect(blockingIds(`Тур ID ${id} в подборке.`), `ID ${id}`).toContain('forbidden-tour-ids');
    }
    expect(blockingIds('Смотрите https://vedarai.ru/catalog/tours/86?utm_source=vk&utm_medium=social&utm_campaign=x', { platform: 'vk' }))
      .toContain('forbidden-tour-ids');
    expect(blockingIds('Сервис ID 33.')).toContain('forbidden-tour-ids');
    expect(blockingIds('Сервис 33.')).toContain('forbidden-tour-ids');
  });

  it('похожие номера не запрещены', () => {
    expect(blockingIds('Тур ID 420, ID 142, ID 330 и тур 115.')).not.toContain('forbidden-tour-ids');
    expect(blockingIds('Сервис 330.')).not.toContain('forbidden-tour-ids');
  });

  it('строка «Текст подготовлен с помощью ИИ.» только в MAX', () => {
    expect(blockingIds('Пост. Текст подготовлен с помощью ИИ.', { platform: 'max' })).toContain('max-ai-disclosure');
    expect(blockingIds('Пост. Текст подготовлен с помощью ИИ.', { platform: 'dzen' })).not.toContain('max-ai-disclosure');
  });

  it('размер группы и число мест', () => {
    expect(blockingIds('Группа до 12 человек.')).toContain('group-size-disclosure');
    expect(blockingIds('Осталось 3 места.')).toContain('group-size-disclosure');
    expect(blockingIds('max_participants: 10')).toContain('group-size-disclosure');
    expect(blockingIds('мест в группе: 8')).toContain('group-size-disclosure');
    expect(blockingIds('Размер группы — 6.')).toContain('group-size-disclosure');
    expect(blockingIds('Группа небольшая, гид рассказывает о вулканах.')).not.toContain('group-size-disclosure');
  });

  describe('сезон и прошлые годы', () => {
    it('сезон считается по камчатскому календарю', () => {
      expect(kamchatkaSeason(NOW).season).toBe('winter');
      expect(kamchatkaSeason(new Date('2026-07-10T00:00:00Z')).season).toBe('summer');
      expect(kamchatkaSeason(new Date('2026-10-01T00:00:00Z')).season).toBe('autumn');
      // 30.11 23:00 UTC — на Камчатке уже 1 декабря.
      expect(kamchatkaSeason(new Date('2026-11-30T23:00:00Z')).season).toBe('winter');
    });

    it('летние и осенние даты, поданные как текущие зимой', () => {
      expect(blockingIds('Сейчас лучшее время: летние маршруты открыты.')).toContain('out-of-season-dates');
      expect(blockingIds('Сегодня открыта запись на осенние туры.')).toContain('out-of-season-dates');
      expect(blockingIds('Актуально в августе: рыбалка на нерку.')).toContain('out-of-season-dates');
    });

    it('текущий сезон и план на будущий сезон не блокируются', () => {
      expect(blockingIds('Сейчас открыты зимние маршруты.')).not.toContain('out-of-season-dates');
      expect(blockingIds('Сейчас можно выбрать тур на лето 2027.')).not.toContain('out-of-season-dates');
      expect(blockingIds('Летом здесь цветёт кипрей.')).not.toContain('out-of-season-dates');
      expect(blockingIds('Календарь рыбалки на 2027 год.')).not.toContain('out-of-season-dates');
    });

    it('прошлый год как актуальный', () => {
      expect(blockingIds('Сезон 2023 открыт.')).toContain('out-of-season-dates');
      expect(blockingIds('Лето 2025: лучшие маршруты.')).toContain('out-of-season-dates');
    });

    it('летом летние даты текущие', () => {
      const summer = new Date('2026-07-10T00:00:00Z');
      expect(blockingIds('Сейчас лучшее время: летние маршруты открыты.', { now: summer })).not.toContain('out-of-season-dates');
      expect(blockingIds('Сейчас открыты зимние маршруты.', { now: summer })).toContain('out-of-season-dates');
    });
  });

  describe('UTM ссылок на vedarai.ru', () => {
    it('внешняя площадка: ссылка без UTM блокируется', () => {
      expect(blockingIds('Подробнее: https://vedarai.ru/fish', { platform: 'dzen' })).toContain('vedar-link-utm');
    });

    it('внешняя площадка: корректная UTM проходит, точка в конце предложения не мешает', () => {
      expect(blockingIds('Подробнее: https://vedarai.ru/fish?utm_source=dzen&utm_medium=article&utm_campaign=rybalka.', { platform: 'dzen' }))
        .not.toContain('vedar-link-utm');
      expect(blockingIds('[рыбалка](https://vedarai.ru/fish?utm_source=vk&utm_medium=social&utm_campaign=rybalka)', { platform: 'vk' }))
        .not.toContain('vedar-link-utm');
    });

    it('utm_content и utm_term запрещены', () => {
      expect(blockingIds('https://vedarai.ru/fish?utm_source=vk&utm_medium=social&utm_campaign=a&utm_content=b', { platform: 'vk' }))
        .toContain('vedar-link-utm');
      expect(blockingIds('https://vedarai.ru/fish?utm_source=vk&utm_medium=social&utm_campaign=a&utm_term=b', { platform: 'vk' }))
        .toContain('vedar-link-utm');
    });

    it('для /articles правило не применяется; чужие сайты не судятся', () => {
      expect(blockingIds('https://vedarai.ru/fish', { platform: 'articles' })).not.toContain('vedar-link-utm');
      expect(blockingIds('https://example.com/fish', { platform: 'dzen' })).not.toContain('vedar-link-utm');
    });
  });

  describe('обязательная оговорка', () => {
    it('без оговорки — блокирует', () => {
      const r = lintPrMaterial({ text: 'Просто текст про Камчатку.', now: NOW });
      expect(r.blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
    });

    it('неполная оговорка — блокирует и называет недостающее', () => {
      const r = lintPrMaterial({ text: 'Ведар — информационная система.', now: NOW });
      const v = r.blocking.find((x) => x.ruleId === 'required-disclaimer');
      expect(v?.message).toContain('не туроператор');
    });

    it('формулировка подвала сайта засчитывается', () => {
      const r = lintPrMaterial({
        text: 'Ведар — информационная система: размещает сведения о маршрутах и турах и передаёт заявки операторам. Не является туроператором, турагентом или агрегатором и не принимает оплату.',
        now: NOW,
      });
      expect(r.blocking.map((v) => v.ruleId)).not.toContain('required-disclaimer');
    });

    it('короткая оговорка внешних постов «Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр» засчитывается', () => {
      for (const short of [
        'Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр',
        'Заявка - не бронь: Ведар не берет оплату, подтверждает партнёр.',
        'Заявка — не бронь.',
        'Ведар не берёт оплату — подтверждает партнёр.',
      ]) {
        const r = lintPrMaterial({ text: `Тур на Авачинский. ${short}`, now: NOW, platform: 'vk' });
        expect(r.blocking.map((v) => v.ruleId), short).not.toContain('required-disclaimer');
      }
    });

    it('похожие слова без оговорки не засчитываются', () => {
      const r = lintPrMaterial({ text: 'Заявка отправлена, бронь подтвердит партнёр.', now: NOW });
      expect(r.blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
    });

    it('явный флаг для коротких форматов отключает проверку', () => {
      const r = lintPrMaterial({ text: 'Короткий клип.', now: NOW, requireDisclaimer: false });
      expect(r.blocking.map((v) => v.ruleId)).not.toContain('required-disclaimer');
    });
  });
});

describe('PR-студия: предупреждения', () => {
  it('«около» / «примерно» рядом с ценой', () => {
    const r = lint('Цена около 22 000 ₽.');
    expect(r.warnings.map((v) => v.ruleId)).toContain('approx-price');
    expect(r.ok).toBe(true);
    expect(lint('Примерно 7 000 руб. за тур.').warnings.map((v) => v.ruleId)).toContain('approx-price');
    expect(lint('Цена 7 000 ₽.').warnings.map((v) => v.ruleId)).not.toContain('approx-price');
  });

  it('MAX: нет диплинка мини-приложения и сырые ссылки', () => {
    const raw = lint('Смотрите https://vedarai.ru/fish?utm_source=max&utm_medium=social&utm_campaign=fish', { platform: 'max' });
    expect(raw.warnings.map((v) => v.ruleId)).toEqual(expect.arrayContaining(['max-deeplink', 'max-raw-links']));

    const good = lint(
      '[Рыбалка](https://vedarai.ru/fish?utm_source=max&utm_medium=social&utm_campaign=fish) и [мини-приложение](https://max.ru/id4101147649_bot?startapp=fish)',
      { platform: 'max' },
    );
    expect(good.warnings.map((v) => v.ruleId)).not.toContain('max-deeplink');
    expect(good.warnings.map((v) => v.ruleId)).not.toContain('max-raw-links');
  });

  it('вне MAX предупреждений про диплинк нет', () => {
    expect(lint('Текст.', { platform: 'vk' }).warnings.map((v) => v.ruleId)).not.toContain('max-deeplink');
  });
});
