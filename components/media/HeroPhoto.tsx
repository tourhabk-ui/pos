import Image from 'next/image';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';

/**
 * Снимок героя — полосы во всю ширину под заголовком: карточка тура (§11),
 * страница перевозчика (§14), карточка места и маршрут. Владелец 14.10:
 * «в дисктопе видео и фото растягиваются нужно сделать нормально».
 * Владелец 21.11: «просто фото на турах местах и маршрутах растягиваются
 * по ширине».
 *
 * Снимки у нас 900–1600 px по ширине, у операторов — портретные 960×1280, а
 * полоса на мониторе — 1920 px и шире: `object-cover` растягивал кадр в
 * полтора-два раза, и он мылился (замер 14.10: «Шатун» 1156 px — в 1,66 раза).
 * Замер 21.11 на 1280: место — cover во всю ширину (1280×496 при исходнике
 * 1280×720; на 1920 уже апскейл), маршрут — `sizes=100vw` в полной полосе,
 * тур — резкий кадр в рамке 72rem, но рамка росла вместе с длинным
 * заголовком до 751 px в высоту.
 *
 * На широком экране (от 1024 px) резкий снимок вписан в рамку не шире
 * колонки страницы — 72rem — и не выше 32rem: портретный кадр не теряет
 * голову, ландшафт не тянется на весь монитор. Всё вокруг — тот же снимок,
 * размытый. На телефоне и планшете всё как было у каждого типа страницы:
 * туры и места — кадр во всю ширину с обрезкой, маршрут — вписан целиком
 * (`fitMobile="contain"`).
 *
 * Next Image у нас unoptimized (без sharp), поэтому srcset/sizes задаём
 * сами из нарезанных вариантов, когда они есть; иначе — один адрес.
 *
 * Туры на телефоне (вариант 2 владельца, 13.12, шаг 5 Эскиза): `fitMobile=
 * "contain-blur"` — кадр вписан целиком (`object-contain`), а вокруг него тот
 * же снимок, размытый. Рыбалка у оператора — портретные 960×1280, и
 * `object-cover` в полосе 390×212 резал рыбака по пояс, а центровка 50% 30%
 * не спасала голову. Горизонтальный кадр в той же полосе занимает почти всю
 * ширину, и размытие видно лишь тонкими боками. LCP не страдает: резкий кадр
 * первый в разметке (priority, fetchPriority=high), размытый фон — нарезка 320,
 * лениво, aria-hidden и без нажатий.
 *
 * Рисуется внутри позиционированного родителя (кнопка героя `absolute inset-0`).
 */
export function HeroPhoto({ src, alt, objectPosition, filter, onError, priority = true, fitMobile = 'cover', fitDesktop = 'contain', sizes }: {
  src: string;
  alt: string;
  /** Точка кадрирования: у туров 50% 30% — «чтоб голову не обрезал» (23.08). */
  objectPosition: string;
  filter?: string;
  onError?: () => void;
  /** Галерея места: высокий приоритет только у первого кадра. */
  priority?: boolean;
  /**
   * На телефоне: места — cover; маршрут — contain; туры — contain-blur
   * (вписан целиком поверх размытого фона того же снимка).
   */
  fitMobile?: 'cover' | 'contain' | 'contain-blur';
  /**
   * От 1024 px: 'contain' (по умолчанию) — резкий кадр вписан в рамку, по
   * бокам размытый фон; 'cover' — кадр заполняет рамку целиком. Узкая полоса
   * маршрута (140 px) на десктопе с contain оставляла пустые поля по бокам
   * (Bugbot к #4321): ей нужен cover.
   */
  fitDesktop?: 'cover' | 'contain';
  /** Ширина кадра на экране, если страница знает её точнее, чем «вся колонка». */
  sizes?: string;
}) {
  const sharpSrc = photoSrc(src, 1280);
  const srcSet = photoSrcSet(src);
  // Телефону с плотностью 3 хватает копии 960: 80vw вместо 100vw — это 2,5 точки
  // на пиксель вместо 3,3. Нет такой копии (готовая нарезка) — ширина честная,
  // иначе экран с плотностью 2,6 получил бы 640 и мыло. Обычному экрану ширина
  // тоже честная: 80vw узкого окна — это уже копия 320 (ревью #4896).
  const phoneSizes = srcSet?.includes(' 960w') ? '(max-width: 640px) and (min-resolution: 2.1dppx) 80vw, ' : '';
  // contain-blur на телефоне ведёт себя как contain: кадр вписан целиком.
  const fitClass = fitMobile === 'contain' || fitMobile === 'contain-blur'
    ? (fitDesktop === 'cover' ? 'object-contain lg:object-cover' : 'object-contain')
    : (fitDesktop === 'cover' ? 'object-cover' : 'object-cover lg:object-contain');
  const frameMask = fitDesktop === 'cover' ? '' : ' lg:[mask-image:linear-gradient(to_right,transparent,black_6%,black_94%,transparent)]';
  // Фон на телефоне нужен только там, где кадр вписан с полями (contain-blur):
  // у cover и contain он по-прежнему с ширины lg и на телефоне не качается.
  const backdropShow = fitMobile === 'contain-blur' ? 'block' : 'hidden lg:block';

  return (
    // Резкий кадр (LCP, priority) идёт в разметке первым, размытый фон — за
    // ним, а слой задаёт z-index внутри изолированной обёртки. Прежде первым
    // <img> страницы был фон с loading="lazy", и проверки LCP (seomator 20.11)
    // принимали за героя его. Фон остаётся lazy: на телефоне он не качается.
    <span data-hero-photo="" className="absolute inset-0 isolate">
      <span
        data-hero-frame=""
        className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-full max-w-6xl z-[1] lg:inset-y-auto lg:top-1/2 lg:h-full lg:max-h-[32rem] lg:-translate-y-1/2${frameMask}`}
      >
        {/* next/image при unoptimized не строит srcset — обычный img,
            чтобы браузер брал копию по sizes, а не тянул один адрес. */}
        <img
          src={sharpSrc}
          alt={alt}
          sizes={sizes ?? `${phoneSizes}(min-width: 1152px) 1152px, 100vw`}
          {...(srcSet ? { srcSet } : {})}
          className={`absolute inset-0 h-full w-full ${fitClass}`}
          style={{ objectPosition, filter }}
          fetchPriority={priority ? 'high' : undefined}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          onError={onError}
        />
      </span>
      {/* Фон широкого экрана (а у туров — и телефона). Где он не нужен, его не
          видно и не качается (display:none + lazy). Размытому кадру хватает
          нарезки 320: тяжёлый фон конкурировал бы с резким кадром за канал. */}
      <Image
        src={photoSrc(src, 320)}
        alt=""
        aria-hidden
        fill
        sizes="320px"
        loading="lazy"
        data-hero-backdrop=""
        className={backdropShow + ' pointer-events-none object-cover scale-110 blur-2xl'}
        style={{ objectPosition }}
      />
    </span>
  );
}
