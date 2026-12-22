'use client';

import { routeSlugPath } from '@/lib/routes/url-slug';
import { parkHeading } from '@/lib/seo/h1-templates';
import Link from 'next/link';
import { RecordModified } from '@/components/seo/RecordModified';
import { MapPin, Shield, Clock, Mountain, AlertTriangle, Download, FileText, Phone, Mail, Building2, Globe, Smartphone, ScrollText, ChevronRight } from 'lucide-react';
import { EmergencyAction } from '@/components/shared/EmergencyAction';
import { VERIFIED_REGIONAL } from '@/lib/safety/emergency-numbers';
import type { ParkPageData } from '@/lib/parks/park-page';
import { parkKindLabel } from '@/lib/parks/park-kind';
import { publicExternalHref } from '@/lib/seo/public-external-href';
import { pageContainer } from '@/lib/layout/page-width';

/**
 * Региональный номер МЧС на карточке экстренного вызова берётся из ЕДИНОГО
 * источника (`lib/safety/emergency-numbers.ts`), а не из `parks.mchs_phone`.
 *
 * ── Что было (найдено 15.09 по снимку владельца) ──────────────────────────
 *
 * Карточка печатала `МЧС: {park.mchs_phone}` без проверки, при том что API
 * честно объявляет это поле `string | null`, а клиент переписывал его в
 * `string`. У Вачкажца (миграция 723) и Кроноцкого (781) номер вставлен как
 * NULL — и на экране оставалось «МЧС:» и пустота. На карточке «112 —
 * Спасение».
 *
 * Пустая подпись оказалась не худшей половиной. У трёх остальных парков в
 * `parks.mchs_phone` лежит `+7 (4152) 23-53-62` — номер, который
 * `emergency-numbers.ts` НАЗЫВАЕТ ПОИМЁННО среди пяти разных «номеров МЧС»,
 * разъехавшихся по экранам, и который владелец 17.07 подтвердить не смог.
 * То есть централизация номеров, сделанная в июле именно из-за этого, до
 * экрана парка не доехала: `parks.mchs_phone` остался вторым источником и
 * продолжал показывать неподтверждённое.
 *
 * Показать неверный номер человеку в беде хуже, чем не показать ничего:
 * он дозвонится не туда и потеряет время. Поэтому источник здесь один, а
 * пустого исхода по построению не бывает — нет проверенного номера, нет и
 * строки (§4.0).
 */
const REGIONAL_MCHS = VERIFIED_REGIONAL[0] ?? null;

const DIFFICULTY_LABELS: Record<string, string> = {
  easy:   'Лёгкий',
  medium: 'Средний',
  hard:   'Сложный',
  expert: 'Экспертный',
};

const DIFFICULTY_COLORS: Record<string, string> = {
  easy:   'var(--success)',
  medium: 'var(--warning)',
  hard:   'var(--level-high)',
  expert: 'var(--danger)',
};

/**
 * Карточка парка. Данные приходят с сервера (page.tsx → lib/parks/park-page),
 * а не из запроса в браузере: так их видит и человек до загрузки скриптов, и
 * поисковик (аудит 01.10 — прежде 12–13 слов без заголовка).
 */
/** Статья летописи о территории парка — то, что нужно карточке для ссылки. */
export interface ParkChronicleLink {
  slug: string;
  title: string;
  period: string;
  lead: string;
}

