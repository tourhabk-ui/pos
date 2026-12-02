/**
 * Фото Кузьмичу: что видно на снимке — и ничего сверх этого (11.10).
 *
 * Повод — снимок Трёх Братьев от владельца. Кузьмич узнал место верно, но
 * дописал две неправды:
 *   - «на горизонте — Авачинский и Корякский вулканы»: на снимке за водой
 *     низкие сопки противоположного берега, вулкана в кадре нет вовсе, а в
 *     той стороне — Вилючинский; Авачинский и Корякский у снимавшего за спиной;
 *   - «их видно почти с любой точки набережной»: Три Брата стоят на входе в
 *     Авачинскую бухту, с набережной их не видно.
 *
 * Механизм тот же, что с числами в заявках (lib/leads/intent-grounding):
 * место, где нельзя сказать «не знаю», заполняется враньём (§4.0). Снимок
 * смотрит модель зрения с заданием «опиши, определяй вулканы», а отвечает
 * другая модель, которая снимка не видит — только строку описания — и
 * достраивает её «известным» о Петропавловске. Направления съёмки не знает ни
 * та, ни другая: точки съёмки и компаса им никто не даёт.
 *
 * Отсюда три правила, одно на все каналы (сайт, Telegram, MAX, WhatsApp —
 * до 11.10 у каждого был свой промпт):
 *   1. Зрение описывает только видимое и называет вершину на горизонте лишь
 *      по отчётливому узнаваемому силуэту, иначе «сопки на горизонте».
 *   2. Узнанное место сверяется с базой (placeInfoForKuzmich — тот же ответ,
 *      что у инструмента get_place_info), и факты о нём модель чата получает
 *      из базы, а не из памяти.
 *   3. Модели чата сказано прямо: о снимке — только описание и факты базы;
 *      что видно в той стороне, откуда снято и откуда место видно — не
 *      проверено, и этого она не пишет.
 */

import { callVision } from '@/lib/ai/providers';
import { placeInfoForKuzmich } from '@/lib/kuzmich/place-info-tool';
import { takeVisionSlot, type VisionSender } from '@/lib/ai/vision-daily-cap';
import { stripImageMetadata } from '@/lib/images/strip-metadata';

export const KUZMICH_PHOTO_PROMPT = [
  'Опиши снимок для гида по Камчатке. Ответ — строго две строки:',
  'Место: <название, если место уверенно узнаётся по характерным признакам; иначе «не узнал»>',
  'Видно: <1–2 предложения о том, что действительно видно в кадре>',
  '',
  'Правила:',
  '- Только то, что видно в кадре. Не пиши, откуда снято, что за кадром или «в той стороне», откуда это место видно, легенды и историю.',
  '- Гору или вулкан на горизонте называй, только если его силуэт отчётливо виден и узнаётся. Иначе пиши «сопки на горизонте» или «горы в дымке».',
  '- Не уверен — так и пиши («похоже на …»), не угадывай.',
].join('\n');

/**
 * Правило для модели чата — рядом с описанием снимка, в каждом канале.
 * Описание пишет зрение, а модель чата снимка не видит: всё, что она
 * добавит о кадре, будет догадкой.
 */
export const PHOTO_ANSWER_RULE = 'О снимке говори только то, что есть в этом описании и в фактах из базы. '
  + 'Не добавляй, что ещё видно в кадре, что находится в той стороне, откуда снято и откуда это место видно: '
  + 'точки и направления съёмки никто не знает. Спросят — так и скажи и предложи назвать, откуда снимали.';

export interface PhotoReading {
  /** Что видно на снимке — словами зрения. */
  seen: string;
  /** Место, которое зрение уверенно узнало; null — не узнало или не уверено. */
  place: string | null;
}

const NOT_RECOGNIZED = /^(не\s+узнал|не\s+узнано|неизвестно|нет|—|-)\.?$/iu;

/**
 * Разбор ответа зрения. Формат не соблюдён — весь текст считается описанием,
 * места нет: лучше не сверить с базой, чем сверить чужое.
 */
