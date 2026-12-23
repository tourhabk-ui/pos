/**
 * MAX P2: отправка PDF-ваучера в чат MAX, кнопка request_contact и VCF-разбор
 * в Кузьмиче, shareMaxContent, карта /map/compact на маршруте и офлайн-снимок
 * публичного вердикта маршрута без ПД.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: db.query }));

const pdfMock = vi.hoisted(() => ({ gen: vi.fn(async () => Buffer.from('%PDF-1.4 p2-test')) }));
vi.mock('@/lib/pdf/booking-voucher', () => ({ generateBookingVoucherPDF: pdfMock.gen }));

const sendPdfMock = vi.hoisted(() => ({
  send: vi.fn<() => Promise<{ ok: true } | { ok: false; reason: 'not_configured' | 'invalid_user' | 'upload_failed' | 'send_failed' }>>(
    async () => ({ ok: true }),
  ),
}));
vi.mock('@/lib/max/send-file', async () => {
  const actual = await vi.importActual<typeof import('@/lib/max/send-file')>('@/lib/max/send-file');
  return { ...actual, sendMaxPdfToUser: sendPdfMock.send };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/m',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { POST as voucherPost } from '@/app/api/miniapp/voucher/route';
import { MINIAPP_USER_SQL, MINIAPP_VOUCHER_SQL } from '@/lib/miniapp/my-trip';
import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';
import { buildMultipartPdf, safePdfFilename } from '@/lib/max/send-file';
import { buildMaxQuickReplyButtons, parsePhoneFromVcf } from '@/lib/max/contact-button';
import { CONTACT_REQUEST_LABEL, PHONE_BUTTONS } from '@/lib/kuzmich/quick-replies';
import { shareMaxContent } from '@/lib/miniapp/bridge';
import {
  ROUTE_SNAPSHOTS_KEY,
  loadPublicRouteSnapshots,
  savePublicRouteSnapshot,
  type PublicRouteSnapshot,
  type StorageLike,
} from '@/lib/miniapp/route-snapshot';
import { RouteScreen } from '@/components/miniapp/app/tourist';
import { VoucherScreen } from '@/components/miniapp/app/trip';
import { OfflineScreen } from '@/components/miniapp/app/offline';
import { MiniAppProvider } from '@/components/miniapp/app/state';

process.env.JWT_SECRET = 'y'.repeat(48);
const USER = '22222222-2222-4222-8222-222222222222';
const ROUTE_ID = '55cb0779-4e54-4a2b-9f8d-d84828274a0f';

function sessionCookie(platform: 'max' | 'telegram' = 'max', messengerId = 777): string {
  const issued = issueMiniappSession(
    { platform, messengerId, userId: USER },
    { env: { ...process.env, JWT_SECRET: 'y'.repeat(48) } as NodeJS.ProcessEnv },
  );
  if (!issued) throw new Error('JWT_SECRET missing');
  return `${MINIAPP_SESSION_COOKIE}=${issued.token}`;
}

const BOOKING_ROW = {
  id: '303',
  date: '2099-06-15',
  participants: 2,
  total_price: '24000',
  status: 'confirmed',
  payment_status: null,
  tour_name: 'Восхождение на Авачу',
  operator_name: 'Камчатка Тур',
};

function memoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('P2 блок 1: отправка PDF-ваучера в чат MAX', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendPdfMock.send.mockResolvedValue({ ok: true });
    db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql === MINIAPP_USER_SQL.max || sql === MINIAPP_USER_SQL.telegram) return { rows: [{ id: USER }] };
      if (sql === MINIAPP_VOUCHER_SQL) return { rows: params?.[0] === '303' && params?.[1] === USER ? [BOOKING_ROW] : [] };
      if (sql.includes('max_user_id')) return { rows: [{ max_user_id: '4101147649' }] };
      return { rows: [] };
    });
  });

  it('safePdfFilename и buildMultipartPdf собирают безопасный multipart PDF', () => {
    expect(safePdfFilename('vedar-voucher-303";\r\n')).toBe('vedar-voucher-303.pdf');
    const mp = buildMultipartPdf(Buffer.from('%PDF-1.4'), 'vedar-voucher-303.pdf');
    expect(mp.contentType.startsWith('multipart/form-data; boundary=----VedarMaxPdf')).toBe(true);
    const text = mp.body.toString('utf-8');
    expect(text).toContain('filename="vedar-voucher-303.pdf"');
    expect(text).toContain('Content-Type: application/pdf');
    expect(text).toContain('%PDF-1.4');
  });

  it('sendMaxPdfToUser загружает PDF, повторяет при attachment.not.ready и отправляет в чат', async () => {
    const { sendMaxPdfToUser: realSend } = await vi.importActual<typeof import('@/lib/max/send-file')>('@/lib/max/send-file');
    let attempts = 0;
    const res = await realSend(
      { maxUserId: 12345, pdf: Buffer.from('%PDF-1.4'), filename: 'vedar-voucher-303.pdf', caption: 'Ваучер' },
      {
        token: 'tok-test',
        getUploadUrl: async () => ({ url: 'https://upload.max.ru/file' }),
        uploadRequest: async () => new Response(JSON.stringify({ token: 'file-tok-1' }), { status: 200 }),
        sendMessage: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('attachment.not.ready');
          return { message_id: 'm1' };
        },
        delayMs: async () => {},
      },
    );
    expect(res).toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('POST /api/miniapp/voucher с action=send_to_chat отправляет PDF владельцу брони в MAX', async () => {
    const req = new NextRequest('https://vedarai.ru/api/miniapp/voucher', {
      method: 'POST',
      headers: { cookie: sessionCookie('max'), 'content-type': 'application/json' },
      body: JSON.stringify({ ref: '303', action: 'send_to_chat' }),
    });
    const res = await voucherPost(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: 'sent' });
    expect(sendPdfMock.send).toHaveBeenCalledTimes(1);
  });

  it('IDOR: чужая бронь при action=send_to_chat возвращает 404 и не отправляет файл', async () => {
    const req = new NextRequest('https://vedarai.ru/api/miniapp/voucher', {
      method: 'POST',
      headers: { cookie: sessionCookie('max'), 'content-type': 'application/json' },
      body: JSON.stringify({ ref: '999', action: 'send_to_chat' }),
    });
    const res = await voucherPost(req);
    expect(res.status).toBe(404);
    expect(sendPdfMock.send).not.toHaveBeenCalled();
  });

  it('нет max_user_id у аккаунта — честный 400 no_max_user_id', async () => {
    db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql === MINIAPP_USER_SQL.max) return { rows: [{ id: USER }] };
      if (sql === MINIAPP_VOUCHER_SQL) return { rows: params?.[0] === '303' ? [BOOKING_ROW] : [] };
      if (sql.includes('max_user_id')) return { rows: [{ max_user_id: null }] };
      return { rows: [] };
    });
    const req = new NextRequest('https://vedarai.ru/api/miniapp/voucher', {
      method: 'POST',
      headers: { cookie: sessionCookie('max'), 'content-type': 'application/json' },
      body: JSON.stringify({ ref: '303', action: 'send_to_chat' }),
    });
    const res = await voucherPost(req);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ outcome: 'no_max_user_id' });
    expect(sendPdfMock.send).not.toHaveBeenCalled();
  });

  it('экран /m/voucher показывает кнопку «Прислать ваучер в чат MAX» и статус отправки', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ outcome: 'sent' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MiniAppProvider>
        <VoucherScreen
          item={{
            ref: '303',
            tour: 'Восхождение на Авачу',
            date: '2099-06-15',
            state: 'confirmed',
            human: 'Подтверждена',
            voucher: true,
            operatorPhone: null,
            situation: { kind: 'unchecked' },
          }}
        />
      </MiniAppProvider>,
    );
    const btn = screen.getByRole('button', { name: /Прислать ваучер в чат MAX/i });
    fireEvent.click(btn);
    await waitFor(() => {
      expect(screen.getAllByText(/Отправил в чат Кузьмича/i).length).toBeGreaterThan(0);
    });
    const postCall = fetchMock.mock.calls.find((c) => c[0] === '/api/miniapp/voucher');
    expect(postCall).toBeDefined();
    expect(JSON.parse(String((postCall?.[1] as RequestInit)?.body))).toEqual({ ref: '303', action: 'send_to_chat' });
  });
});

describe('P2 блок 2: request_contact и VCF-контакт в Кузьмиче MAX', () => {
  it('buildMaxQuickReplyButtons превращает PHONE_BUTTONS в нативную кнопку request_contact', () => {
    const rows = buildMaxQuickReplyButtons(PHONE_BUTTONS);
    expect(rows[0]?.[0]).toEqual({ type: 'request_contact', text: CONTACT_REQUEST_LABEL });
    expect(rows[1]?.[0]).toEqual({ type: 'message', text: 'Отмена' });
  });

  it('parsePhoneFromVcf разбирает обычные и uri VCF форматы', () => {
    expect(parsePhoneFromVcf('BEGIN:VCARD\r\nTEL;TYPE=CELL:+7 914 123-45-67\r\nEND:VCARD')).toBe('+7914123-45-67');
    expect(parsePhoneFromVcf('BEGIN:VCARD\nTEL;VALUE=uri:tel:+79140001122\nEND:VCARD')).toBe('+79140001122');
    expect(parsePhoneFromVcf('BEGIN:VCARD\nFN:Иван\nEND:VCARD')).toBeNull();
  });

  it('app/api/max/kuzmich/route.ts использует buildMaxQuickReplyButtons и подставляет контакт в шаг phone', () => {
    const src = readFileSync(join(process.cwd(), 'app/api/max/kuzmich/route.ts'), 'utf-8');
    expect(src).toContain('buildMaxQuickReplyButtons(quick)');
    expect(src).toContain('parsePhoneFromVcf');
    expect(src).toContain("activeBooking?.step === 'phone'");
  });
});

describe('P2 блок 3: shareMaxContent, /map/compact и офлайн-снимок маршрута без ПД', () => {
  it('shareMaxContent вызывает window.WebApp.shareMaxContent внутри MAX и фолбэчит на clipboard', async () => {
    const shareMax = vi.fn(async () => {});
    const maxWin = { WebApp: { initData: 'hash=1', shareMaxContent: shareMax } };
    expect(await shareMaxContent({ text: 'Авача — Осторожно', link: 'https://vedarai.ru/routes/avacha' }, maxWin, {})).toBe('max');
    expect(shareMax).toHaveBeenCalledWith({ text: 'Авача — Осторожно', link: 'https://vedarai.ru/routes/avacha' });

    const cancelledWin = { WebApp: { initData: 'hash=1', shareMaxContent: vi.fn(async () => ({ status: 'cancelled' })) } };
    expect(await shareMaxContent({ text: 'Авача', link: 'https://vedarai.ru/routes/avacha' }, cancelledWin, {})).toBe('unavailable');

    const writeText = vi.fn(async () => {});
    expect(await shareMaxContent({ text: 'Авача', link: 'https://vedarai.ru/routes/avacha' }, {}, { clipboard: { writeText } })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('Авача\nhttps://vedarai.ru/routes/avacha');
  });

  it('офлайн-снимок маршрута сохраняет только публичные поля и отбрасывает ПД', () => {
    const st = memoryStorage();
    const withPii = {
      id: ROUTE_ID,
      slug: 'avacha',
      title: 'Авачинский вулкан',
      distanceKm: 12.5,
      verdictStatus: 'caution' as const,
      verdictCode: 'alert_warning',
      verdictTitle: 'Осторожно',
      verdictReason: 'Ветер на гребне',
      closures: [{ place: 'Кордон', reason: 'Снег' }],
      startLat: 53.255,
      startLng: 158.836,
      checkedAt: 1766300000000,
      savedAt: 1766300100000,
      phone: '+79141234567',
      userId: USER,
      bookingRef: '303',
    } as PublicRouteSnapshot;

    expect(savePublicRouteSnapshot(withPii, st)).toBe(true);
    const raw = st.store.get(ROUTE_SNAPSHOTS_KEY) ?? '';
    expect(raw).not.toContain('+79141234567');
    expect(raw).not.toContain(USER);
    expect(raw).not.toContain('bookingRef');

    const loaded = loadPublicRouteSnapshots(st);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.title).toBe('Авачинский вулкан');
    expect(loaded[0]?.startLat).toBe(53.255);
  });

  it('RouteScreen показывает карту /map/compact, шаринг и сохраняет снимок для OfflineScreen', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/verdict')) {
        return new Response(JSON.stringify({
          verdict: { status: 'caution', code: 'alert_warning', reason: 'Ветер', unknown: ['лавины'], label: 'caution' },
          signals: { closures: [] },
          checked_at: '2026-12-22T02:00:00.000Z',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        success: true,
        data: { id: ROUTE_ID, slug: 'avacha', title: 'Авачинский вулкан', distanceKm: 12, lat: 53.255, lng: 158.836 },
      }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RouteScreen id={ROUTE_ID} />);
    await waitFor(() => {
      expect(screen.getByText('Авачинский вулкан')).toBeTruthy();
    });

    const mapLink = screen.getByRole('link', { name: /Открыть на карте/i });
    expect(mapLink.getAttribute('href')).toBe(`/map/compact?startapp=map-route-${ROUTE_ID}`);
    expect(screen.getByRole('button', { name: /Поделиться маршрутом и статусом/i })).toBeTruthy();

    await waitFor(() => {
      const snaps = loadPublicRouteSnapshots();
      expect(snaps).toHaveLength(1);
      expect(snaps[0]?.verdictReason).toContain('Не смог узнать: лавины');
    });

    cleanup();
    render(<OfflineScreen trip={null} />);
    await waitFor(() => {
      expect(screen.getByText('Сохранённые маршруты')).toBeTruthy();
      expect(screen.getByText('Авачинский вулкан')).toBeTruthy();
    });
  });
});
