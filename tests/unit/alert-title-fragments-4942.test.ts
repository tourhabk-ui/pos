/**
 * #4942 (31.12): заголовок предупреждения — обрывок списка.
 *
 * Лента 30–31.12 дословно (safety_status и get_guardian_context):
 *   - «Природный парк «Южно-Камчатский», маршруты закрыты,» — с запятой на
 *     конце, причиной красного статуса у Горелого, Мутновского и ещё пяти мест;
 *   - «Кроме того, лавинная опасность объявлена на территориях Кроноцкого
 *     заповедника и Ключевской группы вулканов» — без строки, к которой
 *     относится «кроме того», на десяти местах.
 *
 * Сами посты 30.12 снять не удалось: каналы из песочницы закрыты. Тексты ниже
 * собраны по образцу сводок 19.12 и 24.12 (`park-bulletin-list.test.ts`, где
 * пункты списка кончаются запятой и точкой с запятой) так, чтобы разбор дал
 * ровно те заголовки, что стояли в ленте.
 *
 * Судит поведение: разбор поста, заголовок события, чистку уже записанного.
 */
import { describe, expect, it, vi } from 'vitest';

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/database', () => ({ query: dbQuery }));
vi.mock('@/lib/safety/ledger', () => ({
  appendSafetyEvent: vi.fn(async () => ({ id: 'ledger-1' })),
  hashPayload: () => 'hash',
}));

import {
  classifyMchsItem, classifyMchsItems, saveEvent, tidyAlertTitle, titleFingerprint, titleFromText, titleKeyFromText,
} from '@/lib/services/safety/seismic-parser';
import { fragmentTitleReplacement, pruneRejectedGenres, type QueryFn } from '@/lib/services/safety/alert-prune';
import { roadAlertNamesRoute } from '@/lib/safety/road-route-alert';

const PUB = '2026-12-30T05:00:00Z';

const SUMMARY_TITLE = 'Еженедельная сводка о доступности туристических объектов';
const SUMMARY_30 = [
  'На большинстве рек Камчатского края сохраняются процессы ледообразования, выход на лёд опасен для жизни.',
  'Природные парки:',
  '🔴 «Южно-Камчатский», маршруты закрыты,',
  '🔴 «Ключевской» — маршруты закрыты, передвижение в районах вулканов крайне опасно.',
  '🌋 Не рекомендуется приближаться к вулканам Мутновский, Безымянный, Ключевской, Крашенинникова. Шивелуч — разрешено приближение радиусе не более, чем на 10 км от вершины.',
].join('\n');

const AVALANCHE_EXTRA = 'Кроме того, лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов.';
const AVALANCHE_POST = [
  'Со 2 по 5 января на территории края будет действовать лавинная опасность в горных районах Елизовского и Мильковского округов.',
  AVALANCHE_EXTRA,
  'В Петропавловске-Камчатском ожидается снег и метель, видимость ухудшится до 500 метров.',
].join('\n');

const LEAD_IN = /^(?:так,|также|кроме\s+того|помимо\s+этого|при\s+этом)[,\s]/iu;

describe('сводка парков: пункт списка с запятой на конце', () => {
  const events = classifyMchsItems('tg/5100', SUMMARY_TITLE, SUMMARY_30, PUB, 'https://t.me/visitkamchatka41/5100', 'visitkamchatka');
  const closures = events.filter((e) => e.alert_type === 'park_closure');

  it('оба парка закрыты, у каждого целый заголовок', () => {
    expect(closures.map((e) => e.title).sort()).toEqual([
      'Природный парк «Ключевской» — маршруты закрыты, передвижение в районах вулканов крайне опасно',
      'Природный парк «Южно-Камчатский», маршруты закрыты',
    ]);
    expect(closures.flatMap((e) => e.affected_parks ?? []).sort()).toEqual(['klyuchevskoy', 'yuzhno-kamchatsky']);
  });

  it('ни один заголовок сводки не кончается знаком списка', () => {
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) expect(e.title, e.title).not.toMatch(/[,;]\s*$/u);
  });
});

describe('строка «Кроме того, …», оставшаяся своим пунктом', () => {
  const events = classifyMchsItems('vk.com/wall-1_9', '', AVALANCHE_POST, PUB, 'https://vk.com/wall-1_9', 'vk_mchs');
  // Описание открывается сроком из всего поста («Срок по сообщению МЧС: …»), текст пункта — за ним.
  const extra = events.find((e) => e.description.includes('Кроме того'));

  it('остаётся своим предупреждением о лавинах', () => {
    expect(extra?.alert_type).toBe('avalanche');
    expect(events.filter((e) => e.alert_type === 'avalanche')).toHaveLength(2);
  });

  it('заголовок читается без строки выше', () => {
    expect(extra?.title).toBe('Лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов');
    for (const e of events) expect(e.title, e.title).not.toMatch(LEAD_IN);
  });

  it('текст пункта и id поста прежние: уже записанный пост второй строкой не ляжет', () => {
    expect(extra?.description).toContain(AVALANCHE_EXTRA);
    expect(extra?.source_id).toBe(`vk_mchs/2026-12-30/t${titleFingerprint(titleKeyFromText(AVALANCHE_EXTRA))}`);
  });
});

