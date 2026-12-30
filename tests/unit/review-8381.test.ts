// 【追加 0.8381】速さのレビュー 16 巡目の 8 回目の試験。
//   R1 DxfReader.findCodePage を、名前を先に探して前後の形を確かめる形に (見つかるものは前の正規表現と同じ)
//   R2 置換文字の無い DXF は Shift_JIS で読み直さない (文字コードの決め方は前と同じ)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { takeResult, withKernels } from '../../src/common/wasm/kernels';
// 【変更 0.10051】findCodePage は rust/kernels (dxf_enc.rs の find_code_page) に移した。試験用の dxf_code_page で確かめる
const kFind = (t: string): string | null => withKernels((k, put) => { const d = put(new TextEncoder().encode(t)); const f = k.dxf_code_page(d.ptr, d.len); const r = new TextDecoder().decode(takeResult(k)); return f ? r : null; });

const oldFind = (text: string) => { const m = /(?:^|\n)[^\S\n]*9[^\S\n]*\n[^\S\n]*\$DWGCODEPAGE[^\S\n]*\n[^\S\n]*3[^\S\n]*\n([^\n]*)/i.exec(text); return m ? m[1] : null; };
let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
const parts = ['\n', '\r\n', ' ', '\t', '\u00a0', '9', '3', '$DWGCODEPAGE', '$dwgCodePage', 'ANSI_932', '0', 'SECTION', '$ACADVER', 'x', '\n9\n$DWGCODEPAGE\n3\n'];

describe('R1 findCodePage', () => {
  test('乱数の文 3 万個で前の正規表現と同じ答え', () => {
    for (let k = 0; k < 30000; k++) {
      let t = '';
      const n = 1 + rnd(30);
      for (let i = 0; i < n; i++) t += parts[rnd(parts.length)];
      expect(kFind(t)).toBe(oldFind(t));
    }
  });
  test('ふつうの頭・行頭の空白・CRLF・小文字・無いとき', () => {
    for (const t of ['0\nSECTION\n2\nHEADER\n9\n$DWGCODEPAGE\n3\nANSI_932\n', '  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_1252\r\n', '9\n$dwgcodepage\n3\nutf8', '9\n$DWGCODEPAGE\n1\nX\n9\n$DWGCODEPAGE\n3\nY\n', '0\nSECTION\n2\nENTITIES\n0\nLINE\n', 'x9\n$DWGCODEPAGE\n3\nZ\n'])
      expect(kFind(t)).toBe(oldFind(t));
  });
});

describe('R2 文字コード', () => {
  const enc = (s: string) => new TextEncoder().encode(s).buffer;
  test('コードページの無い ASCII の DXF はそのまま読める', async () => {
    const doc = await DxfReader.parse(enc('0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nL1\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF\n'), 'a.dxf');
    expect(doc.entities().length).toBe(1);
    expect(doc.entities()[0].properties().layerName).toBe('L1');
  });
  test('コードページの無い Shift_JIS の DXF は今までどおり Shift_JIS で読む', async () => {
    // 「道路」 = 93 B9 98 48 (Shift_JIS)
    const head = new TextEncoder().encode('0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n');
    const tail = new TextEncoder().encode('\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF\n');
    const u = new Uint8Array([...head, 0x93, 0xB9, 0x98, 0x48, ...tail]);
    const doc = await DxfReader.parse(u.buffer, 'b.dxf');
    expect(doc.entities()[0].properties().layerName).toBe('道路');
  });
});
