'use client';

import { useEffect, useState, useCallback } from 'react';
import { Protected } from '@/components/auth/Protected';
import { RentalEditQueue, type RentalEditCard } from '@/components/admin/RentalEditQueue';
import { CharterPriceEditQueue, type CharterPriceEditCard } from '@/components/admin/CharterPriceEditQueue';
import { TOUR_BATCH_ACTING, TourEditQueue, type TourEditCard } from '@/components/admin/TourEditQueue';
import { PricingRuleQueue, type PricingRuleCard } from '@/components/admin/PricingRuleQueue';
import { Shield, Check, X, Loader2, Star, MessageSquare, AlertCircle } from 'lucide-react';

interface PendingReview {
  id: string; touristName: string; subjectName: string;
  rating: number; text: string; date: string;
}

export default function ModerationClient() {
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState('');
  const [reviews, setReviews]   = useState<PendingReview[]>([]);
  const [acting, setActing]     = useState<string | null>(null);
  const [edits, setEdits] = useState<RentalEditCard[]>([]);
  const [editsLoading, setEditsLoading] = useState(true);
  const [editsError, setEditsError] = useState('');
  const [actingEdit, setActingEdit] = useState<string | null>(null);
  const [editActionError, setEditActionError] = useState('');
  // Прайс перевозчиков (1355, #2862 этап C): своя очередь, тот же порядок решения.
  const [priceEdits, setPriceEdits] = useState<CharterPriceEditCard[]>([]);
  const [priceEditsLoading, setPriceEditsLoading] = useState(true);
  const [priceEditsError, setPriceEditsError] = useState('');
  const [actingPriceEdit, setActingPriceEdit] = useState<string | null>(null);
  const [priceEditActionError, setPriceEditActionError] = useState('');
  // Туры и правки туров (1507, план готовности 23.11, этап 4): своя очередь, тот же порядок решения.
  const [tourEdits, setTourEdits] = useState<TourEditCard[]>([]);
  const [tourEditsLoading, setTourEditsLoading] = useState(true);
  const [tourEditsError, setTourEditsError] = useState('');
  const [actingTourEdit, setActingTourEdit] = useState<string | null>(null);
  const [tourEditActionError, setTourEditActionError] = useState('');
  // Скидки и наценки туров (1514): правило меняет цену только после одобрения.
  const [pricingRules, setPricingRules] = useState<PricingRuleCard[]>([]);
  const [pricingRulesLoading, setPricingRulesLoading] = useState(true);
  const [pricingRulesError, setPricingRulesError] = useState('');
  const [actingPricingRule, setActingPricingRule] = useState<string | null>(null);
  const [pricingRuleActionError, setPricingRuleActionError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // Контракт API: фильтр — status=unverified, список — data.reviews,
      // поля snake_case. Раньше клиент слал verified=false и читал data.data —
      // очередь модерации всегда выглядела пустой.
      const res = await fetch('/api/admin/content/reviews?status=unverified&limit=50');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? 'Ошибка загрузки');
      const rows = json.data?.reviews ?? [];
      setReviews(rows.map((r: {
        id: string; user_name: string | null; subject_name: string | null;
        rating: number; comment: string | null; created_at: string;
      }) => ({
        id: r.id,
        touristName: r.user_name ?? 'Гость',
        subjectName: r.subject_name ?? 'Объект удалён',
        rating: r.rating,
        text: r.comment ?? '',
        date: r.created_at,
      })));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка загрузки данных');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEdits = useCallback(async () => {
    setEditsLoading(true);
    setEditsError('');
    try {
      const res = await fetch('/api/admin/moderation/rental-edits');
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; data?: { edits?: RentalEditCard[] } } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setEdits(Array.isArray(json.data?.edits) ? json.data.edits : []);
    } catch (e) {
      setEditsError(e instanceof Error ? e.message : 'Не смог загрузить правки прайса');
    } finally {
      setEditsLoading(false);
    }
  }, []);

  const loadPriceEdits = useCallback(async () => {
    setPriceEditsLoading(true);
    setPriceEditsError('');
    try {
      const res = await fetch('/api/admin/moderation/charter-price-edits');
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; data?: { edits?: CharterPriceEditCard[] } } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setPriceEdits(Array.isArray(json.data?.edits) ? json.data.edits : []);
    } catch (e) {
      setPriceEditsError(e instanceof Error ? e.message : 'Не смог загрузить правки прайса перевозчиков');
    } finally {
      setPriceEditsLoading(false);
    }
  }, []);

  const loadTourEdits = useCallback(async () => {
    setTourEditsLoading(true);
    setTourEditsError('');
    try {
      const res = await fetch('/api/admin/moderation/tour-edits');
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; data?: { edits?: TourEditCard[] } } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setTourEdits(Array.isArray(json.data?.edits) ? json.data.edits : []);
    } catch (e) {
      setTourEditsError(e instanceof Error ? e.message : 'Не смог загрузить правки туров');
    } finally {
      setTourEditsLoading(false);
    }
  }, []);

  const loadPricingRules = useCallback(async () => {
    setPricingRulesLoading(true);
    setPricingRulesError('');
    try {
      const res = await fetch('/api/admin/moderation/pricing-rules');
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; data?: { rules?: PricingRuleCard[] } } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setPricingRules(Array.isArray(json.data?.rules) ? json.data.rules : []);
    } catch (e) {
      setPricingRulesError(e instanceof Error ? e.message : 'Не смог загрузить скидки и наценки');
    } finally {
      setPricingRulesLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadTourEdits(); }, [loadTourEdits]);
  useEffect(() => { loadPricingRules(); }, [loadPricingRules]);
  useEffect(() => { loadEdits(); }, [loadEdits]);
  useEffect(() => { loadPriceEdits(); }, [loadPriceEdits]);

  /**
   * Пакет новых туров одной компании (#3959): каждый тур несёт отпечаток своей
   * карточки; ответ называет исход каждого, неопубликованные — словами.
   */
  async function decideTourEditBatch(partnerId: string, ids: string[]) {
    const items = ids
      .map((id) => ({ id, seen: tourEdits.find((row) => row.id === id)?.seen }))
      .filter((i): i is { id: string; seen: string } => typeof i.seen === 'string');
    if (items.length === 0) return;
    setActingTourEdit(TOUR_BATCH_ACTING);
    setTourEditActionError('');
    try {
      const res = await fetch('/api/admin/moderation/tour-edits/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnerId, items }),
      });
      const json = await res.json().catch(() => null) as {
        success?: boolean; error?: string; message?: string;
        data?: { results?: Array<{ id: string; outcome: string; error?: string }> };
      } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      const failed = (json.data?.results ?? []).filter((r) => r.outcome !== 'approved');
      if (failed.length > 0) {
        const titleOf = (id: string) => tourEdits.find((row) => row.id === id)?.tourTitle ?? id;
        setTourEditActionError([json.message ?? '', ...failed.map((f) => `«${titleOf(f.id)}»: ${f.error ?? 'не опубликован'}.`)].join(' ').trim());
      }
    } catch (e) {
      setTourEditActionError(e instanceof Error ? e.message : 'Не смог записать решение');
    } finally {
      setActingTourEdit(null);
    }
    // Опубликованные уходят из очереди, остальные — свежими карточками.
    await loadTourEdits();
  }

  async function decideTourEdit(id: string, action: 'approve' | 'reject', reason?: string) {
    // Одобряется то, что видно в карточке: её отпечаток едет с решением, и
    // сервер не применит правку, дописанную после показа.
    const shown = tourEdits.find((row) => row.id === id);
    if (action === 'approve' && !shown) return;
    setActingTourEdit(id);
    setTourEditActionError('');
    let stale = false;
    try {
      const res = await fetch(`/api/admin/moderation/tour-edits/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'reject' ? { action, reason } : { action, seen: shown?.seen }),
      });
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      stale = res.status === 409 || res.status === 404;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setTourEdits((prev) => prev.filter((row) => row.id !== id));
    } catch (e) {
      setTourEditActionError(e instanceof Error ? e.message : 'Не смог записать решение');
    } finally {
      setActingTourEdit(null);
    }
    // Правка изменилась, решение уже есть или тур удалён — карточка устарела, показать свежую.
    if (stale) await loadTourEdits();
  }

  async function decidePricingRule(id: string, action: 'approve' | 'reject', reason?: string) {
    // Одобряется то, что видно в карточке: её отпечаток едет с решением.
    const shown = pricingRules.find((row) => row.id === id);
    if (action === 'approve' && !shown) return;
    setActingPricingRule(id);
    setPricingRuleActionError('');
    let stale = false;
    try {
      const res = await fetch(`/api/admin/moderation/pricing-rules/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'reject' ? { action, reason } : { action, seen: shown?.seen }),
      });
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      stale = res.status === 409 || res.status === 404;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setPricingRules((prev) => prev.filter((row) => row.id !== id));
    } catch (e) {
      setPricingRuleActionError(e instanceof Error ? e.message : 'Не смог записать решение');
    } finally {
      setActingPricingRule(null);
    }
    // Правило изменилось, решение уже есть или тур удалён — карточка устарела, показать свежую.
    if (stale) await loadPricingRules();
  }

  async function decidePriceEdit(id: string, action: 'approve' | 'reject', reason?: string) {
    // Одобряется то, что видно в карточке: все поля черновика едут с решением.
    const shown = priceEdits.find((row) => row.id === id);
    if (action === 'approve' && !shown) return;
    setActingPriceEdit(id);
    setPriceEditActionError('');
    let stale = false;
    try {
      const res = await fetch(`/api/admin/moderation/charter-price-edits/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'reject' ? { action, reason } : { action, seen: shown?.draft }),
      });
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      stale = res.status === 409;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setPriceEdits((prev) => prev.filter((row) => row.id !== id));
    } catch (e) {
      setPriceEditActionError(e instanceof Error ? e.message : 'Не смог записать решение');
    } finally {
      setActingPriceEdit(null);
    }
    if (stale) await loadPriceEdits();
  }

  async function decideEdit(id: string, action: 'approve' | 'reject', reason?: string) {
    // Одобряется то, что видно в карточке: цена и описание едут вместе с
    // решением, и сервер не применит черновик, переписанный после показа.
    const shown = edits.find((row) => row.id === id);
    if (action === 'approve' && !shown) return;
    setActingEdit(id);
    setEditActionError('');
    let stale = false;
    try {
      const res = await fetch(`/api/admin/moderation/rental-edits/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'reject'
          ? { action, reason }
          : { action, seenPrice: shown?.draftPrice ?? null, seenConditions: shown?.draftConditions ?? null }),
      });
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      stale = res.status === 409;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `HTTP ${res.status}`);
      setEdits((prev) => prev.filter((row) => row.id !== id));
    } catch (e) {
      setEditActionError(e instanceof Error ? e.message : 'Не смог записать решение');
    } finally {
      setActingEdit(null);
    }
    // Черновик изменился или решение уже есть — карточка устарела, показать свежую.
    if (stale) await loadEdits();
  }

  async function moderate(id: string, action: 'approve' | 'delete') {
    setActing(id);
    try {
      const res = await fetch(`/api/admin/content/reviews/${id}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error ?? 'Ошибка');
      setReviews(prev => prev.filter(r => r.id !== id));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setActing(null);
    }
  }

  return (
    <Protected roles={['admin']}>
      <div className="max-w-4xl mx-auto p-6">
        <div className="flex items-center gap-3 mb-6">
          <Shield className="w-6 h-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-bold text-[var(--text-primary)]">Модерация</h1>
          {!loading && reviews.length > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--warning)]/15 text-[var(--warning)]">
              {reviews.length} ожидают
            </span>
          )}
        </div>

        <TourEditQueue
          loading={tourEditsLoading}
          error={tourEditsError}
          edits={tourEdits}
          actingId={actingTourEdit}
          actionError={tourEditActionError}
          onRetry={loadTourEdits}
          onApprove={(id) => decideTourEdit(id, 'approve')}
          onReject={(id, reason) => decideTourEdit(id, 'reject', reason)}
          onApproveBatch={(partnerId, ids) => decideTourEditBatch(partnerId, ids)}
        />

        <PricingRuleQueue
          loading={pricingRulesLoading}
          error={pricingRulesError}
          rules={pricingRules}
          actingId={actingPricingRule}
          actionError={pricingRuleActionError}
          onRetry={loadPricingRules}
          onApprove={(id) => decidePricingRule(id, 'approve')}
          onReject={(id, reason) => decidePricingRule(id, 'reject', reason)}
        />

        <RentalEditQueue
          loading={editsLoading}
          error={editsError}
          edits={edits}
          actingId={actingEdit}
          actionError={editActionError}
          onRetry={loadEdits}
          onApprove={(id) => decideEdit(id, 'approve')}
          onReject={(id, reason) => decideEdit(id, 'reject', reason)}
        />

        <CharterPriceEditQueue
          loading={priceEditsLoading}
          error={priceEditsError}
          edits={priceEdits}
          actingId={actingPriceEdit}
          actionError={priceEditActionError}
          onRetry={loadPriceEdits}
          onApprove={(id) => decidePriceEdit(id, 'approve')}
          onReject={(id, reason) => decidePriceEdit(id, 'reject', reason)}
        />

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center py-16 gap-3">
            <AlertCircle className="w-8 h-8 text-[var(--danger)]" />
            <p className="text-[var(--text-secondary)] text-sm">{error}</p>
            <button onClick={load} className="text-sm text-[var(--accent)] underline">Повторить</button>
          </div>
        ) : reviews.length === 0 ? (
          <div className="text-center py-16">
            <MessageSquare className="w-12 h-12 text-[var(--text-muted)] mx-auto mb-3" />
            <p className="text-[var(--text-secondary)]">Очередь модерации пуста</p>
            <p className="text-sm text-[var(--text-muted)]">Все отзывы проверены</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reviews.map(review => (
              <div key={review.id} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-medium text-[var(--text-primary)]">{review.touristName}</span>
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map(s => (
                          <Star
                            key={s}
                            className={`w-3.5 h-3.5 ${s <= review.rating ? 'text-[var(--warning)] fill-[var(--warning)]' : 'text-[var(--text-muted)]'}`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mb-2">
                      {review.subjectName} | {new Date(review.date).toLocaleDateString('ru-RU')}
                    </p>
                    <p className="text-sm text-[var(--text-secondary)]">{review.text}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => moderate(review.id, 'approve')}
                      disabled={acting === review.id}
                      className="min-h-[44px] px-3 py-2 rounded-lg bg-[var(--success)] text-[var(--text-primary)] text-sm font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-50"
                    >
                      {acting === review.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      Одобрить
                    </button>
                    <button
                      onClick={() => moderate(review.id, 'delete')}
                      disabled={acting === review.id}
                      className="min-h-[44px] px-3 py-2 rounded-lg bg-[var(--danger)] text-[var(--text-primary)] text-sm font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-50"
                    >
                      {acting === review.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
                      Отклонить
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Protected>
  );
}
