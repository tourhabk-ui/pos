/**
 * Карта моделей агентов без снятых и зашитых id (29.11.2026, аудит пользы
 * агентов; CLAUDE.md §8 «без привязки к id»).
 *
 * `google/gemini-2.0-flash-001` Google отключил 01.06.2026, а карта и два
 * крона продолжали звать его через OpenRouter: каждый вызов ждал отказа и
 * уходил в тот же водопад. Служебные агенты теперь сразу идут в водопад
 * (null), где модель ноги выбирается по каталогу провайдера.
 *
 * Туристские записи (kuzmich/planner/operator/router) не тронуты: правило
 * владельца — модель ответов туристу Кузьмича до конца 30.11 не меняется.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AGENT_MODEL_MAP, getModelForAgent } from '@/lib/ai/agent-models';

const ROOT = join(__dirname, '../..');
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (p: string) => strip(readFileSync(join(ROOT, p), 'utf8'));

const RETIRED = /gemini-2\.0-flash/;

describe('карта моделей агентов', () => {
  it('ни одной снятой модели gemini-2.0-flash', () => {
    for (const [agent, model] of Object.entries(AGENT_MODEL_MAP)) {
      expect(model ?? '', agent).not.toMatch(RETIRED);
    }
  });

  it('служебные агенты без закреплённого id — водопад выбирает модель сам', () => {
    for (const agent of ['admin', 'legal', 'security', 'hacker', 'eco', 'content', 'quality', 'finance', 'infra']) {
      expect(getModelForAgent(agent), agent).toBeNull();
    }
  });

  it('туристские агенты и флагманы не тронуты', () => {
    expect(AGENT_MODEL_MAP.kuzmich).toBe('anthropic/claude-fable-5');
    expect(AGENT_MODEL_MAP.planner).toBe('anthropic/claude-fable-5');
    expect(AGENT_MODEL_MAP.operator).toBe('anthropic/claude-fable-5');
    expect(AGENT_MODEL_MAP.router).toBe('anthropic/claude-fable-5');
    expect(AGENT_MODEL_MAP.rescue).toBe('meta-llama/llama-3.3-70b-instruct');
    expect(AGENT_MODEL_MAP.planning).toBe('anthropic/claude-fable-5');
    expect(AGENT_MODEL_MAP.evo).toBe('anthropic/claude-opus-5');
    expect(AGENT_MODEL_MAP.vibe_coder).toBe('anthropic/claude-fable-5');
  });

  it('неизвестный агент — null, как и раньше', () => {
    expect(getModelForAgent('nobody')).toBeNull();
  });
});

describe('кроны не зашивают id модели', () => {
  it('intelligence: без снятого gemini-2.0-flash-001', () => {
    expect(read('lib/services/intelligence-monitor.service.ts')).not.toMatch(RETIRED);
  });

  it('digest: без закреплённого openai/gpt-4o-mini', () => {
    const src = read('app/api/cron/digest/route.ts');
    expect(src).not.toMatch(/gpt-4o-mini/);
    expect(src).toMatch(/callAIWithModelDirect\(messages\)/);
  });

  it('пустая модель ведёт прямо в водопад, мимо OpenRouter', () => {
    const providers = read('lib/ai/providers.ts');
    const fn = providers.slice(providers.indexOf('export async function callAIWithModel('));
    expect(fn.slice(0, 600)).toMatch(/if \(preferredModel\) \{[\s\S]*callOpenRouterModel[\s\S]*\}\s*const text = await callAIWaterfall\(messages\)/);
  });
});
