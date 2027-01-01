import Link from 'next/link';
import { ArrowRight, BedDouble, Bus, CalendarCheck, CalendarX, MessageSquareText, RotateCcw } from 'lucide-react';
import type { Plate } from '@/app/_home/data';
import { plateFacts, HOME_PLATES_ORDER_NOTE, HOME_TOURS_PHOTO_NOTE } from '@/lib/home/plate-facts';
import { activityLabel } from '@/lib/tours/labels';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { AVAILABILITY_LABEL } from '@/lib/tours/catalog-availability';
import { ANY_DATE_LINE } from '@/lib/tours/request-window';
import { tourPath } from '@/lib/tours/tour-url';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { withTransferPlate, isTransferPlate, type TransferPlate } from '@/lib/home/transfer-plate';
import { withStayPlate, isStayPlate, type StayPlate } from '@/lib/home/stay-plate';
import { rentalSitePauseActive } from '@/lib/rental/site-pause';

/**
 * «Можно поехать» — туры витрины крупной карточкой и строками (доска
 * «Десктоп — сводка дня», 30.09).
 *
 * Источник один с телефоном — fetchPlates: туры со снимком, порядок по
 * правилу 1в (слово владельца 29.10: сначала со свободными местами по
 * ближайшему выезду, остальные жребием дня, компании по очереди), фильтр
 * живого тура и правило сезона общие на оба дерева. Правило названо подписью
 * под блоком (HOME_PLATES_ORDER_NOTE). Факты карточки —
 * plateFacts, как у каталога. Чего в данных нет, того нет и здесь: вместо
 * выдуманных «12 мест» и «сегодня» — исход по датам словами
 * (AVAILABILITY_LABEL), вместо сочинённой заметки о погоде — дословные
 * условия отмены оператора, если он их записал.
 *
 * Последняя строка — заявка (/request): тур не подошёл — у человека остаётся
 * следующий шаг (#33).
 *
 * Между турами — строка трансфера (решение владельца 09.10), на том же месте,
 * что в ленте телефона: после второго тура. Цена — за машину, не за место.
 * Последней строкой туров — жильё (владелец 10.10), как пятая карточка ленты
 * телефона: цена «от» нижней за сутки.
 */

/**
 * Строка о датах плитки — та же, что у карточки каталога: тур без календаря и
 * без окна сезона принимает любую дату (слово владельца 02.12 «1»).
 */
function availabilityText(p: Plate): string {
  return p.acceptsAnyDate ? ANY_DATE_LINE : AVAILABILITY_LABEL[p.availability];
}

function Availability({ p, glass = false }: { p: Plate; glass?: boolean }) {
  const Icon = p.availability === 'season_over' && !p.acceptsAnyDate ? CalendarX : CalendarCheck;
  const text = availabilityText(p);
  if (glass) {
    return (
      <span className="fx-solid-on-photo inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold" style={{ color: 'var(--glass-fg)' }}>
        <Icon size={14} aria-hidden /> {text}
      </span>
    );
  }
  return <>{text}</>;
}

/** Рассказ начинается теми же словами, что короткая строка. */
function startsSame(about: string | null | undefined, description: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 40);
  return !!about && norm(about) === norm(description);
}

/**
 * Телефон качал копию 1280 на 306 КБ для кадра в 358 точек (01.01). С lg кадр
 * тянется по высоте соседнего списка (до 760), и снимок 16:10 под неё шириной
 * до 1220 точек при колонке в 300–520: меньшая копия размылась бы (ревью #4993).
 */
const FEATURED_SIZES = '(max-width: 767px) calc(100vw - 32px), (max-width: 1023px) 800px, 1280px';

