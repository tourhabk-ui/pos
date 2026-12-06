/**
 * Тестовая бронь платформы — имя туриста начинается со слова «тест» или «test»
 * (любой регистр): «Тест Иван» и «test booking» — пробные, «Тестов Пётр» — нет.
 */
export function isTestTouristName(name: string | null | undefined): boolean {
  return /^\s*тест(\s|$|[^а-яё])/i.test(name ?? '') || /^\s*test(\s|$|[^a-z])/i.test(name ?? '');
}

/**
 * То же правило условием SQL — для переписей, которые считают брони в базе и
 * не тянут имена туристов наружу (пункт 0.6 плана броней). Регистр задан
 * классами букв, а не флагом `~*`: сравнение без регистра у кириллицы в
 * PostgreSQL зависит от локали базы, а классы — нет. Пробелы в начале — тот
 * же набор, что `\s` в JavaScript: `\s` PostgreSQL неразрывного пробела и
 * пробелов Юникода не знает. Совпадение с `isTestTouristName` на одних и тех
 * же именах проверяет сцена на настоящем PostgreSQL
 * (`tests/integration/partner-readiness.pg.test.ts`).
 *
 * `column` — выражение столбца с именем, только имя вида `b.tourist_name`.
 */
const JS_SPACE_SQL = '[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*';

export function testTouristNameSql(column: string): string {
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(column)) {
    throw new Error(`testTouristNameSql: недопустимое имя столбца ${column}`);
  }
  return `(COALESCE(${column}, '') ~ '^${JS_SPACE_SQL}[тТ][еЕ][сС][тТ]([^а-яёА-ЯЁ]|$)'`
    + ` OR COALESCE(${column}, '') ~ '^${JS_SPACE_SQL}[tT][eE][sS][tT]([^a-zA-Z]|$)')`;
}
