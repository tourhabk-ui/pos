/**
 * Поля форм экрана SOS (имя, телефон, ситуация, уточнение): цель нажатия
 * ≥ 44 px, шрифт 16 px (iOS не приближает экран при фокусе), рамка 4,5:1.
 * Подсказка-плейсхолдер — серый курсив, введённый текст — тёмный полужирный
 * прямой: пример «4» или «Переломаны лыжи…» нельзя принять за ответ.
 * Цвета — токены темы; стекла и прозрачности нет.
 */
export const SOS_FIELD_CSS = `
  .sos-field {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 44px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--text-muted);
    background: var(--bg-card);
    color: var(--text-primary);
    font: inherit;
    font-size: 16px;
    font-style: normal;
    font-weight: 600;
  }
  .sos-field::placeholder {
    color: var(--text-muted);
    font-style: italic;
    font-weight: 400;
    opacity: 1;
  }
  .sos-field:focus-visible {
    outline: 3px solid var(--ocean);
    outline-offset: 2px;
  }
  .sos-field:disabled { opacity: 0.7; }
  details > summary::-webkit-details-marker { display: none; }
`;
