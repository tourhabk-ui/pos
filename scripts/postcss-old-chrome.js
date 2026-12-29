/**
 * Стили для старых браузеров — Chrome младше 88 в экранах машин и старых
 * телефонах (владелец 30.12, снимок экрана в машине: «фото не грузятся ни у
 * мест, ни у маршрутов»).
 *
 * Снимок там скачивался, но рисовался нулевой высоты: браузер не знает
 * `inset` (Chrome 87) и `aspect-ratio` (Chrome 88). Такое объявление он молча
 * выбрасывает, и блок со снимком внутри схлопывается.
 *
 *  - `inset: a b c d` → `top/right/bottom/left`: то же самое, понятное всем;
 *  - `aspect-ratio: 16 / 9` остаётся, а рядом, внутри `@supports not`, встаёт
 *    распорка `::before` с отступом в процентах от ширины. Новый браузер её не видит.
 *
 * Стили, написанные в `style={{…}}`, сюда не попадают: их сборка не разбирает.
 * Сторож: tests/unit/old-chrome-photos-3012.test.ts.
 */
const SIDES = ['top', 'right', 'bottom', 'left'];
const DONE = Symbol('old-chrome');

/** Высота в процентах от ширины; «auto», var() и прочее — null: распорку не посчитать. */
function heightPercent(value) {
  const m = /^\s*(\d*\.?\d+)\s*(?:\/\s*(\d*\.?\d+)\s*)?$/.exec(value);
  if (!m) return null;
  const w = Number(m[1]);
  const h = m[2] === undefined ? 1 : Number(m[2]);
  return w > 0 && h > 0 ? Number(((h / w) * 100).toFixed(4)) : null;
}

const plugin = () => ({
  postcssPlugin: 'vedar-old-chrome',
  // OnceExit: Tailwind и autoprefixer к этому моменту уже развернули классы.
  OnceExit(root, { list, AtRule, Rule }) {
    root.walkDecls('inset', (decl) => {
      const v = list.space(decl.value);
      if (v.length < 1 || v.length > 4) return;
      const [t, r = t, b = t, l = r] = v;
      [t, r, b, l].forEach((value, i) => decl.cloneBefore({ prop: SIDES[i], value }));
      decl.remove();
    });

    root.walkDecls('aspect-ratio', (decl) => {
      const rule = decl.parent;
      if (!rule || rule.type !== 'rule' || rule[DONE]) return;
      const pad = heightPercent(decl.value);
      // В блоке-столбике распорка встала бы над содержимым и прибавила высоту
      // (ячейки календаря, ревью #4846): там старый браузер берёт высоту по содержимому.
      const boxes = rule.selectors.filter((s) => !s.includes('::')).map((s) => `${s}:not(.flex-col)`);
      if (pad === null || boxes.length === 0) return;
      rule[DONE] = true;
      const guard = new AtRule({ name: 'supports', params: 'not (aspect-ratio: 1 / 1)', source: rule.source });
      const spacer = new Rule({ selectors: boxes.map((s) => `${s}::before`), source: rule.source });
      spacer.append({ prop: 'content', value: '""' }, { prop: 'float', value: 'left' }, { prop: 'padding-top', value: `${pad}%` });
      const clear = new Rule({ selectors: boxes.map((s) => `${s}::after`), source: rule.source });
      clear.append({ prop: 'content', value: '""' }, { prop: 'display', value: 'table' }, { prop: 'clear', value: 'both' });
      guard.append(spacer, clear);
      rule.after(guard);
    });
  },
});
plugin.postcss = true;

module.exports = plugin;