describe('tidyAlertTitle: что правится и что нет', () => {
  it('знак списка на конце уходит, многоточие обрезки остаётся', () => {
    expect(tidyAlertTitle('Природный парк «Южно-Камчатский», маршруты закрыты,')).toBe('Природный парк «Южно-Камчатский», маршруты закрыты');
    expect(tidyAlertTitle('Закрыт проезд по автодороге Мильково — Ключи;')).toBe('Закрыт проезд по автодороге Мильково — Ключи');
    expect(tidyAlertTitle('Уровень воды растёт до 40 сантиметров в сутки…')).toBe('Уровень воды растёт до 40 сантиметров в сутки…');
  });

  it('вводное слово продолжения уходит, остаток — с заглавной', () => {
    expect(tidyAlertTitle('Также закрыт проезд по автозимнику Анавгай — Тигиль из-за метели')).toBe('Закрыт проезд по автозимнику Анавгай — Тигиль из-за метели');
    expect(tidyAlertTitle('При этом в селе Соболево замечен медведь')).toBe('В селе Соболево замечен медведь');
    expect(tidyAlertTitle('Так, в районе 11280 ожидается ветер до 30 метров в секунду')).toBe('В районе 11280 ожидается ветер до 30 метров в секунду');
  });

  it('два вводных слова подряд снимаются за один вызов: повторная чистка ничего не меняет (ревью Bugbot 02.01)', () => {
    const once = tidyAlertTitle('Кроме того, также закрыт проезд по автозимнику Анавгай — Тигиль,');
    expect(once).toBe('Закрыт проезд по автозимнику Анавгай — Тигиль');
    expect(tidyAlertTitle(once)).toBe(once);
    expect(fragmentTitleReplacement(once)).toBeNull();
  });

  it('не вводное слово не трогается', () => {
    for (const t of [
      'Так называемый «зимник» закрыт до весны',
      'Так как перевал закрыт, проезд идёт в объезд',
      'Кроме того, что дорога закрыта, ожидается метель',
      'Также, метель',
      'На Камчатке объявлена лавинная опасность',
      // Предлог с местоимением, а не вводный оборот (ревью Bugbot 02.01).
      'При этом ветре выход в море на маломерных судах закрыт',
      'При этом условии движение по зимнику разрешено',
      'Кроме того случая, когда перевал открыт, проезда нет',
      'Помимо этого маршрута закрыт подъезд к Вилючинскому перевалу',
    ]) expect(tidyAlertTitle(t), t).toBe(t);
  });

  it('длинная фраза с вводным словом: приём и чистка записанного дают один заголовок (ревью Bugbot 02.01)', () => {
    const LONG = 'Так, на реках Елизовского округа ожидается подъём уровня воды интенсивностью до 20 сантиметров в сутки, '
      + 'на реках Усть-Большерецкого, Соболевского и Тигильского округов — до 40 сантиметров в сутки, '
      + 'на реках Мильковского округа — до 30 сантиметров в сутки. Возможен выход воды на пойму.';
    // Так заголовок лежал в записи до правки: обрезан по слову, с «Так,».
    const stored = 'Так, на реках Елизовского округа ожидается подъём уровня воды интенсивностью до 20 сантиметров в сутки, '
      + 'на реках Усть-Большерецкого, Соболевского и Тигильского округов — до 40 сантиметров в сутки…';
    const fresh = titleFromText(LONG);
    expect(fresh.startsWith('На реках')).toBe(true);
    expect(fresh.endsWith('…')).toBe(true);
    expect(fragmentTitleReplacement(stored)).toBe(fresh);
  });

  it('заголовок поста из одной строки правится тем же правилом', () => {
    expect(titleFromText(AVALANCHE_EXTRA)).toBe('Лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов');
  });

  it('маршрут узнаёт закрытие своей дороги и по заголовку без «Также»', () => {
    const title = tidyAlertTitle('Также закрыт проезд по автозимнику Анавгай — Тигиль из-за метели');
    expect(roadAlertNamesRoute('Зимник Анавгай - Тигиль', 'road_closure', title)).toBe(true);
  });
});

