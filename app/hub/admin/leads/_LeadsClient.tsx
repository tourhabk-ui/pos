'use client';

import { AI_SCORE_LABEL, FORM_SCORE_LABEL } from '@/lib/leads/ai-notice';
import { useState, useEffect, useCallback } from 'react';
import { Phone, MessageSquare, Clock, ChevronDown, ChevronUp, Copy, Check, RefreshCw, Search, MapPin, Calendar, Trash2, AlertTriangle, Zap, List, Columns3 } from 'lucide-react';

import { MANUAL_LEAD_STATUSES, type LeadStatus } from '@/lib/types/statuses';
import { Sensitive } from '@/components/admin/shared/Sensitive';
import { LeadsKanban } from './_LeadsKanban';
import { LeadConversation } from './_LeadConversation';
import { asPlanForLead, planLeadLines } from '@/lib/planner/plan-for-lead';
import { leadInterestWords } from '@/lib/leads/interest-words';
import { tripDatesTextLine, tripFactsOf, tripPartyWords, wishesWords } from '@/lib/planner/trip-request-lines';
import { LeadOriginLine, type LeadOriginView } from '@/components/leads/LeadOriginLine';
import { visitSourceWords } from '@/lib/leads/visit-source';

type View = 'list' | 'kanban';
const VIEW_STORAGE_KEY = 'leads-view';

