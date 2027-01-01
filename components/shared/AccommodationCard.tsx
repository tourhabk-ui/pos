'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Star } from 'lucide-react';
import { photoSrc } from '@/lib/images/variant';

interface AccommodationCardProps {
  id: string;
  name: string;
  type: string;
  description: string;
  /** null — адреса в привычном виде нет; место находят по координате. */
  address: string | null;
  pricePerNight: {
    /** null — цена НЕ ОБЪЯВЛЕНА. Это не ноль: настоящая цена живёт у номера. */
    from: number | null;
    to?: number | null;
    currency: string;
  };
  /** null — НЕ ОЦЕНЁН. Отзывы ставят от 1 до 5, нулевой оценки не бывает. */
  rating: number | null;
  reviewCount: number;
  amenities: string[];
  images: Array<{ url: string; alt?: string }>;
  starRating?: number;
  /** false — объект создан владельцем и ещё не проверен платформой */
  isVerified?: boolean;
  /**
   * Поиск по датам, а номеров у объекта нет: свободное место карточка не
   * обещает — хозяин не отметил эти даты занятыми, и только (30.10).
   */
  datesByOwner?: boolean;
  onFavoriteToggle?: (id: string) => void;
  /** Первая карточка списка /accommodations (аудит 27.11): снимок без ленивой загрузки. */
  priority?: boolean;
  isFavorite?: boolean;
}

const typeLabels: Record<string, string> = {
  hotel: 'Отель',
  hostel: 'Хостел',
  apartment: 'Апартаменты',
  guesthouse: 'Гостевой дом',
  resort: 'Курорт',
  camping: 'Кемпинг',
  glamping: 'Глэмпинг',
  cottage: 'Коттедж',
};

/**
 * AccommodationCard — карточка размещения для Kamchatour Hub
 * @param {AccommodationCardProps} props
 * @returns {JSX.Element}
 * @remarks
 * - Accessibility: alt для изображений, aria-label для кнопок, семантика для отзывов и цены
 * - UX: избранное, hover, skeleton, glassmorphism
 */
