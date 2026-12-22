'use client';

/**
 * «Моя поездка» (04, 05a, 05, 05b) и ваучер (06) — по ответу
 * GET /api/miniapp/my-trip (только брони владельца, по подписи мессенджера).
 *
 * Чего на экранах нет никогда: числа участников, сумм, ФИО и телефона
 * туриста, номера заявки, времени и места сбора («назначает оператор»),
 * телефона гида. Телефон оператора — только у подтверждённой брони, и
 * только если сервер его отдал (решение владельца 06.12).
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { isTelegramLaunch } from '@/lib/miniapp/bridge';
import { Check, Clock, FileText, Map as MapIcon, MessageCircle, Phone, RefreshCw, Send, Ticket, LogIn } from 'lucide-react';
import { MiniAppCall112 } from '@/components/shared/EmergencyAction';
import type { MiniappSituation, MiniappTripItem } from '@/lib/miniapp/trip-item';
import { Alert, BotBtn, Btn, ExtBtn, Screen, Skeleton, kamchatkaNowHHMM, ruDay } from './ui';
import { ExtLink } from './links';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { miniappHeaders, primaryItem, useMiniApp, useMyTripRetry, type TripView } from './state';

/** Вход на сайте — единственная дверь (аккаунт из мессенджера здесь не создаётся). */
function useIsTelegram(): boolean {
  const { launch } = useMiniApp();
  const [tgHint, setTgHint] = useState(false);
  useEffect(() => {
    if (isTelegramLaunch(window.location.hash, window.sessionStorage)) setTgHint(true);
  }, []);
  return launch?.platform === 'telegram' || tgHint;
}

function SignInBtn({ primary = false }: { primary?: boolean }) {
  const isTg = useIsTelegram();
  const via = isTg ? 'Telegram' : 'MAX';
  return <ExtBtn primary={primary} big={primary} href="/auth/login" icon={LogIn} title="Войти на сайте" sub={`откроется в браузере · там же согласие и вход через ${via}`} />;
}

const SIGN_IN = new Set(['unlinked', 'outside', 'closed']);

/* ─── 04 Заявок пока нет (и все «не знаю, чьи брони») ──────────────────── */
/** Повторный запрос на тех же экранах: «Повторить» — после сбоя, «Обновить» — когда подпись устарела. */
function RetryBtn({ onClick, label, sub }: { onClick: () => void; label: string; sub: string }) {
  return (
    <button type="button" className="btn p big" onClick={onClick} data-retry>
      <RefreshCw size={24} aria-hidden className="ic" />
      <span>{label}<small>{sub}</small></span>
    </button>
  );
}

export function NoTripScreen({ reason, onRetry }: { reason: 'none' | 'unlinked' | 'outside' | 'closed' | 'expired' | 'failed'; onRetry?: () => void }) {
  const isTg = useIsTelegram();
  const head = {
    none: { t: 'Заявок пока нет', s: 'Выберите тур или попросите Кузьмича подобрать вариант в чате. Заявка — не бронь: Ведар не берёт оплату, даты и детали подтверждает местный оператор.' },
    unlinked: {
      t: 'Пока не видим ваши заявки',
      s: isTg
        ? 'Привяжите этот аккаунт Telegram к профилю Ведара на сайте или пришлите код заявки в чат Кузьмича — поездка и ваучер появятся здесь.'
        : 'Привяжите этот аккаунт MAX к профилю Ведара на сайте или пришлите код заявки в чат Кузьмича — поездка и ваучер появятся здесь.',
    },
    outside: {
      t: 'Откройте приложение из чата Кузьмича',
      s: isTg
        ? 'Ваши заявки и ваучер открываются внутри Telegram — перейдите из чата Кузьмича (@kuzmichai_bot). В браузере они доступны в кабинете на vedarai.ru.'
        : 'Ваши заявки и ваучер открываются внутри MAX — перейдите из чата Кузьмича (@id4101147649_bot). В браузере они доступны в кабинете на vedarai.ru.',
    },
    closed: { t: 'Брони — в кабинете на сайте', s: 'Список броней здесь сейчас не открылся. Ваши брони и ваучеры есть в кабинете на сайте после входа.' },
    expired: { t: 'Откройте приложение заново', s: 'Подпись мессенджера устарела. Нажмите «Обновить»; если не помогло, закройте приложение и откройте его из чата бота ещё раз.' },
    failed: { t: 'Список броней не загрузился', s: 'Это сбой на нашей стороне, а не «заявок нет». Нажмите «Повторить» или попробуйте через минуту.' },
  }[reason];
  return (
    <Screen title="Заявка на тур" back="/m">
      <h1 className="t">{head.t}</h1>
      <p className="sub">{head.s}</p>
      {onRetry && reason === 'failed' && <RetryBtn onClick={onRetry} label="Повторить" sub="загрузить брони ещё раз" />}
      {onRetry && reason === 'expired' && <RetryBtn onClick={onRetry} label="Обновить" sub="запросить брони заново" />}
      {SIGN_IN.has(reason) && <SignInBtn primary />}
      <ExtBtn primary={!SIGN_IN.has(reason) && reason !== 'failed' && reason !== 'expired'} big={!SIGN_IN.has(reason) && reason !== 'failed' && reason !== 'expired'} href="/catalog" icon={MapIcon} title="Выбрать тур на сайте" sub="откроется в браузере" />
      <ExtBtn href="/request" icon={FileText} title="Не знаете, какой тур?" sub="заявка на подбор · откроется в браузере" />
      <BotBtn icon={MessageCircle} title="Уже оставляли заявку?" sub="пришлите её код в чат бота — она появится в «Моей поездке» бота" />
    </Screen>
  );
}

