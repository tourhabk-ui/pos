'use client';

import { ExternalLink, Loader2, Send } from 'lucide-react';

export interface MessengerCodeView {
  loading: boolean;
  error: string | null;
  code: string | null;
  telegramUrl: string | null;
  maxUrl: string | null;
  telegramQr: string | null;
  maxQr: string | null;
}

/** Пустая панель с ошибкой — для отказа выдачи кода. */
const failedPanel = (error: string): MessengerCodeView => ({
  loading: false, error, code: null, telegramUrl: null, maxUrl: null, telegramQr: null, maxQr: null,
});

/**
 * Выдать код привязки кабинета (`POST /api/hub/operator/messenger-code`).
 * Не бросает: отказ — панель со словами.
 */
export async function fetchMessengerCode(): Promise<MessengerCodeView> {
  try {
    const res = await fetch('/api/hub/operator/messenger-code', { method: 'POST' });
    const json = await res.json() as {
      success?: boolean; error?: string; code?: string; telegramUrl?: string; maxUrl?: string;
      telegramQr?: string | null; maxQr?: string | null;
    };
    if (!json.success || !json.code || !json.telegramUrl || !json.maxUrl) return failedPanel(json.error ?? 'Не удалось выдать код');
    return {
      loading: false, error: null, code: json.code, telegramUrl: json.telegramUrl, maxUrl: json.maxUrl,
      telegramQr: json.telegramQr ?? null, maxQr: json.maxQr ?? null,
    };
  } catch (err) {
    console.error('[operator/messenger-code] код мессенджера не выдан:', err instanceof Error ? err.message : err);
    return failedPanel('Не удалось выдать код. Проверьте соединение.');
  }
}

const PROFILE_FIELD_NOTE = 'Поле «Telegram для клиентов» выше — контакт для туристов, уведомления туда не приходят.';

export function MessengerConnectCard(props: {
  status: 'connected' | 'not_connected' | 'unknown';
  panel: MessengerCodeView | null;
  onIssue: () => void;
  /** MAX — первым и основной кнопкой (онбординг, #3958). По умолчанию — как в профиле. */
  maxFirst?: boolean;
  /** Строка о поле «Telegram для клиентов»: у профиля оно выше, у онбординга — на прошлом шаге. */
  fieldNote?: string;
}) {
  const { status, panel, onIssue, maxFirst = false, fieldNote = PROFILE_FIELD_NOTE } = props;
  // Порядок — в самой разметке, а не только на экране: клавиатура и чтение
  // экрана идут тем же порядком, первая кнопка — основная.
  const tg = { name: 'Telegram', qr: panel?.telegramQr ?? null, url: panel?.telegramUrl ?? null };
  const max = { name: 'MAX', qr: panel?.maxQr ?? null, url: panel?.maxUrl ?? null };
  const order = maxFirst ? [max, tg] : [tg, max];
  const statusClass = status === 'connected'
    ? 'text-[var(--success)]'
    : status === 'not_connected'
      ? 'text-[var(--warning)]'
      : 'text-[var(--text-muted)]';
  const statusText = status === 'connected'
    ? 'Подключены'
    : status === 'not_connected'
      ? 'Не подключены'
      : 'Статус неизвестен — не удалось проверить';

  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6 space-y-3">
      <div className="flex items-center gap-2">
        <Send className="w-5 h-5 text-[var(--ocean)]" />
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Заявки в Telegram и MAX</h2>
      </div>
      <p className={`text-sm font-medium ${statusClass}`}>{statusText}</p>
      <p className="text-sm text-[var(--text-secondary)]">
        Код из шести знаков привязывает этот кабинет туроператора. Роль человека в аккаунте
        здесь не читается. Код действует 30 минут. В боте отправьте <span className="font-medium">/start</span> и код.
        {' '}{fieldNote}
      </p>
      {panel?.code && (
        <div className="space-y-3">
          <p className="text-2xl font-semibold tracking-widest text-[var(--text-primary)]">/start {panel.code}</p>
          <div className="flex flex-wrap gap-4">
            {order.map((m) => (m.qr ? (
              <figure key={m.name} className="space-y-2">
                {/* data URL: next/image его не отдаёт, оптимизировать нечего */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.qr} alt={`QR-код для ${m.name}`} width={180} height={180} className="rounded-lg border border-[var(--border)]" />
                <figcaption className="text-sm text-[var(--text-muted)]">{m.name}</figcaption>
              </figure>
            ) : null))}
          </div>
          {!panel.telegramQr && !panel.maxQr && (
            <p className="text-sm text-[var(--text-muted)]">QR не собрался. Откройте бота кнопкой и отправьте код вручную.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {order.map((m, i) => (m.url ? (
              <a key={m.name} href={m.url} target="_blank" rel="noopener noreferrer" className={`ds-btn ${i === 0 ? 'ds-btn-primary' : 'ds-btn-secondary'} inline-flex items-center gap-2 min-h-[44px] px-4`}>
                {`Открыть ${m.name}`}
                <ExternalLink className="w-4 h-4" />
              </a>
            ) : null))}
          </div>
        </div>
      )}
      {panel?.error && (
        <p className="text-sm text-[var(--danger)]">{panel.error}</p>
      )}
      <button
        type="button"
        onClick={onIssue}
        disabled={panel?.loading === true}
        className="ds-btn ds-btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4"
      >
        {panel?.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        {panel?.code ? 'Получить новый' : status === 'connected' ? 'Подключить другой чат' : 'Получить код'}
      </button>
    </div>
  );
}
