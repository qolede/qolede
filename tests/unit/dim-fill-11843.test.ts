// 【追加 0.11221】寸法のブロックに寸法の文字を入れる所 (post-process.ts の fillDimensionBlockText) の測った値の字と文字の高さの見積りを
//   rust/kernels の cad_dim.rs (cad_dim_fill・cad_dim_text_h) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/post-process-ts.ts) と
//   乱数の寸法とブロックで、できたブロックが同じか比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { DocumentPostProcessor as Ref } from './ref/post-process-ts';
import { CadBlock, CadColor, CadDimension, CadLine, CadMtext, CadPoint, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';
import type { CadBlocks } from '../../src/cad-engine/common/post-process';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11843) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const P = EntityProperties.of('1', '0', CadColor.byIndex(1), '', 0);
const DIMT = ['', '<>', ' ', '  ', 'L=<>', '<><>', '<', '>', '<>mm', '(<>)', '固定 12', '\\P<>', '<\u3000>'];
// 整数・小数 4 桁の丸め (真ん中・9 の繰り上げ)・大きい数・0・非数
const COORD = [0, 1, 3, 4, 0.5, 0.03125, 0.00005, 0.00015, 1e-5, 0.99999, 9.99995, 12.34565, 1e20, 1e21, 3e21, 1e300, Infinity, -Infinity, NaN, -0, 2 ** 53, 0.1, 0.2, 1 / 3];
const num = () => (rnd() % 4 === 0 ? pick(COORD) : rnd() % 3 === 0 ? (rnd() % 2000) / 8 - 100 : (rnd() / 2 ** 24) * 200 - 100);
const pt = () => new Point2D(num(), num());

function scene() {
  const blocks: CadBlocks = {};
  const ents: CadEntity[] = [];
  const nb = 1 + rnd() % 4;
  for (let b = 0; b < nb; b++) {
    const list: CadEntity[] = [];
    const m = rnd() % 8;
    for (let i = 0; i < m; i++) {
      const r = rnd() % 6;
      if (r < 2) list.push(new CadPoint(pt(), P));
      else if (r === 2 && rnd() % 2) list.push(new CadMtext(pt(), pick([0, -1, 2.5, NaN, 0.1, 1e300]), pick(['', '', 'x', '100']), 0, 0, 5, '', P));
      else if (r === 3 && rnd() % 3 === 0) list.push(new CadText(pt(), 2.5, pick(['', ' ', 'a', '\u3000']), 0, 1, '', 0, 0, null, P));
      else list.push(new CadLine(pt(), pt(), P));
    }
    blocks['*D' + b] = new CadBlock('*D' + b, new Point2D(0, 0), list);
  }
  const nd = rnd() % 5;
  for (let i = 0; i < nd; i++) {
    const name = rnd() % 8 === 0 ? pick(['nope', 'constructor', '__proto__']) : '*D' + (rnd() % nb);
    ents.push(new CadDimension(name, pt(), rnd() % 4 === 0 ? null : pt(), pt(), pt(), 0, pick(DIMT), 0, 0, P));
    if (rnd() % 5 === 0) ents.push(new CadLine(pt(), pt(), P));
  }
  return { ents, blocks };
}
const show = (bl: CadBlocks) => Object.keys(bl).sort().map(k => k + ':' + bl[k].entities().map(e =>
  e instanceof CadMtext ? `M(${e.h},${JSON.stringify(e.text())},${e.pos.x},${e.pos.y})` : e.constructor.name).join(' ')).join('\n');

describe('寸法のブロックに入れる文 (0.11221)', () => {
  test('乱数の寸法とブロックで前の TypeScript と同じブロックになる', () => {
    let diff = 0, first = '', filled = 0, added = 0;
    for (let i = 0; i < N; i++) {
      const { ents, blocks } = scene();
      const a: CadBlocks = { ...blocks }, b: CadBlocks = { ...blocks };
      DocumentPostProcessor.fillDimensionBlockText(ents, a);
      Ref.fillDimensionBlockText(ents, b);
      const A = show(a), B = show(b), O = show(blocks);
      if (B !== O) { if (B.split('M(').length > O.split('M(').length) added++; else filled++; }
      if (A !== B) { diff++; if (!first) first = `#${i}\n${A}\n---\n${B}`; }
    }
    expect(first).toBe('');
    expect(diff).toBe(0);
    expect(filled).toBeGreaterThan(N / 50);   // 空の MTEXT に入れる場合も
    expect(added).toBeGreaterThan(N / 50);    // MTEXT を足す場合も十分に試した
  });
});
