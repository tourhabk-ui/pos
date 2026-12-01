'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2, Phone, Globe, FileText, Check,
  ChevronRight, Loader2, CreditCard, Shield, AlertTriangle, Send
} from 'lucide-react';
import { profileStatusView } from '@/lib/operator/profile-status';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { MessengerConnectCard, fetchMessengerCode, type MessengerCodeView } from '@/components/operator/MessengerConnectCard';

// ─── Types ────────────────────────────────────────────────────────────────────

interface OperatorProfile {
  id: string;
  company_name: string;
  category: string;
  description: string | null;
  short_description: string | null;
  profile_status: string;
  onboarding_completed: boolean;
  contacts: Record<string, string> | null;
  payout_method: string | null;
  payout_verified: boolean;
  /** Канал заявок по правилу доставки (lib/partners/reach): MAX или Telegram. */
  telegram_notifications?: { status: ChannelStatus };
}

type ChannelStatus = 'connected' | 'not_connected' | 'unknown';

// ─── Step 1 — Профиль компании ────────────────────────────────────────────────

function Step1Profile({
  profile,
  onNext,
}: {
  profile: OperatorProfile;
  onNext: () => void;
}) {
  const [description,       setDescription]       = useState(profile.description ?? '');
  const [short_description, setShortDescription]  = useState(profile.short_description ?? '');
  const [phone,             setPhone]              = useState(profile.contacts?.phone    ?? '');
  const [telegram,          setTelegram]           = useState(profile.contacts?.telegram ?? '');
  const [website,           setWebsite]            = useState(profile.contacts?.website  ?? '');
  const [saving,            setSaving]             = useState(false);
  const [error,             setError]              = useState('');

  async function save() {
    if (!description.trim()) { setError('Заполните описание компании'); return; }
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/hub/operator/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description, short_description, phone, telegram, website }),
      });
      const j: unknown = await res.json();
      if (typeof j === 'object' && j !== null && 'success' in j && (j as { success: boolean }).success) {
        onNext();
      } else {
        const err = (j as { error?: string }).error;
        setError(err ?? 'Ошибка сохранения');
      }
    } catch {
      setError('Сетевая ошибка');
    } finally {
      setSaving(false);
    }
  }

  const inputCls = 'w-full px-3 py-2.5 text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors';
  const labelCls = 'block text-sm font-medium text-[var(--text-secondary)] mb-1.5';

  return (
    <div className="space-y-5">
      <div>
        <label className={labelCls}>Описание компании <span className="text-[var(--danger)]">*</span></label>
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Расскажите о вашей компании: опыт, специализация, что делает вас особенными..."
          rows={5}
          maxLength={2000}
          className={`${inputCls} resize-none`}
        />
        <p className="text-[10px] text-[var(--text-muted)] mt-1">{description.length}/2000</p>
      </div>

      <div>
        <label className={labelCls}>Краткое описание</label>
        <input
          value={short_description}
          onChange={e => setShortDescription(e.target.value)}
          placeholder="1–2 предложения для карточки в каталоге"
          maxLength={300}
          className={inputCls}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className={labelCls}><Phone className="w-3.5 h-3.5 inline mr-1" />Телефон</label>
          <input
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="+7 (900) 000-00-00"
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Telegram для клиентов</label>
          <input
            value={telegram}
            onChange={e => setTelegram(e.target.value)}
            placeholder="@username"
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}><Globe className="w-3.5 h-3.5 inline mr-1" />Сайт</label>
        <input
          value={website}
          onChange={e => setWebsite(e.target.value)}
          placeholder="https://yoursite.ru"
          className={inputCls}
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/10">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[var(--danger)]" />
          <p className="text-sm text-[var(--text-primary)]">{error}</p>
        </div>
      )}

      <button
        onClick={save}
        disabled={saving}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 py-3 bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        Сохранить и продолжить
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

// ─── Шаг «Куда присылать заявки» (#3958) ──────────────────────────────────────

/** Без канала заявки до оператора не доходят — это говорится прямо, а не молчанием. */
export const NO_CHANNEL_NOTE =
  'Заявки к вам не дойдут, пока не привязан канал. Привязать можно и позже — в профиле, блок «Заявки в Telegram и MAX».';

const CHANNEL_FIELD_NOTE =
  'Поле «Telegram для клиентов» на прошлом шаге — контакт для туристов, уведомления туда не приходят.';

