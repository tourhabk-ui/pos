import { installPublicDisplayContext as installServerDisplayContext } from '@/lib/text/public-display-server';
import { describe, it, expect, vi, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { hideGroupSizeText, hideGroupSizeData, preserveSafety } from '@/lib/text/hide-group-size';
import {
  isPublicDisplayRequest, withPublicDisplay,
  publicDisplayResult, publicDisplayArgs, isPublicDisplay, displayCached, withoutPublicDisplay,
} from '@/lib/text/public-display-context';

describe('показ текстов операторов без размера группы', () => {
  it.each([
    ['Тур гида Андрея Запорожца: в лодке — до 10 человек, если набирается больше, гид рассаживает группу на другие лодки. Сезон — с июня.',
     'Тур гида Андрея Запорожца: при необходимости гид использует несколько лодок. Сезон — с июня.'],
    ['Сбор у морвокзала, в лодке до 10 человек (больше — на другие лодки), в цену входит обед.',
     'Сбор у морвокзала, в цену входит обед.'],
    ['Цена — за сутки; минимальная группа — 5 человек; трансфер — отдельно, от 7 000 ₽.',
     'Цена — за сутки; трансфер — отдельно, от 7 000 ₽.'],
    ['2026\n\nот 4 человек\n\nТур к Ключевскому вулкану\n\n195 000 руб.',
     '2026\n\nТур к Ключевскому вулкану\n\n195 000 руб.'],
    ['Доска с ценами в доме: сутки до 8 человек — 24 000 ₽, баня по часам',
     'Доска с ценами в доме: сутки — 24 000 ₽, баня по часам'],
    ['Баня по часам: до 4 человек — 2 000 ₽, до 8 — 3 000 ₽, до 12 — 4 000 ₽ в час.',
     'Баня по часам: 2 000 ₽, 3 000 ₽ или 4 000 ₽ в час, в зависимости от числа гостей.'],
    ['Цена за человека: 520 000 ₽ при группе от 6 человек; 410 000 ₽ при группе от 9 человек.',
     'Цена за человека: 520 000 ₽ или 410 000 ₽ в зависимости от размера группы.'],
    ['Возьмите тёплую одежду. Осталось 3 места. Перед выходом позвоните в 112.',
     'Возьмите тёплую одежду. Перед выходом позвоните в 112.'],
    ['Группу до 12 человек обязательно сопровождает сотрудник заповедника.',
     'Группу обязательно сопровождает сотрудник заповедника.'],
  ])('убирает только размер группы: %s', (input, expected) => {
    expect(hideGroupSizeText(input)).toBe(expected);
    expect(hideGroupSizeText(hideGroupSizeText(input))).toBe(expected);
  });

  it.each([
    ['Медведи и лодка. По четыре человека в машине.', 'Медведи и лодка.'],
    ['Авторский тур, по четыре человека в машине.', 'Авторский тур.'],
    ['Гид забирает с адреса. На Курильское озеро — по четыре человека в машине, число машин гид не ограничивает (для большой группы нанимает ещё). Обед включён.',
     'Гид забирает с адреса. В поездках на Курильское озеро гид не ограничивает число машин (для большой группы нанимает ещё). Обед включён.'],
    ['Возим по четыре человека в машине.', 'Возим на машине.'],
    ['Трансфер включён, в машине по 4 человека.', 'Трансфер включён.'],
    ['По 2 человека в лодке, спасательные жилеты обязательны.', 'Спасательные жилеты обязательны.'],
    ['Встретимся в 10 часов в машине.', 'Встретимся в 10 часов в машине.'],
  ])('скрывает число людей в транспорте: %s', (input, expected) => {
    expect(hideGroupSizeText(input)).toBe(expected);
  });

  it('сохраняет цены, безопасность и другие числа', () => {
    const safe = 'Ключевская группа: 13 вулканов. Цена — 15 000 ₽ за человека. Дети до 14 лет идут с родителями. Не ходите к вулкану в одиночку, звоните 112. Температура воды — от 20 °C в нижней группе до 42 °C в верхней.';
    expect(hideGroupSizeText(safe)).toBe(safe);
  });

  it('не меняет главную и кабинеты операторов', () => {
    expect(isPublicDisplayRequest('/', 'GET', 'vedarai.ru')).toBe(false);
    expect(isPublicDisplayRequest('/?_rsc=1', 'GET', 'vedarai.ru')).toBe(false);
    expect(isPublicDisplayRequest('/api/home', 'GET')).toBe(false);
    expect(isPublicDisplayRequest('/hub/operator/tours', 'GET')).toBe(false);
    expect(isPublicDisplayRequest('/api/operator/tours', 'GET')).toBe(false);
    expect(isPublicDisplayRequest('/api/mcp/partner', 'POST')).toBe(false);
    expect(isPublicDisplayRequest('/api/tours/1', 'PATCH')).toBe(false);
    for (const p of ['/catalog/tours/a', '/guides', '/accommodations/1', '/routes/a', '/hub/fishing',
      '/collections/dikaya-priroda', '/api/tours', '/llms-full.txt', '/rss.xml', '/fish', '/m', '/api/miniapp/me']) {
      expect(isPublicDisplayRequest(p, 'GET'), p).toBe(true);
    }
    for (const p of ['/api/mcp', '/api/a2a', '/api/chat', '/api/telegram/webhook', '/api/max/kuzmich']) {
      expect(isPublicDisplayRequest(p, 'POST'), p).toBe(true);
    }
  });

  it('фильтрует копию при чтении и возвращает исходный текст перед записью', () => {
    const row = { id: 36, description: 'Минимальная группа — 5 человек. Трансфер включён.', photos: [{ alt: 'Сутки до 8 человек — 24 000 ₽' }] };
    const saved = structuredClone(row);
    withPublicDisplay(true, '/catalog/tours/36', () => {
      const result = publicDisplayResult(['SELECT * FROM operator_tours'], { rows: [row] });
      expect(row).toEqual(saved);
      expect(result.rows[0].description).toBe('Трансфер включён.');
      const write = publicDisplayArgs(['UPDATE operator_tours SET description = $1, photos = $2', [result.rows[0].description, JSON.stringify(result.rows[0].photos)]]);
      expect((write[1] as unknown[])[0]).toBe(saved.description);
      expect(JSON.parse((write[1] as string[])[1])).toEqual(saved.photos);
      const locked = { rows: [row] };
      expect(publicDisplayResult(['SELECT * FROM operator_tours FOR UPDATE'], locked).rows[0]).toBe(row);
      expect(withoutPublicDisplay(isPublicDisplay)).toBe(false);
      expect(displayCached([saved])).toEqual(result.rows);
    });
    expect(publicDisplayResult(['SELECT * FROM operator_tours'], { rows: [row] }).rows[0]).toBe(row);
    expect(hideGroupSizeData({ included: ['Обед', 'Группа до 4 человек'] })).toEqual({ included: ['Обед'] });
  });

  it('фильтрует подписи фотографий и сохраняет правила безопасности', () => {
    const data = hideGroupSizeData({ photos: [{ url: 'https://example.test/a.jpg', alt: 'Сутки до 8 человек — 24 000 ₽' }] });
    expect(data.photos[0].alt).toBe('Сутки — 24 000 ₽');
    expect(data.photos[0].url).toBe('https://example.test/a.jpg');
    expect(preserveSafety('В группе рекомендуют не больше 25 человек. Перед выходом позвоните в 112.')).toBe('Перед выходом позвоните в 112.');
    expect(preserveSafety('Группу до 12 человек обязательно сопровождает сотрудник заповедника.')).toContain('обязательно сопровождает сотрудник заповедника');
  });

  it('убирает пустые пункты из правил безопасности', () => {
    expect(hideGroupSizeData({ safety_notes: ['Группа до 4 человек.', 'Позвоните в 112.'] }))
      .toEqual({ safety_notes: ['Позвоните в 112.'] });
  });

  it('не восстанавливает чужой текст и не выбирает один из совпавших исходников', () => {
    withPublicDisplay(true, '/api/chat', () => {
      const a = { description: 'Первый текст. Минимальная группа — 5 человек.' };
      const b = { description: 'Первый текст. Группа до 5 человек.' };
      publicDisplayResult(['SELECT description FROM operator_tours'], { rows: [a] });
      const shown = hideGroupSizeText(a.description);
      const unrelated = 'Сообщение гостя: ' + shown;
      const write = publicDisplayArgs(['INSERT INTO chat_messages (body) VALUES ($1)', [unrelated]]);
      expect((write[1] as string[])[0]).toBe(unrelated);
      publicDisplayResult(['SELECT description FROM operator_tours'], { rows: [b] });
      const collision = publicDisplayArgs(['UPDATE operator_tours SET description = $1', [shown]]);
      expect((collision[1] as string[])[0]).toBe(shown);
    });
  });

  it('определяет публичный запрос HTTP-сервера', async () => {
    installServerDisplayContext();
    const server = http.createServer((_req, res) => {
      setTimeout(() => res.end(String(isPublicDisplay())), 1);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const get = (path: string) => new Promise<string>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path }, (res) => {
          let body = '';
          res.on('data', (c) => body += c);
          res.on('end', () => resolve(body));
        }).on('error', reject);
      });
      expect(await get('/routes/a/')).toBe('true');
      expect(await get('/')).toBe('false');
      expect(await get('/hub/operator')).toBe('false');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

afterAll(() => vi.restoreAllMocks());