export function parsePhotoReading(text: string): PhotoReading {
  const t = text.trim();
  const placeLine = t.match(/^\s*Место:\s*(.+)$/imu)?.[1]?.trim() ?? null;
  const seenPart = t.match(/^\s*Видно:\s*([\s\S]+)$/imu)?.[1]?.trim() ?? null;
  if (placeLine === null && seenPart === null) return { seen: t, place: null };

  let place: string | null = placeLine ? placeLine.replace(/[«»"]/g, '').trim() : null;
  // «похоже на …» — не узнал уверенно: в описании остаётся, с базой не сверяется.
  const doubtful = place !== null && /^похоже/iu.test(place);
  if (place !== null && (NOT_RECOGNIZED.test(place) || doubtful)) place = null;

  const seen = [doubtful && placeLine ? `Место: ${placeLine}.` : '', seenPart ?? ''].filter(Boolean).join(' ').trim();
  return { seen: seen || t, place };
}

/**
 * Варианты названия для сверки с базой: целиком, затем без пояснения в
 * скобках, после запятой, тире или «в …» («Скалы Три Брата в Авачинской
 * бухте» → «Скалы Три Брата»). Не морфология и не нечёткий поиск: каждый
 * вариант — тот же запрос «все слова в названии», только короче. Варианты
 * короче двух букв и повторы отбрасываются.
 */
export function placeQueryCandidates(place: string): string[] {
  const full = place.trim();
  const cuts = [
    full.split('(')[0],
    full.split(',')[0],
    full.split(/\s[—–-]\s/u)[0],
    full.split(/\s(?:в|на|у|около|возле)\s/iu)[0],
  ].map((x) => x.trim());
  const out: string[] = [];
  for (const c of [full, ...cuts]) {
    if (c.length >= 2 && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Что известно о месте по базе: нашлось, нет в базе, база не ответила. */
export type PlaceFacts =
  | { kind: 'found'; text: string }
  | { kind: 'absent' }
  | { kind: 'failed' };

/**
 * Текст снимка для модели чата: что видно, факты узнанного места из базы и
 * правило. Его и кладут в «[Фото: …]» все каналы.
 */
export function photoForModel(reading: PhotoReading, facts: PlaceFacts | null): string {
  const parts = [`Видно на снимке (описание модели зрения): ${reading.seen}`];
  if (reading.place) {
    const head = `Место по снимку: ${reading.place}.`;
    if (facts?.kind === 'found') parts.push(`${head} Факты о нём из базы Ведара:\n${facts.text}`);
    else if (facts?.kind === 'failed') parts.push(`${head} Факты о нём из базы сейчас не прочитались — сверх описания снимка о месте ничего не утверждай.`);
    else parts.push(`${head} По этому названию в базе Ведара место не нашлось — это не значит, что его там нет: назовёт человек место иначе или подтвердит его — проверь инструментом места (get_place_info), а не повторяй «нет в базе».`);
  }
  parts.push(PHOTO_ANSWER_RULE);
  return parts.join('\n\n');
}

/**
 * Снимок НЕ рассмотрен: суточный потолок распознавания исчерпан
 * (lib/ai/vision-daily-cap). Текст идёт модели чата на место описания снимка —
 * чтобы Кузьмич сказал об этом человеку, а не отвечал так, будто видел кадр.
 */
export const PHOTO_NOT_SEEN_LIMIT_NOTE =
  'Снимок НЕ рассмотрен: на сегодня распознавание снимков исчерпано. '
  + 'Скажи человеку об этом прямо и попроси описать словами, что на снимке, или прислать его завтра. '
  + 'О содержимом снимка ничего не утверждай: ты его не видел.';

/**
 * Посмотреть фото и приготовить его для модели чата. null — зрение не
 * ответило (причина — в следе callVisionDetailed).
 *
 * `sender` — кто прислал снимок, с родом (`user:<id>`, `max:<id>`, `wa:<id>`,
 * `ip:<адрес>`): по нему считается суточный потолок распознавания. Потолок
 * исчерпан — зрение не зовётся, возвращается PHOTO_NOT_SEEN_LIMIT_NOTE.
 *
 * Снимок, с которого нечем снять место съёмки (HEIC, битый файл), в модель
 * не уйдёт — callVision откажет ему до любой платной ступени. Здесь он
 * отсекается раньше потолка: место под снимок, который никто не увидит, не
 * тратится. Исход прежний — null.
 */
export async function describeKuzmichPhoto(imageBase64: string, mimeType: string, sender: VisionSender): Promise<string | null> {
  const readable = stripImageMetadata(imageBase64);
  if (!readable.ok) {
    console.error(`[kuzmich/photo] снимок не рассмотрен: ${readable.reason}`);
    return null;
  }
  const slot = takeVisionSlot(sender);
  if (slot !== 'ok') {
    console.error(`[kuzmich/photo] снимок не рассмотрен: суточный потолок распознавания исчерпан (${slot})`);
    return PHOTO_NOT_SEEN_LIMIT_NOTE;
  }
  const raw = await callVision(imageBase64, mimeType, KUZMICH_PHOTO_PROMPT);
  if (!raw?.trim()) return null;
  const reading = parsePhotoReading(raw);
  if (!reading.place) return photoForModel(reading, null);
  let facts: PlaceFacts;
  try {
    let text: string | null = null;
    // Зрение пишет место с пояснением («Три Брата (Авачинская бухта)»), а
    // поиск по базе требует ВСЕ слова запроса в названии — и «Скалы Три Брата»
    // не находились (скрин владельца 11.10: «в базе нет», хотя место есть).
    // Пробуем по убыванию длины; каждое сравнение — тем же правилом базы.
    for (const name of placeQueryCandidates(reading.place)) {
      text = await placeInfoForKuzmich(name, { pageLinks: true });
      if (text) break;
    }
    facts = text ? { kind: 'found', text } : { kind: 'absent' };
  } catch (err) {
    // Отказ базы — не «места нет» (§4.0): модели так и сказано, причина — в логе.
    console.error('[kuzmich/photo] факты места не прочитаны', (err as { code?: string } | null)?.code ?? '', err instanceof Error ? err.message : err);
    facts = { kind: 'failed' };
  }
  return photoForModel(reading, facts);
}
