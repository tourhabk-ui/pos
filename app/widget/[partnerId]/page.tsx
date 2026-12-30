'use client';

/**
 * Окно чата виджета партнёра (iframe из public/widget/embed.js на сайте
 * партнёра).
 *
 * Аудит 15.10, WID-safety:
 *  - Заявка — только формой. Чат больше не превращает первое сообщение в
 *    «лид» без телефона и согласия; вместо этого кнопка «Оставить заявку» (в
 *    шапке всегда и под ответом помощника) открывает в этом же окне ту же
 *    форму `/widget/lead-form/<slug>` — с телефоном, согласием на ПД и
 *    адресатом-партнёром. Разговор при этом не теряется: форма живёт во
 *    вложенном окне вместо ленты, «Закрыть» и Esc формы возвращают в чат —
 *    к последнему ответу, а не к началу ленты (R-chat).
 *    Хост и путь страницы партнёра окно передаёт в адрес формы (W3-widget).
 *  - Постоянная строка «Экстренно — 112» — текстом, не ссылкой tel:112, в
 *    каждом состоянии окна: загрузка, не найден, не загрузился, готов (R-chat).
 *    Своей SOS-кнопки и своего набора 112 здесь нет и быть не должно (§11,
 *    #887: SOS — только EmergencyAction, и в /widget он не монтируется);
 *    блок 112 при признаках ЧП ставит сервер в ответ.
 *  - Ошибки с тремя исходами: чат не найден или выключен (404) — не то же,
 *    что «не загрузился» (сеть, сбой).
 *
 * Аудит 15.10, WID-lang: строки окна — на языке браузера посетителя (ru, en,
 * zh) из одного словаря lib/embed/widget-i18n; язык уходит и в запрос чата,
 * чтобы отказы и блок 112 сервер отдал на нём же. Приветствие партнёра не
 * переводится — переводится только наша заготовка на месте незаданного.
 *
 * Сторожа: tests/unit/widget-chat-page.test.tsx, tests/unit/widget-lang.test.tsx
 * (рендер).
 */

import { isImeKeyEvent } from '@/lib/ui/ime';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Send } from 'lucide-react';
import { trimWidgetHistory, type WidgetTurn } from '@/lib/embed/widget-chat-limits';
import { readWidgetOriginParams, type WidgetOriginInput } from '@/lib/embed/widget-origin';
import { widgetGreeting, widgetTexts, type WidgetLang, type WidgetTexts } from '@/lib/embed/widget-i18n';
import { useWidgetLang } from '@/hooks/use-widget-lang';
import { photoSrc } from '@/lib/images/variant';

interface PartnerConfig {
  name: string;
  greeting: string;
  accentColor: string;
  logo: string | null;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; config: PartnerConfig }
  | { kind: 'not_found' }
  | { kind: 'failed' };

