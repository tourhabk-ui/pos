/**
 * Выбор модели БЕЗ привязки к конкретному id. Провайдер меняет линейку —
 * `pickBestModel` сам выбирает сильнейшую ОБЩУЮ модель из того, что реально
 * отдаёт /v1/models. Ничего не хардкодим: ни `deepseek-chat`, ни `qwen-max`.
 *
 * Чистая функция — под тестом. Правила выбора:
 *  1. Отсекаем неподходящие классы: reasoner/thinking (ломают JSON-вывод ревью
 *     тегами <think>), мультимодальные (vl/vision/audio/omni), служебные
 *     (embed/rerank/ocr/math/tts/image/moderation/guard/asr).
 *  2. Ранжируем: тир (max>pro>plus/chat>turbo/flash) × версия × бонус за
 *     «скользящий» алиас (…-latest / *chat) — алиас безопаснее закреплённого
 *     снапшота, провайдер сам держит его новейшим.
 *  3. Годы (2024/2025…) в версиях игнорируем, чтобы датированный снапшот не
 *     перебил алиас.
 */

// Классы, непригодные для решателя (код-ревью + JSON-извлечение).
const EXCLUDE = /(reasoner|thinking|[-_]r1(\b|$)|vl(\b|[-_])|vision|audio|omni|voice|embed|rerank|ocr|\bmath\b|tts|image|whisper|moderation|guard|realtime|asr|coder)/i;

function tierWeight(id: string): number {
  const s = id.toLowerCase();
  if (/(^|[-_])max(\b|[-_]|$)/.test(s)) return 5;
  if (/(^|[-_])pro(\b|[-_]|$)/.test(s)) return 4;
  if (/(^|[-_])plus(\b|[-_]|$)/.test(s)) return 3;
  if (/chat/.test(s)) return 3;                 // deepseek-chat — флагман general
  if (/(turbo|flash)/.test(s)) return 2;
  return 1;
}

/**
 * Дата-снапшот в хвосте id: `-2025-09-23`, `-20250923`, `-2025-09`.
 *
 * Вырезается ЦЕЛИКОМ до разбора версии. Прежде отсекался только год
 * (числа ≥ 100), и это выглядело достаточным — пока проба 165 не сняла
 * реальный список из 162 моделей DashScope. Там `qwen3-max-2025-09-23`
 * дал числа 3, 9 и 23: год отфильтровался, месяц и день — нет, и версией
 * стало ЧИСЛО МЕСЯЦА. Двадцать три больше, чем 3.8 у `qwen3.8-max`, и
 * годовалый снапшот побеждал флагман.
 *
 * Цена ошибки — не academic: этим же резолвером выбирается модель для
 * решателя эволюции и для ПУБЛИЧНЫХ текстов. В шапке providers.ts уже
 * описан прошлый случай той же болезни («быстрая мелкая модель выигрывала
 * гонку, и публичные тексты писала она»). Это второй, другой механизм.
 *
 * Вырезаем только явные формы даты с ведущим 20xx — чтобы не задеть
 * настоящие номера версий вроде `qwen3.5-397b-a17b`.
 */
const DATE_SNAPSHOT = /[-_]20\d{2}(?:[-_]\d{1,2}){0,2}(?![\d.])|[-_]20\d{2}[01]\d[0-3]\d(?![\d.])/g;

/** Максимальная «версия» из id, игнорируя дату-снапшот и годы. */
function versionScore(id: string): number {
  const nums = (id.replace(DATE_SNAPSHOT, '').match(/\d+(?:\.\d+)?/g) ?? [])
    .map(Number)
    .filter((n) => n > 0 && n < 100);
  return nums.length ? Math.max(...nums) : 0;
}

/** Скользящий алиас предпочтительнее закреплённого снапшота. */
function aliasBonus(id: string): number {
  return /(^|[-_])latest(\b|[-_]|$)|chat$/i.test(id) ? 1 : 0;
}

export function scoreModel(id: string): number {
  return tierWeight(id) * 1000 + versionScore(id) * 10 + aliasBonus(id) * 300;
}

/**
 * Лучшая общая модель из списка id, либо null если подходящих нет.
 * Детерминированно: при равенстве баллов — лексикографически меньший id.
 */