function SituationLine({ s, today }: { s: MiniappSituation; today: boolean }) {
  if (s.kind === 'later') {
    return <Alert kind="am" title={`Погода и закрытия — за ${s.days} дней до поездки`} text="Обстановку по месту тура покажем ближе к дате. Это не значит, что спокойно." />;
  }
  if (s.kind === 'unchecked') {
    return <Alert kind="am" title={today ? 'Обстановка на сегодня' : 'Обстановка на дату поездки'} text="Сейчас не проверил — это не значит, что всё спокойно." />;
  }
  if (s.kind === 'line') {
    return <Alert kind="am" title={today ? 'Обстановка на сегодня' : `Обстановка на ${ruDay(s.date)}`} text={`По данным Ведара ${s.text}`} source="Решение о выезде принимает оператор" />;
  }
  return null;
}

/* Выбранная из «Других броней» бронь — только в памяти страницы: номер брони
   в адрес не кладётся (то же правило, что у POST ваучера). */
let pickedRef: string | null = null;
export const pickTrip = (ref: string | null) => { pickedRef = ref; };
export function pickedTrip(items: MiniappTripItem[]): MiniappTripItem | null {
  return (pickedRef && items.find((i) => i.ref === pickedRef)) || null;
}

function OtherTrips({ items, primary, onPick }: { items: MiniappTripItem[]; primary: MiniappTripItem; onPick: (ref: string) => void }) {
  const rest = items.filter((i) => i.ref !== primary.ref);
  if (rest.length === 0) return null;
  return (
    <div className="card" data-other-trips>
      <h2>Другие брони</h2>
      {rest.map((i) => (
        <Link key={i.ref} href="/m/trip" className="lk other-trip" data-other-trip onClick={() => { pickTrip(i.ref); onPick(i.ref); }}
          style={{ display: 'block', padding: '8px 0' }}>
          <b>{i.tour}</b>{i.date ? ' · ' + ruDay(i.date) : ''}<br />
          <span className="sm">{i.human}{i.voucher ? ' · открыть поездку и ваучер →' : ' · открыть поездку →'}</span>
        </Link>
      ))}
    </div>
  );
}

const CHAT = <BotBtn icon={MessageCircle} title="Чат с оператором" sub="сменить дату, отменить — в боте" />;

