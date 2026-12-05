// @vitest-environment happy-dom
// 【追加 0.825】0.755 の再レビュー (reports/コードレビュー_全体_0755_Claude.md) の P4 の小さい直しと、JPEG XR の事前の大きさの検査の試験。
// DWFx の図形の総数の上限は review-0825-cap.test.ts (上限を小さくして試す)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { IfcScanner } from '../../src/app/formats/ifc/ifc-read';
import { jxrCodestreamSize, jxrHead, readJxHead } from '../../src/app/formats/image/jxl-jxr';
import { ZipReader } from '../../src/common/zip';
import { readOdt } from '../../src/office-core/odt';

const JX = path.resolve(__dirname, '../fixtures/jxl-jxr');

describe('地図', () => {
  test('KML の座標のコンマの後ろに空白があっても、経度・緯度の組として読む (緯度 0 の点を作らない)', () => {
    const c = GeoMap.convert('<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
      '<Placemark><Point><coordinates>135.1, 35.1, 0</coordinates></Point></Placemark>' +
      '<Placemark><LineString><coordinates>135.1 ,35.1  135.2,35.2</coordinates></LineString></Placemark></Document></kml>', 'kml');
    const pt: any = c.features[0].geometry;
    expect(pt.coordinates).toEqual([135.1, 35.1]);
    const ln: any = c.features[1].geometry;
    expect(ln.coordinates).toEqual([[135.1, 35.1], [135.2, 35.2]]);
  });
});

describe('ZIP', () => {
  test('ZIP64 の拡張の長さが書庫の外を指していても、英語の RangeError にならない', () => {
    // 中央の目次 1 件だけ。大きさは 0xFFFFFFFF (ZIP64 の合図) で、拡張の長さを 60000 と偽る
    const name = Buffer.from('a.txt');
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(45, 4); ch.writeUInt16LE(45, 6); ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(0xFFFFFFFF, 20); ch.writeUInt32LE(0xFFFFFFFF, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(60000, 30);
    const extra = Buffer.from([0x01, 0x00, 0x10, 0x00, 1, 0, 0, 0, 0, 0, 0, 0]);   // ZIP64 (長さ 16 と言いながら 8 バイトで切れる)
    const cd = Buffer.concat([ch, name, extra]);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(0, 16);
    const z = Buffer.concat([cd, eocd]);
    let err: unknown = null;
    try { ZipReader.listEntries(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer); } catch (e) { err = e; }
    expect(err === null || !(err instanceof RangeError)).toBe(true);
  });
});

describe('ODT の番号', () => {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
    'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
  const doc = (body: string, start: number) => {
    const styles = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + '><office:styles>' +
      '<text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1" text:start-value="' + start + '"/></text:list-style>' +
      '</office:styles></office:document-styles>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:text>' + body + '</office:text></office:body></office:document-content>';
    const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
    return readOdt({ content: parse(content), styles: parse(styles), media: null, urls: [] });
  };
  const labels = (m: any) => m.blocks.filter((b: any) => b.para).map((b: any) => b.para.items.map((it: any) => it.text || '').join(''));
  test('項目の start-value="1" で、レベルの開始値 (5) からでなく 1 からやり直す', async () => {
    const m = await doc('<text:list text:style-name="L"><text:list-item><text:p>a</text:p></text:list-item><text:list-item><text:p>b</text:p></text:list-item></text:list>' +
      '<text:list text:style-name="L"><text:list-item text:start-value="1"><text:p>c</text:p></text:list-item><text:list-item><text:p>d</text:p></text:list-item></text:list>', 5);
    const l = labels(m);
    expect(l[0].startsWith('5.')).toBe(true);
    expect(l[2].startsWith('1.')).toBe(true);
    expect(l[3].startsWith('2.')).toBe(true);
  });
});

describe('IFC の種類の件数', () => {
  test('種類名がすべて違っても、種類の数は 1 万までで、残りは「(ほかの種類)」に数える', () => {
    const s = new IfcScanner();
    let t = 'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\n';
    for (let i = 0; i < 12000; i++) t += '#' + (i + 1) + '=IFCX' + i + '($);\n';
    s.feed(t + 'ENDSEC;\nEND-ISO-10303-21;\n');
    expect(s.counts.size).toBeLessThanOrEqual(10001);
    expect(s.counts.get('(ほかの種類)')).toBe(2000);
  });
});

// 【変更 0.910】見本はリポジトリに入れない。手元で作ってあるときだけ試す
describe.skipIf(!fs.existsSync(JX))('JPEG XR の大きさ', () => {
  const files = (fs.existsSync(JX) ? fs.readdirSync(JX) : []).filter(f => f.endsWith(".jxr"));   // 【修正 0.1012】0.910 から filter が空の配列にだけ掛かり、.jxl も数えて落ちた
  const offsetOf = (u8: Uint8Array) => jxrHead(u8).imageOffset;
  test('見本 12 種で、符号列の頭の大きさが IFD の大きさと同じ', () => {
    expect(files.length).toBe(12);
    for (const f of files) {
      const u8 = new Uint8Array(fs.readFileSync(path.join(JX, f)));
      const off = offsetOf(u8);
      expect(off).toBeGreaterThan(0);
      expect(jxrCodestreamSize(u8.subarray(off, off + 20))).toEqual({ width: 37, height: 29 });
    }
  });
  test('IFD の幅・高さを小さく偽っても、事前の検査は符号列の大きさ (大きい方) を使う', async () => {
    const u8 = new Uint8Array(fs.readFileSync(path.join(JX, 'rgb8.jxr')));
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const ifd = dv.getUint32(4, true), n = dv.getUint16(ifd, true);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = dv.getUint16(e, true);
      if (tag === 0xBC80 || tag === 0xBC81) dv.setUint32(e + 8, 4, true);
    }
    expect(jxrHead(u8).width).toBe(4);
    const h = await readJxHead(new Blob([u8]));
    expect(h && [h.width, h.height]).toEqual([37, 29]);
  });
  test('符号列の頭が読めないとき (印が違う) は IFD の値のまま', () => {
    expect(jxrCodestreamSize(new Uint8Array(20))).toBe(null);
  });
});
