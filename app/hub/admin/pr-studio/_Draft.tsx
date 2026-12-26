'use client';

/**
 * Новый черновик: форма слева, живая проверка правил справа (на телефоне — под
 * формой). Проверка идёт кодом в браузере на каждое изменение — без модели.
 * Три помощника работают только по нажатию; их результат ничего не меняет сам:
 * в текст его переносит кнопка.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardHit, PhotoFact, PrFacts } from '@/lib/pr-studio/fact-types';
import { lintPrMaterial, type PrLintResult } from '@/lib/pr-studio/linter';
import { materialText } from '@/lib/pr-studio/material-text';
import type { MaterialList, PrMaterial } from '@/lib/pr-studio/materials';
import { PR_PLATFORM_RULES, PR_PLATFORMS, isPrPlatform, type PrPlatform } from '@/lib/pr-studio/platforms';
import { api } from './_api';
import LintPanel from './_LintPanel';
import { AREA, BTN, BTN_PRIMARY, CARD, INPUT, LABEL } from './_ui';

interface Props {
  editing: PrMaterial | null;
  /** Черновик сохранён: форма остаётся открытой и дальше правит эту же запись. */
  onSaved: (m: PrMaterial) => void;
  onQueued: () => void;
  /** Открыть сохранённый черновик; null — начать новый. */
  onOpen: (m: PrMaterial | null) => void;
  onDirty: (dirty: boolean) => void;
  /** Берётся до запроса; вернёт функцию, которой сообщают число ждущих одобрения. */
  askPending: () => (n: number) => void;
  say: (text: string) => void;
}

interface ViralDraft { title: string; lead: string; checklist: string[]; mistakes: string[]; question: string }
interface ViralData { draft: ViralDraft; lint: PrLintResult; style: string[] }
interface AdaptData { text: string; prepared: string; lint: PrLintResult; style: string[]; disclaimerAdded: boolean }
type Chosen = Pick<CardHit, 'kind' | 'id' | 'title'>;

const consentWords = (p: PhotoFact): string | null =>
  p.consent.state === 'covers' ? `согласие партнёра от ${p.consent.grantedOn}`
    : p.consent.state === 'platform_not_named' ? `согласие партнёра от ${p.consent.grantedOn} называет Telegram и MAX — про эту площадку в нём не сказано`
      : null;

function Photos({ facts, say }: { facts: PrFacts; say: (t: string) => void }) {
  const groups = [
    ...(facts.tours.ok ? facts.tours.data.map((t) => ({ title: t.title, photos: t.photos, note: t.photosNote })) : []),
    ...(facts.places.ok ? facts.places.data.map((p) => ({ title: p.name, photos: p.photos, note: p.photosNote })) : []),
  ];
  if (groups.length === 0) return null;
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      say('Адрес снимка скопирован.');
    } catch {
      say('Скопировать не удалось: выделите адрес и скопируйте вручную.');
    }
  };
  return (
    <section aria-label="Проверенные снимки" className={`${CARD} space-y-4 p-5`}>
      <h2 className="ds-h2">Проверенные снимки</h2>
      <p className="text-sm text-[var(--text-secondary)]">Только свои снимки из базы. Снимок партнёра — при записанном согласии.</p>
      {groups.map((g) => (
        <div key={g.title} className="space-y-2">
          <h3 className="text-sm font-semibold">{g.title}</h3>
          {g.photos.length === 0 && !g.note && <p className="text-sm text-[var(--text-secondary)]">Снимков нет.</p>}
          <ul className="space-y-2">
            {g.photos.map((p) => (
              <li key={p.url} className="flex flex-col gap-2 rounded-lg border border-[var(--border)] p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0">
                  <span className="block break-all font-mono text-xs">{p.url}</span>
                  <span className="block text-[var(--text-secondary)]">
                    {p.credit ? `Фото: ${p.credit}` : 'Автор снимка не записан'}
                    {consentWords(p) ? `; ${consentWords(p)}` : ''}
                  </span>
                </span>
                <button type="button" className={`${BTN} shrink-0`} onClick={() => void copy(p.url)}>Скопировать адрес</button>
              </li>
            ))}
          </ul>
          {g.note && <p className="text-sm text-[var(--text-secondary)]">{g.note[0].toUpperCase() + g.note.slice(1)}.</p>}
        </div>
      ))}
    </section>
  );
}