/* ─── 05a / 05 / 05b ───────────────────────────────────────────────────── */
export function TripScreen({ items }: { items: MiniappTripItem[] }) {
  const [pick, setPick] = useState<string | null>(pickedRef);
  const want = pick ?? pickedRef;
  const it = (want && items.find((i) => i.ref === want)) || primaryItem(items);
  if (!it) return <NoTripScreen reason="none" />;
  const call = it.operatorPhone ? <TelOperator phone={it.operatorPhone} /> : null;

  if (it.state === 'day') {
    return (
      <Screen title="Сегодня тур" back="/m">
        <MiniAppCall112 compact />
        <h1 className="t">Сегодня: {it.tour}</h1>
        <p className="sub">Время и место сбора назначает оператор.</p>
        {call}
        <SituationLine s={it.situation} today />
        {it.voucher && <Btn href="/m/voucher" icon={Ticket} title="Ваучер" sub="показать гиду" />}
        {CHAT}
        <p className="sm">Вернулись — сообщите оператору в чате. Решение о выезде принимает оператор.</p>
        <OtherTrips items={items} primary={it} onPick={setPick} />
      </Screen>
    );
  }
  if (it.state === 'confirmed') {
    return (
      <Screen title="Моя поездка" back="/m">
        <span className="pill"><Check size={16} aria-hidden className="ic" />Подтверждена оператором</span>
        <h1 className="t" style={{ marginTop: 10 }}>{it.tour}</h1>
        {it.date && <p className="sub">Поездка {ruDay(it.date)}</p>}
        <p className="sm">Время и место сбора назначает оператор.</p>
        {call}
        {it.voucher && <Btn href="/m/voucher" icon={Ticket} title="Ваучер" sub="показать гиду при встрече" />}
        {CHAT}
        <SituationLine s={it.situation} today={false} />
        <p className="sm">Оплата — оператору напрямую, он скажет как. Через Ведар оплаты нет.</p>
        <OtherTrips items={items} primary={it} onPick={setPick} />
      </Screen>
    );
  }
  const waiting = it.state === 'waiting';
  const kmchNow = waiting ? kamchatkaNowHHMM() : '';
  return (
    <Screen title="Моя поездка" back="/m">
      <span className={waiting ? 'pill in' : 'pill mu'}><Clock size={16} aria-hidden className="ic" />{waiting ? 'Ждём ответа оператора' : 'Бронь закрыта'}</span>
      <h1 className="t" style={{ marginTop: 10 }}>{it.tour}</h1>
      {it.date && <p className="sub">Заявка на {ruDay(it.date)}</p>}
      <Alert
        kind="in"
        title={waiting ? 'Заявка на рассмотрении' : 'Статус'}
        text={waiting
          ? `${it.human} Сейчас на Камчатке ${kmchNow} — партнёр обычно отвечает в рабочие часы по камчатскому времени. Заявка — не бронь: оплаты на сайте нет, детали подтверждает партнёр. Как только оператор ответит, Кузьмич напишет вам в чат MAX.`
          : it.human}
      />
      {waiting
        ? <BotBtn primary big icon={MessageCircle} title="Написать оператору" sub="сменить дату или отменить — там же" />
        : <ExtBtn primary big href="/catalog" icon={MapIcon} title="Выбрать тур на сайте" sub="откроется в браузере" />}
      <p className="sm">Решение о выезде принимает оператор.</p>
      <OtherTrips items={items} primary={it} onPick={setPick} />
    </Screen>
  );
}

export function TelOperator({ phone }: { phone: string }) {
  const tel = phone.replace(/[^0-9+]/g, '');
  return (
    <a className="btn p big" href={`tel:${tel}`} data-operator-call>
      <Phone size={24} aria-hidden className="ic" />
      <span>Позвонить оператору<small>{phone}</small></span>
    </a>
  );
}

/** Высота заглушки — с экран «Моей поездки» (плашка, тур, звонок, чат): данные приходят без скачка. */
function Loading({ title }: { title: string }) {
  return <Screen title={title} back="/m"><Skeleton label="Загружаю…" height={280} bars={3} /></Screen>;
}

export function TripRoute({ view, onRetry }: { view: TripView; onRetry?: () => void }) {
  if (view.kind === 'loading') return <Loading title="Моя поездка" />;
  if (view.kind === 'ok') return <TripScreen items={view.items} />;
  return <NoTripScreen reason={view.kind} onRetry={onRetry} />;
}

export function TripPage() {
  const { view, retry } = useMyTripRetry();
  return <TripRoute view={view} onRetry={retry} />;
}

/* ─── 06 Ваучер ────────────────────────────────────────────────────────── */
type PdfState = 'idle' | 'loading' | 'opened' | 'failed' | 'expired';
type ChatSendState = 'idle' | 'sending' | 'sent' | 'expired' | 'no_max' | 'failed';

