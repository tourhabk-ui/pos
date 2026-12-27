/**
 * Приоритеты Ведара для разведчиков (issue #4704).
 *
 * Сторож держит связку: общий блок есть, все четыре промпта его берут,
 * идея про оплату баллами не проходит в [evo/intel], сигнал безопасности
 * Камчатки из выпуска не вычёркивается. Регулярка по исходнику — только
 * запрет старого имени платформы в этих промптах.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  VEDAR_PROMPT_BLOCK,
  withVedarFilter,
  intelRejectReason,
  dropInapplicableDigestLines,
  urgencyAfterOwnerFilter,
  ownerFilterAbortsAiChannel,
} from '@/lib/agents/scout-vedar-priorities';
import { ownerDigestSystemPrompt } from '@/lib/agents/scout-digest';
import { innovatorSystemPrompt, parseProposalsResponse } from '@/lib/agents/scout-innovator';
import { monitorAnalystPrompt } from '@/lib/services/intelligence-monitor.service';
import { intelBridgeSystemPrompt, parseIntelProposals, monitorFindingsToProposals } from '@/lib/agents/evo/intel-bridge';

const ROOT = process.cwd();

function src(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8');
}

describe('общий блок приоритетов', () => {
  it('называет Ведар и текущие запреты', () => {
    expect(VEDAR_PROMPT_BLOCK).toMatch(/vedarai\.ru/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/Оплату Ведар пока не принимает/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/лояльности/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/главной страницы/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/входа перед отправкой заявки/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/Алиса/);
    expect(VEDAR_PROMPT_BLOCK).toMatch(/KVERT/);
  });

  it('старый фильтр из базы не отменяет правила и не оставляет TourHab', () => {
    const stale = 'Прямые конкуренты TourHab. Ищи новые LLM модели.';
    const once = withVedarFilter(stale);
    const twice = withVedarFilter(once);
    expect(once).not.toMatch(/TourHab/);
    expect(once).toMatch(/Ведар/);
    expect(once).toMatch(/Оплату Ведар пока не принимает/);
    expect(twice).toBe(once);
  });
});

describe('промпты берут общий блок', () => {
  it('дайджест, innovator, монитор и мост содержат приоритеты и запреты', () => {
    for (const prompt of [
      ownerDigestSystemPrompt(),
      innovatorSystemPrompt(),
      monitorAnalystPrompt('старый фильтр TourHab про новые LLM'),
      intelBridgeSystemPrompt(),
    ]) {
      expect(prompt).toContain('Оплату Ведар пока не принимает');
      expect(prompt).toMatch(/лояльности/);
      expect(prompt).toMatch(/главной страницы/);
      expect(prompt).toMatch(/входа перед отправкой заявки/);
      expect(prompt).not.toMatch(/TourHab/);
    }
  });

  it('в этих файлах TourHab не имя платформы в промпте', () => {
    const files = [
      'lib/agents/scout-digest.ts',
      'lib/agents/scout-innovator.ts',
      'lib/agents/evo/intel-bridge.ts',
      'lib/services/intelligence-monitor.service.ts',
    ];
    for (const file of files) {
      const text = src(file);
      expect(text, file).toMatch(/scout-vedar-priorities/);
      expect(text, file).not.toMatch(/платформы TourHab|платформы TourHab|TourHab \(Камчатка|для TourHab/);
    }
  });
});

describe('идея вроде #4684 не проходит в [evo/intel]', () => {
  const loyalty = {
    title: 'Оплата брони баллами',
    description: 'Заложить в бронирование возможность оплаты баллами и бонусами и интеграцию с программами лояльности.',
    suggestion: 'Добавить оплату баллами в бронирование',
  };

  it('разбор дайджеста отбрасывает оплату баллами', () => {
    expect(parseIntelProposals(JSON.stringify([loyalty]))).toEqual([]);
    expect(intelRejectReason(`${loyalty.title}\n${loyalty.suggestion}`)).toBe('payment_or_loyalty');
  });

  it('находка монитора с тем же действием не становится предложением', () => {
    const out = monitorFindingsToProposals([{
      domain: 'travel_ai',
      urgency: 'notable',
      summary: loyalty.description,
      action_items: ['[высокий] — Заложить оплату баллами и бонусами'],
    }]);
    expect(out).toEqual([]);
  });

  it('предложение innovator про лояльность не остаётся', () => {
    const raw = JSON.stringify([{
      title: 'Программа лояльности',
      why: 'Добавить оплату баллами',
      files_to_change: ['lib/tours/offer-order.ts'],
      implementation_steps: ['1. Добавить баллы'],
      acceptance_criteria: ['Баллы видны'],
      complexity: 'medium',
      category: 'feature',
    }]);
    const { proposals, diag } = parseProposalsResponse(raw);
    expect(proposals).toEqual([]);
    expect(diag).toMatch(/отсеяно противоречий владельцу: 1/);
  });
});

describe('безопасность Камчатки остаётся в выпуске', () => {
  const digest = [
    '<b>Дайджест</b>',
    '',
    '<b>AI & Tech</b>',
    '- Вышел ETA-RL-27B, релиз модели на GitHub',
    '- Kimi K3.2 Flash опубликован',
    '- SoulPlay-27B: новый релиз',
    '- MCP specification добавила elicitation — обновить наш MCP-сервер',
    '',
    '<b>Камчатка</b>',
    '- KVERT повысил код авиационной опасности по Шивелучу',
    '- МЧС закрыло маршрут на Авачинский перевал',
  ].join('\n');

  it('релизы моделей вычёркиваются, сигналы KVERT и МЧС остаются', () => {
    const { text, dropped } = dropInapplicableDigestLines(digest);
    expect(dropped.map((d) => d.reason)).toEqual([
      'bare_model_release',
      'bare_model_release',
      'bare_model_release',
    ]);
    expect(text).toContain('KVERT повысил код');
    expect(text).toContain('МЧС закрыло маршрут');
    expect(text).toContain('MCP specification');
    expect(text).not.toContain('ETA-RL');
    expect(text).not.toContain('Kimi K3');
    expect(text).not.toContain('SoulPlay');
  });

  it('промпт дайджеста по-прежнему требует факт Safety-слоя', () => {
    expect(ownerDigestSystemPrompt()).toContain('Сигналы с пометкой [Safety-слой]');
  });

  it('новость МЧС про возврат оплаты не вычёркивается', () => {
    const line = '- МЧС: из-за лавинной опасности закрыты маршруты, операторы возвращают оплату туров';
    const { text, dropped } = dropInapplicableDigestLines(line);
    expect(dropped).toEqual([]);
    expect(text).toContain('возвращают оплату');
  });

  it('пометка Safety-слоя защищает пункт от любой причины отсева', () => {
    const line = '- [Safety-слой] закрыт перевал, туристам вернут оплату';
    const { text, dropped } = dropInapplicableDigestLines(line);
    expect(dropped).toEqual([]);
    expect(text).toContain('Safety-слой');
  });
});

describe('противоречия владельцу, не только оплата', () => {
  it('главная, вход перед заявкой, реклама, крипта и Telegram-продвижение', () => {
    expect(intelRejectReason('Переделать главную страницу vedarai.ru')).toBe('homepage');
    expect(intelRejectReason('Снять обязательный вход перед отправкой заявки')).toBe('login_before_request');
    expect(intelRejectReason('Закупить рекламу у площадки')).toBe('paid_promo');
    expect(intelRejectReason('Добавить оплату криптовалютой')).toBe('payment_or_loyalty');
    expect(intelRejectReason('Новые публикации в Telegram как продвижение')).toBe('telegram_promo');
  });

  it('бот в Telegram и карточка места не отсекаются', () => {
    expect(intelRejectReason('Добавить в бота Кузьмич в Telegram кнопку заявки')).toBeNull();
    expect(intelRejectReason('Добавить FAQ на карточку места, чтобы Алиса цитировала Ведар')).toBeNull();
  });

  it('словоформы баллов и бонусов не проходят', () => {
    expect(intelRejectReason('списание баллов за бронь')).toBe('payment_or_loyalty');
    expect(intelRejectReason('начислять баллы за отзыв')).toBe('payment_or_loyalty');
    expect(intelRejectReason('бонусы постоянным гостям')).toBe('payment_or_loyalty');
    expect(intelRejectReason('бонусную программу оператора')).toBe('payment_or_loyalty');
  });

  it('балласт и баллистика не считаются баллами', () => {
    expect(intelRejectReason('убрать балласт из описания маршрута')).toBeNull();
    expect(intelRejectReason('баллистическая траектория пепла')).toBeNull();
  });

  it('маршрутизация и специалисты не маскируют релиз модели', () => {
    expect(intelRejectReason('Вышел Claude Opus 5.5 — обновить маршрутизацию запросов')).toBe('bare_model_release');
    expect(intelRejectReason('GPT 5 для специалистов опубликован')).toBe('bare_model_release');
    expect(intelRejectReason('Обновить карточку маршрута под цитату Алисы')).toBeNull();
  });
});

describe('полезное не отсекается похожим словом', () => {
  it.each([
    'Бесплатный open-source сервис проверки разметки для страниц мест Ведара',
    'Островок открыл B2B-кабинет для туроператоров внутреннего туризма',
    'Главное изменение: добавить на страницу места блок вопросов для Алисы',
    'Убрать дубли во входящих заявках операторов',
    'Предупреждать в заявке, что выход без регистрации в МЧС опасен',
    'Показывать на карточке места силу землетрясения в баллах',
    'Вышел релиз MapLibre на GitHub: карта /map быстрее грузит тайлы',
    'Обновить установку бота: публикация расписания Кузьмича в Telegram',
  ])('%s', (text) => {
    expect(intelRejectReason(text)).toBeNull();
  });

  it('настоящие запреты рядом с этими словами остаются', () => {
    expect(intelRejectReason('Подключить платный сервис рассылок')).toBe('paid_promo');
    expect(intelRejectReason('Вышла модель SoulPlay на 27B параметров')).toBe('bare_model_release');
    expect(intelRejectReason('Открыта модель на 7 B')).toBe('bare_model_release');
    expect(intelRejectReason('Показать на главной блок туров')).toBe('homepage');
    expect(intelRejectReason('Убрать вход перед отправкой заявки')).toBe('login_before_request');
    expect(intelRejectReason('Принимать заявки без регистрации')).toBe('login_before_request');
    expect(intelRejectReason('Баллы за посещение вулканов')).toBe('payment_or_loyalty');
    expect(intelRejectReason('Релиз на GitHub: генератор картинок')).toBe('bare_model_release');
  });

  it('штормовое предупреждение и новые правила возврата остаются в выпуске, идея про баллы — нет', () => {
    const { text, dropped } = dropInapplicableDigestLines([
      '- Штормовое предупреждение: волнение моря 5 баллов у побережья',
      '- Госдума обязала туроператоров возвращать оплату за 10 дней',
      '- Конкурент запустил оплату баллами, стоит повторить у нас',
    ].join('\n'));
    expect(text).toContain('Штормовое предупреждение');
    expect(text).toContain('Госдума');
    expect(dropped.map((d) => d.reason)).toEqual(['payment_or_loyalty']);
  });

  it.each([
    'Подземные толчки 4 балла у Петропавловска',
    'Толчок силой 5 баллов у Усть-Камчатска',
    'Толчки силой до 4 баллов в Елизове',
    'Толчок силой в 4 балла у Мильково',
    'Ночью ощущались толчки 3-4 балла',
    'Показывать на карточке тура: покупка билета в парк по ссылке',
    'Предупреждать в заявке о маршруте без авторизации парка',
  ])('ревью #4717: %s', (text) => {
    expect(intelRejectReason(text)).toBeNull();
  });

  it('послабление не открывает дверь настоящему запрету', () => {
    expect(intelRejectReason('Принимать заявки на маршрут без регистрации')).toBe('login_before_request');
    expect(intelRejectReason('Заявка без авторизации со страницы парка')).toBe('login_before_request');
    expect(intelRejectReason('Дать толчок продажам: баллы за отзыв')).toBe('payment_or_loyalty');
    expect(intelRejectReason('Толчок 2027 года: начислять баллы за отзыв')).toBe('payment_or_loyalty');
    expect(intelRejectReason('Покупка качественных ссылок на сайт')).toBe('paid_promo');
    const { text, dropped } = dropInapplicableDigestLines([
      '- [Камчатка] [Safety-слой] Начислять бонусы за отзывы',
      '- МЧС обновило сводку по вулкану',
      '  Внедрить оплату баллами',
      '- Нужно возвращать оплату за 10 дней: закон вступил в силу',
    ].join('\n'));
    expect(dropped).toHaveLength(2);
    expect(text).toBe('- МЧС обновило сводку по вулкану\n- Нужно возвращать оплату за 10 дней: закон вступил в силу');
  });

  it('предложение не проходит под словом «вулкан» или «закон», маркер и перенос строки его не прячут', () => {
    const { text, dropped } = dropInapplicableDigestLines([
      '- Внедрить оплату баллами для туров на вулкан',
      '- [Safety-слой] Начислять бонусы за отзывы',
      '* Закончить подключение оплаты',
      '1. Принимать оплату по закону о туризме',
      '- Обновить страницу места',
      '  и внедрить кешбэк',
      '',
      'Камчатка',
      '- МЧС: оплату за отменённый выход к вулкану вернут',
    ].join('\n'));
    expect(dropped).toHaveLength(5);
    expect(text).toBe('\nКамчатка\n- МЧС: оплату за отменённый выход к вулкану вернут');
  });

  it('мост в эволюцию судит дело, а не повод', () => {
    const summary = 'Госдума обязала туроператоров возвращать оплату за 10 дней';
    const out = monitorFindingsToProposals([{
      domain: 'tourism', urgency: 'notable', summary,
      action_items: ['[высокий] — Обновить страницу условий отмены тура', '[низкий] — Начислять баллы за отзыв'],
    }]);
    expect(out.map((p) => p.title)).toEqual(['Обновить страницу условий отмены тура']);
    expect(parseIntelProposals(JSON.stringify([
      { title: 'Обновить страницу условий отмены', description: summary, suggestion: 'Добавить срок возврата на карточку тура' },
      { title: 'Поощрить туристов', description: 'Отзывов мало', suggestion: 'Начислять баллы за отзыв' },
    ]))).toHaveLength(1);
  });

  it('срок первых броней назван датой, а не «через два-три месяца»: промпт живёт дольше', () => {
    expect(VEDAR_PROMPT_BLOCK).toContain('с марта 2027');
    expect(VEDAR_PROMPT_BLOCK).not.toMatch(/через \S+ месяц/);
  });
});

describe('innovator смотрит не только заголовок', () => {
  it('путь app/page.tsx отсекает предложение с невинным title', () => {
    const raw = JSON.stringify([{
      title: 'Поправить витрину',
      why: 'Триггер: на карточке места нет ссылки',
      files_to_change: ['app/page.tsx'],
      implementation_steps: ['1. Добавить блок'],
      acceptance_criteria: ['Блок виден'],
      complexity: 'small',
      category: 'ux',
    }]);
    const { proposals } = parseProposalsResponse(raw);
    expect(proposals).toEqual([]);
  });

  it('начислять баллы в шагах отсекается, даже если title чистый', () => {
    const raw = JSON.stringify([{
      title: 'Поощрение отзыва',
      why: 'Триггер: отзывов мало',
      files_to_change: ['lib/tours/offer-order.ts'],
      implementation_steps: ['1. Начислять баллы за отзыв'],
      acceptance_criteria: ['Отзыв сохранён'],
      complexity: 'small',
      category: 'feature',
    }]);
    const { proposals } = parseProposalsResponse(raw);
    expect(proposals).toEqual([]);
  });
});

describe('срочность монитора и канал', () => {
  it('событие безопасности не роняется, если пункты действий отсеяны', () => {
    expect(urgencyAfterOwnerFilter(
      'critical',
      'МЧС: из-за лавинной опасности закрыты маршруты',
      2,
      0,
    )).toBe('critical');
  });

  it('обычная находка без дел после отсева становится informational', () => {
    expect(urgencyAfterOwnerFilter(
      'notable',
      'Площадка запустила программу лояльности',
      1,
      0,
    )).toBe('informational');
  });

  it('пустой выпуск из-за отсева не глушит AI-канал, повтор до отсева — глушит', () => {
    expect(ownerFilterAbortsAiChannel({
      reason: 'all_sections_empty',
      linesDropped: 3,
      alreadyRepeatBeforeFilter: false,
    })).toBe(false);
    expect(ownerFilterAbortsAiChannel({
      reason: 'all_sections_empty',
      linesDropped: 0,
      alreadyRepeatBeforeFilter: false,
    })).toBe(true);
    expect(ownerFilterAbortsAiChannel({
      reason: 'near_repeat',
      linesDropped: 2,
      alreadyRepeatBeforeFilter: false,
    })).toBe(false);
    expect(ownerFilterAbortsAiChannel({
      reason: 'near_repeat',
      linesDropped: 2,
      alreadyRepeatBeforeFilter: true,
    })).toBe(true);
  });
});

describe('удержанный выпуск не стирает утренний из памяти повторов', () => {
  it('запись суток сохраняет уже ушедший владельцу текст, если вечерний выпуск удержан отсевом', () => {
    const text = src('lib/agents/scout-digest.ts');
    expect(text).toContain('compiled_truth: keptTruth ?? digest');
    expect(text).toContain('sent_to_tg: sent || keptSent');
    expect(text).toMatch(/if \(ownerHeld && prev && prevMeta\?\.sent_to_tg !== false && prev\.compiled_truth\)/);
  });

});