interface LeadSourceData {
  source?: string;
  interests?: string[];
  date_from?: string;
  date_to?: string;
  arrival?: string;
  departure?: string;
  trip_days?: number;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  referrer?: string;
  /** Домен страницы, с которой пришли (#4237, lib/leads/visit-source). */
  referrer_host?: string;
  followup_count?: number;
  notified_operators?: string[];
  escalated_to_admin?: boolean;
  /** План поездки целиком — из /planner и MCP по plan_id (#2304, шаг 2). */
  plan?: unknown;
  /** Слова туриста, по которым Кузьмич собрал план (после redactPII). */
  plan_wishes?: unknown;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  comment: string | null;
  route_title: string | null;
  source_url: string | null;
  source_data: LeadSourceData | null;
  /** Откуда заявка — подпись сервера (lib/leads/origin); нет поля — строки нет. */
  origin?: LeadOriginView | null;
  /** Адресат заявки (партнёр); null — заявку ведёт менеджер Ведара. */
  operator_id?: string | null;
  /** Кабинет оператора (14.11): заявка без адресата им не взята — имени и контактов в ответе нет. */
  contact_hidden?: boolean;
  /** Контакт ещё не подтверждён в боте (1551): компаниям заявка не уходит. */
  awaiting_contact?: boolean;
  status: LeadStatus;
  notes: string | null;
  ai_score: number | null;
  ai_summary: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Балл в колонке ai_score — один из двух (разбор 11.12): до AI-разбора там
 * заполненность формы (createLead, «Оценить лиды»), после — AI-оценка. Признак
 * разбора — его вывод (ai_summary); подпись говорит, какой балл перед глазами.
 */
export function ScoreBadge({ score, ai = false }: { score: number | null; ai?: boolean }) {
  if (score === null) return null;
  const color =
    score >= 70 ? 'var(--success)' :
    score >= 40 ? 'var(--warning)' :
                  'var(--text-muted)';
  const label =
    score >= 70 ? 'Горячий' :
    score >= 40 ? 'Тёплый'  :
                  'Холодный';
  return (
    <span
      className="text-xs px-2 py-0.5 rounded-full font-medium border"
      style={{ color, borderColor: color, background: `color-mix(in srgb, ${color} 10%, transparent)` }}
      title={`${ai ? AI_SCORE_LABEL : FORM_SCORE_LABEL}: ${score}/100`}
    >
      {score} · {label}
    </span>
  );
}

/**
 * Контакт с формы не подтверждён (1551): заявку не видит ни одна компания.
 * До 22.12 об этом говорило только сообщение в рабочий чат, а в списке такая
 * заявка не отличалась от обычной.
 */
export function AwaitingContactBadge({ awaiting }: { awaiting?: boolean }) {
  if (awaiting !== true) return null;
  return (
    <span
      data-testid="lead-awaiting-contact"
      className="text-xs px-2 py-0.5 rounded-full font-medium bg-[var(--warning)]/10 text-[var(--warning)]"
      title="Турист не подтвердил контакт в MAX или Telegram. До этого заявку видит только администратор."
    >
      Контакт не подтверждён
    </span>
  );
}

export const STATUS_META: Record<LeadStatus, { label: string; color: string }> = {
  new:             { label: 'Новый',              color: 'bg-[var(--ocean)]/10 text-[var(--ocean)]' },
  contacted:       { label: 'Позвонили',          color: 'bg-[var(--warning)]/10 text-[var(--warning)]' },
  qualified:       { label: 'Квалифицирован',     color: 'bg-[var(--accent)]/10 text-[var(--accent)]' },
  converted:       { label: 'Сделка',             color: 'bg-[var(--success)]/10 text-[var(--success)]' },
  lost:            { label: 'Отказ',              color: 'bg-[var(--danger)]/10 text-[var(--danger)]' },
  ai_processing:   { label: 'AI обрабатывает',    color: 'bg-[var(--ocean)]/10 text-[var(--ocean)]' },
  ai_qualified:    { label: 'AI-квалифицирован',  color: 'bg-[var(--accent)]/10 text-[var(--accent)]' },
  proposal_sent:   { label: 'КП отправлено',      color: 'bg-[var(--warning)]/10 text-[var(--warning)]' },
  awaiting_confirm:{ label: 'Ждёт подтверждения', color: 'bg-[var(--warning)]/10 text-[var(--warning)]' },
  // 1427: отменил сам клиент; вручную этот статус не ставят и не снимают.
  cancelled:       { label: 'Отменена клиентом',  color: 'bg-[var(--bg-hover)] text-[var(--text-muted)]' },
};

// На случай статуса, которого нет в карте (новые значения в БД) — не крашимся.
const STATUS_FALLBACK = { label: 'Без статуса', color: 'bg-[var(--bg-hover)] text-[var(--text-muted)]' };


const TABS: Array<{ key: LeadStatus | 'all'; label: string }> = [
  { key: 'all',       label: 'Все' },
  { key: 'new',       label: 'Новые' },
  { key: 'contacted', label: 'Звонок' },
  { key: 'qualified', label: 'Квалифицирован' },
  { key: 'converted', label: 'Сделка' },
  { key: 'lost',      label: 'Отказ' },
];

const PAGE_SIZE = 50;

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function formatShortDate(iso: string) {
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <button onClick={copy} className="ml-1 text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors">
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function DeleteConfirmModal({ name, onConfirm, onCancel }: { name: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg w-full max-w-sm p-6 shadow-xl">
        <h3 className="font-semibold text-[var(--text-primary)] mb-2">Удалить лид?</h3>
        <p className="text-sm text-[var(--text-secondary)] mb-6">{name}</p>
        <div className="flex gap-3 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-[var(--text-secondary)] border border-[var(--border)] rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
          >
            Отмена
          </button>
          <button
            onClick={onConfirm}
            className="px-4 py-2 text-sm bg-[var(--danger)] text-[var(--on-danger)] rounded-lg hover:opacity-90 transition-opacity"
          >
            Удалить
          </button>
        </div>
      </div>
    </div>
  );
}

function SourceDataBlock({ sd }: { sd: LeadSourceData }) {
  const interests = sd.interests ?? [];
  const dateFrom  = sd.date_from ?? sd.arrival;
  const dateTo    = sd.date_to   ?? sd.departure;
  // Источник визита — теми же словами, что строка «Откуда» и уведомление (#4237).
  const visit     = visitSourceWords(sd as Record<string, unknown>);
  const plan      = asPlanForLead(sd.plan);
  // Состав без плана и пожелания из анкеты (07.11) — теми же словами, что в уведомлении.
  const facts     = tripFactsOf(sd);
  const wishes    = wishesWords(facts.wishes);
  // Слова туриста к плану Кузьмича (слово владельца 15.11): то, что не легло
  // в ключи занятий, — «с детьми», «без долгих переходов».
  const planWishes = typeof sd.plan_wishes === 'string' && sd.plan_wishes.trim() ? sd.plan_wishes.trim() : null;

  return (
    <div className="space-y-2 text-sm">
      {/* Badges: followup / escalation. Откуда заявка — строкой в шапке карточки (LeadOriginLine). */}
      <div className="flex flex-wrap gap-1.5">
        {(sd.followup_count ?? 0) > 0 && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--warning)]/10 text-[var(--warning)]">
            {sd.followup_count} уведомл.
          </span>
        )}
        {sd.escalated_to_admin && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--danger)]/10 text-[var(--danger)]">
            Эскалирован
          </span>
        )}
      </div>

      {/* Interests */}
      {interests.length > 0 && (
        <div className="flex flex-wrap gap-1.5 items-center">
          <MapPin size={12} className="text-[var(--text-muted)] shrink-0" />
          {leadInterestWords(interests).map(i => (
            <span key={i} className="text-xs px-2 py-0.5 rounded-full bg-[var(--accent)]/10 text-[var(--accent)]">
              {i}
            </span>
          ))}
        </div>
      )}

      {/* Dates */}
      {(dateFrom || dateTo) && (
        <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
          <Calendar size={12} className="text-[var(--text-muted)] shrink-0" />
          {dateFrom ? formatShortDate(dateFrom) : '?'}
          {' — '}
          {dateTo ? formatShortDate(dateTo) : '?'}
          {sd.trip_days ? ` (${sd.trip_days} дн.)` : ''}
        </div>
      )}

      {facts.dates_text && <p className="text-xs text-[var(--text-secondary)]">{tripDatesTextLine(facts.dates_text)}</p>}
      {!plan && !facts.party && facts.people && <p className="text-xs text-[var(--text-secondary)]">Группа: {facts.people} чел.</p>}

      {(wishes || (!plan && facts.party)) && (
        <div className="space-y-0.5" data-testid="lead-wishes">
          {!plan && facts.party && <p className="text-xs text-[var(--text-secondary)]">Группа: {tripPartyWords(facts.party)}</p>}
          {wishes && <p className="text-xs text-[var(--text-secondary)]">Пожелания из анкеты: {wishes}</p>}
        </div>
      )}

      {/* План поездки: состав, смета и туры по дням — теми же словами, что в
          уведомлении (lib/planner/plan-for-lead), чтобы не переспрашивать. */}
      {plan && (
        <div className="rounded-lg border border-[var(--border)] p-2 space-y-0.5" data-testid="lead-plan">
          {planLeadLines(plan).map((line) => (
            <p key={line} className="text-xs text-[var(--text-secondary)]">{line}</p>
          ))}
        </div>
      )}
      {planWishes && (
        <p className="text-xs text-[var(--text-secondary)]" data-testid="lead-plan-wishes">
          Слова туриста к плану: «{planWishes}»
        </p>
      )}

      {visit && (
        <div className="text-xs text-[var(--text-muted)]" data-testid="lead-visit-source">
          Источник визита: {visit}
        </div>
      )}
    </div>
  );
}

