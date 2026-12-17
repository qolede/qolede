// 【追加 0.450】工事写真の信憑性確認・改ざん検知 (PhotoAuth)。写真 1 枚を調べる。
// 0.449 までは 14-pdf-meta-auth.ts にあった (中身は変えずに、機能ごとのファイルに分けた)。
import { errMessage } from '../../common/errors';   // 【追加 0.3751】
import { devLog } from '../../common/ignore';   // 【追加 0.562】
import { PHOTO_AUTH_BYTES } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { FileInfo } from '../shell/file-info';   // 【変更 0.450】0.449 までは 15-file-info から
import { SvgParse, Svgz } from '../formats/image/svgz';   // 【変更 0.450】0.449 までは 15-file-info から
import type { FileRec } from '../base/file-rec';
import { TreeAuth } from './tree-auth';
import { base64ToBytes } from '../../common/base64';   // 【追加 0.1241】
import { sha256Stream, type Sha256Stream } from '../../common/sha256-wasm';   // 【追加 0.1891】
import { xmlParserError } from '../../common/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { fileExt } from '../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// 【追加 0.338】型。信憑性確認・改ざん検知の結果 (status: ok・ng・ng-img・ng-date・partial・none・error。
// imgOk・dateOk は照らし合わせた結果 (null は値が無い)。svg は レイヤー化写真、board は黒板レイヤの結果)
export interface AuthResult {
  status: string; note?: string; software?: string; shotAt?: string; seg?: string;
  imgOk?: boolean | null; dateOk?: boolean | null;
  svg?: boolean; vendor?: string; svgSoftware?: string; svgHash?: string; board?: AuthResult;
  svgNotes?: string[];   // 【追加 0.901】判定は変えずに出す注記 (SVG に style 要素がある・注釈レイヤに画像がある)
  orient?: number;   // 【追加 0.786】Exif の向き (Orientation)。照合の対象外なので、説明にだけ使う
}
/** JPEG の APPn 区画 */
interface JpegApp { m: number; seg: Uint8Array; }

