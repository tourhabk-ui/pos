'use client';

import Link from 'next/link';
import { ArrowLeft, Copy, Check, Images } from 'lucide-react';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { LOCATION_TYPE_LABELS } from './types';
import { RouteGradientPlaceholder } from '@/components/routes/RouteGradientPlaceholder';
import AddPhotoLink from '@/components/places/AddPhotoLink';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import { PhotoLightbox } from '@/components/shared/PhotoLightbox';
import { photoSrc } from '@/lib/images/variant';

interface Props {
  placeId: string;
  name: string;
  /** Текст H1, если отличается от имени (ООПТ, Сыщик 21.11); иначе — имя. */
  heading?: string;
  locationType: string | null;
  lat: number;
  lng: number;
  photoUrl: string | null;
  photoCount: number;
  images?: string[];
  /**
   * Факты первого экрана: район, сложность, высота — что известно, то и
   * показываем, максимум три.
   *
   * Заведены 14.09. До этого под фотографией шли ЧЕТЫРЕ кнопки навигации
   * подряд («Навигация», автопуть, пеший путь, GPX) и ни одного факта о
   * самом месте: первый экран телефона предлагал уехать раньше, чем
   * рассказывал, куда человек попал. Показатели при этом в данных были —
   * они лежали ниже, за описанием, куда доходит не всякий.
   *
   * Пустые значения сюда не попадают по построению: список собирает
   * карточка, и «не знаем» — это отсутствие строки, а не прочерк (§4.0).
   */
  facts?: Array<{ label: string; value: string }>;
  /**
   * Какой кадр сейчас на экране — карточке, чтобы подпись «Фото:» называла
   * автора именно его (04.10, владелец: «если фото Ильи — то и подпись его»).
   */
  onCurrentChange?: (src: string | null) => void;
  /**
   * Подпись автора кадра на экране. На телефоне стоит под снимком в одной
   * строке с родом места; на широком экране её рисует карточка под героем,
   * как и прежде (здесь она скрыта).
   */
  credit?: ReactNode;
  /**
   * Подпись кадра по адресу — для просмотрщика на весь экран. Нет подписи —
   * null. Подпись автора там обязательна, если автор известен.
   */
  captionFor?: (src: string) => string | null;
  /**
   * Чистая карточка места v2 (макет Эскиза 04-place-stalo, слово владельца
   * 12.12): только снимок высотой ~150 px под плоской шапкой, без текста
   * поверх. Название, крошки и факты рисует карточка под снимком; подпись
   * автора — одна, внизу слева на снимке (и только если автор известен).
   * Без пропа герой прежний.
   */
  compact?: boolean;
  /**
   * Пустой alt у снимка владельца платформы (правило: фото владельца — без подписи,
   * без имени, пустой alt). Не задан — alt прежний, название места.
   */
  photoAlt?: string;
  /**
   * Решение по КАЖДОМУ кадру галереи (образец Авачинского перевала): true — кадр
   * владельца, у него пустой alt. Не задан — для всех кадров действует photoAlt.
   */
  photoAltEmptyFor?: (src: string) => boolean;
  /**
   * Компактная плашка «Туры сюда от … ₽» поверх фото со ссылкой на #tours
   * (слово владельца 19.12). Считается строго по турам операторов, без Tripster.
   */
  toursBadge?: { href: string; label: string } | null;
}

