/**
 * Сторож СТАНДАРТА карточки тура (CLAUDE.md §11).
 *
 * Повод: карточка тура рисовалась несколькими разными способами, и в макете,
 * присланном владельцем, было три вещи, которые нельзя пускать в прод:
 *   1. своя SOS-кнопка (копия расходится поведением с EmergencyAction —
 *      это уже случалось, см. components/shared/EmergencyAction.tsx);
 *   2. ЗАХАРДКОЖЕННЫЕ правила безопасности (правда для сплава, ложь для
 *      рыбалки/вертолёта) — теперь только из operator_tours.safety_notes;
 *   3. выдуманные поля данных вместо существующих источников.
 *
 * Этот сторож фиксирует стандарт, чтобы он не разъехался снова.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { publicTourSql, tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { programSteps } from '@/lib/tours/describe';

const CARD = join(process.cwd(), 'app/catalog/tours/[id]/_TourDetailClient.tsx');
const src = readFileSync(CARD, 'utf-8');

const catalogPage = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf-8');

/** SQL карточки живёт В ОДНОМ месте — копии в двух страницах уже разъезжались. */
const query = readFileSync(join(process.cwd(), 'lib/tours/tour-detail-query.ts'), 'utf-8');

describe('стандарт карточки тура — безопасность', () => {
  it('НЕ содержит своей SOS-кнопки (единственная реализация — EmergencyAction)', () => {
    expect(src).not.toMatch(/href=["']\/sos["']/);
    expect(src).not.toMatch(/aria-label=["']SOS/i);
    expect(src).not.toMatch(/>\s*SOS\s*</);
  });

  it('правила безопасности приходят из данных, а не захардкожены', () => {
    expect(src).toContain('safety_notes');
    // характерные строки макета не должны быть вшиты в компонент
    expect(src).not.toContain('спасательные жилеты');
    expect(src).not.toContain('Алкоголь до и во время');
    expect(src).not.toContain('уровня воды');
    // «Наблюдение за медведями» как ЯРЛЫК типа тура — легально; как ПРАВИЛО — нет
    expect(src).not.toContain('безопасной дистанции');
    expect(src).not.toContain('по указанию гида');
  });

  it('запрос карточки отдаёт safety_notes и program', () => {
    expect(query).toContain('ot.program');
    expect(query).toContain('ot.safety_notes');
  });

  it('обе страницы читают тур ОДНИМ общим запросом, без своего SQL', () => {
    for (const page of [catalogPage]) {
      // loadTourCard — обёртка над getTourForCard (адрес или число, миграция 1114)
      expect(page).toContain('loadTourCard');
      expect(page).toContain('getTourReviews');
      // своего SELECT в странице быть не должно — иначе копии снова разъедутся
      expect(page).not.toMatch(/FROM operator_tours/);
    }
  });

  it('отставшая миграция не даёт 404 на живом туре', () => {
    // 42703 = undefined_column: повторяем запрос без колонок 809
    expect(query).toContain('42703');
    expect(query).toContain('buildSql(false)');
  });

  it('снятый с витрины тур не открывается и не бронируется по прямой ссылке', () => {
    // Снятие с витрины делается флагом is_published=FALSE (миграции 807/808/
    // 837: демо-туры, чужие партнёры, несезонные окна), is_active при этом
    // часто остаётся true. До 27.08 карточка и бронь проверяли только
    // is_active — спрятанный тур жил по прямому URL и принимал брони.
    // Условие переехало в общий шлюз витрины (lib/tours/public-visibility.ts):
    // копия в карточке была верной, а три публичных роута /api/tours её не
    // знали вовсе и отдавали черновики. Поэтому сторож спрашивает ВЫЗОВ шлюза
    // и отдельно — что сам шлюз держит флаг (проверять только вызов значило бы
    // зеленеть при выпотрошенном шлюзе, §10.09).
    // С 23.11 карточка зовёт шлюз прямой ссылки: тур компании на паузе
    // открывается по бывшей у человека ссылке, но в общих списках его нет
    // (CLAUDE.md §0, «Пауза оператора»). Флаги тура у обоих шлюзов одни.
    expect(query).toMatch(/tourOpenByLinkSql\('ot'\)/);
    expect(tourOpenByLinkSql('ot')).toMatch(/ot\.is_published = true/);
    expect(tourOpenByLinkSql('ot')).toMatch(/ot\.deleted_at IS NULL/);
    expect(publicTourSql('ot')).toMatch(/ot\.is_published = true/);
    // С 26.09 бронь заводит только reserveBooking (/api/bookings/tour удалён).
    const booking = readFileSync(
      join(process.cwd(), 'lib/bookings/reserve.ts'), 'utf-8');
    expect(booking).toMatch(/ot\.is_published = true/);
    expect(booking).toMatch(/ot\.deleted_at IS NULL/);
  });
});

describe('стандарт карточки тура — честность данных', () => {
  it('даты берутся существующим слот-механизмом, а не выдуманным полем', () => {
    expect(src).not.toContain('available_dates');
  });

  it('не печатает заголовок краевого алерта как предупреждение о туре', () => {
    // На карточке сплава по Быстрой всплывало «риск схода оползней с вулкана
    // Мутновского»: /api/public/safety-status отдаёт максимальный алерт по краю
    // без привязки к географии тура. Чужое предупреждение размывает доверие к
    // настоящему — релевантные даёт SafetyWarnings по tourId.
    expect(src).not.toMatch(/\{dayStatus\.title\}/);
    expect(src).not.toMatch(/dayStatus\?\.title\s*&&/);
    // Макет v2 (12.12): плашки «Обстановка в крае» поверх фото больше нет вовсе —
    // краевой индикатор не должен выглядеть как оценка поездки. Настоящие
    // предупреждения по туру даёт SafetyWarnings (по tourId) и блок «Безопасность
    // маршрута сегодня»; общая сводка — по спокойной ссылке /svodka.
    expect(src).not.toContain('Обстановка в крае');
    expect(src).not.toContain('/api/public/safety-status');
    expect(src).toContain('SafetyWarnings');
    expect(src).toContain('href="/svodka"');
  });

  it('в герое каждый факт напечатан ровно один раз', () => {
    // Было: сезон в пилюле справа вверху И в полосе фактов; размер группы в
    // строке под заголовком И там же в полосе. Один факт дважды на одном
    // экране — не акцент, а небрежность, и владелец это увидел сразу.
    const heroSeasonPills = [...src.matchAll(/>Сезон</g)].length;
    expect(heroSeasonPills, 'сезон снова печатается дважды').toBeLessThanOrEqual(1);
    expect(src).not.toMatch(/до \{tour\.max_participants\} чел\./);
  });

  it('метка и значение не заикаются', () => {
    // «СЛОЖНОСТЬ · Средняя сложность» — под меткой нужна короткая форма,
    // она для того в словаре и заведена.
    expect(src).toMatch(/difficultyLabel\(tour\.difficulty, true\)/);
    expect(src).not.toMatch(/k: 'Сложность', v: diffBadge\.label/);
  });

  it('другие предложения к месту — отдельным компонентом, без сравнений (29.10, «3 да»)', () => {
    // Что видит турист и что строка стоит на карточке, судит рендер
    // (tests/unit/tour-card-place-offers.test.tsx, tour-place-offers.test.tsx);
    // здесь — только запрет: ни карточка, ни строка не сравнивают туры словами.
    // Комментарии вырезаются: в них слово «лучше» живёт законно.
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const line = readFileSync(join(process.cwd(), 'components/tours/PlaceOffersLine.tsx'), 'utf-8');
    for (const text of [code(src), code(line)]) {
      expect(text).not.toMatch(/дешевле|выгоднее|альтернатив/i);
      expect(text).not.toMatch(/[^а-яё]лучше[^а-яё]/i);
    }
  });

  it('нет партнёрских блоков агрегаторов', () => {
    // Решение владельца 04.08. Они печатали рекламный дисклеймер с ИНН чужих
    // юрлиц под карточкой тура нашего проверенного оператора — турист видел
    // подмену продавца. Карточка тура продаёт тур оператора, а не чужие сервисы.
    expect(src).not.toContain('RouteAffiliateBlock');
    expect(src).not.toContain('YandexTravelBlock');
  });

  it('контакты оператора — из partners.contacts, а не из выдуманного поля тура', () => {
    expect(src).toContain('operator_contacts');
    expect(src).not.toContain('contact_phones');
    expect(query).toContain('p.contacts AS operator_contacts');
  });

  it('программа разбирается защитно (JSONB форму никто не гарантирует)', () => {
    // Разбор один на карточку и MCP (#3487) — lib/tours/describe.programSteps.
    expect(programSteps(null)).toEqual([]);
    expect(programSteps('строка')).toEqual([]);
    expect(programSteps({ title: 'не массив' })).toEqual([]);
    expect(programSteps([null, 5, {}, { title: 7 }, '  ', { text: 'без заголовка' }])).toEqual([]);
    expect(programSteps(['Выезд', { title: ' Подъём ', text: ' 6 часов ' }])).toEqual([
      { title: 'Выезд', text: '' },
      { title: 'Подъём', text: '6 часов' },
    ]);
    // Своей копии разбора в карточке нет.
    expect(src).not.toContain('function toProgram');
  });

  it('«нет данных» не рисуется красным: вместо него спокойные ссылки на погоду и сводку', () => {
    // Макет v2 (12.12): серую плашку «Нет данных» на карточке тура не показываем,
    // закрытие и жёсткое предупреждение остаются (см. tour-card-v2-clean.test).
    expect(src).toContain('data-testid="tour-pre-trip"');
    expect(src).toContain('href="/weather"');
    expect(src).not.toMatch(/Нет данных/);
  });
});

describe('стандарт карточки тура — дизайн-система', () => {
  it('дисплейный шрифт — Playfair (голос платформы), не Unbounded', () => {
    expect(src).toContain("const FD = 'var(--font-playfair)'");
    expect(src).not.toContain('--font-unbounded');
  });

  it('без эмодзи', () => {
    expect(src).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('без хардкода hex в цветах текста и фона (кроме скримов поверх фото)', () => {
    // допускаем rgba-скримы градиента поверх фото; ловим именно hex-заливки
    const hexes = src.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    // единственный допустимый — тёмный якорь градиента внутри color-mix
    const allowed = new Set(['#06131a']);
    for (const h of hexes) expect(allowed.has(h)).toBe(true);
  });

  it('без @keyframes — только transition-утилиты', () => {
    expect(src).not.toContain('@keyframes');
    expect(src).toMatch(/transition-(all|colors|transform)/);
  });

  it('интерактив не мельче 44px', () => {
    expect(src).toMatch(/minHeight:\s*44/);
  });

  it('непрозрачная подложка: на карточке стекла нет, на сплошных фонах ds-card', () => {
    // Макет v2: текста поверх фото нет, подпись автора — сплошной плашкой.
    expect(src).not.toContain('backdrop-blur');
    expect(src).not.toContain('fx-glass');
    expect(src).toContain('ds-card');
  });
});
