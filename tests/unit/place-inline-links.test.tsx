import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseTextWithLinks } from '@/lib/places/inline-links';
import PlaceLinkedText from '@/components/places/PlaceLinkedText';

describe('parseTextWithLinks & PlaceLinkedText', () => {
  it('Экструзия Верблюд (access_info): внутренняя и внешняя ссылки с понятными подписями, без голых URL', () => {
    const text =
      'Экструзия стоит на Авачинском перевале, в зоне свободного посещения парка «Налычево»: разрешение на посещение перевала не требуется. ' +
      'Как ехать и в каком состоянии дорога — на странице «Авачинский перевал и Верблюд: как добраться»: https://vedarai.ru/avachinskij-pereval-i-verblyud. ' +
      'Условия посещения парка: https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/.';

    const segs = parseTextWithLinks(text);
    const links = segs.filter((s) => s.type === 'link');
    expect(links).toEqual([
      {
        type: 'link',
        label: '«Авачинский перевал и Верблюд: как добраться»',
        href: '/avachinskij-pereval-i-verblyud',
        external: false,
      },
      {
        type: 'link',
        label: 'Условия посещения парка',
        href: 'https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/',
        external: true,
      },
    ]);

    const html = renderToStaticMarkup(<PlaceLinkedText text={text} />);
    expect(html).toContain('<a href="/avachinskij-pereval-i-verblyud"');
    expect(html).toContain('«Авачинский перевал и Верблюд: как добраться»</a>.');
    expect(html).toContain('href="https://www.vulcanikamchatki.ru/v_pomow_gostyu/usloviya_poseweniya/" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('>Условия посещения парка</a>.');
    // Видимый текст без тегов не содержит голых URL
    const visible = html.replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/https?:\/\//);
    expect(visible).toBe(
      'Экструзия стоит на Авачинском перевале, в зоне свободного посещения парка «Налычево»: разрешение на посещение перевала не требуется. ' +
      'Как ехать и в каком состоянии дорога — на странице «Авачинский перевал и Верблюд: как добраться». ' +
      'Условия посещения парка.'
    );
  });

  it('Экструзия Верблюд (best_season): ссылка на Visit Kamchatka с понятной подписью', () => {
    const text =
      'По данным регионального портала Visit Kamchatka, на перевале снег лежит с конца ноября до середины июля. ' +
      'Источник: https://visitkamchatka.ru/activities/khayking/.';

    const html = renderToStaticMarkup(<PlaceLinkedText text={text} />);
    expect(html).toContain('href="https://visitkamchatka.ru/activities/khayking/" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('>Visit Kamchatka</a>.');
    const visible = html.replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/https?:\/\//);
    expect(visible).toBe(
      'По данным регионального портала Visit Kamchatka, на перевале снег лежит с конца ноября до середины июля. Источник: Visit Kamchatka.'
    );
  });

  it('Озеро Кроноцкое: «Источник: <описание>, <url>» превращается в кликабельную подпись без запятой перед ссылкой', () => {
    const text =
      'Посещение — только в сопровождении сотрудника заповедника. ' +
      'Источник: Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026), https://kronoki.ru/ru/visit/information-for-all/rules/447.html.';

    const segs = parseTextWithLinks(text);
    const links = segs.filter((s) => s.type === 'link');
    expect(links).toEqual([
      {
        type: 'link',
        label: 'Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026)',
        href: 'https://kronoki.ru/ru/visit/information-for-all/rules/447.html',
        external: true,
      },
    ]);
    const visible = renderToStaticMarkup(<PlaceLinkedText text={text} />).replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/https?:\/\//);
    expect(visible).toBe(
      'Посещение — только в сопровождении сотрудника заповедника. ' +
      'Источник: Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026).'
    );
  });

  it('Раздолье Камчатки: «— на официальном сайте базы: <url>»', () => {
    const text =
      'База «Раздолье Камчатки» стоит у посёлка Раздольный в Елизовском районе, на территории ТРК «Зеленовские озерки». ' +
      'Как ехать и где остановиться — на официальном сайте базы: https://razdoliekamchatki.ru/.';

    const segs = parseTextWithLinks(text);
    const links = segs.filter((s) => s.type === 'link');
    expect(links).toEqual([
      {
        type: 'link',
        label: 'официальном сайте базы',
        href: 'https://razdoliekamchatki.ru/',
        external: true,
      },
    ]);
    const visible = renderToStaticMarkup(<PlaceLinkedText text={text} />).replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/https?:\/\//);
    expect(visible).toContain('Как ехать и где остановиться — на официальном сайте базы.');
  });

  it('Терпук / Шлен / Ксудач: памятка МЧС становится кликабельной подписью', () => {
    const text =
      'Подъезд не описан. Памятка МЧС Камчатского края по регистрации туристических групп: https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/registraciya-turisticheskih-grupp.';

    const segs = parseTextWithLinks(text);
    const links = segs.filter((s) => s.type === 'link');
    expect(links).toEqual([
      {
        type: 'link',
        label: 'Памятка МЧС Камчатского края по регистрации туристических групп',
        href: 'https://41.mchs.gov.ru/deyatelnost/poleznaya-informaciya/registraciya-turisticheskih-grupp',
        external: true,
      },
    ]);
    const visible = renderToStaticMarkup(<PlaceLinkedText text={text} />).replace(/<[^>]+>/g, '');
    expect(visible).not.toMatch(/https?:\/\//);
    expect(visible).toBe('Подъезд не описан. Памятка МЧС Камчатского края по регистрации туристических групп.');
  });

  it('обычный текст без URL не меняется', () => {
    const plain = 'Авачинский вулкан — в 27 км к северу от Петропавловска-Камчатского.';
    expect(parseTextWithLinks(plain)).toEqual([{ type: 'text', text: plain }]);
    expect(renderToStaticMarkup(<PlaceLinkedText text={plain} />)).toBe(plain);
  });

});
