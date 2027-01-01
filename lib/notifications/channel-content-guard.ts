/**
 * Ворота перед публикацией постов, написанных моделью (слепой тест 01.01.2027).
 * Служебные реплики модели и начальные разделители снимаются. Личный опыт,
 * которого у модели нет, отклоняет пост целиком: вырезание предложения могло бы
 * унести предупреждение о безопасности. Тексты администратора и операторов
 * через эти ворота не идут.
 */
import { stripTags } from '@/lib/html/text';

export const GENERATED_CHANNEL_POST_TYPES: ReadonlySet<string> = new Set([
  'sezon', 'friend', 'kuzmich_tip', 'travel_news', 'safety', 'ai_news',
]);

const SEPARATOR = /^(?:[-—–_*=~](?:\s*[-—–_*=~]){1,}|[—–]|<hr\s*\/?>|[,.])?$/iu;
const FENCE = /^\x60{3}\s*(?:html|markdown|md|text)?\s*$/iu;

/** «Вот, держи.» отдельной репликой; «Держите дистанцию» сюда не попадает. */
const HERE_YOU_GO = /^вот\s*,?\s*(?:держи(?:те)?|возьми(?:те)?\s+(?:пост|текст))\s*(?:[.!,:;—–-]+\s*|$)/iu;

function visible(s: string): string {
  return stripTags(s).replace(/^\*+|\*+$/g, '').trim();
}

/** Реплика модели о том, как она написала пост. */
function isMetaSentence(sentence: string): boolean {
  const s = visible(sentence);
  if (!s) return false;
  if (/^вот\s*,?\s*(?:держи(?:те)?|возьми(?:те)?\s+(?:пост|текст))\s*[.!,:;—–-]*$/iu.test(s)) return true;
  const selfRemark = /^(?:(?:я\s+)?(?:сам|сама)\s+бы\s+(?:так\s+)?(?:и\s+)?|я\s+бы\s+(?:так\s+(?:и\s+)?|и\s+)|(?:я\s+)?(?:так\s+бы|бы\s+так)\s+(?:и\s+)?|так\s+(?:я\s+)?(?:бы\s+)?(?:и\s+)?)(?:объяснил|рассказал|написал)(?:а)?(?![\p{L}])([^,.!?;:]*?)[.!…]*$/iu.exec(s);
  if (selfRemark) {
    const tail = selfRemark[1].trim();
    // Только короткая реплика о самом тексте: «Сам бы так и объяснил знакомому на берегу».
    if (!tail || /^(?:(?:это|этот\s+пост|этот\s+текст|свой\s+совет)\s+)?(?:знакомому|знакомой|другу|подруге|соседу|туристу|читателю)(?:\s+(?:на|у|за|в)\s+\p{L}+)?$/iu.test(tail)
      || /^(?:это|этот\s+пост|этот\s+текст|на\s+берегу)$/iu.test(tail)) return true;
    return false;
  }
  if (/^(?:конечно|разумеется|хорошо|отлично|окей|ок)[\s,!.—-]+(?=вот|ниже|держ)/iu.test(s) && isMetaSentence(s.replace(/^(?:конечно|разумеется|хорошо|отлично|окей|ок)[\s,!.—-]+/iu, ''))) return true;
  if (/^(?:вот\s+(?:и\s+)?(?:(?:ваш|твой|готовый|сам|новый|итоговый)\s+)*(?:текст(?:\s+поста)?|пост|вариант(?:\s+поста)?)(?:\s+(?:для\s+)?(?:поста|канала|публикации|телеграм\p{L}*|telegram|max|макс))?|(?:готовый\s+)?(?:текст(?:\s+(?:для\s+)?поста)?|пост\s+для\s+(?:канала|публикации)))\s*[:.!]?\s*$/iu.test(s)) {
    // Одиночное «Текст» без пояснения не считаем, «Текст поста:» считаем.
    return !/^текст\s*[:.!]?$/iu.test(s);
  }
  if (/^ниже\s+(?:(?:готовый|ваш|твой)\s+)?(?:текст|пост)(?:\s+(?:для\s+)?(?:поста|канала|публикации))?\s*[:.!]?\s*$/iu.test(s)) return true;
  return false;
}

