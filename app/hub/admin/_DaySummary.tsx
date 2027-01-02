'use client';

/**
 * «За сутки» на обзоре админки (слово владельца 22.10: «в главной админской
 * панели покажи числа: люди, MCP и A2A и кол-во взаимодействий с Кузьмичом за
 * сутки»). Четыре числа за камчатские сегодня и вчера; каждое — ссылка на
 * свою подробную страницу. Число, которое не прочиталось, так и названо:
 * «не загрузилось» вместо нуля (§4.0). Правила счёта — lib/analytics/day-summary.
 *
 * С 29.12 числа слушаются переключателя периода в шапке обзора (слово владельца
 * «исправить»: он стоял над ними и ничего в них не менял). За N дней рядом стоит число
 * N дней перед ними, а если учёт тогда ещё не вёлся — это сказано словами, а не нулём.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Users, Plug, Network, MessageCircle, AlertTriangle, ArrowUpRight, Inbox, FileText } from 'lucide-react';
import type { DaySummary, Metric, SummaryDays, SummaryKey } from '@/lib/analytics/day-summary-types';
import { FUNNEL_REQUEST_KIND_RU, type FunnelRequestKind } from '@/lib/funnel/steps';

/**
 * Строка видов заявки: «бронь тура 2 · жильё 1». Неизвестный вид — как есть,
 * без перевода: выдумывать имя ему нечем (§4.0).
 */
