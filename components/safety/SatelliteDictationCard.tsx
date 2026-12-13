'use client';

// Карточка SOS-экрана на токенах светлой темы: непрозрачные поверхности, без стекла.
// Цвета — только токены (--bg-*, --text-*, --ocean): ни хардкода, ни переопределения
// --accent/--danger на элементе (токен-гейт CI считает это теневым). Поля — общий
// класс .sos-field (≥ 44 px, плейсхолдер курсивом, см. sos-field-css.ts).
// Раскрывается нативным <details>: работает без JS и офлайн, на экране — одна строка.

import { useState, useCallback } from 'react';
import { CheckCircle, Copy, Satellite, ChevronDown } from 'lucide-react';
import { SOS_FIELD_CSS } from '@/components/safety/sos-field-css';

interface Props {
  coords: { lat: number; lng: number } | null;
  touristName?: string;
  touristPhone?: string;
}

const SITUATION_TYPES = [
  { value: 'injury', label: 'Травма' },
  { value: 'medical', label: 'Медицина' },
  { value: 'lost', label: 'Потерялся' },
  { value: 'cold', label: 'Переохлаждение' },
  { value: 'stuck', label: 'Застряли' },
  { value: 'other', label: 'Другое' },
];

const SITUATION_LABELS: Record<string, string> = {
  injury: 'травма конечности',
  medical: 'медицинская помощь',
  lost: 'группа потерялась',
  cold: 'переохлаждение/обморожение',
  stuck: 'группа заблокирована',
  other: 'экстренная ситуация',
};

function buildCard(
  coords: { lat: number; lng: number } | null,
  situation: string,
  count: string,
  condition: string,
  phone: string,
): string {
  // Одна строка про место: с точкой — «Координаты: …», без точки — одно
  // предложение без повторов (раньше выходило «Координаты: координаты уточняются»).
  const coordLine = coords
    ? `Координаты: ${coords.lat.toFixed(5)}°N, ${coords.lng.toFixed(5)}°E`
    : 'Координаты пока не определились — место назову словами.';

  const lines: string[] = [
    'МЧС, вызов. Нам нужна помощь.',
    coordLine,
    `Ситуация: ${SITUATION_LABELS[situation] ?? situation}.`,
    count ? `В группе ${count} чел.` : '',
    condition || '',
    phone ? `Обратный вызов: ${phone}` : '',
    'Ждём ответа.',
  ];

  return lines.filter(Boolean).join('\n');
}

export function SatelliteDictationCard({ coords, touristName, touristPhone }: Props) {
  const [situation, setSituation] = useState('injury');
  const [count, setCount] = useState('');
  const [condition, setCondition] = useState('');
  const [phone, setPhone] = useState(touristPhone ?? '');
  const [copied, setCopied] = useState(false);

  const cardText = buildCard(coords, situation, count, condition, phone);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(cardText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }).catch(() => {});
  }, [cardText]);

  const label: React.CSSProperties = { fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' };

  return (
    <details style={{
      borderRadius: '12px',
      border: '1px solid var(--border-strong)',
      background: 'var(--bg-card)',
      overflow: 'hidden',
      minWidth: 0,
    }}>
      {/* Заголовок — свёрнутая строка ≥ 44 px */}
      <summary style={{
        padding: '12px 14px',
        minHeight: '48px',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        cursor: 'pointer',
        listStyle: 'none',
      }}>
        <Satellite size={20} style={{ color: 'var(--purple)', flexShrink: 0 }} />
        <span style={{ minWidth: 0, flex: 1 }}>
          <span style={{ display: 'block', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>
            SOS через спутниковый телефон
          </span>
          <span style={{ display: 'block', fontSize: '13px', color: 'var(--text-secondary)' }}>
            Готовая фраза для дежурного МЧС · без интернета
          </span>
        </span>
        <ChevronDown size={18} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
      </summary>

      <div style={{ padding: '12px 14px 14px', borderTop: '1px solid var(--border-strong)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <style>{SOS_FIELD_CSS}</style>
        {/* Поля */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 88px', gap: '8px' }}>
          {/* Тип ситуации */}
          <div style={{ minWidth: 0 }}>
            <label htmlFor="sos-situation" style={label}>
              Ситуация
            </label>
            <select
              id="sos-situation"
              value={situation}
              onChange={e => setSituation(e.target.value)}
              className="sos-field"
            >
              {SITUATION_TYPES.map(t => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>

          {/* Кол-во людей */}
          <div style={{ minWidth: 0 }}>
            <label htmlFor="sos-count" style={label}>
              Человек
            </label>
            <input
              id="sos-count"
              type="number"
              min={1}
              max={99}
              value={count}
              onChange={e => setCount(e.target.value)}
              placeholder="Напр. 4"
              className="sos-field"
            />
          </div>
        </div>

        {/* Уточнение */}
        <div>
          <label htmlFor="sos-condition" style={label}>
            Уточнение (необязательно)
          </label>
          <input
            id="sos-condition"
            type="text"
            value={condition}
            onChange={e => setCondition(e.target.value)}
            placeholder="Например: сломана нога, спуститься не можем"
            className="sos-field"
          />
        </div>

        {/* Телефон обратного вызова */}
        <div>
          <label htmlFor="sos-callback" style={label}>
            Обратный вызов
          </label>
          <input
            id="sos-callback"
            type="tel"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="+7 900 123-45-67"
            className="sos-field"
          />
        </div>

        {/* Карточка диктовки */}
        <div style={{
          padding: '14px',
          borderRadius: '10px',
          background: 'var(--bg-primary)',
          border: '1px solid var(--text-muted)',
        }}>
          <p style={{
            fontSize: '16px',
            fontWeight: 700,
            color: 'var(--text-primary)',
            lineHeight: 1.7,
            margin: 0,
            whiteSpace: 'pre-line',
            overflowWrap: 'anywhere',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}>
            {cardText}
          </p>
        </div>

        {/* Копировать */}
        <button
          type="button"
          onClick={handleCopy}
          style={{
            width: '100%',
            minHeight: '48px',
            padding: '11px',
            borderRadius: '10px',
            border: 'none',
            background: copied ? 'var(--success)' : 'var(--ocean)',
            // --on-danger — контрастная пара к тёмной заливке в обеих темах.
            color: 'var(--on-danger)',
            fontWeight: 700,
            fontSize: '15px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '7px',
          }}
        >
          {copied ? <CheckCircle size={16} /> : <Copy size={16} />}
          {copied ? 'Скопировано' : 'Копировать карточку'}
        </button>

        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5 }}>
          Работает без интернета. Прочитайте текст вслух дежурному МЧС по спутниковому телефону.
        </p>
      </div>
    </details>
  );
}
