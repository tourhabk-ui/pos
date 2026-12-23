/**
 * Разметка и эмодзи из ответа модели — прочь: чаты показывают их знаками.
 * Одна чистка на мессенджеры и сайт. До 23.12 её звали только Telegram и MAX,
 * и гость на сайте читал «**Верхнекиреунские источники**» со звёздочками.
 * Виджет и ответ чужому агенту — с того же дня. Проверка мест (seat-claims) читает
 * текст после чистки: «**Мест:** 4» она бы не узнала.
 */
export function cleanAIResponse(raw: string): string {
  let t = raw;
  // Strip emoji codepoints
  t = t.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '');
  // **bold** → bold (strip markdown bold)
  t = t.replace(/\*\*(.+?)\*\*/g, '$1');
  t = t.replace(/__(.+?)__/g, '$1');
  // *italic* → italic
  t = t.replace(/(?<!\n)\*(?!\s)(.+?)(?<!\s)\*/g, '$1');
  // <b>bold</b> → bold (strip HTML bold from AI — booking flow uses it intentionally)
  t = t.replace(/<b>([\s\S]*?)<\/b>/gi, '$1');
  t = t.replace(/<i>([\s\S]*?)<\/i>/gi, '$1');
  // `код`, ~~зачёркнутое~~, _курсив_, <em> — тоже; подчёркивание внутри адреса остаётся
  t = t.replace(/(?<!`)`([^`\n]+)`(?!`)/g, '$1');
  t = t.replace(/~~([^~\n]+)~~/g, '$1');
  t = t.replace(/(?<![\p{L}\d/_=&?.-])_([^_\n]+)_(?![\p{L}\d/_])/gu, '$1');
  t = t.replace(/<\/?(?:em|strong|span|s|code)(?:\s[^<>]*)?>/gi, '');
  // # headers → plain
  t = t.replace(/^#{1,6}\s+/gm, '');
  // Маркеры «- », «• », «1. » остаются: чат собирает из них список.
  // Срез этих маркеров оставлял «Однодневные: …» сплошным абзацем.
  // ``` code blocks → plain
  t = t.replace(/```[\s\S]*?```/g, '');
  // Clean up multiple spaces/newlines left after stripping
  t = t.replace(/[ \t]{2,}/g, ' ');
  t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}