describe('уже записанные обрывки правит следующий прогон чистки', () => {
  const COMMA = 'Природный парк «Южно-Камчатский», маршруты закрыты,';
  const EXTRA = 'Кроме того, лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов';
  const WHOLE = 'Природный парк «Ключевской» — маршруты закрыты, передвижение в районах вулканов крайне опасно';

  it('обрывок получает целый заголовок, целый — ничего', () => {
    expect(fragmentTitleReplacement(COMMA)).toBe('Природный парк «Южно-Камчатский», маршруты закрыты');
    expect(fragmentTitleReplacement(EXTRA)).toBe('Лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов');
    expect(fragmentTitleReplacement(WHOLE)).toBeNull();
  });

  it('запись остаётся той же, прежняя строка уходит с мест, целые записи не тронуты', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const q: QueryFn = async <T,>(sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (/SELECT[\s\S]*FROM external_alerts/i.test(sql)) {
        return {
          rows: [
            { id: 'a1', title: COMMA, description: '«Южно-Камчатский», маршруты закрыты,', created_at: PUB },
            { id: 'a2', title: EXTRA, description: `${EXTRA}.`, created_at: PUB },
            { id: 'a3', title: WHOLE, description: WHOLE, created_at: PUB },
          ] as T[],
        };
      }
      if (/UPDATE location_real_time_status/i.test(sql)) return { rows: [{ id: 'p1' }, { id: 'p2' }] as T[] };
      return { rows: [] as T[] };
    };
    const r = await pruneRejectedGenres(q);
    expect(r.checked).toBe(3);
    expect(r.removed).toBe(0);
    expect(r.retitled).toBe(2);
    expect(calls.some((c) => /DELETE FROM external_alerts/i.test(c.sql))).toBe(false);
    const upd = calls.find((c) => /UPDATE external_alerts/i.test(c.sql));
    expect(upd?.params).toEqual([
      ['a1', 'a2'],
      [
        'Природный парк «Южно-Камчатский», маршруты закрыты',
        'Лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов',
      ],
    ]);
    const places = calls.find((c) => /UPDATE location_real_time_status/i.test(c.sql));
    expect(places?.params[0]).toEqual([COMMA, EXTRA]);
    expect(r.places_cleaned).toBe(2);
  });
});

describe('запись: заголовок любого пути приёма — тот же, что оставит чистка', () => {
  // Пост со своим заголовком `titleFromText` не проходит: заголовок даёт лента.
  const FEED_TITLE = 'Также закрыт проезд по автодороге Мильково — Ключи,';
  const TIDY = 'Закрыт проезд по автодороге Мильково — Ключи';

  it('событие с заголовком ленты сверяется и пишется с целым заголовком, id поста прежний', async () => {
    const ev = classifyMchsItem('x', FEED_TITLE, 'Движение закрыто из-за снежных заносов.', PUB, 'https://41.mchs.gov.ru/x', 'mchs');
    expect(ev?.title).toBe(FEED_TITLE);
    expect(fragmentTitleReplacement(FEED_TITLE)).toBe(TIDY);

    dbQuery.mockReset();
    dbQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    await saveEvent(ev!);

    const calls = dbQuery.mock.calls as Array<[string, unknown[]]>;
    const insert = calls.find(([sql]) => /INSERT INTO external_alerts/i.test(sql));
    expect(insert, 'до вставки запись дошла').toBeDefined();
    expect(insert![1]).toContain(TIDY);
    expect(insert![1]).not.toContain(FEED_TITLE);
    expect(insert![1]).toContain(ev!.source_id);
    // Сверка повтора идёт по тому же заголовку, что ляжет в запись.
    const dedup = calls.find(([sql]) => /regexp_replace\(lower\(trim\(title\)\)/i.test(sql));
    expect(dedup?.[1]).toContain(TIDY);
    // Записанное чистка уже не правит: правило одно.
    expect(fragmentTitleReplacement(TIDY)).toBeNull();
  });
});

describe('повтор до чистки: запись с прежним заголовком ещё лежит (ревью Bugbot 02.01)', () => {
  const OLD = 'Кроме того, лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов';
  const TIDY = 'Лавинная опасность объявлена на территориях Кроноцкого заповедника и Ключевской группы вулканов';
  const isDedup = (sql: string) => /regexp_replace\(lower\(trim\(title\)\)/i.test(sql);

  it('повтор сверяется и с заголовком как пришёл: второй строки нет', async () => {
    const ev = classifyMchsItem('y', OLD, 'Выход в горы не рекомендуется.', PUB, 'https://41.mchs.gov.ru/y', 'mchs');
    expect(ev?.title).toBe(OLD);

    dbQuery.mockReset();
    dbQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      // В базе лежит только запись с прежним заголовком.
      if (isDedup(sql) && params[1] === OLD) return { rows: [{ regraded: false }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    expect(await saveEvent(ev!)).toBe('skipped');

    const calls = dbQuery.mock.calls as Array<[string, unknown[]]>;
    expect(calls.filter(([sql]) => isDedup(sql)).map(([, params]) => params[1])).toEqual([TIDY, OLD]);
    expect(calls.some(([sql]) => /INSERT INTO external_alerts/i.test(sql))).toBe(false);
  });

  it('целый заголовок сверяется один раз', async () => {
    const ev = classifyMchsItem('z', 'На Камчатке объявлена лавинная опасность', 'Выход в горы не рекомендуется.', PUB, 'https://41.mchs.gov.ru/z', 'mchs');
    dbQuery.mockReset();
    dbQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    await saveEvent(ev!);
    const calls = dbQuery.mock.calls as Array<[string, unknown[]]>;
    expect(calls.filter(([sql]) => isDedup(sql))).toHaveLength(1);
  });
});