const LOADING_PANEL: MessengerCodeView = {
  loading: true, error: null, code: null, telegramUrl: null, maxUrl: null, telegramQr: null, maxQr: null,
};

/**
 * Привязка канала заявок прямо в онбординге. До #3958 онбординг его не
 * просил, а одобрение без канала закрыто (lib/partners/storefront-gate):
 * оператор заканчивал настройку, администратор жал «Одобрить», получал отказ
 * и шёл выдавать ссылку руками. Закончить без канала можно — со строкой
 * `NO_CHANNEL_NOTE`; администратор видит «Нет канала» в очереди.
 */
export function StepChannel({ initialStatus, finalStep, onNext }: {
  initialStatus: ChannelStatus;
  /** Последний ли это шаг: «Завершить» или «Продолжить». */
  finalStep: boolean;
  onNext: () => void | Promise<void>;
}) {
  const [status, setStatus] = useState<ChannelStatus>(initialStatus);
  const [panel, setPanel] = useState<MessengerCodeView | null>(initialStatus === 'connected' ? null : LOADING_PANEL);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialStatus === 'connected') return;
    let cancelled = false;
    void fetchMessengerCode().then((p) => { if (!cancelled) setPanel(p); });
    return () => { cancelled = true; };
  }, [initialStatus]);

  async function issue() {
    setPanel((prev) => ({ ...(prev ?? LOADING_PANEL), loading: true, error: null }));
    setPanel(await fetchMessengerCode());
  }

  async function recheck() {
    setChecking(true);
    try {
      const r = await fetch('/api/hub/operator/profile');
      const j = (await r.json().catch(() => null)) as { data?: { telegram_notifications?: { status?: ChannelStatus } } } | null;
      setStatus(j?.data?.telegram_notifications?.status ?? 'unknown');
    } catch {
      setStatus('unknown');
    } finally {
      setChecking(false);
    }
  }

  async function next() {
    setBusy(true);
    try { await onNext(); } finally { setBusy(false); }
  }

  const connected = status === 'connected';
  const label = finalStep
    ? (connected ? 'Завершить настройку' : 'Завершить без канала')
    : (connected ? 'Продолжить' : 'Продолжить без канала');

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--text-secondary)]">
        Сюда придут заявки туристов. MAX — основной канал: только там у заявки кнопки «Подтвердить»
        и «Отклонить» и контакты туриста. Telegram — запасной.
      </p>
      <MessengerConnectCard status={status} panel={panel} onIssue={() => { void issue(); }} maxFirst fieldNote={CHANNEL_FIELD_NOTE} />
      {!connected && (
        <button
          type="button"
          onClick={() => { void recheck(); }}
          disabled={checking}
          className="ds-btn ds-btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4"
        >
          {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Я отправил код — проверить
        </button>
      )}
      {!connected && (
        <p role="note" className="text-sm text-[var(--warning)]">{NO_CHANNEL_NOTE}</p>
      )}
      <button
        type="button"
        onClick={() => { void next(); }}
        disabled={busy}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 py-3 bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-lg font-medium text-sm transition-colors disabled:opacity-50"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        {label}
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

// ─── Step 2 — Реквизиты для выплат ───────────────────────────────────────────

type PayoutMethod = 'sbp' | 'bank';

/**
 * Завершение онбординга: ответ читается, а не игнорируется.
 *
 * До 11.09 обе кнопки шага 2 слали PATCH и уходили на дашборд, не глядя на
 * результат; если PATCH не прошёл, дашборд тут же возвращал сюда — петля без
 * единого слова человеку (#1798).
 */
async function completeOnboarding(): Promise<string | null> {
  try {
    const res = await fetch('/api/hub/operator/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ complete_onboarding: true }),
    });
    const j = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    if (!res.ok || !j?.success) {
      return j?.error ?? `Не удалось завершить настройку (HTTP ${res.status})`;
    }
    return null;
  } catch {
    return 'Сетевая ошибка: настройка не завершена';
  }
}

