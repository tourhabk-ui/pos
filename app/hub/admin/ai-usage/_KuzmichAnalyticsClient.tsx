'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  MessageSquare, RefreshCw, TrendingUp, Sparkles, Globe, ChevronDown, ChevronRight, Send, User, Copy, Check, Bot, type LucideIcon,
} from 'lucide-react';
import ChatText from '@/components/kuzmich/ChatText';
import { surfaceLine, type WebChatSource } from '@/lib/kuzmich/chat-source';
import type { ChannelStats, KuzmichChannels, TrendRow } from '@/lib/analytics/kuzmich-channels';
import type { DaySummary } from '@/lib/analytics/day-summary-types';

// ─── Types ────────────────────────────────────────────────────────────────────

interface AnalyticsData {
  channels: KuzmichChannels;
  trend: TrendRow[] | null;
  memory: { totalWithMemory: number; withNotes: number; avgSessions: number } | null;
  topActivities: Array<{ activity: string; cnt: number }> | null;
  utmSources: Array<{ source: string; cnt: number }> | null;
  /** Источники, которые не прочитались: их числа — «не прочиталось», а не ноль. */
  failed: string[];
}

interface TgChat {
  chatId: string;
  platform: string;
  userName: string;
  userMsgs: number;
  totalMsgs: number;
  firstMsg: string;
  lastMsg: string;
  /** Чат партнёра с Кузьмичом в Telegram, а не туриста. */
  partnerChat?: boolean;
}

interface WebChat {
  sessionId: string;
  userId: string | null;
  userMsgs: number;
  authenticated: boolean;
  createdAt: string;
  updatedAt: string;
  referrerSource: string | null;
  utmSource: string | null;
  /** Вход по id сессии (lib/kuzmich/chat-source): сайт, виджет партнёра или проверка. */
  source?: WebChatSource;
  /** Партнёр, на чьём сайте стоит виджет; null — не нашёлся по slug. */
  partner?: string | null;
}

/** Диалог A2A (a2a_dialogs): агент спрашивает Кузьмича. */
interface A2aChat {
  dialogKey: string;
  agent: string;
  kind: 'external' | 'registry' | 'probe' | 'self';
  turns: number;
  firstMsg: string;
  lastMsg: string;
}

type ChatType = 'tg' | 'web' | 'a2a';
type AnyChat = TgChat | WebChat | A2aChat;

const A2A_KIND_LABEL: Record<A2aChat['kind'], string | null> = {
  external: null, registry: 'реестр A2A', probe: 'проверка', self: 'свой',
};

/** Бейдж входа: цвет — токеном, подпись — словом (вопрос владельца 22.10 «кто откуда»). */
function sourceBadge(chat: AnyChat, type: ChatType): { label: string; bg: string; outline?: boolean } {
  if (type === 'tg') {
    const platform = (chat as TgChat).platform;
    if (platform === 'max') return { label: 'MAX', bg: 'var(--accent)' };
    if (platform === 'whatsapp') return { label: 'WhatsApp', bg: 'var(--success)', outline: true };
    return { label: 'TG', bg: 'var(--ocean)' };
  }
  if (type === 'a2a') return { label: 'A2A', bg: 'var(--warning)' };
  const src = (chat as WebChat).source ?? 'web';
  if (src === 'widget') return { label: 'Виджет', bg: 'var(--purple)' };
  if (src === 'probe') return { label: 'Проверка', bg: 'var(--text-muted)', outline: true };
  return { label: 'Сайт', bg: 'var(--success)' };
}

function chatName(chat: AnyChat, type: ChatType): string {
  if (type === 'tg') {
    const t = chat as TgChat;
    return t.partnerChat ? `${t.userName} · чат партнёра` : t.userName;
  }
  if (type === 'a2a') {
    const a = chat as A2aChat;
    const kind = A2A_KIND_LABEL[a.kind];
    return kind ? `${a.agent} · ${kind}` : a.agent;
  }
  const w = chat as WebChat;
  if (w.source === 'widget') return w.partner ? `сайт партнёра: ${w.partner}` : 'сайт партнёра';
  if (w.source === 'probe') return 'проверка безопасности Кузьмича';
  return w.authenticated ? 'Пользователь' : 'Гость';
}

