import { EMF_RECORDS_RTF } from '../../common/limits';   // 【変更 0.9838】ほかの上限 (入れ子・セル) は rust/kernels/src/office/word/rtf.rs
import { setRtfFont, takeResult, withKernels } from '../../common/wasm/kernels';   // 【追加 0.9838】
import { cp437 } from '../../common/text/encoding';   // 【追加 0.769】RTF の 437 (DOS) の符号【変更 0.9972】common/zip から
import { OfficeError, IMG_MIME, TABLE_CELLS_MSG, mediaFromBytes } from '../common/prelude';
import { dibToBmp } from '../common/dib';
import { alignGrid, eqItems } from './reader';   // 【変更 0.953】.doc でも使うので doc へ移した
import { Jtd } from '../jtd/entry';
import { wmfWrap } from '../common/metafile';   // 【追加 0.3482】
import { shapesOf } from './rtf-shape';
import type { OfficeUrls } from '../common/prelude';
import type { RtfShapeCtx } from './rtf-shape';
import type { DocProps } from '../common/cfb';
import type { DocChp, DocImg, DocItem, DocModel, DocPap, DocPara, DocSect } from './model';   // 【変更 0.442】0.441 までは 09-doc から
import { splitWmfc } from '../../common/wmfc';   // 【変更 0.3351】DynaCAD の貼り付けた表も使うので common へ移した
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

// 【変更 0.9838】読む所 (字句・組・行き先・書体と色の表・段落と文字の書式・表の行の定義・セクション・図のバイト・図形の性質・脚注・
// テキストボックス・文書の情報) は rust/kernels/src/office/word/rtf.rs の rtf_read に移した (0.9837 までの TypeScript は tests/unit/ref/rtf-ts.ts)。
// ここは返った指図から物を組むだけ: 文字のコードページでのデコード (TextDecoder・DOS の表)、図を画像にする所、図形を描く物にする所、
// 本文の項目・段落・行を並べる所。書体の名前は rtf_read が読み終えた所で js_rtf_font (下の setRtfFont) を呼んでデコードする

const CP850_HI = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
export function oemText(cp: string, bytes: ArrayLike<number>) {   // OEM の文字コード (CP437・CP850) のバイト列を文字にする
  if (cp === 'cp437') return cp437(Uint8Array.from(bytes));
  let out = '';
  for (let i = 0; i < bytes.length; i++) { const b = bytes[i]; out += b < 0x80 ? String.fromCharCode(b) : CP850_HI[b - 0x80]; }
  return out;
}
/* バイトを 1 字ずつ (0〜255) の文字に */
function latin1(u8: Uint8Array, a: number, b: number) {
  let t = '';
  for (let q = a; q < b; q += 4096) t += String.fromCharCode.apply(null, u8.subarray(q, Math.min(b, q + 4096)) as unknown as number[]);
  return t;
}
type RtfImgSrc = { type: string; picw: number; pich: number; goalW: number; goalH: number; sx: number; sy: number; cl: number; ct: number; cr: number; cb: number; data: Uint8Array };   // RTF の画像 1 つ (大きさ・倍率・切り取り・中身)

