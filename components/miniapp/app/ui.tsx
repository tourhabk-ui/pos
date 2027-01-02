'use client';

/**
 * Кирпичи экранов мини-приложения: шапка с «SOS · 112», карточки, строки,
 * кнопки, плашки. Красная плашка (`rd`) — только закрытие маршрута или
 * запрет МЧС, со словом и источником; обычные предупреждения — янтарные,
 * информация — синяя (правило красного, светлый набор §4).
 */
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ExternalLink, AlertTriangle, Info, Ban, CircleCheck } from 'lucide-react';
import { MiniAppCallFallback, MiniAppCoordsLine, MiniAppSosButton } from '@/components/shared/EmergencyAction';
import { BotLink, ExtLink } from './links';

type Icon = React.ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean; strokeWidth?: number }>;

export function Screen({ title, back, sosScreen = false, children }: {
  title: string; back?: string; sosScreen?: boolean; children: React.ReactNode;
}) {
  return (
    <>
      <header className="vm-h">
        {back && (
          <Link className="bk" href={back} aria-label="Назад">
            <ChevronLeft size={24} aria-hidden className="ic" />
          </Link>
        )}
        <h1>{title}</h1>
        <MiniAppSosButton />
      </header>
      <MiniAppCoordsLine onSosScreen={sosScreen} />
      <MiniAppCallFallback />
      <main>{children}</main>
    </>
  );
}

/**
 * Заглушка на время загрузки: карточка с зарезервированной высотой
 * (`minHeight`), чтобы экран не прыгал, когда придут данные (CLS). Серые
 * полосы без анимации: ни блюра, ни стекла, ни красного. Подпись остаётся
 * словами (`.sk`) — для экранных дикторов и для тех, у кого полосы не видны.
 */
export function Skeleton({ label, height, bars = 2 }: { label: string; height: number; bars?: number }) {
  return (
    <div className="skl" role="status" aria-live="polite" data-skeleton style={{ minHeight: height }}>
      <p className="sk">{label}</p>
      {Array.from({ length: bars }, (_, i) => <span key={i} className={i % 2 ? 'skb s' : 'skb'} aria-hidden="true" />)}
    </div>
  );
}

export function Alert({ kind, title, text, source, icon: I }: {
  kind: 'am' | 'in' | 'rd' | 'ok'; title: string; text?: React.ReactNode; source?: React.ReactNode; icon?: Icon;
}) {
  const Ic: Icon = I ?? (kind === 'rd' ? Ban : kind === 'in' ? Info : kind === 'ok' ? CircleCheck : AlertTriangle);
  return (
    <div className={`al ${kind}`} data-alert={kind}>
      <Ic size={22} aria-hidden className="ic" />
      <div>
        <b>{title}</b>
        {text ? <p>{text}</p> : null}
        {source ? <div className="src">{source}</div> : null}
      </div>
    </div>
  );
}

function Body({ icon: I, title, sub, tail }: { icon?: Icon; title: React.ReactNode; sub?: React.ReactNode; tail: 'chev' | 'ext' | null }) {
  return (
    <>
      {I ? <I size={24} aria-hidden className="ic" /> : null}
      <span>{title}{sub ? <small>{sub}</small> : null}</span>
      {tail === 'chev' ? <ChevronRight size={18} aria-hidden className="ic e" /> : tail === 'ext' ? <ExternalLink size={18} aria-hidden className="ic e" /> : null}
    </>
  );
}

type BtnKind = { primary?: boolean; big?: boolean };
const cls = ({ primary, big }: BtnKind) => ['btn', primary ? 'p' : '', big ? 'big' : ''].filter(Boolean).join(' ');

/** Переход внутри приложения. */
export function Btn({ href, title, sub, icon, ...k }: BtnKind & { href: string; title: string; sub?: string; icon?: Icon }) {
  return <Link className={cls(k)} href={href}><Body icon={icon} title={title} sub={sub} tail="chev" /></Link>;
}

/** Сайт во внешнем браузере. */
export function ExtBtn({ href, title, sub, icon, ...k }: BtnKind & { href: string; title: string; sub?: string; icon?: Icon }) {
  return <ExtLink className={cls(k)} href={href}><Body icon={icon} title={title} sub={sub} tail="ext" /></ExtLink>;
}

/** Чат бота в мессенджере. */
export function BotBtn({ title, sub, icon, ...k }: BtnKind & { title: string; sub?: string; icon?: Icon }) {
  return <BotLink className={cls(k)}><Body icon={icon} title={title} sub={sub} tail="chev" /></BotLink>;
}

/** Звонок по номеру из данных (`tel:`), одним нажатием. */
export function TelBtn({ phone, title, icon, ...k }: BtnKind & { phone: string; title: string; icon?: Icon }) {
  const tel = phone.replace(/[^0-9+]/g, '');
  return <a className={cls(k)} href={`tel:${tel}`} data-operator-call><Body icon={icon} title={title} sub={phone} tail={null} /></a>;
}

export interface RowItem { icon?: Icon; title: string; sub?: string; href: string; ext?: boolean }

/** Список строк в одной карточке. */
export function Rows({ items }: { items: RowItem[] }) {
  return (
    <div className="card list">
      {items.map((it) => it.ext ? (
        <ExtLink key={`${it.href}|${it.title}`} className="rl" href={it.href}><Body icon={it.icon} title={<b>{it.title}</b>} sub={it.sub} tail="ext" /></ExtLink>
      ) : (
        <Link key={`${it.href}|${it.title}`} className="rl" href={it.href}><Body icon={it.icon} title={<b>{it.title}</b>} sub={it.sub} tail="chev" /></Link>
      ))}
    </div>
  );
}

/** Время по Камчатке для подписи «данные на …». */
export function kamchatkaTime(d: Date | string | number): string {
  const date = new Date(d);
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Kamchatka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date)
    .replace('.', '');
}

/** Текущее локальное время на Камчатке («HH:MM», Asia/Kamchatka, UTC+12). */
export function kamchatkaNowHHMM(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Kamchatka',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
}

/** «11 декабря» из YYYY-MM-DD, без сдвига часового пояса. */
export function ruDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}
