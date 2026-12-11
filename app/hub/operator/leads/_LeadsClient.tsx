'use client';

import { AI_SCORE_LABEL, FORM_SCORE_LABEL } from '@/lib/leads/ai-notice';
import { useState, useCallback } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import {
  Brain, Zap, FileText, CheckCircle, Clock,
  AlertCircle, User, Phone, MessageSquare, Download,
  ChevronRight, BarChart2, Filter, RefreshCw, List, Columns3,
} from 'lucide-react';
import { LeadsKanban, OPERATOR_COLUMNS } from '@/app/hub/admin/leads/_LeadsKanban';
import { LeadOriginLine, type LeadOriginView } from '@/components/leads/LeadOriginLine';

type View = 'list' | 'board';
const VIEW_STORAGE_KEY = 'operator-leads-view';

// ── Типы ──────────────────────────────────────────────────────────────────────

interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  comment: string | null;
  route_title: string | null;
  status: string;
  ai_score: number | null;
  ai_summary: string | null;
  group_size: number | null;
  budget_rub: number | null;
  desired_dates: string | null;
  proposal_id: string | null;
  /** Откуда заявка — подпись сервера (lib/leads/origin); нет поля — строки нет. */
  origin?: LeadOriginView | null;
  /** Заявка без адресата, кабинетом не взята (14.11): имени и контактов в ответе нет. */
  contact_hidden?: boolean;
  created_at: string;
  updated_at: string;
}

interface LeadsResponse {
  leads: Lead[];
  total: number;
  /** Открыт ли кабинету общий список заявок без адресата (GET /api/leads). */
  unowned_pool?: 'open' | 'closed';
}

/**
 * Что кабинет говорит, когда общий список заявок без адресата ему закрыт
 * (14.11): такие заявки видят компании, которых Ведар допустил на витрину.
 */
export const UNOWNED_POOL_CLOSED_NOTE =
  'Здесь только заявки, адресованные вашей компании. Заявки без адресата (подбор тура, планер) видят только компании, '
  + 'которые Ведар показывает на витрине: в таких заявках имя и телефон человека. На витрину компанию ставит администратор Ведара.';

// ── Хелперы ───────────────────────────────────────────────────────────────────

const fetcher = (url: string) => fetch(url).then(r => r.json());

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  new:              { label: 'Новый',           color: 'text-[var(--ocean)] bg-[var(--ocean)]/10' },
  ai_processing:    { label: 'В разборе', color: 'text-[var(--warning)] bg-[var(--warning)]/10' },
  ai_qualified:     { label: 'Разобрана',color: 'text-[var(--success)] bg-[var(--success)]/10' },
  proposal_sent:    { label: 'Предложение отправлено', color: 'text-[var(--accent)] bg-[var(--accent)]/10' },
  awaiting_confirm: { label: 'Ждёт подтверждения', color: 'text-[var(--warning)] bg-[var(--warning)]/10' },
  contacted:        { label: 'Контакт установлен', color: 'text-[var(--ocean)] bg-[var(--ocean)]/10' },
  qualified:        { label: 'Квалифицирован',   color: 'text-[var(--success)] bg-[var(--success)]/10' },
  converted:        { label: 'Конвертирован',    color: 'text-[var(--success)] bg-[var(--success)]/10' },
  lost:             { label: 'Потерян',          color: 'text-[var(--text-muted)] bg-[var(--bg-hover)]' },
  cancelled:        { label: 'Отменена клиентом', color: 'text-[var(--text-muted)] bg-[var(--bg-hover)]' },
};

const FILTER_OPTIONS = [
  { value: 'all',           label: 'Все' },
  { value: 'new',           label: 'Новые' },
  { value: 'ai_qualified',  label: 'Разобраны' },
  { value: 'proposal_sent', label: 'Отправлено' },
  { value: 'converted',     label: 'Конвертированы' },
];

