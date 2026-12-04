/**
 * #3931: «Зимник Анавгай - Тигиль» отвечал «Не сегодня», а причиной печатал
 * новость об открытии автозимника. Входы — дословно с прода 30.11
 * (/api/routes/f730f886-…/verdict), порядок сохранён.
 *
 * Правило: при новости об открытии дорожный запрет остаётся запретом, но
 * причина — «статус дороги не подтверждён», а не заголовок открытия. Другие
 * запреты не ослабляются и называются сами.
 */
import { describe, it, expect } from 'vitest';
import { goVerdict, type RouteSignals } from '@/lib/routes/go-verdict';

const OPENED = 'На Камчатке открыли часть закрытого ранее автозимника «Анавгай — Палана»';
const CLOSED = 'Временно закрыт проезд для легкового транспорта на участке с 230-го по 435-й км автозимника, между селом Тигиль и посёлком Палана';
const LIMITED = 'Временно ограничено движение для легкового транспорта на участке атозимника «Анавгай — Палана»';
const STORM = 'Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду, порывами — до 40–45 метров в секунду';

const base: Omit<RouteSignals, 'alerts'> = {
  volcanoes: [], inSeason: null, weather: null, closures: [],
};

const PROD_3931: RouteSignals = {
  ...base,
  alerts: [
    { title: OPENED, severity: 2, type: 'road_closure', zonal: false },
    { title: CLOSED, severity: 2, type: 'road_closure', zonal: false },
    { title: LIMITED, severity: 2, type: 'road_closure', zonal: false },
    { title: STORM, severity: 2, type: 'weather', zonal: true },
  ],
};

describe('#3931: новость об открытии дороги не становится причиной запрета', () => {
  it('прод 30.11: запрет остаётся, причина — статус не подтверждён, без заголовка открытия как запрета', () => {
    const v = goVerdict(PROD_3931);
    expect(v.status).toBe('no');
    expect(v.code).toBe('alert_ban');
    expect(v.reason).not.toBe(`МЧС: ${OPENED}`);
    expect(v.reason).toMatch(/^Статус дороги не подтверждён/);
    expect(v.reason).toContain(CLOSED);
    expect(v.reason).toMatch(/Уточните у МЧС или Камчатуправтодора/);
  });

  it('один пост «открыли часть … остальное закрыто» — тоже запрет с честной причиной', () => {
    const v = goVerdict({ ...base, alerts: [{ title: OPENED, severity: 2, type: 'road_closure', zonal: false }] });
    expect(v.status).toBe('no');
    expect(v.reason).toMatch(/^Статус дороги не подтверждён/);
  });

  it('другой запрет (не дорога) рядом с открытием не ослабляется и называется сам', () => {
    const v = goVerdict({
      ...base,
      alerts: [
        { title: OPENED, severity: 2, type: 'road_closure', zonal: false },
        { title: 'Туристам запрещено выходить на маршруты из-за циклона', severity: 2, type: 'weather', zonal: false },
      ],
    });
    expect(v.status).toBe('no');
    expect(v.reason).toBe('МЧС: Туристам запрещено выходить на маршруты из-за циклона');
  });

  it('закрытие без новости об открытии — как раньше', () => {
    const v = goVerdict({ ...base, alerts: [{ title: CLOSED, severity: 2, type: 'road_closure', zonal: false }] });
    expect(v).toMatchObject({ status: 'no', code: 'alert_ban', reason: `МЧС: ${CLOSED}` });
  });

  it('«закрыли» и «перекрыли» открытием не считаются', () => {
    const v = goVerdict({
      ...base,
      alerts: [{ title: 'На Камчатке закрыли автозимник «Анавгай — Палана»', severity: 2, type: 'road_closure', zonal: false }],
    });
    expect(v.reason).toBe('МЧС: На Камчатке закрыли автозимник «Анавгай — Палана»');
  });

  it('открытие без запретов зелёным само по себе не делает и запретом не становится', () => {
    const v = goVerdict({ ...base, alerts: [{ title: OPENED, severity: 1, type: 'road_closure', zonal: false }] });
    expect(v.status).toBe('caution');
  });
});
