/**
 * #3958, шаг 1: перепись писателей карточки партнёра (`INSERT INTO partners`).
 *
 * До шага 1 карточку партнёра заводили три двери регистрации с разной
 * логикой, и правку одной легко было не донести до другой. Теперь
 * регистрация партнёра — одна дверь (`app/api/auth/register`), две другие
 * сняты (410). Этот сторож держит список всех файлов, где пишется строка
 * `partners`, с причиной у каждого: новая дверь заведения карточки — красный,
 * пока не названа здесь; запись, у которой писателя больше нет, — тоже
 * красный (список только сокращается).
 *
 * Регулярка здесь — запрет на новую дверь, а не суд поведения (CLAUDE.md
 * §4, решение 13.10): поведение одной двери судят её собственные тесты.
 */
import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Кто пишет строку `partners` и почему. Список только сокращается. */
const WRITERS: Record<string, string> = {
  'app/api/auth/register/route.ts': 'одна дверь самостоятельной регистрации партнёра (страница /operators/join)',
  'lib/auth/partner-profile.ts': 'карточка роли при входе и «Войти как» — та же форма «вставь, если нет», что у регистрации',
  'lib/auth/operator-helpers.ts': 'автосоздание карточки оператору без неё — известный остаток (#3961, п. 4), решается отдельно',
  'app/api/admin/content/partners/route.ts': 'дверь администратора: заведение карточки из админки',
  'app/api/admin/operators/create/route.ts': 'дверь администратора: оператор, заведённый администратором',
  'app/api/admin/users/create-agent/route.ts': 'дверь администратора: агент, заведённый администратором',
  'app/api/partners/route.ts': 'дверь администратора: POST за requireAdmin',
  'app/api/cron/payment-test-setup/route.ts': 'крон по секрету: тестовая компания для проверки оплаты, не настоящий партнёр',
  'app/api/cron/sql-shape-check/route.ts': 'реестр форм SQL: копия запроса для PREPARE, не исполнение записи',
  'lib/services/ingest/visitkamchatka-guides.ts': 'импорт открытого реестра гидов, запускает администратор',
  'lib/services/ingest/visitkamchatka-operators.ts': 'импорт открытого реестра операторов, запускает администратор',
  'lib/services/tours/tours-visitkamchatka.ts': 'импорт туров открытого реестра с карточкой их оператора, запускает администратор',
  'lib/services/operators/partner.service.ts': 'метод create сервиса — вызовов из app нет; остаток, удаляется отдельно',
};

function writersInRepo(): string[] {
  const files = execSync("git ls-files 'app' 'lib'", { encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024 })
    .split('\n').filter((f) => /\.(ts|tsx)$/.test(f));
  return files.filter((f) => /INSERT\s+INTO\s+partners\b/.test(readFileSync(f, 'utf-8'))).sort();
}

describe('перепись писателей карточки партнёра (#3958)', () => {
  const found = writersInRepo();

  it('каждый файл, где пишется строка partners, назван с причиной', () => {
    expect(found.filter((f) => !WRITERS[f]), 'новая дверь заведения карточки партнёра — назвать здесь с причиной').toEqual([]);
    for (const [f, why] of Object.entries(WRITERS)) expect(why.length, f).toBeGreaterThan(30);
  });

  it('запись без писателя — удалить: список только сокращается', () => {
    expect(Object.keys(WRITERS).filter((f) => !found.includes(f))).toEqual([]);
  });

  it('снятые входы регистрации карточку больше не пишут', () => {
    expect(found).not.toContain('app/api/auth/register-operator/route.ts');
    expect(found).not.toContain('app/api/partners/register/route.ts');
  });
});