function Featured({ p }: { p: Plate }) {
  const f = plateFacts(p);
  const activity = p.category && p.category !== 'tour' ? activityLabel(p.category) : null;
  // На ширине 390 px две колонки и фиксированные 400 px резали название
  // («термальн…») и цену («12 000 ₽ за че»): колонка текста ~150 px,
  // цена была whitespace-nowrap. Слово владельца 04.12.2026 19:49 PST
  // через Эскиза: название и цена целиком, раскладка строк ниже не меняется.
  // До md — фото сверху, высота по содержимому; с md — две колонки как раньше.
  return (
    <article className="group relative grid grid-cols-1 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl md:min-h-[400px] md:grid-cols-2 lg:h-full">
      {/* Ссылка на тур — слоем под содержимым, имя оператора — своей ссылкой
          поверх (владелец 13.10): <a> в <a> недопустим. */}
      <Link
        href={tourPath(p)}
        aria-label={p.title}
        className="absolute inset-0 z-[1] rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ocean)]"
      />
      <div className="relative h-[220px] overflow-hidden bg-[var(--bg-hover)] md:h-auto">
        {p.imageUrl && (
          // Снимок — <img alt>, а не CSS-фон (seomator 20.11): фон робот
          // картинок почти не видит. Подпись — название тура. lazy: десктопный
          // блок на телефоне скрыт, а LCP главной — герой с fetchPriority.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoSrc(p.imageUrl, 1280)}
            srcSet={photoSrcSet(p.imageUrl)}
            sizes={FEATURED_SIZES}
            alt={p.title}
            width={1280}
            height={800}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.04]"
          />
        )}
        <span className="absolute left-3.5 top-3.5"><Availability p={p} glass /></span>
      </div>
      <div className="relative z-[2] flex min-w-0 flex-col gap-2.5 p-4 pointer-events-none md:p-6">
        {(activity || f.duration || f.operator) && (
          <span className="text-xs uppercase tracking-[0.08em] text-[var(--text-secondary)] line-clamp-1">
            {[activity, f.duration].filter(Boolean).join(' · ')}
            {(activity || f.duration) && f.operator ? ' · ' : ''}
            {f.operator && <OperatorNameLink name={f.operator} slug={p.operatorSlug} isPublic={p.operatorPublic} className="pointer-events-auto" />}
          </span>
        )}
        <h3 className="font-playfair text-[22px] font-bold leading-[1.15] text-[var(--text-primary)] break-words transition-colors duration-200 group-hover:text-[var(--accent)] md:text-[26px]">
          {p.title}
        </h3>
        {/* Короткой строки у тура нет — description и есть начало рассказа:
            с md второй раз его не показываем. */}
        {p.description && <p className={`${startsSame(p.about, p.description) ? 'md:hidden ' : ''}text-sm leading-relaxed text-[var(--text-secondary)] line-clamp-3`}>{p.description}</p>}
        {/* Рассказ оператора занимает высоту, которую карточке задаёт список
            рядом (владелец 24.12). В одну колонку, до md, места под него нет;
            предел строк — чтобы на узком экране карточка не вырастала. */}
        {p.about && <p className="hidden whitespace-pre-line text-sm leading-relaxed text-[var(--text-primary)] md:line-clamp-[9] lg:line-clamp-[14] xl:line-clamp-[17]">{p.about}</p>}
        {p.cancellationPolicy && (
          <p className="flex items-start gap-2 rounded-lg bg-[var(--bg-primary)] px-3 py-2.5 text-[13px] leading-snug text-[var(--text-primary)]">
            <RotateCcw size={15} className="mt-0.5 flex-shrink-0 text-[var(--ocean)]" aria-hidden />
            <span className="line-clamp-2">{p.cancellationPolicy}</span>
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-1 pt-2">
          {f.price
            ? <span className="min-w-0 max-w-full text-xl font-bold leading-snug tabular-nums lining-nums text-[var(--text-primary)] [overflow-wrap:anywhere]">{f.price}</span>
            : <span className="text-base text-[var(--text-secondary)]">Цена по запросу</span>}
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent)]">
            Подробнее
            <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
          </span>
        </div>
      </div>
    </article>
  );
}

