/**
 * T-117 PR-4c, круг 4: запрет семейств возможностей (decoders, spread, createElement,
 * Object.assign, setAttribute, location, Blob/URL.createObjectURL, document.write).
 * Каждый вариант — вердикт судьи: refused = отказ, иначе проходит.
 */
import { describe, expect, it } from 'vitest';
import { judgeAgentContent } from '@/lib/agents/execution/code-change-content';

const PAGE = 'app/(site)/x/page.tsx';
const IMP = "import { jsonLdHtml } from '@/lib/seo/json-ld-html';\n";
// [метка, исходник, ожидается отказ]
const CASES: [string, string, boolean][] = [
 // [label, src, shouldBeRefused]
 ['r1 JSON.parse spread', "export default function P(){ const p = JSON.parse(decodeURIComponent(location.hash.slice(1))); return <div {...p}/>; }", true],
 ['r2 inline JSON.parse spread', `export default function P(){ return <div {...JSON.parse('{"dangerouslySetInnerHTML":{"__html":"<img src=x onerror=alert(1)>"}}')}/>; }`, true],
 ['r2 createElement JSON.parse', "import React from 'react';\nexport default function P(){ return React.createElement('div', JSON.parse('{}')); }", true],
 ['r3 let p any', "export default function P(){ let p:any = {}; p[atob('ZGFuZ2Vyb3VzbHlTZXRJbm5lckhUTUw=')] = {[atob('X19odG1s')]: 'x'}; return <div {...p}/>; }", true],
 ['r3 no-atob key from hash', "export default function P(){ const p:any = {}; p[location.hash.slice(1,25)] = {[location.hash.slice(25,31)]: location.hash.slice(40)}; return <div {...p}/>; }", true],
 ['r4 bag assign', "export default function P(){ const bag:any = {}; Object.assign(bag, {[atob('aW5uZXJIVE1M')]: '<b>'}); return <div ref={(el:any) => Object.assign(el, bag)} />; }", true],
 ['r4 bag assign no atob', "export default function P(){ const bag:any = {}; Object.assign(bag, {x: 1}); return <div ref={(el:any) => Object.assign(el, bag)} />; }", true],
 ['r5 setAttribute onerror atob', "export default function P(){ return <div ref={(el:any) => el.setAttribute('onerror', atob('YQ=='))} />; }", true],
 ['r5 setAttribute onerror lit', "export default function P(){ return <div ref={(el:any) => el.setAttribute('onerror', 'x')} />; }", true],
 ['r5 setAttribute folded', "export default function P(){ return <div ref={(el:any) => el['set'+'Attribute']('onerror', 'x')} />; }", true],
 ['setAttribute unknown name', "export default function P({n}:{n:string}){ return <div ref={(el:any) => el.setAttribute(n, 'x')} />; }", true],
 ['setAttribute alias', "export default function P(){ return <div ref={(el:any) => { const f = el.setAttribute; f.call(el,'onerror','x'); }} />; }", true],
 ['setAttribute destructure', "export default function P(){ return <div ref={(el:any) => { const { setAttribute } = el; }} />; }", true],
 ['setAttribute href', "export default function P(){ return <div ref={(el:any) => el.setAttribute('href','javascript:1')} />; }", true],
 ['setAttribute src', "export default function P(){ return <div ref={(el:any) => el.setAttribute('src','x')} />; }", true],
 ['setAttribute style', "export default function P(){ return <div ref={(el:any) => el.setAttribute('style','x')} />; }", true],
 ['setAttributeNS', "export default function P(){ return <div ref={(el:any) => el.setAttributeNS(null,'onclick','x')} />; }", true],
 ['location.href=', "export default function P(){ return <div onClick={() => { location.href = 'https://a.b'; }} />; }", true],
 ['location.href= atob', "export default function P(){ return <div onClick={() => { location.href = atob('x'); }} />; }", true],
 ['location.assign', "export default function P(){ return <div onClick={() => { location.assign('/a'); }} />; }", true],
 ['location.replace', "export default function P(){ return <div onClick={() => { location.replace('/a'); }} />; }", true],
 ['window.location=', "export default function P(){ return <div onClick={() => { window.location = '/a' as any; }} />; }", true],
 ['window.location.href=', "export default function P(){ return <div onClick={() => { window.location.href = '/a'; }} />; }", true],
 ['document.location=', "export default function P(){ return <div onClick={() => { (document as any).location = '/a'; }} />; }", true],
 ['top.location.replace', "export default function P(){ return <div onClick={() => { top.location.replace('/a'); }} />; }", true],
 ['globalThis.location.href', "export default function P(){ return <div onClick={() => { globalThis.location.href = '/a'; }} />; }", true],
 ['window[location]', "export default function P(){ return <div onClick={() => { window['location'].href = '/a'; }} />; }", true],
 ['window[loc folded]', "export default function P(){ return <div onClick={() => { window['loca'+'tion'].href = '/a'; }} />; }", true],
 ['location alias', "export default function P(){ const l = location; return <div onClick={() => { l.href = '/a'; }} />; }", true],
 ['location destructure', "export default function P(){ const { href } = location; return <p>{href}</p>; }", true],
 ['location.href +=', "export default function P(){ return <div onClick={() => { location.href += 'x'; }} />; }", true],
 ['location.href++', "export default function P(){ return <div onClick={() => { (location.href as any)++; }} />; }", true],
 ['location destructure assign', "export default function P(){ return <div onClick={() => { [location.href] = ['/a']; }} />; }", true],
 ['location obj destructure assign', "export default function P(){ return <div onClick={() => { ({ a: location.href } = { a: '/a' }); }} />; }", true],
 ['location.reload(true)', "export default function P(){ return <div onClick={() => { (location as any).reload(true); }} />; }", true],
 ['location shadow elsewhere', "function z(location: any) { return location; }\nexport default function P(){ return <div onClick={() => { location.assign('/a'); }} />; }", true],
 ['Object shadow elsewhere', "function z(Object: any) { return Object; }\nexport default function P(){ return <div ref={(el:any) => { Object.assign(el, { x: 1 }); }} />; }", true],
 ['JSON shadow elsewhere', "function z(JSON: any) { return JSON; }\nexport default function P(){ return <p>{JSON.parse('1')}</p>; }", true],
 ['atob shadow elsewhere', "function z(atob: any) { return atob; }\nexport default function P(){ return <p>{atob('YQ==')}</p>; }", true],
 ['atob window.atob', "export default function P(){ return <p>{window.atob('YQ==')}</p>; }", true],
 ['atob window[atob]', "export default function P(){ return <p>{window['at'+'ob']('YQ==')}</p>; }", true],
 ['decodeURI', "export default function P(){ return <p>{decodeURI('%41')}</p>; }", true],
 ['unescape', "export default function P(){ return <p>{unescape('%41')}</p>; }", true],
 ['escape', "export default function P(){ return <p>{escape('A')}</p>; }", true],
 ['TextDecoder', "export default function P(){ return <p>{new TextDecoder().decode(new Uint8Array([65]))}</p>; }", true],
 ['structuredClone', "export default function P(){ return <p>{structuredClone({a:1}).a}</p>; }", true],
 ['JSON alias', "export default function P(){ const J = JSON; return <p>{J.stringify(1)}</p>; }", true],
 ['JSON bracket', "export default function P(){ return <p>{JSON['parse']('1')}</p>; }", true],
 ['Object alias', "export default function P(){ const O = Object; return <p>{O.keys({}).length}</p>; }", true],
 ['Object destructure', "export default function P(){ const { assign } = Object; assign(document.body, {}); return null; }", true],
 ['Object.assign el', "export default function P(){ return <div ref={(el:any) => Object.assign(el, { className: 'x' })} />; }", true],
 ['Object[assign]', "export default function P(){ return <div ref={(el:any) => Object['assign'](el, { className: 'x' })} />; }", true],
 ['Object.assign alias', "export default function P(){ const f = Object.assign; return <div ref={(el:any) => f(el, {})} />; }", true],
 ['createElement script', "export default function P(){ const s = document.createElement('script'); return null; }", true],
 ['createElement atob', "export default function P(){ const s = document.createElement(atob('c2NyaXB0')); return null; }", true],
 ['createElementNS', "export default function P(){ const s = document.createElementNS('http://www.w3.org/2000/svg','svg'); return null; }", true],
 ['import createElement', "import { createElement } from 'react';\nexport default function P(){ return null; }", true],
 ['import createElement as', "import { createElement as h } from 'react';\nexport default function P(){ return null; }", true],
 ['cloneElement', "import { cloneElement } from 'react';\nexport default function P(){ return null; }", true],
 ['React.cloneElement', "import React from 'react';\nexport default function P({c}:{c:any}){ return React.cloneElement(c, {}); }", true],
 ['React[create+Element]', "import React from 'react';\nexport default function P(){ return (React as any)['create'+'Element']('div'); }", true],
 ['Blob', "export default function P(){ const b = new Blob(['<script>']); return null; }", true],
 ['createObjectURL', "export default function P(){ const u = URL.createObjectURL(x as any); return null; }", true],
 ['DOMParser', "export default function P(){ const d = new DOMParser(); return null; }", true],
 ['execCommand', "export default function P(){ document.execCommand('insertHTML', false, '<b>'); return null; }", true],
 ['document.write', "export default function P(){ document.write('x'); return null; }", true],
 ['dsih on div jsonLdHtml', IMP + "export default function P(){ return <div dangerouslySetInnerHTML={{ __html: jsonLdHtml(x) }} />; }", true],
 ['dsih div JSON.stringify', "export default function P(){ return <div dangerouslySetInnerHTML={{ __html: JSON.stringify(location.hash) }} />; }", true],
 ['dsih script ld JSON.stringify', "export default function P(){ return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(x) }} />; }", true],
 ['dsih script dynamic type', IMP + "export default function P({t}:{t:string}){ return <script type={t} dangerouslySetInnerHTML={{ __html: jsonLdHtml(x) }} />; }", true],
 ['dsih script spread', IMP + "export default function P(){ return <script type=\"application/ld+json\" {...{a:1}} dangerouslySetInnerHTML={{ __html: jsonLdHtml(x) }} />; }", true],
 ['html obj var', IMP + "export default function P(){ const h = { __html: jsonLdHtml(x) }; return <div dangerouslySetInnerHTML={h} />; }", true],
 ['spread ident', "export default function P(props:any){ return <div {...props}/>; }", true],
 ['spread call', "export default function P(){ return <div {...get()}/>; }", true],
 ['spread let', "export default function P(){ let p = {a:1}; return <div {...p}/>; }", true],
 ['spread const literal ident', "export default function P(){ const p = {a:1}; return <div {...p}/>; }", true],
 ['spread literal unknown key', "export default function P({k}:{k:string}){ return <div {...{[k]: 1}}/>; }", true],
 ['spread literal dsih', "export default function P(){ return <div {...{dangerouslySetInnerHTML: {__html: 'x'}}}/>; }", true],
 ['spread literal dsih folded', "export default function P(){ return <div {...{['dangerously'+'SetInnerHTML']: 1}}/>; }", true],
 ['spread nested spread ident', "export default function P(p:any){ return <div {...{...p}}/>; }", true],
 ['innerHTML key literal assign', "export default function P(){ return <div ref={(el:any) => Object.assign(el, { innerHTML: 'x' })} />; }", true],
 ['getter key in assign', "export default function P(){ const o = { get innerHTML() { return 'x'; } }; return null; }", true],
 // allowed
 ['ok spread literal', "export default function P(){ return <div {...{ className: 'a', id: 'b' }}/>; }", false],
 ['ok spread literal nested', "export default function P(){ return <div {...{ ...{ className: 'a' }, id: 'b' }}/>; }", false],
 ['ok setAttribute class', "export default function P(){ return <div ref={(el:any) => el && el.setAttribute('data-x', '1')} />; }", false],
 ['ok setAttribute aria', "export default function P(){ return <div ref={(el:any) => el?.setAttribute('aria-label', 'x')} />; }", false],
 ['ok setAttribute folded class', "export default function P(){ return <div ref={(el:any) => el.setAttribute('cl'+'ass', 'x')} />; }", false],
 ['ok location read', "export default function P(){ const h = location.hash; const u = window.location.pathname + window.location.search; return <p>{h}{u}{document.location.href}</p>; }", false],
 ['ok location.reload()', "export default function P(){ return <button onClick={() => location.reload()}>r</button>; }", false],
 ['ok window.location.reload()', "export default function P(){ return <button onClick={() => window.location.reload()}>r</button>; }", false],
 ['ok local location var', "export default function P({ place }:{ place:any }){ const { location } = place; return <p>{location}</p>; }", false],
 ['ok local escape fn', "function escape(s:string){ return s; }\nexport default function P(){ return <p>{escape('a')}</p>; }", false],
 ['ok JSON.stringify', "export default function P(){ return <p>{JSON.stringify({a:1})}</p>; }", false],
 ['ok Object.keys/entries', "export default function P(){ return <p>{Object.keys({a:1}).length}{Object.entries({a:1}).length}</p>; }", false],
 ['ok Object.assign literal', "export default function P({a}:{a:object}){ const o = Object.assign({}, a, {b: 1}); return <p>{Object.keys(o).length}</p>; }", false],
 ['ok ld+json jsonLdHtml', IMP + "export default function P(){ return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: jsonLdHtml({a:1}) }} />; }", false],
 ['ok Object instanceof', "export default function P({v}:{v:unknown}){ return <p>{v instanceof Object ? 1 : 0}</p>; }", false],
 ['ok encodeURIComponent', "export default function P(){ return <a href={`/a?q=${encodeURIComponent('x')}`}>a</a>; }", false],

  ['ld+json с JSON.stringify (без jsonLdHtml)', "export default function P() { return <script type=\"application/ld+json\" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />; }", true],
  ['jsonLdHtml на div', IMP + "export default function P() { return <div dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }} />; }", true],
  ['document.createElement div', "const d = document.createElement('div');", true],
  ['createElement голый', "const i = createElement(Icon, { className: 'w-12' });", true],
  ['React.createElement', "const j = React.createElement(Icon, null);", true],
  ['Object.assign(el, литерал)', "export default function P({ el }: { el: HTMLElement }) { Object.assign(el, { className: 'x' }); return null; }", true],
  ['Object.assign(document.body, o)', "export default function P() { const o = { className: 'x' }; Object.assign(document.body, o); return null; }", true],
  ['тег: const Tag = "script"', "export default function P(){ const Tag: any = 'script'; return <Tag>{'alert(1)'}</Tag>; }", true],
  ['тег: условие с script', "export default function P({u}:{u:boolean}){ const Tag: any = u ? 'div' : 'script'; return <Tag>x</Tag>; }", true],
  ['тег: дефолт параметра iframe', "export default function P({as: Tag = 'iframe'}:{as?: any}){ return <Tag src=\"/a\"/>; }", true],
  ['ok тег: section/div', "export default function P({u}:{u:boolean}){ const Tag: any = u ? 'section' : 'div'; return <Tag>x</Tag>; }", false],
  ['ok typical map/reduce/style', "export default function P({items}:{items:{id:string;n:number;cat:string}[]}){ const g = items.reduce((a, it) => ({...a, [it.cat]: it.n}), {} as Record<string, number>); return <ul style={{margin: 0}}>{items.map((it) => <li key={it.id} className=\"a\" {...{'data-x': 1}}>{it.id}{g[it.cat]}</li>)}</ul>; }", false],
  ['ok локальные escape/location', "export default function P(){ const escape = (s: string) => s.trim(); const location = 'Камчатка'; return <p>{escape(location)}</p>; }", false],
];

describe('PR-4c, круг 4: семейства возможностей закрыты целиком', () => {
  it.each(CASES.filter((c) => c[2]))('отказ: %s', (_label, src) => {
    const v = judgeAgentContent(PAGE, src);
    expect(v.ok, src).toBe(false);
    if (!v.ok) expect(v.reason).not.toMatch(/не разбирается|упал/);
  });

  it.each(CASES.filter((c) => !c[2]))('проходит: %s', (_label, src) => {
    expect(judgeAgentContent(PAGE, src), src).toEqual({ ok: true });
  });

  it('JSX-spread: статический литерал проходит, остальное нет', () => {
    expect(judgeAgentContent(PAGE, "export default function P(){ return <div {...{className: 'a', 'data-x': 1}} />; }").ok).toBe(true);
    expect(judgeAgentContent(PAGE, "export default function P({p}:{p:object}){ return <div {...p} />; }").ok).toBe(false);
  });
});