/** Строка целиком состоит из служебных реплик; если в ней есть текст поста, строку целиком не снимаем. */
function isMetaLine(line: string): boolean {
  const s = visible(line);
  if (!s) return false;
  if (isMetaSentence(s)) return true;
  const parts = s.split(/(?<=[.!?…])\s+/u).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 && parts.every((x) => isMetaSentence(x));
}

/** Снять начальные служебные реплики; остальной текст остаётся без изменений. */
function stripLeading(input: string): { text: string; changed: boolean } {
  let text = input;
  let changed = false;

  for (let guard = 0; guard < 30; guard++) {
    const trimmed = text.replace(/^\s+/u, '');
    const nl = trimmed.indexOf('\n');
    const line = nl === -1 ? trimmed : trimmed.slice(0, nl);
    const rest = nl === -1 ? '' : trimmed.slice(nl + 1);
    const plain = visible(line);

    if (!plain || SEPARATOR.test(plain) || FENCE.test(plain)) {
      text = rest;
      changed = true;
      continue;
    }

    if (isMetaLine(line)) {
      text = rest;
      changed = true;
      continue;
    }

    // Несколько служебных фраз в одной строке, возможно вместе с началом поста:
    // «Вот, держи. Сам бы так и объяснил знакомому на берегу. У реки…»
    // Снимаем только строку без HTML либо целиком обёрнутую одним тегом.
    const wrapped = line.match(/^\s*<(b|i|strong|em|u)>([\s\S]*)<\/(b|i|strong|em|u)>\s*$/iu);
    const inner = wrapped && wrapped[1].toLowerCase() === wrapped[3].toLowerCase() ? wrapped[2] : line;
    // Служебная фраза в той же строке, что и разметка поста:
    // «<b>Вот, держи.</b> <b>Заголовок</b>» или «Вот, держи. <b>Заголовок</b>».
    let prefixLength = 0;
    const tagged = line.match(/^<(b|i|strong|em|u)>([^<]*)<\/\1>\s*/iu);
    if (tagged && isMetaLine(tagged[2])) {
      prefixLength = tagged[0].length;
    } else if (/<[^>]+>/u.test(line) && !line.startsWith('<')) {
      const beforeTag = line.slice(0, line.indexOf('<'));
      if (isMetaLine(beforeTag)) prefixLength = beforeTag.length;
    }
    if (prefixLength > 0) {
      const remainder = line.slice(prefixLength);
      changed = true;
      if (!remainder.trim()) {
        text = rest;
        continue;
      }
      text = remainder + (nl === -1 ? '' : '\n' + rest);
      continue;
    }
    if (/<[^>]+>/u.test(inner)) break;

    let left = inner.replace(/^\s+/u, '');
    let removed = false;
    for (;;) {
      const intro = left.match(HERE_YOU_GO);
      if (intro && intro[0].length > 0) {
        left = left.slice(intro[0].length);
        removed = true;
        continue;
      }
      const sentence = left.match(/^([\s\S]*?[.!?]+(?:\s+|$))/u);
      const first = sentence ? sentence[1] : left;
      if (first && isMetaSentence(first)) {
        left = left.slice(first.length);
        removed = true;
        continue;
      }
      const colon = left.match(/^([^:\n]{1,80}:\s*)/u);
      if (colon && isMetaSentence(colon[1])) {
        left = left.slice(colon[1].length);
        removed = true;
        continue;
      }
      break;
    }
    if (!removed) break;
    changed = true;
    if (!left.trim()) {
      text = rest;
      continue;
    }
    const rebuilt = wrapped ? '<' + wrapped[1] + '>' + left + '</' + wrapped[3] + '>' : left;
    text = rebuilt + (nl === -1 ? '' : '\n' + rest);
    // Продолжение могло начаться с новой служебной фразы только в отдельной строке.
    break;
  }
  return { text: changed ? text.replace(/^\s+/u, '') : input, changed };
}

