// @vitest-environment happy-dom
// 【追加 0.5831】速さのレビュー 15 巡目の 2 回目 (132 回目)
//   R1 納品の比べ合わせで、中身を比べる組を先に読み始めておく (COMPARE_AHEAD 組まで)。結果の並びは前から 1 組ずつのときと同じ
//   R2 管理ファイルの項目の道筋 (xmlLeaves) を、子を配列に写さず・数えなくてよい所で数えずに作る
import { afterEach, describe, expect, test } from 'vitest';
import { DeliveryCompare } from '../../src/app/delivery/delivery-compare';
import { SpecCheck } from '../../src/app/delivery/spec-check-view';
import { COMPARE_AHEAD } from '../../src/common/limits';
import { xmlLeaves } from '../../src/common/delivery-diff';

afterEach(() => { DeliveryCompare.hide(); DeliveryCompare.el = null; SpecCheck.scanned = []; document.body.innerHTML = ''; });

// 読みを数える File (同時に読んでいる数の最大を記録する)。bad は読めない
let live = 0, peak = 0;
function f(p: string, body: string, bad = false) {
  const file = Object.assign(new File([body], p.split('/').pop()!), { customPath: p });
  const slice = file.slice.bind(file);
  (file as any).slice = (a?: number, b?: number) => {
    const s = slice(a, b);
    (s as any).arrayBuffer = async () => {
      live++; peak = Math.max(peak, live);
      await new Promise(r => setTimeout(r, 2));
      live--;
      if (bad) throw new Error('読めない');
      return new TextEncoder().encode(body.slice(a, b)).buffer;
    };
    return s;
  };
  return file;
}

describe('R1 中身の比べを先に読み始める', () => {
  test('違う組だけが、前からの並びのまま出る・読めない組は違うものとして出る・先読みは COMPARE_AHEAD 組まで', async () => {
    const mine = [f('A/INDEX_C.XML', 'i')], other = [f('B/INDEX_C.XML', 'i')];
    const want: string[] = [];
    for (let i = 0; i < 40; i++) {
      const name = 'PHOTO/PIC/P' + String(i).padStart(7, '0') + '.TXT';
      const diff = i % 7 === 3, bad = i === 11;
      mine.push(f('A/' + name, 'abcd' + i, bad));
      other.push(f('B/' + name, diff ? 'abce' + i : 'abcd' + i));
      if (diff || bad) want.push(name);
    }
    SpecCheck.scanned = mine as any;
    DeliveryCompare.show('B');
    live = 0; peak = 0;
    const g = ++DeliveryCompare.gen;
    await DeliveryCompare.run(other as any, g);
    expect(DeliveryCompare.rows.filter(r => r.kind === '中身が違う').map(r => r.path.replace(/^A\//, ''))).toEqual(want);
    expect(peak).toBeGreaterThan(4);                       // 1 組ずつなら 3 (こちらと相手と、違う組の詳しい読み) まで
    expect(peak).toBeLessThanOrEqual(2 * COMPARE_AHEAD + 2);   // 違う組の詳しい読み (+2) と重なることがある
  });
  test('途中で閉じたら、先に読み始めた組があってもそこで終える (知らせの漏れが無い)', async () => {
    const mine = [f('A/INDEX_C.XML', 'i')], other = [f('B/INDEX_C.XML', 'i')];
    for (let i = 0; i < 20; i++) { mine.push(f('A/D/' + i + '.TXT', 'x' + i)); other.push(f('B/D/' + i + '.TXT', 'x' + i)); }
    SpecCheck.scanned = mine as any;
    DeliveryCompare.show('B');
    const g = ++DeliveryCompare.gen;
    const p = DeliveryCompare.run(other as any, g);
    DeliveryCompare.hide();
    await expect(p).resolves.toBeUndefined();
  });
});

// 0.5821 までの xmlLeaves の道筋の作り方
function oldLeaves(text: string, allIdx: boolean) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const out = new Map<string, string>();
  const walk = (el: Element, path: string) => {
    const kids = Array.from(el.children);
    if (!kids.length) { out.set(path, (el.textContent || '').trim()); return; }
    const seen = new Map<string, number>(), total = new Map<string, number>();
    for (const c of kids) { const n = c.localName || c.nodeName; total.set(n, (total.get(n) || 0) + 1); }
    for (const c of kids) { const n = c.localName || c.nodeName; const i = (seen.get(n) || 0) + 1; seen.set(n, i); walk(c, path + '/' + n + (allIdx || (total.get(n) || 0) > 1 ? '[' + i + ']' : '')); }
  };
  walk(doc.documentElement, doc.documentElement.localName || doc.documentElement.nodeName);
  return out;
}
describe('R2 管理ファイルの項目の道筋 (xmlLeaves)', () => {
  test('乱数で作った XML で 0.5821 までと同じ道筋・値', () => {
    let seed = 11;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
    const names = ['写真情報', 'シリアル番号', '工種', 'a', 'x:b'];
    const el = (d: number): string => {
      const n = names[rnd(names.length)];
      if (d > 3 || rnd(3) === 0) return '<' + n + (n.startsWith('x:') ? ' xmlns:x="u"' : '') + '> 値' + rnd(100) + ' </' + n + '>';
      let s = '';
      for (let k = rnd(4) + 1; k > 0; k--) s += el(d + 1);
      return '<' + n + (n.startsWith('x:') ? ' xmlns:x="u"' : '') + '>' + s + '<!-- c --></' + n + '>';
    };
    for (let t = 0; t < 200; t++) {
      const xml = '<?xml version="1.0"?><root>' + el(0) + el(0) + '</root>';
      for (const all of [false, true]) expect([...xmlLeaves(xml, all)!], xml).toEqual([...oldLeaves(xml, all)]);
    }
  });
});
