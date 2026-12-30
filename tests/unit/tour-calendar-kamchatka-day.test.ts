/**
 * Дата тура, брони и поездки не сравнивается с `CURRENT_DATE`: это день сессии
 * базы, а не Камчатки (30.12). Запрет по тексту — во всех файлах `app/`, `lib/`
 * и `components/`; поведение и представления базы судит настоящий сервер —
 * `tests/integration/live-seats-kamchatka-today.pg.test.ts`.
 */
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { repoCodeFiles } from '../helpers/repo-code';

const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '');

const COL = String.raw`(?<![\w:])(?:date|booking_date|tour_date|trip_date|departure_date|arrival_date)`;
const OP = String.raw`\s*(?:<=|>=|<>|<|>|=|BETWEEN)\s*`;
/** Колонка слева или справа, скобки вокруг и приведение типа не прячут сравнения. */
const BAN = new RegExp(`${COL}\\)*(?:::date)?${OP}\\(*CURRENT_DATE|CURRENT_DATE\\)*${OP}\\(*(?:\\w+\\.)?${COL}`, 'i');

/** Где день базы оставлен намеренно. Исправлено — запись убирается. */
const KNOWN: Record<string, string> = {
  'app/api/cron/tour-reminder/route.ts': 'крон идёт в 06:00 UTC: день базы и Камчатки совпадают',
  'lib/account/erase.ts': 'запас в сутки в сторону отказа удалять: выезд ещё может идти',
  'lib/agents/agents-outreach-counters.ts': 'окно в 180 дней, счётчик',
  'lib/guides/own-tours.ts': 'окно «последние 30 дней» в списке броней гида',
  'lib/transfers/service.ts': 'окно со вчерашнего дня: сдвиг учтён запасом',
};

describe('дата тура, брони и поездки — по Камчатке', () => {
  const files = repoCodeFiles()
    .filter((f) => /^(app|lib|components)\//.test(f))
    .map((f) => ({ f, code: noComments(readFileSync(f, 'utf8')) }));
  const found = files.filter(({ code }) => BAN.test(code)).map(({ f }) => f);

  it('обход не пуст', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('«сегодня» у базы берут только названные места, и каждая запись ещё нужна', () => {
    expect(found.sort()).toEqual(Object.keys(KNOWN).sort());
  });

  it.each([
    ['ta.date >= CURRENT_DATE', true],
    ['b.booking_date > (CURRENT_DATE)', true],
    ['CURRENT_DATE <= ta.date', true],
    ['booking_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7', true],
    ['expiry_date < CURRENT_DATE', false],
    ['created_at >= CURRENT_DATE', false],
    ['created_at::date = CURRENT_DATE', false],
  ])('форма «%s» → %s', (sql, bad) => {
    expect(BAN.test(sql)).toBe(bad);
  });
});
