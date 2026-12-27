/**
 * Точечные правки по аудиту перед декабрьским core update (12.12.2026):
 *  - /gonka-beringiya: description (старт 27 февраля 2027 в Мильково подтверждён
 *    организаторами — Orgeo, Федерация ездового спорта, «Кам 24») не спорит с
 *    текстом страницы, а текст называет источники;
 *  - /nalychevo-kak-dobratsya: лид «Коротко» сразу отвечает «как добраться» и
 *    не ставит рядом «25 км» и «70 км» без пояснения.
 * Цены туров в FAQ — tests/unit/query-landing-faq.test.tsx.
 */
import { describe, it, expect } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';

const sources = (t: string): string[] => (t.split('## Источники')[1] ?? '').match(/^\d+\. .*$/gm) ?? [];

describe('/gonka-beringiya: описание и текст про 2027 год согласованы', () => {
  const l = landingBySlug('gonka-beringiya');
  const text = l.before + l.after;
  it('description прежний, текст называет ту же дату и источники организаторов', () => {
    expect(l.description).toContain('Старт 27 февраля 2027 в Мильково');
    expect(l.before).toContain('27 февраля 2027 года в селе Мильково');
    expect(l.before).not.toMatch(/Даты 2027 года на 21 ноября/);
    expect(text).not.toMatch(/на 21 ноября 2026 года расписания/);
  });
  it('источники 4–6 — Orgeo, Федерация ездового спорта, «Кам 24» — перечислены с адресами', () => {
    const src = sources(text);
    expect(src.find((x) => x.startsWith('4.'))).toContain('https://orgeo.ru/event/info/beringia');
    expect(src.find((x) => x.startsWith('5.'))).toContain('https://sleddog-russia.ru/?p=332');
    expect(src.find((x) => x.startsWith('6.'))).toContain('https://kam24.ru/news/main/20261115/134190.html');
  });
  it('про портал сказано честно: расписания 2027 на visitkamchatka.ru на 12.12 не было', () => {
    expect(text).toMatch(/расписания 2027 года на 12 декабря 2026 года не было \[2\]/);
  });
});

describe('/nalychevo-kak-dobratsya: лид «Коротко» отвечает на «как добраться»', () => {
  const l = landingBySlug('nalychevo-kak-dobratsya');
  const lead = l.before.split('\n\n')[0]!;
  it('в лиде — способ добраться и маршрут с цифрой из паспорта, без «25 км» и «70 км»', () => {
    expect(lead.startsWith('**Коротко.**')).toBe(true);
    expect(lead).toContain('вертолётом');
    expect(lead).toContain('20–25 минут');
    expect(lead).toContain('кордона «Пиначевский»');
    expect(lead).toContain('39 км');
    expect(lead).not.toMatch(/25 км|70 км/);
  });
  it('открыты ли маршруты — живой меткой, без даты руками (владелец 27.12); разрешение названо с исключением Авачинского перевала', () => {
    expect(lead).toContain('{{access_now:prirodnyj-park-nalychevo-2}}');
    expect(lead).not.toMatch(/ноября 2026/);
    expect(lead).toMatch(/нужно разрешение парка; исключение — зона Авачинского перевала/);
  });
  it('расхождение 25/70 км в теле названо как есть, с честной оговоркой', () => {
    expect(l.before).toContain('страница «Хайкинг» говорит о 25 км от города до парка');
    expect(l.before).toContain('«расположенном в 70 км к северу от столицы региона»');
    expect(l.before).toContain('без уточнения, от какой точки считали');
  });
  it('структура прежняя: те же заголовки разделов, H1 и title', () => {
    const h2 = (l.before + l.after).match(/^## .+$/gm);
    expect(h2).toEqual([
      '## Где находится парк «Налычево»?', '## Как добраться?', '## Нужно ли разрешение?', '## Открыты ли маршруты сейчас?',
      '## Что смотреть в долине, когда маршруты открыты?', '## Частые вопросы', '## Куда дальше на Ведаре', '## Источники',
    ]);
    expect(l.h1).toBe('Налычево: как добраться');
  });
});
