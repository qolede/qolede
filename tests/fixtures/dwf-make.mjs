// 【追加 0.586】DWF の試験用の小さな見本を作る (tests/fixtures/dwf/)。
//   node tests/fixtures/dwf-make.mjs     (作り直す。中身はいつも同じになる)
// 形式の決まりから組み立てたもので、AutoCAD などで作ったものではない。実物での確認は別に要る。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dwf');
fs.mkdirSync(here, { recursive: true });
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
const i32 = u32;
const u16 = (v) => [v & 255, (v >> 8) & 255];
const asc = (s) => Array.from(Buffer.from(s, 'utf8'));

function makeZip(files, base = 0) {
  const locals = [], centrals = [];
  let off = base;
  for (const [name, data0] of files) {
    const nm = Buffer.from(name, 'utf8'), data = Buffer.from(data0), body = deflateRawSync(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(data), 14);   // 【追加 0.819】本当の CRC-32 を書く (0.818 までは 0 のまま)
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(data), 16);   // 【追加 0.819】
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);   // 中央の目次の位置も base を含む
  return Buffer.concat([...locals, cd, eocd]);
}

// W2D の本体: レイヤ・色・線・折線・塗り・円・円弧・文字・ベジェ
function body(reserved = true) {   // reserved: 0x18 の枠の後ろの予備の並び (06.00 から)
  const b = [];
  b.push(...asc("(Layer 1 '壁')"));
  b.push(0x03, 255, 0, 0, 255);                               // 色 (赤)
  b.push(0x17, ...i32(100));                                  // 太さ
  b.push(0x4f, ...i32(0), ...i32(0));                         // O: 現在の点
  b.push(0x6c, ...i32(0), ...i32(0), ...i32(1000), ...i32(0));   // l: 線 (0,0)-(1000,0)
  b.push(...asc('(Layer 2)'.replace('2', "2 'SUB'")));
  b.push(0x63, 4 + 6);                                        // c: 色番号
  b.push(0x70, 3, ...i32(0), ...i32(100), ...i32(100), ...i32(0), ...i32(0), ...i32(100));   // p: 折線 3 点
  b.push(0x46);                                               // F: 塗り
  b.push(0x10, 3, ...u16(100), ...u16(0), ...u16(100), ...u16(0), ...u16(0), ...u16(100));   // 16 ビットの多角形
  b.push(0x66);                                               // f
  b.push(0x4c, ...asc(' 0,500 100,500 '));                    // L: ASCII の線
  b.push(0x72, ...i32(100), ...i32(100), ...u32(50));         // r: 円
  b.push(0x92, ...i32(100), ...i32(0), ...u32(50), ...u16(0), ...u16(16384));   // 円弧 0〜90 度
  b.push(0x65, ...i32(100), ...i32(0), ...u32(80), ...u32(40), ...u16(0), ...u16(0), ...u16(0));   // 楕円
  b.push(0x06, ...u16(0x20 | 0x40), ...i32(40), ...u16(0));   // 書体: 高さ 40、回転 0
  b.push(0x78, ...i32(10), ...i32(10), ...asc("'PLAN-1'"));   // x: 文字
  // 外枠つきの文字 (UTF-16)
  const wide = Buffer.from('図面', 'utf16le');
  b.push(0x18, ...i32(0), ...i32(50), 0x7b, ...i32(2), ...wide, 0x7d, 1, 1,
    ...i32(0), ...i32(0), ...i32(100), ...i32(0), ...i32(0), ...i32(40), ...i32(-100), ...i32(0), ...(reserved ? [1] : []));
  b.push(0x62, 1, ...i32(0), ...i32(100), ...i32(10), ...i32(10), ...i32(10), ...i32(-10), ...i32(10), ...i32(0));   // b: ベジェ
  b.push(...asc('(EndOfDWF)'));
  return b;
}

// zlib (辞書なし) の包み
function wrapped() {
  const inner = Buffer.from(body());
  return [0x7b, ...u32(0), ...u16(0x11), ...deflateSync(inner), 0x7d];
}
const w2d = Buffer.from([...asc('(W2D V06.00)'), ...body()]);
const w2dZ = Buffer.from([...asc('(W2D V06.00)'), ...wrapped()]);
const legacy = Buffer.from([...asc('(DWF V00.55)'), ...body(false)]);