export default function ParkClient({ park, chronicle = [] }: { park: ParkPageData; chronicle?: ParkChronicleLink[] }) {
  const slug = park.slug;
  return (
    // Поля 16 px по бокам: ds-page даёт только отступ сверху, и на телефоне
    // текст карточки лежал вплотную к краю экрана (снимок 14.10, 390 px).
    <div className={`${pageContainer('card')} ds-page`}>

      {/* Hero */}
      <div style={{ marginBottom: 28 }}>
        {/* Дорога к списку территорий (аудит 20.11: /park был 404). */}
        <Link href="/park" className="text-sm" style={{ color: 'var(--ocean)', display: 'inline-block', marginBottom: 12 }}>
          ← Все парки и заповедники
        </Link>
        <p className="ds-label" style={{ marginBottom: 6 }}>{parkKindLabel(park.displayName)} · Камчатка</p>
        <h1 className="ds-h1" style={{ marginBottom: 12 }}>{parkHeading(park.displayName, chronicle.length > 0)}</h1>
        {/* Описание — абзацами: второй абзац о природе территории (21.11, 1483). */}
        {(park.description ?? '')
          .split('\n')
          .map((para) => para.trim())
          .filter(Boolean)
          .map((para, i) => (
            <p key={i} className="max-w-[80ch]" style={{ color: 'var(--text-secondary)', fontSize: 15, lineHeight: 1.6, marginTop: i > 0 ? 10 : 0 }}>
              {para}
            </p>
          ))}
      </div>

      {/* Три действия — главный блок */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 28 }}>

        {/* Скачать карту */}
        <Link href={`/offline/manage`} className="ds-card" style={{ padding: '18px 16px', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={18} color="var(--ocean)" />
            <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: 14 }}>Офлайн-карта</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: 0, lineHeight: 1.4 }}>Скачайте до выхода в поле — работает без интернета</p>
        </Link>

        {/* Регистрация МЧС */}
        <Link href={`/register?park=${slug}`} className="ds-card" style={{ padding: '18px 16px', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: 8, borderColor: 'color-mix(in srgb, var(--danger) 25%, var(--border))' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={18} color="var(--danger)" />
            <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: 14 }}>Регистрация МЧС</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: 0, lineHeight: 1.4 }}>Обязательна для большинства маршрутов</p>
        </Link>

        {/* Экстренный звонок */}
        <EmergencyAction className="ds-card" style={{ padding: '18px 16px', textDecoration: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Phone size={18} color="var(--danger)" />
            <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: 14 }}>112 — Спасение</span>
          </div>
          {REGIONAL_MCHS && (
            <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: 0 }}>
              {REGIONAL_MCHS.name}: {REGIONAL_MCHS.phone}
            </p>
          )}
        </EmergencyAction>
      </div>

      {/* Разрешение на посещение */}
      {park.permit_url && (
        <div className="ds-card" style={{ padding: '14px 16px', marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FileText size={16} color="var(--warning)" />
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>Требуется разрешение на посещение</p>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>Оформите до начала маршрута</p>
            </div>
          </div>
          <a href={park.permit_url} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-secondary" style={{ fontSize: 12, padding: '6px 12px', whiteSpace: 'nowrap' }}>
            Получить
          </a>
        </div>
      )}

      {/* Как получить разрешение — только заполненные каналы (issue #367) */}
      {park.permitChannels && (park.permitChannels.email || park.permitChannels.officeAddress || park.permitChannels.gosuslugiUrl || park.permitChannels.onlineUrl) && (
        <div className="ds-card" style={{ padding: '14px 16px', marginBottom: 20 }}>
          <p style={{ margin: '0 0 10px', fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>Как получить разрешение</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {park.permitChannels.officeAddress && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                <Building2 size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Офис: {park.permitChannels.officeAddress}
                  {park.permitChannels.officeHours && ` · ${park.permitChannels.officeHours}`}
                </span>
              </div>
            )}
            {park.permitChannels.email && (
              <a href={`mailto:${park.permitChannels.email}`} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ocean)', textDecoration: 'none' }}>
                <Mail size={13} style={{ flexShrink: 0 }} />
                {park.permitChannels.email}
              </a>
            )}
            {park.permitChannels.gosuslugiUrl && (publicExternalHref(park.permitChannels.gosuslugiUrl) ? (
              <a href={publicExternalHref(park.permitChannels.gosuslugiUrl)} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ocean)', textDecoration: 'none' }}>
                <Globe size={13} style={{ flexShrink: 0 }} />
                Госуслуги 41
              </a>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                <Globe size={13} style={{ flexShrink: 0 }} />
                Госуслуги 41
              </div>
            ))}
            {park.permitChannels.onlineUrl && (
              <a href={park.permitChannels.onlineUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ocean)', textDecoration: 'none' }}>
                <Smartphone size={13} style={{ flexShrink: 0 }} />
                Онлайн («Зелёная кнопка»)
              </a>
            )}
          </div>
        </div>
      )}

      {/* Летопись — переход к истории территории (14.10, владелец: «на странице
          парка нужен переход для летописи, очень интересная статья»). Перед
          маршрутами: длинный список не должен её прятать. */}
      {chronicle.length > 0 && (
        <section aria-labelledby="park-chronicle" style={{ marginBottom: 28 }}>
          <h2 id="park-chronicle" className="ds-h2" style={{ marginBottom: 12 }}>Летопись</h2>
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2 2xl:grid-cols-3">
            {chronicle.map((a) => (
              <Link
                key={a.slug}
                href={`/letopis/${a.slug}`}
                className="ds-card"
                style={{ padding: '16px', textDecoration: 'none', display: 'flex', alignItems: 'flex-start', gap: 12 }}
              >
                <ScrollText size={20} color="var(--accent)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{a.period}</p>
                  <p style={{ margin: '2px 0 6px', fontWeight: 700, fontSize: 17, color: 'var(--text-primary)', fontFamily: 'var(--font-playfair)' }}>{a.title}</p>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{a.lead}</p>
                  <p style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>Читать статью</p>
                </div>
                <ChevronRight size={16} color="var(--text-muted)" style={{ flexShrink: 0, marginTop: 4 }} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Маршруты */}
      <div style={{ marginBottom: 8 }}>
        <h2 className="ds-h2" style={{ marginBottom: 16 }}>Маршруты парка</h2>

        {park.routes.length === 0 ? (
          <div className="ds-card" style={{ padding: 24, textAlign: 'center' }}>
            <MapPin size={24} color="var(--text-muted)" style={{ marginBottom: 8 }} />
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              {park.routesFailed ? 'Маршруты парка не загрузились. Обновите страницу.' : 'Маршруты уточняются'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2 2xl:grid-cols-3">
            {park.routes.map(route => {
              const diffColor = DIFFICULTY_COLORS[route.difficulty ?? ''] ?? 'var(--text-secondary)';
              const diffLabel = DIFFICULTY_LABELS[route.difficulty ?? ''] ?? route.difficulty ?? '';
              return (
                <Link
                  key={route.id}
                  href={routeSlugPath(route.slug ?? route.id)}
                  className="ds-card"
                  style={{ padding: '14px 16px', textDecoration: 'none', display: 'block' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 14 }}>{route.title}</span>
                    {route.mchs_registration_required && (
                      <span style={{ fontSize: 12, padding: '2px 6px', background: 'color-mix(in srgb, var(--danger) 12%, transparent)', color: 'var(--danger)', borderRadius: 6, whiteSpace: 'nowrap', flexShrink: 0 }}>
                        МЧС обязательно
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    {route.distance_km && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', fontSize: 12 }}>
                        <MapPin size={11} />{parseFloat(route.distance_km).toFixed(0)} км
                      </span>
                    )}
                    {route.elevation_gain_m && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', fontSize: 12 }}>
                        <Mountain size={11} />+{route.elevation_gain_m} м
                      </span>
                    )}
                    {route.duration_hours && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)', fontSize: 12 }}>
                        <Clock size={11} />{parseFloat(route.duration_hours).toFixed(0)} ч
                      </span>
                    )}
                    {diffLabel && (
                      <span style={{ fontSize: 12, color: diffColor, fontWeight: 600 }}>{diffLabel}</span>
                    )}
                  </div>

                  {route.hazards && route.hazards.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
                      {route.hazards.slice(0, 3).map(h => (
                        <span key={h} style={{ fontSize: 12, padding: '2px 6px', background: 'var(--bg-hover)', color: 'var(--text-muted)', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 3 }}>
                          <AlertTriangle size={9} />{h}
                        </span>
                      ))}
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        )}

        {/* Дата правки записи парка (lib/seo/record-modified, замечание Сыщика 21.11). */}
        <RecordModified value={park.updatedAt} className="mt-8 text-xs text-[var(--text-muted)]" />
      </div>
    </div>
  );
}
