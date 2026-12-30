import { FEED_PATH, FEED_TITLE } from '@/lib/seo/rss-meta';
import { Metadata, Viewport } from 'next';
// Шрифты — с нашего сервера из пакетов Fontsource (05.11), не next/font/google:
// тот скачивал их с Google при КАЖДОЙ сборке, и сбой сети Google ронял сборку
// CI (05.11, #3046) и мог уронить выкат на Timeweb. Посетитель и раньше брал
// шрифты с нашего сервера; теперь и сборка в Google не ходит. Подмножества
// (latin, cyrillic …) с unicode-range — браузер качает только нужные.
// Переменные --font-playfair / --font-outfit / --font-jetbrains — в globals.css.
import '@fontsource-variable/playfair-display/wght.css';
import '@fontsource-variable/playfair-display/wght-italic.css';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
// Знак рубля — отдельным семейством: иначе цена на странице тянет 85 КБ latin-ext.
import './fonts/ruble.css';
import { defaultOgImages } from '@/lib/seo/og-image';
import { PUBLIC_NAP, REQUISITES } from '@/lib/legal/requisites';
import { ORGANIZATION_PROFILES, ORGANIZATION_SAME_AS } from '@/lib/seo/organization-profiles';
import { siteVerification } from '@/lib/seo/site-verification';
import { headers } from 'next/headers';
import { htmlLangForPath, ROOT_LANG_HEADER } from '@/lib/i18n/root-lang';
import { partnerSiteOfRequest } from '@/lib/partner-sites/request';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { SITE_NAME } from '@/lib/config';
import { ARD_PATH, ARD_MEDIA_TYPE } from '@/lib/mcp/server-card';

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  /**
   * Цвет строки состояния. Место у него ровно одно — здесь.
   *
   * До 08.09 он был задан ДВАЖДЫ и оба раза мимо: `themeColor` в объекте
   * metadata (Next 15 такое поле там не поддерживает и на каждой загрузке
   * страницы пишет об этом в консоль) и ручной <meta> в <head>. Ручной тег
   * работал, предупреждение шло — и разбирающий консоль видел шум, за
   * которым легко пропустить настоящую ошибку.
   */
  themeColor: '#0F2B36',
};

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: 'Ведар Камчатка — информационный портал о Камчатке',
    template: '%s | Ведар',
  },
  description: 'Ведар Камчатка — информационный портал о Камчатке, не турагентство и не туроператор: маршруты, карта, AI-помощник Кузьмич и туры местных операторов.',
  keywords: [
    'туры на Камчатку',
    'рыбалка Камчатка',
    'вулканы Камчатки',
    'Долина гейзеров',
    'горячие источники Камчатка',
    'Ключевская сопка',
    'Мутновский вулкан',
    'Курильское озеро',
    'Кальдера Узон',
    'отдых на Камчатке',
    'экскурсии Камчатка',
    'Халактырский пляж',
    'медведи Камчатка',
    'чавыча рыбалка',
    'кижуч нерка',
    'Петропавловск-Камчатский',
    'места силы Камчатка',
    'ительмены шаман',
    'Ксудач кальдера',
    'природные парки Камчатки',
    'Кроноцкий заповедник',
    'ЮНЕСКО вулканы',
    'экотуризм Камчатка',
    'helicopter tour Kamchatka',
    'Kamchatka volcano tour',
    'Kamchatka travel',
  ],
  authors: [{ name: 'Ведар Камчатка' }],
  creator: 'Ведар Камчатка',
  publisher: 'Ведар Камчатка',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  openGraph: {
    type: 'website',
    locale: 'ru_RU',
    // Без url: его наследовала каждая страница без своего openGraph, и 22
    // адреса sitemap (/planner, /safety, /register…) говорили соцсетям и
    // поиску «я — главная» (аудит SEO 29.09, Н14). og:url ставит сама страница.
    // Имя сайта для Google — короткое «Ведар» (канон SITE_NAME), как на главной.
    // «Ведар Камчатка» остаётся у Organization и в alternateName у WebSite
    // (https://developers.google.com/search/docs/appearance/site-names).
    siteName: SITE_NAME,
    title: 'Ведар Камчатка — информационный портал',
    description: 'Информационный портал о Камчатке: маршруты, безопасность и туры местных операторов. Не турагентство.',
    // Та же картинка, что подставляют страницы со своим openGraph: Next
    // заменяет openGraph страницы целиком, и наследования отсюда у них нет.
    images: defaultOgImages(),
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Ведар Камчатка — информационный портал',
    description: 'Информационный портал о Камчатке: маршруты, безопасность и туры местных операторов.',
    images: defaultOgImages().map((i) => i.url),
  },
  // index/follow по умолчанию и так разрешены — явное «index, follow» здесь
  // наследовала каждая страница, и на «не найдено» рядом с noindex от Next
  // выходили ДВА meta robots. Яндекс при таком сочетании выбирает
  // разрешающий и индексирует пустышку (аудит SEO 29.09, Н2). Страница, которой
  // нужно явное разрешение, ставит его сама.
  robots: {
    googleBot: {
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  manifest: '/manifest.json',
  applicationName: 'Ведар Камчатка',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Ведар Камчатка',
  },
  // Google, Яндекс и Bing (тег владельца 15.10) — одним блоком из
  // lib/seo/site-verification: убранный тег стоит подтверждения в вебмастере.
  verification: siteVerification(),
}