// =================================================================================================
// 【追加 0.197】工事写真の信憑性確認・改ざん検知 (PhotoAuth)
//
// J-COMSIA の「デジタル工事写真 信憑性チェックツール」は、写真をまるごと J-COMSIA の
// サーバーへ送って判定している (ログインが要る)。このビューワは写真を外へ出さず、
// 写真の中に書かれている信憑性確認・改ざん検知値を手元で計算し直して照らし合わせる。
//
// 調べて分かったこと (見本: ダットジャパン「現場DEカメラ」、ルクレ「蔵衛門クラウド」):
//   ・小黒板情報電子化対応ソフトで撮った JPEG には APP5 (FFE5) に "DCPMI\0" で始まる
//     区画があり、「信憑性確認・改ざん検知値（画像）」「信憑性確認・改ざん検知値（撮影日時）」の 2 つが
//     64 桁の 16 進 (SHA-256) で、この順に入っている。
//   ・画像の値 = SOS マーカー (FFDA) からファイルの終わりまでのバイト列の SHA-256。
//   ・撮影日時の値 = Exif の DateTimeOriginal (9003) と SubSecTimeOriginal (9291) の
//     値を、ファイルに入っているとおり (終端の NUL を含む) つないだバイト列の SHA-256。
//   2 社の見本 3 枚で 6 つの値がすべて一致した。公式の仕様書を見たわけではないので、
//   SubSecTimeOriginal が無い写真などの扱いは推定 (DateTimeOriginal だけで計算する)。
//
// レイヤー化写真 (SVG) は、写真レイヤ (dcp_org_img) と黒板レイヤ (dcp_chalkboard_img) に
// 埋め込まれた JPEG を同じ方法で調べる。SVG 自身の dcpm:hashCode (注釈を含む SVG 全体の
// 値と思われる) は計算方法が分からず、照合していない。
//
// J-COMSIA の「ベンダーチェック」(認定ソフトかどうか) は J-COMSIA の名簿が要るので
// 行わず、写真に書かれたソフト名を出すだけにした。
// =================================================================================================
/** 【追加 0.786】Exif の向きの値の説明 (照合の範囲の説明に使う) */
const ORIENT_TEXT: Record<number, string> = { 2: '左右反転', 3: '180° 回転', 4: '上下反転', 5: '左右反転して 90° 回転', 6: '90° 回転', 7: '左右反転して 270° 回転', 8: '270° 回転' };
export const PhotoAuth = {
  MAX_BYTES: PHOTO_AUTH_BYTES,
  cache: new WeakMap<Blob, AuthResult>(),
  pending: new WeakMap<Blob, Promise<AuthResult>>(),   // 【追加 0.219】調べている最中の写真 (同じ写真を二重に読まない)
  LABEL: { ok: 'OK', ng: 'NG', 'ng-img': 'NG(画像)', 'ng-date': 'NG(撮影日時)', partial: '一部未照合', none: '対象外', error: '読めません' } as Record<string, string>,
  isTarget(name: string) {
    const ext = fileExt(name);
    return ['jpg', 'jpeg', 'jpe', 'svg', 'svgz'].includes(ext);   // 【変更 0.250】svgz
  },
  hex(buf: ArrayBuffer | Uint8Array) {
    const u8 = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
    return s;
  },
  async sha256(u8: Uint8Array) {
    try {
      if (window.crypto && crypto.subtle) return PhotoAuth.hex(await crypto.subtle.digest('SHA-256', u8 as Uint8Array<ArrayBuffer>));
    } catch { /* 下の計算の芯へ */ }
    // 【変更 0.1891】crypto.subtle が使えない環境 (安全な文脈と見なされない場合) では、計算の芯 (rust/kernels の sha256_*。ファイルの
    // ハッシュ delivery/file-hash と同じ) で計算する。0.1890 までは自前の JS の SHA-256 (sha256js、55 行) を持っていた
    // (34 回目のレビューの RF1。0.877 の測定で JS は 32 MB/s)。部品は 1 つを使い回す
    const w = PhotoAuth.wasm ??= sha256Stream();
    w.reset();
    w.update(u8);
    return w.hex();
  },
  wasm: null as Sha256Stream | null,
  // JPEG のマーカーを頭から辿る。Exif のサムネイルや MakerNote の中にも FFDA が
  // 現れるので、バイト列を探すのではなく区画の長さで飛ばす。
  scanJpeg(u8: Uint8Array) {
    if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
    const r: { sos: number; app1: Uint8Array[]; appn: JpegApp[] } = { sos: -1, app1: [], appn: [] };   // 【変更 0.225】appn: APP0〜APP15 の区画 { m, seg }
    let off = 2;
    while (off + 4 <= u8.length) {
      if (u8[off] !== 0xFF) return r;
      const m = u8[off + 1];
      if (m === 0xFF) { off++; continue; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
      if (m === 0xDA) { r.sos = off; return r; }
      if (m === 0xD9) return r;
      const len = (u8[off + 2] << 8) | u8[off + 3];
      if (len < 2 || off + 2 + len > u8.length) return r;
      const seg = u8.subarray(off + 4, off + 2 + len);
      if (m === 0xE1) r.app1.push(seg);
      if (m >= 0xE0 && m <= 0xEF) r.appn.push({ m, seg });   // 【変更 0.225】APP5 だけでなく APP0〜APP15
      off += 2 + len;
    }
    return r;
  },
  // "DCPMI\0" で始まる区画の中の 64 桁の 16 進を順に拾う (1 つ目が画像、2 つ目が撮影日時)
  // 【変更 0.225】APP5 だけでなく APP0〜APP15 のどれでも探す (作り手によって使う区画が違うため)。
  // ファイルの頭から順に見て、最初に見つかった DCPMI の区画を使う。
  // 【変更 0.227】値 (64 桁の 16 進) を 1 つ以上拾えた区画を優先し、どの区画にも値が無いときだけ
  // 最初の DCPMI の区画を返す (値の無い区画が前にあっても後ろの値を見るため。コードレビュー_0226 の N9)
  dcpmiHashes(appn: JpegApp[]): { found: boolean; img?: string; date?: string; seg?: string } {
    let first: { found: boolean; img?: string; date?: string; seg?: string } | null = null;
    for (const { m, seg } of appn) {
      if (seg.length < 6 || String.fromCharCode(...seg.subarray(0, 5)) !== 'DCPMI' || seg[5] !== 0) continue;
      const out: string[] = [];
      let run = '';
      for (let i = 6; i < seg.length && out.length < 2; i++) {
        const c = seg[i];
        const isHex = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
        if (isHex) { run += String.fromCharCode(c); continue; }
        if (run.length === 64) out.push(run.toLowerCase());
        run = '';
      }
      if (run.length === 64 && out.length < 2) out.push(run.toLowerCase());
      const r = { found: true, img: out[0] || '', date: out[1] || '', seg: 'APP' + (m - 0xE0) };
      if (out.length) return r;
      if (!first) first = r;
    }
    return first || { found: false };
  },
  // Exif の ASCII 項目を、ファイルに入っているままのバイト列で取り出す
  exifRaw(app1: Uint8Array[]) {
    for (const seg of app1) {
      if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 4)) !== 'Exif') continue;
      const t = seg.subarray(6);
      const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
      const le = t[0] === 0x49;
      const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
      const readIfd = (o: number) => {
        const tags = new Map<number, { type: number; count: number; at: number }>();
        if (o < 8 || o + 2 > t.length) return tags;
        const cnt = u16(o);
        for (let i = 0; i < cnt; i++) {
          const e = o + 2 + i * 12;
          if (e + 12 > t.length) break;
          tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
        }
        return tags;
      };
      const bytesOf = (tg: { type: number; count: number; at: number } | undefined) => {
        if (!tg || tg.type !== 2) return null;
        const p = tg.count <= 4 ? tg.at : u32(tg.at);
        if (p + tg.count > t.length) return null;
        return t.slice(p, p + tg.count);
      };
      try {
        const ifd0 = readIfd(u32(4));
        const ex = ifd0.get(0x8769);
        const exif = ex ? readIfd(u32(ex.at)) : new Map();
        const sw = bytesOf(ifd0.get(0x0131));
        const or = ifd0.get(0x0112);   // 【追加 0.786】向き (SHORT 1 個)
        return { dto: bytesOf(exif.get(0x9003)), sub: bytesOf(exif.get(0x9291)),
          software: sw ? new TextDecoder().decode(sw).replace(/\0+$/, '') : '',
          orient: or && or.type === 3 && or.count === 1 ? u16(or.at) : 0 };
      } catch { return null; }
    }
    return null;
  },
  // JPEG の中の改ざん検知値 (APPn) と Exif の値から、信憑性を確かめる
  async checkJpeg(u8: Uint8Array): Promise<AuthResult> {
    const j = PhotoAuth.scanJpeg(u8);
    if (!j) return { status: 'error', note: 'JPEGとして読めません' };
    const d = PhotoAuth.dcpmiHashes(j.appn);
    const ex: any = PhotoAuth.exifRaw(j.app1) || {};
    const dto = ex.dto ? new TextDecoder().decode(ex.dto).replace(/\0+$/, '') : '';
    const base: any = { software: ex.software || '', shotAt: dto };
    if (ex.orient) base.orient = ex.orient;   // 【追加 0.786】
    if (!d.found) return Object.assign(base, { status: 'none', note: 'J-COMSIA方式の信憑性確認・改ざん検知値がありません (普通のカメラの写真か、別の方式の製品の写真)' });
    if (d.seg) base.seg = d.seg;   // 【追加 0.225】値が入っていた区画 (例 APP5)
    if (!d.img && !d.date) return Object.assign(base, { status: 'none', note: '小黒板情報はあるが、J-COMSIA方式の信憑性確認・改ざん検知値がありません' });
    let imgOk = null, dateOk = null;
    if (d.img) {
      if (j.sos < 0) imgOk = false;
      else imgOk = (await PhotoAuth.sha256(u8.subarray(j.sos))) === d.img;
    }
    if (d.date) {
      if (!ex.dto) dateOk = false;
      else {
        const parts = ex.sub ? [ex.dto, ex.sub] : [ex.dto];
        const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
        let o = 0;
        for (const p of parts) { buf.set(p, o); o += p.length; }
        dateOk = (await PhotoAuth.sha256(buf)) === d.date;
      }
    }
    const imgBad = imgOk === false, dateBad = dateOk === false;
    // 【変更 0.200】OK は画像と撮影日時の両方が一致したときだけ (コードレビュー_0199 の 4)。
    // 0.199 までは片方の値しか無くても「不一致が無い」ので OK にしていた。J-COMSIA 方式の写真は
    // 2 つの値を持つので、片方しか無いのは区画の破損か書き換えを疑う状態。「一部未照合」と出す。
    const status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : dateBad ? 'ng-date' :
      (imgOk === true && dateOk === true) ? 'ok' : 'partial';
    const out: any = Object.assign(base, { status, imgOk, dateOk });
    if (status === 'partial') out.note = !d.date ? '撮影日時の信憑性確認・改ざん検知値がありません (画像だけ照合しました)'
      : '画像の信憑性確認・改ざん検知値がありません (撮影日時だけ照合しました)';
    return out;
  },
  b64(s: string) {
    return base64ToBytes(s);   // 【変更 0.1241】
  },
  // SVG の中で id の付いた <g> の最初の埋め込み JPEG を取り出す
  // 【変更 0.200】SVG を XML として読み、その <g> の中の <image> だけを見る (コードレビュー_0199 の 2)。
  // 0.199 までは <g> の位置から文書の残り全体を文字列で探していたため、写真レイヤの JPEG が
  // 外部参照のとき、レイヤの外にある別の埋め込み JPEG を写真として照合することがあった。
  // 【変更 0.697】extra は、照合する 1 枚目の JPEG のほかにそのレイヤで描かれるもの (画像・図形・文字) の数
  // 【追加 0.901】照合する <image> が画面に出ていないおそれがあるか (0.877 のレビューの S1)。おそれがあれば、その理由 (属性・要素の名前) を返す。
  // 0.900 までは、写真レイヤに本物の JPEG を入れたまま隠し (display="none"・大きさ 0・defs の中・フィルターで差し替え)、別の写真を見せる SVG でも
  // OK と出た。見るのは <image> と祖先 (ルートまで) の属性と、祖先の要素の種類。実物の SVG を誤って落とさないように、値が効くときだけ当てる:
  //   display は none、visibility は hidden・collapse、opacity は 1 未満、filter・mask・clip-path は none 以外、width・height は 0。
  //   style 属性は、中にこれらの指定があるときだけ同じように見る。transform だけでは落とさない (実物が位置合わせに使い得るため)。
  // <style> 要素の CSS は読まない (あるときは svgStyle の注記を出す)。
  svgUnseen(im: Element): string {
    const SVG = 'http://www.w3.org/2000/svg';
    const bad = (k: string, v: string) => {
      const t = v.trim().toLowerCase().replace(/\s*!important$/, '');
      if (k === 'display') return t === 'none';
      if (k === 'visibility') return t === 'hidden' || t === 'collapse';
      if (k === 'opacity') { const n = /%$/.test(t) ? parseFloat(t) / 100 : parseFloat(t); return n < 1; }
      return t !== '' && t !== 'none';   // filter・mask・clip-path
    };
    const PROPS = ['display', 'visibility', 'opacity', 'filter', 'mask', 'clip-path'];
    for (const k of ['width', 'height']) {
      const v = im.getAttribute(k);
      if (v !== null && parseFloat(v) === 0) return k + '="' + v + '"';
    }
    for (let e: Element | null = im; e; e = e.parentElement) {
      if (e !== im && e.namespaceURI === SVG && ['defs', 'symbol', 'clipPath', 'mask', 'pattern', 'marker'].includes(e.localName)) return '<' + e.localName + '> の中';
      for (const k of PROPS) {
        const v = e.getAttribute(k);
        if (v !== null && bad(k, v)) return k + '="' + v.trim().slice(0, 30) + '"';
      }
      for (const d of (e.getAttribute('style') || '').split(';')) {
        const i = d.indexOf(':');
        if (i < 0) continue;
        const k = d.slice(0, i).trim().toLowerCase(), v = d.slice(i + 1);
        if (PROPS.includes(k) && bad(k, v)) return 'style の ' + k + ': ' + v.trim().slice(0, 30);
      }
    }
    return '';
  },
  // 【追加 0.901】写真・黒板・注釈のレイヤ (id が dcp_ で始まる要素) のどれにも入っていない、絵を出す要素 (image・feImage・use・foreignObject) の数 (S1)。
  // レイヤの外の画像は、照合した写真を覆ったり、フィルターで差し替えたりできる
  svgOutside(doc: Document): number {
    const SVG = 'http://www.w3.org/2000/svg';
    let n = 0;
    for (const t of ['image', 'feImage', 'use', 'foreignObject']) {
      for (const el of doc.getElementsByTagNameNS(SVG, t)) {
        let inLayer = false;
        for (let e: Element | null = el; e; e = e.parentElement) { if ((e.getAttribute('id') || '').startsWith('dcp_')) { inLayer = true; break; } }
        if (!inLayer) n++;
      }
    }
    return n;
  },
  // 【変更 0.901】unseen は、照合する <image> が画面に出ていないおそれの理由 (svgUnseen)
  svgJpeg(doc: Document, id: string): { u8?: Uint8Array; broken?: boolean; external?: boolean; extra?: number; unseen?: string } | null {
    const SVG = 'http://www.w3.org/2000/svg', XL = 'http://www.w3.org/1999/xlink';
    let g: Element | null = null;
    for (const el of doc.getElementsByTagNameNS(SVG, 'g')) { if (el.getAttribute('id') === id) { g = el; break; } }
    if (!g) return null;
    // 【追加 0.697】1 枚目の JPEG のほかに描かれるものを数える。0.680 までは 1 枚目だけを照合し、その上に照合していない
    // 別の画像が重なっていても OK と出した (0.701 のレビューの SVG 写真レイヤの複数画像)
    let drawn = 0;
    for (const t of ['image', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'foreignObject']) drawn += g.getElementsByTagNameNS(SVG, t).length;
    const extra = Math.max(0, drawn - 1);
    for (const im of g.getElementsByTagNameNS(SVG, 'image')) {
      const h = (im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '').trim();
      const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=\s]+)$/i.exec(h);
      if (m) { try { return { u8: PhotoAuth.b64(m[1]), extra, unseen: PhotoAuth.svgUnseen(im) }; } catch { return { broken: true }; } }   // 0.203: 読めないことを伝える
    }
    return { external: true };
  },
  async checkSvg(text: string, file: Blob | null = null): Promise<AuthResult> {   // 【変更 0.3421】file: 解析をレイヤの欄と分け合う (SvgParse)
    const xmp = (tag: string) => { const m = new RegExp('<dcpm:' + tag + '>([^<]*)</dcpm:' + tag + '>').exec(text); return m ? m[1].trim() : ''; };
    const vendor = xmp('vender'), software = xmp('software'), svgHash = xmp('hashCode');
    let doc = null;
    // 【変更 0.8021】まず下見の文書 (SvgParse.skim: 長い値を空にしたもの。要素の並び・id・XML として読めるかは本当の文書と同じ) で、
    //   写真レイヤ (dcp_org_img) があるかを見る。無ければ本当の解析をしない (0.8020 までは、開いた SVG ごとに丸ごと解析した)
    try {
      doc = SvgParse.skim(file, text);
      if (!doc.documentElement || xmlParserError(doc)) doc = null;
      else if (PhotoAuth.svgJpeg(doc, 'dcp_org_img')) { doc = SvgParse.parse(file, text); if (!doc.documentElement || xmlParserError(doc)) doc = null; }
    } catch { doc = null; }
    if (!doc) return { status: 'error', svg: true, note: 'SVG (XML) として読めません', software: [vendor, software].filter(Boolean).join(' ') };
    const photo = PhotoAuth.svgJpeg(doc, 'dcp_org_img');
    if (!photo) return { status: 'none', svg: true, note: 'レイヤー化写真 (写真レイヤ dcp_org_img) ではありません', software: [vendor, software].filter(Boolean).join(' ') };
    if (photo.broken) return { status: 'error', svg: true, note: '写真レイヤの JPEG (base64) を読めません', software: [vendor, software].filter(Boolean).join(' ') };
    if (photo.external) return { status: 'none', svg: true, note: '写真レイヤに JPEG が埋め込まれていません', software: [vendor, software].filter(Boolean).join(' ') };
    if (!photo.u8) return { status: 'error', svg: true, note: '写真レイヤの JPEG を読めません', software: [vendor, software].filter(Boolean).join(' ') };
    const SVG = 'http://www.w3.org/2000/svg';
    const r: any = await PhotoAuth.checkJpeg(photo.u8);
    r.svg = true;
    r.vendor = vendor;
    r.svgSoftware = software;
    r.svgHash = svgHash;
    const board = PhotoAuth.svgJpeg(doc, 'dcp_chalkboard_img');
    // 【変更 0.203】黒板レイヤがあるのに照合できないときも全体に反映する (コードレビュー_0200 の 3)。
    // 0.202 までは黒板の画像が不一致のときだけ反映し、黒板に信憑性確認・改ざん検知値が無い・読めない・
    // 外部参照のときも、写真レイヤが OK なら全体を OK にしていた。黒板レイヤが無い SVG (写真に
    // 焼き込んだもの) は今までどおり写真レイヤの判定だけで決める。
    if (board) {
      if (board.u8) r.board = await PhotoAuth.checkJpeg(board.u8);
      else r.board = { status: 'error', note: board.external ? '黒板レイヤに JPEG が埋め込まれていません' : '黒板レイヤの JPEG (base64) を読めません' };
    }
    if (r.board) {
      const b = r.board;
      const imgBad = r.imgOk === false || b.imgOk === false;
      const dateBad = r.dateOk === false || b.dateOk === false;
      if (imgBad || dateBad) r.status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : 'ng-date';
      else if (b.status !== 'ok' && r.status === 'ok') {
        r.status = 'partial';
        r.note = '黒板レイヤの画像を照合できませんでした (' + (b.note || PhotoAuth.LABEL[b.status] || b.status) + ')';
      }
    }
    // 【追加 0.697】写真・黒板のレイヤに照合していない画像や図形が混ざっていれば、OK を「一部未照合」にしてそのことを書く
    const extra = (photo.extra || 0) + (board?.extra ? board.extra : 0);
    if (extra && r.status === 'ok') {
      r.status = 'partial';
      r.note = '写真・黒板のレイヤに、照合していない画像や図形が ' + extra + ' 個あります (照合したのは各レイヤの 1 枚目の JPEG だけです)';
    }
    // 【追加 0.901】照合した JPEG が画面に出ていないおそれがあれば、OK を「一部未照合」にして理由を書く (0.877 のレビューの S1。0.697 の extra と同じ形)。
    // 照合の結果 (一致・不一致) は変えない。実物のレイヤー化写真は見本が手元に無く、当たらないことは確かめていない (docs/changes/0901.md)
    if (r.status === 'ok') {
      const unseen = photo.unseen ? '写真レイヤ: ' + photo.unseen : board?.unseen ? '黒板レイヤ: ' + board.unseen : '';
      const outside = PhotoAuth.svgOutside(doc);
      if (unseen) {
        r.status = 'partial';
        r.note = '照合した JPEG が画面に出ていないおそれがあります (' + unseen + ')。見えている写真が照合した JPEG とは限りません';
      } else if (outside) {
        r.status = 'partial';
        r.note = '写真・黒板のレイヤの外に画像があります (' + outside + ' 個。写真を覆っているかもしれません)';
      }
    }
    // style 要素があるだけ・写真と黒板のほかの dcp_ のレイヤ (注釈) に画像があるだけでは、判定を変えない (実物が使っているかもしれないため)。注記を 1 行ずつ出す
    const notes: string[] = [];
    if (doc.getElementsByTagNameNS(SVG, 'style').length) notes.push('style 要素があります。CSS の指定は調べていません (CSS でレイヤを隠したり、別の絵を重ねたりできるため、見えている写真が照合した JPEG とは限りません)。');
    let other = 0;
    for (const t of ['image', 'feImage', 'use', 'foreignObject']) {
      for (const el of doc.getElementsByTagNameNS(SVG, t)) {
        const L = el.closest('[id^="dcp_"]');
        if (L && !el.closest('[id="dcp_org_img"], [id="dcp_chalkboard_img"]')) other++;
      }
    }
    if (other) notes.push('写真・黒板のほかのレイヤ (注釈など) に画像が ' + other + ' 個あります。照合していません (写真を覆っているかもしれません)。');
    if (notes.length) r.svgNotes = notes;
    return r;
  },
  // 【変更 0.219】一覧とツリーの裏の処理が同じ写真を同時に調べるときは、先の結果を待つ
  async check(file: File): Promise<AuthResult | null> {
    if (!file) return null;
    const done = PhotoAuth.cache.get(file);
    if (done !== undefined) return done;
    const waiting = PhotoAuth.pending.get(file);
    if (waiting) return waiting;
    const p = PhotoAuth._check(file);
    PhotoAuth.pending.set(file, p);
    try { return await p; } finally { PhotoAuth.pending.delete(file); }
  },
  // 写真 1 枚を調べる (大きすぎるもの・形式の違うものは理由を付けて返す)
  async _check(file: File) {
    let r: AuthResult;
    try {
      if (file.size > PhotoAuth.MAX_BYTES) r = { status: 'error', note: '大きすぎるため調べていません' };
      else {
        // 【変更 0.250】SVGZ は展開してから調べる (読めなければ理由が「読めません」の注記になる)
        // 【変更 0.279】拡張子が .svg の gzip も展開する (閲覧では出るのに「読めません」になっていた。コードレビュー_0277 の R3)
        const z = Svgz.isName(file.name) || (/\.svg$/i.test(file.name || '') && await Svgz.sniffGzip(file));
        const u8 = new Uint8Array(await (z ? await Svgz.toSvg(file, false) : file).arrayBuffer());   // 【変更 0.251】覚えない (R2)
        const isSvg = z || /\.svg$/i.test(file.name || '') || (u8[0] !== 0xFF && /<svg[\s>]/i.test(new TextDecoder().decode(u8.subarray(0, 4096))));
        r = isSvg ? await PhotoAuth.checkSvg(new TextDecoder().decode(u8), file) : await PhotoAuth.checkJpeg(u8);
      }
    } catch (e) {
      r = { status: 'error', note: errMessage(e) || String(e) };
    }
    PhotoAuth.cache.set(file, r);
    try { TreeAuth.onResult(file, r); } catch (e) { devLog('TreeAuth.onResult', e); }   // 【追加 0.219】ツリーの印
    return r;
  },
  // 【追加 0.219】属性パネルの先頭とツリーのプレビューに出す 1 行
  icon(r: AuthResult) { return r.status === 'ok' ? '✅ ' : /^ng/.test(r.status) ? '❌ ' : r.status === 'partial' ? '⚠️ ' : ''; },
  summaryRow(r: AuthResult | null | undefined, more: boolean) {
    if (!r) return '';
    return FileInfo.row('信憑性確認・改ざん検知', PhotoAuth.icon(r) + (PhotoAuth.LABEL[r.status] || r.status) + (more ? ' (詳しくは下の「信憑性確認・改ざん検知」の段)' : ''));
  },
  mark(ok: boolean | null | undefined) { return ok === true ? '✅ 一致' : ok === false ? '❌ 不一致 (改ざんの疑い)' : '—'; },
  // 信憑性確認の結果を属性の欄の行 (HTML) にする
  async html(fileData: FileRec) {
    if (!fileData || !fileData.file || !PhotoAuth.isTarget(fileData.name)) return '';
    const r = await PhotoAuth.check(fileData.file);
    if (!r) return '';
    const icon = PhotoAuth.icon(r);
    let h = '<div class="attr-row attr-header">信憑性確認・改ざん検知 (写真の中の値で照合)</div>';
    h += FileInfo.row('信憑性確認・改ざん検知', icon + PhotoAuth.LABEL[r.status] + (r.note ? ' : ' + r.note : ''));
    if (r.imgOk !== undefined) h += FileInfo.row(r.svg ? '画像 (写真レイヤ)' : '画像', PhotoAuth.mark(r.imgOk));
    if (r.dateOk !== undefined) h += FileInfo.row('撮影日時', PhotoAuth.mark(r.dateOk) + (r.shotAt ? ' ' + r.shotAt : ''));
    if (r.board) h += FileInfo.row('画像 (黒板レイヤ)', PhotoAuth.mark(r.board.imgOk) +
      (r.board.status !== 'ok' && r.board.imgOk !== false && r.board.note ? ' (' + r.board.note + ')' : ''));
    if (r.vendor || r.svgSoftware) h += FileInfo.row('作成ソフト (SVG)', [r.vendor, r.svgSoftware].filter(Boolean).join(' '));
    if (r.software && !r.svg) h += FileInfo.row('撮影ソフト', r.software);
    if (r.seg) h += FileInfo.row('信憑性確認・改ざん検知値の区画', r.seg + (r.svg ? ' (写真レイヤの JPEG)' : ''));   // 【追加 0.225】
    // 【追加 0.786】照合するのは画像の圧縮データと撮影日時だけで、向き (Orientation) などほかの Exif の情報は対象外であることを書く。
    // 0.766 までは書かず、向きだけを書き換えた写真も説明なしに OK と出た (0.701 のレビューの写真照合と表示向き)。照合の方法は変えない
    if (r.status !== 'none' && r.status !== 'error') {
      const o = r.orient && r.orient !== 1 ? ' この写真には向きの指定 (' + r.orient + ': ' + (ORIENT_TEXT[r.orient] || '規格外の値') + ') があります。' : '';
      h += FileInfo.row('照合の範囲', '画像の圧縮データと撮影日時だけを照合しています。向き (Exif の Orientation) などほかの情報は照合の対象外です。' +
        '画像の大きさ・画質の表・色の指定 (圧縮データより前の部分) も照合の対象外です。' + o);   // 【変更 0.901】1 句足した (0.877 のレビューの S3。SOS より前を書き換えて見た目を変えても OK のままのため)
    }
    // 【追加 0.901】判定を変えない注記 (S1)。style 要素 (この照合は CSS を読まない) と、注釈のレイヤの画像
    if (r.svgNotes && r.status !== 'none' && r.status !== 'error') for (const t of r.svgNotes) h += FileInfo.row('SVG の注記', t);
    if (r.svgHash) h += FileInfo.row('SVG 全体の改ざん検知値', '照合していません (計算方法が非公開のため、注釈の書き換えは見分けられません)');
    if (r.status !== 'none' && r.status !== 'error') {
      h += FileInfo.row('この照合について', 'J-COMSIA の公式ツールではありません。写真を外へ送らず手元で計算しています。認定ソフトかどうか (ベンダーチェック) は調べていません。');
    }
    return h;
  }
};

