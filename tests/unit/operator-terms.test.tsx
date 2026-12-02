// @vitest-environment jsdom
/**
 * Условия для оператора одной правдой (#3962, план #3957, шаг 5, первый PR).
 *
 * Решение 30.11 в #3957:
 *  - «Одна дата — апрель 2027, из одного модуля; «Финансы» открываются вместе
 *    с концом бесплатного срока; тест, что второй даты нет»;
 *  - «Модуль условий — только из уже принятых слов, без «бесплатно», сторожа не
 *    ослаблять; все места перевести на модуль»;
 *  - «Инструкция для операторов: убрать мёртвые ссылки, несуществующий бот,
 *    «выплаты раз в две недели» и Pro; ничего нового не обещать; сторож ссылок
 *    учитывает перенаправления».
 *
 * Экраны судятся рендером в обоих положениях выключателя оплаты; запись
 * ставки при регистрации — на настоящем PostgreSQL
 * (tests/integration/register.pg.test.ts).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const { flag } = vi.hoisted(() => ({ flag: { accepts: false } }));
vi.mock('@/lib/payments/accepting', () => ({
  get PLATFORM_ACCEPTS_PAYMENTS() { return flag.accepts; },
  platformAcceptsPayments: () => flag.accepts,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/operators/join',
  useSearchParams: () => new URLSearchParams(),
}));

import { OWNER_DECISIONS } from '@/lib/legal/offer';
import { PAYMENTS_START, paymentsOpen, paymentsStartWords } from '@/lib/payments/launch';
import {
  OPERATOR_TERMS, directPaymentShort, financeGateText, operatorTermsLines,
} from '@/lib/legal/operator-terms';
import { bookingAnswerLadder } from '@/lib/bookings/answer-ladder';
import { CONNECT_CHANNEL_HELP } from '@/lib/help/content';
import OperatorHelpClient from '@/app/hub/operator/help/_OperatorHelpClient';
import FinanceGate from '@/app/hub/operator/finance/_FinanceGate';
import JoinClient from '@/app/operators/join/_JoinClient';
import { AgentModelSection } from '@/components/homepage/AgentModelSection';

afterEach(() => {
  cleanup();
  flag.accepts = false;
});

const textOf = (el: React.ReactElement) => render(el).container.textContent ?? '';

describe('одна дата: конец срока без комиссии и старт оплат — апрель 2027', () => {
  it('старт оплат — 1 апреля 2027 по Камчатке, и та же дата названа в слове владельца', () => {
    expect(PAYMENTS_START.toISOString()).toBe('2027-03-31T12:00:00.000Z');
    expect(paymentsStartWords()).toBe('апреля 2027');
    expect(OWNER_DECISIONS.noCommission).toContain(paymentsStartWords());
    expect(paymentsOpen(new Date('2027-03-31T11:59:59Z'))).toBe(false);
    expect(paymentsOpen(new Date('2027-03-31T12:00:00Z'))).toBe(true);
  });

  it('«Финансы» до старта — заглушка с той же датой', () => {
    const t = textOf(<FinanceGate />);
    expect(t).toContain(financeGateText());
    expect(t).toContain('не раньше апреля 2027');
  });

  // Дата марта 2027 в любой записи — рядом со словами об оплате. Март 2027
  // без них законен: требования к нагрудной карточке гида, сезон, вехи планов.
  const MARCH_2027 = /2027-03-0?1(?!\d)|\b0?1[.\/-]03[.\/-]2027\b|(^|[^а-яё])март[аеу]?\s+2027\b|\b03\.2027\b/i;
  const ABOUT_PAYMENTS = /оплат|платеж|платёж|финанс|выплат|комисси|payments\/launch|PAYMENTS_START|paymentsOpen/i;
  const secondDateLines = (text: string): number[] => {
    const lines = text.split('\n');
    return lines.flatMap((line, i) => {
      if (!MARCH_2027.test(line)) return [];
      const near = lines.slice(Math.max(0, i - 1), i + 2).join('\n');
      return ABOUT_PAYMENTS.test(near) ? [i + 1] : [];
    });
  };

  it('сторож второй даты ловит любую запись рядом с оплатой и не трогает законный март', () => {
    for (const bad of [
      'Оплаты на платформе стартуют не раньше 1 марта 2027.',
      'Раздел «Финансы» откроется в марте 2027.',
      'суммы и выплаты скрыты до 01.03.2027',
      '// старт оплат\nexport const START = new Date(\'2027-03-01\');',
      'export const PAYMENTS_START = new Date(\'2027-03-01T00:00:00+12:00\');',
      'комиссии нет до марта 2027',
    ]) expect(secondDateLines(bad), bad).not.toEqual([]);
    for (const ok of [
      'С 1 марта 2027 года действуют общие требования к нагрудной карточке гида',
      'декабрь 2026 — март 2027',
      'Пусть к 1 марта 2027 перепись каталогов зелёная',
      'Раздел откроется вместе с оплатами — не раньше апреля 2027.',
    ]) expect(secondDateLines(ok), ok).toEqual([]);
  });

  it('второй даты старта оплат нет нигде: код, скрипты, middleware и docs', () => {
    const files: string[] = ['middleware.ts', 'instrumentation.ts'].filter((f) => existsSync(f));
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|jsx|mjs|md)$/.test(name)) files.push(p);
      }
    };
    for (const dir of ['app', 'lib', 'components', 'hooks', 'contexts', 'integrations', 'content', 'scripts', 'docs']) walk(dir);
    expect(files.length).toBeGreaterThan(1000);
    const hits = files.flatMap((f) => secondDateLines(readFileSync(f, 'utf8')).map((n) => `${f}:${n}`));
    expect(hits).toEqual([]);
  });
});

describe('модуль условий — принятые слова, по положению выключателя оплаты', () => {
  it('платежи выключены: три строки, без «бесплатно»', () => {
    expect(operatorTermsLines()).toEqual([
      'Ведар сейчас платежи не принимает и комиссию не берёт',
      'До апреля 2027 года комиссии нет.',
      'Турист платит вам напрямую — реквизиты сообщаете ему вы',
    ]);
    expect(directPaymentShort()).toBe('Оплату туристы вносят вам напрямую');
    for (const v of Object.values(OPERATOR_TERMS)) expect(v).not.toMatch(/бесплатн/i);
    expect(financeGateText()).not.toMatch(/бесплатн/i);
  });

  it('платежи включены: строк «вносят вам напрямую» и «не принимает» нет', () => {
    flag.accepts = true;
    expect(directPaymentShort()).toBeNull();
    expect(operatorTermsLines()).toEqual([OPERATOR_TERMS.rateByOwner]);
  });
});

describe('экраны берут условия из модуля', () => {
  it('справка кабинета: в «Финансах» — строки модуля', () => {
    const t = textOf(<OperatorHelpClient />);
    for (const line of operatorTermsLines()) expect(t).toContain(line);
  });

  it('регистрация /operators/join: условие об оплате — из модуля; оплату включили — строки нет', () => {
    expect(textOf(<JoinClient />)).toContain(OPERATOR_TERMS.directPaymentShort);
    cleanup();
    flag.accepts = true;
    expect(textOf(<JoinClient />)).not.toContain(OPERATOR_TERMS.directPaymentShort);
  });

  it('/for-operators, блок «С Ведаром»: та же строка; оплату включили — строки нет', () => {
    const line = `${OPERATOR_TERMS.directPaymentShort} — Ведар платежи не принимает`;
    expect(textOf(<AgentModelSection catalog={{ routes: 366, tours: 81 }} />)).toContain(line);
    cleanup();
    flag.accepts = true;
    expect(textOf(<AgentModelSection catalog={{ routes: 366, tours: 81 }} />)).not.toContain('напрямую');
  });
});

describe('инструкция оператора docs/OPERATOR_ONBOARDING.md', () => {
  const DOC = readFileSync('docs/OPERATOR_ONBOARDING.md', 'utf8');

  it('условия, лестница ответа на бронь и подключение канала — дословно из модулей', () => {
    for (const line of operatorTermsLines()) expect(DOC).toContain(line);
    for (const line of bookingAnswerLadder()) expect(DOC).toContain(line);
    expect(DOC).toContain(CONNECT_CHANNEL_HELP);
  });

  it('без несуществующего бота, старого домена, выплат по расписанию, подписки, «бесплатно» и эмодзи', () => {
    for (const banned of [
      /kamchatour_hub/i, /tourhab/i, /две недели|2 недели/i, /\bPro\b/, /бесплатн/i,
      /скор лида|AI скор/i, /Сохранить и опубликовать/i, /auth\/confirm/, /\.csv/i,
    ]) {
      expect(DOC, String(banned)).not.toMatch(banned);
    }
    expect(DOC).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('каждая ссылка ведёт на страницу приложения — напрямую или перенаправлением', () => {
    const redirects = new Map<string, string>();
    for (const m of readFileSync('next.config.js', 'utf8').matchAll(/source:\s*'([^']+)',\s*destination:\s*'([^']+)'/g)) {
      redirects.set(m[1]!, m[2]!);
    }
    const pageIn = (dir: string, segs: string[]): boolean => {
      if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
      const entries = readdirSync(dir);
      if (segs.length === 0) {
        if (entries.some((e) => /^page\.(tsx|ts)$/.test(e))) return true;
        return entries.some((e) => e.startsWith('(') && pageIn(join(dir, e), segs));
      }
      const [head, ...rest] = segs;
      return entries.some((e) =>
        (e === head && pageIn(join(dir, e), rest))
        || (e.startsWith('(') && pageIn(join(dir, e), segs))
        || (e.startsWith('[') && !e.startsWith('[[') && pageIn(join(dir, e), rest)));
    };
    const resolves = (path: string): boolean => {
      const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
      if (pageIn('app', clean.split('/').filter(Boolean))) return true;
      const to = redirects.get(clean);
      return to !== undefined && pageIn('app', to.split(/[?#]/)[0]!.split('/').filter(Boolean));
    };
    const links = [
      ...[...DOC.matchAll(/https:\/\/vedarai\.ru(\/[^\s)<>»"'`,]*)?/g)].map((m) => (m[1] ?? '/').replace(/[.:;]+$/, '')),
      ...[...DOC.matchAll(/\]\((\/[^)\s]+)\)/g)].map((m) => m[1]!),
    ];
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((l) => !resolves(l))).toEqual([]);
    // Сторож сам ловит мёртвую ссылку и видит перенаправление.
    expect(resolves('/auth/confirm')).toBe(false);
    expect(resolves('/hub/operator/analytics/leads')).toBe(false);
    expect(resolves('/auth/register')).toBe(true);
  });
});