// RTF を読み、Word と同じ形の文書 (DocModel) にする
export function readRtf(u8: Uint8Array, urls: OfficeUrls): DocModel & { info: DocProps; stats: Record<string, number> } {
  const decoders = new Map<string, TextDecoder>();
  const decode = (cp: string, bytes: Uint8Array) => {   // バイトを文字コードに合わせて文字にする
    if (cp === 'cp437' || cp === 'cp850') return oemText(cp, bytes);
    let d = decoders.get(cp);
    if (!d) {
      try { d = new TextDecoder(cp); } catch { d = new TextDecoder('windows-1252'); }
      decoders.set(cp, d);
    }
    return d.decode(bytes);
  };
  const names: string[] = [];   // 書体の名前 (rtf_read が数で指す)
  const { pool, v } = withKernels((k, put) => {
    setRtfFont((p, n, cp, cpn, semi) => {
      const mem = new Uint8Array(k.memory.buffer);
      let s = decode(latin1(mem, cp, cp + cpn), mem.slice(p, p + n));
      if (semi) s = s.replace(/;$/, '');
      s = s.trim();
      names.push(s);
      return (names.length - 1) * 2 + (s ? 0 : 1);
    });
    let rc: number;
    try { const w = put(u8); rc = k.rtf_read(w.ptr, w.len); } finally { setRtfFont(null); }
    if (rc === -1) throw new OfficeError('RTF の文書として読めませんでした。');
    if (rc === -2) throw new OfficeError('RTF の入れ子が深すぎます。');   // 【追加 0.857】
    if (rc === -3) throw new OfficeError(TABLE_CELLS_MSG);   // 【追加 0.900】
    const pool = takeResult(k);
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return { pool, v };
  });
  const utf8 = new TextDecoder();
  const str = (o: number, l: number) => utf8.decode(pool.subarray(o, o + l));
  // ---- 後ろの部分: 文書の情報・文字 (脚注・テキストボックス・情報)・符号と図の種類の名前 ----
  let i = 1;
  const infoAt = i;
  i += 8 * 7 + 1;
  const pieces: number[][] = [];
  for (let n = v[i++]; n > 0; n--) { const m = v[i++]; pieces.push(Array.from(v.subarray(i, i + m * 4))); i += m * 4; }
  const table = () => { const out: string[] = []; for (let n = v[i++]; n > 0; n--, i += 2) out.push(str(v[i], v[i + 1])); return out; };   // 文字の表を取り出す (頭に数)
  const labels = table(), types = table();
  const piece = (kind: number, a: number, b: number, c: number) =>   // 文字の切れ端 1 つ (種類ごとの読み方)
    kind === 0 ? latin1(u8, a, b) : kind === 1 ? decode(labels[c], pool.subarray(a, a + b)) : String.fromCharCode(a);
  const strs = pieces.map(p => { let s = ''; for (let q = 0; q < p.length; q += 4) s += piece(p[q], p[q + 1], p[q + 2], p[q + 3]); return s; });
  const emptyField = (instr: string, R: DocChp): DocItem[] => {
    const b = /^\s*(?:MACROBUTTON|GOTOBUTTON)\s+\S+\s+/i.exec(instr);
    if (b) return [{ text: instr.slice(b[0].length).trimEnd(), R }];
    return /^\s*EQ\b/i.test(instr) ? eqItems(instr.trim(), R) ?? [] : [];
  };
  // ---- 指図から組む ----
  const blocks: DocModel['blocks'] = [];
  const sects: DocSect[] = [];
  const conts: boolean[] = [];   // 【追加 0.414】セクションが前のセクションに続けて始まるか (\sbknone)。sects と同じ並び
  const notes: string[] = [];
  const txbx: string[] = [];
  let items: DocItem[] = [];
  let cellParas: DocPara[] = [], rowCells: DocPara[][] = [];
  let paraCount = 0, chars = 0, images = 0, rows = 0, shapes = 0;
  const rs: DocChp[] = [];
  const shapeCtx: RtfShapeCtx[] = [];
  const imgs: DocImg[] = [];
  const pCache = new Map<number, DocPap>();
  const pOf = (o: number, l: number): DocPap => { let p = pCache.get(o); if (!p) pCache.set(o, p = JSON.parse(str(o, l)) as DocPap); return { ...p }; };   // 段落の書式の写し (読んだものは覚えておく)
  const para = (P: DocPap, cell: boolean) => {   // 溜めた中身で段落を閉じる
    const pa: DocPara = { P, items };
    items = [];
    if (cell) cellParas.push(pa);
    else { blocks.push({ para: pa, cpEnd: paraCount }); paraCount++; }
  };
  const endCell = (P: DocPap) => { para(P, true); rowCells.push(cellParas); cellParas = []; };   // セルを閉じて行に足す
  const fontOf = (x: unknown) => (typeof x === 'number' ? names[x] ?? null : null);   // 書体の番号を名前に
  const svgUrl = (svg: string) => {   // SVG の一時の URL を作る
    if (urls.closed) return null;
    const u = URL.createObjectURL(new Blob([svg], { type: IMG_MIME.svg }));
    urls.push(u);
    return u;
  };
  let end = -1;
  while (i < v.length && end < 0) {
    switch (v[i]) {
      case 1: {   // 本文の文字
        if (v[i + 3] === 9) {   // 結果が空の欄: 命令から出す (EQ のルビなど、ボタンの表示の文字)
          for (const it of emptyField(strs[v[i + 4]], rs[v[i + 2]])) { items.push(it); chars += it.text?.length ?? 0; }
          i += 7; break;
        }
        const s = piece(v[i + 3], v[i + 4], v[i + 5], v[i + 6]);
        chars += s.length;
        if (v[i + 1]) items[items.length - 1].text += s;
        else items.push({ text: s, R: rs[v[i + 2]] });
        i += 7; break;
      }
      case 2: { const o = JSON.parse(str(v[i + 2], v[i + 3])); o.fA = fontOf(o.fA); o.fE = fontOf(o.fE); rs[v[i + 1]] = o; i += 4; break; }
      case 3: rs[v[i + 1]][v[i + 2] ? 'fE' : 'fA'] = v[i + 3] >= 0 ? names[v[i + 3]] : null; i += 4; break;
      case 4: para(pOf(v[i + 1], v[i + 2]), v[i + 3] === 1); i += 4; break;
      case 5: endCell(pOf(v[i + 1], v[i + 2])); i += 3; break;
      case 6: {   // 行の終わり
        if (items.length) endCell(pOf(v[i + 1], v[i + 2]));
        if (cellParas.length) { rowCells.push(cellParas); cellParas = []; }
        // 【変更 0.803】表の行にも、その前までの本文の段落の数 (セクションの境目と同じ数え方) を持たせる。節の先頭の表を前の節に入れないため
        blocks.push({ row: true, cells: rowCells, tap: JSON.parse(str(v[i + 3], v[i + 4])), cpEnd: paraCount });
        rowCells = [];
        rows++;
        i += 5; break;
      }
      case 7: {   // セクションの終わり
        if (items.length) para(pOf(v[i + 1], v[i + 2]), v[i + 3] === 1);
        sects.push({ ...JSON.parse(str(v[i + 4], v[i + 5])), cpEnd: paraCount });
        conts.push(v[i + 6] === 1);
        i += 7; break;
      }
      case 8: items.push({ br: true }); i++; break;
      case 9: items.push({ col: true }); i++; break;
      case 10: items.push({ page: true }); i++; break;
      case 11: items.push({ note: v[i + 1], R: rs[v[i + 2]] }); i += 3; break;
      case 12: {   // 図
        const o = v[i + 13], l = v[i + 14];
        const img = rtfImg({ type: types[v[i + 2]], picw: v[i + 3], pich: v[i + 4], goalW: v[i + 5], goalH: v[i + 6], sx: v[i + 7], sy: v[i + 8],
          cl: v[i + 9], ct: v[i + 10], cr: v[i + 11], cb: v[i + 12], data: pool.subarray(o, o + l) }, urls, svgUrl);
        images++;
        imgs.push(img);
        if (v[i + 1] === 0) items.push({ img });
        i += 15; break;
      }
      case 13: {   // 図形 (子は先に来る)
        const o = JSON.parse(str(v[i + 2], v[i + 3]));
        shapeCtx[v[i + 1]] = { grp: o.grp, ctl: o.ctl, props: o.props, children: (o.children as number[]).map(c => shapeCtx[c]),
          text: o.text >= 0 ? strs[o.text].trim() : '', textSz: o.textSz, img: o.img >= 0 ? imgs[o.img] : null };
        i += 4; break;
      }
      case 14: { const list = shapesOf(shapeCtx[v[i + 1]]); if (list.length) { items.push({ shapes: list }); shapes += list.length; } i += 2; break; }
      case 15: { const t = strs[v[i + 1]].trim(); if (t) txbx.push(t); i += 2; break; }
      case 16: notes.push(strs[v[i + 1]].trim()); i += 2; break;
      case 17: end = i; break;
      default: throw new RangeError('RTF の指図が読めません');
    }
  }
  // 終わり: 残りの段落・行と、最後のセクション
  const body = v[end + 4] === 1;
  if (body && items.length) para(pOf(v[end + 1], v[end + 2]), v[end + 3] === 1);
  if (body && (cellParas.length || rowCells.length)) {
    if (cellParas.length) { rowCells.push(cellParas); cellParas = []; }
    if (v[end + 7] === 1) throw new OfficeError(TABLE_CELLS_MSG);
    blocks.push({ row: true, cells: rowCells, tap: JSON.parse(str(v[end + 5], v[end + 6])), cpEnd: paraCount });
    rowCells = [];
    rows++;
  }
  sects.push({ ...JSON.parse(str(v[end + 8], v[end + 9])), cpEnd: Infinity });
  conts.push(v[end + 10] === 1);
  joinContinuous(blocks, sects, conts);
  alignGrid(blocks);
  // 文書の属性
  const info: DocProps = {};
  const INFO = ['title', 'subject', 'author', 'operator', 'creatim', 'revtim', 'company', 'manager'];
  // it は文書の情報 (\info) の文字、dt はその日時 (年・月・日・時・分)
  const it = (k: string) => { const s = v[infoAt + INFO.indexOf(k) * 7]; return s >= 0 && strs[s] ? strs[s].trim() : undefined; };
  const dt = (k: string) => { const q = infoAt + INFO.indexOf(k) * 7 + 1; return v[q] && v[q + 1] ? new Date(v[q + 1], v[q + 2] - 1, v[q + 3], v[q + 4], v[q + 5]) : undefined; };   // 文書の情報の日時
  const put2 = <K extends keyof DocProps>(k: K, x: DocProps[K] | undefined) => { if (x !== undefined && x !== '') info[k] = x; };   // 値のあるものだけを文書の情報に入れる
  put2('title', it('title')); put2('subject', it('subject')); put2('creator', it('author')); put2('lastModifiedBy', it('operator'));
  put2('created', dt('creatim')); put2('modified', dt('revtim'));
  const pages = v[infoAt + 8 * 7];
  if (!Number.isNaN(pages)) info.pages = pages;
  return { blocks, sects, notes, txbx, data: null, mainLen: chars, info, stats: { chars, paragraphs: paraCount, rows, images, shapes, notes: notes.length, sections: sects.length } };
}

// 図 (\pict) を画像にする。大きさ (px) は \picwgoal (twip) か、\picw (画像なら画素、メタファイルなら 0.01 mm) から
function rtfImg(p: RtfImgSrc, urls: OfficeUrls, svgUrl: (svg: string) => string | null): DocImg {
  const data = p.data;
  const meta = p.type === 'emf' || p.type === 'wmf';
  const px = (goal: number, raw: number, s: number) => (goal > 0 ? goal / 15 : (meta ? raw / 2540 * 96 : raw)) * s / 100;   // 画像の大きさ (px)。指定が無ければ元の大きさ
  const w = px(p.goalW, p.picw, p.sx), h = px(p.goalH, p.pich, p.sy);
  const img: DocImg = { url: null, kind: p.type || 'unknown', w, h };
  // 【追加 0.803】切り抜き。量は切り抜く前の大きさ (twip) に対するもので、拡縮も同じに掛ける (無い所は NaN)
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
  return img;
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
