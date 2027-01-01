'use client';

/**
 * P1b (блок 2 MAX): экраны ролей — гид, туроператор, жильё, перевозчик/прокат —
 * и единый календарь в 1 тап. Данные — /api/miniapp/partner по сессии
 * мини-приложения (4 часа, P1a). Гость или не партнёр видит понятное
 * гостевое состояние со ссылкой на вход, без ошибок.
 *
 * Гид: у выезда обе кнопки связи — «Написать» (чат в MAX) и «Позвонить»
 * (прямая правка владельца 22.12: «2 позвонить и написать»).
 * Размер группы и «проверенный оператор» здесь не показываются.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Phone, LogIn, ExternalLink } from 'lucide-react';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { miniAppLaunch } from '@/lib/miniapp/bridge';
import { Screen, Skeleton, ruDay } from './ui';
import { loadMe } from './me';
import { BotLink, ExtLink } from './links';
import { OperatorToday } from './operator-today';

export type PartnerRole = 'guide' | 'operator' | 'stay' | 'carrier';
type DayState = 'open' | 'closed' | 'busy' | 'trip' | 'booked';
interface Day { date: string; state: DayState }
interface Resource { id: string; title: string }
interface RentalCar { id: string; title: string; days: Array<{ date: string; busy: boolean }> }
interface Vehicle { id: string; title: string; kind: string; active: boolean }
interface WaitingItem { id: string; resource: string; title: string; date: string; closed: boolean }
interface GuideToday { tour: string; meetingPoint: string | null; operatorName: string | null; operatorPhone: string | null }
export interface PartnerView {
  outcome: 'ok' | 'guest' | 'not_partner' | 'failed';
  role: PartnerRole;
  today: string;
  month: string;
  resources: Resource[];
  selected: string | null;
  days: Day[];
  counts: Record<string, number>;
  guideToday?: GuideToday | null;
  waiting?: WaitingItem[];
  vehicles?: Vehicle[];
  rental?: { from: string; cars: RentalCar[]; editable: boolean };
}

const TITLES: Record<PartnerRole, string> = {
  guide: 'Кабинет гида', operator: 'Туроператор', stay: 'Жильё · Календарь', carrier: 'Перевозчик и прокат',
};
const ROLE_NAMES: Record<PartnerRole, string> = {
  guide: 'гид', operator: 'туроператор', stay: 'жильё', carrier: 'перевозчик или прокат',
};
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const WD_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

export function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return (MONTHS[(m ?? 1) - 1] ?? '') + ' ' + y;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Пустые клетки до первого дня (неделя с понедельника) и дни месяца. */
export function monthGrid(month: string): Array<string | null> {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= last; d++) cells.push(month + '-' + String(d).padStart(2, '0'));
  return cells;
}

function ruShort(day: string): string {
  const d = new Date(day + 'T00:00:00Z');
  return WD_SHORT[d.getUTCDay()] + ' ' + d.getUTCDate();
}

function parseView(body: unknown, role: PartnerRole): PartnerView | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Partial<PartnerView>;
  if (b.outcome !== 'ok' && b.outcome !== 'guest' && b.outcome !== 'not_partner' && b.outcome !== 'failed') return null;
  return {
    outcome: b.outcome, role,
    today: typeof b.today === 'string' ? b.today : new Date().toISOString().slice(0, 10),
    month: typeof b.month === 'string' ? b.month : new Date().toISOString().slice(0, 7),
    resources: Array.isArray(b.resources) ? b.resources : [],
    selected: typeof b.selected === 'string' ? b.selected : null,
    days: Array.isArray(b.days) ? b.days : [],
    counts: b.counts && typeof b.counts === 'object' ? b.counts : {},
    guideToday: b.guideToday ?? null,
    waiting: Array.isArray(b.waiting) ? b.waiting : [],
    vehicles: Array.isArray(b.vehicles) ? b.vehicles : [],
    rental: b.rental,
  };
}

let sessionReady: Promise<unknown> | null = null;

/**
 * Диплинк startapp на экран роли уходит с /m раньше, чем старт обменяет подпись
 * MAX на сессию. Поэтому экран роли сам один раз зовёт /api/miniapp/me
 * (POST с подписью выдаёт cookie vedar_miniapp на 4 часа), потом читает кабинет.
 */
