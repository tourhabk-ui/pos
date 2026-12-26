/** Мониторинг и история Вебмастера для подставной сети: 20 дней данных, по одной строке на текст. */
export const DAYS = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 11, 3 + i)).toISOString().slice(0, 10));

export const monitoringRow = (value: string, perDay: { shows: number; clicks?: number; position?: number }, days = DAYS) => ({
  text_indicator: { type: 'X', value },
  statistics: days.flatMap((date) => [
    { date, field: 'IMPRESSIONS', value: perDay.shows },
    { date, field: 'CLICKS', value: perDay.clicks ?? 0 },
    ...(perDay.position === undefined ? [] : [{ date, field: 'POSITION', value: perDay.position }]),
  ]),
});

export const monitoring = (rows: unknown[], body: string | undefined) => {
  const q = JSON.parse(body ?? '{}') as { offset: number; limit: number };
  return { count: rows.length, text_indicator_to_statistics: rows.slice(q.offset, q.offset + q.limit) };
};

export const history = (shows: number, clicks: number, days = DAYS) => {
  const line = (value: number) => days.map((d) => ({ date: `${d}T00:00:00.000+0300`, value }));
  return { indicators: { TOTAL_SHOWS: line(shows), TOTAL_CLICKS: line(clicks) } };
};
