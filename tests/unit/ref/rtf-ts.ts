// 【追加 0.9838】0.9837 の src/office-core/rtf.ts を凍結したもの (RTF の読みを rust/kernels/src/rtf.rs に移した版と突き合わせる)
import { DOC_TABLE_CELLS, EMF_RECORDS_RTF, ODT_DEPTH, RTF_GROUP_DEPTH, RTF_ROW_CELLS } from '../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { cp437 } from '../../../src/common/archive/zip';   // 【追加 0.769】RTF の 437 (DOS) の符号
import { OfficeError, IMG_MIME, TABLE_CELLS_MSG, mediaFromBytes, toHex } from '../../../src/office-core/common/prelude';
import { dibToBmp } from '../../../src/office-core/common/dib';
import { alignGrid } from '../../../src/office-core/word/reader';   // 【変更 0.953】.doc でも使うので doc へ移した
import { Jtd } from '../../../src/office-core/jtd/entry';
import { wmfWrap } from '../../../src/office-core/common/metafile';   // 【追加 0.3482】
import { shapesOf } from '../../../src/office-core/word/rtf-shape';
import type { OfficeUrls } from '../../../src/office-core/common/prelude';
import type { RtfShapeCtx } from '../../../src/office-core/word/rtf-shape';
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { DocBrc, DocChp, DocImg, DocItem, DocModel, DocPap, DocPara, DocSect, DocTapCell } from '../../../src/office-core/word/model';   // 【変更 0.442】0.441 までは 09-doc から
import { splitWmfc } from '../../../src/common/wmfc';   // 【変更 0.3351】DynaCAD の貼り付けた表も使うので common へ移した
// -------------------------------------------------------------------------------------------------
// 【追加 0.405】RTF (リッチテキスト形式。.rtf) を読む
//
// 制御語と { } の組を順に読み、.doc の読み取り (doc) と同じ模型 (段落・表の行・セクション・脚注) にして、
// 描くのは renderDoc に任せる。仕様は Microsoft の Rich Text Format (RTF) Specification 1.9.1。
// 文字: \'xx は書体の文字セット (\fcharset。128 なら Shift_JIS) で、無ければ \ansicpg の符号で読む。\u は Unicode
//   (後ろの代わりの文字 \ucN 個を飛ばす)。2 バイト文字の 2 バイト目がそのままの ASCII で書かれていても読む。
// 書式: 書体 (\loch・\hich は半角、\dbch は全角の書体)・大きさ・太字・斜体・下線・取り消し線・色・蛍光ペン・上付き・下付き・
//   隠し文字、段落の揃え・字下げ・段落の前後の間隔・行間、改ページ、用紙と余白・段数・行送り (\sectlinegrid)。
// 表: \trowd〜\row の行。セルの右端 (\cellx)・罫線 (種類・太さ・色)・塗り・縦の揃え・縦書き・結合 (横・縦)・行の高さ。
//   入れ子の表は外の表のセルの中の段落として並べる。
// 図: \pict の PNG・JPEG・BMP (DIB) と、EMF・WMF (一太郎の図形と同じ読み方で SVG にする)。浮動する図 (\shp) は本文の
//   その位置に出し、テキストボックス (\shptxt) の文字は末尾にまとめて出す。脚注は末尾に番号を付けて出す。
// 出さないもの: ヘッダー・フッター、注釈、スタイルの表 (Word の RTF は段落ごとに書式をすべて書くので使わない)、
//   箇条書きの自動番号 (Word が書く \listtext の番号はそのまま出す)、フィールドの命令 (結果の文字だけ出す)。
// -------------------------------------------------------------------------------------------------

/** 書体の表の 1 つ (cp は \'xx を読む符号のラベル) */
interface RtfFont { name: string; cp: string | null; }
/** 組 ({ }) ごとの状態 */
interface RtfState {
  dest: string;            // 文字の行き先: body・note・shptxt・skip・pict・fonttbl・colortbl・info:<名前> (0.414 upr: \upr の中)
  R: DocChp;               // 文字の書式 (書き換えるときは写してから)
  fA: number; fE: number;  // 半角・全角の書体の番号
  fmode: number;           // 0: 指定なし 1: \loch・\hich 2: \dbch
  uc: number;              // \u の後ろで飛ばす文字の数
  P: DocPap;               // 段落の書式 (書き換えるときは写してから)
  inTable: boolean;
  shp: { inst: boolean } | null;
  del?: boolean;           // 【追加 0.769】変更履歴で削除された文字 (\deleted)。訂正後の本文を出すので描かない
  uprBack?: string;        // 【追加 0.769】本文の \upr の前の行き先 (Unicode 版の \ud で戻す)
}
/** 読んでいる途中の図 */
interface RtfPict { type: string; picw: number; pich: number; goalW: number; goalH: number; sx: number; sy: number; bytes: Uint8Array; n: number; hi: number;
  cl?: number; ct?: number; cr?: number; cb?: number; }   // 【追加 0.803】\piccropl・t・r・b (twip)

