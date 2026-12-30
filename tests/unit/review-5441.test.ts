// 【追加 0.5441】109 回目のコード全体レビュー (速さ 3/10、13 巡目) で直した所の試験。採否は docs/changes/5441.md
//   p21ParamList (P21・SFC の引数の並びを分ける) を、0.5431 までの 1 文字ずつ足す書き方と乱数の文字 5 万通りで比べる
import { describe, expect, test } from 'vitest';
import { p21ParamList } from '../../src/cad-engine/sxf/p21-text';

// 0.5431 までの書き方
function oldParamList(s: string, sxfQuoting = false): string[] {
  const result: string[] = [];
  let depth = 0,
    current = '',
    inString = false,
    sxfStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inString && c === '/' && i + 1 < s.length && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      if (end >= 0) {
        i = end + 1;
        continue;
      }
    }
    if (sxfQuoting && c === '\\' && i + 1 < s.length && s[i + 1] === "'") {
      // 【変更 0.2321】\' で始めた文字は、\' の後に空白と「,」か「)」(または終わり) が続くときだけ閉じる (zumen と同じ)。
      //   0.2281 までは中の \' をすべて閉じとみなし、さらに素の ' でも閉じていたので、角度の寸法 \'33°41'24"\' などで
      //   残りの引数がずれた (国交省の見本 D2VP001Z・D0PF002Z)
      if (inString && sxfStr) {
        let j = i + 2;
        while (j < s.length && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) j++;
        if (j < s.length && s[j] !== ',' && s[j] !== ')') {
          current += "\\'";
          i++;
          continue;
        }
      }
      inString = !inString;
      sxfStr = inString;
      current += "'";
      i++;
      continue;
    }
    if (sxfStr && c === "'") {   // 【追加 0.2321】\'…\' の中の素の ' は文字 (分・フィートの印など)
      current += c;
      continue;
    }
    if (c === "'" && i + 1 < s.length && s[i + 1] === "'") {
      current += inString ? "'" : "''";
      i++;
      continue;
    }
    if (c === "'" && !inString) {
      inString = true;
      current += c;
    } else if (c === "'" && inString) {
      inString = false;
      current += c;
    } else if (inString) {
      current += c;
    } else if (c === '(') {
      depth++;
      current += c;
    } else if (c === ')') {
      depth--;
      if (depth < 0) break;
      current += c;
    } else if (c === ',' && depth === 0) {
      result.push(current.trim());
      current = '';
    } else {
      current += c;
    }
  }
  if (current.trim() !== '') result.push(current.trim());
  return result;
}

const PIECES = ["'", "''", "\\'", '\\', '(', ')', ',', ',,', ' ', '/*', '*/', '/* c, ( */', 'a', '12.5', '#3', '$', '*', '\t', '\n', "\\'33°41'24\"\\'", '日本語', ' ,', ') ,'];
let seed = 5;
const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
describe('0.5441 R1 p21ParamList を区間の切り出しで', () => {
  test('乱数の文字 50,000 通りで 0.5431 までと同じ (SXF の囲みあり・なし)', () => {
    for (let n = 0; n < 50000; n++) {
      let s = '';
      for (let k = rnd(14); k > 0; k--) s += PIECES[rnd(PIECES.length)];
      const q = rnd(2) === 1;
      expect(p21ParamList(s, q)).toEqual(oldParamList(s, q));
    }
  });
  test('ふつうの引数', () => {
    expect(p21ParamList("'1','2',(3,4),'a''b',/* x */ 5", true)).toEqual(["'1'", "'2'", '(3,4)', "'a'b'", '5']);
  });
});
