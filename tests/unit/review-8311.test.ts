// 【追加 0.8311】速さのレビュー 16 巡目の 1 回目: バイナリ DXF の 310 を 16 進の文字にしない (DxfBinCode) と、
//   正しい UTF-8 の DXF の ASCII でない字の見分けを正規表現で。結果が前と同じことを確かめる。
import { describe, expect, test } from 'vitest';
import { DxfReader, DxfBinCode } from '../../src/cad-engine/dxf';
import { proxyBytesFromDxf } from '../../src/cad-engine/common/proxy-graphics';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const SENTINEL = 'AutoCAD Binary DXF\r\n\x1a\0';
class Bin {
  parts: number[] = Array.from(SENTINEL, c => c.charCodeAt(0));
  code(c: number) { this.parts.push(c & 255, c >> 8); return this; }
  str(c: number, s: string) { this.code(c); for (const ch of Buffer.from(s, 'latin1')) this.parts.push(ch); this.parts.push(0); return this; }
  i32(c: number, v: number) { const b = Buffer.alloc(4); b.writeInt32LE(v); this.code(c); this.parts.push(...b); return this; }
  bytes(c: number, u: number[]) { this.code(c); this.parts.push(u.length, ...u); return this; }
  buf() { return Uint8Array.from(this.parts).buffer; }
}
const hexOf = (u: number[]) => u.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');

describe('バイナリ DXF の 310 (0.8311)', () => {
  const data = Array.from({ length: 300 }, (_, i) => (i * 37 + 11) & 255);
  data.splice(0, 8, 44, 1, 0, 0, 0, 0, 0, 0);   // 代理図形の頭: 全体 300 バイト・項目 0
  const b = new Bin().str(0, 'SECTION').str(2, 'ENTITIES').str(0, 'ACAD_PROXY_ENTITY').str(8, '0').i32(92, data.length)
    .bytes(310, data.slice(0, 127)).bytes(310, data.slice(127, 254)).bytes(310, data.slice(254)).str(0, 'ENDSEC').str(0, 'EOF');
  test('部品の版も TypeScript の版も DxfBinCode。value は前と同じ 16 進の文字', () => {
    for (const codes of [DxfReader.tokenizeBinary(b.buf(), 'windows-1252'), DxfReader.tokenizeBinaryTs(b.buf(), 'windows-1252')]) {
      const c310 = codes.filter(c => c.code === 310);
      expect(c310.every(c => c instanceof DxfBinCode)).toBe(true);
      expect(c310.map(c => c.value).join('')).toBe(hexOf(data));
    }
  });
  test('代理図形のバイトは 16 進の文字の道と同じ', () => {
    const codes = DxfReader.tokenizeBinary(b.buf(), 'windows-1252');
    const k = codes.findIndex(c => c.code === 92);
    const ent = codes.slice(k);
    const viaHex = proxyBytesFromDxf(ent.map(c => ({ code: c.code, value: c.value })));
    const viaBin = proxyBytesFromDxf(ent);
    expect(viaHex).not.toBeNull();
    expect(viaBin).toEqual(viaHex);
    // 大きさ (92) が 310 の合計より小さいときも同じ所で切る
    const short = [{ code: 92, value: '200' }, ...ent.slice(1)];
    expect(proxyBytesFromDxf(short)).toEqual(proxyBytesFromDxf(short.map(c => ({ code: c.code, value: c.value }))));
  });
  test('ACDSDATA の ASM_Data もバイトのままつなぐ (大きさ 94 で切る)', () => {
    const mk = (bin: boolean) => {
      const a = data.slice(0, 127), z = data.slice(127, 200);
      const c310 = (u: number[]) => bin ? new DxfBinCode(310, Uint8Array.from(u)) : { code: 310, value: hexOf(u) };
      return [{ code: 0, value: 'ACDSRECORD' }, { code: 320, value: 'a1' }, { code: 2, value: 'ASM_Data' }, { code: 94, value: '190' }, c310(a), c310(z), { code: 0, value: 'ACDSRECORD' }];
    };
    const want = (objectsOf(mk(false) as any, 'ACDSDATA').acds as Map<string, Uint8Array>);
    const got = (objectsOf(mk(true) as any, 'ACDSDATA').acds as Map<string, Uint8Array>);
    expect([...got.keys()]).toEqual(['A1']);
    expect(got.get('A1')).toEqual(want.get('A1'));
    expect(got.get('A1')!.length).toBe(190);
  });
});

describe('テキストの DXF の文字コード (0.8311)', () => {
  const dxf = (cp: string, body: string) => ['0', 'SECTION', '2', 'HEADER', '9', '$DWGCODEPAGE', '3', cp, '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
    '0', 'TEXT', '8', '0', '10', '0', '20', '0', '40', '1', '1', body, '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  test('ANSI_1252 と書いた UTF-8 の日本語は UTF-8、ASCII だけなら今までどおり', async () => {
    const u = new TextEncoder().encode(dxf('ANSI_1252', '道路 ⌀10'));
    expect(((await DxfReader.parse(u.buffer, 'a.dxf')).entities()[0] as any).text()).toBe('道路 ⌀10');
    const a = new TextEncoder().encode(dxf('ANSI_1252', 'ROAD'));
    expect(((await DxfReader.parse(a.buffer, 'a.dxf')).entities()[0] as any).text()).toBe('ROAD');
  });
  test('Shift_JIS (正しくない UTF-8) は今までどおり数えて見分ける', async () => {
    const head = new TextEncoder().encode(dxf('ANSI_932', '@@').split('@@')[0]);
    const tail = new TextEncoder().encode(dxf('ANSI_932', '@@').split('@@')[1]);
    const sj = Uint8Array.from([0x93, 0xb9, 0x98, 0x48]);   // 道路
    const u = new Uint8Array(head.length + sj.length + tail.length); u.set(head); u.set(sj, head.length); u.set(tail, head.length + sj.length);
    expect(((await DxfReader.parse(u.buffer, 'a.dxf')).entities()[0] as any).text()).toBe('道路');
  });
});
