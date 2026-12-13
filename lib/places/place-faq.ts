/**
 * Вопросы и ответы о месте (слово владельца 17.11 «2 да но аккуратно»).
 *
 * Блок нужен для ИИ-поиска: он цитирует страницу, которая отвечает на вопрос
 * прямо, одним абзацем. Правила те же, что у тура (`lib/tours/tour-faq`):
 *
 *  1. **Ответ — словами карточки.** Каждый ответ собирает та же функция или
 *     тот же словарь, что рисует раздел карточки места: «Как добраться» —
 *     `composeAccessText`, опасности — `hazardPhrase`, сложность —
 *     `DIFFICULTY_LABELS`, номер — `lib/safety/emergency-numbers`. Своих
 *     формулировок у блока нет.
 *  2. **Без ответа нет и вопроса.** Не записано — вопроса нет. «Опасности не
 *     записаны» на карточке сказано словами (§4.0), а в блоке вопросов такой
 *     ответ стал бы цитатой «у места X опасностей не знаем» без карточки
 *     рядом — его нет.
 *  3. **Блок не смелее карточки и чужой цитаты.** Чужой поиск процитирует
 *     ответ без соседних строк, поэтому:
 *       - «где находится» не произносится по угаданной или заглушечной
 *         координате (`coordSource` `geocoded` / `placeholder`): карточка
 *         рядом с ней предупреждает, цитата — нет;
 *       - туров в ответах нет (§9: точка — не коммерция);
 *       - обстановки дня нет: она меняется каждый день, а цитата живёт
 *         неделями;
 *       - регистрация в МЧС и спутниковая связь называются, только когда
 *         записано «нужна»: «не записано» не значит «не нужна».
 *
 * Профиль безопасности сюда приходит уже очищенным от шаблона 070
 * (`honestSafetyFields` в `lib/places/place-detail`): шаблонные опасности и
 * сложность не доходят до карточки и не доходят сюда.
 *
 * Разметка FAQPage строится из того же массива, что и видимый блок
 * (`components/faq/FaqSection`).
 *
 * Сторож: tests/unit/place-faq.test.tsx.
 */

import type { FaqItem } from '@/lib/seo/faq';
import { composeAccessText, type AccessRoute } from '@/lib/places/access-text';
import type { CoordSource } from '@/lib/places/coord-source';
import { hazardPhrase } from '@/lib/safety/hazard-labels';
import { MCHS_DEADLINE_SHORT, MCHS_REQUIRED_PHRASE } from '@/lib/safety/mchs-registration';
import { EMERGENCY_PRIMARY, verifiedRegionalNumber } from '@/lib/safety/emergency-numbers';
import { DIFFICULTY_LABELS } from '@/components/places/types';

export interface PlaceFaqInput {
  name: string;
  /** Слаг места — для подписи района (lib/places/zone-labels, placeAreaLabel). */
  slug?: string | null;
  lat: number;
  lng: number;
  coordSource?: CoordSource;
  district: string | null;
  zone: string | null;
  accessInfo: string | null;
  bestSeason: string | null;
  routes: AccessRoute[];
  /** Фраза блока «на карте» (lib/seo/place-search-meta), чтобы FAQ не терял её. */
  mapNote?: string | null;
  /**
   * Официальная страница условий или цены. В ответе «сколько стоит» цифр нет,
   * только ссылка. Поля нет — вопроса нет.
   */
  officialTerms?: { url: string; label: string } | null;
  eco: { zone: string | null; permitRequired: boolean | null } | null;
  safety: {
    difficultyLevel: number | null;
    altitudeM: number | null;
    nearestMedicalKm: number | null;
    satCommunicatorRequired: boolean | null;
    registrationRequired: boolean;
    hazardTypes: string[];
    phoneRangerMches: string | null;
  };
}

/** Координата, по которой «где находится» не произносится. */
const UNSAYABLE_COORDS: ReadonlySet<CoordSource> = new Set(['geocoded', 'placeholder']);

const withDot = (s: string): string => {
  const t = s.trim().replace(/\s+/g, ' ');
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};