const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<dwf:Manifest version="6.0" xmlns:dwf="DWF-Manifest:6.0"><dwf:Sections>
<dwf:Section type="com.autodesk.dwf.ePlot" name="s1" title="平面図"><dwf:Resources>
<dwf:Resource role="descriptor" mime="text/xml" href="s1/descriptor.xml"/>
<dwf:GraphicResource dwf:role="2d streaming graphics" dwf:mime="application/x-w2d" dwf:href="s1\a.w2d"/>
</dwf:Resources></dwf:Section>
<dwf:Section type="com.autodesk.dwf.ePlot" name="s2" title="立面図"><dwf:Resources>
<dwf:GraphicResource role="2d streaming graphics" mime="application/x-w2d" href="s1/a.w2d" />
</dwf:Resources></dwf:Section>
<dwf:Section type="com.autodesk.dwf.EModel" name="s3" title="3D"><dwf:Resources><dwf:Resource role="3d streaming graphics" mime="model/x" href="s3/a.w3d"/></dwf:Resources></dwf:Section>
</dwf:Sections></dwf:Manifest>`;
// 1 論理単位 = 0.01 in。紙は 11 x 8.5 in、原点を (1, 1) in へ
const eplot = `<ePlot:Page version="1.0" name="平面図 A" plotOrder="1" xmlns:ePlot="DWF-ePlot:1.0">
<ePlot:Paper units="in" width="11" height="8.5" color="255 255 255"/>
<ePlot:Resources><ePlot:GraphicResource role="2d streaming graphics" mime="application/x-w2d" href="s1/a.w2d"
 transform="0.01 0 0 0  0 0.01 0 0  0 0 1 0  1 1 0 1"/></ePlot:Resources></ePlot:Page>`;
// 実物は ZIP の位置を見出しの 12 バイトを含めて数える (base = 12)
const pack = (name, base = 12) => Buffer.concat([Buffer.from('(DWF V06.00)'), makeZip([
  ['manifest.xml', manifest], ['s1/descriptor.xml', eplot], ['s1/a.w2d', name], ['s3/a.w3d', 'x']], base)]);

// DWFx: 1 in = 96。ページは 96 x 192
const fpage = `<FixedPage Width="96" Height="192" xmlns="http://schemas.microsoft.com/xps/2005/06" xml:lang="ja">
<FixedPage.Resources><ResourceDictionary>
  <SolidColorBrush x:Key="r" Color="#FF00FF00"/>
  <PathGeometry x:Key="g" Figures="M 0,0 L 10,0"/>
</ResourceDictionary></FixedPage.Resources>
<Path Data="M 0,0 L 96,0" Stroke="#FFFF0000" StrokeThickness="2"/>
<Canvas RenderTransform="1,0,0,1,0,96">
  <Path Data="{StaticResource g}" Stroke="{StaticResource r}"/>
  <Path Data="M 0,0 L 10,0 L 10,10 Z" Fill="#800000FF"/>
  <Path Data="M 0,0 L 96,0 L 96,96 Z" Fill="#FFFFFFFF"/>
  <Path Stroke="#FF000000"><Path.RenderTransform><MatrixTransform Matrix="2,0,0,2,0,0"/></Path.RenderTransform>
    <Path.Data><PathGeometry><PathFigure StartPoint="1,1" IsClosed="true">
      <PolyLineSegment Points="2,1 2,2"/><PolyBezierSegment Points="2,3 1,3 1,2"/>
      <ArcSegment Point="1,1" Size="1,1" RotationAngle="0" IsLargeArc="false" SweepDirection="Clockwise"/>
    </PathFigure></PathGeometry></Path.Data></Path>
  <Glyphs OriginX="10" OriginY="20" FontRenderingEmSize="12" UnicodeString="図面 &amp; A" Fill="#FF000000" FontUri="/f.odttf"/>
  <Glyphs OriginX="0" OriginY="0" FontRenderingEmSize="12" Indices="3;4" Fill="#FF000000" FontUri="/f.odttf"/>
</Canvas>
</FixedPage>`;
const dwfx = makeZip([
  ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
  ['_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R" Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/F.fdseq"/></Relationships>'],
  ['F.fdseq', '<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="Documents/1/F.fdoc"/></FixedDocumentSequence>'],
  ['Documents/1/F.fdoc', '<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="Pages/1.fpage"/></FixedDocument>'],
  ['Documents/1/Pages/1.fpage', fpage]]);

for (const [name, data] of [['s.w2d', w2d], ['z.w2d', w2dZ], ['legacy.dwf', legacy], ['pack.dwf', pack(w2d)], ['pack-rel.dwf', pack(w2d, 0)], ['min.dwfx', dwfx]]) {
  fs.writeFileSync(path.join(here, name), data);
  console.log(name, data.length, 'バイト');
}
