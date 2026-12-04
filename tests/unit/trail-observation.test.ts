/**
 * Наблюдение живёт на экране маршрута, а не на главной (владелец 27.08).
 *
 * Прежняя форма на главной (TrailReportSheet) без сети ТЕРЯЛА текст и не
 * умела фото — а наблюдение рождается в поле, где сети чаще всего нет.
 * Контракт переноса:
 *  - создание — только с полевого экрана: ObservationSheet, сначала диск
 *    (IndexedDB), потом отправка; слушатель online дожимает очередь;
 *  - фото не блокирует наблюдение и уходит отдельным запросом — тем же
 *    порядком, что у полевых проверок (/api/field-check/photo);
 *  - на главной — ссылка на экран маршрута, не кнопка создания;
 *  - панель полевых действий в trail: место · трек · наблюдение; SOS в
 *    неё не входит (красный — только тревога, №887: копии расходятся);
 *  - миграция 917 расширяет типы, не выбрасывая старые (радар жив).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

const SHEET = read('components/field/ObservationSheet.tsx');
const TRAIL = read('app/planning/_PlanningClient.tsx');
const HOME = read('app/_home/_HomeV8Client.tsx');
const DB = read('lib/offline/db.ts');
const M = read('migrations/917_trail_observations_from_route_screen.sql');
const REPORTS_API = read('app/api/safety/reports/route.ts');
const PHOTO_API = read('app/api/safety/reports/photo/route.ts');

describe('ObservationSheet: сначала диск, потом сеть', () => {
  it('наблюдение кладётся в очередь ДО попытки отправки', () => {
    const submit = SHEET.slice(SHEET.indexOf('const submit'));
    const queueAt = submit.indexOf('queueTrailObservation');
    const flushAt = submit.indexOf('flushTrailObservations()');
    expect(queueAt, 'очередь не найдена в submit').toBeGreaterThan(0);
    expect(flushAt, 'отправка не найдена в submit').toBeGreaterThan(0);
    expect(queueAt).toBeLessThan(flushAt);
  });

  // Досыл и порядок «текст, потом снимки к принятому наблюдению» переехали в
  // общий модуль очередей поля (#2448) и судятся вызовом, а не текстом:
  // tests/unit/field-queues-outbox.test.ts (порядок, снимки не теряются,
  // отказ не держит очередь) и tests/unit/field-queues-app-wide.test.tsx
  // (досыл на старте и при возврате сети на любой странице).

  it('кнопка честна о судьбе записи без сети', () => {
    expect(SHEET).toContain('отправится, когда появится сеть');
  });

  it('сжатие фото — общее с полевыми проверками, не своя копия', () => {
    expect(SHEET).toContain("from '@/lib/images/shrink-photo'");
    expect(read('app/field-check/_FieldCheckClient.tsx')).toContain("from '@/lib/images/shrink-photo'");
  });
});

describe('панель полевых действий в trail', () => {
  it('место · трек · наблюдение подключены через общий FieldActionBar', () => {
    expect(TRAIL).toContain('FieldActionBar');
    expect(TRAIL).toContain("id: 'place'");
    expect(TRAIL).toContain("id: 'track'");
    expect(TRAIL).toContain("id: 'observation'");
    expect(TRAIL).toContain('ObservationSheet');
  });

  it('SOS в панель не входит — остаётся отдельным EmergencyAction', () => {
    const actions = TRAIL.slice(
      TRAIL.indexOf('const fieldActions'),
      TRAIL.indexOf('// ─── Render'),
    );
    expect(actions).not.toContain('EmergencyAction');
    expect(actions.toLowerCase()).not.toContain('sos');
    expect(TRAIL).toContain('<EmergencyAction variant="field"');
  });

  it('трек уходит тем же приёмником, что у /field-check', () => {
    expect(TRAIL).toContain("'/api/field-check/track'");
  });

  it('панель доступна и без выбранного маршрута — регрессия 27.08', () => {
    // Ссылка с главной обещает наблюдение «с экрана маршрута», не «после
    // выбора маршрута». До фикса FieldActionBar рендерился только в ветке
    // hasRoute, и переход с главной упирался в экран «Выбрать маршрут» —
    // до формы наблюдения без активного маршрута нельзя было добраться.
    // Ищем именно JSX-условие (с ведущей `{`), а не любое вхождение этой
    // фразы: она встречается ещё и в useEffect авто-загрузки рекомендаций
    // (destination-first, 27.08).
    const condAt = TRAIL.indexOf('{!hasRoute && !isLoadingRoute ? (');
    const emptyState = TRAIL.slice(condAt, TRAIL.indexOf(') : (', condAt));
    // Строка обновлена 15.09: полоса показывает и отказ сохранения карты
    // (`saveMapError`) — до этого нажатие «Сохранить карту» здесь молчало.
    expect(emptyState).toContain('<FieldActionBar actions={fieldActions} error={fieldBarError ?? saveMapError} />');
  });

  it('ObservationSheet смонтирован вне обеих веток hasRoute', () => {
    const sheetAt = TRAIL.lastIndexOf('<ObservationSheet');
    const elseBranchEnd = TRAIL.indexOf('// ─── Планирование tab');
    expect(sheetAt).toBeGreaterThan(0);
    // Монтирование — после конца обеих JSX-веток компонента OnTrailTab,
    // не внутри одной из них.
    expect(sheetAt).toBeLessThan(elseBranchEnd);
    const between = TRAIL.slice(sheetAt, elseBranchEnd);
    expect(between).not.toContain('function PlanningTab');
  });
});

describe('главная: ссылка вместо кнопки создания', () => {
  it('TrailReportSheet с главной удалён, компонента больше нет', () => {
    expect(HOME).not.toContain('TrailReportSheet');
    expect(existsSync(join(ROOT, 'components/homepage/TrailReportSheet.tsx'))).toBe(false);
  });

  it('на главной — жёсткая ссылка на экран маршрута (офлайн-контур)', () => {
    const at = HOME.indexOf('Сообщить о наблюдении');
    expect(at).toBeGreaterThan(0);
    const around = HOME.slice(Math.max(0, at - 400), at);
    // obs=1 (владелец 29.08): без флага ссылка приземляла на общий экран
    // «Куда хотите пойти?» вместо формы наблюдения, которую обещал заголовок.
    expect(around).toContain('href="/planning?mode=trail&obs=1"');
  });
});

describe('deep-link obs=1 открывает форму сразу, а не общий экран (владелец 29.08)', () => {
  it('OnTrailTab читает obs=1 из URL и открывает ObservationSheet на монтировании', () => {
    const stateAt = TRAIL.indexOf("const [obsOpen, setObsOpen] = useState(false)");
    expect(stateAt).toBeGreaterThan(0);
    const after = TRAIL.slice(stateAt, stateAt + 800);
    expect(after).toMatch(/get\(['"]obs['"]\)\s*===\s*['"]1['"]/);
    expect(after).toContain('setObsOpen(true)');
  });

  it('деплинк с главной несёт тот же флаг, что читает OnTrailTab', () => {
    expect(HOME).toContain('mode=trail&obs=1');
  });
});

describe('хранилище и API', () => {
  it('IndexedDB: store trailObservations заведён с подъёмом версии', () => {
    expect(DB).toContain("createObjectStore('trailObservations'");
    expect(DB).toMatch(/DB_VERSION = 7/);
  });

  it('миграция 917 расширяет типы, не выбрасывая старые', () => {
    for (const t of ['bear', 'rockfall', 'weather', 'other', 'animal', 'plant', 'hazard', 'trail']) {
      expect(M).toContain(`'${t}'`);
    }
    expect(M).toContain('trail_report_photos');
    expect(M).toContain('ON DELETE CASCADE');
  });

  it('Zod у /api/safety/reports принимает полевые категории и старые', () => {
    expect(REPORTS_API).toMatch(/'bear', 'rockfall', 'weather', 'other', 'animal', 'plant', 'hazard', 'trail'/);
  });

  it('приёмник фото держит тот же потолок, что у field-check', () => {
    // С 02.12 потолок и запись снимка — в одном модуле на оба приёмника
    // (lib/field/evidence-photo); вызовом обоих роутов их судит
    // tests/unit/evidence-photo-limits.test.ts. Здесь — что оба ходят в него.
    const shared = read('lib/field/evidence-photo.ts');
    expect(shared).toContain('EVIDENCE_PHOTO_MAX_BYTES = 1_200_000');
    expect(shared).toContain('INSERT INTO trail_report_photos');
    for (const api of [PHOTO_API, read('app/api/field-check/photo/route.ts')]) {
      expect(api).toContain("from '@/lib/field/evidence-photo'");
      expect(api).toContain('readEvidenceImage(');
    }
  });
});
