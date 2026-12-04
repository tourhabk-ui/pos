/**
 * Связь в разделе «Безопасность и связь» (PR 3).
 *
 * Только то, что у места записано: нужен ли спутниковый мессенджер и
 * проверенный региональный номер МЧС (lib/safety/emergency-numbers — номер из
 * данных места без сверки владельцем не печатаем). Регистрация МЧС уже стоит
 * строкой в списке выше (HazardPhraseList). Записано ничего — компонент
 * молчит, и заголовок над пустотой не рисуется (`placeContacts`).
 */
import { Radio, Phone } from 'lucide-react';
import type { PlaceSafety as SafetyData } from './types';
import { telHref, verifiedRegionalNumber } from '@/lib/safety/emergency-numbers';

export interface PlaceContacts {
  satCommunicator: boolean;
  regional: { phone: string } | null;
}

/** Что из «связи» у места записано; null — нечего показывать. */
export function placeContacts(safety: Pick<SafetyData, 'satCommunicatorRequired' | 'phoneRangerMches'>): PlaceContacts | null {
  const satCommunicator = Boolean(safety.satCommunicatorRequired);
  const r = verifiedRegionalNumber(safety.phoneRangerMches);
  const regional = r ? { phone: r.phone } : null;
  return satCommunicator || regional ? { satCommunicator, regional } : null;
}

export default function PlaceSafetyContacts({ contacts }: { contacts: PlaceContacts }) {
  return (
    <dl className="divide-y divide-[var(--border)] rounded-lg bg-[var(--bg-card)] px-5">
      {contacts.satCommunicator && (
        <div className="flex items-baseline justify-between gap-4 py-3">
          <dt className="flex shrink-0 items-center gap-1.5 text-sm text-[var(--text-secondary)]">
            <Radio className="h-3.5 w-3.5" aria-hidden /> Связь
          </dt>
          <dd className="text-right text-sm font-semibold text-[var(--warning)]">
            нужен спутниковый мессенджер
          </dd>
        </div>
      )}
      {contacts.regional && (
        <div className="flex items-center justify-between gap-4 py-1.5">
          <dt className="shrink-0 text-sm text-[var(--text-secondary)]">МЧС региона</dt>
          <dd className="text-right">
            <a
              href={telHref(contacts.regional.phone)}
              className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
            >
              <Phone className="h-3.5 w-3.5" aria-hidden />
              {contacts.regional.phone}
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
}
