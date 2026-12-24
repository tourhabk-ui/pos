/**
 * Описание маршрута снято до переписи по источникам — сказано словами (15.10).
 *
 * 150 описаний записал агент по одному названию маршрута (миграция 1261,
 * владелец: «5 скрой»). Молчание читалось бы как «рассказать нечего».
 *
 * Строка стоит после фактов, а не первой (23.12): первым человек и поисковик
 * читают сам маршрут (lib/routes/fact-lead). Обещания «перепишем» нет — та же
 * формулировка, что у карточки места (PlaceWithdrawnNote).
 *
 * Показывается, только когда описания на карточке нет: переписанное по
 * источникам ложится в description, и тогда объяснять нечего.
 */
interface Props {
  withdrawn: boolean;
  hasDescription: boolean;
}

export default function RouteDescriptionNotice({ withdrawn, hasDescription }: Props) {
  if (!withdrawn || hasDescription) return null;
  return (
    <p className="text-xs leading-relaxed text-[var(--text-muted)]" style={{ maxWidth: '68ch' }} data-route-withdrawn>
      Описание этого маршрута было написано не по источникам — мы его убрали. Факты на этой странице —
      из данных платформы.
    </p>
  );
}
