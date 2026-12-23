/**
 * Первый абзац карточки места, у которого нет описания, — из фактов карточки.
 *
 * У места без текста раздел «О месте» начинался словами «Описание этого места
 * было написано не по источникам — мы его убрали»: правда о карточке, но не
 * ответ о месте. Теперь первым стоит, что это, где и что рядом, а строка об
 * убранном описании — в конце раздела (components/places/PlaceWithdrawnNote).
 *
 * Ничего не сочиняется: «где» — первое предложение composeAccessText, тип —
 * словарь типов, высота — профиль места, соседи — блок «Рядом» с теми же
 * километрами. Факта нет — нет и слов о нём (§4.0).
 *
 * По угаданной координате и заглушке соседи не называются, а «где» остаётся
 * отдельным абзацем, как было, рядом с пояснением об источнике координаты:
 * первый абзац цитируют без соседних строк (то же правило, что у place-faq).
 */
import { nearbyDistance } from '@/lib/seo/place-meta';

const NEARBY_IN_LEAD = 3;

export interface PlaceFactLeadInput {
  name: string;
  /** Подпись типа строчными; «место» — тип не записан. */
  typeLabel: string;
  altitudeM: number | null;
  /** Координата угадана или заглушка. */
  coordGuessed: boolean;
  nearby: ReadonlyArray<{ name: string; distanceKm: number }>;
  /** Предложения composeAccessText; первое — где место. */
  access: readonly string[];
}

/** Тип уже назван в имени отдельным словом: «Озеро Икар», «Мутновский вулкан». */
function nameSaysType(name: string, label: string): boolean {
  const words = (s: string) => ` ${s.toLocaleLowerCase('ru-RU').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  return words(name).includes(words(label));
}

export function placeFactLead(p: PlaceFactLeadInput): { lead: string; access: string[] } {
  // «Озеро Икар — озеро на Камчатке» ничего не добавляет: тип уже в имени.
  const what = nameSaysType(p.name, p.typeLabel) ? '' : `${p.typeLabel} на Камчатке`;
  const head = `${p.name} — `;
  const where = p.access[0]?.startsWith(head) ? p.access[0].slice(head.length) : null;
  const joined = !p.coordGuessed && where !== null;

  const out: string[] = [];
  if (joined) out.push(`${head}${what ? `${what}, ` : ''}${where}`);
  else if (what) out.push(`${head}${what}.`);
  if (p.altitudeM != null && p.altitudeM > 0) out.push(`Высота — ${p.altitudeM.toLocaleString('ru-RU')} м.`);
  const near = p.coordGuessed ? [] : p.nearby.filter((n) => Number.isFinite(n.distanceKm)).slice(0, NEARBY_IN_LEAD);
  if (near.length > 0) out.push(`Рядом: ${near.map((n) => `${n.name.trim()} — ${nearbyDistance(n.distanceKm)}`).join(', ')}.`);
  return { lead: out.join(' '), access: joined ? p.access.slice(1) : [...p.access] };
}
