import { OfficeError } from '../common/prelude';
import { JtdX } from './jtdx';
import type { JtdxBlock, JtdxPageSetup, JtdxPara, JtdxStyle } from './jtdx';
import type { Cfb } from '../common/cfb';
import type { JtdVector } from './entry';
import { jtdRead, jtdSheets, jtdExpandFigs, type JtdFigStore } from './wasm';   // 【追加 0.10652】(0.10731 jtdRead)
// 【追加 0.311】型。埋め込みの 1 件 (番号と中身)
export interface JtdPart { n: number; bytes: Uint8Array; }
/* 埋め込みの位置の手がかり (EmbeddingInfo・Frame の中身) */
export interface JtdLink { info: Uint8Array | null; frame: Uint8Array | null; box?: Uint8Array | null; figs?: JtdFigStore[]; expand?: [Uint8Array, Uint8Array] | null /* 【追加 0.18071】ExpandData の FDMVector と FDMIndex */; bg?: Uint8Array | null; note?: Uint8Array | null; lines?: Uint8Array | null; pageStyle?: Uint8Array | null; pageStyleHeader?: Uint8Array | null; hana?: Map<number, () => JtdVector | null>; }   // 【変更 0.1024】bg: /HtmlAdditionalData (ページの背景) (0.1025 note: /Footnote)   // 【変更 0.1020】box: /LayoutBox (文字枠の見た目)
// 【追加 0.12002】hana: 埋め込みの番号ごとに、その中の花子の元データから図を描く関数 (花子の図でなければ null を返す)
// 【変更 0.1023】figs: /FigureData の FDMVector ごとに [layout_data の番号 (main_data は null), FDMVector, FDMBitmap, FDMIndex (【追加 0.12581】main_data だけ)]
/* 一太郎のシート 1 枚。root: 根の /DocumentText のシート、dir: シートの格納庫の名前、bytes: その /DocumentText (無ければ null)、
 *  ole: OLE のシート (表示に対応していない)。【変更 0.460】root・ole (0.459 までは 1 枚目が根と決めていた) */
