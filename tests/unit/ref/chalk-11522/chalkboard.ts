// 【凍結 0.11522】0.11521 の src/common/chalkboard.ts (小黒板の記入内容を TS の正規表現で読んでいた版)。wasm-kernels-11522 で今の読みと比べる
// =================================================================================================
// 【追加 0.1070】小黒板の記入内容 (他の電子納品ビューアにある機能_1011 の C1、通しの実装計画の #49c)。画面に触らない部分。
//   電子小黒板で撮った写真 (JPEG。レイヤ化した SVG は写真レイヤの JPEG) の中に入っている、黒板に書いた項目を読む。
//   格納の形を定めた公開の仕様書は見ていない。公開されていた見本写真 (2 社・J-COMSIA Ver.1.1 の撮影アプリ) の中身から推定した:
//   ・APP1 の XMP (http://ns.adobe.com/xap/1.0/) に、名前空間 http://dcpadv.org/schema/<版>/photoinfo の要素で
//     工事名 (ConstructionName)・写真-大分類 (LargeClassification)・写真区分 (PhotoClassification)・工種 (ConstructionType)・
//     種別 (MiddleClassification)・細別 (SmallClassification)・写真タイトル (Title)・撮影箇所 (ShootingSpot) など。
//     要素名と PHOTO.XML の項目の対応は、同じ写真の作成ソフト独自の記録 (日本語の項目名付き) と突き合わせて決めた。
//   ・施工管理値は photo:Measurements の中に、測定ごとに measurement:Classification と、項目ごとに
//     item:Name (名前)・item:DesignedValue (設計)・item:MeasuredValue (実測)・item:UnitName (単位)。Classification の意味は分からない。
//   ・作成ソフト独自の記録 (APP7 の KuraemonConnectPhotoInfo の黒板の欄) も、項目名の付いたものは添える。
//   XML は小さく形が決まっているので、DOMParser を使わずに読む (読めない所は飛ばす)。
// =================================================================================================

import { decodeXmlEntities } from '../../../../src/common/fulltext';   // 【追加 0.1563】
/** 黒板の項目の名前 (XMP の要素名 → 画面に出す名前。PHOTO.XML の項目名と同じにしたもの) */
const BOARD_LABELS: Record<string, string> = {
  ConstructionName: '工事名', Contructor: '受注者', Constructor: '受注者', Contractor: '受注者',
  LargeClassification: '写真-大分類', PhotoClassification: '写真区分', ConstructionType: '工種',
  MiddleClassification: '種別', SmallClassification: '細別', Title: '写真タイトル', ClassificationRemarks: '工種区分予備',
  ShootingSpot: '撮影箇所', IsRepresentative: '代表写真', IsFrequencyOfSubmission: '提出頻度写真', ContractorRemarks: '受注者説明文'
};
/** PHOTO.XML と見比べる項目 (黒板と管理ファイルの両方に値があるときだけ比べる) */
export const BOARD_COMPARE = ['写真-大分類', '写真区分', '工種', '種別', '細別', '撮影箇所', '写真タイトル'];

export interface BoardMeasure { cls: string; name: string; design: string; measured: string; unit: string; }
export interface Board {
  items: [string, string][];          // [画面の名前, 値] (値の無い項目は入れない)
  terms: Record<string, string>;      // 画面の名前 → 値 (見比べ用。値の無い項目も入れる)
  measures: BoardMeasure[];
  vendor: [string, string][];         // 作成ソフト独自の記録の欄 [欄の名前, 値] (値の無いものは入れない)
  vendorName: string;                 // 独自の記録の名前 (例: 蔵衛門)
}

