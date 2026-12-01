/**
 * Утренний выпуск эволюции — по камчатскому времени (решение владельца 02.10:
 * «issues по расписанию в 7:30 по Камчатке»).
 *
 * Камчатка — UTC+12 без перехода на летнее время, значит 07:30 по Камчатке —
 * 19:30 UTC накануне. Цепочка: ревью (находит) → выпуск issues (заводит).
 * Выпуск идёт ПОСЛЕ ревью: иначе находки утреннего прогона ждали бы суток,
 * как было до 02.10 (ревью 05:50 UTC, выпуск 05:37 UTC — в обратном порядке).
 *
 * С 30.11 ревью планово два раза в неделю (пн и чт), в тот же утренний час;
 * выпуск issues остаётся ежедневным. Сторож держит связку: час ревью, дни
 * недели, порядок относительно выпуска в дни прогона, и что ни один слот
 * не попал в пик DeepSeek (§8). Ручной запуск ревью не снимается.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPeakCronSlot } from '@/lib/ai/deepseek-peak';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

type Slot = { minute: number; hour: number; dow: string };

function cronSlots(file: string): Slot[] {
  const crons = [...read(file).matchAll(/^\s*-\s*cron:\s*'(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)'/gm)];
  expect(crons.length, `${file}: ровно одно расписание`).toBe(1);
  return crons.map((m) => ({
    minute: Number(m[1]),
    hour: Number(m[2]),
    dow: m[5]!,
  }));
}

/** Единственная ежедневная строка: `- cron: 'M H * * *'`. */
function dailySlot(file: string): Slot {
  const [slot] = cronSlots(file);
  expect(slot.dow, `${file}: ежедневное расписание`).toBe('*');
  return slot;
}

/** Минуты от полуночи по Камчатке (UTC+12). */
const kamchatkaMinutes = ({ minute, hour }: Slot) => ((hour + 12) % 24) * 60 + minute;

const reviewWf = '.github/workflows/evo-review.yml';
const reportWf = '.github/workflows/evo-report.yml';
const reviewSrc = read(reviewWf);
const [review] = cronSlots(reviewWf);
const report = dailySlot(reportWf);

describe('утренний выпуск эволюции по Камчатке', () => {
  it('выпуск issues — около 07:30 по Камчатке, ежедневно', () => {
    const m = kamchatkaMinutes(report);
    expect(m).toBeGreaterThanOrEqual(7 * 60 + 20);
    expect(m).toBeLessThanOrEqual(7 * 60 + 40);
  });

  it('ревью — 07:11 по Камчатке, только понедельник и четверг', () => {
    expect(review.hour).toBe(19);
    expect(review.minute).toBe(11);
    expect(kamchatkaMinutes(review)).toBe(7 * 60 + 11);
    expect(review.dow).toBe('1,4');
    // Мутация «вернуть ежедневный cron» должна краснеть здесь, а не на проде.
    expect(reviewSrc).toMatch(/cron:\s*'11 19 \* \* 1,4'/);
    expect(reviewSrc).not.toMatch(/cron:\s*'11 19 \* \* \*'/);
  });

  it('в дни прогона ревью идёт раньше выпуска, с запасом на его работу, но в то же утро', () => {
    const gap = kamchatkaMinutes(report) - kamchatkaMinutes(review);
    // Ревью считает ~1–2 минуты; GitHub может опоздать — запас 10–60 минут.
    expect(gap).toBeGreaterThanOrEqual(10);
    expect(gap).toBeLessThanOrEqual(60);
  });

  it('ни ревью, ни выпуск не стоят в пике DeepSeek и не на :00', () => {
    for (const slot of [review, report]) {
      expect(isPeakCronSlot(slot.hour, slot.minute)).toBe(false);
      expect(slot.minute).not.toBe(0);
    }
  });

  it('расписание описано теми же словами в workflow: Камчатка названа', () => {
    expect(reviewSrc).toMatch(/07:11 по Камчатке/);
    expect(read(reportWf)).toMatch(/07:31 по Камчатке/);
  });

  it('ручной запуск ревью сохранён', () => {
    expect(reviewSrc).toMatch(/^\s*workflow_dispatch:\s*$/m);
  });
});