const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
const W = '[\\p{L}\\p{N}-]+';

function phrase(p: string): RegExp {
  return new RegExp(START + '(?:' + p + ')' + END, 'iu');
}

/** Глаголы прошедшего времени о действиях рассказчика. */
const PAST = '(?:был|была|бывал|бывала|ходил|ходила|ездил|ездила|поехал|поехала|уехал|уехала|заехал|заехала|'
  + 'вышел|вышла|пошел|пошла|пришел|пришла|ушел|ушла|зашел|зашла|перешел|перешла|шел|шла|'
  + 'поднялся|поднялась|поднимался|поднималась|спустился|спустилась|видел|видела|увидел|увидела|'
  + 'встретил|встретила|встречал|встречала|поймал|поймала|ловил|ловила|рыбачил|рыбачила|'
  + 'ночевал|ночевала|замерз|замерзла|промок|промокла|промочил|попал|попала|попадал|попадала|'
  + 'забыл|забыла|забывал|забывала|взял|взяла|брал|брала|надел|надела|одел|оделся|'
  + 'жил|жила|прожил|прожила|родился|родилась|вырос|выросла|почувствовал|почувствовала|'
  + 'попробовал|попробовала|пробовал|пробовала|плавал|плавала|купался|купалась|'
  + 'заблудился|заблудилась|потерялся|потерялась|вернулся|вернулась|сидел|сидела|'
  + 'стоял|стояла|стоял|наблюдал|наблюдала|заметил|заметила|слышал|слышала|'
  + 'искупался|ошибся|ошиблась|убедился|убедилась|проверил|проверила|'
  + 'работал|работала|работал|водил|водила|пережил|пережила|чуть)';

/** Между «сам» и глаголом стоят только наречия, а не другое подлежащее («сама река была…»). */
const SELF_ADVERB = '(?:однажды|как-то|раньше|недавно|вчера|тогда|там|тут|здесь|уже|тоже|также|не|много|часто|так|лично|впервые|летом|зимой|давно|ещё|еще|когда-то)';

const PERSONAL: RegExp[] = [
  // «Я так тридцать лет хожу и цел», «Я живу здесь 20 лет»
  phrase('я\\s+(?:так\\s+|уже\\s+|здесь\\s+)?(?:(?:хожу|живу|работаю|вожу|рыбачу|езжу|поднимаюсь)\\s+)?(?:\\d+|один|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять|двадцать|тридцать|сорок|пятьдесят|много|многие|несколько|десятки|целую)\\s+(?:лет|года|год|сезонов|сезона|десятилетий)'),
  phrase('я\\s+(?:так\\s+|уже\\s+)?(?:\\d+|десять|двадцать|тридцать|сорок|пятьдесят|много|многие|десятки)\\s+(?:лет|года|сезонов)\\s+(?:я\\s+)?(?:уже\\s+)?(?:хожу|живу|работаю|вожу|рыбачу|езжу|поднимаюсь)'),
  // «сам однажды вышел», «однажды я поехал», «я вчера видел»
  phrase('(?:я\\s+(?:так\\s+)?сам|я\\s+(?:так\\s+)?сама|как\\s+сам|как\\s+сама|сам\\s+однажды|сама\\s+однажды|однажды\\s+сам|однажды\\s+сама)\\s+(?:' + SELF_ADVERB + '\\s+){0,3}?' + PAST),
  new RegExp('^(?:сам|сама)\\s+(?:' + SELF_ADVERB + '\\s+){0,3}?' + PAST + END, 'iu'),
  phrase('однажды\\s+(?:' + W + '\\s+){0,2}?я'),
  phrase('однажды\\s+я'),
  phrase('я\\s+(?:' + W + '\\s+){0,4}?' + PAST),
  // «вспоминаю, как…», «помню, как…»
  /(?:^|[^\p{L}])(?:вспоминаю|вспомнил[аи]?|помню,?\s+как)(?![\p{L}])/iu,
  phrase('(?:в|на)\\s+(?:моей|моем)\\s+(?:памяти|веку|опыте|практике)'),
  phrase('(?:по|из)\\s+(?:своему|своего|моему|моего|личному|личного|собственному|собственного)\\s+(?:личному\\s+|собственному\\s+)?опыт(?:у|а)'),
  phrase('проверено\\s+(?:на\\s+(?:себе|собственн\\p{L}*|сво\\p{L}*)|лично|мной)'),
  phrase('(?:на\\s+)?(?:собственн\\p{L}*|сво\\p{L}*)\\s+(?:шкуре|опыте)'),
  phrase('(?:я\\s+)?(?:хорошо\\s+)?знаю\\s+(?:это\\s+)?по\\s+себе'),
  phrase('(?:со\\s+мной|у\\s+меня)\\s+(?:однажды|как-то|случалось|случилось|было|был|была)'),
  phrase('мне\\s+(?:довелось|доводилось|случалось|пришлось|приходилось|запомнилось|запомнился|запомнилась)'),
  // «Я всегда беру с собой запасную сухую рубаху»
  phrase('я\\s+(?:так\\s+)?(?:всегда|обычно|каждый\\s+раз|постоянно)\\s+(?:' + W + '\\s+){0,2}?(?:беру|ношу|надеваю|кладу|хожу|еду|езжу|делаю|делаю|сплю|держу|кладу|встаю|выхожу|поступаю|рыбачу|готовлю)'),
  phrase('я\\s+(?:вырос|выросла|родился|родилась|живу)'),
  phrase('я\\s+(?:в\\s+детстве|когда-то|как-то)'),
  phrase('когда\\s+я\\s+(?:был|была|ходил|ходила|ездил|ездила|жил|жила|впервые)'),
];

