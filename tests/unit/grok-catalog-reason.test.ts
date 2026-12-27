/**
 * Причина пустого каталога Grok: одна на подключение, и геоблок — только
 * по явному признаку.
 *
 * Карточка путала «ключа нет», отказ каталога, таймаут и сеть. Здесь
 * различаются сами факты, без запроса: сторож зовёт классификатор на
 * граничных данных, а не ищет строку в исходнике.
 */
import { describe, expect, it } from 'vitest';
import {
  catalogShowsAccessDenial,
  classifyGrokCatalogLeg,
  directXaiGrokLine,
  grokCatalogFacts,
  openRouterGrokLine,
  thrownCatalogFailure,
} from '@/lib/ai/grok-catalog-reason';

const OR = 'OpenRouter';

describe('геоблок только при явном признаке', () => {
  it('403 без слов о регионе, стране или запрете доступа — не геоблок', () => {
    for (const body of ['forbidden', 'Sorry, you have been blocked', 'Invalid API key', '']) {
      expect(catalogShowsAccessDenial(403, body), body).toBe(false);
      const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({ httpStatus: 403, body }));
      expect(leg.kind, body).toBe('http');
      expect(leg.reason, body).toBe('HTTP 403');
      expect(leg.reason, body).not.toMatch(/геоблок|отказ в доступе/);
    }
  });

  it('тело, которое прямо говорит о стране или запрете доступа, — геоблок, и само тело в фразу не копируется', () => {
    for (const sign of [
      'This service is not available in your country',
      'Access denied by security policy.',
      'unavailable in your region',
      'геоблок',
      'недоступно в вашей стране',
    ]) {
      // Метка, которую провайдер мог бы отразить в теле ответа.
      const echoed = 'ECHO-MARK-9f3a';
      const body = `${sign} ${echoed}`;
      expect(catalogShowsAccessDenial(403, body), sign).toBe(true);
      const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({ httpStatus: 403, body }));
      expect(leg.kind, sign).toBe('geoblock');
      expect(leg.reason, sign).toBe('геоблок или отказ в доступе (HTTP 403)');
      expect(leg.reason, sign).not.toContain(echoed);
    }
  });

  it('статус 451 сам говорит о правовой недоступности, даже с пустым телом', () => {
    expect(catalogShowsAccessDenial(451, '')).toBe(true);
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({ httpStatus: 451, body: '' }));
    expect(leg.kind).toBe('geoblock');
    expect(leg.reason).toBe('геоблок или отказ в доступе (HTTP 451)');
  });

  it('таймаут и сеть не становятся геоблоком, даже если в тексте есть страна', () => {
    const geo = 'not available in your country';
    const timeout = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      thrown: 'timeout',
      errorClass: 'TimeoutError',
      body: geo,
    }));
    expect(timeout.kind).toBe('timeout');
    expect(timeout.reason).toBe('таймаут (TimeoutError)');
    expect(timeout.reason).not.toMatch(/геоблок/);

    const network = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      thrown: 'network',
      errorClass: 'TypeError',
      body: geo,
    }));
    expect(network.kind).toBe('network');
    expect(network.reason).toBe('сетевая ошибка (TypeError)');
    expect(network.reason).not.toMatch(/геоблок/);
  });
});

describe('остальные причины не смешиваются', () => {
  it('ключа нет — даже если рядом лежит чужой 403', () => {
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      keyMissing: true,
      httpStatus: 403,
      body: 'access denied',
    }));
    expect(leg.kind).toBe('no_key');
    expect(leg.reason).toBe('ключ не задан');
    expect(leg.http_status).toBeNull();
  });

  it('HTTP-статус называется как статус, без тела', () => {
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      httpStatus: 401,
      body: 'Incorrect API key provided sk-or-SECRETVALUE',
    }));
    expect(leg.kind).toBe('http');
    expect(leg.reason).toBe('HTTP 401');
    expect(leg.reason).not.toContain('SECRETVALUE');
    expect(leg.http_status).toBe(401);
  });

  it('пустой список и список без Grok — разные фразы, обе не отказ сети', () => {
    const empty = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      httpStatus: 200,
      modelCount: 0,
      grokCount: 0,
    }));
    expect(empty.kind).toBe('empty');
    expect(empty.reason).toBe('каталог ответил пустым списком');

    const noGrok = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      httpStatus: 200,
      modelCount: 4,
      grokCount: 0,
    }));
    expect(noGrok.kind).toBe('empty');
    expect(noGrok.reason).toBe('каталог ответил, но моделей Grok в нём нет');
  });

  it('ответ, который не разобрать, — не пустой каталог и не успех', () => {
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({ httpStatus: 200 }));
    expect(leg.kind).toBe('unread');
    expect(leg.reason).toBe('каталог ответил, но ответ не удалось разобрать');
    expect(leg.kind).not.toBe('ok');
    expect(leg.kind).not.toBe('empty');
  });

  it('модели Grok в списке — успех, не пустота', () => {
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts({
      httpStatus: 200,
      modelCount: 2,
      grokCount: 1,
    }));
    expect(leg.kind).toBe('ok');
  });
});

describe('отбор id тот же, что у каталога', () => {
  it('из OpenRouter берётся только линейка x-ai/grok', () => {
    expect(openRouterGrokLine([
      'anthropic/claude-opus-5',
      'x-ai/grok-4.7',
      'grok-4.7',
      'other/grok-4',
      'x-ai/grok-4.7:batch',
    ])).toEqual(['x-ai/grok-4.7', 'x-ai/grok-4.7:batch']);
  });

  it('из прямого xAI берётся всё, где в id есть grok', () => {
    expect(directXaiGrokLine(['grok-4.7', 'grok-build-0.1', 'other-model'])).toEqual([
      'grok-4.7',
      'grok-build-0.1',
    ]);
  });
});

describe('класс ошибки, не её текст', () => {
  it('таймаут узнаётся по имени, сообщение с ключом в причину не идёт', () => {
    const err = Object.assign(new Error('aborted sk-or-SECRETVALUE'), { name: 'TimeoutError' });
    const failure = thrownCatalogFailure(err);
    expect(failure.thrown).toBe('timeout');
    expect(failure.errorClass).toBe('TimeoutError');
    const leg = classifyGrokCatalogLeg(OR, grokCatalogFacts(failure));
    expect(leg.reason).toBe('таймаут (TimeoutError)');
    expect(leg.reason).not.toContain('SECRETVALUE');
  });

  it('прочая ошибка — сеть, и имя вне короткого класса не показывается', () => {
    const failure = thrownCatalogFailure(Object.assign(new Error('ENOTFOUND api.x.ai'), { name: 'TypeError' }));
    expect(failure.thrown).toBe('network');
    expect(failure.errorClass).toBe('TypeError');
    const weird = thrownCatalogFailure(Object.assign(new Error('x'), { name: 'sk-or-SECRETVALUE' }));
    expect(weird.errorClass).toBeNull();
    expect(classifyGrokCatalogLeg(OR, grokCatalogFacts(weird)).reason).toBe('сетевая ошибка');
  });
});