export default function PlaceHero({ placeId, name, heading, locationType, lat, lng, photoUrl, photoCount, images, facts, onCurrentChange, credit, captionFor, compact = false, photoAlt, photoAltEmptyFor, toursBadge }: Props) {
  const [copied, setCopied] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);
  // Просмотрщик на весь экран: номер кадра, с которого открыт, или null.
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const viewerIdx = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const label = LOCATION_TYPE_LABELS[locationType ?? 'other'] ?? 'Место';
  const imgSrc = photoUrl ?? (photoCount > 0 ? `/api/images/route/${placeId}` : null);
  const coordStr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  // Build gallery: prefer images[] if multiple, else single imgSrc
  const allSources = images && images.length > 1
    ? images.filter(s => typeof s === 'string' && s.length > 0)
    : (imgSrc ? [imgSrc] : []);

  /**
   * МЁРТВАЯ ССЫЛКА НЕ ОСТАВЛЯЕТ ДЫРУ (19.09, снимок владельца: «где фото,
   * почему было и куда делось»).
   *
   * `next/image` на неотдавшийся адрес не рисует ничего, а запасной градиент
   * стоял в ветке «снимков нет вовсе». Значит ссылка, которая перестала
   * работать, давала не честную заглушку, а ПУСТОЙ ПРЯМОУГОЛЬНИК в пол-экрана
   * — и по нему нельзя понять, у места нет фотографии или у нас сломался
   * показ.
   *
   * Цена особенно велика для карточки места: половина адресов в `photo_url` и
   * `places.images` пришла импортом с посторонних сайтов, а чужая ссылка
   * умирает, когда захочет её владелец, — без всякого нашего участия.
   *
   * Теперь отвалившийся кадр выбывает из галереи, и когда выбывают все,
   * карточка показывает градиент — то же, что при отсутствии снимка. Это не
   * прячет поломку: адрес остаётся в данных, а `photoCount` продолжает
   * говорить, сколько снимков мы у места числим.
   */
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const gallery = allSources.filter(s => !broken.has(s));
  const isGallery = gallery.length > 1;
  const markBroken = (src: string) => setBroken(prev => (prev.has(src) ? prev : new Set(prev).add(src)));
  const currentSrc = gallery[Math.min(currentIdx, gallery.length - 1)] ?? null;
  useEffect(() => { onCurrentChange?.(currentSrc); }, [currentSrc, onCurrentChange]);

  function copyCoords() {
    navigator.clipboard?.writeText(coordStr).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleScroll() {
    if (!scrollRef.current) return;
    const idx = Math.round(scrollRef.current.scrollLeft / scrollRef.current.clientWidth);
    setCurrentIdx(idx);
  }

  /** Закрыли просмотрщик — лента под ним встаёт на кадр, где остановились. */
  function closeViewer() {
    const el = scrollRef.current;
    const i = viewerIdx.current;
    setViewerAt(null);
    setCurrentIdx(i);
    if (el && el.clientWidth > 0) el.scrollTo?.({ left: i * el.clientWidth });
  }

  /**
   * Нажатие на снимок открывает его на весь экран. Кнопка лежит поверх кадра
   * (а не оборачивает его): кадр остаётся обычной картинкой с alt, а сама
   * кнопка доступна с клавиатуры — Tab, Enter, пробел.
   */
  function opener(i: number) {
    return (
      <button
        type="button"
        onClick={() => { viewerIdx.current = i; setViewerAt(i); }}
        aria-label={gallery.length > 1 ? `Открыть фото ${i + 1} из ${gallery.length} на весь экран` : 'Открыть фото на весь экран'}
        className="absolute inset-0 z-[2] cursor-zoom-in focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--accent)]"
      />
    );
  }

  return (
    <div className={compact ? 'relative w-full' : 'relative w-full lg:h-[clamp(320px,62vh,560px)] lg:overflow-hidden lg:bg-[var(--bg-hover)]'} data-place-hero-compact={compact ? '' : undefined}>

      {/* Снимок. До lg — отдельный блок фиксированной высоты, название под ним
          (новая мобильная карточка); от lg — как раньше, на всю высоту героя. */}
      <div className={compact
        ? 'relative h-[150px] w-full overflow-hidden bg-[var(--bg-hover)] sm:h-[220px] lg:h-[300px] xl:h-[420px]'
        : 'relative h-[320px] w-full overflow-hidden bg-[var(--bg-hover)] lg:absolute lg:inset-0 lg:h-auto'}>

      {/* Photo / Gallery */}
      {isGallery ? (
        <div
          ref={scrollRef}
          className="flex h-full overflow-x-auto snap-x snap-mandatory"
          style={{ scrollbarWidth: 'none' }}
          onScroll={handleScroll}
        >
          {gallery.map((src, i) => (
            <div key={i} className="flex-shrink-0 w-full snap-start relative h-full">
              <HeroPhoto src={src} alt={photoAltEmptyFor ? (photoAltEmptyFor(src) ? '' : `${name} ${i + 1}`) : (photoAlt ?? `${name} ${i + 1}`)} objectPosition="50% 50%" priority={i === 0} onError={() => markBroken(src)} />
              {opener(i)}
            </div>
          ))}
        </div>
      ) : gallery.length === 1 ? (
        <>
          <HeroPhoto src={gallery[0]} alt={photoAltEmptyFor ? (photoAltEmptyFor(gallery[0]) ? '' : name) : (photoAlt ?? name)} objectPosition="50% 50%" onError={() => markBroken(gallery[0])} />
          {opener(0)}
        </>
      ) : (
        <RouteGradientPlaceholder title={name} locationType={locationType} className="w-full h-full" showLabel={false} />
      )}

      {/*
        Подложка под текст. Раньше это был один линейный градиент на всю
        высоту (from-black/80 via-black/20) — и на кадре, где низ уже тёмный и
        ПЛОСКИЙ (бетон, стена, вода в тени), он не делал ничего: заголовок
        читался как наклеенный на серый прямоугольник.

        Теперь два слоя: мягкое затемнение всего кадра и отдельная плотная
        подложка нижней трети с нелинейной кривой. Текст всегда лежит на
        своём фоне, а не на удачном месте фотографии.
      */}
      {/* На телефоне снимок чистый: затемнение низа нужно только широкому
          экрану, где название лежит на фото; сверху — лёгкая тень под шапку. */}
      {!compact && (<>
      <div className="hidden lg:block absolute inset-0 bg-black/15 pointer-events-none" />
      <div
        className="hidden lg:block absolute inset-x-0 bottom-0 h-2/3 pointer-events-none"
        style={{
          background:
            'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.72) 28%, rgba(0,0,0,0.35) 62%, rgba(0,0,0,0) 100%)',
        }}
      />
      <div
        className="lg:hidden absolute inset-x-0 top-0 h-[70px] pointer-events-none"
        style={{ background: 'linear-gradient(to bottom, rgba(13,17,23,0.55), transparent)' }}
      />
      </>)}

      {/* Компактный герой: одна подпись автора — на снимке внизу слева; у галереи — над точками листания (bottom-7), чтобы длинная подпись не уходила под них. */}
      {compact && credit && (
        <div data-place-photo-credit className={(isGallery ? 'bottom-7' : 'bottom-2') + ' absolute left-2 z-[3] max-w-[calc(100%-1rem)] rounded-md bg-[rgba(15,23,42,0.6)] px-[7px] py-[2px] [&>div]:pt-0 [&>div]:text-left [&>div]:text-white [&_a]:text-white'}>
          {credit}
        </div>
      )}

      {/* Снимка у места нет — на пустой обложке просьба добавить свой (31.12).
          Снимок есть, но не загрузился (нет связи) — это не «нет снимка»: просьбы нет.
          Слой выше заглушки: её содержимое стоит на z-10 и забирало нажатие. */}
      {compact && allSources.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center [&>*]:pointer-events-auto">
          <AddPhotoLink cover />
        </div>
      )}

      {/* Dot indicators for gallery */}
      {isGallery && (
        <div className="absolute bottom-3 lg:bottom-auto lg:top-4 left-1/2 -translate-x-1/2 flex gap-1.5 z-20 pointer-events-none">
          {gallery.map((_, i) => (
            <div key={i} className={`rounded-full transition-all duration-200 ${
              i === currentIdx ? 'w-4 h-1.5 bg-white' : 'w-1.5 h-1.5 bg-white/40'
            }`} />
          ))}
        </div>
      )}

      {/* Top bar */}
      <div className={compact
        ? (toursBadge
            ? 'absolute top-0 left-0 right-0 flex flex-wrap items-center justify-between gap-1.5 px-3 pt-2 z-20 pointer-events-none [&>*]:pointer-events-auto'
            : 'absolute top-0 left-0 right-0 flex items-center justify-end px-3 pt-2 z-20 pointer-events-none [&>*]:pointer-events-auto')
        : 'absolute top-0 left-0 right-0 flex items-center justify-between px-4 pt-20 pb-4 z-20 pointer-events-none [&>*]:pointer-events-auto'}>
        {!compact && <Link
          href="/places"
          className="inline-flex items-center gap-1.5 text-sm text-white/90 bg-black/50 px-3 py-1.5 rounded-full border border-white/15 hover:bg-black/70 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Все места
        </Link>}
        {compact && toursBadge && (
          <a
            href={toursBadge.href}
            data-place-tours-badge
            className="inline-flex items-center rounded-full border border-white/20 bg-[rgba(15,23,42,0.85)] px-2.5 py-1.5 text-xs font-semibold leading-none text-white whitespace-nowrap shadow-sm transition-colors hover:bg-[rgba(15,23,42,0.95)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {toursBadge.label}
          </a>
        )}

        <div className="flex items-center gap-2">
          {/* Координаты — прибор, а не заголовок. До 14.09 они стояли
              моноширинным шрифтом прямо под именем места, между названием и
              фактами: строка вида «53.28836, 158.35007» читается как вывод
              отладки и первое, что видел турист. Тому, кому они нужны в поле,
              они нужны в буфере обмена, а не в вёрстке — отсюда кнопка. */}
          <button
            onClick={copyCoords}
            aria-label={`Скопировать координаты: ${coordStr}`}
            className="inline-flex items-center gap-1.5 text-xs text-white/80 bg-black/40 px-2.5 py-1.5 rounded-full border border-white/15 hover:bg-black/60 transition-colors"
          >
            {copied
              ? <><Check className="w-3.5 h-3.5 text-[var(--success)]" /> Скопировано</>
              : <><Copy className="w-3.5 h-3.5" /> {lat.toFixed(3)}, {lng.toFixed(3)}</>
            }
          </button>

          {(isGallery ? gallery.length : photoCount) > 1 && (
            isGallery ? (
              <button
                type="button"
                onClick={() => { viewerIdx.current = currentIdx; setViewerAt(currentIdx); }}
                aria-label={`Все фото: ${currentIdx + 1} из ${gallery.length}`}
                className="inline-flex items-center gap-1.5 text-xs text-white/80 bg-black/40 px-2.5 py-1.5 rounded-full border border-white/15"
              >
                <Images className="w-3.5 h-3.5" />
                {`${currentIdx + 1}/${gallery.length}`}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-white/80 bg-black/40 px-2.5 py-1.5 rounded-full border border-white/15">
                <Images className="w-3.5 h-3.5" />
                {photoCount}
              </span>
            )
          )}
        </div>
      </div>

      </div>

      {/* Название, род и подпись автора. До lg — ПОД снимком (чистое фото без
          текста поверх); от lg — как раньше, поверх фото внизу героя. */}
      {!compact && (
      <div className="relative px-4 pt-3 pb-1 lg:absolute lg:bottom-0 lg:left-0 lg:right-0 lg:z-10 lg:px-6 lg:pt-0 lg:pb-5 lg:pointer-events-none">
        {/* Ширина та же, что у сетки карточки ниже (_PlaceDetailClient):
            иначе на широком экране имя места висит по центру, а текст под ним
            начинается левее — разъезд, который читается как небрежность. */}
        <div className="max-w-3xl lg:max-w-6xl mx-auto">
          {/* Род места — надзаголовок, а не оранжевая плашка (на широком экране
              спорила по яркости с кнопкой «Навигация»). На телефоне — акцентным
              цветом, строчными: капс в кириллице на карточке места читается как
              прибор (19.09). Справа подпись автора снимка: автор виден сразу
              под фото. */}
          <div className="flex items-baseline justify-between gap-3 lg:block">
            <p className="text-xs font-bold text-[var(--accent)] lg:mb-2 lg:text-[13px] lg:leading-[inherit] lg:font-semibold lg:text-white/80">
              {label}
            </p>
            {credit && <div className="lg:hidden min-w-0 [&>div]:pt-0">{credit}</div>}
          </div>

          <h1
            className="mt-0.5 text-[30px] leading-[1.1] sm:text-[36px] lg:mt-0 lg:text-[56px] lg:leading-[1.08] font-bold text-[var(--text-primary)] lg:text-white lg:[text-shadow:0_2px_24px_rgba(0,0,0,0.45)]"
            style={{ fontFamily: 'var(--font-playfair)' }}
          >
            {heading ?? name}
          </h1>

          {/* Факты первого экрана — строкой, через тонкие разделители.
              Пузырьки-«стекляшки» на фото складывались в нашлёпки; здесь
              работает та же типографика, что и в заголовке. */}
          {facts && facts.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 lg:mt-4 lg:gap-y-2">
              {/* sr-only «: » и «; » — для чтения без CSS (план Firecrawl
                  07.12: было «от Петропавловска12 км по прямой»). absolute, в
                  gap не входят — на экране ничего не меняется. */}
              {facts.slice(0, 3).map((f) => (
                <span key={f.label} className="flex items-baseline gap-2">
                  <span className="text-xs text-[var(--text-muted)] lg:text-white/70">{f.label}<span className="sr-only">: </span></span>
                  <span className="text-sm font-semibold text-[var(--text-primary)] lg:text-white/95">{f.value}<span className="sr-only">; </span></span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

      {viewerAt !== null && gallery.length > 0 && (
        <PhotoLightbox
          images={gallery.map((g) => photoSrc(g, 1280))}
          thumbnails={gallery.map((g) => photoSrc(g, 320))}
          alt={name}
          startIdx={Math.min(viewerAt, gallery.length - 1)}
          onClose={closeViewer}
          onIndexChange={(i) => { viewerIdx.current = i; }}
          captions={gallery.map((g) => {
            const line = captionFor?.(g) ?? null;
            return line ? `${name}\n${line}` : name;
          })}
          counter
          closeOnBack
          // Панель SOS и плашка согласия скрыты, пока просмотрщик открыт
          // (z-[200] + класс на body). Отступ — только безопасная зона.
          bottomInset="env(safe-area-inset-bottom)"
        />
      )}
    </div>
  );
}