function chatLast(chat: AnyChat, type: ChatType): string {
  if (type === 'tg') return (chat as TgChat).lastMsg;
  if (type === 'a2a') return (chat as A2aChat).lastMsg;
  return (chat as WebChat).updatedAt;
}

function chatCount(chat: AnyChat, type: ChatType): string {
  if (type === 'a2a') return `${(chat as A2aChat).turns} вопр.`;
  return `${type === 'tg' ? (chat as TgChat).userMsgs : (chat as WebChat).userMsgs} сообщ.`;
}

function chatKey(chat: AnyChat, type: ChatType): string {
  if (type === 'tg') return `tg:${(chat as TgChat).platform}:${(chat as TgChat).chatId}`;
  if (type === 'a2a') return `a2a:${(chat as A2aChat).dialogKey}`;
  return `web:${(chat as WebChat).sessionId}`;
}

interface ChatMessage {
  role: string;
  content: string;
  created_at: string;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function fmtDate(iso: string | null): string {
  if (!iso) return 'нет';
  return new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ─── Channel card ─────────────────────────────────────────────────────────────

const CHANNEL_META = {
  telegram: { label: 'Telegram', color: '#2596E8', mark: Send },
  max:      { label: 'MAX',      color: '#E07A2F', mark: 'M' },
  web:      { label: 'Сайт',     color: '#16A34A', mark: Globe },
  widget:   { label: 'Виджеты партнёров', color: '#8B5CF6', mark: MessageSquare },
  a2a:      { label: 'ИИ-агенты (A2A)', color: '#64748B', mark: Bot },
  whatsapp: { label: 'WhatsApp', color: '#0D9488', mark: 'W' },
} satisfies Record<string, { label: string; color: string; mark: string | LucideIcon }>;

/** Каналы людей на графике по дням. */
const TREND_KEYS = ['telegram', 'max', 'web', 'widget', 'whatsapp'] as const;

/** Строка канала: имя с последним сообщением и два числа — все каналы на одном экране телефона. */
function ChannelRow({ id, stats }: { id: keyof typeof CHANNEL_META; stats: ChannelStats | null }) {
  const meta = CHANNEL_META[id];
  const Mark = meta.mark;
  return (
    <tr className="border-t border-[var(--border)]" data-channel={id}>
      <th scope="row" className="py-2 pr-2 text-left font-normal">
        <span className="flex items-center gap-2">
          <span className="w-4 shrink-0 flex justify-center text-sm font-semibold" style={{ color: meta.color }}>
            {typeof Mark === 'string' ? Mark : <Mark size={16} aria-hidden />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm text-[var(--text-primary)]">{meta.label}</span>
            {stats && (
              <span className="block text-xs text-[var(--text-muted)]">
                {stats.last ? `последнее ${fmtDate(stats.last)}` : 'сообщений в базе нет'}
              </span>
            )}
          </span>
        </span>
      </th>
      {stats ? (
        <>
          <td className="py-2 pl-2 text-right text-sm font-semibold tabular-nums text-[var(--text-primary)]">{stats.chats.toLocaleString('ru-RU')}</td>
          <td className="py-2 pl-2 text-right text-sm font-semibold tabular-nums text-[var(--text-primary)]">{stats.msgs.toLocaleString('ru-RU')}</td>
        </>
      ) : (
        <td colSpan={2} className="py-2 pl-2 text-right text-xs" style={{ color: 'var(--danger)' }}>Не прочиталось — это не ноль</td>
      )}
    </tr>
  );
}

// ─── Copy button ──────────────────────────────────────────────────────────────

function CopyButton({ value, display, title = 'Скопировать chat_id' }: {
  value: string; display?: string; title?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <button
      onClick={copy}
      className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-mono shrink-0 whitespace-nowrap
                 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]
                 transition-colors border border-[var(--border)]"
      title={title}
    >
      {copied ? <Check size={9} className="text-[var(--success)]" /> : <Copy size={9} />}
      {display ?? value}
    </button>
  );
}

// ─── Chat conversation viewer ─────────────────────────────────────────────────

function ChatRow({ chat, type }: { chat: AnyChat; type: ChatType }) {
  const [open, setOpen]       = useState(false);
  const [msgs, setMsgs]       = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);

  const toggle = useCallback(async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (msgs.length > 0) return;
    setLoading(true);
    try {
      const url = type === 'tg'
        ? `/api/admin/ai-analytics/chats?chat_id=${(chat as TgChat).chatId}&platform=${(chat as TgChat).platform}`
        : type === 'a2a'
          ? `/api/admin/ai-analytics/chats?chat_id=${encodeURIComponent((chat as A2aChat).dialogKey)}&platform=a2a`
          : `/api/admin/ai-analytics/chats?chat_id=${(chat as WebChat).sessionId}`;
      const res  = await fetch(url);
      const json = await res.json() as { messages?: ChatMessage[] };
      setMsgs(json.messages ?? []);
    } finally {
      setLoading(false);
    }
  }, [open, msgs.length, chat, type]);

