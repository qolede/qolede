// @vitest-environment happy-dom
// 【追加 0.10987】Visio のテーマ (theme1.xml) の読み (rust/kernels の vsdx_doc.rs の vsdx_part の 4) が、0.10986 の TypeScript
// (tests/unit/ref/visio-10987/theme.ts の readTheme) と同じ物を作るかを比べる。乱数のテーマ (色の 4 つの書き方・tint と shade・val の無いもの・
// 変化の色・塗りと線の型・varStyle の番号・入れ子と順・名前空間の接頭辞) を KERNELS_FUZZ 個 (既定 1500、種 KERNELS_SEED)。
// 見本 (KERNELS_VSDX = .vsdx の置き場、; 区切り) があれば、その中のテーマも比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { openZip } from '../../src/office-core/common/prelude';
import { readTheme } from '../../src/office-core/visio/theme';
import * as Ref from './ref/visio-10987/theme';

// happy-dom の補い (visio-3502.test.ts と同じ): getElementsByTagNameNS('*', 名前) が 0 件を返すので、ブラウザと同じく文書の順に引く
{
  const orig = Element.prototype.getElementsByTagNameNS;
  const byLocal = function (this: Document | Element, ns: string | null, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    return Array.from(this.getElementsByTagName('*')).filter(e => e.localName === name || name === '*') as unknown as HTMLCollectionOf<Element>;
  };
  for (const P of [Element, Document, XMLDocument]) P.prototype.getElementsByTagNameNS = byLocal as any;
}

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10987) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
function fp(v: unknown): string {
  // 【変更】テーマから足して読む物 (前の版に無い) は比べない
  return JSON.stringify(v, (k, x) => ['connLines', 'lineEx', 'connLineEx', 'fontStyles', 'connFontStyles', 'fillPatterns', 'fillGrads', 'alpha', 'cap', 'font'].includes(k) ? undefined : typeof x === 'number' ? (Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x)) : x);
}
const run = (f: (d: Document | null) => unknown, d: Document | null) => { try { return fp(f(d)); } catch (e) { return 'E:' + (e as Error).message; } };
const P = () => pick(['a:', '', 'x:']);
function clr(): string {
  const p = P();
  const mods = Array.from({ length: rnd(3) }, () => `<${P()}${pick(['tint', 'shade', 'lumMod', 'alpha'])}${rnd(5) ? ` val="${pick(['50000', '0', '-0', '1e10', 'x', '', ' 75000 ', '100000'])}"` : ''}/>`).join('');
  switch (rnd(6)) {
    case 0: return `<${p}srgbClr${rnd(6) ? ` val="${pick(['ff0000', '00FF00', '', 'ßabc', 'q'])}"` : ''}>${mods}</${p}srgbClr>`;
    case 1: return `<${p}sysClr val="windowText"${rnd(4) ? ` lastClr="${pick(['000000', 'fefefe', ''])}"` : ''}>${mods}</${p}sysClr>`;
    case 2: return `<${p}schemeClr val="${pick(['accent1', 'phClr', 'tx1', 'bg2', 'dk2', 'hlink', 'nope', '', 'lt1'])}">${mods}</${p}schemeClr>`;
    case 3: return `<${p}prstClr val="red"/>`;
    case 4: return '<other/>';
    default: return '';
  }
}
function theme(): string {
  const a = 'a:';
  let cs = `<${a}clrScheme name="c">`;
  for (const n of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) if (rnd(5)) cs += `<${a}${n}>${clr()}</${a}${n}>`;
  if (rnd(2)) cs += `<${a}extLst><vt:bkgnd>${clr()}</vt:bkgnd></${a}extLst>`;
  for (let i = rnd(3); i > 0; i--) {
    cs += '<vt:variationClrScheme>';
    for (let k = 1; k <= 8; k++) if (rnd(4)) cs += `<vt:varColor${k}>${clr()}</vt:varColor${k}>`;
    cs += '</vt:variationClrScheme>';
  }
  cs += `</${a}clrScheme>`;
  let fs = `<${a}fillStyleLst>`;
  for (let i = rnd(5); i > 0; i--) fs += pick([`<${a}solidFill>${clr()}</${a}solidFill>`, `<${a}gradFill><${a}gsLst><${a}gs pos="0">${clr()}</${a}gs><${a}gs pos="1">${clr()}</${a}gs></${a}gsLst></${a}gradFill>`, `<${a}noFill/>`, `<${a}gradFill/>`]);
  fs += `</${a}fillStyleLst>`;
  let ls = `<${a}lnStyleLst>`;
  for (let i = rnd(4); i > 0; i--) ls += `<${a}ln${rnd(4) ? ` w="${pick(['9525', '0', '12700', 'x', '-0', '1e400'])}"` : ''}>${rnd(3) ? `<${a}solidFill>${clr()}</${a}solidFill>` : ''}${rnd(5) === 0 ? `<${a}ln w="1"/>` : ''}</${a}ln>`;
  ls += `</${a}lnStyleLst>`;
  let vs = '';
  for (let i = rnd(3); i > 0; i--) {
    vs += '<vt:variationStyleScheme>';
    for (let k = rnd(5); k > 0; k--) vs += `<vt:varStyle${rnd(4) ? ` fillIdx="${pick(['1', '2', '0', 'x', '-0'])}"` : ''}${rnd(4) ? ` lineIdx="${pick(['1', '3', ''])}"` : ''}/>`;
    vs += '</vt:variationStyleScheme>';
  }
  const parts = [`<${a}themeElements>${rnd(10) ? cs : ''}<${a}fontScheme/>${rnd(8) ? `<${a}fmtScheme>${rnd(6) ? fs : ''}${rnd(6) ? ls : ''}</${a}fmtScheme>` : ''}</${a}themeElements>`, `<${a}extLst>${vs}</${a}extLst>`];
  if (rnd(10) === 0) return `<${a}clrScheme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:vt="v">${cs.slice(cs.indexOf('>') + 1)}`;
  return `<${a}theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:vt="http://schemas.microsoft.com/office/visio/2012/theme">${parts.join('')}</${a}theme>`;
}

describe('Visio のテーマの読み: 部品と 0.10986 の TS', () => {
  test('乱数のテーマ', () => {
    expect(run(readTheme, null)).toBe(run(Ref.readTheme, null));
    let some = 0;
    for (let i = 0; i < N; i++) {
      const d = new DOMParser().parseFromString(theme(), 'application/xml');
      const a = run(readTheme, d), r = run(Ref.readTheme, d);
      expect(a, `#${i}`).toBe(r);
      if (a !== 'null') some++;
    }
    console.log('乱数', N, '読めた', some);
  });
  test('見本のテーマ', async () => {
    const dirs = (process.env.KERNELS_VSDX || '').split(';').filter(Boolean);
    let n = 0;
    for (const dir of dirs) for (const f of fs.readdirSync(dir).filter(x => /\.vs[dst]x$/i.test(x))) {
      const b = fs.readFileSync(path.join(dir, f));
      const z = await openZip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).catch(() => null);
      if (!z) continue;
      for (const nm of z.names().filter(x => /theme\/theme\d*\.xml$/i.test(x))) {
        const d = await z.xml(nm).catch(() => null);
        expect(run(readTheme, d), f + ' ' + nm).toBe(run(Ref.readTheme, d));
        n++;
      }
    }
    console.log('見本のテーマ', n);
  });
});