function Row({ p }: { p: Plate }) {
  const f = plateFacts(p);
  return (
    <div className="group relative grid grid-cols-[96px_minmax(0,1fr)] items-center gap-4 border-t border-[var(--border)] py-4">
      <Link
        href={tourPath(p)}
        aria-label={p.title}
        className="absolute inset-0 z-[1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ocean)]"
      />
      <span className="relative h-24 w-24 overflow-hidden rounded-lg bg-[var(--bg-hover)]">
        {p.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoSrc(p.imageUrl, 640)}
            alt={p.title}
            width={96}
            height={96}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.06]"
          />
        )}
      </span>
      <span className="relative z-[2] flex min-w-0 flex-col gap-1 pointer-events-none">
        <span className="line-clamp-1 text-[13px] text-[var(--text-secondary)]">
          {availabilityText(p)}
          {f.operator ? ' · ' : ''}
          {f.operator && <OperatorNameLink name={f.operator} slug={p.operatorSlug} isPublic={p.operatorPublic} className="pointer-events-auto" />}
        </span>
        <span className="line-clamp-2 text-[17px] font-semibold leading-snug text-[var(--text-primary)] transition-colors duration-200 group-hover:text-[var(--accent)]">
          {p.title}
        </span>
        {f.price
          ? <span className="text-[15px] tabular-nums lining-nums text-[var(--text-primary)]">{f.price}</span>
          : <span className="text-[15px] text-[var(--text-secondary)]">Цена по запросу</span>}
      </span>
    </div>
  );
}

function TransferRow({ t }: { t: TransferPlate }) {
  return (
    <Link
      href={t.href}
      className="group grid grid-cols-[96px_minmax(0,1fr)] items-center gap-4 border-t border-[var(--border)] py-4 no-underline hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ocean)]"
    >
      <span className="relative grid h-24 w-24 place-items-center overflow-hidden rounded-lg bg-[var(--bg-hover)] text-[var(--ocean)]">
        {t.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoSrc(t.imageUrl, 640)}
            alt={t.title}
            width={96}
            height={96}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.06]"
          />
        ) : <Bus size={28} aria-hidden />}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="line-clamp-1 text-[13px] text-[var(--text-secondary)]">
          {['Трансфер под заказ', t.fleet].filter(Boolean).join(' · ')}
        </span>
        <span className="line-clamp-2 text-[17px] font-semibold leading-snug text-[var(--text-primary)] transition-colors duration-200 group-hover:text-[var(--accent)]">
          {t.title}{t.destinations.length > 0 ? `: ${t.destinations.join(', ')}` : ''}
        </span>
        {t.price
          ? <span className="text-[15px] tabular-nums lining-nums text-[var(--text-primary)]">{t.price}</span>
          : <span className="text-[15px] text-[var(--text-secondary)]">Цена по запросу</span>}
      </span>
    </Link>
  );
}

function StayRow({ t }: { t: StayPlate }) {
  return (
    <Link
      href={t.href}
      className="group grid grid-cols-[96px_minmax(0,1fr)] items-center gap-4 border-t border-[var(--border)] py-4 no-underline hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ocean)]"
    >
      <span className="relative h-24 w-24 overflow-hidden rounded-lg bg-[var(--bg-hover)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photoSrc(t.imageUrl, 640)}
          alt={t.title}
          width={96}
          height={96}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.06]"
        />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[13px] text-[var(--text-secondary)]">
          <BedDouble size={13} aria-hidden /> {['Жильё', t.place].filter(Boolean).join(' · ')}
        </span>
        <span className="line-clamp-2 text-[17px] font-semibold leading-snug text-[var(--text-primary)] transition-colors duration-200 group-hover:text-[var(--accent)]">
          {t.title}{t.caption ? `: ${t.caption}` : ''}
        </span>
        <span className="text-[15px] tabular-nums lining-nums text-[var(--text-primary)]">{t.price}</span>
      </span>
    </Link>
  );
}