const CHARSET_CP: Record<number, string> = {
  77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 130: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254',
  163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250', 255: 'cp437'
};
// 【修正 0.769】437・850 は DOS (OEM) の符号。0.766 までは 437 をキリル文字の ibm866 と読み、850 は Windows-1252 で読んで、
// é や罫線が別の字になった (0.680 のレビューの RTF の OEM 文字コード)。ブラウザーの TextDecoder には無いので表で読む
const CPG_CP: Record<number, string> = {
  437: 'cp437', 850: 'cp850', 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 10001: 'shift_jis', 65001: 'utf-8'
};
const CP850_HI = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
export function oemText(cp: string, bytes: number[]) {
  if (cp === 'cp437') return cp437(new Uint8Array(bytes));
  let out = '';
  for (const b of bytes) out += b < 0x80 ? String.fromCharCode(b) : CP850_HI[b - 0x80];
  return out;
}
const cpgLabel = (n: number) => CPG_CP[n] || (n >= 1250 && n <= 1258 ? 'windows-' + n : null);
// 2 バイト文字の 1 バイト目か (2 バイト目を待つか)
const DBCS = new Set(['shift_jis', 'gbk', 'big5', 'euc-kr']);
const isLead = (cp: string, b: number) => cp === 'shift_jis' ? ((b >= 0x81 && b <= 0x9F) || (b >= 0xE0 && b <= 0xFC)) : (b >= 0x81 && b <= 0xFE);
// 中身を読まずに飛ばす組 (\* が無くても)
const SKIP = new Set(['stylesheet', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'nonshppict',
  'xe', 'tc', 'txe', 'rxe', 'revtbl', 'filetbl', 'listtable', 'listoverridetable', 'rsidtbl', 'annotation', 'atnid', 'atnauthor', 'atndate',
  'ftnsep', 'ftnsepc', 'aftnsep', 'aftnsepc', 'protusertbl', 'userprops', 'nonesttables', 'fldinst', 'datafield', 'objdata', 'objclass',
  'pgdsctbl', 'template', 'keywords', 'comment', 'doccomm', 'hlinkbase', 'pnseclvl', 'pn', 'pntxta', 'pntxtb', 'background', 'themedata',
  'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'generator', 'falt', 'panose', 'bkmkstart', 'bkmkend']);
const INFO = new Set(['title', 'subject', 'author', 'operator', 'creatim', 'revtim', 'company', 'manager']);
// 記号の制御語
const SYMBOL: Record<string, string> = {
  emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ',
  qmspace: ' ', zwj: '‍', zwnj: '‌', ltrmark: '‎', rtlmark: '‏', zwbo: '​', zwnbo: '﻿'
};
const BORDER_TYPE: Record<string, number> = { brdrnone: 0, brdrnil: 0, brdrtbl: 0, brdrdb: 3, brdrtriple: 3, brdrthtnsg: 3, brdrtnthsg: 3 };

// RTF を読み、Word と同じ形の文書 (DocModel) にする。字の並びを 1 度だけたどり、
// 書体・色・段落と文字の書式・表・図・脚注・ヘッダーとフッター・文書の情報を集める
export function readRtf(u8: Uint8Array, urls: OfficeUrls): DocModel & { info: DocProps; stats: Record<string, number> } {
  const n = u8.length;
  // ---- 文書全体の値 ----
  let ansiCp = 'windows-1252', deff = 0;
  const fonts = new Map<number, RtfFont>();
  const colors: (string | null)[] = [];
  let colorCur: number[] | null = null;
  let fontNo = -1, fontCp: string | null = null, fontName: number[] = [];
  const decoders = new Map<string, TextDecoder>();
  const decode = (cp: string, bytes: number[]) => {
    if (cp === 'cp437' || cp === 'cp850') return oemText(cp, bytes);
    let d = decoders.get(cp);
    if (!d) {
      try { d = new TextDecoder(cp); } catch { d = new TextDecoder('windows-1252'); }
      decoders.set(cp, d);
    }
    return d.decode(new Uint8Array(bytes));
  };
  const info: DocProps = {};
  const infoText = new Map<string, string>();
  const infoDate = new Map<string, number[]>();
  // ---- 用紙 (文書の既定 → \sectd で戻る値) ----
  const docSect: DocSect = { cpEnd: Infinity, pgW: 12240, pgH: 15840, mT: 1440, mB: 1440, mL: 1800, mR: 1800, cols: 1, pitch: null };
  let sect: DocSect = { ...docSect };
  let gridOn = false, gridPitch = 0;
  const sects: DocSect[] = [];
  // 【追加 0.414】セクションが前のセクションに続けて始まるか (\sbknone。Word の「現在の位置から開始」)。sects と同じ並び
  let sectCont = false;
  const conts: boolean[] = [];
  // ---- 本文 ----
  const blocks: DocModel['blocks'] = [];
  const notes: string[] = [];
  const txbx: string[] = [];
  let items: DocItem[] = [];
  let lastR: DocChp | null = null;
  let cellParas: DocPara[] = [], rowCells: DocPara[][] = [];
  let paraCount = 0, noteNo = 0, chars = 0, images = 0, rows = 0, shapes = 0;
  let noteBuf = '', boxBuf = '';
  // 表の行の定義 (\trowd で始め、\cellx でセルを 1 つ足す)
  // cb・cf・pct: 塗りの背景色・模様の色・模様の割合 (1/100 %)。\cellx で 1 つの色 (shd) にまとめる
  type CellDef = Omit<DocTapCell, 'w' | 'brc'> & { brc: Record<'t' | 'l' | 'b' | 'r', DocBrc | null>; cb?: string | null; cf?: string | null; pct?: number };
  const newCell = (): CellDef => ({ merged: false, first: false, vmerge: false, vrestart: false, valign: 0, vertical: false, brc: { t: null, l: null, b: null, r: null } });
  let rowDef = { left: 0, rowH: 0, right: [] as number[], cells: [] as CellDef[], brd: {} as Record<string, DocBrc> };
  let cellDef = newCell();
  let brc: DocBrc | null = null;   // \brdrX が書き換える罫線
  // 塗り: 模様の色 (無ければ黒) を割合だけ、背景色 (無ければ白) に重ねた色
  const cellShade = (c: CellDef) => {
    const pct = Math.max(0, Math.min(10000, c.pct || 0)) / 10000;
    if (!c.cb && !(pct > 0)) return;
    // #RRGGBB を [R, G, B] に (色が無ければ灰 d)
    const rgb = (x: string | null | undefined, d: number) => x ? [1, 3, 5].map(k => parseInt(x.slice(k, k + 2), 16)) : [d, d, d];
    const f = rgb(c.cf, 0), bk = rgb(c.cb, 255);
    const m = f.map((v, k) => v * pct + bk[k] * (1 - pct));
    if (m.every(v => v > 254.5)) return;
    c.shd = toHex(m[0], m[1], m[2]);
  };
  // 罫線の初期値 (幅 0・一重線・自動の色)
  const newBrc = (): DocBrc => ({ w: 0, type: 1, ico: 0, color: null });

  // 文字・段落の書式の初期値 (\plain・\pard で戻る値。大きさは 12 pt = 半ポイントで 24)
  const baseR = (): DocChp => ({ b: false, i: false, u: 0, strike: false, sz: 24, color: null, hl: null, va: 0, vanish: false,
    fA: null, fE: null, spec: false, pic: null, istdC: 0 });
  const baseP = (): DocPap => ({ istd: 0 });
  let st: RtfState = { dest: 'body', R: baseR(), fA: 0, fE: 0, fmode: 0, uc: 1, P: baseP(), inTable: false, shp: null };
  const stack: RtfState[] = [];
  // R は出した文字が指しているので、書き換えるときはいつも写す。P は段落の終わりで写すので、組が自分で持っていれば書き換えてよい
  let ownP = true;
  const ownStack: boolean[] = [];
  // 【変更 0.3761】R も P と同じく、組が自分で持っているとき (出した文字・親の組が指していない) は写さずに書き換える。
  // 0.3541 までは \b・\fs などのたびに写し、9 MB の RTF で読みの 2 割が写しだった
  // 出した文字の指す R は sharedR に入れ、親の組に戻ってからも書き換えない
  let ownR = true;
  const ownRStack: boolean[] = [];
  const sharedR = new WeakSet<DocChp>();
  const editR = () => { if (!ownR || sharedR.has(st.R)) { st.R = { ...st.R }; ownR = true; } lastR = null; return st.R; };
  const editP = () => { if (!ownP) { st.P = { ...st.P }; ownP = true; } return st.P; };

  // ---- 文字を出す ----
  let bytes: number[] = [];   // まだ読んでいない \'xx・8 ビットの文字
  let bytesCp = '';
  const fontCpOf = () => {
    // 【追加 0.414】文書の情報 (\info の題名・作成者など) は書体を持たないので、\ansicpg の符号で読む。0.405〜0.413 は既定の書体
    // (日本語の Word の RTF では文字セット 0 の Century など) の Windows-1252 で読み、作成者が「²“¡C」のように化けていた
    if (st.dest.startsWith('info:')) return ansiCp;
    const f = fonts.get(st.fmode === 2 ? st.fE : st.fA);
    return (f?.cp) || ansiCp;
  };
  // 2 バイト文字の 2 バイト目を待っているか (バイトを足すたびに決める。並びを毎回数え直すと、長い文で遅くなる)
  let trail = false;
  const needTrail = () => trail;
  const flush = () => {
    if (!bytes.length) return;
    const s = decode(bytesCp, bytes);
    bytes = [];
    trail = false;
    put(s);
  };
  const pushByte = (b: number) => {
    const cp = fontCpOf();
    if (bytes.length && cp !== bytesCp && !trail) flush();
    if (!bytes.length) bytesCp = cp;
    bytes.push(b);
    trail = trail ? false : DBCS.has(bytesCp) && isLead(bytesCp, b);
  };
  // 書体の番号から書体名
  const fontName0 = (no: number) => { const f = fonts.get(no); return f ? f.name : null; };
  // 今の行き先 (本文・脚注・情報など) に文字を足す。本文では同じ書式が続けば 1 つにまとめる
  const put = (s: string) => {
    if (!s) return;
    // 【修正 0.769】変更履歴の削除 (\deleted) の文字は出さない (訂正後の本文)。0.766 までは削除と追加を区別せず、旧値と新値を続けて出した
    // (0.701 のレビューの RTF 削除変更履歴)
    if (st.del) return;
    switch (st.dest) {
      case 'body': {
        if (st.R.vanish) return;
        chars += s.length;
        const R = st.R;
        if (lastR === R && items.length && items[items.length - 1].text !== undefined) items[items.length - 1].text += s;
        else {
          // 書体の名前はここで入れる (表を読み終えてから \f を書く RTF もあるので)
          if (R.fA === null) R.fA = fontName0(st.fA) || fontName0(deff);
          if (R.fE === null) R.fE = fontName0(st.fE) || R.fA;
          items.push({ text: s, R });
          lastR = R;
          sharedR.add(R);
        }
        return;
      }
      case 'note': noteBuf += s; return;
      case 'shptxt': if (!boxSz) boxSz = st.R.sz; boxBuf += s; return;
      case 'fonttbl': return;   // 書体の名前はバイトのまま集める (下の text)
      default:
        if (st.dest.startsWith('info:')) infoText.set(st.dest, (infoText.get(st.dest) || '') + s);
    }
  };
  const text = (c: number) => {
    // 書体の表・色の表は ; で 1 つが終わる
    if (st.dest === 'fonttbl') {
      if (c === 0x3B) {
        if (fontNo >= 0) fonts.set(fontNo, { name: decode(fontCp || ansiCp, fontName).trim(), cp: fontCp });
        fontNo = -1; fontCp = null; fontName = [];
      } else if (fontNo >= 0) fontName.push(c);
      return;
    }
    if (st.dest === 'colortbl') {
      if (c === 0x3B) { colors.push(colorCur ? toHex(colorCur[0], colorCur[1], colorCur[2]) : null); colorCur = null; }
      return;
    }
    if (st.dest === 'sn') { snBuf += String.fromCharCode(c); return; }   // 【追加 0.417】図形の性質の名前と値
    if (st.dest === 'sv') { svBuf += String.fromCharCode(c); return; }
    if (st.dest === 'skip' || st.dest === 'pict' || st.dest === 'shpinst') return;
    if (c >= 0x80 || needTrail()) { pushByte(c); return; }
    flush();
    put(String.fromCharCode(c));
  };
  // ---- 段落・セル・行・セクションの終わり ----
  const endPara = (into: 'block' | 'cell') => {
    flush();
    if (st.dest === 'note') { noteBuf += '\n'; return; }
    if (st.dest === 'shptxt') { boxBuf += '\n'; return; }
    if (st.dest !== 'body') return;
    const para: DocPara = { P: { ...st.P }, items };
    items = [];
    lastR = null;
    if (into === 'cell' || st.inTable) cellParas.push(para);
    else { blocks.push({ para, cpEnd: paraCount }); paraCount++; }
  };
  const endCell = () => {
    if (st.dest !== 'body') return;
    endPara('cell');
    rowCells.push(cellParas);
    cellParas = [];
  };
  let tapCells = 0;   // 【追加 0.900】行の書式として作ったセルの数 (文書全体。R1)
  const endRow = () => {
    if (st.dest !== 'body') return;
    flush();
    if (items.length) endCell();
    if (cellParas.length) { rowCells.push(cellParas); cellParas = []; }
    const cells: DocTapCell[] = [];
    let x = rowDef.left;
    // 【修正 0.900】文書全体で作る表のセルの数に上限を置く。\row は行の定義をやり直さずに行を 1 つ終えるので、
    // 0.887 までは \cellx 3,000 個 + \row 3,000 個 (33 KB) で 900 万セルを作り、タブが落ちた (0.877 のレビュー R1)
    tapCells += rowDef.cells.length;
    if (tapCells > DOC_TABLE_CELLS) throw new OfficeError(TABLE_CELLS_MSG);
    rowDef.cells.forEach((c, i) => {
      const r = rowDef.right[i];
      const last = i === rowDef.cells.length - 1;
      const side = (k: 't' | 'l' | 'b' | 'r') => c.brc[k] || rowDef.brd[k === 't' || k === 'b' ? k : (k === 'l' ? (i ? 'v' : 'l') : (last ? 'r' : 'v'))]
        || (k === 't' || k === 'b' ? rowDef.brd.h : null) || { w: 0, type: 0, ico: 0 };
      cells.push({ ...c, w: r - x, brc: { t: side('t'), l: side('l'), b: side('b'), r: side('r') } });
      x = r;
    });
    // 【変更 0.803】表の行にも、その前までの本文の段落の数 (セクションの境目と同じ数え方) を持たせる。節の先頭の表を前の節に入れないため
    blocks.push({ row: true, cells: rowCells, tap: { left: rowDef.left, cells, rowH: rowDef.rowH }, cpEnd: paraCount });
    rowCells = [];
    rows++;
  };
  const endSect = () => {
    flush();
    if (items.length) endPara('block');
    sects.push({ ...sect, cpEnd: paraCount, pitch: gridOn && gridPitch > 0 ? gridPitch / 20 : null });
    conts.push(sectCont);
  };
  // ---- 図 ----
  let pict: RtfPict | null = null;
  const pictByte = (b: number) => {
    const p = pict!;
    if (p.n >= p.bytes.length) { const nb = new Uint8Array(Math.max(1024, p.bytes.length * 2)); nb.set(p.bytes); p.bytes = nb; }
    p.bytes[p.n++] = b;
  };
  const svgUrl = (svg: string) => {
    if (urls.closed) return null;
    const u = URL.createObjectURL(new Blob([svg], { type: IMG_MIME.svg }));
    urls.push(u);
    return u;
  };
  // 図 (\pict) の終わり: 読んだ画像を本文の図か、図形の中の図にする
  const endPict = (p: RtfPict) => {
    // 本文の図と、図形の図 (脚注・テキストボックスの図は出さない)。【変更 0.417】図形の中の図 (図の枠の pib) は図形に持たせる
    const inShape = shapeStack.length > 0 && (st.dest === 'shpinst' || st.dest === 'sv');
    if (st.dest !== 'body' && !inShape) return;
    const data = p.bytes.subarray(0, p.n);
    const meta = p.type === 'emf' || p.type === 'wmf';
    // 大きさ (px)。\picwgoal は twip、\picw は画像なら画素、メタファイルなら 0.01 mm
    const px = (goal: number, raw: number, s: number) => (goal > 0 ? goal / 15 : (meta ? raw / 2540 * 96 : raw)) * s / 100;
    const w = px(p.goalW, p.picw, p.sx), h = px(p.goalH, p.pich, p.sy);
    const img: DocImg = { url: null, kind: p.type || 'unknown', w, h };
    // 【追加 0.803】切り抜き。0.766 までは読まず、切り抜いて示した図の外の所まで出した (0.723 のレビューの RTF 画像の切り抜き)。
    // 量は切り抜く前の大きさ (twip) に対するもので、拡縮も同じに掛ける
    if (p.cl || p.ct || p.cr || p.cb) {
      const c = { l: (p.cl || 0) / 15 * p.sx / 100, t: (p.ct || 0) / 15 * p.sy / 100, r: (p.cr || 0) / 15 * p.sx / 100, b: (p.cb || 0) / 15 * p.sy / 100 };
      if (w - c.l - c.r > 0 && h - c.t - c.b > 0) img.crop = c;
    }
    if (p.type === 'png' || p.type === 'jpeg') img.url = mediaFromBytes(data, urls, null).url;
    else if (p.type === 'dib') img.url = mediaFromBytes(dibToBmp(data), urls, null).url;
    else if (p.type === 'emf') {
      const v = Jtd.emfSvg(data, 0, data.length, EMF_RECORDS_RTF, true);
      if (v) img.url = svgUrl(v.svg);
    } else if (p.type === 'wmf') {
      // 置ける形 (placeable) の頭 22 バイトは外し、一太郎の図形と同じ "METAFILE" の包装 (48 バイト。+36・+40 が 0.01 mm の幅・高さ) を付ける
      let body = data;
      if (body.length > 22 && body[0] === 0xD7 && body[1] === 0xCD && body[2] === 0xC6 && body[3] === 0x9A) body = body.subarray(22);
      // EMF を包んだ WMF (注釈の WMFC に EMF が分けて入っている。Word が EMF の図の代わりに書く) は、中の EMF で描く。
      // 描けなければ、WMFC の注釈を外した WMF の命令で描く (一太郎の WMF の読み方は WMFC があると読まないので)
      const split = splitWmfc(body);
      if (split.emf) {
        const v = Jtd.emfSvg(split.emf, 0, split.emf.length, EMF_RECORDS_RTF, true);
        if (v) img.url = svgUrl(v.svg);
      }
      body = split.wmf;
      const ew = p.picw > 0 ? p.picw : Math.round(p.goalW * 2540 / 1440), eh = p.pich > 0 ? p.pich : Math.round(p.goalH * 2540 / 1440);
      if (!img.url && ew > 0 && eh > 0 && body.length >= 18) {
        const wrap = wmfWrap(body, ew, eh);
        const v = Jtd.wmfSvg(wrap);
        if (v) img.url = svgUrl(v.svg);
      }
    }
    images++;
    if (inShape) { const c = shapeStack[shapeStack.length - 1].ctx; if (!c.img && (c.props.shapeType === '75' || /^pib/.test(svName))) c.img = img; return; }
    flush();
    items.push({ img });
    lastR = null;
  };

  // ---- 制御語 ----
  const toggleOn = (has: boolean, v: number) => !has || v !== 0;
  // 制御語 1 つ (word、引数の有無 has、値 v) を今の状態に当てる
  const control = (word: string, has: boolean, v: number) => {
    if (st.dest === 'shpinst' && shapeStack.length) {   // 【追加 0.417】図形の位置
      const ctl = shapeStack[shapeStack.length - 1].ctx.ctl;
      const m = /^shp(left|top|right|bottom|z|wr|fblwtxt)$/.exec(word);
      if (m) ctl[m[1] === 'fblwtxt' ? 'below' : m[1]] = v;
      else if (/^shpbx(page|margin|column|ignore)$/.test(word)) ctl.bx = word.slice(5);
      else if (/^shpby(page|margin|para|ignore)$/.test(word)) ctl.by = word.slice(5);
      return;
    }
    if (st.dest === 'skip' || st.dest === 'shpinst' || st.dest === 'sn' || st.dest === 'sv' || st.dest === 'upr') return;
    if (st.dest === 'pict' && pict) {
      switch (word) {
        case 'pngblip': pict.type = 'png'; return;
        case 'jpegblip': pict.type = 'jpeg'; return;
        case 'emfblip': pict.type = 'emf'; return;
        case 'wmetafile': pict.type = 'wmf'; return;
        case 'dibitmap': pict.type = 'dib'; return;
        case 'wbitmap': pict.type = 'ddb'; return;
        case 'macpict': pict.type = 'pict'; return;
        case 'pmmetafile': pict.type = 'os2'; return;
        case 'picw': pict.picw = v; return;
        case 'pich': pict.pich = v; return;
        case 'picwgoal': pict.goalW = v; return;
        case 'pichgoal': pict.goalH = v; return;
        case 'picscalex': pict.sx = v || 100; return;
        case 'picscaley': pict.sy = v || 100; return;
        // 【追加 0.803】切り抜き (twip。正は内へ、負は外へ。RTF 1.9.1 の Picture Size, Scaling, and Cropping)
        case 'piccropl': pict.cl = v; return;
        case 'piccropt': pict.ct = v; return;
        case 'piccropr': pict.cr = v; return;
        case 'piccropb': pict.cb = v; return;
      }
      return;
    }
    if (st.dest === 'fonttbl') {
      if (word === 'f') { fontNo = v; fontCp = null; fontName = []; }
      else if (word === 'fcharset') fontCp = v === 1 ? null : (v === 0 || v === 2 ? 'windows-1252' : CHARSET_CP[v] || null);   // 0 (ANSI) は \ansicpg932 の文書でも Windows-1252
      else if (word === 'cpg') fontCp = cpgLabel(v) || fontCp;
      return;
    }
    if (st.dest === 'colortbl') {
      if (word === 'red' || word === 'green' || word === 'blue') {
        colorCur = colorCur || [0, 0, 0];
        colorCur[word === 'red' ? 0 : word === 'green' ? 1 : 2] = v;
      }
      return;
    }
    if (st.dest === 'skip:info' || st.dest.startsWith('info:')) {
      if (word === 'nofpages') info.pages = v;
      // 【追加 0.414】題名・作成者などの \u (0.405〜0.413 は読まずに、後ろの代わりの文字 (? など) を出していた)
      else if (word === 'u') { put(String.fromCharCode(v < 0 ? v + 65536 : v)); skip = st.uc; }
      else if (word === 'uc') st.uc = Math.max(0, v);
      else if (word === 'yr' || word === 'mo' || word === 'dy' || word === 'hr' || word === 'min') {
        const d = infoDate.get(st.dest) || [0, 1, 1, 0, 0];
        d[['yr', 'mo', 'dy', 'hr', 'min'].indexOf(word)] = v;
        infoDate.set(st.dest, d);
      }
      return;
    }
    const body = st.dest === 'body';
    switch (word) {
      // 文書
      case 'ansicpg': ansiCp = cpgLabel(v) || ansiCp; return;
      case 'mac': ansiCp = 'macintosh'; return;
      case 'pc': ansiCp = 'cp437'; return;
      case 'pca': ansiCp = 'cp850'; return;
      case 'deff': deff = v; st.fA = st.fE = v; return;
      case 'paperw': docSect.pgW = sect.pgW = v; return;
      case 'paperh': docSect.pgH = sect.pgH = v; return;
      case 'margl': docSect.mL = sect.mL = v; return;
      case 'margr': docSect.mR = sect.mR = v; return;
      case 'margt': docSect.mT = sect.mT = v; return;
      case 'margb': docSect.mB = sect.mB = v; return;
      // セクション
      case 'sectd': sect = { ...docSect }; gridOn = false; gridPitch = 0; sectCont = false; return;
      case 'sbknone': sectCont = true; return;   // 【追加 0.414】
      case 'sbkpage': case 'sbkcol': case 'sbkeven': case 'sbkodd': sectCont = false; return;
      case 'pgwsxn': sect.pgW = v; return;
      case 'pghsxn': sect.pgH = v; return;
      case 'marglsxn': sect.mL = v; return;
      case 'margrsxn': sect.mR = v; return;
      case 'margtsxn': sect.mT = v; return;
      case 'margbsxn': sect.mB = v; return;
      case 'cols': sect.cols = Math.max(1, v); return;
      case 'sectlinegrid': gridPitch = v; return;
      case 'sectspecifyl': case 'sectspecifycl': gridOn = true; return;
      case 'sect': if (body) endSect(); return;
      // 段落
      case 'pard': st.P = baseP(); ownP = true; st.inTable = false; return;
      case 'par': endPara('block'); return;
      case 'intbl': st.inTable = true; editP().inTable = true; return;
      case 'cell': endCell(); return;
      case 'nestcell': case 'nestrow': endPara('cell'); return;
      case 'row': endRow(); return;
      case 'ql': editP().jc = 0; return;
      case 'qc': editP().jc = 1; return;
      case 'qr': editP().jc = 2; return;
      case 'qj': editP().jc = 3; return;
      case 'qd': editP().jc = 4; return;
      case 'li': case 'lin': editP().indL = v; return;
      case 'ri': case 'rin': editP().indR = v; return;
      case 'fi': editP().indF = v; return;
      case 'sb': editP().spB = v; return;
      case 'sa': editP().spA = v; return;
      case 'sl': editP().line = v; return;
      case 'slmult': editP().mult = v === 1; return;
      case 'pagebb': editP().pbb = toggleOn(has, v); return;
      case 's': editP().istd = v; return;
      // 表の行の定義
      case 'trowd': if (!body) return; rowDef = { left: 0, rowH: 0, right: [], cells: [], brd: {} }; cellDef = newCell(); brc = null; return;
      case 'trleft': if (body) rowDef.left = v; return;
      case 'trrh': if (body) rowDef.rowH = v; return;
      case 'trbrdrt': case 'trbrdrl': case 'trbrdrb': case 'trbrdrr': case 'trbrdrh': case 'trbrdrv':
        brc = rowDef.brd[word.slice(6)] = newBrc(); return;
      case 'clbrdrt': case 'clbrdrl': case 'clbrdrb': case 'clbrdrr':
        brc = cellDef.brc[word.slice(6) as 't' | 'l' | 'b' | 'r'] = newBrc(); return;
      case 'brdrt': case 'brdrl': case 'brdrb': case 'brdrr': case 'brdrbtw': case 'brdrbar': case 'box': brc = newBrc(); return;   // 段落の罫線は描かない
      case 'brdrw': if (brc) brc.w = v * 0.4; return;   // twip → 1/8 pt
      case 'brdrcf': if (brc) brc.color = colors[v] || null; return;
      case 'clcbpat': cellDef.cb = colors[v] || null; return;
      case 'clcfpat': cellDef.cf = colors[v] || null; return;
      case 'clshdng': cellDef.pct = v; return;
      case 'clvertalt': cellDef.valign = 0; return;
      case 'clvertalc': cellDef.valign = 1; return;
      case 'clvertalb': cellDef.valign = 2; return;
      case 'cltxtbrl': case 'cltxtbrlv': case 'cltxtdtbrl': cellDef.vertical = true; return;
      case 'clmgf': cellDef.first = true; return;
      case 'clmrg': cellDef.merged = true; return;
      case 'clvmgf': cellDef.vmerge = true; cellDef.vrestart = true; return;
      case 'clvmrg': cellDef.vmerge = true; return;
      // 【修正 0.900】1 行のセルの定義は RTF_ROW_CELLS 個まで (Word の表は 63 列まで)。超えた分は足さない (R1)
      case 'cellx': if (!body) return; if (rowDef.cells.length >= RTF_ROW_CELLS) { cellDef = newCell(); brc = null; return; } cellShade(cellDef); rowDef.right.push(v); rowDef.cells.push(cellDef); cellDef = newCell(); brc = null; return;
      // 文字
      case 'plain': {
        const R = editR();
        Object.assign(R, baseR());
        st.fA = st.fE = deff; st.fmode = 0;
        return;
      }
      case 'b': editR().b = toggleOn(has, v); return;
      case 'i': editR().i = toggleOn(has, v); return;
      case 'strike': case 'striked': editR().strike = toggleOn(has, v); return;
      case 'caps': if (toggleOn(has, v)) editR().caps = true; else delete editR().caps; return;
      case 'scaps': if (toggleOn(has, v)) editR().smallCaps = true; else delete editR().smallCaps; return;
      case 'shad': if (toggleOn(has, v)) editR().shadow = true; else delete editR().shadow; return;
      case 'outl': if (toggleOn(has, v)) editR().outline = true; else delete editR().outline; return;
      case 'v': editR().vanish = toggleOn(has, v); return;
      case 'deleted': flush(); st.del = toggleOn(has, v); return;
      case 'ul': case 'uld': case 'uldash': case 'uldashd': case 'uldashdd': case 'ulw': case 'ulth': case 'ulwave': case 'ulhwave':
      case 'ulthd': case 'ulthdash': case 'ulldash': case 'ululdbwave':
        editR().u = toggleOn(has, v) ? 1 : 0; return;
      case 'uldb': editR().u = toggleOn(has, v) ? 3 : 0; return;
      case 'ulnone': editR().u = 0; return;
      case 'fs': editR().sz = v > 0 ? v : 24; return;
      case 'cf': editR().color = colors[v] || null; return;
      case 'highlight': case 'chcbpat': editR().hl = v ? colors[v] || null : null; return;
      case 'super': editR().va = 1; return;
      case 'sub': editR().va = 2; return;
      case 'nosupersub': editR().va = 0; return;
      case 'up': editR().va = v > 0 ? 1 : 0; return;
      case 'dn': editR().va = v > 0 ? 2 : 0; return;
      case 'loch': case 'hich': st.fmode = 1; return;
      case 'dbch': st.fmode = 2; return;
      case 'rtlch': case 'ltrch': st.fmode = 0; return;
      case 'f': case 'af': {
        if (word === 'af' && !st.fmode) return;   // \rtlch の後ろの \af は右から左の文字の書体
        flush();
        const name = fontName0(v);
        const R = editR();
        if (st.fmode === 2) { st.fE = v; R.fE = name; }
        else if (st.fmode === 1) { st.fA = v; R.fA = name; }
        else { st.fA = st.fE = v; R.fA = R.fE = name; }   // \loch・\dbch の無い RTF (Mac など) は 1 つの書体で両方
        return;
      }
      // 文字の代わりのもの
      case 'tab': flush(); put('\t'); return;
      case 'line': flush(); if (st.dest === 'body') { items.push({ br: true }); lastR = null; } else put('\n'); return;
      // 【変更 0.803】段区切り (\column) は次の段へ送る印にする (本文の表の外だけ。ほかは今までどおり改行)。0.766 までは改行と同じにし、
      // 2 段組の後半が同じ段の次の行に出た (0.680 のレビューの RTF 段区切り)
      case 'column': flush(); if (st.dest === 'body') { items.push(st.inTable ? { br: true } : { col: true }); lastR = null; } else put('\n'); return;
      case 'page': flush(); if (st.dest === 'body' && !st.inTable) { items.push({ page: true }); lastR = null; } return;
      case 'chftn': flush(); if (st.dest === 'body') { items.push({ note: ++noteNo, R: st.R }); lastR = null; sharedR.add(st.R); } return;
      case 'uc': st.uc = Math.max(0, v); return;
      case 'u': flush(); put(String.fromCharCode(v < 0 ? v + 65536 : v)); skip = st.uc; return;
      default:
        if (SYMBOL[word]) { flush(); put(SYMBOL[word]); return; }
        // 罫線の種類 (\brdrs・\brdrdb など)
        if (brc && /^brdr/.test(word) && word !== 'brdrsp') brc.type = BORDER_TYPE[word] ?? 1;
    }
  };
  // 組の頭の制御語 (行き先)。返り値が false なら普通の制御語として読む
  const destination = (word: string, starred: boolean) => {
    if (word === 'fonttbl' || word === 'colortbl') { st.dest = word; return true; }
    if (word === 'info') { st.dest = 'skip:info'; return true; }
    if (st.dest === 'skip:info') {
      if (INFO.has(word)) { st.dest = 'info:' + word; return true; }
      if (word === 'nofpages') return false;
      // 【追加 0.414】\upr は同じ項目の ANSI 版と Unicode 版 (\*\ud) の組。Unicode 版だけを読む (Word が ® などのある作成者に書く)
      st.dest = word === 'upr' ? 'upr' : 'skip';
      return true;
    }
    if (st.dest === 'upr') { st.dest = word === 'ud' ? (st.uprBack || 'skip:info') : 'skip'; return true; }
    // 【追加 0.769】本文の \upr (脚注などの ANSI 版と Unicode 版の組) も Unicode 版だけを読む。0.766 までは情報の組の中だけで見て、
    // 本文では両方を脚注にし、後ろの脚注の番号がずれた (0.740 のレビューの RTF 脚注の Unicode 二重表現)
    if (word === 'upr' && (st.dest === 'body' || st.dest === 'note' || st.dest === 'shptxt')) { flush(); st.uprBack = st.dest; st.dest = 'upr'; return true; }
    if (word === 'pict') {
      pict = { type: '', picw: 0, pich: 0, goalW: 0, goalH: 0, sx: 100, sy: 100, bytes: new Uint8Array(1024), n: 0, hi: -1 };
      pictOwner = stack.length;
      st.dest = 'pict';
      return true;
    }
    if (word === 'footnote') { flush(); noteBuf = ''; st.dest = 'note'; noteStart = stack.length; return true; }
    if (word === 'shp' || word === 'shpgrp') {   // 【変更 0.417】図形を読む
      flush();
      // 【0.952】図形のグループの入れ子は ODT_DEPTH (64) 段まで。それより深いもの (5,000 段など) は描く所で再帰が溢れたので読まない
      if (shapeStack.length >= ODT_DEPTH) { st.dest = 'skip'; return true; }
      st.shp = { inst: false };
      shapeStack.push({ ctx: { grp: word === 'shpgrp', ctl: {}, props: {}, children: [], text: '', textSz: 0, img: null }, depth: stack.length });
      return false;
    }
    if (st.dest === 'shpinst' && shapeStack.length) {
      if (word === 'sp') return true;
      if (word === 'sn') { st.dest = 'sn'; snBuf = ''; return true; }
      if (word === 'sv') { st.dest = 'sv'; svBuf = ''; svName = snBuf.trim(); svStart = stack.length; return true; }
    }
    if (word === 'shpinst') { if (st.shp) st.shp.inst = true; st.dest = 'shpinst'; return true; }
    if (word === 'shptxt') { st.dest = 'shptxt'; boxBuf = ''; boxSz = 0; boxStart = stack.length; return true; }
    if (word === 'shprslt') { if (st.shp?.inst) st.dest = 'skip'; return true; }
    if (word === 'shppict') return true;   // \* だが、図はここにある (\nonshppict が古い読み手への代わり)
    if (SKIP.has(word) || starred) { st.dest = 'skip'; return true; }
    return false;
  };
  let pictOwner = -1, noteStart = -1, boxStart = -1;
  // 【追加 0.417】読んでいる図形 (\shp・\shpgrp の組。depth は組の深さ)、図形の性質の名前と値、テキストボックスの文字の大きさ
  const shapeStack: { ctx: RtfShapeCtx; depth: number }[] = [];
  let snBuf = '', svBuf = '', svName = '', svStart = -1, boxSz = 0;
  let skip = 0;   // \u の後ろで飛ばす残りの文字

  // ---- 読む ----
  if (!(u8[0] === 0x7B && u8[1] === 0x5C && u8[2] === 0x72 && u8[3] === 0x74 && u8[4] === 0x66)) throw new OfficeError('RTF の文書として読めませんでした。');
  let i = 0, groupHead = false, starred = false;
  // 【追加 0.3761】制御語の文字は、同じ並びなら前に作った文字を使い回す (switch の比べが文字の中身でなく早く外れる・文字を作らない)。
  // 鍵は並びの番号 (hw) と長さ。番号がぶつかったら並びを比べ、違えばその場で作る
  const words = new Map<number, string>();
  const wordOf = (a: number, b: number, hw: number) => {
    const key = hw * 64 + (b - a);
    const w = words.get(key);
    if (w !== undefined) {
      let same = true;
      for (let k = a; k < b; k++) if (w.charCodeAt(k - a) !== u8[k]) { same = false; break; }
      if (same) return w;
    }
    let t = '';
    for (let k = a; k < b; k++) t += String.fromCharCode(u8[k]);
    // 物の鍵にした文字は JS の処理系が 1 つにまとめる (同じ字の並びの文字は 1 つ)。switch の比べがその場で決まる
    t = Object.keys({ [t]: 0 })[0];
    if (w === undefined) words.set(key, t);
    return t;
  };
  while (i < n) {
    const c = u8[i];
    if (c === 0x7B) {   // {
      // 【追加 0.857】深さの上限。閉じない「{」を並べたファイルで、1 個あたり約 160 バイトの状態を積み続け、11 MB のファイルでヒープが 1.6 GB 増えた (0.802 のレビューの D4)
      if (stack.length >= RTF_GROUP_DEPTH) throw new OfficeError('RTF の入れ子が深すぎます。');
      flush();
      skip = 0;
      stack.push(st);
      ownStack.push(ownP);
      ownRStack.push(ownR);
      st = { ...st };
      ownP = false;
      ownR = false;
      lastR = null;
      groupHead = true; starred = false;
      i++;
      continue;
    }
    if (c === 0x7D) {   // }
      flush();
      skip = 0;
      const was = st;
      if (was.dest === 'pict' && pict && stack.length === pictOwner) { const p = pict; pict = null; pictOwner = -1; st = stack.pop()!; ownP = ownStack.pop()!; ownR = ownRStack.pop()!; endPict(p); i++; continue; }
      if (was.dest === 'note' && stack.length === noteStart) { notes.push(noteBuf.replace(/^\s+|\s+$/g, '')); noteBuf = ''; noteStart = -1; }
      if (was.dest === 'shptxt' && stack.length === boxStart) {
        const t = boxBuf.trim();
        // 【変更 0.417】図形の中の文字は図形に持たせる (描けない所の図形の文字だけ、末尾にまとめる)
        if (shapeStack.length) { const c = shapeStack[shapeStack.length - 1].ctx; c.text = t; c.textSz = boxSz; } else if (t) txbx.push(t);
        boxBuf = ''; boxStart = -1;
      }
      if (was.dest === 'sv' && stack.length === svStart && shapeStack.length) { shapeStack[shapeStack.length - 1].ctx.props[svName] = svBuf.trim(); svStart = -1; }
      const shapeEnd = shapeStack.length && stack.length === shapeStack[shapeStack.length - 1].depth ? shapeStack.pop()!.ctx : null;
      if (was.dest === 'fonttbl' && fontNo >= 0 && fontName.length) { fonts.set(fontNo, { name: decode(fontCp || ansiCp, fontName).replace(/;$/, '').trim(), cp: fontCp }); }
      if (stack.length) { st = stack.pop()!; ownP = ownStack.pop()!; ownR = ownRStack.pop()!; }
      if (was.dest === 'fonttbl' && st.dest !== 'fonttbl') { fontNo = -1; fontName = []; }
      if (shapeEnd) {
        if (shapeStack.length) shapeStack[shapeStack.length - 1].ctx.children.push(shapeEnd);   // グループの中
        else if (st.dest === 'body') { const list = shapesOf(shapeEnd); if (list.length) { items.push({ shapes: list }); shapes += list.length; } }
        else if (shapeEnd.text) txbx.push(shapeEnd.text);
      }
      // 【追加 0.420】文書の外の組 ({\rtf1 …}) が閉じたら終わり。ワードパッドは最後の } の後ろに NUL (0x00) を 1 つ書くので、
      // 0.419 までは読み続けて本文の末尾に NUL を足し、縮小画像を作る SVG が XML として読めずにアイコンになっていた
      if (!stack.length) break;
      lastR = null;
      groupHead = false;
      i++;
      continue;
    }
    if (c === 0x5C) {   // \
      const d = u8[i + 1];
      if (d === undefined) break;
      const isAlpha = (x: number) => (x >= 0x61 && x <= 0x7A) || (x >= 0x41 && x <= 0x5A);
      if (isAlpha(d)) {
        let j = i + 1, hw = 0;
        while (j < n && isAlpha(u8[j]) && j - i < 34) { hw = (Math.imul(hw, 31) + u8[j]) | 0; j++; }
        const word = wordOf(i + 1, j, hw);
        let has = false, v = 0, neg = false;
        if (u8[j] === 0x2D && u8[j + 1] >= 0x30 && u8[j + 1] <= 0x39) { neg = true; j++; }
        while (j < n && u8[j] >= 0x30 && u8[j] <= 0x39) { v = v * 10 + (u8[j] - 0x30); has = true; j++; if (v > 1e10) v = 1e10; }
        if (neg) v = -v;
        if (u8[j] === 0x20) j++;
        i = j;
        if (word === 'bin') {   // 生のバイトが v 個続く
          const end = Math.min(n, i + Math.max(0, v));
          if (st.dest === 'pict' && pict) for (let k = i; k < end; k++) pictByte(u8[k]);
          i = end;
          groupHead = false;
          continue;
        }
        if (skip > 0 && word !== 'u') { skip--; groupHead = false; continue; }
        flush();
        if (groupHead) {
          groupHead = false;
          if (destination(word, starred)) { starred = false; continue; }
          starred = false;
        }
        control(word, has, v);
        continue;
      }
      // 記号 1 文字の制御
      i += 2;
      if (d === 0x27) {   // \'xx
        const hx = (x: number) => x >= 0x30 && x <= 0x39 ? x - 0x30 : ((x | 0x20) >= 0x61 && (x | 0x20) <= 0x66 ? (x | 0x20) - 0x57 : -1);
        const a = hx(u8[i]), b = hx(u8[i + 1]);
        if (a < 0 || b < 0) continue;
        i += 2;
        groupHead = false;
        if (skip > 0) { skip--; continue; }
        if (st.dest === 'fonttbl' || st.dest === 'colortbl') { text(a * 16 + b); continue; }
        if (st.dest === 'skip' || st.dest === 'pict' || st.dest === 'shpinst' || st.dest === 'skip:info') continue;
        pushByte(a * 16 + b);
        continue;
      }
      if (d === 0x2A) { starred = true; continue; }   // \* (groupHead のまま)
      groupHead = false;
      if (skip > 0) { skip--; continue; }
      if (d === 0x5C || d === 0x7B || d === 0x7D) { text(d); continue; }
      if (d === 0x7E) { flush(); put(' '); continue; }   // \~
      if (d === 0x5F) { flush(); put('‑'); continue; }   // \_
      if (d === 0x2D) continue;                                // \- (任意の改行位置)
      if (d === 0x0A || d === 0x0D) { control('par', false, 0); continue; }   // \ + 改行 = \par
      if (d === 0x09) { control('tab', false, 0); continue; }
      continue;
    }
    if (c === 0x0D || c === 0x0A) { i++; continue; }
    groupHead = false;
    if (st.dest === 'pict' && pict) {
      // 【変更 0.3761】図の 16 進の並びは、次の \ { } まで続けて読む (1 字ずつ読みの輪を回らない)
      let k = i;
      while (k < n) { const x = u8[k]; if (x === 0x5C || x === 0x7B || x === 0x7D) break; k++; }
      const p = (pict as RtfPict | null)!;   // 閉包の中で入れる値なので、型の絞り込みが null に寄る
      // 入る分 (字の数の半分) を先に用意して、その場で 16 進を読む (0.3541 までの pictHex と同じ読み方。16 進でない字は飛ばす)
      if (p.n + ((k - i) >> 1) + 1 > p.bytes.length) { const nb = new Uint8Array(Math.max(p.bytes.length * 2, p.n + ((k - i) >> 1) + 1024)); nb.set(p.bytes.subarray(0, p.n)); p.bytes = nb; }
      const out = p.bytes;
      let hi = p.hi, m = p.n;
      for (let q = i; q < k; q++) {
        const c1 = u8[q], c2 = c1 | 0x20;
        const v = c1 >= 0x30 && c1 <= 0x39 ? c1 - 0x30 : (c2 >= 0x61 && c2 <= 0x66 ? c2 - 0x57 : -1);
        if (v < 0) continue;
        if (hi < 0) hi = v; else { out[m++] = hi * 16 + v; hi = -1; }
      }
      p.hi = hi; p.n = m;
      i = k;
      continue;
    }
    if (skip > 0) { skip--; i++; continue; }
    if (c === 0x09) { flush(); put('\t'); i++; continue; }
    if (c < 0x20) { i++; continue; }   // 【追加 0.420】そのままの制御文字は本文の文字ではない (RTF の仕様)
    // 【追加 0.3761】本文・脚注・テキストボックスの ASCII の字の並びは、次の \ { } 改行・制御文字・8 ビットの字の手前までまとめて出す
    // (put に 1 字ずつ渡すと、9 MB の RTF で文字のつなぎ足しが数百万回になる)。2 バイト文字の 2 バイト目を待つ間は今までどおり 1 字ずつ
    if (c < 0x80 && !trail && (st.dest === 'body' || st.dest === 'note' || st.dest === 'shptxt')) {
      let k = i + 1;
      while (k < n) { const x = u8[k]; if (x < 0x20 || x >= 0x80 || x === 0x5C || x === 0x7B || x === 0x7D) break; k++; }
      flush();
      let t = '';
      for (let q = i; q < k; q += 4096) t += String.fromCharCode.apply(null, u8.subarray(q, Math.min(k, q + 4096)) as unknown as number[]);
      put(t);
      i = k;
      continue;
    }
    text(c);
    i++;
  }
  flush();
  if (items.length) endPara('block');
  if (cellParas.length || rowCells.length) endRow();
  sects.push({ ...sect, cpEnd: Infinity, pitch: gridOn && gridPitch > 0 ? gridPitch / 20 : null });
  conts.push(sectCont);
  joinContinuous(blocks, sects, conts);
  alignGrid(blocks);
  // 文書の属性
  const it = (k: string) => { const s = infoText.get('info:' + k); return s ? s.trim() : undefined; };
  // it は文書の情報 (\info) の文字、dt はその日時 (年・月・日・時・分)
  const dt = (k: string) => { const d = infoDate.get('info:' + k); return d?.[0] ? new Date(d[0], d[1] - 1, d[2], d[3], d[4]) : undefined; };
  const put2 = <K extends keyof DocProps>(k: K, v: DocProps[K] | undefined) => { if (v !== undefined && v !== '') info[k] = v; };
  put2('title', it('title')); put2('subject', it('subject')); put2('creator', it('author')); put2('lastModifiedBy', it('operator'));
  put2('created', dt('creatim')); put2('modified', dt('revtim'));
  return { blocks, sects, notes, txbx, data: null, mainLen: chars, info, stats: { chars, paragraphs: paraCount, rows, images, shapes, notes: notes.length, sections: sects.length } };
}

// 【追加 0.414】前に続けて始まるセクション (\sbknone。Word の「現在の位置から開始」) を、前のセクションとつなぐ。
// renderDoc はセクションごとに新しい用紙にするので、0.405〜0.413 は続けて始まるセクションのたびに改ページしていた
// (tests/rtf/P21lib.rtf は 172 か所が \sbknone で、117 枚になっていた)。Word は余白の違うセクションも同じ用紙に続けて組むので、
// 左右の余白の違いは段落の字下げ (表は左の位置) に移す。上下の余白は、Word でも次の用紙から効くので、つないだ固まりの頭のものを使う。
// 用紙の大きさ・段数・行送りが違うものは、今までどおり改ページする (renderDoc は 1 枚の用紙の中で段数を変えられない)
function joinContinuous(blocks: DocModel['blocks'], sects: DocSect[], conts: boolean[]) {
  const samePage = (a: DocSect, b: DocSect) => a.pgW === b.pgW && a.pgH === b.pgH && a.cols === b.cols && a.pitch === b.pitch;
  // 各セクションをつなぐ先 (つないだ固まりの頭のセクションの番号)
  const head = sects.map((_, k) => k);
  for (let k = 1; k < sects.length; k++) if (conts[k] && samePage(sects[head[k - 1]], sects[k])) head[k] = head[k - 1];
  if (head.every((g, k) => g === k)) return;
  // 余白の違いを字下げに移す。段落の cpEnd は段落の通し番号。表の行は、renderDoc と同じく前の段落のセクションに入れる
  let k = 0, last = -1;
  for (const b of blocks) {
    if (b.para || b.cpEnd !== undefined) last = b.cpEnd ?? last;   // 【変更 0.803】位置を持つ表の行も
    while (k < sects.length - 1 && last >= sects[k].cpEnd) k++;
    const base = sects[head[k]], s = sects[k];
    const dL = s.mL - base.mL, dR = s.mR - base.mR;
    if (!dL && !dR) continue;
    if (b.para) b.para.P = { ...b.para.P, indL: (b.para.P.indL || 0) + dL, indR: (b.para.P.indR || 0) + dR };
    else if (b.tap) b.tap.left = (b.tap.left || 0) + dL;
  }
  // セクションをつなぐ (固まりの頭に、固まりの最後の終わりの位置を持たせる)
  const out: DocSect[] = [];
  sects.forEach((s, i) => {
    if (head[i] === i) out.push({ ...s });
    else out[out.length - 1].cpEnd = s.cpEnd;
  });
  sects.splice(0, sects.length, ...out);
}