export default function Draft({ editing, onSaved, onQueued, onOpen, onDirty, askPending, say }: Props) {
  const [platform, setPlatform] = useState<PrPlatform>(editing && isPrPlatform(editing.platform) ? editing.platform : 'dzen');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [lead, setLead] = useState(editing?.lead ?? '');
  const [body, setBody] = useState(editing?.bodyText ?? '');
  const [campaign, setCampaign] = useState('');
  const [partner, setPartner] = useState(editing?.isPartnerMaterial ?? false);
  const [chosen, setChosen] = useState<Chosen[]>([
    ...(editing?.linkedTourIds ?? []).map((id) => ({ kind: 'tour' as const, id: String(id), title: `Тур № ${id}` })),
    ...(editing?.linkedPlaceIds ?? []).map((id) => ({ kind: 'place' as const, id, title: `Место ${id.slice(0, 8)}` })),
  ]);
  const [safety, setSafety] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CardHit[] | null>(null);
  /** Результаты помнят, для какого выбора получены: при другом выборе они не показываются. */
  const [factsFor, setFactsFor] = useState<{ key: string; data: PrFacts } | null>(null);
  const [viralFor, setViralFor] = useState<{ key: string; data: ViralData } | null>(null);
  const [adaptedFor, setAdaptedFor] = useState<{ platform: PrPlatform; campaign: string; data: AdaptData } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; reasons: string[] } | null>(null);
  /** null — список запрещённых туров ещё не пришёл или не прочитался. */
  const [slugs, setSlugs] = useState<string[] | null>(null);
  const [drafts, setDrafts] = useState<PrMaterial[]>([]);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  const lastLoad = useRef(0);

  const loadDrafts = useCallback(async () => {
    const mine = ++lastLoad.current;
    const report = askPending();
    const res = await api<MaterialList>('materials?view=drafts');
    if (res.ok) report(res.data.pending);
    if (mine !== lastLoad.current) return;
    if (!res.ok) { setDraftsError(res.error); return; }
    setDraftsError(null);
    setSlugs(res.data.lintContext.forbiddenTourSlugs);
    setDrafts(res.data.materials);
  }, [askPending]);
  useEffect(() => { void loadDrafts(); }, [loadDrafts]);

  const tourIds = chosen.filter((c) => c.kind === 'tour').map((c) => Number(c.id));
  const placeIds = chosen.filter((c) => c.kind === 'place').map((c) => c.id);
  const content = JSON.stringify([title, lead, body, platform, partner, tourIds, placeIds]);
  const [savedContent, setSavedContent] = useState(content);
  const dirty = content !== savedContent;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const factsKey = JSON.stringify([tourIds, placeIds, safety, platform, campaign.trim()]);
  const facts = factsFor?.key === factsKey ? factsFor.data : null;
  const viral = viralFor?.key === factsKey ? viralFor.data : null;

  const lint = useMemo(
    () => lintPrMaterial({
      text: materialText({ title, lead, body_text: body }), platform, isPartnerMaterial: partner, forbiddenTourSlugs: slugs ?? [],
    }),
    [title, lead, body, platform, partner, slugs],
  );

  const fail = (res: { error: string; body: Record<string, unknown> }) => {
    const reasons = Array.isArray(res.body.reasons) ? res.body.reasons.filter((r): r is string => typeof r === 'string') : [];
    setProblem({ text: res.error, reasons });
  };

  const search = async () => {
    setBusy('search'); setProblem(null);
    const res = await api<CardHit[]>(`cards?q=${encodeURIComponent(query.trim())}`);
    setBusy(null);
    if (res.ok) setHits(res.data); else fail(res);
  };

  const buildFacts = async () => {
    const key = factsKey;
    setBusy('facts'); setProblem(null);
    const res = await api<PrFacts>('fact-builder', {
      tour_ids: tourIds,
      place_ids: placeIds,
      include_safety: safety, platform, campaign: campaign.trim() || undefined,
    });
    setBusy(null);
    if (res.ok) { setFactsFor({ key, data: res.data }); say('Факты собраны из базы.'); } else fail(res);
  };

  const runViral = async () => {
    if (!facts) return;
    const key = factsKey;
    setBusy('viral'); setProblem(null);
    const res = await api<ViralData>('viral-editor', { facts: facts.text, topic: title.trim() || undefined, platform });
    setBusy(null);
    if (res.ok) { setViralFor({ key, data: res.data }); say('Заход готов. В текст он попадёт по кнопке.'); } else fail(res);
  };

  const runAdapt = async () => {
    const asked = { platform, campaign: campaign.trim() };
    setBusy('adapt'); setProblem(null);
    const res = await api<AdaptData>('platform-adapter', { text: body, platform, campaign: campaign.trim() || undefined, is_partner_material: partner });
    setBusy(null);
    if (res.ok) { setAdaptedFor({ ...asked, data: res.data }); say('Текст под площадку готов. В форму он попадёт по кнопке.'); } else fail(res);
  };

  const save = async (toQueue: boolean) => {
    setBusy('save'); setProblem(null);
    const material = {
      title, lead, body_text: body, target_platform: platform, is_partner_material: partner, to_queue: toQueue,
      linked_tour_ids: tourIds,
      linked_place_ids: placeIds,
    };
    const sent = content;
    const res = editing
      ? await api<PrMaterial>(`materials/${editing.id}`, { action: 'save', material, seen_updated_at: editing.updatedAt }, 'PATCH')
      : await api<PrMaterial>('materials', material);
    setBusy(null);
    if (!res.ok) { fail(res); return; }
    say(toQueue ? 'Материал отправлен в очередь одобрения.' : 'Черновик сохранён.');
    if (toQueue) { onQueued(); return; }
    setSavedContent(sent);
    onSaved(res.data);
    await loadDrafts();
  };

  /** Пока идёт сохранение, материал не меняется: иначе «сохранено» говорилось бы о том, чего в запросе не было. */
  const saving = busy === 'save';
  const change = (fn: () => void) => { if (!saving) fn(); };
  const add = (h: CardHit) => setChosen((c) => (c.some((x) => x.kind === h.kind && x.id === h.id) ? c : [...c, { kind: h.kind, id: h.id, title: h.title }]));
  const noFacts = chosen.length === 0 && !safety;
  const rules = PR_PLATFORM_RULES[platform];
  const adapted = adaptedFor?.data ?? null;
  const adaptedFits = adaptedFor?.platform === platform && adaptedFor.campaign === campaign.trim();
  const otherDrafts = drafts.filter((d) => d.id !== editing?.id);
  const lintNote = slugs !== null ? null
    : draftsError ? 'Список запрещённых туров не прочитался: ссылки на туры по названию здесь не проверены. Сервер проверит их при одобрении.'
      : 'Список запрещённых туров ещё читается: ссылки на туры по названию пока не проверены.';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_372px]">
      <div className="space-y-6">
        <section aria-label="Текст материала" className={`${CARD} space-y-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="ds-h2">{editing ? 'Правка материала' : 'Новый черновик'}</h2>
            {editing && <button type="button" className={BTN} aria-disabled={busy !== null} onClick={() => { if (busy === null) onOpen(null); }}>Начать новый</button>}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={LABEL}>
              Площадка
              <select className={`${INPUT} mt-1 font-normal`} value={platform} aria-disabled={saving} onChange={(e) => { const next = e.target.value; if (isPrPlatform(next)) change(() => setPlatform(next)); }}>
                {PR_PLATFORMS.map((p) => <option key={p} value={p}>{PR_PLATFORM_RULES[p].label}</option>)}
              </select>
            </label>
            <label className={LABEL}>
              Кампания для UTM
              <input className={`${INPUT} mt-1 font-normal`} value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="zimnyaya-rybalka" />
            </label>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
            {rules.rules.map((r) => <li key={r}>{r}</li>)}
          </ul>
          <label className={LABEL}>
            Заголовок
            <input className={`${INPUT} mt-1 font-normal`} value={title} readOnly={saving} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </label>
          <label className={LABEL}>
            Заход — первые два предложения
            <textarea className={`${AREA} mt-1 font-normal`} rows={3} value={lead} readOnly={saving} onChange={(e) => setLead(e.target.value)} maxLength={600} />
          </label>
          <label className={LABEL}>
            Текст
            <textarea className={`${AREA} mt-1 font-normal`} rows={12} value={body} readOnly={saving} onChange={(e) => setBody(e.target.value)} />
          </label>
          <label className="flex min-h-[44px] items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={partner} aria-disabled={saving} onChange={(e) => { const next = e.target.checked; change(() => setPartner(next)); }} />
            Материал для партнёров
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN} aria-disabled={busy !== null || title.trim().length < 3} onClick={() => { if (busy === null && title.trim().length >= 3) void save(false); }}>
              Сохранить черновик
            </button>
            <button type="button" className={BTN_PRIMARY} aria-disabled={busy !== null || title.trim().length < 3} onClick={() => { if (busy === null && title.trim().length >= 3) void save(true); }}>
              В очередь одобрения
            </button>
          </div>
        </section>

        <section aria-label="Карточки и помощники" className={`${CARD} space-y-4 p-5`}>
          <h2 className="ds-h2">Карточки и помощники</h2>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (busy === null && query.trim().length >= 2) void search(); }}>
            <label className="sr-only" htmlFor="pr-card-search">Поиск тура или места по названию</label>
            <input id="pr-card-search" className={INPUT} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Тур или место по названию" />
            <button type="submit" className={`${BTN} shrink-0`} aria-disabled={busy !== null || query.trim().length < 2}>Найти</button>
          </form>
          {hits && hits.length === 0 && <p className="text-sm text-[var(--text-secondary)]">По этому названию на витрине ничего нет.</p>}
          {hits && hits.length > 0 && (
            <ul className="space-y-2">
              {hits.map((h) => (
                <li key={`${h.kind}-${h.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-3 text-sm">
                  <span className="min-w-0">
                    <span className="block font-semibold">{h.title}</span>
                    <span className="block text-[var(--text-secondary)]">{h.kind === 'tour' ? `Тур${h.note ? ` — ${h.note}` : ''}` : 'Место'}</span>
                  </span>
                  <button type="button" className={`${BTN} shrink-0`} aria-disabled={saving} onClick={() => change(() => add(h))}>Привязать</button>
                </li>
              ))}
            </ul>
          )}
          {chosen.length > 0 && (
            <ul aria-label="Привязанные карточки" className="flex flex-wrap gap-2">
              {chosen.map((c) => (
                <li key={`${c.kind}-${c.id}`}>
                  <button type="button" className={`${BTN} font-normal`} aria-disabled={saving} onClick={() => change(() => setChosen((all) => all.filter((x) => x !== c)))} aria-label={`Отвязать: ${c.title}`}>
                    {c.title} <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="flex min-h-[44px] items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={safety} onChange={(e) => setSafety(e.target.checked)} />
            Добавить обстановку со страницы безопасности
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} aria-disabled={busy !== null || noFacts} onClick={() => { if (busy === null && !noFacts) void buildFacts(); }}>
              {busy === 'facts' ? 'Собираем…' : 'Собрать факты'}
            </button>
            <button type="button" className={BTN} aria-disabled={busy !== null || !facts} onClick={() => { if (busy === null && facts) void runViral(); }}>
              {busy === 'viral' ? 'Модель пишет…' : 'Сильный заход'}
            </button>
            <button type="button" className={BTN} aria-disabled={busy !== null || body.trim().length < 20} onClick={() => { if (busy === null && body.trim().length >= 20) void runAdapt(); }}>
              {busy === 'adapt' ? 'Модель пишет…' : 'Под площадку'}
            </button>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            «Собрать факты» читает базу и модель не зовёт. «Сильный заход» и «Под площадку» зовут модель один раз на нажатие.
          </p>
          {problem && (
            <div role="alert" className="rounded-lg border border-[var(--warning)] p-3 text-sm">
              <p>{problem.text}</p>
              {problem.reasons.length > 0 && <ul className="mt-2 list-disc pl-5">{problem.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
            </div>
          )}
          {factsFor && !facts && (
            <p className="rounded-lg border border-[var(--warning)] p-3 text-sm">
              Факты собраны для другого выбора карточек, площадки или кампании. Соберите их заново.
            </p>
          )}
          {facts && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Факты из базы</h3>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 text-sm">{facts.text}</pre>
              <button type="button" className={BTN} aria-disabled={saving} onClick={() => change(() => { setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${facts.text}` : facts.text)); say('Факты добавлены в текст.'); })}>
                Добавить факты в текст
              </button>
            </div>
          )}
          {viral && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Сильный заход</h3>
              <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 text-sm">
                <p className="font-semibold">{viral.draft.title}</p>
                <p>{viral.draft.lead}</p>
                {viral.draft.checklist.length > 0 && <ul className="list-disc pl-5">{viral.draft.checklist.map((x) => <li key={x}>{x}</li>)}</ul>}
                {viral.draft.mistakes.length > 0 && <ul className="list-disc pl-5">{viral.draft.mistakes.map((x) => <li key={x}>Ошибка новичка: {x}</li>)}</ul>}
                {viral.draft.question && <p>{viral.draft.question}</p>}
              </div>
              {viral.style.length > 0 && <p className="text-sm text-[var(--warning)]">Слова, которых просили избегать: {viral.style.join(', ')}.</p>}
              <button type="button" className={BTN} aria-disabled={saving} onClick={() => change(() => { setTitle(viral.draft.title); setLead(viral.draft.lead); say('Заголовок и заход подставлены.'); })}>
                Подставить заголовок и заход
              </button>
            </div>
          )}
          {adaptedFor && adapted && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Текст под площадку «{PR_PLATFORM_RULES[adaptedFor.platform].label}»</h3>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 text-sm">{adapted.text}</pre>
              {adapted.disclaimerAdded && <p className="text-sm text-[var(--text-secondary)]">Оговорку в конце дописал код.</p>}
              {adapted.style.length > 0 && <p className="text-sm text-[var(--warning)]">Слова, которых просили избегать: {adapted.style.join(', ')}.</p>}
              {adaptedFits
                ? (
                  <button type="button" className={BTN} aria-disabled={saving} onClick={() => change(() => { setBody(adapted.text); say('Текст заменён на вариант под площадку.'); })}>
                    Заменить текст этим вариантом
                  </button>
                )
                : <p className="text-sm">В форме теперь другая площадка или кампания. Нажмите «Под площадку» ещё раз.</p>}
            </div>
          )}
        </section>

        {facts && <Photos facts={facts} say={say} />}

        {(draftsError !== null || otherDrafts.length > 0) && (
          <section aria-label="Сохранённые черновики" className={`${CARD} space-y-3 p-5`}>
            <h2 className="ds-h2">Сохранённые черновики</h2>
            {draftsError !== null && (
              <div role="alert" className="space-y-3 text-sm">
                <p>Черновики не загрузились: {draftsError}. Это сбой чтения, а не «черновиков нет».</p>
                <button type="button" className={BTN} onClick={() => void loadDrafts()}>Повторить</button>
              </div>
            )}
            <ul className="space-y-2 text-sm">
              {otherDrafts.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-3">
                  <span className="min-w-0">
                    <span className="block font-semibold">{d.title}</span>
                    <span className="block text-[var(--text-secondary)]">{PR_PLATFORM_RULES[isPrPlatform(d.platform) ? d.platform : 'articles'].label}</span>
                  </span>
                  <button type="button" className={`${BTN} shrink-0`} aria-disabled={busy !== null} onClick={() => { if (busy === null) onOpen(d); }}>Открыть</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="xl:sticky xl:top-20 xl:self-start">
        <LintPanel
          lint={lint}
          note={lintNote}
        />
      </div>
    </div>
  );
}