export function pickBestModel(ids: readonly string[]): string | null {
  const cand = ids.filter((id) => typeof id === 'string' && id.length > 0 && !EXCLUDE.test(id));
  if (cand.length === 0) return null;
  return cand
    .map((id) => ({ id, score: scoreModel(id) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0].id;
}

export interface ClassifiedModel {
  id: string;
  eligible: boolean;
  /** Почему модель НЕ может участвовать в эволюции (null — если может). */
  reason: string | null;
  score: number;
}

/** Человекочитаемая причина, почему id отсеян (для админ-дашборда). */
function excludeReason(id: string): string {
  const s = id.toLowerCase();
  if (/(reasoner|thinking|[-_]r1(\b|$))/.test(s)) return 'reasoning-модель — <think>-теги ломают JSON-вывод';
  if (/(vl(\b|[-_])|vision|audio|omni|voice|image|whisper|asr|tts|realtime)/.test(s)) return 'мультимодальная — не для текстового решателя';
  if (/(embed|rerank)/.test(s)) return 'эмбеддинги/реранк — не генерация';
  if (/ocr/.test(s)) return 'OCR — узкая задача';
  if (/(\bmath\b|guard|moderation)/.test(s)) return 'узкоспециальная';
  if (/coder/.test(s)) return 'coder-специализация — держим общий решатель';
  return 'непригодна для решателя';
}

/** Классификация одной модели: может ли участвовать в эволюции и почему. */
export function classifyModel(id: string): ClassifiedModel {
  if (typeof id !== 'string' || id.length === 0) return { id: String(id), eligible: false, reason: 'пустой id', score: 0 };
  if (EXCLUDE.test(id)) return { id, eligible: false, reason: excludeReason(id), score: 0 };
  return { id, eligible: true, reason: null, score: scoreModel(id) };
}

/** Классифицировать список и отсортировать: годные по убыванию силы, затем отсеянные. */
export function classifyModels(ids: readonly string[]): ClassifiedModel[] {
  return ids
    .map(classifyModel)
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.score - a.score || a.id.localeCompare(b.id);
    });
}

// ── Флагманы (Claude / GPT / Gemini) ────────────────────────────────────────
// У флагманов имена НЕ как у DeepSeek/Qwen: тир кодируется словом (opus/sonnet/
// haiku), а версия — «major-minor» (claude-opus-4-5 = 4.5, claude-opus-5 = 5.0),
// плюс дата-снапшот в хвосте (…-20260701). Наивный versionScore это путает
// (взял бы max числа и уравнял 4-5 с 5). Отдельная лестница + разбор версии,
// чтобы авто-выбор флагмана НЕ откатывался на модель слабее пина.

// Служебные/узкие классы флагманских линеек, непригодные для решателя.
const FLAGSHIP_EXCLUDE = /(embed|rerank|ocr|tts|image|whisper|moderation|guard|realtime|asr|audio|voice|vision)/i;

/** Тир флагмана: opus>gpt-pro>sonnet>…>haiku/mini. */
function flagshipTier(id: string): number {
  const s = id.toLowerCase();
  if (/opus/.test(s)) return 6;
  if (/(^|[-_/])(pro|max|ultra)(\b|[-_]|$)/.test(s)) return 5; // gpt-5-pro, gemini-ultra
  if (/sonnet/.test(s)) return 4;
  if (/(mini|nano|flash|lite|haiku|small|tiny)/.test(s)) return 2;
  // «air» — облегчённая линейка z.ai (glm-4.6-air и подобные). Отдельным
  // правилом, а не словом в списке выше: подстрока «air» встречается внутри
  // обычных имён (airoboros), и слитая проверка понизила бы полноценную
  // модель. Здесь она отделена дефисом/подчёркиванием с обеих сторон.
  if (/[-_/]air(\b|[-_]|$)/.test(s)) return 2;
  return 3;
}

/**
 * Версия флагмана как major.minor сразу после имени линейки:
 *   claude-opus-5 → 5.0 · claude-opus-4-5 → 4.5 · gpt-5 → 5.0 · glm-4.6 → 4.6.
 * Дата-снапшот (…-20260701) игнорируется: минор берём только 1-2 цифры,
 * за которыми НЕ идёт ещё цифра (иначе это дата/большой номер).
 */
export function flagshipVersion(id: string): number {
  const m = id.toLowerCase().match(
    /(?:opus|sonnet|haiku|gpt|grok|gemini|mistral|llama|glm)[-_ ]?(\d+)(?:[-_.](\d{1,2})(?!\d))?/,
  );
  if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 10 : 0);
  return versionScore(id);
}

/**
 * Сильнейший флагман из списка id (напр. из Anthropic /v1/models), либо null.
 * `family` — необязательный префикс-фильтр (напр. 'anthropic/' для каталога
 * OpenRouter). Детерминированно; при равенстве — лексикографически меньший id.
 */
