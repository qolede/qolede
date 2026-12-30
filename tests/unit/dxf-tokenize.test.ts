// 【追加 0.598】DXF の字句の読み取り。バイナリの長さつきの値 (310・1004)、文字コードの探し方、改行の扱い。見本はここで作る。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { takeResult, withKernels } from '../../src/common/wasm/kernels';
// 【変更 0.10051】findCodePage は rust/kernels (dxf_enc.rs の find_code_page) に移した。試験用の dxf_code_page で確かめる
const kFind = (t: string): string | null => withKernels((k, put) => { const d = put(new TextEncoder().encode(t)); const f = k.dxf_code_page(d.ptr, d.len); const r = new TextDecoder().decode(takeResult(k)); return f ? r : null; });

const SENTINEL = 'AutoCAD Binary DXF\r\n\x1a\0';
class Bin {
  parts: number[] = Array.from(SENTINEL, c => c.charCodeAt(0));
  code(c: number) { this.parts.push(c & 255, c >> 8); return this; }
  str(c: number, s: string) { this.code(c); for (const ch of Buffer.from(s, 'latin1')) this.parts.push(ch); this.parts.push(0); return this; }
  dbl(c: number, v: number) { const b = Buffer.alloc(8); b.writeDoubleLE(v); this.code(c); this.parts.push(...b); return this; }
  chunk(c: number, n: number, fill = 0x41) { this.code(c); this.parts.push(n); for (let i = 0; i < n; i++) this.parts.push(fill); return this; }
  buf() { return Uint8Array.from(this.parts).buffer; }
}
const line = (b: Bin, x: number) => b.str(0, 'LINE').str(8, '0').dbl(10, x).dbl(20, 0).dbl(30, 0).dbl(11, x + 1).dbl(21, 1).dbl(31, 0);
const ascii = (s: string) => new TextEncoder().encode(s).buffer;
const lineAscii = (nl: string) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '1', '20', '2', '11', '3', '21', '4', '0', 'ENDSEC', '0', 'EOF', ''].join(nl);

describe('バイナリ DXF', () => {
  test('310 は値を作らずに飛ばし、続きを読み違えない', async () => {
    const b = new Bin().str(0, 'SECTION').str(2, 'ENTITIES').str(0, '3DSOLID').str(8, '0').chunk(310, 127).chunk(310, 0);
    line(b, 5).str(0, 'ENDSEC').str(0, 'EOF');
    const codes = DxfReader.tokenizeBinary(b.buf(), 'windows-1252');
    expect(codes.filter(c => c.code === 310).map(c => c.value)).toEqual(['', '']);
    const doc = await DxfReader.parse(b.buf(), 'a.dxf');
    expect(doc.entities().length).toBe(1);
  });
  test('1004 は長さつき。NUL を含まないバイト列でも、中の 0 でも止まらない', () => {
    // 0x41 だけの 1004 は、文字列として読むと後ろの組まで呑み込む
    const b = new Bin().str(0, 'SECTION').str(2, 'ENTITIES').str(0, 'LINE').chunk(1004, 16).dbl(10, 7).str(0, 'ENDSEC').str(0, 'EOF');
    const codes = DxfReader.tokenizeBinary(b.buf(), 'windows-1252');
    expect(codes.map(c => c.code)).toEqual([0, 2, 0, 1004, 10, 0, 0]);
    expect(codes[4].value).toBe('7');
    const z = new Bin().str(0, 'LINE').chunk(1004, 4, 0).dbl(10, 8).str(0, 'EOF');
    expect(DxfReader.tokenizeBinary(z.buf(), 'windows-1252').map(c => c.code)).toEqual([0, 1004, 10, 0]);
  });
  test('長さがファイルを超えても、切れた所で終わる', () => {
    for (const c of [310, 1004]) {
      const b = new Bin().str(0, 'LINE').code(c);
      b.parts.push(200, 1, 2);
      expect(DxfReader.tokenizeBinary(b.buf(), 'windows-1252').map(x => x.code)).toEqual([0, c]);
      const cut = new Bin().str(0, 'LINE').code(c);
      expect(DxfReader.tokenizeBinary(cut.buf(), 'windows-1252').map(x => x.code)).toEqual([0]);
    }
  });
  test('文字コードを探すときは最初の節の終わりで止まる', async () => {
    const b = new Bin().str(0, 'SECTION').str(2, 'HEADER').str(9, '$DWGCODEPAGE').str(3, 'ANSI_932').str(0, 'ENDSEC').str(0, 'SECTION').str(2, 'ENTITIES');
    const sj = Buffer.from([0x93, 0xfa, 0x96, 0x7b]);   // 日本 (Shift_JIS)
    b.str(0, 'TEXT').str(8, '0').dbl(10, 0).dbl(20, 0).dbl(40, 1).code(1);
    b.parts.push(...sj, 0);
    b.str(0, 'ENDSEC').str(0, 'EOF');
    const head = DxfReader.tokenizeBinary(b.buf(), 'windows-1252', true);
    expect(head[head.length - 1].value).toBe('ENDSEC');
    expect(head.some(c => c.value === 'TEXT')).toBe(false);
    const doc = await DxfReader.parse(b.buf(), 'a.dxf');
    expect((doc.entities()[0] as any).text()).toBe('日本');
  });
});