/** Сокращения, после которых точка не конец предложения («ул. Завойко», «г. Елизово», «см. Ниже»). */
const ABBREVIATION_TAIL = /(?:^|[\s(«])(?:ул|г|д|пос|пгт|им|р|оз|о|п|см|тел|ок|рис|стр|кв|гг|т\.е|т\.д|т\.п)\.$/i;

/**
 * Единицы измерения («12 км.», «1200 м.», «3 ч.»). После числа это не сокращение
 * внутри фразы: если дальше идёт слово с заглавной, предложение закончилось
 * (Bugbot к #4327). Внутри предложения после единицы слово со строчной, и разрез
 * туда не попадает («12 км. по грунтовке»).
 */
const UNIT_AFTER_NUMBER_TAIL = /(?:^|\s)\d+(?:[.,]\d+)?\s*(?:км|м|см|мм|ч|мин|кг)\.$/i;

/** Предложения текста по концу фразы и заглавной следующего слова, без разрыва на сокращениях. */
export function splitSentences(text: string): string[] {
  // Без lookbehind: модуль доходит до клиентского бандла, а Safari < 16.4
  // падает на ретроспективной проверке при загрузке. Конец фразы ищем по знаку и пробелу перед
  // заглавной и режем вручную, знак остаётся в своём предложении.
  const t = text.trim().replace(/\s+/g, ' ');
  const boundary = /[.!?…]\s+(?=[А-ЯЁA-Z«"(])/g;
  const raw: string[] = [];
  let from = 0;
  for (let m = boundary.exec(t); m; m = boundary.exec(t)) {
    raw.push(t.slice(from, m.index + 1));
    from = m.index + m[0].length;
  }
  raw.push(t.slice(from));
  const out: string[] = [];
  for (const piece of raw) {
    const last = out.length - 1;
    const abbrev = ABBREVIATION_TAIL.test(out[last] ?? '') && !UNIT_AFTER_NUMBER_TAIL.test(out[last] ?? '');
    if (last >= 0 && abbrev) out[last] = `${out[last]} ${piece}`;
    else out.push(piece);
  }
  return out.filter(Boolean);
}

export function placeFaq(p: PlaceFaqInput): FaqItem[] {
  const name = `«${p.name}»`;
  const items: FaqItem[] = [];

  // Как добраться — те же предложения, что раздел карточки. Без предложения о
  // турах (§9) и без «где» по угаданной координате.
  const access = composeAccessText({
    name: p.name,
    slug: p.slug ?? null,
    lat: p.lat,
    lng: p.lng,
    district: p.district,
    zone: p.zone,
    accessInfo: p.accessInfo,
    routes: p.routes,
    registrationRequired: p.safety.registrationRequired,
    eco: p.eco,
    toursCount: 0,
  });
  const accessSentences = (p.coordSource && UNSAYABLE_COORDS.has(p.coordSource) ? access.slice(1) : access).slice();
  // v2.1 (Сыщик): ответ — не дословная копия раздела «О месте и как добраться»,
  // который рядом на той же странице, а его короткое начало (1–2 предложения).
  // Одно предложение в разделе — вопроса нет: ответ был бы тем же текстом дважды,
  // а разметка и видимый список всё равно берут один массив.
  // Считаем настоящие предложения, а не куски composeAccessText: записанный
  // подъезд (accessInfo) — один кусок, но может быть из нескольких предложений.
  const accessParts = splitSentences(accessSentences.join(' '));
  const shortAccess = accessParts.slice(0, Math.min(2, accessParts.length - 1));
  if (shortAccess.length > 0) {
    items.push({ question: `Как добраться до места ${name}?`, answer: shortAccess.join(' ') });
  }

  if (p.bestSeason?.trim()) {
    items.push({ question: `Когда лучше посещать место ${name}?`, answer: withDot(p.bestSeason) });
  }

  const termsUrl = p.officialTerms?.url?.trim();
  const termsLabel = p.officialTerms?.label?.trim();
  if (termsUrl && termsLabel) {
    items.push({
      question: `Сколько стоит посещение места ${name}?`,
      answer: `Стоимость на этой странице не публикуем. Актуальные условия — ${termsLabel}: ${termsUrl}.`,
    });
  }

  const d = p.safety.difficultyLevel;
  if (d != null && DIFFICULTY_LABELS[d]) {
    items.push({
      question: `Насколько сложно посещение места ${name}?`,
      answer: `Сложность: «${DIFFICULTY_LABELS[d]}» (${d} из ${DIFFICULTY_LABELS.length - 1}).`,
    });
  }

  if (p.safety.altitudeM != null) {
    items.push({
      question: `Какая высота у места ${name}?`,
      answer: `Высота — ${p.safety.altitudeM.toLocaleString('ru-RU')} м.`,
    });
  }

  // Опасности — фразами словаря. Ключ без фразы на карточке виден как есть
  // (`hazardLabel`), а в цитате сырое английское слово читалось бы как текст;
  // выбросить его — значит назвать неполный список полным. Поэтому при
  // незнакомом ключе вопроса нет вовсе: на карточке опасности по-прежнему видны.
  const hazardPhrases = p.safety.hazardTypes.map((h) => hazardPhrase(h));
  if (hazardPhrases.length > 0 && hazardPhrases.every((x): x is string => Boolean(x))) {
    items.push({
      question: `Какие опасности у места ${name}?`,
      answer: hazardPhrases.map((x) => withDot(x as string)).join(' '),
    });
  }

  if (p.safety.registrationRequired) {
    items.push({
      question: `Нужна ли регистрация в МЧС для посещения места ${name}?`,
      answer: `Да. ${MCHS_REQUIRED_PHRASE} ${withDot(MCHS_DEADLINE_SHORT)}`,
    });
  }

  if (p.safety.satCommunicatorRequired) {
    items.push({
      question: `Нужен ли спутниковый мессенджер у места ${name}?`,
      answer: 'Да, нужен спутниковый мессенджер.',
    });
  }

  if (p.safety.nearestMedicalKm != null) {
    items.push({
      question: `Далеко ли от места ${name} до медицинской помощи?`,
      answer: `До медпомощи — ${p.safety.nearestMedicalKm} км.`,
    });
  }

  // Номер — всегда: кнопка 112 есть на каждой карточке места. Региональный —
  // только проверенный владельцем, тем же правилом, что кнопка.
  const regional = verifiedRegionalNumber(p.safety.phoneRangerMches);
  items.push({
    question: `Куда звонить в экстренной ситуации у места ${name}?`,
    answer: [
      `${EMERGENCY_PRIMARY.phone} — ${EMERGENCY_PRIMARY.name.toLowerCase().replace(/ · /g, ', ')}.`,
      EMERGENCY_PRIMARY.hint ? withDot(EMERGENCY_PRIMARY.hint) : null,
      regional ? `${regional.phone} — ${regional.name}.` : null,
    ].filter(Boolean).join(' '),
  });

  return items;
}