export function VoucherScreen({ item, others = [], onPick }: { item: MiniappTripItem | null; others?: MiniappTripItem[]; onPick?: (ref: string) => void }) {
  const { launch } = useMiniApp();
  const isTg = useIsTelegram();
  const [pdf, setPdf] = useState<PdfState>('idle');
  const [chatSend, setChatSend] = useState<ChatSendState>('idle');
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const busy = useRef(false);
  const sendBusy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; setFileUrl((old) => { if (old) URL.revokeObjectURL(old); return null; }); };
  }, []);

  const open = async () => {
    if (!item || busy.current) return;
    busy.current = true;
    setPdf('loading');
    try {
      const res = await fetch('/api/miniapp/voucher', {
        method: 'POST',
        headers: { ...(launch ? miniappHeaders(launch) : {}), 'content-type': 'application/json' },
        body: JSON.stringify({ ref: item.ref }),
        cache: 'no-store',
        credentials: 'include',
      });
      if (res.status === 401) {
        const body = (await res.json().catch((err: unknown) => { logSwallowedFailure('miniapp/voucher', 'ответ отказа не разобрался', err); return null; })) as { outcome?: string } | null;
        return setPdf(body?.outcome === 'forbidden' ? 'expired' : 'failed');
      }
      if (!res.ok) return setPdf('failed');
      // Файл — только в памяти страницы: ни адреса с токеном, ни копии в кэше.
      const url = URL.createObjectURL(await res.blob());
      // Экран успели переключить на другую бронь — прежний PDF не открываем.
      if (!alive.current) {
        URL.revokeObjectURL(url);
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vedar-voucher.pdf';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Ссылку на файл держим на экране: если скачивание blob: в WebView MAX
      // не сработало, турист открывает PDF отдельным нажатием (жест пользователя).
      setFileUrl((old) => { if (old) URL.revokeObjectURL(old); return url; });
      setPdf('opened');
    } catch (err) {
      logSwallowedFailure('miniapp/voucher', 'ваучер не открылся', err);
      setPdf('failed');
    } finally {
      busy.current = false;
    }
  };

  const sendToChat = async () => {
    if (!item || sendBusy.current) return;
    sendBusy.current = true;
    setChatSend('sending');
    try {
      const res = await fetch('/api/miniapp/voucher', {
        method: 'POST',
        headers: { ...(launch ? miniappHeaders(launch) : {}), 'content-type': 'application/json' },
        body: JSON.stringify({ ref: item.ref, action: 'send_to_chat' }),
        cache: 'no-store',
        credentials: 'include',
      });
      const body = (await res.json().catch((err: unknown) => {
        logSwallowedFailure('miniapp/voucher', 'ответ отправки в чат не разобрался', err);
        return null;
      })) as { outcome?: string } | null;
      if (!alive.current) return;
      if (res.ok && body?.outcome === 'sent') return setChatSend('sent');
      if (res.status === 401 && body?.outcome === 'forbidden') return setChatSend('expired');
      if (res.status === 400 && (body?.outcome === 'no_max_user_id' || body?.outcome === 'max_only')) {
        return setChatSend('no_max');
      }
      setChatSend('failed');
    } catch (err) {
      logSwallowedFailure('miniapp/voucher', 'ваучер не отправился в чат MAX', err);
      if (alive.current) setChatSend('failed');
    } finally {
      sendBusy.current = false;
    }
  };

  if (!item) {
    return (
      <Screen title="Ваучер" back="/m/trip">
        <h1 className="t">Ваучера пока нет</h1>
        <p className="sub">Ваучер появляется, когда оператор подтвердит бронь.</p>
        <Btn href="/m/trip" icon={Ticket} title="Моя поездка" />
      </Screen>
    );
  }
  return (
    <Screen title="Ваучер" back="/m/trip">
      <Alert kind="am" title="Личные данные, не показывайте экран посторонним" text="Ваучер открывается только владельцу брони." />
      <p className="sub">Покажите гиду или оператору при встрече. При себе — документ, удостоверяющий личность.</p>
      <button type="button" className="btn p big" onClick={open} disabled={pdf === 'loading'}>
        <FileText size={24} aria-hidden className="ic" />
        <span>{pdf === 'loading' ? 'Открываю ваучер…' : 'Открыть ваучер (PDF)'}<small>полный документ с данными брони</small></span>
      </button>
      {!isTg && (
        <button type="button" className="btn big" onClick={sendToChat} disabled={chatSend === 'sending'} data-voucher-send-chat>
          {chatSend === 'sent' ? <Check size={24} aria-hidden className="ic" /> : <Send size={24} aria-hidden className="ic" />}
          <span>
            {chatSend === 'sending' ? 'Отправляю в чат Кузьмича…' : chatSend === 'sent' ? 'Отправил в чат Кузьмича' : 'Прислать ваучер в чат MAX'}
            <small>PDF сохранится в диалоге с ботом и откроется без связи</small>
          </span>
        </button>
      )}
      {chatSend === 'sent' && (
        <Alert kind="in" title="Отправил в чат Кузьмича" text="PDF-ваучер уже в вашем личном чате с ботом MAX — он откроется в любом телефоне и останется доступен офлайн." />
      )}
      {chatSend === 'no_max' && (
        <Alert kind="am" title="Чат MAX не привязан" text="Не нашли ваш аккаунт MAX для отправки в чат. Откройте PDF выше или привяжите MAX в профиле на сайте." source={<ExtLink className="lk" href="/hub/tourist/bookings">Мои брони на сайте ↗</ExtLink>} />
      )}
      {chatSend === 'expired' && (
        <Alert kind="am" title="Откройте приложение заново" text="Подпись мессенджера устарела: закройте приложение и откройте его из чата бота." />
      )}
      {chatSend === 'failed' && (
        <Alert kind="am" title="Не удалось отправить в чат MAX" text="Повторите через минуту или откройте PDF выше." source={<ExtLink className="lk" href="/hub/tourist/bookings">Мои брони на сайте ↗</ExtLink>} />
      )}
      {pdf === 'failed' && <Alert kind="am" title="Ваучер не открылся" text="Повторите через минуту. Ваучер есть и в кабинете на сайте." source={<ExtLink className="lk" href="/hub/tourist/bookings">Мои брони на сайте ↗</ExtLink>} />}
      {pdf === 'expired' && <Alert kind="am" title="Откройте приложение заново" text="Подпись мессенджера устарела: закройте приложение и откройте его из чата бота." />}
      {pdf === 'opened' && fileUrl && (
        // Показ прямо на экране: скачивание blob: и переход по blob:-ссылке в
        // WebView MAX часто не срабатывают, а встроенный просмотр остаётся в
        // текущем окне. Если WebView не показывает PDF, ниже остаётся ссылка
        // «Мои брони на сайте».
        <iframe className="card" title="PDF-ваучер" src={fileUrl} data-voucher-file
          style={{ width: '100%', height: '70vh', border: 0, padding: 0 }} />
      )}
      {pdf === 'opened' && fileUrl && (
        <a className="btn" href={fileUrl} target="_blank" rel="noopener" data-voucher-open>
          <FileText size={22} aria-hidden className="ic" />
          <span>Открыть PDF отдельным окном<small>если выше пусто</small></span>
        </a>
      )}
      {pdf === 'opened' && <p className="sm">Файл не появился? Ваучер есть в кабинете на сайте: <ExtLink className="lk" href="/hub/tourist/bookings">Мои брони ↗</ExtLink></p>}
      {others.length > 0 && (
        <div className="card" data-voucher-others>
          <h2>Ваучеры других броней</h2>
          {others.map((o) => (
            <button key={o.ref} type="button" className="btn" data-voucher-other disabled={pdf === 'loading'} onClick={() => { setPdf('idle'); setChatSend('idle'); onPick?.(o.ref); }}>
              <Ticket size={22} aria-hidden className="ic" />
              <span>{o.tour}<small>{o.date ? ruDay(o.date) : 'дата уточняется'}</small></span>
            </button>
          ))}
        </div>
      )}
      <p className="sm">Без связи ваучер не откроется: копия на телефоне пока не сохраняется.</p>
      <details className="card" style={{ padding: '0 16px' }}>
        <summary>Что в ваучере</summary>
        <div style={{ padding: '0 0 14px' }}>
          <dl className="dl">
            <dt>Статус</dt><dd>{item.state === 'closed' ? item.human : 'Подтверждена'}</dd>
            <dt>Тур</dt><dd>{item.tour}</dd>
            {item.date && <><dt>Дата</dt><dd>{ruDay(item.date)}</dd></>}
            <dt>Сбор</dt><dd>назначает оператор</dd>
          </dl>
          <p className="sm" style={{ marginTop: 10 }}>В PDF также сумма и число участников — только в файле, на этом экране их нет.</p>
        </div>
      </details>
    </Screen>
  );
}

export function VoucherRoute({ view, onRetry }: { view: TripView; onRetry?: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  if (view.kind === 'loading') return <Loading title="Ваучер" />;
  if (view.kind !== 'ok') return <NoTripScreen reason={view.kind} onRetry={onRetry} />;
  const withVoucher = view.items.filter((i) => i.voucher);
  const want = pick ?? pickedRef;
  const it = (want && withVoucher.find((i) => i.ref === want)) || primaryItem(withVoucher);
  const others = it ? withVoucher.filter((i) => i.ref !== it.ref) : [];
  return <VoucherScreen key={it?.ref ?? 'none'} item={it} others={others} onPick={(ref) => { pickTrip(ref); setPick(ref); }} />;
}

export function VoucherPage() {
  const { view, retry } = useMyTripRetry();
  return <VoucherRoute view={view} onRetry={retry} />;
}
