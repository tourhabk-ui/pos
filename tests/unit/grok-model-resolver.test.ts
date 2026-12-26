import { describe, it, expect } from 'vitest';
import {
  pickBestGrokModel,
  classifyGrokModels,
  grokVersion,
  grokExcludeReason,
} from '@/lib/ai/model-resolver';

// Живой каталог OpenRouter 26.12.2026, линейка Grok.
const LIVE = [
  'x-ai/grok-4.7',
  'x-ai/grok-4.7:batch',
  'x-ai/grok-4.6',
  'x-ai/grok-4.6:batch',
  'x-ai/grok-4.5',
  '~x-ai/grok-latest',
  'x-ai/grok-4.3',
  'x-ai/grok-4.3:batch',
  'x-ai/grok-4.20-multi-agent',
  'x-ai/grok-4.20',
];

describe('выбор модели Grok для решателя эволюции', () => {
  it('на живом каталоге OpenRouter выбирается x-ai/grok-4.7', () => {
    expect(pickBestGrokModel(LIVE)).toBe('x-ai/grok-4.7');
  });

  it('4.7 сильнее 4.6, 4.5, 4.3 и 4.20', () => {
    expect(pickBestGrokModel(['x-ai/grok-4.20', 'x-ai/grok-4.6', 'x-ai/grok-4.7', 'x-ai/grok-4.3', 'x-ai/grok-4.5']))
      .toBe('x-ai/grok-4.7');
    expect(grokVersion('x-ai/grok-4.7')).toBeGreaterThan(grokVersion('x-ai/grok-4.6'));
    expect(grokVersion('x-ai/grok-4.6')).toBeGreaterThan(grokVersion('x-ai/grok-4.5'));
    expect(grokVersion('x-ai/grok-4.5')).toBeGreaterThan(grokVersion('x-ai/grok-4.3'));
    expect(grokVersion('x-ai/grok-4.3')).toBeGreaterThan(grokVersion('x-ai/grok-4.20'));
    expect(grokVersion('x-ai/grok-4.20')).toBeCloseTo(4.2, 5);
  });

  it('режимы :batch, алиас ~…, multi-agent, imagine/vision, mini/fast не выбираются', () => {
    for (const id of [
      'x-ai/grok-4.7:batch', '~x-ai/grok-latest', 'x-ai/grok-4.20-multi-agent',
      'x-ai/grok-imagine-image', 'x-ai/grok-2-vision-1212', 'x-ai/grok-4-fast', 'x-ai/grok-3-mini',
    ]) {
      expect(grokExcludeReason(id), id).not.toBeNull();
    }
    expect(pickBestGrokModel(['x-ai/grok-4.7:batch', '~x-ai/grok-latest', 'x-ai/grok-4.20-multi-agent'])).toBeNull();
    expect(pickBestGrokModel([])).toBeNull();
  });

  it('чужие модели каталога не попадают в выбор', () => {
    expect(pickBestGrokModel(['anthropic/claude-opus-5', 'deepseek/deepseek-v4'])).toBeNull();
  });

  it('прямой каталог xAI (без префикса) тоже разбирается', () => {
    expect(pickBestGrokModel(['grok-4.20', 'grok-4.6', 'grok-4.7', 'grok-build-0.1'])).toBe('grok-4.7');
  });

  it('классификация объясняет причину отсева и ставит 4.7 первой среди годных', () => {
    const c = classifyGrokModels(LIVE);
    expect(c[0].id).toBe('x-ai/grok-4.7');
    expect(c.filter((m) => m.eligible).map((m) => m.id)).toEqual([
      'x-ai/grok-4.7', 'x-ai/grok-4.6', 'x-ai/grok-4.5', 'x-ai/grok-4.3', 'x-ai/grok-4.20',
    ]);
    const batch = c.find((m) => m.id === 'x-ai/grok-4.7:batch');
    expect(batch?.eligible).toBe(false);
    expect(batch?.reason).toMatch(/двоеточие/);
    const alias = c.find((m) => m.id === '~x-ai/grok-latest');
    expect(alias?.reason).toMatch(/алиас/);
    const multi = c.find((m) => m.id === 'x-ai/grok-4.20-multi-agent');
    expect(multi?.reason).toMatch(/multi-agent/);
  });
});