export function DeskTours({ plates, transfer = null, stay = null, total, rentalDoor = !rentalSitePauseActive() }: {
  plates: readonly Plate[]; transfer?: TransferPlate | null; stay?: StayPlate | null; total: number | null;
  /**
   * false — прокат на сайте на паузе (lib/rental/site-pause): ссылка вела бы
   * на пустую витрину. По умолчанию — по самой паузе: компонент серверный,
   * главная force-dynamic, и часы читаются на каждый запрос.
   */
  rentalDoor?: boolean;
}) {
  const first = plates[0];
  // Трансфер встаёт между турами по общему правилу ленты (после второго тура);
  // первый тур — крупная карточка, строки — всё, что после него.
  const rows = withStayPlate(withTransferPlate(plates.slice(0, 4), transfer), stay, plates.length > 0).slice(1);
  return (
    <section className="flex flex-col gap-6" aria-labelledby="desk-tours-title">
      {/* Ряд переносится: с третьей ссылкой (Жильё, 10.10) он перестал
          помещаться в узкое окно, и ночной smoke на 375px поймал прокрутку
          вбок (#2365). На широком экране вид прежний — одна строка. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1.5">
          <h2 id="desk-tours-title" className="font-playfair text-4xl font-bold tracking-[-0.01em] text-[var(--text-primary)]">Можно поехать</h2>
          <p className="text-[15px] text-[var(--text-secondary)]">Туры операторов: цена, даты и условия отмены — до звонка</p>
          {/* Правило отбора — словами на самой витрине (§0, lib/home/plate-facts). */}
          <p className="text-sm text-[var(--text-secondary)]">{HOME_TOURS_PHOTO_NOTE}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
          {/* Трансфер (владелец 09.10: «доп кнопка на главной») — тот же адрес, что у плитки телефона. */}
          <Link href="/transfers" className="group inline-flex min-h-[44px] items-center gap-1.5 text-base font-semibold text-[var(--ocean)] no-underline hover:no-underline">
            Трансфер
            <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
          </Link>
          {/* Жильё (владелец 10.10: «кнопку на главную жильё») — тот же адрес, что у плитки телефона. */}
          <Link href="/accommodations" className="group inline-flex min-h-[44px] items-center gap-1.5 text-base font-semibold text-[var(--ocean)] no-underline hover:no-underline">
            Жильё
            <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
          </Link>
          {/* Прокат (владелец 23.10: «и кнопку на главную прокат добавляем») — тот же адрес, что у плитки телефона.
              Пока прокат на сайте на паузе (lib/rental/site-pause), ссылки нет — как и плитки телефона. */}
          {rentalDoor && (
            <Link href="/car-rental" className="group inline-flex min-h-[44px] items-center gap-1.5 text-base font-semibold text-[var(--ocean)] no-underline hover:no-underline">
              Прокат
              <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
            </Link>
          )}
          <Link href="/catalog" className="group inline-flex min-h-[44px] items-center gap-1.5 text-base font-semibold text-[var(--ocean)] no-underline hover:no-underline">
            {total != null && total > 0 ? `Все туры (${total})` : 'Все туры'}
            <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
          </Link>
        </div>
      </div>

      {first ? (
        <>
        {/* Крупная карточка — во всю высоту списка рядом: до 23.12 под ней
            оставалась пустота в треть экрана (сетка на всю ширину). */}
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:items-stretch lg:gap-14">
          <div className="lg:col-span-7"><Featured p={first} /></div>
          <div className="flex flex-col lg:col-span-5">
            {rows.map((p) => (isStayPlate(p) ? <StayRow key={p.id} t={p} /> : isTransferPlate(p) ? <TransferRow key={p.id} t={p} /> : <Row key={p.id} p={p} />))}
            <Link
              href="/request"
              className="group flex items-center gap-4 border-y border-[var(--border)] py-4 no-underline hover:no-underline"
            >
              <span className="grid h-12 w-12 flex-shrink-0 place-items-center rounded-full bg-[var(--bg-hover)] text-[var(--accent)]">
                <MessageSquareText size={20} aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[17px] font-semibold text-[var(--text-primary)]">Не нашли свой тур?</span>
                <span className="text-sm text-[var(--text-secondary)]">Опишите даты и группу — подберём варианты под заявку</span>
              </span>
              <ArrowRight size={18} className="ml-auto flex-shrink-0 text-[var(--accent)] transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
            </Link>
          </div>
        </div>
        {/* Правило порядка — словами под блоком (правило 1в, 29.10). */}
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{HOME_PLATES_ORDER_NOTE}</p>
        </>
      ) : (
        <p className="border-t border-[var(--border)] py-5 text-[15px] text-[var(--text-secondary)]">
          Витрину туров сейчас загрузить не удалось — полный список в <Link href="/catalog" className="text-[var(--ocean)]">каталоге</Link>.
        </p>
      )}
    </section>
  );
}
