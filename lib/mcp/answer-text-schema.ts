/** Поле `text` в outputSchema инструментов, чей текст говорит больше полей (lib/mcp/answer-text). */
export const ANSWER_TEXT_PROPERTY = {
  type: 'string',
  description: 'The whole answer in words, the same as in content: hazards, volcano codes, permit terms, what to tell the person',
} as const;
