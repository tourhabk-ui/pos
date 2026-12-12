// @vitest-environment node
/**
 * Параметр запуска бота Кузьмича с контекстом тура или компании (05.12).
 *
 * Слово владельца 05.12: мессенджеры и боты — одна из функций экосистемы
 * Ведара. Поэтому формат параметра один на Telegram и MAX: его собирает сайт
 * и разбирает общий код ботов (`lib/kuzmich/start-context`).
 *
 * Сторож судит поведение (CLAUDE.md §4): сборку и разбор вызовом, отказ на
 * опасный и чужой ввод, и связку с соседями — чужие разборщики параметра
 * запуска (привязка кабинета, команда, статус заявки, вход) не берут новый
 * формат себе, а новый разбор не берёт их параметры.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import {
  KUZMICH_MAX_BOT_URL,
  KUZMICH_TELEGRAM_BOT_URL,
  LEAD_START_PARAM,
  PARTNER_START_PREFIX,
  START_PARAM_MAX_LEN,
  TOUR_START_PREFIX,
  kuzmichMaxHref,
  kuzmichTelegramHref,
  parseStartContext,
  startContextParam,
  type StartContext,
} from '@/lib/kuzmich/start-context';
import { KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';
import { startActionOf } from '@/lib/max/verified-press';
import { normalizeBindCode } from '@/lib/partners/bind-code';
import { partnerTokenFromStart } from '@/lib/partners/channel-link';
import { memberTokenFromStart } from '@/lib/operators/member-channel';
import { statusTokenFromStart } from '@/lib/seat-requests/core';
import { guestKeyFromStart } from '@/lib/requests/request-chat';

/** Алфавит и длина параметра запуска Telegram. */
const TELEGRAM_START_RE = /^[A-Za-z0-9_-]{1,64}$/;

const TOUR: StartContext = { kind: 'tour', tourId: 88 };
const PARTNER: StartContext = { kind: 'partner', slug: 'andrey-zaporozhets' };

describe('сборка параметра запуска', () => {
  it('тур — номером, компания — адресом', () => {
    expect(startContextParam(TOUR)).toBe('tour_88');
    expect(startContextParam(PARTNER)).toBe('partner_andrey-zaporozhets');
  });

  it('параметр укладывается в алфавит и предел Telegram', () => {
    const longest = 'a'.repeat(START_PARAM_MAX_LEN - PARTNER_START_PREFIX.length);
    for (const context of [TOUR, PARTNER, { kind: 'tour', tourId: 9_999_999_999 }, { kind: 'partner', slug: longest }] as StartContext[]) {
      expect(startContextParam(context)).toMatch(TELEGRAM_START_RE);
    }
    expect(START_PARAM_MAX_LEN).toBe(64);
  });

  it.each([
    ['ноль', 0], ['отрицательный', -5], ['дробный', 1.5], ['не число', Number.NaN],
    ['бесконечность', Number.POSITIVE_INFINITY], ['длиннее десяти цифр', 12_345_678_901],
    ['небезопасное целое', Number.MAX_SAFE_INTEGER + 2],
  ])('номер тура «%s» в параметр не идёт', (_name, tourId) => {
    expect(startContextParam({ kind: 'tour', tourId })).toBeNull();
  });

  it.each([
    ['кириллица', 'камчатская-рыбалка'], ['заглавные', 'Andrey'], ['подчёркивание', 'a_b'],
    ['дефис в начале', '-a'], ['дефис в конце', 'a-'], ['два дефиса', 'a--b'], ['пусто', ''],
    ['пробел', 'a b'], ['перевод строки', 'a\nb'], ['знак вопроса', 'a?start=op_x'],
    ['длиннее предела', 'a'.repeat(START_PARAM_MAX_LEN - PARTNER_START_PREFIX.length + 1)],
  ])('адрес компании «%s» в параметр не идёт', (_name, slug) => {
    expect(startContextParam({ kind: 'partner', slug })).toBeNull();
  });

  it('нет контекста — нет параметра', () => {
    expect(startContextParam(null)).toBeNull();
    expect(startContextParam(undefined)).toBeNull();
  });
});

