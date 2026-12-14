// Матчеры jest-dom (toBeInTheDocument, toHaveTextContent…) нужны только там,
// где есть DOM. Среда по умолчанию — node (vitest.config.ts), и в ней импорт
// матчеров стоил бы ~0,25 с на каждый файл без экрана — а таких почти все.
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
}

// localStorage в jsdom живёт весь файл: то, что один тест записал (черновик
// анкеты планера, lib/planner/form-draft), иначе подхватил бы следующий.
// Каждый тест начинается с пустого хранилища, как новое устройство.
if (typeof localStorage !== 'undefined') {
  const { beforeEach, vi } = await import('vitest');
  beforeEach(() => {
    localStorage.clear();
    // jsdom с 31.2 считает окно шириной 1024, и запрос «не уже 1024»
    // начинает совпадать. Набор написан про телефон: широкий экран тест
    // подменяет сам. Иначе легенда карты и «Изменить» у даты ведут себя
    // как на компьютере (прогон dependabot, группа minor-and-patch, 14.12).
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; },
    }));
  });
}

// Кнопки-записи без подписи (lib/chat-cabinet/signed-payload) тесты жмут
// напрямую: окно приёма старых кнопок в тестах не закрывается по календарю.
process.env.CALLBACK_LEGACY_UNTIL_MS ??= String(Date.parse('9999-01-01T00:00:00Z'));
