// @vitest-environment node
/**
 * Условия отмены и возврата у тура (миграция 931, 03.09).
 *
 * До этого поля не было в схеме вообще (перепись channel-readiness 23.08), и
 * Кузьмичу на «а если отменю» было нечем ответить, кроме выдумки. Сверка с
 * blueprint commerce-agents: вопрос про отмену — базовый поток шопинг-агента,
 * и отвечать на него он обязан из каталога.
 *
 * Сторож держит цепочку целиком: колонка в миграции; поле в запросе карточки
 * и в самой карточке (блок только при наличии); оператор может записать
 * (форма + allow-list PATCH); Кузьмич берёт из данных, а без записи говорит,
 * что условий нет, — третье состояние, не «без условий».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

describe('колонка и чтение', () => {
  it('миграция 931 заводит колонку идемпотентно', () => {
    const m = read('migrations/931_operator_tours_cancellation_policy.sql');
    expect(m).toMatch(/ALTER TABLE operator_tours ADD COLUMN IF NOT EXISTS cancellation_policy TEXT/);
  });

  it('запрос карточки и тип строки несут поле', () => {
    const q = read('lib/tours/tour-detail-query.ts');
    expect(q).toMatch(/cancellation_policy: string \| null/);
    expect(q).toMatch(/ot\.cancellation_policy,/);
  });
});

describe('карточка тура', () => {
  const card = read('app/catalog/tours/[id]/_TourDetailClient.tsx');

  // Сам блок судится рендером в tests/unit/tour-surfaces-agree.test.tsx
  // (#3487): условия оператора, его фраза из правил безопасности или блока нет.
  it('блок «Отмена и возврат» есть и строится общим правилом', () => {
    expect(card).toMatch(/Отмена и возврат/);
    expect(card).toMatch(/tourCancellation\(tour\)/);
  });

  it('никаких условий по умолчанию — карточка не пишет «обычно возвращают»', () => {
    expect(card).not.toMatch(/обычно возвращ/i);
  });
});

describe('оператор может записать', () => {
  it('форма редактирования: поле, пустая строка сохраняется как NULL', () => {
    const form = read('app/hub/operator/tours/[id]/_EditTourClient.tsx');
    expect(form).toMatch(/Условия отмены и возврата/);
    expect(form).toMatch(/cancellation_policy: form\.cancellation_policy\.trim\(\) \|\| null/);
  });

  it('PATCH принимает поле по allow-list', () => {
    // Белый список — у общей записи тура (lib/tours/tour-write, 30.10).
    const route = read('lib/tours/tour-write.ts');
    expect(route).toMatch(/'cancellation_policy',/);
  });
});

describe('Кузьмич — из данных, с третьим состоянием', () => {
  const core = read('lib/kuzmich/core.ts');

  it('get_tour_details читает колонку и отдаёт её модели с запретом выдумывать', () => {
    expect(core).toMatch(/what_to_bring, cancellation_policy, location_name/);
    expect(core).toMatch(/Условия отмены и возврата \(бери ТОЛЬКО отсюда, не выдумывай\)/);
  });

  it('нет записи — модель обязана сказать, что условий нет, а не молчать', () => {
    expect(core).toMatch(/CANCELLATION_ASK_OPERATOR/);
    expect(core).toMatch(/Не называй сроков и процентов/);
    expect(core).not.toMatch(/обычно возвращ/i);
  });
});

describe('перепись готовности', () => {
  it('поле переехало из пробелов схемы в пробелы данных', () => {
    // Правило готовности переехало в lib/tours/readiness 04.09: им теперь
    // пользуются и перепись, и обе ленты на чужие витрины. Приговор смотрим
    // там, а чтение колонки — у тех, кто ходит в базу.
    const rule = read('lib/tours/readiness.ts');
    expect(rule).toMatch(/missing\.push\('cancellation_policy'\)/);
    expect(rule).not.toMatch(/\{ field: 'cancellation_policy'/);
    for (const src of ['app/api/cron/channel-readiness/route.ts', 'lib/channels/ready-tours.ts']) {
      expect(read(src), `${src}: колонка условий отмены не читается`).toMatch(/AS has_cancellation_policy/);
    }
  });
});
