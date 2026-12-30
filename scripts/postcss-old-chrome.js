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
 *  - `gap` в строке-flex (Chrome 84): значок слипался с подписью, кнопки — друг с
 *    другом. Рядом встают отступы детей под условием, которое верно только там,
 *    где такого gap нет: Chrome до 84 и Safari до 14.1 не знают ни `inset`, ни
 *    `appearance` без приставки; все, кто gap знает, знают хотя бы одно из двух.
 *    В сетке (grid) gap работает и там — её не трогаем.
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

const NO_FLEX_GAP = '(not (inset: 0)) and (not (appearance: none))';
/** Дети, получающие отступ: последнему он не нужен, `auto` и вынутым из потока он сломал бы место. */
const KIDS = ' > :not(:last-child):not(.mr-auto):not(.mx-auto):not(.absolute)';
/**
 * «Значок Текст» в кнопке: текст — не элемент, и значок для CSS один и последний.
 * Стрелки и «наружу» стоят после текста, остальные значки — перед ним.
 */
const TRAILING = ['arrow-right', 'arrow-up-right', 'chevron-right', 'chevron-down', 'external-link'];
const ICON_FIRST = ` > svg:only-child${TRAILING.map((n) => `:not(.lucide-${n})`).join('')}`;
const ICON_LAST = TRAILING.map((n) => ` > svg.lucide-${n}:only-child`);
/** Класс с отступом на строке или столбике flex, но не на сетке. */
const FLEX_GAP = '[class*="gap-"][class*="flex"]:not([class*="grid"]):not([class*="-reverse"])';
const GAP_CLASS = /^\.(?:[a-z0-9-]+\\:)*gap-(?:\\.|[^\s:>+~.\\])+$/;
/** Столбик, который с этой ширины становится строкой. */
const TURNS = [['sm', '640px'], ['md', '768px']];

/** Отступы правила: { x, y } — только названные и не нулевые. */
function gapsOf(rule, list) {
  const out = {};
  rule.each((d) => {
    if (d.type !== 'decl') return;
    if (d.prop === 'gap') {
      const [y, x = y] = list.space(d.value);
      out.x = x;
      out.y = y;
    } else if (d.prop === 'column-gap') out.x = d.value;
    else if (d.prop === 'row-gap') out.y = d.value;
  });
  for (const k of ['x', 'y']) if (out[k] === undefined || /^0(?:px|rem|em)?$/.test(out[k])) delete out[k];
  return out;
}

const last = (rule, prop) => {
  let v = null;
  rule.each((d) => { if (d.type === 'decl' && d.prop === prop) v = d.value; });
  return v;
};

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

    const guarded = (source) => new AtRule({ name: 'supports', params: NO_FLEX_GAP, source });
    const put = (to, selectors, decls) => {
      if (decls.length === 0) return;
      const r = new Rule({ selectors, source: to.source });
      r.append(...decls);
      to.append(r);
    };
    /** Строка: отступ справа у детей и у значка рядом с текстом. */
    const putRow = (to, boxes, right, below) => {
      put(to, boxes.map((b) => b + KIDS), [...(right ? [{ prop: 'margin-right', value: right }] : []), ...below]);
      if (!right) return;
      put(to, boxes.map((b) => b + ICON_FIRST), [{ prop: 'margin-right', value: right }]);
      put(to, boxes.flatMap((b) => ICON_LAST.map((icon) => b + icon)), [{ prop: 'margin-left', value: right }]);
    };

    const gapRules = new Set();
    root.walkDecls(/^(?:row-|column-)?gap$/, (decl) => { if (decl.parent && decl.parent.type === 'rule') gapRules.add(decl.parent); });
    let laidOut = false;
    for (const rule of gapRules) {
      const { x, y } = gapsOf(rule, list);
      const guard = guarded(rule.source);
      if (rule.selectors.every((s) => GAP_CLASS.test(s))) {
        // Класс называет детям своё число, раскладка ниже одна на все классы: стили не толстеют.
        if (!laidOut) {
          laidOut = true;
          const layout = guarded(rule.source);
          put(layout, ['[class*="gap-"] > *'], [{ prop: '--gx', value: '0px' }, { prop: '--gy', value: '0px' }]);
          putRow(layout, [`${FLEX_GAP}:not(.flex-col)`], 'var(--gx)', []);
          put(layout, ['.flex-col', '.flex-wrap'].map((c) => FLEX_GAP + c + KIDS), [{ prop: 'margin-bottom', value: 'var(--gy)' }]);
          for (const [name, width] of TURNS) {
            const media = new AtRule({ name: 'media', params: `(min-width: ${width})`, source: rule.source });
            put(media, [`${FLEX_GAP}.flex-col.${name}\\:flex-row${KIDS}`], [{ prop: 'margin-right', value: 'var(--gx)' }, { prop: 'margin-bottom', value: '0' }]);
            layout.append(media);
          }
          let top = rule;
          while (top.parent && top.parent !== root) top = top.parent;
          top.before(layout);
        }
        put(guard, rule.selectors.map((s) => `${s} > *`), [...(x ? [{ prop: '--gx', value: x }] : []), ...(y ? [{ prop: '--gy', value: y }] : [])]);
      } else if (/^(?:inline-)?flex$/.test(last(rule, 'display') || '')) {
        const flow = `${last(rule, 'flex-direction') || ''} ${last(rule, 'flex-flow') || ''}`;
        const wraps = /(?:^|\s)wrap/.test(`${last(rule, 'flex-wrap') || ''} ${last(rule, 'flex-flow') || ''}`);
        const boxes = rule.selectors.filter((s) => !s.includes('::'));
        if (/reverse/.test(flow) || boxes.length === 0) continue;
        const below = y ? [{ prop: 'margin-bottom', value: y }] : [];
        if (/column/.test(flow)) put(guard, boxes.map((b) => b + KIDS), below);
        else if (x || (wraps && y)) putRow(guard, boxes, x, wraps ? below : []);
      }
      if (guard.nodes && guard.nodes.length > 0) rule.after(guard);
    }
  },
});
plugin.postcss = true;

module.exports = plugin;