export function pickBestFlagship(ids: readonly string[], family = ''): string | null {
  const cand = ids.filter(
    (id) =>
      typeof id === 'string' &&
      id.length > 0 &&
      (family ? id.startsWith(family) : true) &&
      !FLAGSHIP_EXCLUDE.test(id),
  );
  if (cand.length === 0) return null;
  return cand
    .map((id) => ({
      id,
      score: flagshipTier(id) * 1000 + flagshipVersion(id) * 10 + aliasBonus(id) * 300,
    }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0].id;
}

// ── Grok (xAI) — второй флагман решателя эволюции ───────────────────────────
// Владелец 26.12: «почему нет grok 4.7?» → «да» на карточку Grok и участие в
// решателе после Claude. Каталог OpenRouter отдаёт линейку x-ai/grok-* вместе
// с режимами (:batch), скользящим алиасом (~x-ai/grok-latest) и узкими
// вариантами (multi-agent, imagine). Версия через точку — десятичная дробь:
// grok-4.20 = 4.2, то есть СТАРШЕ 4.3…4.7 (та же поправка, что westVersion в
// west-probe.ts). Общий flagshipVersion делит двузначный минор на десять и
// дал бы 4.20 → 6.0, поэтому у Grok свой разбор версии.

/** Узкие/облегчённые варианты линейки Grok, непригодные второму флагману. */
const GROK_EXCLUDE: Array<[RegExp, string]> = [
  [/(vision|image|imagine)/i, 'мультимодальная (vision/image/imagine) — не для текстового решателя'],
  [/multi[-_]?agent/i, 'multi-agent — отдельный режим, не текстовый решатель'],
  [/(^|[-_/.])(mini|fast|lite|nano)(\b|[-_.]|$)/i, 'облегчённая линейка (mini/fast) — не флагман'],
  [/(code|build)/i, 'coder/build-специализация — держим общий решатель'],
  [/(embed|tts|audio|voice|realtime|guard|moderation)/i, 'служебная модель — не генерация текста'],
];

function grokBareName(id: string): string {
  return id.toLowerCase().replace(/^~/, '').replace(/^x-ai\//, '');
}

/** Причина, по которой id Grok не может быть вторым флагманом, либо null. */
export function grokExcludeReason(id: string): string | null {
  if (typeof id !== 'string' || id.trim().length === 0) return 'пустой id';
  const s = id.trim();
  if (s.startsWith('~')) return 'скользящий алиас (~…) — указывает на модель, а не модель сама по себе';
  if (s.includes(':')) return 'режим OpenRouter через двоеточие (:batch и т. п.) — не отдельная модель';
  const bare = grokBareName(s);
  if (!/^grok/.test(bare)) return 'не из линейки grok';
  for (const [re, reason] of GROK_EXCLUDE) if (re.test(bare)) return reason;
  return null;
}

/**
 * Версия Grok: grok-4.7 → 4.7 · grok-4.20 → 4.20 (= 4.2) · grok-4 → 4.
 * Дата-снапшот в хвосте вырезается.
 */
export function grokVersion(id: string): number {
  const bare = grokBareName(id).replace(DATE_SNAPSHOT, '');
  const m = bare.match(/grok[-_ ]?(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  return m[2] ? Number(`${m[1]}.${m[2]}`) : Number(m[1]);
}

/** Классификация списка Grok: годные по убыванию версии, затем отсеянные. */
export function classifyGrokModels(ids: readonly string[]): ClassifiedModel[] {
  return ids
    .filter((id) => typeof id === 'string' && /grok/i.test(id))
    .map((id) => {
      const reason = grokExcludeReason(id);
      return { id, eligible: reason === null, reason, score: reason === null ? Math.round(grokVersion(id) * 100) : 0 };
    })
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.score - a.score || a.id.localeCompare(b.id);
    });
}

/**
 * Сильнейшая модель Grok из списка id (каталог OpenRouter `x-ai/…` или
 * прямой каталог xAI `grok-…`), либо null. При равной версии — id OpenRouter
 * (с префиксом x-ai/), затем более короткий, затем лексикографически.
 */
export function pickBestGrokModel(ids: readonly string[]): string | null {
  const cand = ids.filter((id) => typeof id === 'string' && grokExcludeReason(id) === null);
  if (cand.length === 0) return null;
  return [...cand].sort((a, b) =>
    grokVersion(b) - grokVersion(a)
    || Number(b.startsWith('x-ai/')) - Number(a.startsWith('x-ai/'))
    || a.length - b.length
    || a.localeCompare(b))[0];
}
