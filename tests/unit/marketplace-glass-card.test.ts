/**
 * Каталожная карточка тура — фото сверху, текст под ним (решение владельца 29.09);
 * с 11.12 — простая карточка (владелец: «остальное да», макет Связного).
 *
 * История. 02.08 владелец задал вид «фото на всю карточку, поверх — стекло с
 * названием, ценой и кнопкой». К 29.09 на стекле собрались ещё описание,
 * «что входит», оператор и длительность, и на телефоне панель закрывала фото
 * почти целиком. Владелец: «описание тура закрывает фото тура, это не
 * профессионально» — и выбрал раскладку «фото сверху, текст под ним».
 * 11.12 стекло с карточки ушло совсем: рейл иконок, плашка срока на фото и
 * затемнение убраны, на фото осталось только сердце на сплошном круге.
 *
 * Сторож держит главное: на карточке нет стекла (backdrop-blur) и тёмных
 * подложек, текст и цена стоят сплошным блоком на --bg-card, кнопка одна —
 * «Смотреть тур».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(process.cwd(), 'components/marketplace/MarketplaceClient.tsx'), 'utf-8');
const card = src.slice(src.indexOf('function TourCard('), src.indexOf('/* ─── Planner Banner'));
const photo = card.slice(card.indexOf('aspect-[16/10]'), card.indexOf('Текст — сплошным блоком под фото'));
const body = card.slice(card.indexOf('Текст — сплошным блоком под фото'));

describe('каталожная карточка тура — простая, без стекла (11.12)', () => {
  it('фото — отдельный блок 16:10 сверху (компакт 02.11), не на всю карточку', () => {
    expect(card).toContain('aspect-[16/10]');
    expect(card).not.toMatch(/aspect-\[17\/25\]|aspect-\[5\/6\]/);
  });

  it('стекла и тёмных подложек на карточке нет; на фото — только сердце и (у заглушки) подпись автора, обе на сплошном фоне', () => {
    expect(card).not.toMatch(/backdrop-blur|bg-black\/\d+|bg-gradient-to|from-black/);
    // Подпись автора чужого кадра-заглушки (09.10) обязательна, но без стекла.
    if (photo.includes('{placeholderCredit && (')) expect(photo).toMatch(/Фото: \{shortCredit\(placeholderCredit\)\}/);
    expect(photo).toContain('onToggleLike');
    expect(photo).not.toContain('<h3');
    expect(photo).not.toContain('tour.short_description');
    expect(photo).not.toContain('rub(basePrice)');
  });

  it('убрано с карточки (11.12): рейл иконок, «что входит», слоган, «проверен», сложность, «Сезон», плашка срока на фото', () => {
    expect(src).not.toContain('function deriveFeatures');
    expect(card).not.toMatch(/Что в туре|Входит в цену|tour-duration-badge|BadgeCheck|проверен|Сезон<|tour\.short_description|tour\.included|tour\.difficulty/);
  });

  it('текстовый блок сплошной, на --bg-card, без стекла (§2: на сплошном фоне стекла нет)', () => {
    expect(card).toMatch(/bg-\[var\(--bg-card\)\]/);
    expect(body).not.toMatch(/backdrop-blur|bg-black\/\d+|text-white/);
    expect(body).toContain('{tour.title}');
    expect(body).toContain('rub(basePrice)');
    expect(body).toContain('{duration}');
    expect(body).toContain('<OperatorNameLink');
  });

  it('название — Playfair, остальное — Outfit; Unbounded и JetBrains Mono на карточке нет', () => {
    expect(src).not.toMatch(/font-unbounded/);
    expect(src).not.toMatch(/font-jetbrains/);
    expect(card).toMatch(/fontFamily: 'var\(--font-playfair\)'/);
    expect(card).toMatch(/fontFamily: 'var\(--font-outfit\)'/);
  });

  it('единственная кнопка — «Смотреть тур», непрозрачная ds-btn-primary на страницу тура, не на #booking', () => {
    const cta = card.slice(card.indexOf('href={href}\n            onClick'), card.indexOf('Смотреть тур'));
    expect(cta).toMatch(/className="ds-btn ds-btn-primary/);
    expect(cta).not.toMatch(/bg-white\/\d+|backdrop-blur/);
    expect(card).not.toContain('#booking');
    expect(card).not.toMatch(/Отправить заявку|Оставить заявку/);
  });

  it('на карточке есть «Смотреть тур» и избранное', () => {
    expect(card.includes('Смотреть тур')).toBe(true);
    expect(card.includes('onToggleLike')).toBe(true);
  });

  it('красного на карточке нет: избранное — акцентом, а не --danger (красный — для МЧС, закрытий и SOS)', () => {
    expect(card).not.toMatch(/--danger/);
  });

  it('фото делается сочнее фильтром (не вялые цвета)', () => {
    expect(card).toMatch(/saturate\(1\.\d+\)/);
  });
});
