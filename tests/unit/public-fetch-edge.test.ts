// @vitest-environment jsdom
/**
 * Публичная страница не зовёт API, которое Edge молча режет.
 *
 * Класс бага 21-22.08: клиентский код публичной страницы делает fetch к
 * /api-пути, которого нет в реестре публичных, — Edge отвечает
 * `401 Не авторизован` ДО кода роута, и функция мертва для гостя. Так
 * умерли форма полевой проверки, а перепись 22.08 нашла 75 таких вызовов:
 * поиск, каталоги, календарь, предупреждения безопасности. Залогиненный
 * владелец не видел этого никогда — у него есть кука.
 *
 * Сторож повторяет перепись на каждом прогоне:
 *   - собирает fetch('/api/...') из клиентских файлов ВНЕ разделов за входом;
 *   - спрашивает НАСТОЯЩИЙ реестр (isPublicApiPath), не копию правил;
 *   - непубличный вызов обязан быть в замороженном списке ниже.
 *
 * Список — не индульгенция, а учёт долга: каждая запись — вызов личного
 * API с публичной страницы, где клиент обязан сам обработать «нет входа»
 * (показать «Войти», спрятать блок — что угодно, кроме молчания). Список
 * может только СОКРАЩАТЬСЯ; новая запись требует того же решения, что и
 * запись в реестре: либо путь открывается осознанно, либо клиент гейтится.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'api']);
/** Разделы за входом: их клиенты законно зовут защищённые API. */
// Планер — за входом с 14.11 (слово владельца «6-3»): страница /planner без
// входа показывает экран входа, и его клиент законно зовёт закрытые API.
const PROTECTED_PREFIXES = ['app/hub', 'app/profile', 'app/operator', 'app/planner'].map(p => join(ROOT, p));
/**
 * Компоненты, монтируемые ТОЛЬКО на страницах за входом. Каталог components/
 * не знает, где его используют, поэтому принадлежность фиксируется здесь
 * по имени каталога.
 */
const PROTECTED_COMPONENT_DIRS = [
  'components/hub', 'components/operator', 'components/agent',
  'components/transfer-operator/Dashboard',
  // Админские панели монтируются только под /hub/admin (за входом). Пока
  // '/api/admin' стоял в публичном реестре, их вызовы считались публичными
  // и каталог тут не требовался; с закрытием префикса на Edge (01.09)
  // принадлежность фиксируется явно.
  'components/admin',
  // Экран «Клиенты» CRM (#2325) — только кабинеты партнёров и админа под
  // /hub; что его не импортирует никто вне app/hub, держит
  // tests/unit/crm-clients-screens.test.ts.
  'components/crm',
].map(p => join(ROOT, p));

/**
 * Учёт долга: личные API, которые публичная страница зовёт с обработкой
 * отсутствия входа на клиенте. Формат: "METHOD путь" («X» — сегмент-параметр).
 */