export function inventedExperienceIssue(input: string): string | null {
  if (typeof input !== 'string' || !input) return null;
  const text = stripTags(input, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/ё/g, 'е')
    .replace(/Ё/g, 'Е')
    .replace(/[ \t]+/g, ' ');
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/u);
  for (const sentence of sentences) {
    if (PERSONAL.some((rx) => rx.test(sentence))) {
      return 'личный опыт от первого лица в тексте модели: ' + sentence.trim().slice(0, 120);
    }
  }
  return null;
}

export interface ChannelContentGuardResult {
  text: string;
  removed: string[];
  issue: string | null;
}

export function guardGeneratedChannelPost(input: string): ChannelContentGuardResult {
  if (typeof input !== 'string' || !input) return { text: input, removed: [], issue: null };
  const stripped = stripLeading(input);
  let text = stripped.text;
  const removed: string[] = [];
  if (stripped.changed) {
    removed.push(input.slice(0, Math.max(0, input.length - text.length)).trim());
    // Модель могла обернуть весь пост в markdown; закрывающую ограду тоже снимаем.
    if (/^\s*\x60{3}/u.test(input) && /\n\s*\x60{3}\s*$/u.test(text)) {
      text = text.replace(/\n\s*\x60{3}\s*$/u, '').trimEnd();
    }
  }

  // Служебные реплики модели в конце поста.
  for (let i = 0; i < 10; i++) {
    const lines = text.split('\n');
    let k = lines.length - 1;
    while (k >= 0 && !lines[k].trim()) k--;
    if (k < 0 || !isMetaLine(lines[k])) break;
    removed.push(visible(lines[k]));
    text = lines.slice(0, k).join('\n').trimEnd();
  }

  if (stripped.changed && !stripTags(text).trim()) {
    return { text, removed, issue: 'после снятия служебных строк не осталось текста поста' };
  }
  return { text, removed, issue: inventedExperienceIssue(text) };
}

/** Для публикаторов: записать снятое в журнал и вернуть результат ворот. */
export function checkGeneratedChannelPost(input: string, where: string): ChannelContentGuardResult {
  const r = guardGeneratedChannelPost(input);
  if (r.removed.length > 0) {
    console.error('[' + where + '] сняты служебные строки модели перед публикацией: ' + JSON.stringify(r.removed));
  }
  return r;
}