export const AccommodationCard: React.FC<AccommodationCardProps> = ({
  id,
  name,
  type,
  description,
  address,
  pricePerNight,
  rating,
  reviewCount,
  amenities,
  images,
  priority = false,
  starRating,
  isVerified,
  datesByOwner,
  onFavoriteToggle,
  isFavorite = false,
}) => {
  const [imgError, setImgError] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  
  const mainImage = images[0]?.url || '/placeholder-accommodation.jpg';
  const displayAmenities = amenities.slice(0, 4);
  
  const handleFavoriteClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onFavoriteToggle) {
      onFavoriteToggle(id);
    }
  };
  
  return (
    <Link href={`/accommodations/${id}`}>
      <div
        className={`
          bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden
          hover:border-[var(--accent)]/50 transition-all duration-300
          cursor-pointer group
          ${isHovered ? 'transform scale-[1.02] shadow-2xl shadow-[var(--accent)]/20' : ''}
        `}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {/* Изображение */}
        <div className="relative h-56 w-full overflow-hidden bg-[var(--bg-card)]">
          {!imgError ? (
            <Image
              src={photoSrc(mainImage, 640)}
              alt={images[0]?.alt || name}
              fill
              priority={priority}
              sizes="(max-width: 768px) 100vw, 50vw"
              className="object-cover transition-transform duration-500 group-hover:scale-110"
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[var(--text-muted)] text-6xl">
              
            </div>
          )}
          
          {/* Избранное */}
          <button
            onClick={handleFavoriteClick}
            className={`
              absolute top-4 right-4 w-11 h-11 flex items-center justify-center rounded-full
              transition-all duration-200
              ${isFavorite
                ? 'bg-[var(--danger)]/90 text-[var(--on-danger)]'
                : 'bg-black/50 text-white hover:bg-black/70'}
            `}
            aria-label={isFavorite ? "Убрать из избранного" : "Добавить в избранное"}
          >
            <svg
              className="w-6 h-6"
              fill={isFavorite ? 'currentColor' : 'none'}
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
              />
            </svg>
          </button>
          
          {/* Тип и звёзды. Подпись — белая в обеих темах: фон под ней всегда тёмный,
              и тёмный текст светлой темы на нём не читался. */}
          <div className="absolute bottom-4 left-4 flex gap-2 flex-wrap">
            <span className="px-3 py-1 bg-black/70 rounded-full text-xs text-white font-medium">
              {typeLabels[type] || type}
            </span>
            {isVerified === false && (
              <span className="px-3 py-1 bg-black/70 rounded-full text-xs text-white font-medium">
                Новый объект
              </span>
            )}
            {datesByOwner === true && (
              <span className="px-3 py-1 bg-black/70 rounded-full text-xs text-white font-medium">
                Даты уточняет хозяин
              </span>
            )}
            {starRating && (
              <span
                role="img"
                aria-label={`Звёзд у отеля: ${starRating}`}
                className="px-3 py-1 bg-black/70 rounded-full text-xs text-white font-medium inline-flex items-center gap-1"
              >
                {starRating} <Star className="w-3 h-3 fill-current" aria-hidden />
              </span>
            )}
          </div>
        </div>
        
        {/* Контент */}
        <div className="p-5">
          {/* Название и адрес */}
          <div className="mb-3">
            <h3 className="text-xl font-bold text-[var(--text-primary)] mb-1 group-hover:text-[var(--accent)] transition-colors line-clamp-1">
              {name}
            </h3>
            {/* Адреса может не быть: у базы за городом его в привычном виде
                нет, место находят по координате. Пустая строка вместо него
                оставляла бы безмолвный пробел, который читается как сбой. */}
            <p className="text-sm text-[var(--text-muted)] line-clamp-1">
              {address ?? 'Адрес не указан — смотрите на карте'}
            </p>
          </div>
          
          {/* Описание */}
          <p className="text-[var(--text-muted)] text-sm mb-4 line-clamp-2">
            {description}
          </p>
          
          {/* Удобства */}
          <div className="flex flex-wrap gap-2 mb-4">
            {displayAmenities.map((amenity) => (
              <span
                key={amenity}
                className="px-2 py-1 bg-[var(--bg-hover)] rounded-lg text-xs text-[var(--text-secondary)]"
              >
                {amenity}
              </span>
            ))}
            {amenities.length > 4 && (
              <span className="px-2 py-1 bg-[var(--bg-hover)] rounded-lg text-xs text-[var(--text-muted)]">
                +{amenities.length - 4}
              </span>
            )}
          </div>
          
          {/* Рейтинг и цена */}
          <div className="flex items-center justify-between pt-4 border-t border-[var(--border)]">
            {/* Рейтинг */}
            <div className="flex items-center gap-2">
              {/* `rating > 0` работало и для null (null > 0 — ложь), но
                  проверять надо СМЫСЛ, а не удачное совпадение приведения:
                  null это «не оценён», и с 20.09 (миграция 1006) новый объект
                  приходит именно с ним, а не с нулём. */}
              {rating !== null && rating > 0 ? (
                <>
                  <div className="px-2 py-1 bg-[var(--accent)]/20 rounded-lg">
                    <span className="text-[var(--accent)] font-bold">{rating.toFixed(1)}</span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)]" aria-label={`Количество отзывов: ${reviewCount}`}>
                    {reviewCount > 0 && (
                      <span>{reviewCount} отзыв{reviewCount % 10 === 1 && reviewCount !== 11 ? '' : reviewCount % 10 >= 2 && reviewCount % 10 <= 4 && (reviewCount < 10 || reviewCount > 20) ? 'а' : 'ов'}</span>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">Пока нет отзывов</span>
              )}
            </div>
            
            {/* Цена. Её может не быть, и тогда это НЕ ноль: настоящая цена
                живёт у номера, а здесь витринное «от». Прежде тут стоял голый
                `.toLocaleString()`, и отсутствующая цена печаталась туристу
                словом «NaN» либо нулём рублей — ложь ценой в доверие. */}
            {pricePerNight.from === null ? (
              <div className="text-right">
                <div className="text-sm text-[var(--text-secondary)]">Цена по запросу</div>
                <div className="text-xs text-[var(--text-muted)]">уточняйте у владельца</div>
              </div>
            ) : (
              <div className="text-right" aria-label={`Цена от ${pricePerNight.from} рублей за ночь`}>
                <div className="text-xs text-[var(--text-muted)] mb-1">от</div>
                <div className="flex items-baseline gap-1">
                  <span className="text-2xl font-bold text-[var(--accent)]">
                    {pricePerNight.from.toLocaleString('ru-RU')}
                  </span>
                  <span className="text-sm text-[var(--text-muted)]">₽</span>
                </div>
                <div className="text-xs text-[var(--text-muted)]">за ночь</div>
              </div>
            )}
          </div>
          
          {/* Переход на страницу объекта: цены и связь с хозяином — там.
              Не «Забронировать»: бронь подтверждает хозяин, а у отеля со своим сайтом — его сайт.
              Не кнопка и не своя ссылка: вся карточка уже обёрнута в
              <Link href={`/accommodations/${id}`}> (строка 92), и клик сюда
              ведёт ровно туда же. Раньше здесь стоял <button>, который делал
              e.preventDefault() и уводил на ТОТ ЖЕ адрес через
              window.location.href — то есть отменял клиентский переход и
              заменял его полной перезагрузкой страницы к тому же URL. Строго
              хуже, чем не делать ничего.
              Заодно ушла вложенность <button> внутрь <a>: она невалидна по
              HTML и давала второй таб-стоп, который по Enter не делал ничего. */}
          <span
            className="
              block w-full mt-4 py-3 px-4 rounded-lg text-center
              bg-[var(--accent)] text-[var(--bg-card)] font-bold
              transition-all duration-200
              group-hover:bg-[var(--accent)]/90
              group-hover:shadow-lg group-hover:shadow-[var(--accent)]/30
            "
          >
            Подробнее
          </span>
        </div>
      </div>
    </Link>
  );
};



