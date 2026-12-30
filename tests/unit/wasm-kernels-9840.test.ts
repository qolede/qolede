// @vitest-environment happy-dom
// 【追加 0.9840】Word 2003 の XML 文書を docx の部品に組み直す所 (src/office-core/wordml.ts) を rust/kernels/src/wordml.rs にした。
// wordMlParts の部品 (名前・型・中身) が 0.9839 の TypeScript (tests/unit/ref/wordml-ts.ts に凍結) と同じになるかを、作った文書
// (名前空間と接頭辞・名前の直し・箇条書き・画像・リンク・脚注・ヘッダーとフッター・変更履歴・文書のプロパティ・入れ子) で比べる。
// happy-dom の DOMParser は CDATA を読めないので入れない (CDATA 入りと壊したものは Chromium で比べた)。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { wordMlParts } from '../../src/office-core/ooxml/wordml';
import { OfficeError } from '../../src/office-core/common/prelude';
import * as Ref from './ref/wordml-ts';
import { book } from './wordml-gen';

const N = Number(process.env.KERNELS_FUZZ || 1500);
type Reader = (t: string) => { name: string; type: string; data: Uint8Array }[];
function run(read: Reader, text: string) {
  try {
    return read(text).map(p => ({ name: p.name, type: p.type, data: /^image\/|octet/.test(p.type) ? Array.from(p.data).join(',') : new TextDecoder().decode(p.data) }));
  } catch (e) {
    return { err: e instanceof OfficeError ? 'OfficeError:' + e.message : (e as Error).name };
  }
}

describe('0.9840 Word 2003 の XML を rust/kernels で docx の部品に', () => {
  test('作った文書で前の TS と同じ', () => {
    const rnd = { seed: 9840 };
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const text = book(rnd, false);
      const a = run(Ref.wordMlParts as Reader, text), b = run(wordMlParts as Reader, text);
      try { expect(b).toEqual(a); } catch (e) { if (++fails <= 1) { console.log(text); throw e; } }
    }
    expect(fails).toBe(0);
  }, 600000);

  test('深い入れ子・根の違い・壊れた XML', () => {
    const W = 'xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"';
    const deep = (n: number) => `<w:wordDocument ${W}><w:body>${'<w:p>'.repeat(n)}<w:r><w:t>x</w:t></w:r>${'</w:p>'.repeat(n)}</w:body></w:wordDocument>`;
    expect(run(wordMlParts as Reader, deep(300))).toEqual(run(Ref.wordMlParts as Reader, deep(300)));
    const big = run(wordMlParts as Reader, deep(100000)) as { name: string; data: string }[];   // 前の TS は再帰が深すぎて止まる
    expect(big[0].data.length).toBeGreaterThan(1000000);
    expect(run(wordMlParts as Reader, '<w:document xmlns:w="x"/>')).toEqual({ err: 'OfficeError:Word 2003 の XML 文書として読めませんでした。' });
    expect(run(wordMlParts as Reader, 'abc')).toEqual({ err: 'OfficeError:Word 2003 XML を読めませんでした (XML として壊れています)。' });
    // 画像の base64 が壊れていれば前と同じく例外 (base64 でない字は先に除く)
    const bad = `<w:wordDocument ${W}><w:body><w:binData w:name="a.png">QUJD!R</w:binData></w:body></w:wordDocument>`;
    expect((run(wordMlParts as Reader, bad) as { err: string }).err).toBe((run(Ref.wordMlParts as Reader, bad) as { err: string }).err);
    const rnd = { seed: 77 };
    for (let i = 0; i < 300; i++) {
      const t = book(rnd, false), p = Math.floor(t.length * ((i * 7919) % 1000) / 1000);
      const r = run(wordMlParts as Reader, t.slice(0, p) + '<' + t.slice(p + 1));
      if ('err' in (r as object)) expect((r as { err: string }).err).toMatch(/^OfficeError:|SyntaxError|InvalidCharacterError/);
    }
  }, 120000);
});