describe('テキストの DXF', () => {
  test('$DWGCODEPAGE を行に分けずに見つける', () => {
    const find = kFind;
    expect(find('  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_932\r\n')).toBe('ANSI_932\r');
    expect(find('9\n$dwgcodepage\n3\nUTF8')).toBe('UTF8');
    expect(find(' 0\nX\n 9 \n $DWGCODEPAGE \n 3 \n ASCII \n')).toBe(' ASCII ');
    expect(find('9\n$DWGCODEPAGE\n1\nANSI_932\n')).toBeNull();
    expect(find('19\n$DWGCODEPAGE\n3\nANSI_932\n')).toBeNull();
    expect(find('')).toBeNull();
  });
  test('CRLF と LF、末尾の改行の有無で同じに読む', async () => {
    const texts = [lineAscii('\n'), lineAscii('\r\n'), lineAscii('\n').trimEnd(), lineAscii('\r\n').trimEnd()];
    for (const t of texts) {
      const doc = await DxfReader.parse(ascii(t), 'a.dxf');
      expect(doc.entities().length).toBe(1);
    }
  });
  test('値の行が欠けた最後の組と、空の組の行', async () => {
    const doc = await DxfReader.parse(ascii(['0', 'SECTION', '2', 'ENTITIES', '', '', '0', 'LINE', '8', '0', '0', 'ENDSEC', '999'].join('\n')), 'a.dxf');
    expect(doc.entities().length).toBeLessThanOrEqual(1);
  });
  test('Shift_JIS は読み直し、UTF-8 は読み直さなくても同じ文字になる', async () => {
    const mk = (cp: string) => ['0', 'SECTION', '2', 'HEADER', '9', '$DWGCODEPAGE', '3', cp, '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', '日本', '0', 'ENDSEC', '0', 'EOF', ''].join('\r\n');
    const u = await DxfReader.parse(ascii(mk('ANSI_932')), 'a.dxf');   // 宣言と違っても中身が UTF-8 なら UTF-8
    expect((u.entities()[0] as any).text()).toBe('日本');
    const s = Buffer.concat(mk('ANSI_932').split('日本').flatMap((p, i) => (i ? [Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from(p)] : [Buffer.from(p)])));
    const j = await DxfReader.parse(s.buffer.slice(s.byteOffset, s.byteOffset + s.length) as ArrayBuffer, 'a.dxf');
    expect((j.entities()[0] as any).text()).toBe('日本');
  });
  // 【変更 0.3433】前の節は捨てずに、次の SECTION の手前までを入れる (途中で切れた DXF を読めた所まで出す。dxf-oss-3433)
  test('節が閉じる前に次の SECTION が来たら、前の節はその手前まで', () => {
    const p = (code: number, value: string) => ({ code, value });
    const s = DxfReader.splitCodes([p(0, 'SECTION'), p(2, 'A'), p(1, 'x'), p(0, 'SECTION'), p(2, 'B'), p(2, 'y'), p(0, 'ENDSEC'), p(1, 'z')]).sections;
    expect(Object.keys(s).sort()).toEqual(['A', 'B']);
    expect(s.A).toEqual([p(1, 'x')]);
    expect(s.B).toEqual([p(2, 'y')]);
  });
});
