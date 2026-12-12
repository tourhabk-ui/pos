import Link from 'next/link';
import { Phone } from 'lucide-react';
import { EmergencyAction } from '@/components/shared/EmergencyAction';
import { SALMON_OFFICIAL_SEASON } from '@/lib/fish/fish-sources';
import { getActiveSpecies } from '@/lib/fish-species';
import { iceLead, iceParagraphFromSections, splitIceParagraph } from '@/lib/fish/ice-paragraph';
import { linkedText } from '@/components/fish/linked-text';
import { isIceMonth, isSalmonMonth, kamchatkaDateLabel, kamchatkaMonth } from '@/lib/fish/kamchatka-now';

export function FishToday() {
  const now = new Date();
  const month = kamchatkaMonth(now);
  const winter = isIceMonth(month);
  const salmonOpen = isSalmonMonth(month);
  const inSeason = getActiveSpecies(month);
  const koryushkaInList = inSeason.some((s) => s.id === 'koryushka');
  const iceRaw = iceParagraphFromSections();
  const ice = iceRaw ? splitIceParagraph(iceRaw) : null;

  return (
    <section className="fish-now" aria-labelledby="h-now">
      <h2 id="h-now">{`На сегодня, ${kamchatkaDateLabel(now)}`}</h2>
      <div className="fish-now-row">
        <span className={`fish-tag ${salmonOpen ? 'fish-tag-now' : 'fish-tag-off'}`}>{salmonOpen ? 'идёт' : 'закрыт'}</span>
        <span>
          <b>Лов лососей:</b>{' '}
          {salmonOpen
            ? 'идёт в официальные сроки и по путёвке: с 1 июня, на Паратунке и Авача — с 5 июля; 31 октября лов закрывают.'
            : '31 октября лов закрыли; сроки на 2027 год ещё не утверждены.'}{' '}
          <span className="fish-src">
            {SALMON_OFFICIAL_SEASON.sources.map((s, i) => (
              <span key={s.url}>
                {i > 0 && ', '}
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {i === 0 ? 'Кам 24' : '«Рыбак Камчатки»'}
                </a>
              </span>
            ))}
          </span>
        </span>
      </div>
      <div className="fish-now-row">
        <span className="fish-tag fish-tag-now">сейчас</span>
        <span>
          <b>{winter ? 'Зимой ловят:' : 'Сейчас ловят:'}</b>{' '}
          {inSeason.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              <Link href={`/fish/${s.id}`}>{s.name.toLowerCase()}</Link>
            </span>
          ))}
          {winter && !koryushkaInList && (
            <>
              {' '}и <a href="#koryushka-podledka">корюшку</a> из-подо льда.
            </>
          )}
        </span>
      </div>
      {ice && (
        <>
        <div className="fish-now-row">
          <span className="fish-tag fish-tag-warn">лёд</span>
          <span>{linkedText(iceLead(ice.card))}</span>
        </div>
        <div className="fish-now-row" data-fish-ice-sos="">
          <EmergencyAction
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg bg-[var(--danger)] px-4 text-sm font-bold text-[var(--on-danger)] shrink-0"
          >
            <Phone className="w-3.5 h-3.5" aria-hidden />
            112
          </EmergencyAction>
          <Link href="/emergency">экстренные номера</Link>
        </div>
        </>
      )}
      <div className="fish-now-actions">
        <Link className="fish-btn fish-btn-pri" href="/hub/fishing">
          Туры с датами
        </Link>
        <a className="fish-btn fish-btn-sec" href="#putevka">
          Путёвка и правила
        </a>
      </div>
    </section>
  );
}
