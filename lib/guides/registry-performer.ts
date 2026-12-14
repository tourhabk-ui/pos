import {
  mayAdvertiseAsGuide, registryView, type GuideRegistryFields, type GuideRegistryView,
} from '@/lib/guides/registry-235fz';

/**
 * Что показать в «Кто проводит», когда тур продаёт сам гид (operator_tours
 * у партнёра category='guide'):
 * - `registry` — сверенная запись реестра (ФИО — имя в блоке, плюс номер и ссылка);
 * - `neutral` — после 01.03.2027 записи нет: без «проводит сам» и без слова «гид»;
 * - null — партнёр не гид, или сведения не прочитались: блок прежний.
 */
export type GuidePerformer =
  | { mode: 'registry'; view: GuideRegistryView }
  | { mode: 'neutral' }
  | null;

export function guidePerformerOf(
  reg: Map<string, GuideRegistryFields> | null,
  operatorId: string,
  now: Date = new Date(),
): GuidePerformer {
  if (!reg) return null;
  const f = reg.get(operatorId);
  if (!f) return null;
  const view = registryView(f);
  if (view) return { mode: 'registry', view };
  return mayAdvertiseAsGuide(f, now) ? null : { mode: 'neutral' };
}
