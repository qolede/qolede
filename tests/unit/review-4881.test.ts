// @vitest-environment happy-dom
// 【追加 0.4881】84 回目のコード全体レビュー (速さ 2/2) の試験。
// 本文で探す (findAll) を塊ごとに直して、max 件で止めるようにした。前の書き方 (本文の全体を直して位置の表を作る) の写しと、
// 塊の境をまたぐ当たり・字数の変わる文字 (㍿・半角カナの濁点・サロゲートの組)・空白・大文字を含む長い本文で同じ結果かを比べる
import { describe, expect, test } from 'vitest';
import { findAll, findAllSteps, normText, normWithMap } from '../../src/common/delivery/fulltext';

// 0.4861 までの findAll (normWithMap で全体を直す) の写し
function oldFindAll(text: string, query: string, max = 1000): [number, number][] {
  const q = String(query || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  if (!q) return [];
  if (!normText(text).includes(q)) return [];
  const { s, map, end } = normWithMap(text);
  const out: [number, number][] = [];
  let at = s.indexOf(q);
  while (at >= 0 && out.length < max) { out.push([map[at], end[at + q.length - 1] - map[at]]); at = s.indexOf(q, at + q.length); }
  return out;
}
// 1 文字ずつ直す、いちばん素直な書き方 (normWithMap そのものの確かめ)
function plainNorm(text: string) {
  let s = '';
  const map: number[] = [], end: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let ch = text[i];
    const c = ch.charCodeAt(0);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length) ch += text[i + 1];
    while (i + ch.length < text.length && /[ﾞﾟ゙゚]/.test(text[i + ch.length])) ch += text[i + ch.length];
    const n = ch.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    for (let k = 0; k < n.length; k++) { s += n[k]; map.push(i); end.push(i + ch.length); }
    i += ch.length - 1;
  }
  return { s, map, end };
}
const PIECES = ['a', 'B', ' ', '\n', 'ab', 'ｶﾞ', 'ｶ', 'ﾞ', 'か', '゙', 'ガ', '㍿', '株式会社', '日本', '語', '𠮷', 'ＡＢ', '１２', '12', '。', '　', 'ー', 'ｰ', 'x'];
function rnd(seed: number) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
function text(len: number, seed: number) {
  const r = rnd(seed);
  let s = '';
  while (s.length < len) s += PIECES[Math.floor(r() * PIECES.length)];
  return s;
}

describe('findAll は前の書き方と同じ結果', () => {
  const qs = ['ab', 'aba', 'がか', 'ガ', '株式', '会社日', '𠮷a', 'ab12', '12', 'x a', 'ー', '日本語', 'ﾞ', '。', 'abababab'];
  test('長い本文 (塊の境をまたぐ) を 6 通り', () => {
    for (let k = 0; k < 6; k++) {
      const t = text(140_000 + k * 997, 4881 + k);
      for (const q of qs) for (const max of [3, 1_000_000]) expect(findAll(t, q, max)).toEqual(oldFindAll(t, q, max));
    }
  }, 60_000);
  test('短い本文・空・当たりなし', () => {
    for (let k = 0; k < 200; k++) {
      const t = text(k * 13, 100 + k);
      for (const q of qs) expect(findAll(t, q, 50)).toEqual(oldFindAll(t, q, 50));
    }
    expect(findAll('', 'a')).toEqual([]);
    expect(findAll('abc', '  ')).toEqual([]);
    expect(findAll('x'.repeat(200_000), 'y')).toEqual([]);
  });
  test('境のちょうど前後に当たりがある', () => {
    for (const at of [65534, 65535, 65536, 65537, 131071, 131072]) {
      const t = 'x'.repeat(at - 2) + 'ABCD' + 'x'.repeat(70_000);
      expect(findAll(t, 'abcd')).toEqual([[at - 2, 4]]);
      expect(findAll(t, 'xab')).toEqual(oldFindAll(t, 'xab'));
    }
  });
  test('normWithMap は 1 文字ずつ直す書き方と同じ (ひらがな・カタカナ・漢字の近道を含む)', () => {
    for (let k = 0; k < 30; k++) {
      const t = text(5000, 900 + k) + 'ぁゖァヺーゝゞヽヾ゛゜㐀一龥豈';
      expect(normWithMap(t)).toEqual(plainNorm(t));
      expect(normText(t)).toBe(plainNorm(t).s);
    }
  });
});

