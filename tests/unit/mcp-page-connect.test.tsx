/**
 * /mcp — рендер того, что видит человек, подключающий Ведар к своему
 * ассистенту (план ИИ-каналов, владелец 16.10: «хорошо»).
 *
 * Сверка клиентов 16.10 показала, что инструкции расходились с клиентами:
 * у каждого своё написание Streamable HTTP, и чужое уводит в старый SSE, а
 * наш сервер на GET-поток отвечает 405. Страница обязана показать способ под
 * каждый клиент, оговорку там, где способ не проверен, таблицу написаний и
 * правду о записях: их четыре, каждую подтверждает человек, лимиты — те же
 * числа, что у сервера (CLAUDE.md §4: сторож судит рендер, не исходник).
 *
 * Пул базы не подменён: страница базу не читает и не импортирует — числа
 * лимитов берёт из write-limits. Импорт базы ловит сторож no-build-time-db,
 * а не этот рендер (пул создаётся лениво).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import McpLandingPage from '@/app/mcp/page';
import { MCP_CONNECT_OPTIONS, MCP_TRANSPORT_SPELLINGS, MCP_ENDPOINT } from '@/lib/mcp/connect';
import { MCP_READ_PER_MINUTE, WRITE_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { CLIENT_MAX_PER_WINDOW, CLIENT_MAX_PER_DAY, CLIENT_WINDOW_MINUTES } from '@/lib/mcp/write-limits';
import { NOTIFY_TOOL_NAMES, NOTIFY_HOW_TO_VERIFY, NOTIFY_RESPONSE_RULES } from '@/lib/mcp/request-notify-schema';
import { SERVER_INSTRUCTIONS } from '@/lib/mcp/server-instructions';

function page() {
  return render(McpLandingPage());
}

describe('/mcp: способ подключения под каждый клиент', () => {
  it('каждый вариант виден: ссылки — кнопками, остальные — карточкой с текстом способа', () => {
    const { container } = page();
    for (const o of MCP_CONNECT_OPTIONS) {
      const el = container.querySelector(`[data-connect="${o.id}"]`);
      expect(el, o.id).not.toBeNull();
      if (o.kind === 'link') {
        expect(el!.getAttribute('href'), o.id).toBe(o.value);
        expect(el!.textContent).toBe(o.label);
      } else {
        expect(el!.textContent, o.id).toContain(o.label);
        expect(el!.querySelector('pre')!.textContent, o.id).toBe(o.value);
      }
    }
  });

  it('оговорка о непроверенном видна у каждого варианта, где она есть, и только у них', () => {
    const { container } = page();
    const withNote = MCP_CONNECT_OPTIONS.filter((o) => o.note);
    expect(withNote.length).toBeGreaterThan(0);
    for (const o of withNote) {
      const note = container.querySelector(`[data-connect-note="${o.id}"]`);
      expect(note, o.id).not.toBeNull();
      expect(note!.textContent, o.id).toContain(o.note!);
    }
    expect(container.querySelectorAll('[data-connect-note]').length).toBe(withNote.length);
  });

  it('поля плагина видны по отдельности, у каждого своя кнопка копирования', () => {
    const { container } = page();
    for (const o of MCP_CONNECT_OPTIONS.filter((x) => x.fields)) {
      const dl = container.querySelector(`[data-connect-fields="${o.id}"]`);
      expect(dl, o.id).not.toBeNull();
      const values = [...dl!.querySelectorAll('dd')].map((d) => d.textContent);
      expect(values).toEqual(o.fields!.map((f) => f.value));
      expect(dl!.querySelectorAll('button').length).toBe(o.fields!.length);
    }
  });

  it('чаты называны по-человечески: Claude, ChatGPT, Mistral', () => {
    page();
    expect(screen.getByText('Claude.ai, Claude Desktop и мобильный Claude')).toBeTruthy();
    expect(screen.getByText('ChatGPT (веб)')).toBeTruthy();
    expect(screen.getByText('Mistral Le Chat (теперь Vibe)')).toBeTruthy();
  });
});

describe('/mcp: таблица написаний транспорта', () => {
  it('строка на каждое написание; непроверенные помечены', () => {
    const { container } = page();
    const table = container.querySelector('[data-transport-table]') as HTMLElement;
    expect(table).not.toBeNull();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.length).toBe(MCP_TRANSPORT_SPELLINGS.length);
    MCP_TRANSPORT_SPELLINGS.forEach((t, i) => {
      expect(rows[i].textContent).toContain(t.clients);
      expect(rows[i].textContent).toContain(t.spelling);
      expect(/не документирован/.test(rows[i].textContent ?? ''), t.clients).toBe(Boolean(t.unverified));
    });
  });
});

describe('/mcp: правда о записях и лимитах', () => {
  it('заявок столько, сколько пишущих инструментов; подтверждает человек; проба названа; лимиты — числа сервера; мост mcp-remote назван', () => {
    const { container } = page();
    const text = container.textContent ?? '';
    // Число — из реестра, не из памяти: до 08.11 здесь держалось «Записей пять»
    // при шести заявках (create_trip_request) — та же болезнь, что у llms.txt.
    // Абзац «Как подключить вручную», а не вся страница: «Заявок шесть» есть и
    // в инструкции сервера на той же странице — она не судит этот абзац.
    const manual = [...container.querySelectorAll('p')].find((p) => /Чтение анонимно/.test(p.textContent ?? ''))?.textContent ?? '';
    const COUNT_RU: Record<number, string> = { 5: 'пять', 6: 'шесть', 7: 'семь', 8: 'восемь' };
    expect(manual).toContain(`Заявок ${COUNT_RU[WRITE_TOOL_NAMES.size]}`);
    expect(manual).toMatch(/test: true: те же\s+проверки, но ничего не записывается и никому не уходит/);
    expect(text).not.toMatch(/записи две/);
    expect(text).toContain('подтверждает её человек');
    expect(text).toContain(`чтение — ${MCP_READ_PER_MINUTE} вызовов в минуту`);
    expect(text).toContain(`заявки — ${CLIENT_MAX_PER_WINDOW} за ${CLIENT_WINDOW_MINUTES} минут и ${CLIENT_MAX_PER_DAY} в сутки`);
    expect(text).toContain(`npx -y mcp-remote ${MCP_ENDPOINT} --transport http-only`);
  });
});

describe('/mcp: уведомления об изменении заявки (29.10)', () => {
  it('раздел виден: поле, инструменты, как проверить подпись и защититься от повтора, 410, когда приходит по жилью', () => {
    const { container } = page();
    const section = container.querySelector('#notify');
    expect(section).not.toBeNull();
    const text = section!.textContent ?? '';
    expect(text).toContain('notify_url');
    for (const n of NOTIFY_TOOL_NAMES) expect(text).toContain(n);
    expect(text).toContain(NOTIFY_HOW_TO_VERIFY);
    expect(text).toMatch(/старше 5 минут/);
    // Правило ответа целиком (ревью 29.10): не «410 отключает», а любой 4xx,
    // кроме 408/425/429, — так ведёт себя отправитель.
    expect(text).toContain(NOTIFY_RESPONSE_RULES);
    expect(text).toMatch(/У заявки на жильё уведомление приходит, когда хозяин ответил кнопкой, не ответил в срок или написал в переписке уже после срока/);
  });
});

describe('/mcp: правила сервера рядом со строкой системного промпта (29.10)', () => {
  it('тот же текст, что в initialize, — в разделе «Строка для системного промпта», а не вторым блоком', () => {
    const { container } = page();
    const block = container.querySelector('[data-server-instructions]');
    expect(block).not.toBeNull();
    expect(block!.querySelector('pre')!.textContent).toBe(SERVER_INSTRUCTIONS);
    const section = block!.closest('section');
    expect(section!.querySelector('h2')!.textContent).toBe('Строка для системного промпта');
    expect(section!.textContent).toMatch(/initialize.*instructions/);
    expect(container.querySelectorAll('[data-server-instructions]')).toHaveLength(1);
  });
});
