// @vitest-environment happy-dom
// 【追加 0.5321】103 回目のコード全体レビュー (速さ 1/2、12 巡目) で直した所の試験。採否は docs/changes/5321.md
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { OfficeThumb } from '../../src/app/shell/thumbnails';
// 【変更 0.10972】AP202 の読みは Rust (sxf_ap202/doc.rs) に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';
import { OFFICE_THUMB_XML_BYTES } from '../../src/common/limits';
import { buildZip } from '../fixtures/zip-make.mjs';

const B = (s: string) => new TextEncoder().encode(s);
const ods = (content: string) => buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.spreadsheet'), method: 0 },
  { name: 'content.xml', data: B(content) }]);

describe('R1 本文の XML が大きな OpenDocument は縮小画像を作らない', () => {
  test('sniff が content.xml の展開した大きさを返す', async () => {
    const body = '<?xml version="1.0"?><x>' + 'a'.repeat(5000) + '</x>';
    const z = ods(body); const sn: any = await OfficeCore.sniff(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
    expect(sn.odf).toBe('ods');
    expect(sn.odfContent).toBe(B(body).length);
  });
  test('上限を超えるものだけ省く (ZIP は content.xml、.fods はファイルの大きさ)', () => {
    const f = (name: string, size: number) => ({ name, size }) as File;
    expect(OfficeThumb.bigOdf(f('a.ods', 1000), { zip: true, odf: 'ods', odfContent: OFFICE_THUMB_XML_BYTES + 1 })).toBe(true);
    expect(OfficeThumb.bigOdf(f('a.odt', 1000), { zip: true, odf: 'odt', odfContent: OFFICE_THUMB_XML_BYTES })).toBe(false);
    expect(OfficeThumb.bigOdf(f('a.fods', OFFICE_THUMB_XML_BYTES + 1), { zip: false })).toBe(true);
    expect(OfficeThumb.bigOdf(f('a.fods', OFFICE_THUMB_XML_BYTES), { zip: false })).toBe(false);
    expect(OfficeThumb.bigOdf(f('a.xlsx', OFFICE_THUMB_XML_BYTES * 4), { zip: true })).toBe(false);   // OOXML は今までどおり (ライブラリの上限で決める)
    expect(OfficeThumb.bigOdf(f('a.rtf', OFFICE_THUMB_XML_BYTES * 4), { zip: false })).toBe(false);
  });
});

describe('R2 P21 の参照が前に書いてあれば並べ直さない (結果は 0.5301 の深さ優先と同じ)', () => {
  // 0.5301 の並べ直し (深さ優先の帰りがけ順) をそのまま写したもの
  const ref = (map: Map<number, any>) => {
    const refsOf = (inst: any) => { const out: number[] = []; for (const p of inst.params) { const t = p.replace(/'(?:[^']|'')*'/g, ''); for (const m of t.matchAll(/#(\d+)/g)) out.push(Number(m[1])); } return out; };
    const order: any[] = []; const state = new Map<number, number>();
    for (const root of map.values()) {
      if (state.has(root.id)) continue;
      const stack = [{ inst: root, refs: refsOf(root), i: 0 }]; state.set(root.id, 1);
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.i < top.refs.length) { const id = top.refs[top.i++]; const next = map.get(id); if (next && !state.has(id)) { state.set(id, 1); stack.push({ inst: next, refs: refsOf(next), i: 0 }); } }
        else { stack.pop(); state.set(top.inst.id, 2); order.push(top.inst); }
      }
    }
    return order.map(x => x.id);
  };
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  test('乱数の参照 3,000 通り (前だけ・後ろも・自分・輪・文字の中の #)', () => {
    for (let k = 0; k < 3000; k++) {
      const n = 1 + rnd(12), mode = rnd(4);
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      if (mode === 3) ids.sort(() => rnd(3) - 1);
      const rows: [number, any][] = ids.map((id, i) => {
        const ps: string[] = [];
        for (let j = rnd(3); j > 0; j--) {
          const back = mode === 0 || rnd(4) > 0;
          const to = back ? (i > 0 ? ids[rnd(i)] : id) : 1 + rnd(n + 2);
          ps.push(rnd(5) === 0 ? "'#" + to + "'" : rnd(3) === 0 ? '(#' + to + ',#' + (1 + rnd(n)) + ')' : '#' + to);
        }
        return [id, { id, name: 'X', params: ps }];
      });
      const a = new Map(rows), b = new Map(rows);
      P21Ap202Parser.referencedFirst(a);
      expect([...a.keys()]).toEqual(ref(b));
    }
  });
});
