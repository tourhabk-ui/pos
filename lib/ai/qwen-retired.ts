/**
 * Модели Alibaba Model Studio (DashScope), которые отключены или отключаются.
 * Выбирать их незачем: после даты вызов «не вернёт результата» — живой путь
 * получит отказ там, где вчера был ответ.
 *
 * Три волны, у каждой свой источник:
 *
 * 1. 10.10.2026 00:00 UTC+8 — 2026-10-09T16:00Z. Два уведомления Alibaba,
 *    прочитанные целиком 01.10 (письмо владельцу от 28.09 само списка не
 *    несло, только ссылки):
 *      - id=2000, «Notice on the Postponed Retirement of Selected Legacy Models»;
 *      - id=2009, «Notice of Retirement for Selected Legacy Models», 91 модель
 *        с названной заменой у каждой.
 * 2. 19.01.2027 10:00 UTC+8 — четыре модели Qwen3.5 (письмо Alibaba владельцу
 *    21.12, «Selected Legacy Qwen3.5 Models Decommissioning: 2nd Notice», и
 *    страница отключений Model Studio, прочитана 22.12). Ведар их не звал;
 *    в списке они затем, чтобы их не выбрал резолвер.
 * 3. 01.03.2027 — большой список той же страницы (прочитана 22.12). Здесь —
 *    его модели с префиксами qwen, deepseek, glm, kimi и MiniMax, то есть всё,
 *    что резолвер мог бы взять из каталога; среди них qwen-plus и
 *    qwen-plus-latest (цикл инструментов Кузьмича до 22.12) и qwen3-vl-plus
 *    (зрение до 22.12). Модели без этих префиксов (cosyvoice, deepsearch и
 *    др.) наш код по имени не выбирает. Плюс qwen-max-latest и её снимки —
 *    отключены 13.05.2026 по той же странице, а решатель держал её запасной.
 *
 * Зачем список в коде, а не только в памяти. Две двери выбирают модель сами,
 * без нашего id: резолвер «сильнейшей» (lib/ai/model-resolver) и подмена при
 * исчерпанной бесплатной квоте (lib/ai/qwen-free-quota). Обе берут из
 * каталога /v1/models то, что он отдаёт, — а каталог отдаёт и обречённое.
 * Замер 01.10: при квоте, кончившейся у qwen3.8-max и её снимка, резолвер
 * выбирал qwen3.6-max-preview, затем qwen3-max — обе в списке. Отказ модели
 * здесь не «не знаю», а заранее известный ответ, и выбирать её незачем.
 *
 * Список не зависит от даты: обречённое не выбираем и до отключения, чтобы
 * переход случился в спокойный день, а не в день отказа.
 *
 * Только DashScope. deepseek-*, glm-*, kimi-* и MiniMax-* в уведомлениях —
 * их копии на площадке Alibaba; наши вызовы DeepSeek и z.ai идут к самим
 * провайдерам и этого списка не касаются.
 *
 * Чего в списке нет: голоса. Синтез речи (lib/ai/tts) выбирает модель по
 * каталогу своим правилом, и qwen3-tts-flash с qwen-tts-flash уходят
 * 01.03.2027 — замены в линейке tts к 22.12 не названо. Голос телефона
 * читает первым (#3430), отдельная задача.
 */