export function requestKindLine(byKind: Record<string, number>): string {
  return Object.entries(byKind)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${FUNNEL_REQUEST_KIND_RU[k as FunnelRequestKind] ?? k} ${n}`)
    .join(' · ');
}

/**
 * «другие виды заявок в учёте с 01.12». Брони тура считались и раньше (шаг
 * booking_submitted), поэтому строка говорит только о других видах (замечание
 * Bugbot к PR 3981). Дата — самый ранний шаг request_submitted, что ещё хранится. Сначала
 * это день начала учёта, а когда старые шаги уйдут по сроку хранения
 * funnel_events, — день, раньше которого данных нет. В обоих случаях ноль раньше
 * этого дня — не факт, и слова верны (разбор свежего читателя PR 3981).
 */
export function requestsSinceLine(since: string | null): string {
  if (!since) return 'другие виды заявок в учёте ещё не появлялись';
  const [, m, d] = since.split('-');
  return `другие виды заявок в учёте с ${d}.${m}`;
}

export { surfaceLine } from '@/lib/kuzmich/chat-source';
import { surfaceLine } from '@/lib/kuzmich/chat-source';

/** Ответ без поля (прежний сервер) — не ноль, а «не загрузилось» (§4.0). */
const NOT_LOADED = { ok: false as const, error: 'не загрузилось' };

const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** С чем сравнить: число прежнего окна или слова, почему сравнения нет (§4.0). */
export function previousLine(data: DaySummary, key: SummaryKey, previous: number): { text: string; comparable: boolean } {
  const days = data.days ?? 1;
  if (days === 1) return { text: `вчера ${previous}`, comparable: true };
  if (!data.starts) return { text: 'сравнение не прочиталось', comparable: false };
  const start = data.starts[key];
  if (!start) return { text: 'сравнить не с чем: полного учёта ещё нет', comparable: false };
  if (start > data.yesterday) return { text: `сравнить не с чем: полный учёт с ${ddmm(start)}`, comparable: false };
  return { text: `прошлые ${days} дней ${previous}`, comparable: true };
}

interface Tile {
  key: SummaryKey;
  label: string;
  href: string;
  Icon: React.ComponentType<{ className?: string }>;
  metric: Metric<unknown>;
  value: (m: Extract<Metric<unknown>, { ok: true }>) => { today: number; yesterday: number; sub: string };
}

function TileView({ t, data }: { t: Tile; data: DaySummary }) {
  const m = t.metric;
  const v = m.ok ? t.value(m) : null;
  const prev = v ? previousLine(data, t.key, v.yesterday) : null;
  return (
    <Link
      href={t.href}
      className="block p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] transition-colors"
    >
      <span className="flex items-center justify-between gap-1">
        <span className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <t.Icon className="w-3.5 h-3.5" /> {t.label}
        </span>
        <ArrowUpRight className="w-3 h-3 text-[var(--text-muted)]" aria-hidden />
      </span>
      {v ? (
        <>
          <span className="block text-2xl font-semibold text-[var(--text-primary)] mt-1 tabular-nums">{v.today}</span>
          <span className="block text-[11px] text-[var(--text-secondary)]">{prev?.text}</span>
          {v.sub && v.sub.split('\n').map((line) => (
            <span key={line} className="block text-[10px] text-[var(--text-muted)] mt-0.5">{line}</span>
          ))}
        </>
      ) : (
        <span className="flex items-center gap-1 text-xs text-[var(--text-secondary)] mt-2">
          <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--warning)' }} /> не загрузилось
        </span>
      )}
    </Link>
  );
}

async function fetchSummary(days: SummaryDays): Promise<{ data: DaySummary } | { error: string }> {
  try {
    const res = await fetch(`/api/admin/analytics/day-summary?days=${days}`);
    const json = await res.json();
    if (!res.ok || !json.success) return { error: typeof json.error === 'string' ? json.error : 'Сводка не загрузилась' };
    return { data: json.data as DaySummary };
  } catch {
    return { error: 'Сводка не загрузилась — похоже, связь' };
  }
}

/** `refreshToken` меняет кнопка «Обновить» в шапке обзора: числа читаются заново. */
export default function DaySummaryStrip({ days = 1, refreshToken = 0 }: { days?: SummaryDays; refreshToken?: number }) {
  const [reload, setReload] = useState(0);
  // Ответ хранится вместе с тем, на что он ответил: число прежнего периода под новой
  // подписью не показывается ни на миг.
  const wanted = `${days}:${refreshToken}:${reload}`;
  const [answer, setAnswer] = useState<{ for: string; data?: DaySummary; error?: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetchSummary(days).then((r) => { if (alive) setAnswer({ for: wanted, ...r }); });
    return () => { alive = false; };
  }, [days, wanted]);

  const current = answer?.for === wanted ? answer : null;
  const data = current?.data;
  const error = current?.error;
  const title = days === 1 ? 'За сутки' : `За ${days} дней`;
  const load = () => setReload((n) => n + 1);

  if (error) {
    return (
      <section aria-label={title} className="flex items-start gap-2 p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--warning)' }} />
        <p className="flex-1 text-xs text-[var(--text-secondary)]">{error}</p>
        <button type="button" onClick={load} className="text-xs font-medium text-[var(--accent)]">Повторить</button>
      </section>
    );
  }
  if (!data) return <div className="ds-skeleton h-24 rounded-lg" aria-label={`${title}: загрузка`} />;

  const callers = (who: string, n: number) => (days === 1 ? `разных ${who} ${n}` : `${who} по дням ${n}`);
  const tiles: Tile[] = [
    {
      key: 'people', label: 'Люди', href: '/hub/admin/traffic', Icon: Users, metric: data.people,
      value: (m) => {
        const x = m as Extract<DaySummary['people'], { ok: true }>;
        return { today: x.today.visitors, yesterday: x.yesterday.visitors, sub: `просмотров ${x.today.views} · роботов ${x.today.bot_views}` };
      },
    },
    {
      key: 'mcp', label: 'MCP', href: '/hub/admin/mcp', Icon: Plug, metric: data.mcp,
      value: (m) => {
        const x = m as Extract<DaySummary['mcp'], { ok: true }>;
        return { today: x.today.calls, yesterday: x.yesterday.calls, sub: `вызовов · ${callers('вызывающих', x.today.callers)}` };
      },
    },
    {
      key: 'a2a', label: 'A2A', href: '/hub/admin/a2a', Icon: Network, metric: data.a2a,
      value: (m) => {
        const x = m as Extract<DaySummary['a2a'], { ok: true }>;
        return { today: x.today.requests, yesterday: x.yesterday.requests, sub: `обращений · ${callers('агентов', x.today.callers)}` };
      },
    },
    {
      key: 'kuzmich', label: 'Кузьмич', href: '/hub/admin/ai-usage?tab=kuzmich', Icon: MessageCircle, metric: data.kuzmich,
      value: (m) => {
        const x = m as Extract<DaySummary['kuzmich'], { ok: true }>;
        // Где были ответы — и сегодня, и вчера (вопрос владельца 22.10: «вчера 3
        // ответа а в переписках нету кто откуда»).
        const today = surfaceLine(x.today.by_surface);
        const yesterday = surfaceLine(x.yesterday.by_surface);
        return {
          today: x.today.answers, yesterday: x.yesterday.answers,
          sub: [today || 'ответов', yesterday && previousLine(data, 'kuzmich', 0).comparable ? `${days === 1 ? 'вчера' : 'раньше'}: ${yesterday}` : ''].filter(Boolean).join('\n'),
        };
      },
    },
    {
      // Заявки всех видов (#3951). Свои и тестовые — отдельным числом, не в общем.
      key: 'requests', label: 'Заявки', href: '/hub/admin/traffic', Icon: Inbox, metric: data.requests ?? NOT_LOADED,
      value: (m) => {
        const x = m as Extract<DaySummary['requests'], { ok: true }>;
        return {
          today: x.today.total, yesterday: x.yesterday.total,
          sub: [
            requestKindLine(x.today.by_kind) || 'заявок нет',
            `через агентов ${x.today.by_agents} · свои и тестовые ${x.today.own}`,
            requestsSinceLine(x.today.since),
          ].join('\n'),
        };
      },
    },
    {
      key: 'drafts', label: 'Черновики агентов', href: '/hub/admin/mcp', Icon: FileText, metric: data.drafts ?? NOT_LOADED,
      value: (m) => {
        const x = m as Extract<DaySummary['drafts'], { ok: true }>;
        return {
          today: x.today.created, yesterday: x.yesterday.created,
          sub: `собрано · открыто ${x.today.opened} · отправлено ${x.today.sent} · истекло ${x.today.expired}`,
        };
      },
    },
  ];

  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{title} по Камчатке</h2>
        <button type="button" onClick={load} className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-secondary)]">обновить</button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {tiles.map((t) => <TileView key={t.key} t={t} data={data} />)}
      </div>
      <p className="text-[10px] text-[var(--text-muted)]">
        {days === 1
          ? 'Сегодня — с полуночи по Камчатке до этой минуты. Люди — разные посетители без ботов и ваших заходов; кто заходил и до, и после полудня, считается дважды (суточный отпечаток).'
          : `Последние ${days} дней вместе с сегодняшним, до этой минуты; прошлые ${days} дней — те, что перед ними. Люди — посетители без ботов и ваших заходов: сумма суточных чисел, кто заходил в разные дни, посчитан в каждый из них. Так же считаются вызывающие и агенты. Полный учёт — день, с которого число считается по нынешним правилам: например, ваши заходы отделены с 03.10.`}{' '}
        MCP и A2A — без ваших вызовов и проверок,
        A2A без чтения визитки. Кузьмич — ответы на всех входах, ваши разговоры с ним в числе. Заявки — брони туров и
        записанные заявки остальных видов, без ваших и тестовых. Черновики — заявки, собранные ИИ-агентом: сколько
        человек открыл, отправил и сколько истекло без отправки. Собранных бывает больше, чем отправленных и
        истёкших вместе: черновик, который человек отправил, а исполнитель отказал (тура нет, мест нет), не
        считается ни отправленным, ни истёкшим.
      </p>
    </section>
  );
}
