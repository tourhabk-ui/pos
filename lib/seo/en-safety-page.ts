/**
 * /en/safety — английский разбор безопасности (владелец 24.12; русская пара — /safety).
 *
 * Перевод проверенного текста /safety (lib/seo/safety-page), а не новая статья:
 * числа, приказы и телефоны — импортом из lib/facts, источники — те же адреса.
 * Меняется факт там — правится и здесь (сторож tests/unit/en-safety-page.test.tsx).
 */
import {
  CUKS_CONSULT_PHONE, CUKS_DUTY_PHONE, CUKS_DUTY_RESERVE_PHONE, FEDERAL_EMERGENCY_NUMBERS, KRONOTSKY_RULES,
  MCHS_REGISTRATION_LEAD,
} from '@/lib/facts/kamchatka';
import { MCHS_LEAD_WORKING_DAYS, MCHS_SOURCE } from '@/lib/safety/mchs-registration';
import { SAFETY_PAGE_DATE } from '@/lib/seo/safety-page';
import { EN_SAFETY_PATH } from '@/lib/zh/pages';

export { EN_SAFETY_PATH };
export const EN_SAFETY_URL = `https://vedarai.ru${EN_SAFETY_PATH}`;
export const EN_SAFETY_DATE = SAFETY_PAGE_DATE;
export const EN_SAFETY_TITLE = 'Is Kamchatka Safe? Live Alerts, Volcanoes, Bears | Vedar';
export const EN_SAFETY_DESCRIPTION =
  'Kamchatka safety for visitors: current alerts and volcano codes, bears, earthquakes and tsunami, route registration, and whom to call in an emergency.';
export const EN_SAFETY_H1 = 'Is Kamchatka safe to visit?';
export const EN_SAFETY_LEAD =
  'You can visit Kamchatka if you take the real risks seriously: bears, weather, volcanoes, earthquakes, water and poor mobile coverage. Check the current alerts, register your route, and know whom to call.';

const [E112, E101, E102, E103] = FEDERAL_EMERGENCY_NUMBERS.value;
export const EN_EMERGENCY_NUMBER = E112;
export const EN_EMERGENCY_TEXT =
  `One number for rescue, police and ambulance across Russia. It works without a SIM card or credit. Direct lines: fire and rescue ${E101}, police ${E102}, ambulance ${E103}.`;
export const EN_EMERGENCY_LANGUAGE_NOTE =
  'We have not confirmed that an English-speaking operator is always available, so keep these words at hand:';
export const EN_RUSSIAN_WORDS: readonly { en: string; ru: string; say: string }[] = [
  { en: 'I need help', ru: 'Мне нужна помощь', say: 'mnye noozh-NA PO-mosh' },
  { en: 'I need a doctor', ru: 'Нужен врач', say: 'NOO-zhen vrach' },
  { en: 'We are lost', ru: 'Мы заблудились', say: 'my za-bloo-DEE-lees' },
  { en: 'My coordinates are…', ru: 'Мои координаты…', say: 'ma-YEE ka-ar-dee-NA-ty' },
];

export const EN_SAFETY_SECTIONS: readonly { id: string; heading: string; paragraphs: readonly string[] }[] = [
  {
    id: 'registration',
    heading: 'Do I need to register my route?',
    paragraphs: [
      `Yes, if you plan active travel with raised risk: mountains, climbs, rafting, forest or remote areas. Under Russian Emergencies Ministry (EMERCOM, in Russian МЧС) order ${MCHS_REGISTRATION_LEAD.order.replace('№', 'No.')} of 29 March 2023, the notice is filed ${MCHS_LEAD_WORKING_DAYS} working days before the route starts. That is about two weeks, not the day before.`,
      `You can file it online on the ministry's website, by registered letter, or in person in Petropavlovsk-Kamchatsky at 6 Tundrovaya Street. For questions about the route sheet and hazards on your route, call ${CUKS_CONSULT_PHONE.value}.`,
      'When you are back, report to the ministry that the route is finished. Until you do, your group stays under control and a search may begin. Vedar does not report your return for you.',
    ],
  },
  {
    id: 'bears',
    heading: 'Are bears dangerous?',
    paragraphs: [
      `Bears live along the trails and also come near towns. The regional emergencies office asks you not to approach a bear, not to run and not to turn your back. Walk in a group, keep children close and leave no food waste. If a bear has already noticed you, make noise and look bigger. If a bear enters a settlement, call ${E112}.`,
      `In the Kronotsky and Koryaksky reserves and the South Kamchatka sanctuary you may watch animals from no closer than ${KRONOTSKY_RULES.animalDistanceM} metres, and the ranger with you sets the distance.`,
    ],
  },
  {
    id: 'volcanoes',
    heading: 'What do the volcano colours mean?',
    paragraphs: [
      'KVERT, the volcano response team of the Institute of Volcanology and Seismology, publishes aviation colour codes: green, yellow, orange and red. They describe the volcano and its ash, not whether a trail is open. An eruption or an ash plume can change flights and routes.',
      'The second scale comes from the Kamchatka branch of the Geophysical Survey. It takes in earthquakes, gas, heat and ash. The two scales can differ for the same volcano.',
    ],
  },
  {
    id: 'earthquakes',
    heading: 'What about earthquakes and tsunami?',
    paragraphs: [
      'Kamchatka is an earthquake zone. Weak tremors are common, and most buildings are built with that in mind. In a strong earthquake leave the building within 15–20 seconds without using the lift, or shelter by an inner load-bearing wall, away from windows and stairs.',
      'The Pacific coast is exposed to tsunami. After a long strong tremor, a sudden retreat of the sea or an official alarm, go up to high ground 30–40 metres above sea level. Climb slopes, not river valleys. If there is no high ground, move at least 2–3 kilometres inland. Do not return for 3 hours after the first wave, or until the all-clear.',
    ],
  },
  {
    id: 'weather-water',
    heading: 'How do weather and water change plans?',
    paragraphs: [
      'Storms, blizzards and high water often change plans here. While a storm or high-water warning is in force, stay away from the shore and do not start a water route. Rafting routes are registered in the same way as mountain routes.',
    ],
  },
  {
    id: 'coverage',
    heading: 'Will my phone work?',
    paragraphs: [
      `Petropavlovsk-Kamchatsky has 4G. In remote areas coverage is limited or absent, so outside the network you need a satellite communicator to call for help. Save offline maps before you leave the city.`,
    ],
  },
  {
    id: 'guide',
    heading: 'Can I travel without a guide?',
    paragraphs: [
      'You can travel on your own along the roads of the central peninsula, in the city and on the nearest trails. The Valley of Geysers and Kuril Lake are visited only as part of a tour, usually by helicopter. In the Kronotsky and Koryaksky reserves and the South Kamchatka sanctuary, visitors must be with a member of staff.',
      'For mountains and hikes, the regional tourism portal advises insurance that covers evacuation, including by helicopter. Insurance does not replace route registration.',
    ],
  },
];