import './globals.css'
import React from 'react'
import { Providers } from '@/components/Providers'
// Метрика, Clarity и TP Drive больше не монтируются поштучно и безусловно:
// состав и право на загрузку решает lib/legal/third-party-registry, а данные
// не уходят раньше согласия посетителя (разбор права 11.09, docs/LEGAL.md).
import ThirdPartyScripts from '@/components/legal/ThirdPartyScripts'
import HubKuzmich from '@/components/kuzmich/HubKuzmich'
import { InstallPrompt } from '@/components/PWA/InstallPrompt'
import { themeBootScript } from '@/lib/theme'
import { InstallTracker } from '@/components/PWA/InstallTracker'
import { ServiceWorkerRegistrar } from '@/components/PWA/ServiceWorkerRegistrar'
import { OfflineBanner } from '@/components/PWA/OfflineBanner'
import { GlobalSearchModal } from '@/components/search/GlobalSearchModal'
import { LastPositionTracker } from '@/components/tracking/LastPositionTracker'
import { ReferralCapture } from '@/components/shared/ReferralCapture'
import { WebMcpTools } from '@/components/shared/WebMcpTools'
import { Footer } from '@/components/layout/Footer'
import { SiteFooter } from '@/components/layout/SiteFooter'
import { newsChannelForRequest } from '@/lib/seo/news-channel'
import { webmcpOriginTrialToken } from '@/lib/webmcp/origin-trial'

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Язык документа — по первому сегменту пути (lib/i18n/root-lang): /en/* —
  // английский, /zh/* — китайский, всё остальное — русский. Путь сообщает
  // middleware заголовком; нет заголовка — русский, прежнее поведение.
  // Цена решения известна и принята (вариант А, 19.10): чтение заголовков в
  // корневом layout делает страницы рендером-на-запрос; HTML у нас и так
  // отдаётся с no-store, а публичные страницы в массе force-dynamic или ISR
  // по запросу. Прежде (аудит 15.10) ради статики держали lang="ru" везде и
  // объявляли язык раздела только заголовком Content-Language — теперь
  // корректный <html lang> важнее, заголовки разделов при этом сохранены.
  const requestHeaders = await headers();
  const lang = htmlLangForPath(requestHeaders.get(ROOT_LANG_HEADER));
  // Сайт партнёра на его домене (fishingkam.ru, 22.10): разметка «Ведар —
  // организация, сайт vedarai.ru» на чужом домене приписала бы сайт партнёра
  // Ведару. Свою разметку организации ставит сама страница партнёра.
  const onPartnerSite = partnerSiteOfRequest(requestHeaders) !== null;
  // Новостной канал в подвале: канал MAX для всех (lib/seo/news-channel).
  const newsChannel = newsChannelForRequest(requestHeaders);
  // WebMCP (lib/webmcp): ключ пробного запуска Chrome — из переменной
  // окружения, пустая — тега нет. На домене партнёра нет ни ключа, ни
  // инструментов: там его витрина (§0), а инструменты Ведара показали бы
  // туры всех компаний.
  const originTrialToken = onPartnerSite ? null : webmcpOriginTrialToken();
  return (
    <html lang={lang} suppressHydrationWarning>
      <head>
        {/* Анти-вспышка темы: красим <html> до отрисовки. Умолчание, путь
            /weather и ключ — lib/theme.ts, те же, что у ThemeProvider
            (24.09: светлая; 07.12: /weather без явного выбора — тёмная).
            Сохранённый выбор пользователя (kh-theme-choice) имеет приоритет. */}
        <script
          dangerouslySetInnerHTML={{
            __html: themeBootScript(),
          }}
        />
        <link rel="dns-prefetch" href="//mc.yandex.ru" />
        <link rel="dns-prefetch" href="//tile.openstreetmap.org" />
        <link rel="preconnect" href="https://mc.yandex.ru" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://tile.openstreetmap.org" crossOrigin="anonymous" />
        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16.png" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <link rel="shortcut icon" href="/favicon.ico" />
        {/* Лента статей и посадочных (Сыщик 21.11). На домене партнёра её нет:
            в ней тексты Ведара. */}
        {!onPartnerSite && <link rel="alternate" type="application/rss+xml" title={FEED_TITLE} href={FEED_PATH} />}
        {/* llms.txt для ИИ-ассистентов (Сыщик 21.11, §4.10). */}
        {!onPartnerSite && <link rel="llms" href="/llms.txt" type="text/plain" />}
        {/* Манифест ARD (20.11): ссылка rel="ard" — второй путь, которым
            агент и «Агентный просмотр» Lighthouse находят каталог домена
            (спецификация ARD v0.91, §5.1: потребитель обязан её учесть).
            На домене партнёра её нет: каталог называет агентов Ведара, и
            ссылка приписала бы их сайту партнёра. */}
        {!onPartnerSite && <link rel="ard" href={ARD_PATH} type={ARD_MEDIA_TYPE} />}
        {originTrialToken && <meta httpEquiv="origin-trial" content={originTrialToken} />}
      </head>
      <body className="min-h-screen transition-colors duration-300">
        <Providers>
          <OfflineBanner />
          {children}
          {/* Подвал — в серверном HTML на всех страницах сайта (Сыщик 21.11);
              исключения — lib/navigation/site-footer-paths. На домене партнёра
              меню Ведара не ставится (§0). */}
          {!onPartnerSite && <SiteFooter><Footer newsChannel={newsChannel} /></SiteFooter>}
          <GlobalSearchModal />
          <LastPositionTracker />
          {/* Приглашение приземляется на любую страницу, не только на главную. */}
          <ReferralCapture />
          {!onPartnerSite && <WebMcpTools />}
        </Providers>
        {!onPartnerSite && <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdHtml([
              {
                "@context": "https://schema.org",
                "@type": "WebSite",
                // @id — чтобы страницы ссылались на сайт и организацию одним
                // узлом, а не копией (seomator 20.11).
                "@id": `${BASE_URL}/#website`,
                // Короткое «Ведар» согласовано с og:site_name главной.
                // alternateName: полная форма, латиница, затем домен в нижнем
                // регистре как запасной вариант, если предпочитаемое имя не
                // выберут (https://developers.google.com/search/docs/appearance/site-names).
                "name": SITE_NAME,
                "alternateName": ["Ведар Камчатка", "Vedar", "vedarai.ru"],
                "url": BASE_URL,
                "description": "Информационный портал о Камчатке: маршруты, карта, безопасность, AI-помощник и туры местных операторов. Не турагентство и не туроператор.",
                "inLanguage": "ru",
                "publisher": { "@id": `${BASE_URL}/#organization` },
                "potentialAction": {
                  "@type": "SearchAction",
                  "target": {
                    "@type": "EntryPoint",
                    "urlTemplate": `${BASE_URL}/routes?q={search_term_string}`
                  },
                  "query-input": "required name=search_term_string"
                }
              },
              // Организация, а не «местное заведение» (аудит 01.10). Прежде здесь
              // стояли TouristInformationCenter и LocalBusiness с часами
              // 00:00–23:59 семь дней в неделю и priceRange «$$»: офиса с
              // часами приёма у платформы нет, а цены — у туров операторов.
              // Реквизиты — те же, что в оферте и на /about. sameAs — живой канал
              // платформы; vk.com/kamchatourhub отвечал 404, а
              // t.me/kamchatourhub — канал старого имени с одним подписчиком.
              {
                "@context": "https://schema.org",
                "@type": "Organization",
                "@id": `${BASE_URL}/#organization`,
                "name": "Ведар Камчатка",
                // Официальное name — «Ведар Камчатка». alternateName «Vedar» —
                // по замечанию Сыщика 22.11; полные формы (Vedar Kamchatka,
                // Vedar 堪察加) и транслитерация 维达尔 остаются, чтобы уже
                // известные написания вели сюда (владелец 14.10).
                "alternateName": ["Vedar", "Vedar Kamchatka", "Vedar 堪察加", "维达尔"],
                // Реквизиты — из единого источника lib/legal/requisites.
                "legalName": REQUISITES.shortName,
                "taxID": REQUISITES.inn,
                "description": "Информационный портал о Камчатке: места и маршруты, офлайн-карта, сводка обстановки, помощник Кузьмич и туры местных операторов. Не турагентство и не туроператор.",
                "url": BASE_URL,
                "logo": `${BASE_URL}/icons/icon-512.png`,
                "email": REQUISITES.emailSupport,
                "telephone": REQUISITES.phone,
                // Контакт поддержки — те же телефон и почта из реквизитов
                // (seomator 20.11: contactPoint не было).
                "contactPoint": [{
                  "@type": "ContactPoint",
                  "contactType": "customer support",
                  "telephone": REQUISITES.phone,
                  "email": REQUISITES.emailSupport,
                  "areaServed": "RU",
                  "availableLanguage": ["ru"]
                }, {
                  "@type": "ContactPoint",
                  "contactType": "customer support",
                  "name": "@kuzmichai_bot",
                  "url": ORGANIZATION_PROFILES.telegramSupport,
                  "areaServed": "RU",
                  "availableLanguage": ["ru"]
                }],
                "address": {
                  "@type": "PostalAddress",
                  "addressCountry": "RU",
                  "addressRegion": PUBLIC_NAP.addressRegion,
                  "addressLocality": PUBLIC_NAP.addressLocality,
                  "postalCode": PUBLIC_NAP.postalCode
                },
                "areaServed": "Камчатский край",
                "knowsAbout": [
                  "туры на Камчатку",
                  "вулканы Камчатки",
                  "рыбалка на Камчатке",
                  "Долина гейзеров",
                  "горячие источники",
                  "медведи Курильского озера",
                  "Ключевская сопка",
                  "Халактырский пляж",
                  "экотуризм Камчатки"
                ],
                // Каналы, реестр и боты — из lib/seo/organization-profiles,
                // те же ссылки, что в подвале (NAP), плюс канал Дзена в sameAs.
                "sameAs": ORGANIZATION_SAME_AS
              }
            ])
          }}
        />}
        <ThirdPartyScripts />
        <HubKuzmich />
        <InstallPrompt />
        <InstallTracker />
        <ServiceWorkerRegistrar />
      </body>
    </html>
  )
}