function Step2Payout({ onFinish }: { onFinish: () => void }) {
  const [method,  setMethod]  = useState<PayoutMethod>('sbp');
  const [phone,   setPhone]   = useState('');
  const [inn,     setInn]     = useState('');
  const [bik,     setBik]     = useState('');
  const [account, setAccount] = useState('');
  const [name,    setName]    = useState('');
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      const details =
        method === 'sbp'
          ? { method: 'sbp', phone }
          : { method: 'bank', inn, bik, account, name };

      const payRes = await fetch('/api/hub/operator/payouts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
      const pj: unknown = await payRes.json().catch(() => null);
      if (payRes.ok && typeof pj === 'object' && pj !== null && 'success' in pj && (pj as { success: boolean }).success) {
        const failure = await completeOnboarding();
        if (failure) { setError(failure); return; }
        onFinish();
      } else {
        const err = (pj as { error?: string } | null)?.error;
        // 503 — шифрование реквизитов недоступно: это отказ сервиса, а не
        // ошибка оператора, и выход из него есть — «Пропустить».
        setError(payRes.status === 503
          ? `${err ?? 'Реквизиты сейчас сохранить нельзя'}. Можно пропустить шаг и добавить их позже в разделе «Финансы».`
          : err ?? 'Ошибка сохранения');
      }
    } catch {
      setError('Сетевая ошибка');
    } finally {
      setSaving(false);
    }
  }

  const inputCls = 'w-full px-3 py-2.5 text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors';
  const labelCls = 'block text-sm font-medium text-[var(--text-secondary)] mb-1.5';

  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        {(['sbp', 'bank'] as const).map(m => (
          <button
            key={m}
            onClick={() => setMethod(m)}
            className={`flex-1 py-2.5 text-sm font-medium rounded-lg border transition-colors ${
              method === m
                ? 'bg-[var(--accent)]/10 border-[var(--accent)] text-[var(--accent)]'
                : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/50'
            }`}
          >
            {m === 'sbp' ? 'СБП' : 'Расчётный счёт'}
          </button>
        ))}
      </div>

      {method === 'sbp' ? (
        <div>
          <label className={labelCls}>Телефон СБП</label>
          <input
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="+79001234567"
            className={inputCls}
          />
          <p className="text-[10px] text-[var(--text-muted)] mt-1">Формат: +7XXXXXXXXXX</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label className={labelCls}>Название организации / ФИО ИП или самозанятого</label>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="ООО «Компания»" className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>ИНН</label>
              <input value={inn} onChange={e => setInn(e.target.value)} placeholder="1234567890" maxLength={12} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>БИК</label>
              <input value={bik} onChange={e => setBik(e.target.value)} placeholder="044525225" maxLength={9} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Расчётный счёт (20 цифр)</label>
            <input value={account} onChange={e => setAccount(e.target.value)} placeholder="40702810000000000000" maxLength={20} className={inputCls} />
          </div>
        </div>
      )}

      <div className="flex items-start gap-2 p-3 bg-[var(--ocean)]/5 border border-[var(--ocean)]/15 rounded-lg">
        <Shield className="w-4 h-4 text-[var(--ocean)] mt-0.5 shrink-0" />
        <p className="text-xs text-[var(--text-secondary)]">
          Реквизиты хранятся в зашифрованном виде. Выплата проводится после верификации.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/10">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[var(--danger)]" />
          <p className="text-sm text-[var(--text-primary)]">{error}</p>
        </div>
      )}

      <div className="flex gap-3">
        <button
          onClick={async () => {
            setSaving(true);
            const failure = await completeOnboarding();
            setSaving(false);
            if (failure) { setError(failure); return; }
            onFinish();
          }}
          disabled={saving}
          className="flex-1 min-h-[44px] py-3 border border-[var(--border)] text-[var(--text-secondary)] rounded-lg text-sm hover:text-[var(--text-primary)] transition-colors disabled:opacity-50"
        >
          Пропустить
        </button>
        <button
          onClick={save}
          disabled={saving}
          className="flex-1 min-h-[44px] flex items-center justify-center gap-2 py-3 bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white rounded-lg font-medium text-sm transition-colors disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Завершить настройку
        </button>
      </div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

// Реквизиты для выплат нужны, только пока платформа принимает оплату: при
// выключенном приёме (05.10) денег через Ведар не идёт и выплачивать нечего —
// шаг не показывается, настройка завершается на профиле.
// Шаг канала — второй всегда (#3958): без канала заявки не доходят.
const STEPS = platformAcceptsPayments()
  ? [
      { icon: Building2, label: 'Профиль компании' },
      { icon: Send, label: 'Куда присылать заявки' },
      { icon: CreditCard, label: 'Реквизиты' },
    ]
  : [
      { icon: Building2, label: 'Профиль компании' },
      { icon: Send, label: 'Куда присылать заявки' },
    ];