export const EN_SAFETY_CONTACTS: readonly { label: string; phone: string }[] = [
  { label: 'Regional emergencies office, senior duty officer', phone: CUKS_DUTY_RESERVE_PHONE.value },
  { label: 'Regional emergencies office, head of duty shift', phone: CUKS_DUTY_PHONE.value },
  { label: 'Advice on routes and warnings', phone: CUKS_CONSULT_PHONE.value },
];

/** Адреса — те же, что в источниках /safety. */
export const EN_SAFETY_SOURCES: readonly { label: string; href?: string }[] = [
  { label: 'Emergencies Ministry, online route registration form', href: MCHS_REGISTRATION_LEAD.formUrl },
  { label: 'Regional emergencies office, registration of tourist groups', href: MCHS_REGISTRATION_LEAD.sourceUrl },
  { label: 'Regional emergencies office, registration memo of 13 June 2024', href: MCHS_SOURCE.memoUrl },
  { label: 'Regional emergencies office, storm and emergency warnings', href: 'https://41.mchs.gov.ru/deyatelnost/press-centr/operativnaya-informaciya/shtormovye-i-ekstrennye-preduprezhdeniya' },
  { label: 'Regional emergencies office, brown bear advice', href: 'https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/bezopasnost-v-prirodnoy-srede/ostorozhno-buryy-medved-rekomendacii-lyubitelyam-prirody' },
  { label: 'Regional emergencies office, tsunami rules', href: 'https://41.mchs.gov.ru/deyatelnost/napravleniya-deyatelnosti/grazhdanskaya-zashchita/zemletryaseniya-i-cunami/pravila-povedeniya-pri-ugroze-i-vozniknovenii-volny-cunami' },
  { label: `Kronotsky Reserve, visitor rules (order ${KRONOTSKY_RULES.order} of 29 January 2026)`, href: KRONOTSKY_RULES.sourceUrl },
  { label: 'Visit Kamchatka, basic safety rules', href: 'https://visitkamchatka.ru/security/' },
  { label: 'Visit Kamchatka, hiking in the mountains', href: 'https://visitkamchatka.ru/tourist/hiking-mountains/' },
  { label: 'Visit Kamchatka, frequently asked questions', href: 'https://visitkamchatka.ru/faq/' },
  // KVERT отвечает только по HTTP — без ссылки, как на /safety.
  { label: 'KVERT, Institute of Volcanology and Seismology, aviation colour codes' },
];

export function enSafetyArticleJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${EN_SAFETY_URL}#article`,
    headline: EN_SAFETY_H1,
    description: EN_SAFETY_DESCRIPTION,
    inLanguage: 'en',
    url: EN_SAFETY_URL,
    mainEntityOfPage: { '@type': 'WebPage', '@id': EN_SAFETY_URL },
    author: { '@type': 'Organization', name: 'Vedar', url: 'https://vedarai.ru' },
    publisher: { '@type': 'Organization', '@id': 'https://vedarai.ru/#organization', name: 'Ведар Камчатка', url: 'https://vedarai.ru' },
    dateModified: EN_SAFETY_DATE,
  };
}
