/**
 * Пожелание к выходным — не тревога места (#4625).
 *
 * 25.12 пост МЧС «Личный состав … желают тебе #БезопасныхВыходных» стоял
 * в `alerts` у каждого опрошенного места, включая зелёные Корякский
 * заповедник и Курильское озеро. Цвет места строка не меняла, но турист и
 * агент читали её как предупреждение. В строке нет ни опасности, ни места,
 * ни срока; «по Камчатскому краю» — имя управления, не охват.
 *
 * Годовщина и приветствие в начале строки этот текст пропускают. Проверяется
 * поведение: приём не делает из пожелания события, уже лежащая строка
 * снимается следующим прогоном, настоящее предупреждение остаётся.
 */
import { describe, it, expect } from 'vitest';
import {
  classifyMchsItem, classifyMchsItems, isWellWishPost, titleFromText, mchs_zones,
} from '@/lib/services/safety/seismic-parser';
import { rejectedGenre, pruneRejectedGenres, wishTitleReplacement, type QueryFn } from '@/lib/services/safety/alert-prune';

const PUB = 'Thu, 25 Dec 2026 07:00:00 +1200';
const WISH = 'Личный состав Главного управления МЧС России по Камчатскому краю и его подразделений желают тебе #БезопасныхВыходных';

const classify = (title: string, desc = '', prefix = 'vk_mchs') =>
  classifyMchsItem('x', title, desc, PUB, 'https://vk.com/x', prefix);

describe('пожелание к выходным — не тревога', () => {
  it('подпись поста 25.12 не становится событием', () => {
    expect(isWellWishPost(WISH)).toBe(true);
    expect(classify('', WISH)).toBeNull();
    expect(classifyMchsItems('x', '', WISH, PUB, 'https://vk.com/x', 'vk_mchs')).toEqual([]);
    expect(classify(WISH, '')).toBeNull();
  });

  it('другие формы того же жанра — тоже', () => {
    for (const t of [
      'Желаем вам #БезопасныхВыходных',
      'Желаем всем спокойных выходных',
      'Хороших выходных, камчатцы',
      'С наступающим Новым годом',
      'Личный состав желает тебе безопасных выходных',
    ]) {
      expect(isWellWishPost(t), t).toBe(true);
      expect(classify('', t), t).toBeNull();
    }
  });

  it('уже лежащая строка снимается следующим прогоном', async () => {
    expect(rejectedGenre(WISH)).toBe('well_wish');
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const q: QueryFn = async <T,>(sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (/SELECT[\s\S]*external_alerts/i.test(sql)) {
        return { rows: [{ id: 'w1', title: WISH, description: null, created_at: PUB }] as T[] };
      }
      if (/UPDATE location_real_time_status/i.test(sql)) return { rows: [{ id: 'p1' }] as T[] };
      return { rows: [] as T[] };
    };
    const r = await pruneRejectedGenres(q);
    expect(r.removed).toBe(1);
    expect(r.by_genre.well_wish).toBe(1);
    const del = calls.find((c) => /DELETE FROM external_alerts/i.test(c.sql));
    expect(del?.params[0]).toEqual(['w1']);
  });
});

describe('настоящее предупреждение пожеланием не съедается', () => {
  it('шторм в той же записи остаётся погодой, заголовок — про шторм', () => {
    const post = `${WISH}. Ожидается сильный ветер до 30 м/с по Камчатскому краю.`;
    expect(isWellWishPost(post)).toBe(false);
    const ev = classify('', post);
    expect(ev).not.toBeNull();
    expect(ev!.alert_type).toBe('weather');
    expect(ev!.title.toLowerCase()).toContain('ветер');
    expect(ev!.title.toLowerCase()).not.toContain('желают');
    expect(titleFromText(post).toLowerCase()).toContain('ветер');
  });

  it('лавина после пожелания остаётся лавиной', () => {
    const post = 'Желаем вам безопасных выходных. В горах Камчатки сохраняется лавинная опасность, туристам не рекомендуется выходить на склоны.';
    expect(isWellWishPost(post)).toBe(false);
    const ev = classify('', post);
    expect(ev?.alert_type).toBe('avalanche');
    expect(ev?.title.toLowerCase()).toContain('лавин');
  });

  it('предупреждение без пожелания не задето', () => {
    const t = 'Штормовое предупреждение. Ожидается сильный ветер до 25 м/с.';
    expect(isWellWishPost(t)).toBe(false);
    expect(rejectedGenre(t)).toBeNull();
    expect(classify('', t)?.alert_type).toBe('weather');
  });

  it('имя управления в настоящем предупреждении по-прежнему даёт край', () => {
    const t = 'ГУ МЧС России по Камчатскому краю: ожидается сильный ветер до 25 м/с.';
    expect(isWellWishPost(t)).toBe(false);
    const ev = classify('', t);
    expect(ev?.alert_type).toBe('weather');
    expect(mchs_zones(t).length).toBeGreaterThan(1);
  });

  it('«безопасный выход на маршрут закрыт» — не пожелание', () => {
    const t = 'Безопасный выход на маршрут закрыт до улучшения погоды.';
    expect(isWellWishPost(t)).toBe(false);
    expect(classify('', t)).not.toBeNull();
  });
});