export interface JtdSheet { name: string; dir?: string; bytes: Uint8Array | null; root?: boolean; ole?: boolean; app?: string; }   // 【変更 0.477】app: OLE のシートのアプリケーション名
// 画像・図形・本文の字句の形は Jtd・JtdX (jtd・jtdx) が決めていて、まだ型を書いていないので any のまま受ける
// 【追加 0.12111】段落スタイル (/TextLayoutStyle) を、番号 (pst) の付いた段落と表の行に当てる。字の大きさ・書体・行送りは、文書が自分で決めていないときだけ使う。
//   0.11901〜0.12101 は、番号 1・2 の段落の字を 7 pt と決め打ちし、スタイル 1 か 2 の行送りを文書全体で 1 つだけ使っていた
export function applyStyles(blocks: JtdxBlock[], styles: Map<number, JtdxStyle>, fontPt = 10.5) {   // 【変更 0.12441】fontPt: 標準の字の大きさ (スタイルの前後の空きを字の数から mm にする)
  const para = (p: JtdxPara) => {
    const s = p.pst === undefined ? undefined : styles.get(p.pst);
    // 【追加 0.12491】文字スタイル (字の書式の id 1 の番号) の字の大きさ・書体。字が自分で持つ値の次、段落スタイルより先に使う
    for (const r of p.runs) {
      const c = r.style.cst === undefined ? undefined : styles.get(r.style.cst);
      if (!c) continue;
      if (c.sizePt !== undefined && r.style.sizePt === undefined) r.style.sizePt = c.sizePt;
      if (c.font !== undefined && r.style.font === undefined) r.style.font = c.font;
    }
    // 【追加 0.12501】行の書式の字の大きさ (TLV 01)。文字スタイルの次、段落スタイルより先に使う
    const g = p.grid?.[0];
    if (g) for (const r of p.runs) if (r.style.sizePt === undefined) r.style.sizePt = g;
    if (!s) return;
    p.look = s;
    for (const r of p.runs) {
      if (s.sizePt !== undefined && r.style.sizePt === undefined) r.style.sizePt = s.sizePt;
      if (s.font !== undefined && r.style.font === undefined) r.style.font = s.font;
      // 【追加 0.18041】段落スタイルの字の色は、字が自分の色を持たないときに使う。背景の色のある段落は、その色の上に (色の指定が無ければ) 白い字
      if (s.color !== undefined && r.style.color === undefined) r.style.color = s.color;
      if (s.bg !== undefined) { r.style.back = s.bg; r.style.color ??= '#ffffff'; }
    }
  };
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      para(b);
      if (!b.feed && b.look?.feed) b.feed = b.look.feed;
      // 【追加 0.12431】スタイルの字下げ。字の数で持つときの 1 字は、スタイルの字の大きさ (emPt。スタイルが大きさを持たなければ標準の字)
      // 【追加 0.12441】スタイルの段落の前後の空き。段落が自分の空き (0x22・0x23) を持たないときだけ使う。1/1024 字の 1 字はスタイルの字の大きさ
      const gap = b.look?.sp;
      if (gap && !b.sp) {
        const em = (b.look?.sizePt ?? fontPt) * 2540 / 72, mm = (u: number, v: number) => Math.round(u === 1 ? v : v / 1024 * em);
        b.sp = [mm(gap[0], gap[1]), mm(gap[2], gap[3])];
      }
      if (b.align === 'left' && b.look?.hAlign) b.align = b.look.hAlign;   // スタイルの揃え (段落が自分で中央・右にしていないとき)
      if (!b.indent && b.look?.indent) b.indent = b.look.sizePt !== undefined && !b.look.indent.mm ? { ...b.look.indent, emPt: b.look.sizePt } : b.look.indent;
      continue;
    }
    for (const row of b.rows) {
      const s = row.pst === undefined ? undefined : styles.get(row.pst);
      if (s?.feed && !row.feed) { row.feed = s.feed; row.tight = true; }
      for (const c of row.cells) c.paragraphs.forEach(para);
    }
  }
}
// 【追加 0.12061】図・枠の目印 (本文の at バイト目から) のすぐ後ろが、改行などでなく次の行の書式の記録 (001C 0010) かセルの記録 (001C 0030) か。形が合わなければ null。
//   目印は、記録 (001C 0000、長さ、…、001F) と物の印 (001C 0001 0007 …、001D、…、001E、…、001F) が続いた 27 単位。
//   一太郎の行の記録 (/LineMark) では、すぐ後ろが改行 (000A) の目印は 1 行を取り、記録が続く目印は次の行と同じ 1 行に入っている
export function anchorJoined(b: Uint8Array, at: number | undefined): boolean | null {
  if (at === undefined) return null;
  const w = (k: number) => at + k * 2 + 1 < b.length ? b[at + k * 2] * 256 + b[at + k * 2 + 1] : -1;   // 目印の頭から k 単位目
  const skip = (k: number) => { for (let n = 0; n < 64 && w(k) === 0x1c && w(k + 1) === 0 && w(k + 2) > 2; n++) k += w(k + 2); return k; };   // 種類 0 の記録 (長さは記録の全体) を飛ばす
  const k = skip(0);
  if (w(k) !== 0x1c || w(k + 1) !== 1 || w(k + 6) !== 0x1d || w(k + 8) !== 0x1e || w(k + 12) !== 0x1f) return null;
  const e = skip(k + 13);
  return w(e) === 0x1c && (w(e + 1) === 0x10 || w(e + 1) === 0x30);
}
// 【変更 0.10731】読む順 (断片の文書・本文の格納庫・書式付きの本文・用紙・柱・書体・文字枠・背景・脚注・枠の番号)、枠の文字の空の見分け、
// 埋め込み (Contents) の画像の見分け、図 (\x03EmbeddedPress) を EMF → WMF → DIB → JSSnapShot32 (GCI の SVG か、画像と文字) の順に試す所、
// 図形 (/FigureData) を本文の位置・文字枠に置く所、画像・図と本文の目印の結び付け (0.254 linkAnchors)、対応していない埋め込みの数 (0.6521)・
// 注意書き・数えは rust/kernels (jtd_read.rs。jtd-kernels.ts の jtdRead) に移した (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、
// なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。それぞれの説明も jtd_read.rs に移した。結果は 0.10652 までと同じ。
// 0.10652 までの TypeScript は tests/unit/ref/jtd-read-ts.ts に凍結してある。ここは流れを渡し、返った値で物を作るだけ
export function readJtd(bytes: Uint8Array | null, isFragments: boolean, boxBytes?: Uint8Array | null, embeds?: JtdPart[], link?: JtdLink | null, presses?: JtdPart[],
  viewStyles?: Uint8Array | null, fontBytes?: Uint8Array | null, headerBytes?: Uint8Array | null, lineMarkBytes?: Uint8Array | null, layoutStyle?: Uint8Array | null, pageMark?: Uint8Array | null) {   // 【変更 0.12201】pageMark: /PageMark   // 【変更 0.351】lineMarkBytes: /LineMark   // 【変更 0.260】viewStyles: 用紙 (/DocumentViewStyles) (0.261 fontBytes: /Font、0.267 headerBytes: /Header)
    // 【変更 0.254】link: { info, frame } (0.255 presses: 図形 [{ n, bytes }])   // 【変更 0.252】embeds: [{ n, bytes }] (埋め込みの番号と中身)
  const es = embeds || [], ps = presses || [];
  const r = jtdRead({ body: bytes, fragments: isFragments, boxText: boxBytes, info: link?.info, frame: link?.frame, box: link?.box, bg: link?.bg, note: link?.note,
    view: viewStyles, font: fontBytes, header: headerBytes, lineMark: lineMarkBytes, pageMark, embeds: es.map(e => e.n), presses: ps.map(p => p.n) });
  if ('error' in r) throw new OfficeError(r.error);
  const { tokens, blocks, boxes } = r;
  const formatted: any = r.formatted ? JtdX.formattedOf(r.formatted as never, link?.bg) : null;   // 【追加 0.260】書式付きの本文 { blocks, page, … } (読めないときは null)
  if (formatted && bytes && link?.lines) formatted.lines = JtdX.lines(bytes, link.lines);   // 【追加 0.12801】表の斜線などの、2 点を結ぶ線
  // 【追加 0.12211】用紙のスタイル。用紙がどれも同じスタイルなら、それを文書の用紙の設定にし、途中で変わるなら表 (sheets) を付ける
  if (formatted?.page) formatted.docByCount = !!formatted.page.byCount;   // 【追加 0.13151】用紙のスタイルに替える前の、文書の指定
  if (formatted?.page && formatted.blocks?.pageStyles && link?.pageStyle) {
    const nos: number[] = formatted.blocks.pageStyles, table = JtdX.pageStyles(viewStyles, link.pageStyle, link.pageStyleHeader);
    const one = table.get(nos[0]);
    const plain = (s: JtdxPageSetup) => !s.vertical && s.columns <= 1;
    if (nos.every(n => n === nos[0])) { if (one) formatted.page = one; }
    else if ([...table.values(), formatted.page].every(plain)) {   // 途中で変わる: 用紙ごとに組む (renderJtd)
      formatted.sheets = table.set(0, formatted.page);
      if (one) formatted.page = one;
    }
  }
  if (formatted) applyStyles(formatted.blocks || [], layoutStyle ? JtdX.styles(layoutStyle) : new Map(), formatted.page?.fontPt);   // 【変更 0.12501】段落スタイルの無い文書でも、行の書式の字の大きさを当てる
  const images: any[] = [], vectors: any[] = [];
  const snapTexts: { n: number; texts: any[] }[] = [];   // 【追加 0.268】図 (JSSnapShot32) の中の文字 [{ n, texts }]
  for (const i of r.embedOrder) {   // 埋め込みの画像 (番号順)
    const em = es[i], im: any = r.embed(em.n, em.bytes);
    if (im) { im.n = em.n; im.placement = null; images.push(im); }
  }
  // 【追加 0.12002】見た目の控えが無いか、読めない図 (n) を、その中の花子の元データから描く。bad: 「描けない」と数えられている
  const fromHana = (n: number, bad: boolean) => {
    const v: any = link?.hana?.get(n)?.();
    if (!v) return false;
    v.n = n; v.geometry = null;
    r.drawn(n, bad); vectors.push(v);
    return true;
  };
  for (const i of r.pressOrder) {   // 文字枠・図形 (番号順)
    const pr = ps[i], x = r.press(pr.n, pr.bytes);
    if (!x) { fromHana(pr.n, true); continue; }
    if ('snap' in x && !x.snap.vector && !x.snap.images?.length && !images.some(im => im.n === pr.n) && fromHana(pr.n, !x.snap.texts?.length)) continue;   // 控えに文字しか無いか、何も無い
    if ('vector' in x) { const v: any = x.vector; v.n = pr.n; v.geometry = null; vectors.push(v); }
    else if ('image' in x) { const im: any = x.image; im.n = pr.n; im.placement = null; images.push(im); }
    else {
      if (x.snap.images) for (const im of x.snap.images as any[]) { im.n = pr.n; im.placement = null; images.push(im); }
      if (x.snap.vector) { const g: any = x.snap.vector; g.n = pr.n; g.geometry = null; vectors.push(g); }
      else if (x.snap.texts) snapTexts.push({ n: pr.n, texts: x.snap.texts });
    }
  }
  for (const n of link?.hana?.keys() || []) if (!ps.some(p => p.n === n) && !images.some(im => im.n === n)) fromHana(n, false);   // 【追加 0.12002】控えの無い図
  // 図形 (/Frame の種類 4 の枠と /FigureData の FDMVector)
  if (link?.figs?.length) {
    const rows = r.figs(link.figs);
    if (rows) {
      const byFrame = new Map<number, any>();
      for (const [svg, id, x, y, w, h, fixed, width, height, mode, anchorByte] of rows) {
        const v: any = { format: 'fdm', width, height, svg, texts: [], unsupportedRecords: [], approximate: false, geometry: null, frameId: id };
        if (mode === 1) v.geometry = { index: -1, frameRef: id, x, y, width: w, height: h, vector: true, anchorByte };
        else if (mode === 2) { v.boxFrame = { x, y, w, h, fixed }; byFrame.set(id, v); }
        vectors.push(v);
      }
      if (formatted) formatted.figures = byFrame;
    }
  }
  if (formatted && link?.expand) formatted.expand = jtdExpandFigs(link.expand[0], link.expand[1]);   // 【追加 0.18071】
  const end = r.end();
  // 本文の参照位置と結び付けた画像 (placement)・図 (geometry、寸法の控え)。寸法の単位は 0.01mm
  for (const [vec, i, index, frameRef, x, y, width, height, anchorByte, ...crop] of end.place) {
    const g: any = { index, frameRef, x, y, width, height, vector: vec === 1, anchorByte };
    if (crop.length === 4) g.crop = crop;   // 【追加 0.12381】切り抜いた写真: 切る前の全体の幅・高さ、左・上で切った量
    if (vec) vectors[i].geometry = g; else images[i].placement = g;
  }
  // 【追加 0.12381】文字枠の中の絵は、文字枠の中の図形と同じ表 (枠の番号 → 物) に入れ、文字枠を置くときに一緒に置く (jtd-layout.ts の boxFigures)
  if (formatted && end.boxed.length) {
    const byFrame: Map<number, any> = formatted.figures || (formatted.figures = new Map());
    for (const [i, id, x, y, w, h] of end.boxed) if (!byFrame.has(id)) { images[i].boxFrame = { x, y, w, h, fixed: false, corner: true }; byFrame.set(id, images[i]); }
  }
  const anchors = end.anchors.map(i => tokens[i]);
  if (bytes && !isFragments) for (const t of anchors) { const j = anchorJoined(bytes, t.byteStart); if (j !== null) t.joined = j; }   // 【追加 0.12061】
  return { blocks, boxes, images, vectors, snapTexts, warnings: end.warnings, stats: end.stats, formatted, anchors };   // 【変更 0.260】formatted・anchors (画像の参照の並び) (0.268 snapTexts)
}
// 【追加 0.253】一太郎の「シート」(一太郎文書ファイル解析フォルダの jtd.js の readSheets を移した)。
// 1 枚目は根の /DocumentText、2 枚目からは /ObjectSheets/DocSheet/DOCS_nnnn/DocumentText。
// 【変更 0.10652】/ObjectSheets の SheetInfo・DocItemInfo・OleSheet/ItemInfo の読み (0.460 sheetsByInfo・0.477 OLE のシートの名前・
// 0.3143 格納庫の番号) は rust/kernels (jtd_sheets.rs の jtd_sheets。jtd-kernels.ts の jtdSheets) に移した
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 形の説明も jtd_sheets.rs に移した。結果は 0.10651 までと同じ。0.10651 までの TypeScript は tests/unit/ref/jtd-read-ts.ts に凍結してある。
// ここは格納庫の名前と中身 (DocumentText) を入れるだけ
// 一太郎の文書の中のシート (複数の文書) を並べる。シートの情報があればそれから、無ければ DOCS_ の格納庫の名前の順で。1 枚なら null
export function readJtdSheets(cfb: Cfb): { sheets: JtdSheet[]; active: number } | null {
  const names = cfb.sub('ObjectSheets', 'DocSheet');
  const texts = names.map(d => cfb.at('ObjectSheets', 'DocSheet', d, 'DocumentText'));
  const r = jtdSheets(cfb.at('ObjectSheets', 'SheetInfo'), cfb.at('ObjectSheets', 'DocSheet', 'DocItemInfo'), cfb.at('ObjectSheets', 'OleSheet', 'ItemInfo'),
    names.map((name, i) => ({ name, doc: !!texts[i] })));
  if (!r) return null;
  const sheets: JtdSheet[] = r.sheets.map(s => {
    const x = s as unknown as JtdSheet;
    if (s.dir !== undefined) { const i = s.dir; x.dir = names[i]; x.bytes = texts[i] || null; }
    else if (s.ole && !('app' in s)) x.app = undefined;   // OLE のシートの項目が読めないときも app の鍵は置く (前と同じ形)
    return x;
  });
  return { sheets, active: r.active };
}