export default function OnboardingClient() {
  const router = useRouter();
  const [step, setStep]       = useState(0);
  const [profile, setProfile] = useState<OperatorProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [finishError, setFinishError] = useState<string | null>(null);

  const [blocked, setBlocked] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/hub/operator/profile')
      .then(async (r) => {
        const j: unknown = await r.json().catch(() => null);
        if (typeof j === 'object' && j !== null && 'data' in j && (j as { data: OperatorProfile | null }).data) {
          const data = (j as { data: OperatorProfile }).data;
          setProfile(data);
          if (data.onboarding_completed) router.replace('/hub/operator');
          return;
        }
        const code = typeof j === 'object' && j !== null && 'code' in j ? (j as { code?: string }).code : undefined;
        const error = typeof j === 'object' && j !== null && 'error' in j ? (j as { error?: string }).error : undefined;
        setBlocked(code === 'admin_no_company' && error
          ? error
          : 'Профиль ещё не открылся. Обновите страницу.');
      })
      .catch(() => setBlocked('Нет связи — настройка не открылась. Обновите страницу.'))
      .finally(() => setLoading(false));
  }, [router]);

  function finish() {
    router.replace('/hub/operator');
  }

  async function finishWithoutPayout() {
    const failure = await completeOnboarding();
    if (failure) { setFinishError(failure); return; }
    finish();
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[60vh]">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="text-center py-20 text-[var(--text-secondary)]" role="status">
        {blocked ?? 'Открываем настройку профиля…'}
      </div>
    );
  }

  const StepIcon = STEPS[step].icon;

  return (
    <div className="max-w-lg mx-auto px-4 py-10">
      {/* Header */}
      <div className="text-center mb-8">
        <h1 className="text-2xl font-bold font-playfair text-[var(--text-primary)] mb-2">
          Настройка профиля
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          {/*
            Четыре подписи, а не две: у profile_status четыре значения по CHECK
            базы, и «одобрена» всем подряд читал даже тот, кому отказали
            (#1798). Словарь общий — lib/operator/profile-status.
          */}
          {profile.company_name} · {profileStatusView(profile.profile_status).onboarding}
        </p>
      </div>

      {/* Stepper */}
      <div className="flex items-center mb-8">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const done = i < step;
          const active = i === step;
          return (
            <div key={i} className="flex items-center flex-1 last:flex-none">
              <div className={`flex items-center gap-2 ${active ? 'text-[var(--accent)]' : done ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-colors ${
                  active ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                  : done  ? 'border-[var(--success)] bg-[var(--success)]/10'
                  : 'border-[var(--border)]'
                }`}>
                  {done
                    ? <Check className="w-4 h-4 text-[var(--success)]" />
                    : <Icon className="w-4 h-4" />
                  }
                </div>
                <span className="text-xs font-medium hidden sm:block">{s.label}</span>
              </div>
              {i < STEPS.length - 1 && (
                <div className={`flex-1 h-px mx-3 transition-colors ${done ? 'bg-[var(--success)]' : 'bg-[var(--border)]'}`} />
              )}
            </div>
          );
        })}
      </div>

      {/* Step content */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-6">
        <div className="flex items-center gap-2 mb-5">
          <StepIcon className="w-5 h-5 text-[var(--accent)]" />
          <h2 className="font-semibold text-[var(--text-primary)]">{STEPS[step].label}</h2>
        </div>

        {step === 0 && (
          <Step1Profile
            profile={profile}
            onNext={() => setStep(1)}
          />
        )}
        {step === 1 && (
          <StepChannel
            initialStatus={profile.telegram_notifications?.status ?? 'unknown'}
            finalStep={!platformAcceptsPayments()}
            onNext={platformAcceptsPayments() ? () => setStep(2) : finishWithoutPayout}
          />
        )}
        {step === 2 && platformAcceptsPayments() && (
          <Step2Payout onFinish={finish} />
        )}
        {finishError && (
          <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{finishError}</p>
        )}
      </div>

      {/* Status notice */}
      {profile.profile_status === 'pending' && (
        <div className="mt-4 flex items-start gap-2 p-3 bg-[var(--warning)]/5 border border-[var(--warning)]/20 rounded-lg">
          <FileText className="w-4 h-4 text-[var(--warning)] mt-0.5 shrink-0" />
          <p className="text-xs text-[var(--text-secondary)]">
            Ваша заявка на рассмотрении. После одобрения профиль станет публичным.
            Вы можете настроить профиль уже сейчас.
          </p>
        </div>
      )}
    </div>
  );
}
