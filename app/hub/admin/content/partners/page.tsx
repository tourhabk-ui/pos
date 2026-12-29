'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { UPLOAD_PHOTO_MAX_MB } from '@/lib/images/upload-limits';
import Image from 'next/image';
import { Partner } from '@/types';
import {
  DataTable,
  Pagination,
  StatusBadge,
  LoadingSpinner,
  EmptyState,
  Sensitive,
  Column,
} from '@/components/admin/shared';
import {
  Star, Briefcase, Pencil, Trash2, X, Save, Shield, ShieldOff, Plus,
  AlertCircle, CheckCircle, Upload, ImageIcon,
} from 'lucide-react';
import TildaPanel from '@/components/admin/TildaPanel';
import ChannelLinkPanel from '@/components/admin/ChannelLinkPanel';
import { PartnerMaterialsConsentPanel } from '@/components/admin/PartnerMaterialsConsentPanel';
import { PARTNER_GROUP_LABELS } from '@/lib/partners/partner-groups';
import type { PartnerGroup } from '@/lib/partners/partner-groups';
import { photoSrc } from '@/lib/images/variant';

interface EditFormData {
  name: string;
  category: string;
  description: string;
  shortDescription: string;
  slug: string;
  heroImage: string;
  logoImage: string;
  location: { lat?: number | string; lng?: number | string; address?: string; city?: string };
  contact: { phone?: string; email?: string; website?: string; address?: string };
  isVerified: boolean;
  isPublic: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  accommodation: 'Размещение',
  tour_operator: 'Туроператор',
  operator: 'Туроператор',
  transfer: 'Трансфер',
  guide: 'Гид',
  restaurant: 'Ресторан',
  agent: 'Агент',
};

/**
 * Панель одна на «завести» и «править», а признак режима — этот сентинел.
 * Отдельная форма создания разошлась бы с формой правки ровно так же, как
 * расходились копии карточки тура: два места, один смысл.
 */
const NEW_PARTNER = 'new';

const EDITABLE_CATEGORIES = [
  { value: 'operator', label: 'Туроператор' },
  { value: 'guide', label: 'Гид' },
  { value: 'transfer', label: 'Трансфер' },
  { value: 'agent', label: 'Агент' },
  { value: 'restaurant', label: 'Ресторан' },
];

