// @vitest-environment happy-dom
// 【追加 0.1070】小黒板の記入内容 (C1): XMP の photoinfo・施工管理値・作成ソフト独自の記録・PHOTO.XML との見比べ。
//   見本写真そのものはリポジトリに入れない (作者の決定)。ここでは同じ形の XMP を値を変えて作った
import { expect, test } from 'vitest';
import { boardDiffs, boardFromJpegApps, boardFromXmp, boardVendorRows, measureText } from '../../src/common/delivery/chalkboard';
import { jpegFacts, photoPlan, photoSpecFindings } from '../../src/common/delivery/photo-check';

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""' +
  ' xmlns:ph="http://dcpadv.org/schema/3.0/photoinfo" xmlns:me="http://dcpadv.org/schema/3.0/measurement" xmlns:it="http://dcpadv.org/schema/3.0/measurementitem">' +
  '<ph:ConstructionName>試験 &amp; 道路工事</ph:ConstructionName><ph:LargeClassification>工事</ph:LargeClassification><ph:PhotoClassification>出来形管理写真</ph:PhotoClassification>' +
  '<ph:ConstructionType>擁壁工</ph:ConstructionType><ph:MiddleClassification>場所打擁壁</ph:MiddleClassification><ph:SmallClassification>型枠</ph:SmallClassification>' +
  '<ph:Title></ph:Title><ph:ClassificationRemarks><rdf:Seq><rdf:li>予備 A</rdf:li><rdf:li></rdf:li></rdf:Seq></ph:ClassificationRemarks>' +
  '<ph:ShootingSpot> No.12+5.0 </ph:ShootingSpot><ph:IsRepresentative>TRUE</ph:IsRepresentative><ph:FutureItem>新しい項目</ph:FutureItem>' +
  '<ph:Measurements><rdf:Description><me:Classification>0</me:Classification><me:MeasurementItems><rdf:Seq>' +
  '<rdf:li><rdf:Description><it:Name>高さ</it:Name><it:DesignedValue>1500</it:DesignedValue><it:MeasuredValue>1508</it:MeasuredValue><it:UnitName>mm</it:UnitName></rdf:Description></rdf:li>' +
  '<rdf:li><rdf:Description><it:Name>厚さ</it:Name><it:DesignedValue>0.3</it:DesignedValue><it:MeasuredValue>0.29</it:MeasuredValue><it:UnitName>m</it:UnitName></rdf:Description></rdf:li>' +
  '</rdf:Seq></me:MeasurementItems></rdf:Description></ph:Measurements></rdf:Description></rdf:RDF></x:xmpmeta>';

test('XMP の photoinfo から黒板の項目と施工管理値を読む (接頭辞は名前空間で見る)', () => {
  const b = boardFromXmp(XMP)!;
  expect(b.items).toEqual([['工事名', '試験 & 道路工事'], ['写真-大分類', '工事'], ['写真区分', '出来形管理写真'], ['工種', '擁壁工'], ['種別', '場所打擁壁'],
    ['細別', '型枠'], ['工種区分予備', '予備 A'], ['撮影箇所', 'No.12+5.0'], ['代表写真', 'はい'], ['FutureItem', '新しい項目']]);
  expect(b.terms['写真タイトル']).toBe('');
  expect(b.measures.map(m => [m.cls, m.name, measureText(m)])).toEqual([['0', '高さ', '設計 1500 mm・実測 1508 mm (差 +8 mm)'], ['0', '厚さ', '設計 0.3 m・実測 0.29 m (差 -0.01 m)']]);
  expect(boardFromXmp(XMP.replace(/dcpadv\.org\/schema\/3\.0\/photoinfo/, 'example.com/other'))).toBeNull();
  expect(measureText({ cls: '', name: '', design: '', measured: 'OK', unit: '' })).toBe('実測 OK');
});

test('PHOTO.XML と見比べる (両方に値があって違うものだけ。全角・半角と空白は見ない)', () => {
  const b = boardFromXmp(XMP)!;
  const xml: Record<string, string> = { 工種: '擁壁工', 種別: '場所打擁壁', 細別: '基礎', 撮影箇所: 'Ｎｏ．１２＋５．０', 写真タイトル: '型枠の高さ' };
  expect(boardDiffs(b.terms, n => xml[n] || '')).toEqual([{ name: '細別', board: '型枠', xml: '基礎' }]);
});

