// 0.5441 速さのレビュー 13 巡目 3 回目: P21 の文の終わり (引用符の外の ;) を indexOf で探す p21StatementEnd が、1 字ずつ ' で内外を切り替える前の書き方と同じ位置を返すか
import { describe, expect, test } from 'vitest';
import { p21StatementEnd } from '../../src/cad-engine/p21-text';

/** 0.5431 までの書き方 (sxf-p21.ts の parseAp202Instances) */
function oldEnd(s: string, from: number): number {
  let i = from, inQ = false;
  while (i < s.length) {
    const ch = s.charCodeAt(i);
    if (ch === 39) inQ = !inQ;
    else if (ch === 59 && !inQ) break;
    i++;
  }
  return i;
}
/** 0.5431 までの書き方 (sxf-p21.ts の parseInstances。'' を飛ばす) */
function oldEnd2(s: string, from: number): number {
  let i = from, inStr = false;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'") { if (inStr && s[i + 1] === "'") { i += 2; continue; } inStr = !inStr; }
    else if (!inStr && ch === ';') break;
    i++;
  }
  return i;
}

describe('review-5441 p21StatementEnd', () => {
  test('乱数の文字 5 万通りで前の 2 つの書き方と同じ', () => {
    let seed = 5441;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000;
    const P = ["'", "''", ';', 'a', '#12=X(', ')', ',', ' ', "'a;b'", '(1,2)', '\n'];
    for (let k = 0; k < 50000; k++) {
      let s = '';
      const m = Math.floor(rnd() * 20);
      for (let j = 0; j < m; j++) s += P[Math.floor(rnd() * P.length)];
      const from = Math.floor(rnd() * (s.length + 1));
      const e = oldEnd(s, from);
      expect(p21StatementEnd(s, from)).toBe(e);
      expect(oldEnd2(s, from)).toBe(e);
    }
  });
  test('決まった例', () => {
    const s = "#1=A('x;y',(1,2));#2=B('',3);";
    expect(p21StatementEnd(s, 0)).toBe(s.indexOf(');#2') + 1);
    expect(p21StatementEnd("#1=A('閉じない;", 0)).toBe(11);
    expect(p21StatementEnd('#1=A(1)', 0)).toBe(7);
  });
});
