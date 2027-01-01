/**
 * #3932: морские предупреждения по Олюторскому району и акваториям (лента
 * 29.11) висели на Шивелуче, Ключевской, Безымянном и Толбачике. Оба
 * заголовка — дословно с прода (get_guardian_context «Шивелуч», 30.11).
 *
 * Ветер, названный на акватории или в морском подрайоне, — морской: на горные
 * и внутренние места он не ложится. Ветер без места и любое другое сухопутное
 * явление рядом — как раньше, тревога остаётся.
 */
import { describe, it, expect } from 'vitest';
import {
  isMarineAlert, LAND_TITLE, LAND_TITLE_NO_WIND, MARINE_ALERT_SQL, SEA_PLACE_TITLE,
} from '@/lib/safety/marine-alert';

const OLYUTORSKY = 'Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду, порывами — до 40–45 метров в секунду';
const SEAS = 'Экстренное предупреждение на 30 ноября - 2 декабря 2026 г. (штормовой ветер на акваториях и опасное волнение моря)';

describe('#3932: ветер на море — морская тревога', () => {
  it('заголовки с прода 29.11 — морские', () => {
    expect(isMarineAlert('weather', OLYUTORSKY)).toBe(true);
    expect(isMarineAlert('weather', SEAS)).toBe(true);
  });

  // #5106, лента 01.01: «ураганный» — тоже ветер. Заголовки дословно с прода.
  it('ураганный ветер на акваториях — морская тревога', () => {
    for (const title of [
      'Экстренное предупреждение на 2 января 2027 г. (ураганный ветер на акваториях)',
      'В районах 11220 (акватория у побережья Усть-Большерецкого округа) и 11250 (акватория у побережья Петропавловск-Камчатского и Вилючинского городских округов, Елизовского округа) прогнозируется ветер ураганной силы',
      'Ураганные порывы ветра на акватории Авачинского залива',
    ]) expect(isMarineAlert('weather', title), title).toBe(true);
  });

  it('ветер без места — по-прежнему сухопутный: вулкана касается', () => {
    expect(isMarineAlert('weather', 'Экстренное предупреждение (сильный ветер, опасное волнение моря)')).toBe(false);
    expect(isMarineAlert('weather', 'Сильный ветер в районе Ключей')).toBe(false);
    expect(isMarineAlert('weather', 'Сильный ветер, переливание кос морской водой')).toBe(false);
  });

  it('сухопутное явление рядом с акваторией оставляет тревогу на месте', () => {
    expect(isMarineAlert('weather', 'Сильный ветер на акваториях и метель на побережье')).toBe(false);
    expect(isMarineAlert('weather', 'Снег и ветер в акватории Авачинской губы')).toBe(false);
    expect(isMarineAlert('weather', 'Ураган на акваториях')).toBe(false);
    expect(isMarineAlert('weather', 'Ураганный ветер на акваториях и на побережье')).toBe(false);
    expect(isMarineAlert('weather', 'Ураганный ветер на акваториях и на перевалах')).toBe(false);
    expect(isMarineAlert('weather', 'Ураганный ветер')).toBe(false);
  });

  it('только погодная: цунами и паводок правило не трогает', () => {
    expect(isMarineAlert('tsunami_warning', SEAS)).toBe(false);
    expect(isMarineAlert('flood', OLYUTORSKY)).toBe(false);
  });

  it('номер района — только пятизначный морской подрайон', () => {
    expect(SEA_PLACE_TITLE.test('в районе 11280 (олюторский район)')).toBe(true);
    expect(SEA_PLACE_TITLE.test('в районе 112 км трассы')).toBe(false);
    expect(SEA_PLACE_TITLE.test('в районе 1128000')).toBe(false);
  });

  it('из LAND_TITLE убран только ветер: опечатка в источнике не выключит сухопутное молча', () => {
    expect(LAND_TITLE_NO_WIND.source).not.toBe(LAND_TITLE.source);
    expect(LAND_TITLE_NO_WIND.test('ветер')).toBe(false);
    expect(LAND_TITLE_NO_WIND.test('шквал')).toBe(false);
    for (const w of ['метель', 'снег', 'дождь', 'ураган', 'пепел', 'цунами', 'туман']) {
      expect(LAND_TITLE_NO_WIND.test(w), w).toBe(true);
    }
  });

  it('SQL держит то же правило', () => {
    expect(MARINE_ALERT_SQL).toContain(SEA_PLACE_TITLE.source);
    expect(MARINE_ALERT_SQL).toContain(LAND_TITLE_NO_WIND.source);
  });
});
