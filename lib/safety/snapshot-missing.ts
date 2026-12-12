/**
 * Честная строка /safety, когда серверный снимок обстановки не пришёл
 * (план Firecrawl, 07.12). Только факт и время по Камчатке — без «спокойно»
 * и «нормально»: отсутствие данных не означает отсутствия опасности.
 */
export function kamchatkaStamp(at: Date): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Kamchatka',
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(at);
}

export function safetySnapshotMissingText(at: Date): string {
  return `Снимок обстановки с сервера не получен · ${kamchatkaStamp(at)} (камч.). Обновите данные кнопкой ниже.`;
}
