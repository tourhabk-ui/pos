/**
 * POST /api/admin/moderation/tour-edits/batch — опубликовать отмеченные новые
 * туры одной компании разом (#3959, шаг 2 плана #3957, второй PR).
 *
 * Оператор на первичной загрузке заводит 10–15 туров, и администратор
 * одобрял каждый отдельным нажатием. Пакет — не «одобрить всё вслепую»:
 *  - в пакет идут только туры, которые администратор отметил сам, в карточке
 *    с открытым блоком «Чего не хватает»; кнопки «все» нет;
 *  - каждый тур несёт отпечаток своей карточки и решается той же функцией,
 *    что одиночное одобрение (`decideTourEdit`), своей транзакцией: запрет
 *    сезона и профиля, сверка отпечатка и снимков действуют на каждый;
 *  - только первая публикация и только одной компании: правка тура на сайте
 *    и тур другой компании — «не в пакете», ничего не применено.
 * Один отказ не отменяет остальные: ответ называет исход каждого тура.
 * Владельцу — одно сообщение со списком опубликованных туров.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { notifyPartnerEditDecisionQuietly } from '@/lib/notifications/partner-edit-notify';
import { pingTourChanged } from '@/lib/seo/indexnow';
import { tourCabinetPath, tourFieldsWords, type ModeratedTourColumn } from '@/lib/tours/moderation';
import { decideTourEdit, type DecideTourEdit } from '@/lib/tours/moderation-review';
import { BATCH_MAX, batchRefusalWords } from '@/lib/tours/moderation-batch';

export const dynamic = 'force-dynamic';

const SEEN_MSG = 'Обновите страницу: одобрение без отпечатка карточки не принимается';

const BodySchema = z.object({
  partnerId: z.string().uuid('Некорректный id компании'),
  items: z.array(z.object({
    id: z.string().uuid('Некорректный id правки'),
    seen: z.string({ message: SEEN_MSG }).regex(/^[0-9a-f]{64}$/, SEEN_MSG),
  })).min(1, 'Отметьте хотя бы один тур').max(BATCH_MAX, `В пакете не больше ${BATCH_MAX} туров`),
}).refine((b) => new Set(b.items.map((i) => i.id)).size === b.items.length, { message: 'Тур отмечен в пакете дважды' });

interface ItemResult {
  id: string;
  outcome: DecideTourEdit['outcome'];
  title?: string;
  error?: string;
}

export async function POST(request: NextRequest) {
  const authOrResponse = await requireAdmin(request);
  if (authOrResponse instanceof NextResponse) return authOrResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Некорректный JSON' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' }, { status: 400 });
  }
  const { partnerId, items } = parsed.data;
  const moderatedBy = z.string().uuid().safeParse(authOrResponse.userId).success ? authOrResponse.userId : null;

  const results: ItemResult[] = [];
  const published: Array<{ tourId: string; title: string; category: string | null; automaton: ModeratedTourColumn[] }> = [];
  // По одному: каждый тур — своя транзакция и свои проверки (CLAUDE.md §4 —
  // запросы на соединении транзакции идут по одному, а пакет решений —
  // столько транзакций, сколько туров).
  for (const item of items) {
    const decided = await decideTourEdit({
      id: item.id, action: 'approve', reason: null, moderatedBy, seen: item.seen, batchOf: partnerId,
    });
    if ('partnerId' in decided) {
      // Пакет только одобряет: исход «отклонено» здесь не возникает.
      if (decided.outcome === 'approved') {
        published.push({ tourId: decided.tourId, title: decided.title, category: decided.partnerCategory, automaton: decided.automatonFields });
        results.push({ id: item.id, outcome: 'approved', title: decided.title });
      } else {
        results.push({ id: item.id, outcome: 'db_error', error: batchRefusalWords({ outcome: 'db_error' }) });
      }
    } else {
      results.push({ id: item.id, outcome: decided.outcome, error: batchRefusalWords(decided) });
    }
  }

  for (const p of published) pingTourChanged(p.tourId);
  if (published.length > 0) {
    const automaton = [...new Set(published.flatMap((p) => p.automaton))];
    await notifyPartnerEditDecisionQuietly({
      partnerId,
      subject: 'tour',
      label: published[0].title,
      outcome: 'approved',
      reason: null,
      firstPublication: true,
      batchLabels: published.map((p) => p.title),
      fieldsWords: '',
      cabinetPath: tourCabinetPath(published[0].category),
      platformFieldsWords: tourFieldsWords(automaton) || undefined,
    });
  }

  return NextResponse.json({
    success: true,
    data: { results, published: published.length, total: items.length },
    message: `Опубликовано туров: ${published.length} из ${items.length}`,
  });
}