export default function PartnersManagement() {
  const [partners, setPartners] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [verifiedFilter, setVerifiedFilter] = useState('all');
  // Группа по участию (lib/partners/partner-groups): тот же критерий, что
  // на экране «Операторы». Умолчание «все» — этот экран правит карточки,
  // включая импортные, и прятать их по умолчанию нельзя.
  const [kindFilter, setKindFilter] = useState<'all' | PartnerGroup>('all');
  const [groupCounts, setGroupCounts] = useState<Record<PartnerGroup, number>>({ partners: 0, potential: 0 });
  const [fetchError, setFetchError] = useState<string | null>(null);

  /* Edit state */
  const [editId, setEditId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditFormData | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [uploadingType, setUploadingType] = useState<'hero' | 'logo' | null>(null);
  const heroInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const fetchPartners = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError(null);
      const params = new URLSearchParams({ page: currentPage.toString(), limit: '20' });
      if (search) params.append('search', search);
      if (categoryFilter) params.append('category', categoryFilter);
      if (verifiedFilter !== 'all') params.append('verified', verifiedFilter);
      if (kindFilter !== 'all') params.append('kind', kindFilter);

      const response = await fetch(`/api/admin/content/partners?${params}`);
      const result = await response.json();
      if (result.success) {
        setPartners(result.data.data);
        setTotalPages(result.data.pagination.totalPages);
        setTotalCount(result.data.pagination.total);
        if (result.data.groups) setGroupCounts(result.data.groups);
      } else {
        setFetchError(result.error ?? 'Ошибка загрузки партнёров');
      }
    } catch {
      setFetchError('Ошибка сети');
    } finally {
      setLoading(false);
    }
  }, [currentPage, search, categoryFilter, verifiedFilter, kindFilter]);

  useEffect(() => { fetchPartners(); }, [fetchPartners]);

  /* ── Open edit panel ── */
  const openEdit = async (partnerId: string) => {
    setEditId(partnerId);
    setEditLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/content/partners/${partnerId}`);
      const json = await res.json();
      if (json.success) {
        const d = json.data;
        setEditForm({
          name: d.name ?? '',
          category: d.category ?? '',
          description: d.description ?? '',
          shortDescription: d.shortDescription ?? '',
          slug: d.slug ?? '',
          heroImage: d.heroImage ?? '',
          logoImage: d.logoImage ?? '',
          location: {
            lat: d.location?.lat ?? '',
            lng: d.location?.lng ?? '',
            address: d.location?.address ?? '',
            city: d.location?.city ?? '',
          },
          contact: {
            phone: d.contact?.phone ?? '',
            email: d.contact?.email ?? '',
            website: d.contact?.website ?? '',
            address: d.contact?.address ?? '',
          },
          isVerified: d.isVerified ?? false,
          isPublic: d.isPublic ?? false,
        });
      } else {
        setMessage({ text: json.error ?? 'Ошибка загрузки', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Ошибка сети', type: 'error' });
    } finally {
      setEditLoading(false);
    }
  };

  /* ── Завести партнёра ── */
  const openCreate = () => {
    setEditId(NEW_PARTNER);
    setMessage(null);
    setEditLoading(false);
    setEditForm({
      name: '', category: 'operator', description: '', shortDescription: '', slug: '',
      heroImage: '', logoImage: '',
      location: { lat: '', lng: '', address: '', city: '' },
      contact: { phone: '', email: '', website: '', address: '' },
      isVerified: false, isPublic: false,
    });
  };

  const closeEdit = () => {
    setEditId(null);
    setEditForm(null);
    setMessage(null);
  };

  /* ── Save partner ── */
  const handleSave = async () => {
    if (!editId || !editForm) return;
    const creating = editId === NEW_PARTNER;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(
        creating ? '/api/admin/content/partners' : `/api/admin/content/partners/${editId}`,
        {
          method: creating ? 'POST' : 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(editForm),
        },
      );
      const json = await res.json();
      if (json.success) {
        fetchPartners();
        if (creating) {
          // Панель НЕ закрывается: логотип и фото грузятся только к
          // существующей строке (адрес загрузки содержит id), и человеку,
          // который пришёл сюда с логотипом в руке, некуда было бы его деть.
          setEditId(json.data.id);
          setMessage({ text: 'Партнёр заведён — теперь можно загрузить логотип', type: 'success' });
        } else {
          setMessage({ text: 'Партнёр обновлён', type: 'success' });
          setTimeout(() => closeEdit(), 1200);
        }
      } else {
        setMessage({ text: json.error ?? 'Ошибка сохранения', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Ошибка сети', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  /* ── Delete partner ── */
  const handleDelete = async (partnerId: string) => {
    if (!window.confirm('Удалить партнёра? Это действие необратимо.')) return;
    try {
      const res = await fetch(`/api/admin/content/partners/${partnerId}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        setMessage({ text: 'Партнёр удалён', type: 'success' });
        closeEdit();
        fetchPartners();
      } else {
        setMessage({ text: json.error ?? 'Ошибка удаления', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Ошибка сети', type: 'error' });
    }
  };

  /* ── Verify (quick action) ── */
  const handleVerify = async (partnerId: string) => {
    try {
      const response = await fetch(`/api/admin/content/partners/${partnerId}/verify`, { method: 'POST' });
      if (response.ok) fetchPartners();
    } catch {
      // ignore
    }
  };

  /* ── Upload image to S3 ── */
  const handleUpload = async (type: 'hero' | 'logo', file: File) => {
    if (!editId) return;
    setUploadingType(type);
    setMessage(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('type', type);
      const res = await fetch(`/api/admin/content/partners/${editId}/upload`, { method: 'POST', body: fd });
      const json = await res.json();
      if (json.success) {
        setEditForm(prev => prev ? { ...prev, [type === 'hero' ? 'heroImage' : 'logoImage']: json.url } : prev);
        setMessage({ text: type === 'hero' ? 'Главное фото загружено' : 'Логотип загружен', type: 'success' });
      } else {
        setMessage({ text: json.error ?? 'Ошибка загрузки', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Ошибка сети', type: 'error' });
    } finally {
      setUploadingType(null);
    }
  };

  /* ── Delete image from S3 ── */
  const handleDeleteImage = async (type: 'hero' | 'logo') => {
    if (!editId) return;
    setUploadingType(type);
    try {
      const res = await fetch(`/api/admin/content/partners/${editId}/upload`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      const json = await res.json();
      if (json.success) {
        setEditForm(prev => prev ? { ...prev, [type === 'hero' ? 'heroImage' : 'logoImage']: '' } : prev);
      } else {
        setMessage({ text: json.error ?? 'Ошибка удаления', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Ошибка сети', type: 'error' });
    } finally {
      setUploadingType(null);
    }
  };

  const getCategoryLabel = (category: string) => CATEGORY_LABELS[category] || category;

  const columns: Column<Partner>[] = [
    {
      key: 'name',
      header: 'Название',
      sortable: true,
      render: (partner) => (
        <div className="flex items-center">
          {partner.logo && (
            <div className="w-8 h-8 rounded mr-2.5 relative overflow-hidden bg-[var(--bg-hover)]">
              <Image src={photoSrc(partner.logo.url, 320)} alt={partner.name} fill className="object-cover" sizes="32px" />
            </div>
          )}
          <div>
            <p className="font-medium text-[var(--text-primary)] text-xs">{partner.name}</p>
            <p className="text-[10px] text-[var(--text-muted)]">{getCategoryLabel(partner.category)}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Контакт',
      render: (partner) => (
        partner.contact?.phone
          ? <Sensitive as="span" className="text-[var(--text-secondary)] text-xs">{partner.contact.phone}</Sensitive>
          : <span className="text-[var(--text-secondary)] text-xs">—</span>
      ),
    },
    {
      key: 'rating',
      header: 'Рейтинг',
      render: (partner) => (
        <div className="flex items-center gap-1 text-xs">
          <Star className="w-3 h-3 text-[var(--warning)] fill-[var(--warning)]" />
          <span className="text-[var(--text-primary)] font-mono">{partner.rating.toFixed(1)}</span>
          <span className="text-[var(--text-muted)]">({partner.reviewCount})</span>
        </div>
      ),
    },
    {
      key: 'isVerified',
      header: 'Статус',
      render: (partner) => <StatusBadge status={partner.isVerified ? 'success' : 'pending'} />,
    },
    {
      key: 'actions',
      header: '',
      render: (partner) => (
        <div className="flex items-center gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); openEdit(partner.id); }}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center p-2.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
            title="Редактировать"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          {!partner.isVerified && (
            <button
              onClick={(e) => { e.stopPropagation(); handleVerify(partner.id); }}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center p-2.5 rounded-md hover:bg-[var(--success)]/10 text-[var(--text-muted)] hover:text-[var(--success)] transition-colors"
              title="Верифицировать"
            >
              <Shield className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="p-5 lg:p-6 space-y-5 relative">
      {/* Header */}
      <div className="flex items-center gap-2.5">
        <Briefcase className="w-4 h-4 text-[var(--text-muted)]" />
        <h1 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">Управление партнёрами</h1>
        <button
          type="button"
          onClick={openCreate}
          className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 sm:py-1.5 bg-[var(--accent)] text-white text-xs font-medium rounded-lg hover:opacity-90 transition-opacity"
        >
          <Plus className="w-3.5 h-3.5" />
          Завести партнёра
        </button>
      </div>

      {/* Группы по участию — то же разделение, что на экране «Операторы».
          Очередь заявок и работа с потенциальными живут там; здесь это
          фильтр каталога с честными счётчиками. */}
      <div className="flex flex-wrap items-center gap-1">
        {([
          { key: 'all', label: 'Все карточки' },
          { key: 'partners', label: PARTNER_GROUP_LABELS.partners },
          { key: 'potential', label: PARTNER_GROUP_LABELS.potential },
        ] as const).map(t => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setKindFilter(t.key); setCurrentPage(1); }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              kindFilter === t.key
                ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            {t.label}
            {t.key !== 'all' && (
              <span className="ml-1.5 text-[10px] text-[var(--text-muted)]">({groupCounts[t.key]})</span>
            )}
          </button>
        ))}
        <a href="/hub/admin/operators" className="ml-2 text-[11px] text-[var(--ocean)] hover:underline">
          Заявки и подключение — в «Операторах»
        </a>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
        <div className="flex-1 relative">
          <input
            type="text"
            placeholder="Поиск по названию..."
            onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
            className="w-full px-3 py-1.5 text-xs bg-[var(--bg-card)] border border-[var(--border)] rounded-md text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => { setCategoryFilter(e.target.value); setCurrentPage(1); }}
          className="px-3 py-1.5 text-xs bg-[var(--bg-card)] border border-[var(--border)] rounded-md text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
        >
          <option value="">Все категории</option>
          {EDITABLE_CATEGORIES.map(c => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <select
          value={verifiedFilter}
          onChange={(e) => { setVerifiedFilter(e.target.value); setCurrentPage(1); }}
          className="px-3 py-1.5 text-xs bg-[var(--bg-card)] border border-[var(--border)] rounded-md text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
        >
          <option value="all">Все статусы</option>
          <option value="true">Верифицированные</option>
          <option value="false">Не верифицированные</option>
        </select>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <LoadingSpinner size="lg" message="Загрузка партнёров..." />
        </div>
      ) : fetchError ? (
        <div className="flex items-center gap-2 px-3 py-3 text-xs font-medium rounded-lg border bg-[var(--danger)]/8 border-[var(--danger)]/15 text-[var(--danger)]">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {fetchError}
        </div>
      ) : partners.length === 0 ? (
        <EmptyState title="Партнёры не найдены" description="Попробуйте изменить фильтры" />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] text-[var(--text-muted)] font-mono">
              {totalCount} в текущем срезе · партнёров: {groupCounts.partners} · потенциальных: {groupCounts.potential}
            </span>
          </div>
          {/* Вся строка открывает карточку: на телефоне колонка с карандашом
              уезжает за край экрана, и открыть партнёра было нечем (06.08). */}
          <DataTable columns={columns} data={partners} onRowClick={(p) => openEdit(p.id)} />
          <Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} />
        </div>
      )}

      {/* ── Edit slide panel ── */}
      {editId && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 bg-black/30 z-40" onClick={closeEdit} />

          {/* Panel */}
          <div className="fixed top-0 right-0 h-full w-full max-w-md bg-[var(--bg-card)] border-l border-[var(--border)] z-50 shadow-lg overflow-y-auto">
            {/* Panel header */}
            <div className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border)] px-4 py-3 flex items-center justify-between z-10">
              <h2 className="text-xs font-semibold text-[var(--text-primary)]">{editId === NEW_PARTNER ? 'Новый партнёр' : 'Редактирование партнёра'}</h2>
              <button onClick={closeEdit} className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-muted)] transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            {editLoading ? (
              <div className="flex items-center justify-center py-20">
                <LoadingSpinner message="Загрузка..." />
              </div>
            ) : editForm ? (
              <div className="p-4 space-y-4">
                {/* Message */}
                {message && (
                  <div className={`flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border ${
                    message.type === 'success'
                      ? 'bg-[var(--success)]/8 border-[var(--success)]/15 text-[var(--success)]'
                      : 'bg-[var(--danger)]/8 border-[var(--danger)]/15 text-[var(--danger)]'
                  }`}>
                    {message.type === 'success' ? <CheckCircle className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {message.text}
                  </div>
                )}

                {/* Name */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-1.5 block">Название</label>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </div>

                {/* Category */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-1.5 block">Категория</label>
                  <select
                    value={editForm.category}
                    onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  >
                    {EDITABLE_CATEGORIES.map(c => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>

                {/* Slug */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-1.5 block">Slug (URL)</label>
                  <input
                    type="text"
                    value={editForm.slug}
                    onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })}
                    placeholder="kamchatskaya-rybalka"
                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 font-mono"
                  />
                </div>

                {/* Short description */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-1.5 block">Краткое описание</label>
                  <input
                    type="text"
                    value={editForm.shortDescription}
                    onChange={(e) => setEditForm({ ...editForm, shortDescription: e.target.value })}
                    placeholder="До 150 символов для карточек"
                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-1.5 block">Полное описание</label>
                  <textarea
                    value={editForm.description}
                    onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                    rows={3}
                    className="w-full px-3 py-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-sm text-[var(--text-primary)] resize-none focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                  />
                </div>

                {/* Logo */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-2 block">Логотип партнёра</label>
                  {editId === NEW_PARTNER && (
                    // Не украшение: адрес загрузки содержит id партнёра, и до
                    // сохранения его не существует. Без этой строки кнопка
                    // выглядела бы сломанной, а не ещё-не-доступной.
                    <p className="mb-2 text-[11px] text-[var(--text-muted)]">
                      Сначала «Завести» — потом загрузка. Панель останется открытой.
                    </p>
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload('logo', f); e.target.value = ''; }}
                  />
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] overflow-hidden flex items-center justify-center flex-shrink-0">
                      {editForm.logoImage
                        ? <img src={photoSrc(editForm.logoImage, 320)} alt="logo" className="w-full h-full object-contain p-1" />
                        : <ImageIcon className="w-6 h-6 text-[var(--text-muted)]" />
                      }
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        disabled={uploadingType !== null || editId === NEW_PARTNER}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors disabled:opacity-50"
                      >
                        <Upload className="w-3 h-3" />
                        {uploadingType === 'logo' ? 'Загрузка...' : 'Загрузить логотип'}
                      </button>
                      {editForm.logoImage && (
                        <button
                          type="button"
                          onClick={() => handleDeleteImage('logo')}
                          disabled={uploadingType !== null || editId === NEW_PARTNER}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--danger)]/8 border border-[var(--danger)]/20 rounded-lg text-xs text-[var(--danger)] hover:bg-[var(--danger)]/12 transition-colors disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          Удалить
                        </button>
                      )}
                      <p className="text-[10px] text-[var(--text-muted)]">PNG, JPG или WebP, до {UPLOAD_PHOTO_MAX_MB} МБ</p>
                    </div>
                  </div>
                </div>

                {/* Hero image */}
                <div>
                  <label className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-2 block">Главное фото</label>
                  <input
                    ref={heroInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload('hero', f); e.target.value = ''; }}
                  />
                  {editForm.heroImage ? (
                    <div className="mb-2 rounded-lg overflow-hidden h-32 bg-[var(--bg-hover)] relative group">
                      <img src={photoSrc(editForm.heroImage, 640)} alt="hero" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => heroInputRef.current?.click()}
                          disabled={uploadingType !== null || editId === NEW_PARTNER}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-card)] rounded-lg text-xs text-[var(--text-primary)] font-medium hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <Upload className="w-3 h-3" />
                          Заменить
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteImage('hero')}
                          disabled={uploadingType !== null || editId === NEW_PARTNER}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--danger)]/90 rounded-lg text-xs text-[var(--on-danger)] font-medium hover:bg-[var(--danger)] transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          Удалить
                        </button>
                      </div>
                      {uploadingType === 'hero' && (
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                          <span className="text-white text-xs">Загрузка...</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => heroInputRef.current?.click()}
                      disabled={uploadingType !== null || editId === NEW_PARTNER}
                      className="w-full h-24 border-2 border-dashed border-[var(--border)] rounded-lg flex flex-col items-center justify-center gap-2 text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors disabled:opacity-50"
                    >
                      {uploadingType === 'hero' ? (
                        <span className="text-xs">Загрузка...</span>
                      ) : (
                        <>
                          <Upload className="w-5 h-5" />
                          <span className="text-xs">Загрузить фото (до {UPLOAD_PHOTO_MAX_MB} МБ)</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* Location */}
                <div className="border border-[var(--border)] rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-[var(--bg-hover)] border-b border-[var(--border)]">
                    <span className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)]">Координаты и адрес</span>
                  </div>
                  <div className="p-3 space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Широта</label>
                        <input
                          type="number"
                          step="0.0001"
                          value={editForm.location.lat ?? ''}
                          onChange={(e) => setEditForm({ ...editForm, location: { ...editForm.location, lat: e.target.value } })}
                          placeholder="53.0452"
                          className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Долгота</label>
                        <input
                          type="number"
                          step="0.0001"
                          value={editForm.location.lng ?? ''}
                          onChange={(e) => setEditForm({ ...editForm, location: { ...editForm.location, lng: e.target.value } })}
                          placeholder="158.65"
                          className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Город</label>
                      <input
                        type="text"
                        value={editForm.location.city ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, location: { ...editForm.location, city: e.target.value } })}
                        placeholder="Петропавловск-Камчатский"
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Полный адрес</label>
                      <input
                        type="text"
                        value={editForm.location.address ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, location: { ...editForm.location, address: e.target.value } })}
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                  </div>
                </div>

                {/* Contact section */}
                <div className="border border-[var(--border)] rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-[var(--bg-hover)] border-b border-[var(--border)]">
                    <span className="text-[10px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)]">Контактные данные</span>
                  </div>
                  <div className="p-3 space-y-3">
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Телефон</label>
                      <input
                        type="tel"
                        value={editForm.contact.phone ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, contact: { ...editForm.contact, phone: e.target.value } })}
                        placeholder="+7 ..."
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Email</label>
                      <input
                        type="email"
                        value={editForm.contact.email ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, contact: { ...editForm.contact, email: e.target.value } })}
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Сайт</label>
                      <input
                        type="url"
                        value={editForm.contact.website ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, contact: { ...editForm.contact, website: e.target.value } })}
                        placeholder="https://..."
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] mb-1 block">Адрес</label>
                      <input
                        type="text"
                        value={editForm.contact.address ?? ''}
                        onChange={(e) => setEditForm({ ...editForm, contact: { ...editForm.contact, address: e.target.value } })}
                        className="w-full px-3 py-1.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                      />
                    </div>
                  </div>
                </div>

                {/* Ключи Tilda API партнёра — общий блок с экраном «Операторы» */}
                <TildaPanel operatorId={editId} />

                {/* Мессенджеры для заявок (02.11): подключён ли MAX/Telegram — по правилу доставки, и ссылка для подключения. */}
                {editId !== NEW_PARTNER && (
                  <div className="border-t border-[var(--border)] pt-3">
                    <ChannelLinkPanel key={editId} partnerId={editId} title="Мессенджеры для заявок" />
                  </div>
                )}

                {/* Согласие партнёра на материалы его сайта (1321, владелец 23.10). У нового партнёра id ещё нет. */}
                {editId !== NEW_PARTNER && <PartnerMaterialsConsentPanel partnerId={editId} />}

                {/* Toggles */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg">
                    <div className="flex items-center gap-2">
                      {editForm.isVerified
                        ? <Shield className="w-4 h-4 text-[var(--success)]" />
                        : <ShieldOff className="w-4 h-4 text-[var(--text-muted)]" />
                      }
                      <span className="text-xs font-medium text-[var(--text-primary)]">
                        {editForm.isVerified ? 'Верифицирован' : 'Не верифицирован'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditForm({ ...editForm, isVerified: !editForm.isVerified })}
                      className={`relative w-10 h-5 rounded-full transition-colors ${
                        editForm.isVerified ? 'bg-[var(--success)]' : 'bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-[var(--bg-card)] shadow transition-transform ${
                        editForm.isVerified ? 'translate-x-5' : ''
                      }`} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg">
                    <span className="text-xs font-medium text-[var(--text-primary)]">
                      {editForm.isPublic ? 'Публичная страница' : 'Скрыт (не публичный)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditForm({ ...editForm, isPublic: !editForm.isPublic })}
                      className={`relative w-10 h-5 rounded-full transition-colors ${
                        editForm.isPublic ? 'bg-[var(--ocean)]' : 'bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-[var(--bg-card)] shadow transition-transform ${
                        editForm.isPublic ? 'translate-x-5' : ''
                      }`} />
                    </button>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-2">
                  <button
                    onClick={handleSave}
                    disabled={saving || !editForm.name.trim()}
                    className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[var(--accent)] text-white text-xs font-medium rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Сохранение...' : editId === NEW_PARTNER ? 'Завести' : 'Сохранить'}
                  </button>
                  {editId !== NEW_PARTNER && (
                    <button
                      onClick={() => handleDelete(editId)}
                      className="flex items-center justify-center gap-1.5 px-4 py-2.5 bg-[var(--danger)]/10 text-[var(--danger)] text-xs font-medium rounded-lg hover:bg-[var(--danger)]/15 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Удалить
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