describe('ссылки на ботов', () => {
  it('один параметр на Telegram и MAX', () => {
    for (const context of [TOUR, PARTNER]) {
      const tg = new URL(kuzmichTelegramHref(context));
      const max = new URL(kuzmichMaxHref(context));
      expect(tg.origin + tg.pathname).toBe(KUZMICH_TELEGRAM_BOT_URL);
      expect(max.origin + max.pathname).toBe(KUZMICH_MAX_BOT_URL);
      expect(tg.searchParams.get('start')).toBe(startContextParam(context));
      expect(max.searchParams.get('start')).toBe(startContextParam(context));
    }
  });

  it('без контекста ссылка та же, что на общих экранах: старт lead', () => {
    expect(kuzmichTelegramHref()).toBe(KUZMICH_TELEGRAM_URL);
    expect(kuzmichMaxHref()).toBe(KUZMICH_MAX_URL);
    expect(kuzmichTelegramHref(null)).toBe(`${KUZMICH_TELEGRAM_BOT_URL}?start=${LEAD_START_PARAM}`);
  });

  it('контекст не уложился в параметр — ссылка общая, а не битая и не голая', () => {
    const cyrillic: StartContext = { kind: 'partner', slug: 'камчатская-рыбалка' };
    expect(kuzmichTelegramHref(cyrillic)).toBe(KUZMICH_TELEGRAM_URL);
    expect(kuzmichMaxHref(cyrillic)).toBe(KUZMICH_MAX_URL);
    expect(kuzmichTelegramHref({ kind: 'tour', tourId: 0 })).toBe(KUZMICH_TELEGRAM_URL);
  });
});

describe('разбор параметра запуска', () => {
  it('собранное разбирается обратно в тот же контекст', () => {
    for (const context of [TOUR, PARTNER, { kind: 'tour', tourId: 1 }, { kind: 'partner', slug: 'x9' }] as StartContext[]) {
      expect(parseStartContext(startContextParam(context))).toEqual(context);
    }
  });

  it.each([
    'tour_', 'tour_0', 'tour_01', 'tour_1a', 'tour_-1', 'tour_1 ', ' tour_1', 'tour_1\n', 'tour_1\nop_x',
    'TOUR_1', 'Tour_1', 'tour_12345678901', 'tour_1.5', 'tour_1e3', 'tour_٣',
    'partner_', 'partner_Ab', 'partner_a_b', 'partner_-a', 'partner_a-', 'partner_a--b', 'partner_рыбалка',
    'partner_a b', 'partner_a/b', 'partner_a?x', `partner_${'a'.repeat(57)}`,
    'tours_1', 'partners_a', 'xtour_1', '',
  ])('«%s» — не контекст', (param) => {
    expect(parseStartContext(param)).toBeNull();
  });

  it('не строка — не контекст', () => {
    for (const value of [null, undefined, 88, { kind: 'tour' }, ['tour_1'], true]) {
      expect(parseStartContext(value)).toBeNull();
    }
  });

  it('длиннее предела не разбирается, даже если начало верное', () => {
    expect(parseStartContext(`${PARTNER_START_PREFIX}${'a'.repeat(START_PARAM_MAX_LEN)}`)).toBeNull();
  });
});

describe('соседи: чужие параметры запуска', () => {
  const FOREIGN = [
    'lead', 'op_abcDEF123', 'om_abcDEF123', `sr_${'a'.repeat(32)}`, `sq_${'b'.repeat(32)}`, 'link_abc',
    'adm_abc', 'adt_abc', 'login-abc', 'route_12', 'ABC234', 'abc234',
  ];

  it('новый разбор не берёт параметры привязки, входа, статуса заявки и коды кабинета', () => {
    for (const param of FOREIGN) expect(parseStartContext(param), param).toBeNull();
  });

  it('разборщики привязки, входа и статуса заявки не берут новый формат', () => {
    for (const param of ['tour_1', 'tour_88', 'tour_234567', 'partner_andrey-zaporozhets', 'partner_abc234']) {
      expect(normalizeBindCode(param), `код кабинета: ${param}`).toBeNull();
      expect(startActionOf(param), `вид старта MAX: ${param}`).toBeNull();
      expect(partnerTokenFromStart(param), `чат кабинета: ${param}`).toBeNull();
      expect(memberTokenFromStart(param), `чат менеджера: ${param}`).toBeNull();
      expect(statusTokenFromStart(param), `статус запроса мест: ${param}`).toBeNull();
      expect(guestKeyFromStart(param), `переписка по заявке: ${param}`).toBeNull();
    }
  });

  it('префиксы нового формата не совпадают с чужими', () => {
    expect(TOUR_START_PREFIX).toBe('tour_');
    expect(PARTNER_START_PREFIX).toBe('partner_');
    for (const prefix of ['op_', 'om_', 'sr_', 'sq_', 'link_', 'adm_', 'adt_', 'login-', 'route_']) {
      expect(TOUR_START_PREFIX.startsWith(prefix) || prefix.startsWith(TOUR_START_PREFIX)).toBe(false);
      expect(PARTNER_START_PREFIX.startsWith(prefix) || prefix.startsWith(PARTNER_START_PREFIX)).toBe(false);
    }
  });
});