const API_BASE = typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.host}`
  : '';

/**
 * Адрес формы заявки партнёра — та же форма, что у кнопки lead.js.
 *
 * Хост и путь страницы партнёра (их положил в адрес этого окна embed.js)
 * передаются в адрес формы явно, как это делает lead.js: заявка из чата несёт
 * «откуда пришёл» своими параметрами, а не только через document.referrer,
 * который политика реферера может урезать. Без хоста — без обоих: путь без
 * хоста ни о чём не говорит (аудит 15.10, W3-widget, стык WID-safety и
 * WID-measure).
 */
function leadFormPath(slug: string, origin: WidgetOriginInput): string {
  const base = `/widget/lead-form/${encodeURIComponent(slug)}`;
  if (!origin.host) return base;
  const q = new URLSearchParams({ host: origin.host });
  if (origin.path) q.set('path', origin.path);
  return `${base}?${q.toString()}`;
}

export default function WidgetPage() {
  const params = useParams();
  const partnerId = params.partnerId as string;
  const lang = useWidgetLang();
  const t = widgetTexts(lang);

  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [messages, setMessages] = useState<WidgetTurn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [sessionId] = useState(() => `w_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const leadFrame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!partnerId) return;
    fetch(`${API_BASE}/api/widget/partner/${encodeURIComponent(partnerId)}`)
      .then(async (r) => {
        if (r.status === 404) { setLoad({ kind: 'not_found' }); return; }
        const data: unknown = await r.json();
        const d = data as { success?: boolean; data?: PartnerConfig };
        if (r.ok && d.success && d.data) {
          setLoad({ kind: 'ready', config: d.data });
          setMessages([{ role: 'assistant', content: d.data.greeting }]);
        } else {
          setLoad({ kind: 'failed' });
        }
      })
      .catch(() => setLoad({ kind: 'failed' }));
  }, [partnerId]);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages]);

  // Возврат из формы заявки: лента на время формы снята и монтируется заново
  // с начала — посетитель видел бы приветствие партнёра, а последний ответ
  // оставался бы за краем окна (на телефоне окно в 400 px). Эффект выше от
  // возврата не срабатывает: реплики не менялись. Поэтому к концу разговора
  // возвращаем сразу, без анимации (аудит 15.10, R-chat).
  useEffect(() => {
    if (!leadOpen) messagesEnd.current?.scrollIntoView?.({ block: 'end' });
  }, [leadOpen]);

  // Форма заявки сообщает о себе родителю: «Закрыть» и Esc — 'th:close'.
  // Родитель здесь — это окно чата, а не сайт партнёра: вернуть в разговор.
  useEffect(() => {
    if (!leadOpen) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== leadFrame.current?.contentWindow) return;
      if (e.data === 'th:close') setLeadOpen(false);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [leadOpen]);

  async function sendMessage() {
    const text = input.trim();
    if (!text || sending || load.kind !== 'ready') return;

    // Приветствие — текст партнёра, не реплика разговора: в историю не идёт.
    const history = trimWidgetHistory(messages.slice(1));
    setMessages(prev => [...prev, { role: 'user', content: text }]);
    setInput('');
    setSending(true);

    try {
      const res = await fetch(`${API_BASE}/api/widget/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partnerId,
          sessionId,
          message: text,
          history,
          // Хост и путь страницы партнёра из адреса окна (их кладёт embed.js).
          // Исход сверки со списком доменов ставит сервер; хост подделывается —
          // сигнал, а не замок (аудит 15.10, WID-measure).
          origin: readWidgetOriginParams(window.location.search),
          // Язык окна: на нём сервер отдаёт свои тексты — отказ модели,
          // ошибки 400 и блок 112 (аудит 15.10, WID-lang).
          lang,
        }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string; data?: { answer?: string } };
      const answer = data.success ? data.data?.answer : undefined;
      const fallback = res.status === 400 && data.error ? `${data.error}.` : t.sendFailed;
      setMessages(prev => [...prev, { role: 'assistant', content: answer ?? fallback }]);
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: t.sendFailed }]);
    } finally {
      setSending(false);
    }
  }

  if (load.kind !== 'ready') {
    // «Загрузка», «не найден» и «не загрузился» — в той же оболочке и с тем
    // же подвалом «Экстренно — 112», что и готовый чат (аудит 15.10, R-chat):
    // партнёр выключил виджет, а скрипт на его сайте остался, или сеть на
    // Камчатке медленная — экран без 112 здесь быть не должен.
    const text = load.kind === 'loading'
      ? t.loading
      : load.kind === 'not_found' ? t.notFound : t.loadFailed;
    return (
      <WindowShell accent="var(--accent)" lang={lang} t={t}>
        <div
          role={load.kind === 'loading' ? undefined : 'alert'}
          style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, textAlign: 'center', color: 'var(--text-secondary)' }}
        >
          {text}
        </div>
      </WindowShell>
    );
  }

  const config = load.config;
  const accent = config.accentColor || 'var(--accent)';
  // Ответ помощника на вопрос (не приветствие) — повод предложить заявку.
  const answered = messages.slice(1).some(m => m.role === 'assistant');

  const leadButton = (
    <button
      type="button"
      onClick={() => setLeadOpen(true)}
      style={{
        padding: '7px 12px',
        border: 'none',
        borderRadius: 16,
        background: accent,
        color: '#FFFFFF', // белый — на партнёрском акценте
        fontSize: 12,
        fontWeight: 600,
        fontFamily: 'inherit',
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      {t.leadButton}
    </button>
  );

  // Литеральный #FFFFFF — только текст на партнёрском акценте (accentColor
  // задаёт партнёр произвольным цветом, токены его не покрывают).
  return (
    <WindowShell accent={accent} lang={lang} t={t}>

      {/* Header */}
      <div style={{
        padding: '12px 16px',
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg-card)',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        flexShrink: 0,
      }}>
        {config.logo && (
          <img
            src={photoSrc(config.logo, 320)}
            alt={config.name}
            style={{ width: 28, height: 28, borderRadius: 6, objectFit: 'cover' }}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.2 }}>
            {config.name}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            {t.assistantLabel}
          </div>
        </div>
        {!leadOpen && leadButton}
      </div>

      {leadOpen ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <button
            type="button"
            onClick={() => setLeadOpen(false)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 16px',
              border: 'none',
              borderBottom: '1px solid var(--border)',
              background: 'var(--bg-card)',
              color: 'var(--text-secondary)',
              fontSize: 13,
              fontFamily: 'inherit',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            {t.backToChat}
          </button>
          <iframe
            ref={leadFrame}
            src={leadFormPath(partnerId, readWidgetOriginParams(window.location.search))}
            title={t.leadFrameTitle(config.name)}
            style={{ flex: 1, width: '100%', border: 'none', background: 'var(--bg-primary)' }}
          />
        </div>
      ) : (
        <>
          {/* Messages */}
          <div style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}>
            {messages.map((msg, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
                }}
              >
                <div style={{
                  maxWidth: '80%',
                  padding: '10px 14px',
                  borderRadius: msg.role === 'user' ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                  background: msg.role === 'user' ? accent : 'var(--bg-card)',
                  color: msg.role === 'user' ? '#FFFFFF' : 'var(--text-primary)', // белый — на партнёрском акценте
                  fontSize: 14,
                  lineHeight: 1.5,
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}>
                  {/* Первая реплика — приветствие: слова партнёра как есть,
                      наша заготовка — на языке посетителя. */}
                  {i === 0 ? widgetGreeting(lang, msg.content, config.name) : msg.content}
                </div>
              </div>
            ))}

            {sending && (
              <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                <div style={{
                  padding: '10px 14px',
                  borderRadius: '16px 16px 16px 4px',
                  background: 'var(--bg-card)',
                  fontSize: 14,
                  color: 'var(--text-muted)',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                }}>
                  {t.typing}
                </div>
              </div>
            )}

            {answered && !sending && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {t.leadPrompt}
                </span>
                {leadButton}
              </div>
            )}

            <div ref={messagesEnd} />
          </div>

          {/* Input */}
          <div style={{
            padding: '12px 16px',
            borderTop: '1px solid var(--border)',
            background: 'var(--bg-card)',
            display: 'flex',
            gap: '8px',
            alignItems: 'center',
            flexShrink: 0,
          }}>
            <input
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => !isImeKeyEvent(e.nativeEvent) && e.key === 'Enter' && !e.shiftKey && sendMessage()}
              placeholder={t.inputPlaceholder}
              aria-label={t.inputLabel}
              maxLength={2000}
              disabled={sending}
              className="text-[14px]"
              style={{
                flex: 1,
                padding: '10px 14px',
                border: '1px solid var(--border)',
                borderRadius: 20,
                outline: 'none',
                fontFamily: 'inherit',
                background: 'var(--bg-primary)',
              }}
            />
            <button
              type="button"
              onClick={sendMessage}
              disabled={sending || !input.trim()}
              aria-label={t.send}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: 'none',
                background: input.trim() ? accent : 'var(--bg-secondary)',
                color: '#FFFFFF',
                cursor: input.trim() ? 'pointer' : 'default',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                transition: 'background 0.2s',
              }}
            >
              <Send size={16} />
            </button>
          </div>
        </>
      )}
    </WindowShell>
  );
}

/**
 * Оболочка окна — одна на все состояния (загрузка, не найден, не загрузился,
 * готов): высота окна, светлая тема и подвал с 112.
 *
 * Цвета — DS-токены (globals.css резолвится внутри iframe с нашего домена).
 * data-theme="light" пинит светлую тему: виджет живёт на партнёрских сайтах
 * и не должен темнеть от сохранённой темы посетителя на vedarai.ru.
 */
function WindowShell({ accent, lang, t, children }: {
  accent: string;
  lang: WidgetLang;
  t: WidgetTexts;
  children: ReactNode;
}) {
  // lang — чтобы чтение с экрана и перенос строк шли по языку окна.
  return (
    <div data-theme="light" lang={lang} style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      fontFamily: "'Outfit', system-ui, sans-serif",
      background: 'var(--bg-primary)',
      color: 'var(--text-primary)',
    }}>
      {children}

      {/* Подвал: 112 — всегда, при любом экране окна, и пока чат грузится или
          не нашёлся тоже (аудит 15.10, R-chat: прежде подвал стоял только у
          готового чата). Строкой, не ссылкой tel:112: сырая ссылка на 112 вне
          EmergencyAction — вторая реализация SOS, и сторож
          sos-always-reachable её запрещает (#887, ревью WID-safety 15.10).
          Номер короткий — набрать его можно и так. */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '6px 16px',
        fontSize: 11,
        color: 'var(--text-muted)',
        background: 'var(--bg-card)',
        borderTop: '1px solid var(--border)',
        flexShrink: 0,
      }}>
        <strong style={{ color: 'var(--danger)', fontWeight: 600 }}>
          {t.emergency}
        </strong>
        <span>
          {t.poweredByBefore}<a href="https://vedarai.ru" target="_blank" rel="noopener noreferrer" style={{ color: accent, textDecoration: 'none' }}>{t.brand}</a>{t.poweredByAfter}
        </span>
      </div>
    </div>
  );
}