function ScoreBadge({ score, ai }: { score: number | null; ai: boolean }) {
  if (score === null) return null;
  const color = score >= 80
    ? 'text-[var(--success)] bg-[var(--success)]/10'
    : score >= 50
    ? 'text-[var(--warning)] bg-[var(--warning)]/10'
    : 'text-[var(--text-muted)] bg-[var(--bg-hover)]';
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${color}`}
      title={`${ai ? AI_SCORE_LABEL : FORM_SCORE_LABEL}: ${score}/100`}
    >
      <Brain className="w-3 h-3" />
      {score}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] ?? { label: status, color: 'text-[var(--text-muted)] bg-[var(--bg-hover)]' };
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${cfg.color}`}>
      {cfg.label}
    </span>
  );
}

// ── Строка лида ───────────────────────────────────────────────────────────────

interface LeadRowProps {
  lead: Lead;
  onProcess: (id: string) => void;
  processing: boolean;
}

function LeadRow({ lead, onProcess, processing }: LeadRowProps) {
  const date = new Date(lead.created_at).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  // Не взятую заявку без адресата разбирают и шлют предложение после взятия (14.11).
  const canProcess = !lead.contact_hidden && ['new', 'contacted', 'qualified'].includes(lead.status);
  const hasProposal = !lead.contact_hidden && !!lead.proposal_id;

  // Карточка — НЕ ссылка целиком: внутри неё живут кнопка AI-обработки и
  // ссылка на PDF, а <a> внутри <a> роняет гидратацию React и ведёт себя
  // непредсказуемо в браузере (#1804). Ссылкой стал заголовок, он же растянут
  // невидимой областью по карточке (before:inset-0).
  return (
    <div className="ds-card p-4 flex flex-col sm:flex-row sm:items-center gap-3 hover:bg-[var(--bg-hover)] transition-colors relative">
      {/* Основные данные */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <Link href={`/hub/operator/leads/${lead.id}`}
            className="font-medium text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors before:absolute before:inset-0 before:content-[''] before:z-0">
            {lead.name}
          </Link>
          <StatusBadge status={lead.status} />
          {lead.ai_score !== null && <ScoreBadge score={lead.ai_score} ai={!!lead.ai_summary} />}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--text-muted)]">
          {lead.contact_hidden ? (
            <span data-contact-hidden>Контакты — после взятия заявки</span>
          ) : (
          <span className="flex items-center gap-1">
            <Phone className="w-3 h-3" />
            {lead.phone}
          </span>
          )}
          {lead.route_title && (
            <span className="flex items-center gap-1">
              <ChevronRight className="w-3 h-3" />
              {lead.route_title}
            </span>
          )}
          {lead.group_size && lead.group_size > 1 && (
            <span>{lead.group_size} чел.</span>
          )}
          {lead.budget_rub && (
            <span>до {lead.budget_rub.toLocaleString('ru-RU')} ₽</span>
          )}
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {date}
          </span>
          <LeadOriginLine origin={lead.origin} />
        </div>

        {lead.ai_summary && (
          <p className="mt-1 text-xs text-[var(--text-muted)] line-clamp-1">{lead.ai_summary}</p>
        )}
        {!lead.ai_summary && lead.comment && (
          <p className="mt-1 text-xs text-[var(--text-muted)] line-clamp-1 italic">{lead.comment}</p>
        )}
      </div>

      {/* Действия — поверх растянутой области ссылки (z-10), клики свои */}
      <div className="flex items-center gap-2 shrink-0 relative z-10">
        {hasProposal && (
          <a
            href={`/api/leads/${lead.id}/proposal/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="ds-btn text-xs gap-1 border border-[var(--border)] "
            aria-label="Скачать PDF предложения"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </a>
        )}

        {canProcess ? (
          <button
            onClick={() => onProcess(lead.id)}
            disabled={processing}
            className="ds-btn-primary text-xs gap-1.5 min-w-[140px] justify-center"
            aria-label="Обработать заявку"
          >
            {processing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Обрабатываю...
              </>
            ) : (
              <>
                <Zap className="w-3.5 h-3.5" />
                Обработать
              </>
            )}
          </button>
        ) : hasProposal ? (
          <span className="flex items-center gap-1 text-xs text-[var(--success)]">
            <CheckCircle className="w-3.5 h-3.5" />
            Предложение готово
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ── Главный компонент ──────────────────────────────────────────────────────────

export default function LeadsClient() {
  // Вид — список или доска (CRM фаза 2): выбор запоминается в браузере, как у админа.
  const [view, setView] = useState<View>(() => {
    if (typeof window === 'undefined') return 'list';
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === 'board' ? 'board' : 'list';
    } catch { return 'list'; }
  });
  const setViewPersist = useCallback((v: View) => {
    setView(v);
    try { localStorage.setItem(VIEW_STORAGE_KEY, v); } catch { /* приватное окно — не критично */ }
  }, []);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  // «Обновить» на доске — пересборка доски со свежей загрузкой колонок.
  const [boardKey, setBoardKey] = useState(0);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Доска грузит лидов сама, по колонкам; список не опрашивается зря.
  const { data, error, isLoading, mutate } = useSWR<LeadsResponse>(
    view === 'list' ? `/api/leads?status=${statusFilter}&limit=50` : null,
    fetcher,
    { refreshInterval: 30000 }
  );

  // Открыт ли кабинету общий список заявок без адресата. Спрашивается отдельно
  // от списка: доска грузит колонки сама, а строка нужна в обоих видах.
  const { data: poolState } = useSWR<LeadsResponse>('/api/leads?status=new&limit=1', fetcher);
  const poolClosed = (data ?? poolState)?.unowned_pool === 'closed';

  const handleProcess = useCallback(async (leadId: string) => {
    setProcessingId(leadId);
    setNotification(null);
    try {
      const res = await fetch('/api/leads/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lead_id: leadId }),
      });
      const json = await res.json() as { success?: boolean; error?: string; headline?: string; ai_score?: number; generation_ms?: number };
      if (!res.ok) throw new Error(json.error ?? 'Ошибка обработки');

      setNotification({
        type: 'success',
        text: `Готово за ${((json.generation_ms ?? 0) / 1000).toFixed(1)} сек — "${json.headline}" (${AI_SCORE_LABEL} ${json.ai_score}/100)`,
      });
      mutate();
    } catch (err) {
      setNotification({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ошибка',
      });
    } finally {
      setProcessingId(null);
    }
  }, [mutate]);

  const leads = data?.leads ?? [];
  const total  = data?.total ?? 0;

  // Статистика
  const stats = {
    new:       leads.filter(l => l.status === 'new').length,
    qualified: leads.filter(l => ['ai_qualified', 'qualified'].includes(l.status)).length,
    converted: leads.filter(l => l.status === 'converted').length,
    withScore: leads.filter(l => l.ai_score !== null).length,
  };

  return (
    <div className="ds-page">
      <div className="ds-section">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-6">
          <div>
            <h1 className="ds-h1 flex items-center gap-2">
              <Brain className="w-7 h-7 text-[var(--accent)]" />
              Заявки с сайта
            </h1>
            <p className="text-[var(--text-muted)] text-sm mt-1">
              Заявки туристов с сайта: разбор, подбор тура, ответ
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border)] overflow-hidden text-sm" role="group" aria-label="Вид">
              <button
                type="button"
                onClick={() => setViewPersist('list')}
                aria-pressed={view === 'list'}
                className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 transition-colors ${
                  view === 'list' ? 'bg-[var(--accent)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <List className="w-4 h-4" />
                Список
              </button>
              <button
                type="button"
                onClick={() => setViewPersist('board')}
                aria-pressed={view === 'board'}
                className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 transition-colors ${
                  view === 'board' ? 'bg-[var(--accent)] text-[var(--bg-card)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Columns3 className="w-4 h-4" />
                Доска
              </button>
            </div>
            <button
              onClick={() => (view === 'board' ? setBoardKey((k) => k + 1) : mutate())}
              className="ds-btn gap-1.5 text-sm"
              aria-label="Обновить список"
            >
              <RefreshCw className="w-4 h-4" />
              Обновить
            </button>
          </div>
        </div>

        {poolClosed && (
          <p data-unowned-pool-closed className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            {UNOWNED_POOL_CLOSED_NOTE}
          </p>
        )}

        {/* Доска: перетащите карточку — статус лида меняется (CRM фаза 2). */}
        {view === 'board' && (
          <LeadsKanban
            key={boardKey}
            columns={OPERATOR_COLUMNS}
            cardHref={(l) => `/hub/operator/leads/${l.id}`}
          />
        )}

        {view === 'list' && (<>
        {/* Статы */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            { label: 'Новых',          value: stats.new,       icon: MessageSquare, color: 'text-[var(--ocean)]' },
            { label: 'Квалифицировано',value: stats.qualified, icon: Brain,         color: 'text-[var(--success)]' },
            { label: 'Конвертировано', value: stats.converted, icon: CheckCircle,   color: 'text-[var(--accent)]' },
            { label: 'Разобрано',  value: stats.withScore, icon: BarChart2,     color: 'text-[var(--warning)]' },
          ].map(s => (
            <div key={s.label} className="ds-card p-3 flex items-center gap-3">
              <s.icon className={`w-5 h-5 ${s.color} shrink-0`} />
              <div>
                <div className="text-xl font-bold text-[var(--text-primary)]">{s.value}</div>
                <div className="text-xs text-[var(--text-muted)]">{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Уведомление */}
        {notification && (
          <div className={`flex items-start gap-2 p-3 rounded-lg mb-4 text-sm ${
            notification.type === 'success'
              ? 'bg-[var(--success)]/10 text-[var(--success)]'
              : 'bg-[var(--danger)]/10 text-[var(--danger)]'
          }`}>
            {notification.type === 'success'
              ? <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
              : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            {notification.text}
          </div>
        )}

        {/* Фильтр */}
        <div className="flex items-center gap-2 mb-4 flex-wrap">
          <Filter className="w-4 h-4 text-[var(--text-muted)]" />
          {FILTER_OPTIONS.map(opt => (
            <button
              key={opt.value}
              onClick={() => setStatusFilter(opt.value)}
              className={`min-h-[44px] px-3 rounded-full text-sm transition-colors inline-flex items-center ${
                statusFilter === opt.value
                  ? 'bg-[var(--accent)] text-white'
                  : 'ds-btn text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <span className="ml-auto text-xs text-[var(--text-muted)]">{total} лидов</span>
        </div>

        {/* Список */}
        {isLoading && (
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="ds-skeleton h-20 rounded-lg" />
            ))}
          </div>
        )}

        {error && (
          <div className="ds-card p-6 text-center text-[var(--danger)] flex flex-col items-center gap-2">
            <AlertCircle className="w-8 h-8" />
            <span>Не удалось загрузить лиды</span>
          </div>
        )}

        {!isLoading && !error && leads.length === 0 && (
          <div className="ds-card p-12 text-center text-[var(--text-muted)] flex flex-col items-center gap-3">
            <User className="w-10 h-10 opacity-30" />
            <span>Нет лидов{statusFilter !== 'all' ? ' с таким фильтром' : ''}</span>
          </div>
        )}

        {!isLoading && leads.length > 0 && (
          <div className="space-y-2">
            {leads.map(lead => (
              <LeadRow
                key={lead.id}
                lead={lead}
                onProcess={handleProcess}
                processing={processingId === lead.id}
              />
            ))}
          </div>
        )}

        {/* Подсказка */}
        {!isLoading && leads.some(l => l.status === 'new') && (
          <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-[var(--ocean)]/5 border border-[var(--ocean)]/20 text-sm">
            <FileText className="w-4 h-4 text-[var(--ocean)] shrink-0 mt-0.5" />
            <span className="text-[var(--text-secondary)]">
              Нажмите <strong>Обработать</strong> — система разберёт заявку,
              подберёт туры и сформирует PDF-предложение. Telegram-уведомление отправится автоматически.
            </span>
          </div>
        )}
        </>)}
      </div>
    </div>
  );
}