describe('пост с пожеланием сверху и предупреждением ниже', () => {
  // Само пожелание событием не было: им пост делали слова ниже, а заголовком
  // шла первая строка — без точки в конце.
  const POST = `${WISH}\n\nВ горах края лавинная опасность до 29 декабря`;

  it('заголовок — предупреждение, а не пожелание', () => {
    const ev = classify('', POST);
    expect(ev?.alert_type).toBe('avalanche');
    expect(ev?.title).toBe('В горах края лавинная опасность до 29 декабря');
  });

  it('лежащая запись получает свой заголовок и не удаляется', async () => {
    expect(rejectedGenre(WISH, POST)).toBeNull();
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const q: QueryFn = async <T,>(sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return { rows: (/^\s*SELECT/i.test(sql) ? [{ id: '7', title: WISH, description: POST, created_at: PUB }] : []) as T[] };
    };
    const r = await pruneRejectedGenres(q);
    expect(r).toMatchObject({ removed: 0, retitled: 1 });
    expect(calls.some((c) => /DELETE FROM external_alerts/i.test(c.sql))).toBe(false);
    expect(calls.find((c) => /UPDATE external_alerts/i.test(c.sql))?.params)
      .toEqual([['7'], ['В горах края лавинная опасность до 29 декабря']]);
    expect(calls.find((c) => /UPDATE location_real_time_status/i.test(c.sql))?.params).toEqual([[WISH]]);
  });

  it('обычный заголовок не трогается', () => {
    expect(wishTitleReplacement('Лавинная опасность', `Лавинная опасность. ${WISH}`)).toBeNull();
  });

  it('опасность, которой нет в списке слов, под пожеланием не пропадает', () => {
    for (const t of ['Хороших выходных! Тайфун идёт к югу Камчатки', 'Гололедица в Елизове. Хороших выходных', `${WISH}\nНеизвестное явление в Елизове`]) {
      expect(isWellWishPost(t), t).toBe(false);
    }
  });

  it('предупреждение в одной фразе с пожеланием остаётся, даже без слова из списка', () => {
    let events = 0;
    for (const tail of [
      'на реках поднялся уровень воды', 'въезд разрешён только по пропускам', 'в горах сошёл сель',
      'приостановлено посещение природных парков «Налычево» и «Южно-Камчатский»',
      'на Вилючинском перевале пропускной режим', 'в лесах действует особый режим', 'ожидает сильный дождь',
    ]) {
      const bare = classify('', `Сегодня ${tail}.`);
      const t = `Желаем вам безопасных выходных, ${tail}.`;
      const ev = classify('', t);
      expect(ev?.alert_type, t).toBe(bare?.alert_type);
      if (ev) {
        events++;
        expect(isWellWishPost(t), t).toBe(false);
        expect(rejectedGenre(t, t), t).toBeNull();
        expect(classify('', `${t}\nУточняйте информацию в МЧС`)?.title, t).toContain(tail);
      }
    }
    expect(events, 'примеры обязаны давать события, иначе сверять нечего').toBeGreaterThanOrEqual(4);
  });

  it('«в связи с наступающими праздниками» и «небезопасные выходные» — не пожелания', () => {
    expect(isWellWishPost('В связи с наступающими праздниками изменён график приёма')).toBe(false);
    expect(isWellWishPost('Впереди небезопасные выходные на реках')).toBe(false);
  });

  it('приветствие и «дорогие» перед пожеланием его не прячут', () => {
    for (const head of ['Доброе утро!', 'Желаем тебе, дорогой друг, хороших выходных!', 'Дорогие друзья!', 'Доброе утро, Камчатка!\n']) {
      const wish = `${head} Желаем вам, дорогие камчатцы, безопасных выходных`;
      expect(isWellWishPost(wish), wish).toBe(true);
      expect(classify('', `${wish}\nВ горах края лавинная опасность до 29 декабря`)?.title, wish)
        .toBe('В горах края лавинная опасность до 29 декабря');
    }
  });

  it('короткая тревога после обращения приветствием не считается', () => {
    const t = `Друзья, сошла лавина! ${WISH}`;
    expect(isWellWishPost(t)).toBe(false);
    expect(titleFromText(t).toLowerCase()).toContain('лавина');
    expect(isWellWishPost('Желаем безопасных выходных на дорогах')).toBe(false);
  });
});
