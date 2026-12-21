'use client';

/**
 * Авто-вход по роли на старте `/m` (P1a, владелец 22.12.2026 «делай»).
 *
 * Спрашивает `/api/miniapp/me`: свежая подпись мессенджера меняется на
 * HttpOnly-сессию на 4 часа, повторно читается сессия. Если распознан
 * партнёр (гид, туроператор, жильё, перевозчик/прокат), стартовый экран
 * «Как вы едете?» не запирает его: показываются разделы его роли и тихий
 * переключатель «Смотреть как турист» / «Вернуться в режим партнёра».
 * Туристу, браузеру и при любой ошибке — прежний стартовый экран.
 *
 * Режим «как турист» живёт только в памяти страницы: мини-приложение ничего
 * не хранит на устройстве.
 */
import { useEffect, useState } from 'react';
import { Footprints, Users, Mountain, Home, Truck } from 'lucide-react';
import { miniAppLaunch } from '@/lib/miniapp/bridge';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { Btn, Rows, Screen } from './ui';
import { StartScreen } from './tourist';

type PartnerRole = 'guide' | 'operator' | 'stay' | 'carrier';

interface Me {
  partner: boolean;
  roles: PartnerRole[];
  home: string | null;
}

const PARTNER_ROLES: PartnerRole[] = ['operator', 'guide', 'stay', 'carrier'];

const ROLE_VIEW: Record<PartnerRole, { title: string; href: string; icon: typeof Home; sub: string }> = {
  operator: { title: 'Туроператор', href: '/m/cabinet/operator', icon: Mountain, sub: 'заявки, бронирования, календарь' },
  guide: { title: 'Гид', href: '/m/cabinet/guide', icon: Users, sub: 'входящие, расписание, мои туры' },
  stay: { title: 'Жильё', href: '/m/cabinet/stay', icon: Home, sub: 'входящие и календарь жилья' },
  carrier: { title: 'Перевозчик и прокат', href: '/m/cabinet/carrier', icon: Truck, sub: 'трансфер и прокат авто' },
};

export function parseMe(body: unknown): Me | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { outcome?: unknown; partner?: unknown; roles?: unknown; home?: unknown };
  if (b.outcome !== 'ok') return null;
  const roles = Array.isArray(b.roles) ? b.roles.filter((r): r is PartnerRole => PARTNER_ROLES.includes(r as PartnerRole)) : [];
  const home = typeof b.home === 'string' && b.home.startsWith('/m/') ? b.home : null;
  return { partner: b.partner === true && roles.length > 0, roles, home };
}

/** «Кто я»: POST с подписью, если она есть (выдаёт сессию), иначе GET по сессии. */
export async function loadMe(): Promise<Me | null> {
  const launch = miniAppLaunch();
  try {
    const res = launch
      ? await fetch('/api/miniapp/me', {
        method: 'POST', cache: 'no-store', credentials: 'include',
        headers: { 'content-type': 'application/json', 'x-vedar-init-data': launch.initData, 'x-vedar-platform': launch.platform },
        body: '{}',
      })
      : await fetch('/api/miniapp/me', { cache: 'no-store', credentials: 'include' });
    if (!res.ok) return null;
    return parseMe(await res.json());
  } catch (err) {
    logSwallowedFailure('miniapp/me', 'запрос «кто я»', err);
    return null;
  }
}

let asTourist = false;

export function PartnerStart({ me, onTourist }: { me: Me; onTourist: () => void }) {
  const roles = me.roles.length > 0 ? me.roles : [];
  const title = roles.length === 1 ? ROLE_VIEW[roles[0]!]!.title : 'Ваши кабинеты';
  return (
    <Screen title="Ведар">
      <h1 className="t">{title}</h1>
      <Rows items={roles.map((r) => ({ icon: ROLE_VIEW[r].icon, title: ROLE_VIEW[r].title, sub: ROLE_VIEW[r].sub, href: ROLE_VIEW[r].href }))} />
      <Btn href="/m/trip" icon={Users} title="Моя поездка" sub="если вы сами едете с гидом или оператором" />
      <Btn href="/m/solo" icon={Footprints} title="Маршруты и обстановка" sub="закрытия и сводка МЧС" />
      <button type="button" className="pr" onClick={onTourist} data-miniapp-view-toggle>Смотреть как турист</button>
    </Screen>
  );
}

export function MiniAppStart() {
  const [me, setMe] = useState<Me | null>(null);
  const [tourist, setTourist] = useState(asTourist);

  useEffect(() => {
    // «Смотреть как турист» с экрана роли (P1b) ведёт на /m?as=tourist.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('as') === 'tourist') {
        asTourist = true;
        setTourist(true);
        // Параметр одноразовый: убираем из адреса, чтобы «Вернуться в режим партнёра» не сбрасывался.
        url.searchParams.delete('as');
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      }
    } catch (err) {
      logSwallowedFailure('miniapp/me', 'параметр as не прочитался', err);
    }
    let alive = true;
    let timer: number | undefined;
    const t0 = Date.now();
    const tick = async () => {
      if (!alive) return;
      // Ждём мост до 3 с, чтобы отправить подпись; без моста — пробуем сессию.
      if (!miniAppLaunch() && Date.now() - t0 < 3000) {
        timer = window.setTimeout(() => { void tick(); }, 100);
        return;
      }
      const m = await loadMe();
      if (alive && m) setMe(m);
    };
    void tick();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, []);

  if (me?.partner && !tourist) {
    return <PartnerStart me={me} onTourist={() => { asTourist = true; setTourist(true); }} />;
  }
  return (
    <>
      <StartScreen />
      {me?.partner && tourist && (
        <div style={{ padding: '0 16px 16px' }}>
          <button type="button" className="pr" onClick={() => { asTourist = false; setTourist(false); }} data-miniapp-view-toggle>
            Вернуться в режим партнёра
          </button>
        </div>
      )}
    </>
  );
}