const KNOWN_PERSONAL_CALLS = new Set([
  'POST /api/upload/tour-video',    // кабинет гида «Свои туры»: видео тура — под входом гида (05.11)
  'POST /api/upload/tour-video/confirm', // кабинет гида: проверка, что видео легло в хранилище (05.11)
  'POST /api/guide/own/material-consent', // кабинет гида: ссылка на подпись согласия — под входом (05.11)
  'POST /api/guide/own/bookings',   // кабинет гида «Свои туры»: бронь рукой (#3211) — под входом гида (11.11)
  'POST /api/upload/tour-photo',    // кабинет гида «Свои туры»: фото тура — под входом гида (05.11)
  'GET /api/trips/active',          // главная: блок «активная поездка», гостю тихо не показывается
  'POST /api/trips/X/share',        // планер: ссылка на поездку
  'DELETE /api/trips/X/share',      // кабинет поездки: «Закрыть ссылку» — под входом владельца, отказ словами (H15, 07.11)
  'GET /api/trips/X/now',           // кабинет поездки: «Сейчас на ваши даты» — под входом владельца, отказ словами «не получилось» (#3394, 19.11)
  'POST /api/trips/X/replace-day',  // кабинет поездки: «Подобрать замену» дня — под входом владельца, отказ словами (#3394, срез 2, 19.11)
  'GET /api/trips/X/vote-link',    // кабинет поездки: итог голосования группы — под входом владельца (фича 6, 23.11)
  'POST /api/trips/X/vote-link',   // кабинет поездки: открыть ссылку голосования — под входом владельца (фича 6, 23.11)
  'GET /api/tourist/wishlist',      // избранное
  'POST /api/tourist/wishlist',
  'DELETE /api/tourist/wishlist',
  // 'POST /api/push/subscribe' и 'DELETE …' выбыли 02.09 (#1485): подписка
  // анонимна по замыслу и теперь открыта в реестре. Запись «привязана к
  // аккаунту» была неправдой — хендлер аккаунта не требовал с 02.08, а Edge
  // резал гостя молча. Это и был ноль подписчиков.
  'POST /api/chat/conversations',   // чат с оператором — под входом
  'POST /api/reviews/photo',        // отзыв пишет вошедший
  'POST /api/reviews/tour/X',
  'POST /api/places/X/reviews',
  'POST /api/places/X/photos',      // фото места: форма сама спрашивает вход (PhotoUpload)
  'GET /api/referral/my-code',      // реферальный код вошедшего
  'GET /api/request-drafts',        // /request: галочка напоминания — только вошедшему с MAX/Telegram, гостю не показывается
  'POST /api/request-drafts',       // /request: черновик для одного напоминания — под входом
  'GET /api/tourist/profile',       // регистрация маршрута: экстренный контакт из профиля вошедшего, гостю форма как была
  // Блок «сняли туристы» на карточке места (14.09): кнопка «сделать главным»
  // рисуется ТОЛЬКО при активной роли admin, которую компонент спрашивает у
  // /api/auth/me — то есть у сервера, а не выводит на клиенте. Гость кнопки
  // не видит, а если бы позвал — requireAdmin в роуте откажет: показ и право
  // здесь разные вещи, и второе не зависит от первого.
  'PATCH /api/admin/user-photos/X',
  'POST /api/accommodations/X/book',// бронь жилья — форма гейтится
  'GET /api/accommodations/X/prices',
  'POST /api/tools/equipment',      // AI-подбор снаряжения: rate-limit есть, вход пока обязателен
  'POST /api/tools/safety',
  'POST /api/tools/X',
  'POST /api/gear/rentals',         // аренда снаряжения — requireAuth в хендлере
  'GET /api/chat/conversations',    // чат-виджет не рендерится без входа
  'GET /api/chat/unread',
  'POST /api/chat/conversations/X/read',
  'POST /api/chat/conversations/X/messages',
  // Приглашение в команду оператора (CRM 2г, 13.10): /team/join/<ключ>
  // открывают по личной ссылке, в том числе без входа. Гостю API отвечает 401,
  // и страница показывает «Войти» / «Зарегистрироваться» с возвратом на эту
  // же ссылку. Путь не открывается: приглашение принимает аккаунт, а не ключ.
  'GET /api/team/join/X',
  'POST /api/team/join/X',
  // Мини-приложение туриста (/m, набор v2 Эскиза, 07.12): вход — подписью
  // мессенджера внутри роута (lib/miniapp/my-trip), не JWT. Пока путь не
  // открыт на Edge (lib/auth/public-api-routes.ts — защищённая зона, нужно
  // слово владельца), Edge отвечает 401 без outcome, и экран честно говорит
  // «брони — в кабинете на сайте» с кнопкой входа. Со словом владельца пути
  // уходят в реестр, а эти две записи — отсюда.
  'GET /api/miniapp/my-trip',
  'POST /api/miniapp/voucher',
]);

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
}

interface Call { file: string; key: string }

function collectCalls(): Call[] {
  const files: string[] = [];
  walk(join(ROOT, 'app'), files);
  walk(join(ROOT, 'components'), files);
  walk(join(ROOT, 'hooks'), files);

  const calls: Call[] = [];
  for (const f of files) {
    if (PROTECTED_PREFIXES.some(p => f.startsWith(p))) continue;
    if (PROTECTED_COMPONENT_DIRS.some(p => f.startsWith(p))) continue;
    const src = readFileSync(f, 'utf-8');
    if (!src.includes("'use client'") && !src.includes('"use client"')) continue;
    const re = /fetch\(\s*(['"`])((?:\/api)[^'"`]*)\1([^)]*)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      const path = m[2].replace(/\$\{[^}]+\}/g, 'X').split('?')[0];
      const tail = src.slice(m.index, m.index + 400);
      const mm = /method:\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/.exec(tail);
      const method = mm ? mm[1] : 'GET';
      calls.push({ file: f.replace(ROOT + '/', ''), key: `${method} ${path}` });
    }
  }
  return calls;
}

describe('Edge и клиентские fetch публичных страниц', () => {
  const calls = collectCalls();

  it('перепись вообще что-то нашла — ноль вызовов был бы отказом сканера', () => {
    expect(calls.length).toBeGreaterThan(50);
  });

  it('каждый непубличный вызов учтён как осознанный долг', () => {
    const offenders = [...new Set(
      calls
        .filter(c => {
          const [method, path] = c.key.split(' ');
          return !isPublicApiPath(path, method);
        })
        .filter(c => !KNOWN_PERSONAL_CALLS.has(c.key))
        .map(c => `${c.key}  (${c.file})`),
    )];
    expect(offenders, [
      'Клиент публичной страницы зовёт API, которое Edge режет анониму.',
      'Либо путь осознанно открывается в lib/auth/public-api-routes.ts,',
      'либо клиент обрабатывает вход и вызов вносится в KNOWN_PERSONAL_CALLS:',
      ...offenders,
    ].join('\n')).toEqual([]);
  });

  it('долг только сокращается: мёртвые записи выносятся из списка', () => {
    const live = new Set(calls.map(c => c.key));
    const stale = [...KNOWN_PERSONAL_CALLS].filter(k => !live.has(k));
    expect(stale, `В KNOWN_PERSONAL_CALLS остались записи без живых вызовов: ${stale.join(', ')}`)
      .toEqual([]);
  });
});