  const isTg = type === 'tg';
  const isWeb = type === 'web';
  const tg   = chat as TgChat;
  const web  = chat as WebChat;
  const badge = sourceBadge(chat, type);

  return (
    <div className="border border-[var(--border)] rounded-lg overflow-hidden">
      <button
        onClick={toggle}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-[var(--bg-hover)] transition-colors"
      >
        {open ? <ChevronDown size={14} className="shrink-0 text-[var(--text-muted)]" />
               : <ChevronRight size={14} className="shrink-0 text-[var(--text-muted)]" />}
        <div className="flex-1 min-w-0">
          {/* Ряд переносится, а не наезжает: на телефоне чип id ложился на
              «1 сообщ.» (скрин владельца 22.10) — сжиматься умело только имя. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
              style={badge.outline
                ? { color: badge.bg, border: `1px solid ${badge.bg}` }
                : { background: badge.bg, color: 'white' }}
            >
              {badge.label}
            </span>
            <span className="text-sm font-medium text-[var(--text-primary)] truncate min-w-0 max-w-full">
              {chatName(chat, type)}
            </span>
            {isTg && <CopyButton value={tg.chatId} />}
            {/* session_id приходил в этом же API-ответе и раньше нигде не
                показывался — 03.09, разбирая живую переписку про Авачинский,
                владелец спросил «кто тестировал», и ответить было нечем
                прямо на экране: копировать id значит лезть в БД руками. */}
            {isWeb && (
              <CopyButton value={web.sessionId} display={`session ${web.sessionId.slice(-8)}`}
                title="Скопировать session_id" />
            )}
            {isWeb && web.userId && (
              <span className="text-[10px] text-[var(--text-muted)] truncate">#{web.userId.slice(-6)}</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-[var(--text-muted)] sm:hidden">
            <span className="whitespace-nowrap">{chatCount(chat, type)}</span>
            <span className="whitespace-nowrap">{fmtDate(chatLast(chat, type))}</span>
          </div>
        </div>
        <div className="hidden sm:flex items-center gap-4 shrink-0 text-xs text-[var(--text-muted)]">
          <span className="whitespace-nowrap">{chatCount(chat, type)}</span>
          <span className="whitespace-nowrap">{fmtDate(chatLast(chat, type))}</span>
        </div>
      </button>

      {open && (
        <div className="border-t border-[var(--border)] px-4 py-3 max-h-96 overflow-y-auto space-y-2"
          style={{ background: 'var(--bg-primary)' }}>
          {isWeb && (
            <p className="text-[10px] text-[var(--text-muted)] pb-1 border-b border-[var(--border)] mb-1">
              Источник: {web.referrerSource || web.utmSource
                ? [web.utmSource, web.referrerSource].filter(Boolean).join(' · ')
                : 'не передан (прямой заход или заблокирован referrer)'}
            </p>
          )}
          {loading && (
            <p className="text-xs text-[var(--text-muted)] py-4 text-center">Загрузка...</p>
          )}
          {!loading && msgs.length === 0 && (
            <p className="text-xs text-[var(--text-muted)] py-4 text-center">Нет сообщений</p>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`flex gap-2 ${m.role === 'assistant' ? 'flex-row-reverse' : ''}`}>
              <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                m.role === 'assistant'
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--bg-hover)] text-[var(--text-secondary)]'
              }`}>
                {m.role === 'assistant'
                  ? <Send size={10} />
                  : <User size={10} />}
              </div>
              <div className={`max-w-[80%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                m.role === 'assistant'
                  ? 'bg-[var(--accent)]/10 text-[var(--text-primary)]'
                  : 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border)]'
              }`}>
                {/* Ответ — тем же видом, что у человека: списки и ссылки, а не слипшийся текст. */}
                {m.role === 'assistant' ? <ChatText text={m.content} ownLinksOnly /> : m.content}
                <p className="text-[9px] mt-1 text-[var(--text-muted)]">
                  {new Date(m.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Где были ответы Кузьмича за сутки — тем же счётом, что плитка обзора
 * (lib/analytics/day-summary). Нужен здесь, рядом со списком: ответ и
 * переписка пишутся в разные места, и без этой строки «ответов 3, переписок
 * нет» не объяснить (вопрос владельца 22.10).
 */
function AnswersBySurface({ summary }: { summary: DaySummary['kuzmich'] | null }) {
  if (!summary) return null;
  if (!summary.ok) return <p className="text-xs text-[var(--text-muted)] pt-3">Ответы по входам: не загрузилось.</p>;
  const line = (n: number, by: Record<string, number>) => (n === 0 ? '0' : `${n} — ${surfaceLine(by)}`);
  return (
    <div className="pt-3 space-y-0.5 text-xs text-[var(--text-secondary)]">
      <p>Ответов Кузьмича сегодня: {line(summary.today.answers, summary.today.by_surface)}</p>
      <p>Вчера: {line(summary.yesterday.answers, summary.yesterday.by_surface)}</p>
      <p className="text-[10px] text-[var(--text-muted)]">
        Сутки по Камчатке. Ответ без строки ниже бывает: запрос без номера сессии (наши пробы),
        сообщение MAX до проверки подписи. Разговоры A2A — с меткой A2A.
      </p>
    </div>
  );
}

export function ChatsSection() {
  const [tgChats,  setTgChats]  = useState<TgChat[]>([]);
  const [webChats, setWebChats] = useState<WebChat[]>([]);
  const [a2aChats, setA2aChats] = useState<A2aChat[]>([]);
  const [answers,  setAnswers]  = useState<DaySummary['kuzmich'] | null>(null);
  const [loaded,   setLoaded]   = useState(false);
  const [loading,  setLoading]  = useState(false);
  const [open,     setOpen]     = useState(false);

  const fetch_ = useCallback(async () => {
    setLoading(true);
    try {
      const [res, sum] = await Promise.all([
        fetch('/api/admin/ai-analytics/chats'),
        fetch('/api/admin/analytics/day-summary').catch(() => null),
      ]);
      const json = await res.json() as { tgChats: TgChat[]; webChats: WebChat[]; a2aChats?: A2aChat[] };
      setTgChats(json.tgChats ?? []);
      setWebChats(json.webChats ?? []);
      setA2aChats(json.a2aChats ?? []);
      try {
        const s = sum ? await sum.json() as { success?: boolean; data?: DaySummary } : null;
        setAnswers(s?.success && s.data ? s.data.kuzmich : { ok: false, error: 'не загрузилось' });
      } catch {
        setAnswers({ ok: false, error: 'не загрузилось' });
      }
      setLoaded(true);
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const toggle = useCallback(() => {
    if (!loaded) { void fetch_(); return; }
    setOpen(o => !o);
  }, [loaded, fetch_]);

  const total = tgChats.length + webChats.length + a2aChats.length;
  const rows: Array<{ chat: AnyChat; type: ChatType }> = [
    ...tgChats.map(c => ({ chat: c as AnyChat, type: 'tg' as const })),
    ...webChats.map(c => ({ chat: c as AnyChat, type: 'web' as const })),
    ...a2aChats.map(c => ({ chat: c as AnyChat, type: 'a2a' as const })),
  ].sort((a, b) => new Date(chatLast(b.chat, b.type)).getTime() - new Date(chatLast(a.chat, a.type)).getTime());

  return (
    <div className="ds-card overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4">
        <button
          onClick={toggle}
          className="flex items-center gap-2 flex-1 text-left"
        >
          <h2 className="ds-h2 flex items-center gap-2">
            <MessageSquare size={16} className="text-[var(--ocean)]" />
            Переписки
            {loaded && <span className="text-xs font-normal text-[var(--text-muted)]">({total} чатов)</span>}
          </h2>
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            {!loaded && !loading && 'Нажмите чтобы загрузить'}
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </div>
        </button>
        {loaded && (
          <button
            onClick={() => void fetch_()}
            disabled={loading}
            className="text-xs text-[var(--text-muted)] flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors ml-3"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </button>
        )}
      </div>

      {open && !loading && (
        <div className="px-5 pb-5 space-y-2 border-t border-[var(--border)]">
          <AnswersBySurface summary={answers} />
          {rows.length === 0 && (
            <p className="text-xs text-[var(--text-muted)] pt-4 text-center">Нет чатов за 30 дней</p>
          )}
          {rows.map(({ chat, type }) => (
            <ChatRow key={chatKey(chat, type)} chat={chat} type={type} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main component ────────────────────────────────────────────────────────────

export default function AIAnalyticsClient() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/ai-analytics');
      const json = await res.json() as AnalyticsData & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      if (json.error) throw new Error(json.error);
      setData(json);
      setRefreshed(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="ds-page py-8 space-y-8">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="ds-h1 flex items-center gap-2">
            <Sparkles className="w-6 h-6 shrink-0 text-[var(--accent)]" />
            Аналитика Кузьмича
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Кто писал Кузьмичу по каналам — последние 30 дней
          </p>
        </div>
        <div className="flex items-center gap-3">
          {refreshed && (
            <p className="text-xs text-[var(--text-muted)]">
              {refreshed.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
            </p>
          )}
          <button onClick={load} disabled={loading}
            className="ds-btn ds-btn-secondary flex items-center gap-2 text-sm">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Обновить
          </button>
        </div>
      </div>

      {error && (
        <div className="ds-card p-4 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="ds-card p-5 h-36 ds-skeleton" />
          ))}
        </div>
      )}

      {data && (() => {
        const c = data.channels;
        const people = [c.telegram, c.max, c.whatsapp, c.web, c.widget];
        const known = people.every((x) => x !== null);
        const sum = (k: 'chats' | 'msgs') => people.reduce((n, x) => n + (x?.[k] ?? 0), 0).toLocaleString('ru-RU');
        const probes = [
          c.probes.web === null ? null : `чатов сайта — ${c.probes.web}`,
          c.probes.a2a === null ? null : `диалогов A2A — ${c.probes.a2a}`,
        ].filter(Boolean).join(', ');
        const peak = Math.max(...(data.trend ?? []).map((d) => TREND_KEYS.reduce((n, k) => n + d[k], 0)), 1);
        const trendKeys = TREND_KEYS.filter((k) => k !== 'whatsapp' || data.trend?.some((d) => d.whatsapp > 0));

        return (
          <>
            {data.failed.length > 0 && (
              <div className="ds-card p-4 text-sm" role="alert" style={{ color: 'var(--danger)' }}>
                Не прочиталось: {data.failed.join(', ')}. Нажмите «Обновить».
              </div>
            )}

            <section className="ds-card p-4 space-y-3">
              <table className="w-full">
                <caption className="sr-only">Каналы Кузьмича за 30 дней</caption>
                <thead>
                  <tr className="text-xs text-[var(--text-muted)]">
                    <th scope="col" className="pb-2 text-left font-normal">Канал</th>
                    <th scope="col" className="pb-2 pl-2 text-right font-normal">Чатов</th>
                    <th scope="col" className="pb-2 pl-2 text-right font-normal">Сообщений</th>
                  </tr>
                </thead>
                <tbody>
                  <ChannelRow id="telegram" stats={c.telegram} />
                  <ChannelRow id="max"      stats={c.max} />
                  <ChannelRow id="web"      stats={c.web} />
                  <ChannelRow id="widget"   stats={c.widget} />
                  {(c.whatsapp === null || c.whatsapp.last) && <ChannelRow id="whatsapp" stats={c.whatsapp} />}
                  <tr className="border-t border-[var(--border)] text-sm font-semibold text-[var(--text-primary)]" data-channel="people">
                    <th scope="row" className="py-2 pr-2 text-left font-semibold">Итого с людьми</th>
                    {known ? (
                      <>
                        <td className="py-2 pl-2 text-right tabular-nums">{sum('chats')}</td>
                        <td className="py-2 pl-2 text-right tabular-nums">{sum('msgs')}</td>
                      </>
                    ) : (
                      <td colSpan={2} className="py-2 pl-2 text-right text-xs font-normal" style={{ color: 'var(--danger)' }}>не прочиталось</td>
                    )}
                  </tr>
                  <ChannelRow id="a2a"      stats={c.a2a} />
                </tbody>
              </table>
              <p className="text-xs text-[var(--text-secondary)]">
                {data.memory
                  ? `Кузьмич помнит людей: ${data.memory.totalWithMemory}, с заметками: ${data.memory.withNotes}, сессий на человека: ${data.memory.avgSessions.toFixed(1)}.`
                  : 'Память Кузьмича не прочиталась.'}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Нажатия кнопок меню в Telegram и MAX сюда не входят.
                {probes && ` Наши проверки — отдельно: ${probes}.`}
              </p>
            </section>

            <div className="ds-card p-5">
              <h2 className="ds-h2 flex items-center gap-2 mb-4">
                <TrendingUp size={16} className="text-[var(--accent)]" />
                Сообщения людей по дням
              </h2>
              <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                {trendKeys.map((k) => (
                  <span key={k} className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded inline-block" style={{ background: CHANNEL_META[k].color }} />
                    {CHANNEL_META[k].label}
                  </span>
                ))}
              </div>
              {data.trend === null ? (
                <p className="text-sm" style={{ color: 'var(--danger)' }}>Не прочиталось — это не ноль</p>
              ) : data.trend.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">За 14 дней люди не писали</p>
              ) : (
                <div className="flex items-end gap-1 w-full">
                  {data.trend.map((d) => (
                    <div key={d.day} className="flex-1 min-w-0 flex flex-col items-center gap-1"
                      title={`${d.day}: ${trendKeys.map((k) => `${CHANNEL_META[k].label} ${d[k]}`).join(', ')}`}>
                      {/* Сумма за день над столбиком — видна с телефона без hover; «0» держит высоту колонки ровной. */}
                      <span className="text-[10px] text-[var(--text-muted)] tabular-nums leading-none" data-day-total={d.day}>
                        {trendKeys.reduce((n, k) => n + d[k], 0)}
                      </span>
                      <div className="w-full flex flex-col justify-end gap-[1px] rounded-t overflow-hidden" style={{ height: 96 }}>
                        {trendKeys.filter((k) => d[k] > 0).map((k) => (
                          <div key={k} data-seg={k} style={{ height: `${(d[k] / peak) * 100}%`, background: CHANNEL_META[k].color }} />
                        ))}
                      </div>
                      <span className="text-xs text-[var(--text-muted)] leading-none">{d.day.slice(0, 2)}</span>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-3 text-xs text-[var(--text-muted)]">
                Сутки по Камчатке, дни без сообщений не показаны. Чат на сайте и в виджете стоит в дне последнего сообщения.
              </p>
            </div>

            {/* Top interests */}
            {data.topActivities && data.topActivities.length > 0 && (
              <div className="ds-card p-5">
                <h2 className="ds-h2 flex items-center gap-2 mb-4">
                  <Sparkles size={16} className="text-[var(--warning)]" />
                  Топ интересов пользователей
                </h2>
                <div className="flex flex-wrap gap-2">
                  {data.topActivities.map(({ activity, cnt }) => (
                    <span key={activity}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-[var(--border)]"
                      style={{ color: 'var(--text-secondary)' }}>
                      {activity}
                      <span className="font-semibold" style={{ color: 'var(--accent)' }}>{cnt}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Chats drill-down */}
            <ChatsSection />

            {/* UTM Sources */}
            {data.utmSources && data.utmSources.length > 0 && (
              <div className="ds-card p-5">
                <h2 className="ds-h2 flex items-center gap-2 mb-4">
                  <Globe size={16} className="text-[var(--accent)]" />
                  Источники трафика (UTM)
                </h2>
                <div className="space-y-2">
                  {data.utmSources.map(({ source, cnt }) => {
                    const maxCnt = data.utmSources?.[0]?.cnt ?? 1;
                    return (
                      <div key={source} className="flex items-center gap-3">
                        <span className="text-xs w-24 truncate shrink-0" style={{ color: 'var(--text-secondary)' }}>{source}</span>
                        <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--bg-hover)' }}>
                          <div className="h-full rounded-full" style={{ width: `${Math.round((cnt / maxCnt) * 100)}%`, background: 'var(--accent)' }} />
                        </div>
                        <span className="text-xs font-semibold w-8 text-right" style={{ color: 'var(--text-primary)' }}>{cnt}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}
