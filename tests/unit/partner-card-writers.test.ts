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
 *
 * Обход — весь исполняемый код репозитория (`tests/helpers/repo-code.ts`:
 * любые расширения кода, пропущенное названо там с причиной), а имя таблицы —
 * в любом регистре, со схемой и в кавычках, как его принимает PostgreSQL.
 * Первая редакция смотрела только `app` и `lib`, только `.ts`/`.tsx` и только
 * `INSERT INTO partners` заглавными — три писателя в `scripts/` шли мимо неё
 * (ревью безопасности #4030; тот же случай у переписи туров, PR #3804).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoCodeFiles } from '../helpers/repo-code';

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
  // Ручные скрипты: их не зовёт ни workflow, ни start.js, ни package.json,
  // ни Dockerfile — последний тест ниже это держит.
  'scripts/scrape-guides-visitkamchatka.js': 'ручной скрипт: импорт открытого реестра гидов с консоли администратора, та же работа, что lib/services/ingest/visitkamchatka-guides.ts',
  'scripts/scrape-operators-visitkamchatka.js': 'ручной скрипт: импорт открытого реестра операторов с консоли администратора, та же работа, что lib/services/ingest/visitkamchatka-operators.ts',
  'scripts/seed-prod.js': 'ручной скрипт начальной загрузки операторов и их туров, запускается с консоли администратора',
};

/** Ручные скрипты из списка: автоматика их не запускает. */
const MANUAL_SCRIPTS = Object.keys(WRITERS).filter((f) => f.startsWith('scripts/'));

/** Заведение строки таблицы `partners`: вставка, MERGE и COPY; регистр, схема и кавычки любые. */
const PARTNERS = String.raw`(?:only\s+)?(?:"?public"?\s*\.\s*)?"?partners"?(?![\w"])`;
const PARTNER_WRITE = new RegExp(String.raw`\b(?:insert\s+into|merge\s+into|copy)\s+${PARTNERS}`, 'i');

const ROOT = process.cwd();

function writersInRepo(): string[] {
  return repoCodeFiles(ROOT).filter((f) => PARTNER_WRITE.test(readFileSync(join(ROOT, f), 'utf-8')));
}

/** Тексты, из которых автоматика запускает код: workflow, супервизор, сборка, команды npm. */
function automationTexts(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const wf = join(ROOT, '.github/workflows');
  for (const name of readdirSync(wf)) out.push([`.github/workflows/${name}`, readFileSync(join(wf, name), 'utf-8')]);
  for (const f of ['start.js', 'Dockerfile', 'package.json']) {
    if (existsSync(join(ROOT, f))) out.push([f, readFileSync(join(ROOT, f), 'utf-8')]);
  }
  return out;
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

  it('имя таблицы узнаётся в любом написании, которое примет PostgreSQL', () => {
    for (const q of [
      'INSERT INTO partners (id) VALUES ($1)',
      'insert into partners (id) values ($1)',
      'INSERT INTO public.partners (id) VALUES ($1)',
      'INSERT INTO "partners" (id) VALUES ($1)',
      'insert into "public"."partners"(id) values ($1)',
      'MERGE INTO partners p USING x ON TRUE WHEN NOT MATCHED THEN INSERT (id) VALUES (x.id)',
      'COPY partners (id) FROM STDIN',
    ]) expect(PARTNER_WRITE.test(q), q).toBe(true);
    for (const q of ['INSERT INTO partners_audit (id) VALUES ($1)', 'INSERT INTO partner_assets (id) VALUES ($1)', 'SELECT 1 FROM partners'])
      expect(PARTNER_WRITE.test(q), q).toBe(false);
  });

  it('ручные скрипты из списка автоматика не запускает', () => {
    expect(MANUAL_SCRIPTS).toHaveLength(3);
    const texts = automationTexts();
    expect(texts.length).toBeGreaterThan(3);
    for (const script of MANUAL_SCRIPTS) {
      const base = script.replace(/^scripts\//, '');
      expect(texts.filter(([, body]) => body.includes(base)).map(([f]) => f), script).toEqual([]);
    }
  });

  it('снятые входы регистрации карточку больше не пишут', () => {
    expect(found).not.toContain('app/api/auth/register-operator/route.ts');
    expect(found).not.toContain('app/api/partners/register/route.ts');
  });
});
