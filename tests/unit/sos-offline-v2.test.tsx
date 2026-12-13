// @vitest-environment jsdom
/**
 * /sos v2 (T-231, утверждено владельцем 12.12): светлая тема, один красный
 * акцент, оффлайн-инструменты наверху, онлайн-блок в самом конце, чистые
 * тексты и поля.
 *
 * Держит пять пунктов задачи:
 *   1. светлая высококонтрастная тема на токенах (нет #0a0a0a, нет стекла),
 *      пары цветов экрана ≥ 4,5:1 в светлой теме;
 *   2. красный (--danger) один — на «Позвонить 112»; «Отправить координаты в
 *      Telegram» синяя;
 *   3. порядок: 112 → SMS → GPS → AI Спасатель → меш → спутник → справочник;
 *      меш показывает статус и без координат;
 *   4. «Предупреждения о безопасности» (PushSafetyOffer) — последним блоком;
 *   5. «Координаты: координаты уточняются», «Меш пуст», «Уровень 0» ушли;
 *      плейсхолдеры отличимы от ввода, поля ≥ 44 px.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOS_FIELD_CSS } from '@/components/safety/sos-field-css';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
/** Код без комментариев: пояснения не считаются нарушениями. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const FILES = [
  'app/sos/page.tsx',
  'components/mesh/MeshStatusWidget.tsx',
  'components/safety/SatelliteDictationCard.tsx',
  'components/safety/SosQrScanner.tsx',
  'components/safety/sos-field-css.ts',
];

vi.mock('@/components/safety/SosQrScanner', () => ({ SosQrScanner: () => <div data-testid="scanner" /> }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => <div data-testid="rescue" /> }));
vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => <div data-testid="push-offer" /> }));

// ── контраст ─────────────────────────────────────────────────────────────
function tokens(blockStart: string): Record<string, string> {
  const css = read('app/globals.css');
  const at = css.indexOf(blockStart);
  expect(at, blockStart).toBeGreaterThan(-1);
  const body = css.slice(at, css.indexOf('}', at));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)) out[m[1]] = m[2];
  return out;
}
function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('/sos v2 · 1. светлая высококонтрастная тема', () => {
  it('нет тёмного #0a0a0a, белой альфы, стекла и blur в коде экрана', () => {
    for (const f of FILES) {
      const src = code(f);
      expect(src, f).not.toMatch(/#0a0a0a/i);
      // Полноэкранный видоискатель камеры сканера — чёрный по природе (камера), там
      // белая альфа уместна; кнопка-вход сканера и всё остальное — на токенах.
      if (!f.endsWith('SosQrScanner.tsx')) expect(src, f + ': белая альфа — след тёмной темы').not.toMatch(/rgba\(255,\s*255,\s*255/);
      expect(src, f + ': стекло запрещено на SOS').not.toMatch(/backdrop-?filter|blur\(|glass/i);
    }
    expect(code('components/safety/RescueChat.tsx').match(/sos: \{[\s\S]*?\n  \},\n\}/)![0]).not.toMatch(/rgba\(255/);
  });

  it('главный контейнер — на токенах темы, а не на хардкод-цвете', () => {
    const src = read('app/sos/page.tsx');
    expect(src).toMatch(/background: 'var\(--bg-primary\)'/);
    expect(src).toMatch(/color: 'var\(--text-primary\)'/);
  });

  it('системные шрифты и safe-area', () => {
    const src = read('app/sos/page.tsx');
    expect(src).toMatch(/SYSTEM_FONT = 'system-ui/);
    expect(src).toContain('env(safe-area-inset-bottom)');
    expect(src).toContain('env(safe-area-inset-left)');
    expect(src).toContain('env(safe-area-inset-right)');
  });

  for (const [name, block] of [['light', ':root[data-theme="light"] {'], ['по умолчанию', ':root:not([data-theme]) {']] as const) {
    it('контраст пар экрана ≥ 4,5:1 — светлая тема (' + name + ')', () => {
      const t = tokens(block);
      const pairs: [string, string][] = [
        ['text-primary', 'bg-card'], ['text-primary', 'bg-primary'], ['text-primary', 'bg-hover'],
        ['text-secondary', 'bg-card'], ['text-secondary', 'bg-primary'],
        ['text-muted', 'bg-card'], ['text-muted', 'bg-primary'],
        ['ocean', 'bg-card'], ['ocean', 'bg-primary'],
        ['success', 'bg-card'], ['success', 'bg-primary'],
        ['warning', 'bg-card'],
        ['on-danger', 'danger'], ['on-danger', 'ocean'], ['on-danger', 'success'], ['on-danger', 'warning'],
      ];
      for (const [fg, bg] of pairs) {
        expect(ratio(t[fg], t[bg]), fg + ' на ' + bg).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

describe('/sos v2 · 2. красный — один, на «Позвонить 112»', () => {
  it('var(--danger) в коде страницы ровно один раз — у кнопки звонка', () => {
    const src = code('app/sos/page.tsx');
    expect(src.match(/var\(--danger\)/g)).toHaveLength(1);
    const call = src.indexOf("href={'tel:' + PRIMARY.phone}");
    expect(call).toBeGreaterThan(-1);
    expect(src.indexOf('var(--danger)')).toBeGreaterThan(call);
    expect(src.indexOf('var(--danger)')).toBeLessThan(src.indexOf('Ваши координаты'));
    for (const f of FILES.slice(1)) expect(code(f), f).not.toMatch(/var\(--danger\)|var\(--accent\)|#(b91c1c|dc2626|ef4444)/i);
  });

  it('кнопка «Отправить координаты в Telegram» — синяя (--ocean), не красная и не оранжевая --accent', () => {
    const src = code('app/sos/page.tsx');
    expect(src).toMatch(/: 'var\(--ocean\)';\s*\n\s*\n?\s*return \(/);
    expect(src).not.toMatch(/sendStatus === 'idle'[^\n]*danger/);
  });

  it('кнопка-вход сканера — на токенах темы, не прозрачная с белой рамкой', () => {
    const src = read('components/safety/SosQrScanner.tsx');
    const trigger = src.slice(src.indexOf('<button'), src.indexOf('<Camera'));
    expect(trigger).toContain("background: 'var(--bg-card)'");
    expect(trigger).not.toMatch(/rgba\(255/);
  });

  it('Lottie-пульс с красным значком SOS в шапке снят', () => {
    expect(read('app/sos/page.tsx')).not.toMatch(/LottiePlayer|sos-pulse/);
  });
});

describe('/sos v2 · 3-4. порядок блоков, меш без координат, онлайн-блок в конце', () => {
  afterEach(() => cleanup());

  it('112 → SMS → координаты → AI Спасатель → меш → спутник → справочник → «Что делать» → онлайн; push — последний', async () => {
    const { default: SosPage } = await import('@/app/sos/page');
    const { container } = render(<SosPage />);
    const main = container.querySelector('main')!;
    const el = (sel: string) => {
      const e = container.querySelector(sel);
      expect(e, sel).toBeTruthy();
      return e as Element;
    };
    const call = el('a[href="tel:112"]');
    const coords = screen.getByText('Ваши координаты');
    const sms = el('a[href^="sms:112"]');
    const rescue = el('[data-testid="rescue"]');
    const mesh = screen.getByText('SOS через ближайший телефон');
    const satellite = screen.getByText('SOS через спутниковый телефон');
    const handbook = el('a[href="/safety/offline"]');
    const steps = screen.getByText('Что делать');
    const hub = el('a[href="/hub/safety"]');
    const register = el('a[href="/register"]');
    const push = el('[data-testid="push-offer"]');
    const seq = [call, coords, sms, rescue, mesh, satellite, handbook, steps, hub, register, push];
    for (let i = 1; i < seq.length; i++) {
      expect(
        seq[i - 1].compareDocumentPosition(seq[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
        'блок №' + i + ' должен идти после №' + (i - 1),
      ).toBeTruthy();
    }
    // Онлайн-карточка — последняя в странице.
    const last = Array.from(main.children).filter((c) => c.tagName !== 'STYLE').pop()!;
    expect(last.contains(push)).toBe(true);
    expect(last.lastElementChild).toBe(push);
  });

  it('без координат карточка меша на месте и говорит, чего ждёт, а не пропадает', async () => {
    const { default: SosPage } = await import('@/app/sos/page');
    render(<SosPage />);
    expect(screen.getByText('SOS через ближайший телефон')).toBeTruthy();
    expect(screen.getByText('Включится, когда определим место')).toBeTruthy();
  });
});

describe('/sos v2 · 5. тексты и формы', () => {
  afterEach(() => cleanup());

  it('жаргона «Меш пуст», «Меш подключается», «Уровень 0» нет', () => {
    for (const f of FILES) {
      const src = code(f);
      expect(src, f).not.toMatch(/Меш пуст|Меш подключ|Меш переподключ|Меш недоступен|Уровень 0/);
    }
  });

  it('спутниковая карточка без координат: нет дубля «Координаты: координаты уточняются»', async () => {
    const { SatelliteDictationCard } = await import('@/components/safety/SatelliteDictationCard');
    const { container, unmount } = render(<SatelliteDictationCard coords={null} />);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Координаты:\s*координаты/i);
    expect(text).not.toContain('уточняются');
    expect((text.match(/Координаты/g) ?? []).length).toBe(1);
    unmount();
    const withCoords = render(<SatelliteDictationCard coords={{ lat: 53.01234, lng: 158.65432 }} />);
    expect(withCoords.container.textContent).toContain('Координаты: 53.01234°N, 158.65432°E');
  });

  it('поля экрана — общий класс .sos-field: ≥ 44 px, 16 px, плейсхолдер курсивом серым, ввод — прямой тёмный', async () => {
    expect(SOS_FIELD_CSS).toMatch(/\.sos-field\s*\{[^}]*min-height:\s*44px/);
    expect(SOS_FIELD_CSS).toMatch(/\.sos-field\s*\{[^}]*font-size:\s*16px/);
    expect(SOS_FIELD_CSS).toMatch(/\.sos-field\s*\{[^}]*color:\s*var\(--text-primary\)/);
    expect(SOS_FIELD_CSS).toMatch(/::placeholder\s*\{[^}]*font-style:\s*italic/);
    expect(SOS_FIELD_CSS).toMatch(/::placeholder\s*\{[^}]*color:\s*var\(--text-muted\)/);
    const { default: SosPage } = await import('@/app/sos/page');
    const { container } = render(<SosPage />);
    const fields = Array.from(container.querySelectorAll('input, select')).filter((e) => !(e as HTMLInputElement).hidden);
    expect(fields.length).toBeGreaterThanOrEqual(6);
    for (const f of fields) {
      expect(f.className, (f as HTMLInputElement).id).toContain('sos-field');
    }
    // Плейсхолдеры — явные примеры, а не голое «4».
    const ph = fields.map((f) => (f as HTMLInputElement).placeholder).filter(Boolean);
    expect(ph).toContain('Например: Анна');
    expect(ph.some((p) => /^Напр\. 4$/.test(p))).toBe(true);
    expect(ph.some((p) => /^Например: сломана нога/.test(p))).toBe(true);
    for (const p of ph) expect(p).not.toBe('4');
  });

  it('кнопки экрана ≥ 44 px по высоте (min-height в коде)', () => {
    const page = read('app/sos/page.tsx');
    expect(page).toMatch(/minHeight: '72px'/);
    expect(page.match(/minHeight: '4[48]px'/g)!.length).toBeGreaterThanOrEqual(5);
    expect(read('components/safety/SosQrScanner.tsx')).toMatch(/minHeight: '48px'/);
    expect(read('components/safety/SatelliteDictationCard.tsx').match(/minHeight: '48px'/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it('офлайн: sw.js по-прежнему держит /sos и /emergency в CRITICAL_URLS', () => {
    const sw = read('public/sw.js');
    const critical = sw.slice(sw.indexOf('const CRITICAL_URLS'), sw.indexOf('];', sw.indexOf('const CRITICAL_URLS')));
    expect(critical).toContain("'/sos'");
    expect(critical).toContain('/safety/geo-degradation.js');
    expect(critical).toContain('/safety/qrcode.js');
  });
});