export function ensureSession(): Promise<unknown> {
  if (!sessionReady) {
    sessionReady = (async () => {
      const t0 = Date.now();
      while (!miniAppLaunch() && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 100));
      return loadMe();
    })().then((me) => {
      // Неудачная попытка (мост опоздал, сеть) не запоминается — следующий запрос попробует снова.
      if (!me) sessionReady = null;
      return me;
    });
  }
  return sessionReady;
}

async function loadView(role: PartnerRole, month: string | null, resource: string | null): Promise<PartnerView> {
  await ensureSession();
  const p = new URLSearchParams({ role });
  if (month) p.set('month', month);
  if (resource) p.set('resource', resource);
  try {
    const res = await fetch('/api/miniapp/partner?' + p.toString(), { cache: 'no-store', credentials: 'include' });
    const v = res.ok ? parseView(await res.json(), role) : null;
    if (v) return v;
  } catch (err) {
    logSwallowedFailure('miniapp/partner', 'экран роли не загрузился', err);
  }
  const t = new Date().toISOString().slice(0, 10);
  return { outcome: 'failed', role, today: t, month: month ?? t.slice(0, 7), resources: [], selected: null, days: [], counts: {} };
}

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; outcome: string }> {
  try {
    const res = await fetch('/api/miniapp/partner', {
      method: 'POST', cache: 'no-store', credentials: 'include',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => null)) as { outcome?: string } | null;
    return { ok: res.ok && j?.outcome === 'saved', outcome: j?.outcome ?? 'failed' };
  } catch (err) {
    logSwallowedFailure('miniapp/partner', 'отметка не сохранилась', err);
    return { ok: false, outcome: 'failed' };
  }
}

const LEGEND: Record<PartnerRole, Array<[DayState, string]>> = {
  guide: [['open', 'Свободно'], ['trip', 'Есть выезд'], ['closed', 'Закрыт мной']],
  operator: [['open', 'Открыт'], ['trip', 'Есть заявки'], ['closed', 'Стоп-продажи']],
  stay: [['open', 'Свободно'], ['busy', 'Занято'], ['booked', 'Бронь']],
  carrier: [['open', 'Свободна'], ['busy', 'Занята'], ['trip', 'Заявка «Беру»']],
};

const MARK: Partial<Record<DayState, string>> = { closed: '×', busy: 'занято', booked: 'бронь', trip: '•' };

/** Единый календарь в 1 тап: тап по дню переключает доступность. */
export function TapCalendar({ role, month, days, today, busy, onMonth, onTap }: {
  role: PartnerRole; month: string; days: Day[]; today: string; busy: boolean;
  onMonth: (m: string) => void; onTap: (d: Day) => void;
}) {
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const cells = useMemo(() => monthGrid(month), [month]);
  return (
    <div className="vcal" data-miniapp-calendar={role}>
      <div className="vcal-nav">
        <button type="button" aria-label="Предыдущий месяц" onClick={() => onMonth(shiftMonth(month, -1))}><ChevronLeft size={22} aria-hidden /></button>
        <b aria-live="polite">{monthTitle(month)}</b>
        <button type="button" aria-label="Следующий месяц" onClick={() => onMonth(shiftMonth(month, 1))}><ChevronRight size={22} aria-hidden /></button>
      </div>
      <div className="vcal-grid" role="grid">
        {WD.map((w) => <span key={w} className="vcal-wd" aria-hidden>{w}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={'e' + i} />;
          const day = byDate.get(d) ?? { date: d, state: 'open' as DayState };
          const past = d < today;
          const locked = past || day.state === 'booked';
          const label = LEGEND[role].find(([s]) => s === day.state)?.[1] ?? '';
          return (
            <button
              key={d} type="button" disabled={locked || busy}
              className={'vcal-d s-' + day.state + (d === today ? ' td' : '')}
              aria-label={Number(d.slice(8)) + ' ' + monthTitle(month).toLowerCase() + ', ' + label.toLowerCase()}
              aria-pressed={day.state === 'closed' || day.state === 'busy'}
              data-date={d} data-state={day.state}
              onClick={() => onTap(day)}
            >
              <span>{Number(d.slice(8))}</span>
              {MARK[day.state] && <small aria-hidden>{MARK[day.state]}</small>}
            </button>
          );
        })}
      </div>
      <div className="vcal-legend">
        {LEGEND[role].map(([s, t]) => <span key={s}><i className={'s-' + s} aria-hidden />{t}</span>)}
      </div>
    </div>
  );
}

