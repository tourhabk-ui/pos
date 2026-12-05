import Link from 'next/link';
import { SALMON_OFFICIAL_SEASON } from '@/lib/fish/fish-sources';
import { getActiveSpecies } from '@/lib/fish-species';
import { iceLead, iceParagraphFromSections, splitIceParagraph } from '@/lib/fish/ice-paragraph';
import { linkedText } from '@/components/fish/linked-text';

function kamchatkaNow(): Date {
  const stamp = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kamchatka' });
  return new Date(stamp);
}

function todayHeading(now: Date): string {
  const label = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Kamchatka',
  }).format(now);
  return `На сегодня, ${label}`;
}

export function FishToday() {
  const now = kamchatkaNow();
  const month = now.getMonth() + 1;
  const inSeason = getActiveSpecies(month);
  const koryushkaInList = inSeason.some((s) => s.id === 'koryushka');
  const iceRaw = iceParagraphFromSections();
  const ice = iceRaw ? splitIceParagraph(iceRaw) : null;

  return (
    <section className="fish-now" aria-labelledby="h-now">
      <h2 id="h-now">{todayHeading(now)}</h2>
      <div className="fish-now-row">
        <span className="fish-tag fish-tag-off">закрыт</span>
        <span>
          <b>Лов лососей:</b> 31 октября лов закрыли; сроки на 2027 год ещё не утверждены.{' '}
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
          <b>Зимой ловят:</b>{' '}
          {inSeason.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              <Link href={`/fish/${s.id}`}>{s.name.toLowerCase()}</Link>
            </span>
          ))}
          {!koryushkaInList && (
            <>
              {' '}и <a href="#koryushka-podledka">корюшку</a> из-подо льда.
            </>
          )}
        </span>
      </div>
      {ice && (
        <div className="fish-now-row">
          <span className="fish-tag fish-tag-warn">лёд</span>
          <span>
            {linkedText(iceLead(ice.card))}{' '}
            <b>
              При происшествии звоните 112 · <Link href="/emergency">экстренные номера</Link>.
            </b>
          </span>
        </div>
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