const RETIRED = new Set<string>(([
  // id=2000: аудио, снимки
  'qwen-tts-latest', 'qwen-tts-2025-05-22', 'qwen-tts-2025-04-10', 'qwen-tts-realtime-latest', 'qwen-tts-realtime-2025-07-15',
  // id=2000: Qwen и сторонние на DashScope
  'deepseek-v3.2', 'deepseek-r1', 'deepseek-v3', 'deepseek-v3.1', 'glm-4.7', 'glm-4.6', 'deepseek-v3.2-exp', 'deepseek-r1-0528',
  'Moonshot-Kimi-K2-Instruct', 'kimi-k2-thinking', 'deepseek-r1-distill-qwen-32b', 'deepseek-r1-distill-qwen-14b', 'deepseek-r1-distill-qwen-7b',
  'qwen3-max-2026-01-23', 'qwen3-max-2025-09-23', 'qwen3-vl-flash-2026-01-22', 'qwen3-vl-flash-2025-10-15',
  'qwen3-coder-plus-2025-09-23', 'qwen3-coder-plus-2025-07-22', 'qwen3-235b-a22b-instruct-2507', 'qwen3-32b',
  'qwen3-vl-235b-a22b-instruct', 'qwen3-vl-32b-thinking', 'qwen3-vl-32b-instruct', 'qwen3-vl-30b-a3b-thinking',
  'qwen3-vl-30b-a3b-instruct', 'qwen3-vl-8b-thinking', 'qwen3-vl-8b-instruct', 'qwen3-vl-235b-a22b-thinking',
  'qwen3-next-80b-a3b-instruct', 'qwen3-next-80b-a3b-thinking', 'qwen3-30b-a3b-instruct-2507', 'qwen3-30b-a3b-thinking-2507',
  'qwen3-235b-a22b-thinking-2507', 'qwen3-235b-a22b', 'qwen3-30b-a3b', 'qwen3-14b', 'qwen3-8b', 'qwen3-coder-next',
  'qwen3-coder-30b-a3b-instruct', 'qwen3-coder-480b-a35b-instruct',
  // id=2000: старые основные Qwen
  'qwen-turbo', 'qwen-turbo-realtime', 'qwen-vl-max', 'qwen-vl-plus', 'qwq-plus', 'qvq-max', 'qvq-plus',
  'qwen-math-turbo', 'qwen-coder-turbo', 'qwen-coder-plus',
  // id=2000: аудио, основные
  'qwen-tts', 'qwen-tts-realtime', 'qwen-voice-enrollment', 'qwen-voice-design', 'gummy-realtime-v1',
  // id=2000: Qwen3, основные
  'qwen3.6-max-preview', 'qwen3-max-preview', 'qwen3-max', 'qwen3-vl-flash', 'qwen3-coder-plus',
  // id=2009: изображения (замена — qwen-image-3.0 или wan2.7-r2v)
  'aitryon-parsing-v1', 'aitryon-plus', 'animate-anyone-detect-gen2', 'animate-anyone-gen2', 'animate-anyone-template-gen2',
  'emo-detect-v1', 'emo-v1', 'emoji-detect-v1', 'emoji-v1', 'liveportrait', 'liveportrait-detect',
  'qwen-image', 'qwen-image-edit', 'qwen-image-edit-max', 'qwen-image-edit-max-2026-01-16', 'qwen-image-edit-plus',
  'qwen-image-edit-plus-2025-10-30', 'qwen-image-edit-plus-2025-12-15', 'qwen-image-max', 'qwen-image-max-2025-12-30',
  'qwen-image-plus', 'qwen-image-plus-2026-01-09',
  // id=2009: речь и распознавание
  'cosyvoice-clone-v1', 'cosyvoice-v3', 'fun-asr-2025-08-25', 'fun-asr-2025-11-07', 'fun-asr-mtl', 'fun-asr-mtl-2025-08-25',
  'fun-asr-mtl-realtime', 'fun-asr-realtime-2025-09-15', 'fun-asr-realtime-2025-11-07', 'sensevoice-v1',
  'qwen3-asr-flash-2025-09-08', 'qwen3-asr-flash-2026-02-10', 'qwen3-asr-flash-filetrans-2025-11-17',
  'qwen3-asr-flash-realtime-2025-10-27', 'qwen3-asr-flash-realtime-2026-02-10',
  // id=2009: синтез речи (замена — cosyvoice-v3.5-plus или qwen3.5-omni-plus-realtime)
  'qwen3-tts-flash-2025-09-18', 'qwen3-tts-flash-2025-11-27', 'qwen3-tts-flash-realtime-2025-09-18',
  'qwen3-tts-flash-realtime-2025-11-27', 'qwen3-tts-instruct-flash', 'qwen3-tts-instruct-flash-2026-01-26',
  'qwen3-tts-instruct-flash-realtime', 'qwen3-tts-instruct-flash-realtime-2026-01-22', 'qwen3-tts-vc-2026-01-22',
  'qwen3-tts-vc-realtime-2025-11-27', 'qwen3-tts-vc-realtime-2026-01-15', 'qwen3-tts-vd-2026-01-26',
  'qwen3-tts-vd-realtime-2025-12-16', 'qwen3-tts-vd-realtime-2026-01-15',
  // id=2009: текст (замена — qwen3.7-plus или qwen3.6-flash-us)
  'codeqwen1.5-7b-chat', 'nlp-rag-rewrite-one', 'qwen-long-2025-01-25', 'qwen-long-latest', 'qwen-math-plus',
  'qwen-math-plus-0816', 'qwen-math-plus-0919', 'qwen-math-plus-latest', 'qwen-mt-lite-us', 'qwen-mt-turbo',
  'qwen-plus-0112', 'qwen-plus-1220', 'qwen-plus-2025-07-28', 'qwen-plus-2025-09-11', 'qwen-plus-2025-12-01-us',
  'qwen-plus-us', 'qwen-flash-us', 'qwen-flash-2025-07-28-us',
  // id=2009: мультимодальные
  'qwen-omni-turbo', 'qwen-omni-turbo-2025-01-19', 'qwen-omni-turbo-2025-03-26', 'qwen-omni-turbo-latest',
  'qwen-omni-turbo-realtime', 'qwen-omni-turbo-realtime-2025-05-08', 'qwen-omni-turbo-realtime-latest',
  'qwen2.5-omni-7b', 'qwen3-omni-30b-a3b-captioner', 'qwen3-omni-flash-2025-09-15', 'qwen3-omni-flash-2025-12-01',
  'qwen3-omni-flash-realtime', 'qwen3-omni-flash-realtime-2025-12-01', 'qwen3-livetranslate-flash-realtime',
  'qwen3-livetranslate-flash-realtime-2025-09-22', 'qwen-vl-ocr-1028', 'qwen-vl-ocr-2025-04-13', 'qwen-vl-ocr-latest',
  'qwen3-vl-plus-2025-09-23', 'qwen3-vl-plus-2025-12-19', 'qwen3-vl-flash-us', 'qwen3-vl-flash-2025-10-15-us',
  'qwen3-vl-flash-2026-01-22-us',
  // id=2009: DeepSeek на DashScope (замена — deepseek-v4-flash-0731)
  'deepseek-v4-flash', 'deepseek-v4-flash-us',
  // 13.05.2026, страница отключений (прочитана 22.12)
  'qwen-max-latest', 'qwen-max-2025-01-25', 'qwen-max-0919', 'qwen-max-0428',
  // 19.01.2027: Qwen3.5 (письмо Alibaba 21.12, страница отключений 22.12)
  'qwen3.5-plus', 'qwen3.5-plus-2026-02-15', 'qwen3.5-plus-2026-04-20', 'qwen3.5-397b-a17b',
  // 01.03.2027: страница отключений (прочитана 22.12), префиксы qwen-
  'qwen-14b-diandian', 'qwen-audio-asr', 'qwen-audio-turbo', 'qwen-audio-turbo-latest',
  'qwen-bailian-pure-docbot-v3-pro', 'qwen-coder-plus-1106', 'qwen-flash', 'qwen-flash-2025-07-28',
  'qwen-image-2.0-pro-2026-03-03', 'qwen-long', 'qwen-max', 'qwen-mt-image',
  'qwen-plus', 'qwen-plus-2025-01-25', 'qwen-plus-2025-04-28', 'qwen-plus-2025-07-14', 'qwen-plus-2025-12-01',
  'qwen-plus-latest', 'qwen-tts-flash', 'qwen-tts-vc-realtime-2025-08-20',
  // 01.03.2027: префиксы qwen3
  'qwen3-asr-flash', 'qwen3-asr-flash-filetrans', 'qwen3-asr-flash-realtime', 'qwen3-coder-flash',
  'qwen3-coder-flash-2025-07-28', 'qwen3-livetranslate-flash', 'qwen3-livetranslate-flash-2025-12-01',
  'qwen3-omni-flash', 'qwen3-omni-flash-realtime-2025-09-15', 'qwen3-tts-flash', 'qwen3-tts-flash-realtime',
  'qwen3-vl-plus', 'qwen3-vl-plus-2025-12-19-us', 'qwen3-vl-plus-us',
  'qwen3.5-122b-a10b', 'qwen3.5-27b', 'qwen3.5-35b-a3b', 'qwen3.5-flash', 'qwen3.5-flash-2026-02-23',
  // 01.03.2027: сторонние на DashScope
  'deepseek-r1-distill-llama-70b', 'deepseek-r1-distill-llama-8b', 'deepseek-r1-distill-qwen-1.5b',
  'glm-5', 'kimi-k2.5', 'MiniMax-M2.5',
] as const).map((id) => id.toLowerCase()));

/** Отключена или отключается ли модель DashScope (волны выше). Регистр id не важен. */
export function isQwenRetired(model: string): boolean {
  return RETIRED.has(model.toLowerCase());
}