// 【変更 0.1563】XML の文字参照を戻すのは common/fulltext の decodeXmlEntities (0.1562 までは同じ中身の写しをここに持っていた)
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const textOf = (inner: string) => decodeXmlEntities(inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
/** 名前空間の URI (の形) に結び付いた接頭辞 */
function prefixOf(xml: string, uri: RegExp): string | null {
  for (const m of xml.matchAll(/xmlns:([\w.-]+)\s*=\s*["']([^"']*)["']/g)) if (uri.test(m[2])) return m[1];
  return null;
}
// true・false を「はい」「いいえ」に (それ以外はそのまま)
const yesNo = (v: string) => /^true$/i.test(v) ? 'はい' : /^false$/i.test(v) ? 'いいえ' : v;

/** XMP の文字から黒板の項目を読む。黒板の名前空間が無ければ null */
// 【修正 0.1931】rdf:li の項目 1 つ。中身の無い <rdf:li/> (属性つきの <rdf:li … /> も) を開きのタグと見ない。0.1911 までは <rdf:li\b[^>]*> が
// 「/>」まで飲み込み、次の項目の </rdf:li> までを 1 つの中身として読んでいた (空の項目の次の値が前の項目と混ざる・測定の項目が 1 つ消える)。
// 35 回目のレビューで見本が無く見送った項目を、XMP の書き方 (空の要素は /> で閉じてよい) から採った (36 回目のレビュー R2)
const RDF_LI = /<rdf:li\b(?:[^>]*[^/>])?(?:\/>|>([\s\S]*?)<\/rdf:li>)/g;

// 写真の XMP から電子小黒板の記入内容 (工事名・工種・測った値など) を読む
export function boardFromXmp(xmp: string): Board | null {
  const p = prefixOf(xmp, /^https?:\/\/dcpadv\.org\/schema\/[\d.]+\/photoinfo\/?$/i);
  if (!p) return null;
  const mp = prefixOf(xmp, /^https?:\/\/dcpadv\.org\/schema\/[\d.]+\/measurement\/?$/i);
  const ip = prefixOf(xmp, /^https?:\/\/dcpadv\.org\/schema\/[\d.]+\/measurementitem\/?$/i);
  const b: Board = { items: [], terms: {}, measures: [], vendor: [], vendorName: '' };
  // 測定の塊を先に抜いておく (中の要素を項目と取り違えないため)
  let rest = xmp;
  const meas = new RegExp('<' + reEsc(p) + ':Measurements\\b[^>]*>([\\s\\S]*?)</' + reEsc(p) + ':Measurements>', 'g');
  for (const m of xmp.matchAll(meas)) {
    rest = rest.replace(m[0], '');
    if (!mp || !ip) continue;
    // 測定ごと (rdf:Description の中の Classification と MeasurementItems)
    const clsRe = new RegExp('<' + reEsc(mp) + ':Classification>([^<]*)</' + reEsc(mp) + ':Classification>', 'g');
    const parts = m[1].split(clsRe);   // [前, cls1, 後1, cls2, 後2, …]
    const blocks: [string, string][] = [];
    if (parts.length === 1) blocks.push(['', parts[0]]);
    else for (let i = 1; i < parts.length; i += 2) blocks.push([decodeXmlEntities(parts[i]).trim(), (i === 1 ? parts[0] : '') + parts[i + 1]]);
    for (const [cls, body] of blocks) {
      for (const li of body.matchAll(RDF_LI)) {
        const f = (n: string) => { const r = new RegExp('<' + reEsc(ip) + ':' + n + '>([\\s\\S]*?)</' + reEsc(ip) + ':' + n + '>').exec(li[1] || ''); return r ? textOf(r[1]) : ''; };
        const it: BoardMeasure = { cls, name: f('Name'), design: f('DesignedValue'), measured: f('MeasuredValue'), unit: f('UnitName') };
        if (it.name || it.design || it.measured) b.measures.push(it);
      }
    }
  }
  const el = new RegExp('<' + reEsc(p) + ':([\\w.-]+)\\b[^>]*?(?:/>|>([\\s\\S]*?)</' + reEsc(p) + ':\\1>)', 'g');
  for (const m of rest.matchAll(el)) {
    const name = m[1], inner = m[2] || '';
    const label = BOARD_LABELS[name] || name;
    let v: string;
    if (/<rdf:li\b/.test(inner)) v = [...inner.matchAll(RDF_LI)].map(x => textOf(x[1] || '')).filter(Boolean).join('・');
    else v = textOf(inner);
    if (name === 'IsRepresentative' || name === 'IsFrequencyOfSubmission') v = yesNo(v);
    if (!(label in b.terms)) b.terms[label] = v;
    if (v) b.items.push([label, v]);
  }
  return b;
}

const VENDOR_TYPE: Record<string, string> = { koujiName: '工事名', albumName: '工事種目', date: '日付', company: '施工者', comment: '備考' };
/** 作成ソフト独自の記録 (蔵衛門の APP7 の XML) の黒板の欄。無ければ null */
export function boardVendorRows(xml: string): { name: string; rows: [string, string][] } | null {
  if (!/<KuraemonConnectPhotoInfo\b/.test(xml)) return null;
  const f = /<fields>([\s\S]*?)<\/fields>/.exec(xml);
  if (!f) return null;
  const rows: [string, string][] = [];
  for (const m of f[1].matchAll(/<_\s([^>]*?)\/?>/g)) {
    const at = (n: string) => { const r = new RegExp('\\b' + n + '="([^"]*)"').exec(m[1]); return r ? decodeXmlEntities(r[1]).trim() : ''; };
    const v = at('value');
    if (!v) continue;
    rows.push([at('fieldtitle') || VENDOR_TYPE[at('type')] || at('fieldname') || '欄', v]);
  }
  return { name: '蔵衛門', rows };
}

const XMP_HEAD = 'http://ns.adobe.com/xap/1.0/\0';
/** JPEG の APP 区画 ({ m: マーカー, seg: 中身 }) から黒板の項目を読む。黒板の記録が無ければ null */
export function boardFromJpegApps(appn: { m: number; seg: Uint8Array }[]): Board | null {
  let board: Board | null = null, vendor: { name: string; rows: [string, string][] } | null = null;
  const dec = new TextDecoder('utf-8');
  for (const a of appn) {
    if (!board && a.m === 0xE1 && a.seg.length > XMP_HEAD.length && String.fromCharCode(...a.seg.subarray(0, XMP_HEAD.length)) === XMP_HEAD) {
      board = boardFromXmp(dec.decode(a.seg.subarray(XMP_HEAD.length)));
    } else if (!vendor && a.m !== 0xE1 && a.seg.length > 20 && a.seg[0] === 0x3C) {   // '<' で始まる XML の区画
      vendor = boardVendorRows(dec.decode(a.seg));
    }
  }
  if (!board && !vendor) return null;
  const b = board || { items: [], terms: {}, measures: [], vendor: [], vendorName: '' };
  if (vendor?.rows.length) { b.vendor = vendor.rows; b.vendorName = vendor.name; }
  return b.items.length || b.measures.length || b.vendor.length ? b : null;
}

/** JPEG の頭 (SOS まで) の APP 区画から黒板の項目を読む。JPEG でないか黒板の記録が無ければ null */
export function boardFromJpeg(u8: Uint8Array): Board | null {
  if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
  const apps: { m: number; seg: Uint8Array }[] = [];
  let off = 2;
  while (off + 4 <= u8.length && u8[off] === 0xFF) {
    const m = u8[off + 1];
    if (m === 0xFF) { off++; continue; }
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
    if (m === 0xDA || m === 0xD9) break;
    const len = (u8[off + 2] << 8) | u8[off + 3];
    if (len < 2 || off + 2 + len > u8.length) break;
    if (m >= 0xE0 && m <= 0xEF) apps.push({ m, seg: u8.subarray(off + 4, off + 2 + len) });
    off += 2 + len;
  }
  return boardFromJpegApps(apps);
}

/** 施工管理値の 1 行 (例: 間隔 設計 125 mm・実測 124 mm (差 -1 mm)) */
export function measureText(m: BoardMeasure): string {
  const u = m.unit ? ' ' + m.unit : '';
  const parts: string[] = [];
  if (m.design) parts.push('設計 ' + m.design + u);
  if (m.measured) parts.push('実測 ' + m.measured + u);
  let s = parts.join('・');
  const d = Number(m.design), r = Number(m.measured);
  if (m.design && m.measured && Number.isFinite(d) && Number.isFinite(r)) {
    const diff = Number((r - d).toFixed(6));   // 0.29 - 0.3 の端数を消す
    s += ' (差 ' + (diff > 0 ? '+' : '') + diff + u + ')';
  }
  return s;
}

const norm = (s: string) => String(s || '').normalize('NFKC').replace(/\s+/g, '');
/** 黒板と管理ファイル (PHOTO.XML) の項目の食い違い。両方に値があって違うものだけ */
export function boardDiffs(terms: Record<string, string>, xml: (name: string) => string): { name: string; board: string; xml: string }[] {
  const out: { name: string; board: string; xml: string }[] = [];
  for (const n of BOARD_COMPARE) {
    const a = terms[n] || '', b = xml(n) || '';
    if (a.trim() && b.trim() && norm(a) !== norm(b)) out.push({ name: n, board: a.trim(), xml: b.trim() });
  }
  return out;
}