/**
 * Передать заявку, контакт которой турист не подтвердил в боте (1653): у
 * человека может не быть ни MAX, ни Telegram. Компания получит имя и телефон,
 * поэтому сначала звонок, а кнопка говорит об этом словами.
 */
export function ReleaseLead({ leadId, onReleased }: { leadId: string; onReleased: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function release() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/leads/${leadId}/release`, { method: 'POST' });
      const data = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (res.ok && data?.success) { onReleased(); return; }
      setError(data?.error ?? 'Заявка не передана');
    } catch {
      setError('Нет связи — заявка не передана');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 text-sm text-[var(--text-secondary)]">
      <p>Компаниям заявка не уходит, пока турист не подтвердит контакт в MAX или Telegram. Позвоните ему — и передайте заявку сами.</p>
      <button type="button" onClick={release} disabled={busy} className="ds-btn ds-btn-secondary disabled:opacity-50">
        {busy ? 'Передаём…' : 'Созвонились — передать заявку'}
      </button>
      {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    </div>
  );
}

function LeadCard({ lead, onUpdate, onDelete }: { lead: Lead; onUpdate: (id: string, patch: Partial<Lead>) => void; onDelete: (id: string) => void }) {
  const [open, setOpen]           = useState(false);
  const [notes, setNotes]         = useState(lead.notes ?? '');
  const [saving, setSaving]       = useState(false);
  const [localStatus, setLocalStatus] = useState<LeadStatus>(lead.status);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const save = useCallback(async (newStatus?: LeadStatus, skipNotes = false) => {
    setSaving(true);
    const body: Record<string, unknown> = {};
    if (!skipNotes) body.notes = notes;
    if (newStatus) body.status = newStatus;
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const data = await res.json() as { lead: { status: LeadStatus; notes: string | null } };
        setLocalStatus(data.lead.status);
        setNotes(data.lead.notes ?? '');
        onUpdate(lead.id, { status: data.lead.status, notes: data.lead.notes });
      }
    } finally {
      setSaving(false);
    }
  }, [lead.id, notes, onUpdate]);

  const handleStatusClick = (s: LeadStatus) => {
    setLocalStatus(s);
    save(s, true);
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/leads/${lead.id}`, { method: 'DELETE' });
      if (res.ok) {
        onDelete(lead.id);
        setShowDeleteConfirm(false);
      }
    } finally {
      setDeleting(false);
    }
  };

  const sm        = STATUS_META[localStatus] ?? STATUS_FALLBACK;
  const interests = lead.source_data?.interests ?? [];

  return (
    <div className="ds-card rounded-lg overflow-hidden">
      {/* Header */}
      <div className="flex items-start gap-3 p-4 cursor-pointer select-none" onClick={() => setOpen(o => !o)}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Sensitive as="span" className="font-semibold text-[var(--text-primary)]">{lead.name}</Sensitive>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${sm.color}`}>{sm.label}</span>
            <AwaitingContactBadge awaiting={lead.awaiting_contact} />
            <ScoreBadge score={lead.ai_score} ai={!!lead.ai_summary} />
            <LeadOriginLine origin={lead.origin} className="text-xs text-[var(--text-muted)]" />
          </div>

          <div className="flex items-center gap-1 mt-1 text-sm text-[var(--text-secondary)]">
            <Phone size={13} />
            <a
              href={`tel:${lead.phone}`}
              className="hover:text-[var(--accent)] transition-colors"
              onClick={e => e.stopPropagation()}
            >
              <Sensitive>{lead.phone}</Sensitive>
            </a>
            <CopyButton text={lead.phone} />
          </div>

          {/* Interests preview in header */}
          {interests.length > 0 ? (
            <div className="flex gap-1 mt-1 flex-wrap">
              {leadInterestWords(interests).slice(0, 4).map(i => (
                <span key={i} className="text-xs px-1.5 py-0.5 rounded bg-[var(--accent)]/10 text-[var(--accent)]">
                  {i}
                </span>
              ))}
            </div>
          ) : lead.comment ? (
            <p className="mt-1 text-xs text-[var(--text-muted)] line-clamp-1">{lead.comment}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[var(--text-muted)]">{formatDate(lead.created_at)}</span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setShowDeleteConfirm(true);
            }}
            disabled={deleting}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] rounded transition-colors"
            title="Удалить лид"
          >
            <Trash2 size={16} />
          </button>
          {open ? <ChevronUp size={16} className="text-[var(--text-muted)]" /> : <ChevronDown size={16} className="text-[var(--text-muted)]" />}
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <DeleteConfirmModal
          name={lead.name}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}

      {/* Expanded */}
      {open && (
        <div className="border-t border-[var(--border)] p-4 space-y-4">
          {/* AI Summary */}
          {lead.ai_summary && (
            <div className="text-xs rounded-lg px-3 py-2" style={{ background: 'color-mix(in srgb, var(--ocean) 8%, transparent)', color: 'var(--ocean)' }}>
              <Zap size={12} className="inline mr-1" />
              {lead.ai_summary}
            </div>
          )}

          {lead.awaiting_contact === true && (
            <ReleaseLead leadId={lead.id} onReleased={() => onUpdate(lead.id, { awaiting_contact: false })} />
          )}

          {/* Source data */}
          {lead.source_data && <SourceDataBlock sd={lead.source_data} />}

          {/* Meta */}
          {(lead.route_title || lead.comment || lead.source_url) && (
            <div className="text-xs text-[var(--text-muted)] space-y-0.5">
              {lead.route_title && <div>Маршрут: {lead.route_title}</div>}
              {lead.comment    && <div>Комментарий: {lead.comment}</div>}
              {lead.source_url && <div>Страница: {lead.source_url}</div>}
            </div>
          )}

          {/* Переписка адресата и клиента (1350) — у лида, адресованного партнёру. */}
          {lead.operator_id && <LeadConversation leadId={lead.id} />}

          {/* ID */}
          <div className="flex items-center gap-1 text-xs text-[var(--text-muted)] font-mono">
            ID: {lead.id} <CopyButton text={lead.id} />
          </div>

          {/* Status buttons */}
          <div>
            <p className="text-xs text-[var(--text-muted)] mb-2">Статус</p>
            <div className="flex flex-wrap gap-2">
              {MANUAL_LEAD_STATUSES.map(s => (
                <button
                  key={s}
                  onClick={() => handleStatusClick(s)}
                  disabled={saving}
                  className={`text-xs px-3 py-1 rounded-full border transition-all ${
                    localStatus === s
                      ? STATUS_META[s].color + ' border-transparent font-semibold'
                      : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                  }`}
                >
                  {STATUS_META[s].label}
                </button>
              ))}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="text-xs text-[var(--text-muted)] flex items-center gap-1 mb-1">
              <MessageSquare size={12} /> Заметки
            </label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={3}
              className="ds-input w-full text-sm resize-none"
              placeholder="Договорились созвониться 20 марта..."
            />
          </div>

          <button
            onClick={() => save()}
            disabled={saving}
            className="ds-btn ds-btn-primary text-sm"
          >
            {saving ? 'Сохранение…' : 'Сохранить заметку'}
          </button>
        </div>
      )}
    </div>
  );
}

export function LeadsClient() {
  // Запоминаем выбор вида per-viewer (localStorage) — не критично, если
  // недоступно (приватное окно и т.п.): молча остаёмся на списке по умолчанию.
  const [view, setView] = useState<View>(() => {
    if (typeof window === 'undefined') return 'list';
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === 'kanban' ? 'kanban' : 'list';
    } catch { return 'list'; }
  });
  const setViewPersist = useCallback((v: View) => {
    setView(v);
    try { localStorage.setItem(VIEW_STORAGE_KEY, v); } catch { /* приватное окно и т.п. — не критично */ }
  }, []);

  const [tab, setTab]               = useState<LeadStatus | 'all'>('all');
  const [leads, setLeads]           = useState<Lead[]>([]);
  const [total, setTotal]           = useState(0);
  const [loading, setLoading]       = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // null — счёт по статусу не прочитался: это «не знаем», а не ноль заявок.
  const [counts, setCounts]         = useState<Record<string, number | null>>({});
  const [search, setSearch]         = useState('');
  const [loadError, setLoadError]   = useState<string | null>(null);
  // Migration button removed — use `npm run migrate` on the server instead
  const [scoringLeads, setScoringLeads] = useState(false);

  const load = useCallback(async (status: LeadStatus | 'all') => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/leads?status=${status}&limit=${PAGE_SIZE}&offset=0`);
      if (res.ok) {
        const data = await res.json() as { leads: Lead[]; total: number };
        setLeads(data.leads);
        setTotal(data.total);
      } else {
        const err = await res.json().catch(() => ({})) as { error?: string };
        setLoadError(err.error ?? `Ошибка сервера (${res.status})`);
      }
    } catch {
      setLoadError('Не удалось подключиться к серверу');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMore = useCallback(async (status: LeadStatus | 'all', currentCount: number) => {
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/leads?status=${status}&limit=${PAGE_SIZE}&offset=${currentCount}`);
      if (res.ok) {
        const data = await res.json() as { leads: Lead[]; total: number };
        setLeads(prev => [...prev, ...data.leads]);
        setTotal(data.total);
      }
    } finally {
      setLoadingMore(false);
    }
  }, []);

  const loadCounts = useCallback(async () => {
    const statuses: LeadStatus[] = ['new', 'contacted', 'qualified', 'converted', 'lost'];
    // Отказ счёта по статусу — null («?» на вкладке), а не 0: до 16.11 сбой
    // показывал «новых заявок нет».
    const results = await Promise.all(
      statuses.map(s =>
        fetch(`/api/leads?status=${s}&limit=1`)
          .then(r => (r.ok ? (r.json() as Promise<{ total?: unknown }>) : null))
          .then(d => (d && typeof d.total === 'number' ? d.total : null))
          .catch(() => null)
      )
    );
    const c: Record<string, number | null> = {};
    statuses.forEach((s, i) => { c[s] = results[i]; });
    setCounts(c);
  }, []);

  // Migration endpoint removed — see AGENTS.md for the new process

  const scoreLeads = useCallback(async () => {
    setScoringLeads(true);
    try {
      await fetch('/api/admin/leads/quickscore', { method: 'POST' });
      await load(tab);
    } finally {
      setScoringLeads(false);
    }
  }, [load, tab]);

  useEffect(() => { load(tab); }, [tab, load]);
  useEffect(() => { loadCounts(); }, [loadCounts]);

  const handleUpdate = useCallback((id: string, patch: Partial<Lead>) => {
    setLeads(ls => ls.map(l => l.id === id ? { ...l, ...patch } : l));
    loadCounts();
  }, [loadCounts]);

  const handleDelete = useCallback((id: string) => {
    setLeads(ls => ls.filter(l => l.id !== id));
    loadCounts();
  }, [loadCounts]);

  // Client-side search
  const filtered = search.trim()
    ? leads.filter(l =>
        l.name.toLowerCase().includes(search.toLowerCase()) ||
        l.phone.includes(search)
      )
    : leads;

  const newCount = counts['new'] ?? 0;
  const newCountUnknown = counts['new'] === null;

  return (
    <div className={`p-6 mx-auto ${view === 'kanban' ? 'max-w-full' : 'max-w-3xl'}`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="ds-h1">CRM — Лиды</h1>
          {newCountUnknown && (
            <p className="text-sm text-[var(--warning)] mt-1">Сколько новых заявок — не загрузилось</p>
          )}
          {newCount > 0 && (
            <p className="text-sm text-[var(--accent)] font-medium mt-1">{newCount} новых заявок</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Список / Канбан — только ручные статусы дают повод переключаться:
              AI-статусы видны только в списке (вкладка «Все»). */}
          <div className="flex items-center rounded-lg border border-[var(--border)] p-0.5">
            <button
              onClick={() => setViewPersist('list')}
              className={`flex min-h-[40px] items-center gap-1 px-2.5 py-1 rounded-md text-sm transition-colors ${
                view === 'list' ? 'bg-[var(--accent)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)]'
              }`}
              title="Список"
            >
              <List size={14} /> Список
            </button>
            <button
              onClick={() => setViewPersist('kanban')}
              className={`flex min-h-[40px] items-center gap-1 px-2.5 py-1 rounded-md text-sm transition-colors ${
                view === 'kanban' ? 'bg-[var(--accent)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)]'
              }`}
              title="Канбан"
            >
              <Columns3 size={14} /> Канбан
            </button>
          </div>
          <button
            onClick={scoreLeads}
            disabled={scoringLeads || loading}
            className="ds-btn ds-btn-secondary flex min-h-[40px] items-center gap-1 text-sm"
            title={`${FORM_SCORE_LABEL} — быстрая оценка без AI`}
          >
            <Zap size={14} /> {scoringLeads ? 'Оцениваю...' : 'Оценить лиды'}
          </button>
          <button
            onClick={() => { load(tab); loadCounts(); }}
            className="ds-btn ds-btn-secondary flex min-h-[40px] items-center gap-1 text-sm"
          >
            <RefreshCw size={14} /> Обновить
          </button>
        </div>
      </div>

      {view === 'kanban' && <LeadsKanban />}

      {/* Error banner */}
      {view === 'list' && loadError && (
        <div
          className="flex flex-wrap items-start gap-3 mb-4 p-4 rounded-lg border"
          style={{
            borderColor: 'color-mix(in srgb, var(--danger) 30%, transparent)',
            background: 'color-mix(in srgb, var(--danger) 8%, transparent)',
          }}
        >
          <AlertTriangle size={18} className="shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-[var(--text-primary)]">{loadError}</p>
            {(loadError.includes('column') || loadError.includes('500')) && (
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Если видишь ошибку 500 / missing column — миграция не применена.
                Запусти <code className="px-1 py-0.5 rounded bg-black/5 font-mono text-xs">npm run migrate</code> на сервере через SSH.
              </p>
            )}
          </div>
        </div>
      )}

      {view === 'list' && (
        <>
          {/* Search */}
          <div className="relative mb-4">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Поиск по имени или телефону..."
              className="ds-input w-full pl-9 text-sm"
            />
          </div>

          {/* Tabs */}
          <div className="flex flex-wrap gap-1 mb-4">
            {TABS.map(t => {
              const raw = t.key !== 'all' ? counts[t.key] : total;
              const cnt = raw ?? 0;
              const unknown = raw === null;
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={`text-sm px-3 py-1.5 rounded-lg transition-all ${
                    tab === t.key
                      ? 'bg-[var(--accent)] text-[var(--bg-card)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {t.label}
                  {(cnt > 0 || unknown) && (
                    <span
                      className={`ml-1.5 text-xs ${tab === t.key ? 'opacity-80' : 'text-[var(--text-muted)]'}`}
                      title={unknown ? 'Счёт не загрузился' : undefined}
                    >
                      {unknown ? '?' : cnt}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* List */}
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map(i => <div key={i} className="ds-skeleton h-20 rounded-lg" />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-16 text-[var(--text-muted)]">
              <Clock size={32} className="mx-auto mb-3 opacity-40" />
              <p>{search.trim() ? 'Ничего не найдено' : 'Лидов нет'}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map(lead => (
                <LeadCard key={lead.id} lead={lead} onUpdate={handleUpdate} onDelete={handleDelete} />
              ))}

              {/* Load more — only when not searching */}
              {!search.trim() && leads.length < total && (
                <button
                  onClick={() => loadMore(tab, leads.length)}
                  disabled={loadingMore}
                  className="w-full ds-btn ds-btn-secondary text-sm"
                >
                  {loadingMore ? 'Загрузка…' : `Загрузить ещё (${total - leads.length})`}
                </button>
              )}
              {!search.trim() && leads.length >= total && total > PAGE_SIZE && (
                <p className="text-center text-xs text-[var(--text-muted)] py-2">
                  Все {total} лидов загружены
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
