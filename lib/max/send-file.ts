/**
 * Отправка PDF-файла пользователю в личный чат бота MAX (P2, ваучер в чат).
 *
 * Поток MAX Bot API:
 *  1. POST /uploads?type=file через maxBot(token).api (идёт через maxFetch с
 *     корнем Минцифры) → получаем upload url (и опциональный token).
 *  2. Загружаем multipart/form-data с именем `vedar-voucher-<id>.pdf` и
 *     `Content-Type: application/pdf` на upload url (через maxFetch для
 *     *.max.ru или обычный https fetch для внешнего CDN).
 *  3. sendMessageToUser(maxUserId, caption, { format: 'html', attachments: [{ type: 'file', payload: { token } }] })
 *     с одним коротким повтором при `attachment.not.ready`.
 *
 * В лог не пишутся ни токен, ни тело PDF, ни ФИО/телефон.
 */
import { randomBytes } from 'node:crypto';
import { isMaxHost, maxBot, maxFetch } from '@/lib/max/max-fetch';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const UPLOAD_TIMEOUT_MS = 15_000;
const NOT_READY_RETRY_DELAYS_MS = [1500, 2500, 4000] as const;

export interface SendMaxPdfInput {
  maxUserId: number;
  pdf: Uint8Array;
  filename: string;
  caption: string;
}

export type SendMaxPdfResult =
  | { ok: true }
  | { ok: false; reason: 'not_configured' | 'invalid_user' | 'upload_failed' | 'send_failed' };

export interface SendMaxPdfDeps {
  token?: string;
  getUploadUrl?: (token: string) => Promise<{ url: string; token?: string }>;
  uploadRequest?: (url: string, init: RequestInit) => Promise<Response>;
  sendMessage?: (
    token: string,
    maxUserId: number,
    caption: string,
    fileToken: string,
  ) => Promise<unknown>;
  delayMs?: (ms: number) => Promise<void>;
}

/** Безопасное имя PDF-файла без кавычек, путей и переводов строк. */
export function safePdfFilename(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  if (!clean) return 'vedar-voucher.pdf';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

/** Собирает multipart/form-data тело с PDF и точным именем файла. */
export function buildMultipartPdf(
  pdf: Uint8Array,
  filename: string,
): { body: Buffer; contentType: string } {
  const safeName = safePdfFilename(filename);
  const boundary = `----VedarMaxPdf${randomBytes(12).toString('hex')}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="data"; filename="${safeName}"\r\n` +
      `Content-Type: application/pdf\r\n\r\n`,
    'utf-8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');
  return {
    body: Buffer.concat([head, Buffer.from(pdf), tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function isAttachmentNotReady(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /attachment\.not\.ready/i.test(msg);
}

async function defaultUploadRequest(url: string, init: RequestInit): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') {
    throw new Error('MAX upload URL должен быть https');
  }
  if (isMaxHost(parsed.hostname)) {
    return maxFetch(parsed, init);
  }
  return fetch(parsed, { ...init, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
}

export async function sendMaxPdfToUser(
  input: SendMaxPdfInput,
  deps: SendMaxPdfDeps = {},
): Promise<SendMaxPdfResult> {
  const token = deps.token ?? process.env.MAX_BOT_TOKEN;
  if (!token) return { ok: false, reason: 'not_configured' };
  if (!Number.isSafeInteger(input.maxUserId) || input.maxUserId <= 0) {
    return { ok: false, reason: 'invalid_user' };
  }

  let fileToken: string | undefined;
  try {
    const upload = deps.getUploadUrl
      ? await deps.getUploadUrl(token)
      : await maxBot(token).api.raw.uploads.getUploadUrl({ type: 'file' });
    if (!upload?.url) return { ok: false, reason: 'upload_failed' };

    const { body, contentType } = buildMultipartPdf(input.pdf, input.filename);
    const uploader = deps.uploadRequest ?? defaultUploadRequest;
    const res = await uploader(upload.url, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: new Uint8Array(body),
    });
    if (!res.ok) {
      logSwallowedFailure('max/send-file', `загрузка PDF вернула HTTP ${res.status}`, new Error(`HTTP ${res.status}`));
      return { ok: false, reason: 'upload_failed' };
    }
    const text = await res.text();
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text) as { token?: unknown };
        if (typeof parsed?.token === 'string' && parsed.token.length > 0) {
          fileToken = parsed.token;
        }
      } catch (err) {
        logSwallowedFailure('max/send-file', 'ответ загрузки PDF не JSON', err);
      }
    }
    if (!fileToken && typeof upload.token === 'string' && upload.token.length > 0) {
      fileToken = upload.token;
    }
    if (!fileToken) return { ok: false, reason: 'upload_failed' };
  } catch (err) {
    logSwallowedFailure('max/send-file', 'загрузка PDF в MAX не удалась', err);
    return { ok: false, reason: 'upload_failed' };
  }

  const send = deps.sendMessage ?? (async (tok: string, uid: number, cap: string, fTok: string) => {
    const api = maxBot(tok).api;
    return api.sendMessageToUser(uid, cap, {
      format: 'html',
      attachments: [{ type: 'file', payload: { token: fTok } }],
    });
  });
  const wait = deps.delayMs ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  for (let attempt = 0; attempt <= NOT_READY_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await send(token, input.maxUserId, input.caption, fileToken);
      return { ok: true };
    } catch (err) {
      const delay = NOT_READY_RETRY_DELAYS_MS[attempt];
      if (isAttachmentNotReady(err) && delay !== undefined) {
        await wait(delay);
        continue;
      }
      logSwallowedFailure(
        'max/send-file',
        attempt > 0 ? 'повтор отправки PDF в чат MAX не удался' : 'отправка PDF в чат MAX не удалась',
        err,
      );
      return { ok: false, reason: 'send_failed' };
    }
  }
  return { ok: false, reason: 'send_failed' };
}