describe('findAllSteps', () => {
  test('長い本文は塊ごとに止まり、最後に同じ結果を返す', () => {
    const t = text(300_000, 7);
    const it = findAllSteps(t, 'ab', 1_000_000);
    let steps = 0, r = it.next();
    while (!r.done) { steps++; r = it.next(); }
    expect(steps).toBeGreaterThanOrEqual(3);
    expect(r.value).toEqual(oldFindAll(t, 'ab', 1_000_000));
  });
  test('max 件見つけたら、残りを読まずに終わる', () => {
    const t = 'ab'.repeat(1_000_000);
    const it = findAllSteps(t, 'ab', 10);
    const r = it.next();
    expect(r.done).toBe(true);
    expect(r.value).toHaveLength(10);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 仮想化した表で、重なる行を残して足りない行だけを作る (sheet-view の _shiftRange)。何度動かしても、その位置で作り直したときと同じ行になる
import { SheetView } from '../../src/office-core/common/sheet-view';
import { defaultXf } from '../../src/office-core/ooxml/xlsx';
const wb: any = { format: 'csv', date1904: false, sheets: [], active: 0, xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 } };
function sheet(rows: number, cols: number, freeze: any = null, merges: any[] = []) {
  const m = new Map();
  for (let r = 1; r <= rows; r++) {
    const cells = new Map();
    for (let c = 1; c <= cols; c++) cells.set(c, { v: String(r * 100 + c), t: 's', s: 0 });
    m.set(r, { cells, ht: r % 7 === 0 ? 30 : null, hidden: r % 11 === 0, s: null });
  }
  return { rows: m, cols: [], merges, links: new Map(), drawings: [], freeze, showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false };
}
async function view(rows: number, cols: number, freeze: any = null, merges: any[] = []) {
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  const v: any = new SheetView(wb, sheet(rows, cols, freeze, merges) as any, scroller);
  scroller.appendChild(await v.build());
  let y = 0;
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 700, height: 700, left: 0, right: 1000, width: 1000, x: 0, y: 0, toJSON() {} }) as DOMRect;
  v.wrap.getBoundingClientRect = () => ({ top: -y, bottom: v.totalH - y, height: v.totalH, left: 0, right: v.totalW, width: v.totalW, x: 0, y: -y, toJSON() {} }) as DOMRect;
  return { v, at: (yy: number, force = false) => { y = yy; v._window(force); } };
}
describe('仮想化した表の行の付け替え', () => {
  for (const [name, freeze] of [['固定なし', null], ['先頭 2 行を固定', { r: 2, c: 0 }]] as const) {
    test(name + ': 少しずつ・行き来して動かしても、その位置で作り直した表と同じ', async () => {
      const a = await view(12000, 40, freeze), b = await view(12000, 40, freeze);
      const r = rnd(48810);
      let y = 0, shifted = 0;
      a.at(0); b.at(0);
      for (let k = 0; k < 24; k++) {
        y = Math.max(0, Math.min(a.v.totalH - 700, y + Math.round((r() - 0.4) * 4000)));
        const before = a.v.win.a;
        a.at(y);
        if (a.v.win.a !== before) shifted++;
        // 同じ範囲を、前の範囲を忘れて作り直させる
        b.v.win = null;
        b.v.clipAt = new Map();
        b.v._renderRange(a.v.win.f, a.v.win.a, a.v.win.b);
        expect(a.v.tbody.innerHTML).toBe(b.v.tbody.innerHTML);
      }
      expect(shifted).toBeGreaterThan(5);
    }, 180_000);
  }
  test('結合のある表は今までどおり作り直す (付け替えない)', async () => {
    const { v, at } = await view(30000, 40, null, [{ r1: 5000, c1: 1, r2: 5003, c2: 2 }]);
    const spy = (v._shiftRange = ((orig: any) => { const f = (...x: any[]) => { (f as any).n++; return orig.apply(v, x); }; (f as any).n = 0; return f; })(v._shiftRange));
    at(0); at(2000); at(4000);
    expect((spy as any).n).toBe(0);
  });
});