const seg = (s: string) => new TextEncoder().encode(s);
const VENDOR = '<?xml version="1.0"?><KuraemonConnectPhotoInfo version="1.0"><kokuban><fields><_ fieldname="KoujiName" fieldtitle="" type="koujiName" value="試験工事" />' +
  '<_ fieldname="text2" fieldtitle="部位" type="text" value="柱 &amp; 梁" /><_ fieldname="text3" fieldtitle="符号" type="text" value="" /></fields></kokuban></KuraemonConnectPhotoInfo>';

test('作成ソフト独自の記録 (XML の区画) の黒板の欄も添える。どちらも無ければ null', () => {
  expect(boardVendorRows(VENDOR)).toEqual({ name: '蔵衛門', rows: [['工事名', '試験工事'], ['部位', '柱 & 梁']]});
  const b = boardFromJpegApps([{ m: 0xE1, seg: seg('http://ns.adobe.com/xap/1.0/\0' + XMP) }, { m: 0xE7, seg: seg(VENDOR) }])!;
  expect(b.items[0]).toEqual(['工事名', '試験 & 道路工事']);
  expect(b.vendor.length).toBe(2);
  expect(boardFromJpegApps([{ m: 0xE7, seg: seg(VENDOR) }])!.items).toEqual([]);
  expect(boardFromJpegApps([{ m: 0xE1, seg: seg('Exif\0\0MM') }, { m: 0xE5, seg: seg('DCPMI\0') }])).toBeNull();
});

// JPEG の頭 (SOI・APP1 XMP・SOF0) を作る
function jpeg(xmp: string): Uint8Array {
  const parts: number[] = [0xFF, 0xD8];
  const app = (m: number, body: Uint8Array) => { parts.push(0xFF, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body); };
  app(0xE1, seg('http://ns.adobe.com/xap/1.0/\0' + xmp));
  app(0xC0, new Uint8Array([8, 0x03, 0xC0, 0x05, 0x00, 3]));
  parts.push(0xFF, 0xDA);
  return new Uint8Array(parts);
}

test('簡易整合確認: 写真の小黒板と PHOTO.XML の項目が違えば注意', () => {
  const f = jpegFacts(jpeg(XMP))!;
  expect([f.w, f.h, f.board && f.board['細別']]).toEqual([1280, 960, '型枠']);
  const index = '<constdata><基礎情報></基礎情報><工期開始日>2026-01-01</工期開始日><工期終了日>2026-12-31</工期終了日></constdata>';
  const photo = '<photodata><写真情報><写真ファイル情報><写真ファイル名>P0000001.JPG</写真ファイル名></写真ファイル情報><撮影工種区分><写真区分>出来形管理写真</写真区分>' +
    '<工種>擁壁工</工種><種別>場所打擁壁</種別><細別>基礎</細別></撮影工種区分><撮影情報><撮影箇所>No.12+5.0</撮影箇所><撮影年月日>2026-06-01</撮影年月日></撮影情報></写真情報></photodata>';
  const plan = photoPlan(['R/INDEX_C.XML', 'R/PHOTO/PHOTO.XML', 'R/PHOTO/PIC/P0000001.JPG'], [{ path: 'R/INDEX_C.XML', text: index }, { path: 'R/PHOTO/PHOTO.XML', text: photo }] as any);
  expect(plan[0].terms).toMatchObject({ 工種: '擁壁工', 細別: '基礎', 撮影箇所: 'No.12+5.0' });
  Object.assign(plan[0], { exifDate: '2026-06-01', w: f.w, h: f.h, board: f.board });
  const out = photoSpecFindings(plan).filter(x => /小黒板/.test(x.msg));
  expect(out.map(x => [x.path, x.level, x.msg])).toEqual([['R/PHOTO/PIC/P0000001.JPG', 'warn', '小黒板の記入内容と PHOTO.XML の <細別> が違います (小黒板「型枠」・PHOTO.XML「基礎」)']]);
  plan[0].board = null;
  expect(photoSpecFindings(plan).filter(x => /小黒板/.test(x.msg))).toEqual([]);
});