/**
 * P1c, блок 4: «Нет мест → закрыть эту дату». У заявки, ждущей ответа, кнопка
 * «Нет мест» сразу предлагает в 1 тап закрыть её дату в календаре, чтобы новые
 * заявки на эту дату не приходили. Ответ туристу остаётся в чате бота.
 * Закрытие идемпотентно (повторный тап не открывает дату), кнопка блокируется
 * на время записи.
 */
function WaitingRequests({ role, items, own, busy, onClose }: {
  role: PartnerRole; items: WaitingItem[]; own: Set<string>; busy: boolean; onClose: (w: WaitingItem) => Promise<void>;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  // Жильё: список объектов ограничен активными и 30 штуками — заявки своих
  // неактивных объектов не прячем (закрытие всё равно проверяет владение).
  const list = role === 'stay' ? items : items.filter((w) => own.has(w.resource));
  if (list.length === 0) return null;
  const what = role === 'stay' ? 'объекта' : 'тура';
  return (
    <div className="card" data-miniapp-waiting>
      <h2>Заявки ждут ответа · {list.length}</h2>
      <p className="sm">Ответить туристу можно в чате бота. Если мест нет — нажмите «Нет мест» и закройте эту дату в календаре.</p>
      {list.map((w) => (
        <div key={w.id} className="vwait" data-waiting-item style={{ padding: '10px 0', borderTop: '1px solid var(--vm-line, rgba(0,0,0,.08))' }}>
          <p style={{ margin: 0 }}><b>{w.title}</b> · {ruDay(w.date)}</p>
          {w.closed ? (
            <p className="sm" data-waiting-closed>✓ Эта дата уже закрыта в календаре</p>
          ) : asking === w.id ? (
            <div data-waiting-ask>
              <p className="sm">Закрыть {ruDay(w.date)} в календаре {what}, чтобы новые заявки на эту дату не приходили?</p>
              <div className="vacts">
                <button type="button" className="btn p" disabled={busy} data-close-date
                  onClick={() => { void onClose(w).then(() => setAsking(null)); }}>
                  <span>Закрыть эту дату в календаре</span>
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => setAsking(null)}><span>Не закрывать</span></button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn" disabled={busy} data-no-seats onClick={() => setAsking(w.id)}>
              <span>Нет мест</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function GuestState({ role, outcome }: { role: PartnerRole; outcome: PartnerView['outcome'] }) {
  const text = outcome === 'failed'
    ? 'Кабинет сейчас не загрузился. Это не значит, что данных нет, — обновите экран чуть позже.'
    : outcome === 'not_partner'
      ? 'Этот MAX пока не привязан к кабинету «' + ROLE_NAMES[role] + '». Привяжите его в чате бота Кузьмича или войдите на сайте.'
      : 'Кабинет открывается внутри MAX после входа. Откройте мини-приложение из чата бота Кузьмича или войдите на сайте.';
  return (
    <div className="card" data-miniapp-guest={outcome}>
      <h2>{outcome === 'failed' ? 'Не загрузилось' : 'Нужен вход партнёра'}</h2>
      <p>{text}</p>
      <div style={{ marginTop: 10 }}>
        <BotLink className="btn"><MessageCircle size={22} aria-hidden className="ic" /><span>Открыть чат бота в MAX</span></BotLink>
        <ExtLink className="btn" href="/auth/login"><LogIn size={22} aria-hidden className="ic" /><span>Войти на сайте<small>откроется в браузере</small></span><ExternalLink size={18} aria-hidden className="e" /></ExtLink>
      </div>
    </div>
  );
}

function Stats({ items }: { items: Array<[number | undefined, string]> }) {
  return (
    <div className="vstats">
      {items.map(([n, t]) => <div key={t}><b>{typeof n === 'number' ? n : '—'}</b><span>{t}</span></div>)}
    </div>
  );
}

function Chips({ items, selected, allLabel, onPick }: { items: Resource[]; selected: string | null; allLabel?: string; onPick: (id: string | null) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="vchips" role="group" aria-label="Выбор">
      {allLabel && <button type="button" className={selected === null ? 'on' : ''} onClick={() => onPick(null)}>{allLabel}</button>}
      {items.map((r) => <button key={r.id} type="button" className={selected === r.id ? 'on' : ''} onClick={() => onPick(r.id)}>{r.title}</button>)}
    </div>
  );
}

/** Почему выездов не видно: вход, привязка и сбой — разные ответы (§4.0). */
const TRIPS_UNKNOWN = {
  guest: 'Выезды видны после входа.',
  not_partner: 'Выезды видны, когда к аккаунту привязан кабинет гида.',
  failed: 'Выезды не загрузились.',
};

function GuideTodayCard({ g, unknown = null }: { g: GuideToday | null | undefined; unknown?: string | null }) {
  const hasTrip = !!g && g.tour !== '';
  return (
    <div className="card" data-miniapp-guide-today>
      <h2>Мой выезд сегодня</h2>
      {hasTrip ? (
        <>
          <p className="vtour">{g!.tour}</p>
          <p className="sm">{g!.meetingPoint ? 'Сбор: ' + g!.meetingPoint : 'Время и место сбора назначает оператор'}</p>
        </>
      ) : (
        <p className="sm">{unknown ? unknown : g?.operatorName ? 'Сегодня назначенных выездов нет. Ваш оператор: ' + g.operatorName + '.' : 'Сегодня назначенных выездов нет.'}</p>
      )}
      <div className="vacts">
        <BotLink className="btn" data-guide-write><MessageCircle size={20} aria-hidden className="ic" /><span>Написать</span></BotLink>
        {g?.operatorPhone ? (
          <a className="btn" href={'tel:' + g.operatorPhone} data-guide-call><Phone size={20} aria-hidden className="ic" /><span>Позвонить</span></a>
        ) : (
          <BotLink className="btn" data-guide-call data-guide-call-via-bot><Phone size={20} aria-hidden className="ic" /><span>Позвонить<small>номер — в чате бота</small></span></BotLink>
        )}
        <Link className="btn" href="/m/cabinet/guide#tours" data-guide-tour><span>Тур</span></Link>
      </div>
    </div>
  );
}

function RentalGrid({ rental, busy, onTap }: { rental: NonNullable<PartnerView['rental']>; busy: boolean; onTap: (car: RentalCar, d: { date: string; busy: boolean }) => void }) {
  if (rental.cars.length === 0) return null;
  const head = rental.cars[0]!.days;
  return (
    <div className="card" data-miniapp-rental>
      <h2>Прокат · сетка на 30 дней</h2>
      <p className="sm">1 тап по клетке — отметить занято или свободно. После «Беру» в чате дни ставятся сами.</p>
      <div className="vrent">
        <table>
          <thead>
            <tr><th>Машина</th>{head.map((d) => <th key={d.date}>{ruShort(d.date)}</th>)}</tr>
          </thead>
          <tbody>
            {rental.cars.map((c) => (
              <tr key={c.id}>
                <th scope="row">{c.title}</th>
                {c.days.map((d) => (
                  <td key={d.date}>
                    <button type="button" disabled={busy} className={d.busy ? 'busy' : ''} aria-pressed={d.busy}
                      aria-label={c.title + ', ' + ruShort(d.date) + (d.busy ? ', занята' : ', свободна')}
                      onClick={() => onTap(c, d)}>{d.busy ? '×' : '·'}</button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="vcal-legend"><span><i className="s-open" aria-hidden />Свободна</span><span><i className="s-busy" aria-hidden />Занята</span></div>
    </div>
  );
}

export function PartnerRoleScreen({ role }: { role: PartnerRole }) {
  const [view, setView] = useState<PartnerView | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [resource, setResource] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** На выезд есть предупреждение: главная кнопка экрана — «Перенести выезд». */
  const [warned, setWarned] = useState(false);

  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const v = await loadView(role, month, resource);
    // Ответ на прошлый месяц или прошлый выбор не затирает более новый.
    if (mine === seq.current) setView(v);
  }, [role, month, resource]);

  useEffect(() => { void reload(); }, [reload]);

  const afterWrite = async (r: { ok: boolean; outcome: string }) => {
    if (r.ok) { setNote('✓ Сохраняется автоматически'); await reload(); }
    else if (r.outcome === 'locked') setNote('Этот день закрыт бронью или Ведаром — его здесь не открыть.');
    else if (r.outcome === 'past') setNote('Прошедший день не меняется.');
    else if (r.outcome === 'guest' || r.outcome === 'not_partner') { setNote('Сессия закончилась — откройте мини-приложение заново.'); await reload(); }
    else setNote('Не сохранилось. Попробуйте ещё раз.');
    setSaving(false);
  };

  const closeWaiting = async (w: WaitingItem) => {
    setSaving(true);
    await afterWrite(await post({ role, action: 'close_date', date: w.date, resource: w.resource }));
  };
  const ownIds = new Set((view?.resources ?? []).map((r) => r.id));

  const tapDay = async (d: Day) => {
    if (!view) return;
    setSaving(true);
    const res = role === 'stay' ? view.selected : role === 'operator' ? view.selected : null;
    await afterWrite(await post({ role, action: 'toggle_day', date: d.date, ...(res ? { resource: res } : {}) }));
  };

  const ok = view?.outcome === 'ok';
  const back = '/m/cabinet';

  return (
    <Screen title={TITLES[role]} back={back}>
      {!view && <Skeleton label="Загружаю кабинет…" height={160} bars={3} />}
      {view && !ok && (
        // Без входа своих дат и выездов мы не знаем: пустой календарь с подписью
        // «Открыт» и «выездов нет» читались бы как настоящие (§4.0).
        <>
          <GuestState role={role} outcome={view.outcome} />
          {role === 'guide' && <GuideTodayCard g={null} unknown={TRIPS_UNKNOWN[view.outcome as keyof typeof TRIPS_UNKNOWN] ?? TRIPS_UNKNOWN.failed} />}
        </>
      )}
      {view && ok && role === 'guide' && (
        <>
          <GuideTodayCard g={view.guideToday} />
          <WaitingRequests role={role} items={view.waiting ?? []} own={ownIds} busy={saving} onClose={closeWaiting} />
          <div className="card" id="tours">
            <h2>Мои занятые дни{view.resources.length > 0 ? ' · все ' + view.resources.length + ' ' + (view.resources.length === 1 ? 'тур' : view.resources.length < 5 ? 'тура' : 'туров') : ''}</h2>
            <p className="sm">{view.resources.length > 0 ? '1 тап закрывает день сразу по всем вашим турам.' : 'Своих туров пока нет — дни закрываются в чате бота.'}</p>
            <TapCalendar role={role} month={view.month} days={view.days} today={view.today} busy={saving || view.resources.length === 0}
              onMonth={setMonth} onTap={(d) => void tapDay(d)} />
            <p className="sm" aria-live="polite">{note ?? '✓ Сохраняется автоматически · закрыто ' + (view.counts.closed ?? 0) + ' дн. в месяце'}</p>
          </div>
          <BotLink className="btn p"><MessageCircle size={22} aria-hidden className="ic" /><span>Открыть заявки в чате MAX</span></BotLink>
        </>
      )}
      {view && ok && role === 'operator' && (
        <>
          <h1 className="t">Сегодня у оператора</h1>
          <Stats items={[[view.counts.waiting, 'Ждут ответа'], [view.counts.today, 'Выезды сегодня'], [view.counts.tomorrow, 'Выезды завтра']]} />
          <OperatorToday onWarned={setWarned} />
          <BotLink className={warned ? 'btn' : 'btn p'}><MessageCircle size={22} aria-hidden className="ic" /><span>Ответить на заявки в чате{view.counts.waiting ? ' · ' + view.counts.waiting : ''}</span></BotLink>
          <a className="btn" href="#calendar" data-calendar-row><CalendarDays size={22} aria-hidden className="ic" /><span>Календарь занятости<small>все туры или выбранные, без повторного входа</small></span></a>
          <WaitingRequests role={role} items={view.waiting ?? []} own={ownIds} busy={saving} onClose={closeWaiting} />
          <div className="card" id="calendar">
            <h2>Календарь и стоп-продажи</h2>
            <Chips items={view.resources} selected={view.selected} allLabel="Все туры" onPick={setResource} />
            <p className="sm">Нажмите на день, чтобы поставить или снять стоп-продажи{view.selected ? ' у выбранного тура' : ' сразу по всем турам'}.</p>
            <TapCalendar role={role} month={view.month} days={view.days} today={view.today} busy={saving || view.resources.length === 0}
              onMonth={setMonth} onTap={(d) => void tapDay(d)} />
            {note && <p className="sm" aria-live="polite">{note}</p>}
          </div>
        </>
      )}
      {view && ok && role === 'stay' && (
        <>
          <Stats items={[[view.counts.waiting, 'Ждут ответа'], [view.counts.arrivalsToday, 'Заезды сегодня'], [view.counts.arrivalsTomorrow, 'Заезды завтра']]} />
          <WaitingRequests role={role} items={view.waiting ?? []} own={ownIds} busy={saving} onClose={closeWaiting} />
          <div className="card">
            <h2>{view.resources.find((r) => r.id === view.selected)?.title ?? 'Жильё'}</h2>
            {view.resources.length > 1 && <Chips items={view.resources} selected={view.selected} onPick={setResource} />}
            <p className="sm">Нажмите на день, чтобы отметить <b>Занято</b> или <b>Свободно</b>.</p>
            <TapCalendar role={role} month={view.month} days={view.days} today={view.today} busy={saving || !view.selected}
              onMonth={setMonth} onTap={(d) => void tapDay(d)} />
            <p className="sm" aria-live="polite">{note ?? '✓ Сохраняется само · занято ' + (view.counts.busy ?? 0) + ' дн. в месяце'}</p>
          </div>
          <p className="sm">Можно и просто написать в чат боту: «занято с 12 по 15 июля» — календарь обновится сам.</p>
          <BotLink className="btn p"><MessageCircle size={22} aria-hidden className="ic" /><span>К заявкам в чат MAX{view.counts.waiting ? ' · ' + view.counts.waiting : ''}</span></BotLink>
        </>
      )}
      {view && ok && role === 'carrier' && (
        <>
          {(view.vehicles?.length ?? 0) > 0 && (
            <div className="card" data-miniapp-vehicles>
              <h2>Машины на линии</h2>
              <p className="sm">{view.counts.onLine ?? 0} из {view.counts.vehicles ?? 0} на линии. 1 тап снимает машину с линии (ремонт или дальний рейс).</p>
              {view.vehicles!.map((v) => (
                <button key={v.id} type="button" className="vveh" disabled={saving} aria-pressed={v.active}
                  onClick={() => { setSaving(true); void post({ role, action: 'toggle_vehicle', resource: v.id }).then(afterWrite); }}>
                  <span><b>{v.title}</b><small>{v.active ? '● На линии' : '○ Снята'}</small></span>
                  <em className={v.active ? 'on' : ''}>{v.active ? 'На линии' : 'Снята'}</em>
                </button>
              ))}
            </div>
          )}
          {view.rental && <RentalGrid rental={view.rental} busy={saving} onTap={(c, d) => { setSaving(true); void post({ role, action: 'toggle_rental', resource: c.id, date: d.date }).then(afterWrite); }} />}
          {(view.vehicles?.length ?? 0) === 0 && (view.rental?.cars.length ?? 0) === 0 && (
            <div className="card"><h2>Машин пока нет</h2><p className="sm">Добавьте машины в кабинете перевозчика или в чате бота — здесь появятся тумблеры и сетка занятости.</p></div>
          )}
          {note && <p className="sm" aria-live="polite">{note}</p>}
          <BotLink className="btn p"><MessageCircle size={22} aria-hidden className="ic" /><span>Открыть заявки в чате MAX</span></BotLink>
        </>
      )}
      <Link className="pr" href="/m?as=tourist" data-miniapp-view-toggle>Смотреть как турист</Link>
    </Screen>
  );
}
