/**
 * Что видно в описании места до «Читать полностью»: вводный абзац (essence,
 * иначе первый абзац описания); остальное свёрнуто (владелец 02.12). Одно
 * правило на сам блок и на прикидку его высоты для столбцов карточки.
 */
export function descriptionLead(essence: string | null, description: string | null): { lead: string | null; rest: string[] } {
  const paragraphs = description?.split('\n').filter((p) => p.trim()) ?? [];
  return {
    lead: essence || paragraphs[0] || null,
    rest: essence ? paragraphs : paragraphs.slice(1),
  };
}
