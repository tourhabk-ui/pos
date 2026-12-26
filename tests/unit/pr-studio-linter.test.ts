import { describe, it, expect } from 'vitest';
import { lintPrMaterial, PR_LINTER_RULES, kamchatkaSeason, findUrls } from '@/lib/pr-studio/linter';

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
      'max-deeplink', 'max-raw-links', 'github-repo-links',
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

describe('PR-студия: замечания ревью #4645', () => {
  const UTM = 'utm_source=dzen&utm_medium=article&utm_campaign=rybalka';

  it('адрес vedarai.ru без https:// на внешней площадке судится как ссылка', () => {
    expect(blockingIds('Подробнее: vedarai.ru/fish', { platform: 'dzen' })).toContain('vedar-link-utm');
    expect(blockingIds('Подробнее на www.vedarai.ru.', { platform: 'dzen' })).toContain('vedar-link-utm');
    expect(blockingIds(`Подробнее: vedarai.ru/fish?${UTM}&utm_term=x`, { platform: 'dzen' })).toContain('vedar-link-utm');
    expect(blockingIds(`Подробнее: vedarai.ru/fish?${UTM}`, { platform: 'dzen' })).not.toContain('vedar-link-utm');
    // Почта и чужой домен с похожим именем — не ссылка на сайт.
    expect(blockingIds('Пишите на flo@vedarai.ru или на vedarai.ru.example.com', { platform: 'dzen' })).not.toContain('vedar-link-utm');
    expect(blockingIds('Подробнее: vedarai.ru/fish', { platform: 'articles' })).not.toContain('vedar-link-utm');
  });

  it('разметка вокруг верной ссылки её не портит', () => {
    for (const text of [`**https://vedarai.ru/fish?${UTM}**`, `_https://vedarai.ru/fish?${UTM}_`, `[https://vedarai.ru/fish?${UTM}]`, `(см. https://vedarai.ru/fish?${UTM}).`]) {
      expect(blockingIds(text, { platform: 'dzen' }), text).not.toContain('vedar-link-utm');
      expect(findUrls(text)[0].url, text).toBe(`https://vedarai.ru/fish?${UTM}`);
    }
  });

  it('запрещённый тур по адресу с названием блокируется, когда слаги переданы', () => {
    const slugs = ['oblet-vulkanov', 'rybalka.na-bystroj'];
    expect(blockingIds('Тур: https://vedarai.ru/tours/oblet-vulkanov', { forbiddenTourSlugs: slugs })).toContain('forbidden-tour-ids');
    expect(blockingIds('Тур: /catalog/tours/rybalka.na-bystroj?x=1', { forbiddenTourSlugs: slugs })).toContain('forbidden-tour-ids');
    expect(blockingIds('Тур: /tours/oblet-vulkanov-zimoj', { forbiddenTourSlugs: slugs })).not.toContain('forbidden-tour-ids');
    expect(blockingIds('Тур: /tours/rybalkaXna-bystroj', { forbiddenTourSlugs: slugs })).not.toContain('forbidden-tour-ids');
    expect(blockingIds('Тур: /tours/oblet-vulkanov')).not.toContain('forbidden-tour-ids');
    expect(blockingIds('Тур: /tours/oblet-vulkanov', { forbiddenTourSlugs: ['', ' '] })).not.toContain('forbidden-tour-ids');
  });

  it('ссылки на GitHub блокируются на любой площадке', () => {
    for (const text of ['Код: https://github.com/tourhabk-ui/pos', 'Код: github.com/tourhabk-ui/pos/issues/1', 'https://raw.githubusercontent.com/a/b/main/x.md', 'Демо: https://tourhabk-ui.github.io/pos/']) {
      expect(blockingIds(text), text).toContain('github-repo-links');
      expect(blockingIds(text, { platform: 'habr' }), text).toContain('github-repo-links');
    }
    expect(blockingIds('Мы пишем про GitHub и github.community без ссылок.')).not.toContain('github-repo-links');
  });

  it('короткая оговорка засчитывается только на внешней площадке', () => {
    const text = 'Тур на Авачинский. Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.';
    expect(lintPrMaterial({ text, now: NOW, platform: 'dzen' }).blocking.map((v) => v.ruleId)).not.toContain('required-disclaimer');
    expect(lintPrMaterial({ text, now: NOW, platform: 'articles' }).blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
    expect(lintPrMaterial({ text, now: NOW }).blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
  });

  it('английская короткая оговорка засчитывается на внешней площадке, статье на сайте — нет', () => {
    const text = 'Winter fishing in Kamchatka. A request is not a booking: Vedar takes no payment, the partner confirms.';
    expect(lintPrMaterial({ text, now: NOW, platform: 'devto' }).blocking.map((v) => v.ruleId)).not.toContain('required-disclaimer');
    expect(lintPrMaterial({ text, now: NOW, platform: 'articles' }).blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
    expect(lintPrMaterial({ text: 'Winter fishing. Booking is instant.', now: NOW, platform: 'devto' }).blocking.map((v) => v.ruleId)).toContain('required-disclaimer');
  });

  it('точка перед закрывающей кавычкой или скобкой кончает предложение (ревью #4667)', () => {
    const june = new Date('2026-06-15T00:00:00Z');
    const ids = (text: string) => lintPrMaterial({ text: text + DISCLAIMER, now: june }).blocking.map((v) => v.ruleId);
    const glued = ids('Гид сказал: «Сейчас идём на вулкан.» Зимой, в январе, маршрут другой.');
    const spaced = ids('Гид сказал: «Сейчас идём на вулкан». Зимой, в январе, маршрут другой.');
    expect(glued).toEqual(spaced);
    expect(ids('Сейчас открыт сезон (лето.) В январе маршрут другой.')).toEqual(ids('Сейчас открыт сезон (лето). В январе маршрут другой.'));
  });

  it('ссылка на поддомен github.com тоже запрещена (ревью #4667)', () => {
    for (const text of ['Заметка: https://gist.github.com/user/abc123', 'Заметка: gist.github.com/user/abc123', 'https://docs.github.com/en/pages']) {
      expect(blockingIds(text), text).toContain('github-repo-links');
    }
    expect(blockingIds('Пишем про mygithub.community без ссылок.')).not.toContain('github-repo-links');
  });

  it('запрещённый тур ловится и в адресе с %-кодом, двойным кодом и ведущим нулём (ревью #4667)', () => {
    const ids = (path: string) => lintPrMaterial({ text: `Тур: https://vedarai.ru${path}`, now: NOW, platform: 'dzen', forbiddenTourSlugs: ['zapret-tur'] }).blocking.map((v) => v.ruleId);
    for (const path of ['/catalog/tours/zapret%2Dtur', '/catalog/tours/%7Aapret-tur', '/catalog/tours/zapret%252Dtur', '/catalog/tours/%34%32', '/catalog/tours/042']) {
      expect(ids(path), path).toContain('forbidden-tour-ids');
    }
    expect(ids('/catalog/tours/drugoj%2Dtur')).not.toContain('forbidden-tour-ids');
    expect(ids('/places/%D0%BC%D1%8B%D1%81%')).not.toContain('forbidden-tour-ids');
  });

  it('адрес, начатый с «//», — та же ссылка (ревью #4667)', () => {
    expect(findUrls('Смотрите [подробнее](//vedarai.ru/fish).')).toMatchObject([{ url: 'https://vedarai.ru/fish', bare: true, markdown: true, length: '//vedarai.ru/fish'.length }]);
    expect(blockingIds('[подробнее](//vedarai.ru/fish)', { platform: 'dzen' })).toContain('vedar-link-utm');
    for (const text of ['[код](//github.com/org/repo)', '[код](//raw.githubusercontent.com/a/b/x.md)']) expect(blockingIds(text), text).toContain('github-repo-links');
  });

  it('посту на dev.to русской оговорки мало (ревью #4667)', () => {
    const ru = 'Winter fishing. Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.';
    expect(lintPrMaterial({ text: ru, now: NOW, platform: 'devto' }).blocking.find((v) => v.ruleId === 'required-disclaimer')?.message).toContain('на английском');
  });

  it('английская оговорка засчитывается только англоязычной площадке (ревью #4667)', () => {
    const text = 'Winter fishing in Kamchatka. A request is not a booking: Vedar takes no payment, the partner confirms.';
    for (const platform of ['dzen', 'max', 'vc', 'habr'] as const) {
      expect(lintPrMaterial({ text, now: NOW, platform }).blocking.map((v) => v.ruleId), platform).toContain('required-disclaimer');
    }
    expect(lintPrMaterial({ text, now: NOW, platform: 'devto' }).blocking.map((v) => v.ruleId)).not.toContain('required-disclaimer');
  });

  it('в январе декабрь прошлого года — та же зима; прошлое лето по-прежнему прошлое', () => {
    const jan = new Date('2027-01-15T00:00:00Z');
    const ids = (text: string) => lintPrMaterial({ text: text + DISCLAIMER, now: jan }).blocking.map((v) => v.ruleId);
    expect(ids('Сейчас идёт зима 2026/27, декабрь 2026 выдался снежным.')).not.toContain('out-of-season-dates');
    expect(ids('В декабре 2026 года лёд встал рано.')).not.toContain('out-of-season-dates');
    // Слово «зима» рядом год не оправдывает: год должен принадлежать декабрю (ревью #4667).
    expect(ids('Зимой актуален сезон 2026 года.')).toContain('out-of-season-dates');
    expect(ids('Сейчас идёт зима 2026 года.')).toContain('out-of-season-dates');
    expect(lintPrMaterial({ text: 'Сезон 2026 года открыт.' + DISCLAIMER, now: jan }).blocking.map((v) => v.ruleId)).toContain('out-of-season-dates');
    expect(lintPrMaterial({ text: 'Декабрь 2025 года актуален.' + DISCLAIMER, now: jan }).blocking.map((v) => v.ruleId)).toContain('out-of-season-dates');
  });

  it('точка в адресе и в числе не рвёт предложение: «сейчас» и летняя дата остаются вместе', () => {
    expect(blockingIds('Сейчас на vedarai.ru/fish открыта запись на июль')).toContain('out-of-season-dates');
    expect(blockingIds('Сейчас рейтинг 4.5, набор идёт на август')).toContain('out-of-season-dates');
    // Разные предложения по-прежнему не склеиваются.
    expect(blockingIds('Сейчас зима. В июле будет тепло.')).not.toContain('out-of-season-dates');
  });

  it('размер группы: обычные слова и имена полей', () => {
    for (const text of ['Группа из 12 человек.', 'Идёт группа 12 человек.', 'Всего 10 человек в группе.', 'maxGroupSize: 8', 'min_participants = 2']) {
      expect(blockingIds(text), text).toContain('group-size-disclosure');
    }
    expect(blockingIds('В группе работает гид, 2 часа в пути.')).not.toContain('group-size-disclosure');
  });
});
