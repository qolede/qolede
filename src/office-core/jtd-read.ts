import { OfficeError } from './prelude';
import { Jtd } from './jtd';
import type { JtdToken } from './jtd';
import { JtdX } from './jtdx';
import type { JtdxBlocks, JtdxHeader, JtdxTextBox } from './jtdx';
import { JtdFig } from './jtd-figure';
import type { Cfb } from './cfb';
import { jtdSheets } from './jtd-kernels';   // 【追加 0.10652】
// 【追加 0.311】型。埋め込みの 1 件 (番号と中身)
export interface JtdPart { n: number; bytes: Uint8Array; }
/** 埋め込みの位置の手がかり (EmbeddingInfo・Frame の中身) */
export interface JtdLink { info: Uint8Array | null; frame: Uint8Array | null; box?: Uint8Array | null; figs?: [number | null, Uint8Array, Uint8Array | null][]; bg?: Uint8Array | null; note?: Uint8Array | null; }   // 【変更 0.1024】bg: /HtmlAdditionalData (ページの背景) (0.1025 note: /Footnote)   // 【変更 0.1020】box: /LayoutBox (文字枠の見た目)
// 【変更 0.1023】figs: /FigureData の FDMVector ごとに [layout_data の番号 (main_data は null), FDMVector, FDMBitmap]
/** 一太郎のシート 1 枚。root: 根の /DocumentText のシート、dir: シートの格納庫の名前、bytes: その /DocumentText (無ければ null)、
 *  ole: OLE のシート (表示に対応していない)。【変更 0.460】root・ole (0.459 までは 1 枚目が根と決めていた) */
export interface JtdSheet { name: string; dir?: string; bytes: Uint8Array | null; root?: boolean; ole?: boolean; app?: string; }   // 【変更 0.477】app: OLE のシートのアプリケーション名
// 画像・図形・本文の字句の形は Jtd・JtdX (jtd・jtdx) が決めていて、まだ型を書いていないので any のまま受ける
export function readJtd(bytes: Uint8Array | null, isFragments: boolean, boxBytes?: Uint8Array | null, embeds?: JtdPart[], link?: JtdLink | null, presses?: JtdPart[],
  viewStyles?: Uint8Array | null, fontBytes?: Uint8Array | null, headerBytes?: Uint8Array | null, lineMarkBytes?: Uint8Array | null) {   // 【変更 0.351】lineMarkBytes: /LineMark   // 【変更 0.260】viewStyles: 用紙 (/DocumentViewStyles) (0.261 fontBytes: /Font、0.267 headerBytes: /Header)
    // 【変更 0.254】link: { info, frame } (0.255 presses: 図形 [{ n, bytes }])   // 【変更 0.252】embeds: [{ n, bytes }] (埋め込みの番号と中身)
  const warnings: string[] = [];
  // 【追加 0.251】本文の流れが無い・空の壊れた文書 (コードレビュー_0250 の R11)
  if (!bytes || !bytes.length) throw new OfficeError('一太郎文書として読めませんでした (本文が見つかりません)。');
  let tokens: any[], formatted: any = null, allBoxes: JtdxTextBox[] = [];   // 【追加 0.260】formatted: 書式付きの本文 { blocks, page } (読めないときは null)
  if (isFragments) {
    const fr = Jtd.fragments(bytes);
    if (!fr.length) throw new OfficeError('一太郎文書として読めませんでした (本文が見つかりません。一太郎 8 より前の形式・圧縮形式などには対応していません)。');
    tokens = fr.flatMap(Jtd.parse);
    warnings.push('本文の断片から拾い集めたため、文字の欠け・重なり・順序の違いがあるかもしれません。');
  } else {
    // 【変更 0.260】本文のブロック格納庫 (SsmgV.01) を、末尾のディレクトリの順に組み立て直してから読む (jtd_ezpz.js)。
    // 0.259 までは格納庫を先頭から一続きに読んでいたので、ブロックが順番どおりに並んでいない文書では文字が入れ替わるおそれがあった
    let whole = bytes;
    try { whole = JtdX.normalize(bytes); } catch (e) { console.warn('一太郎の本文のブロック:', e); }
    tokens = Jtd.parse(whole);
    try {
      const fb = JtdX.parseBlocks(bytes, lineMarkBytes);   // 【変更 0.351】LineMark の行で改行 (確かめられたときだけ)
      if (fb) {
        let fonts: Map<number, string> = new Map();   // 【追加 0.261】書体の番号 → 書体名
        try { fonts = JtdX.fonts(fontBytes); } catch (e) { console.warn('一太郎の書体の表:', e); }
        formatted = { blocks: fb, page: (viewStyles && JtdX.pageSetup(viewStyles)) || null, fonts };
        // 【追加 0.267】ページ番号の書式。【変更 0.1019】柱 (ヘッダー・フッター) の場所 k に /Header の k − 1 番のサブの中身を付ける。
        // 中身の無い柱は出さない (0.267〜0.1018 は場所 1 のページ番号だけで、中身が読めないときは "- ? -" にしていた)
        if (formatted.page && formatted.page.headers.length) {
          let texts = new Map<number, JtdxBlocks>();
          try { texts = JtdX.headerTexts(headerBytes); } catch (e) { console.warn('一太郎の柱:', e); }
          formatted.page.headers = formatted.page.headers.filter((hd: JtdxHeader) => (hd.blocks = texts.get(hd.place - 1) || null));
        }
        // 【追加 0.1020】文字枠 (/LayoutBoxText・/LayoutBox・/Frame の種類 2)。位置と大きさの読めた枠だけを用紙に置く
        if (boxBytes && link && link.frame) {
          try { allBoxes = JtdX.textBoxes(boxBytes, link.box, link.frame); } catch (e) { console.warn('一太郎の文字枠:', e); }
          formatted.textBoxes = allBoxes.filter(b => b.frame && b.frame.w > 0 && b.frame.h > 0 && (b.border || b.blocks.length));
        }
        // 【追加 0.1024】ページの背景
        if (link?.bg) { try { formatted.background = JtdX.background(link.bg); } catch (e) { console.warn('一太郎のページの背景:', e); } }
        // 【追加 0.1025】脚注
        if (link?.note) { try { formatted.footnotes = JtdX.footnotes(link.note); } catch (e) { console.warn('一太郎の脚注:', e); } }
        // 【追加 0.1020】用紙に固定した枠 (画像・図形・文字枠) の番号
        // 【追加 0.1022】回り込みの枠 (語 25 に 0x80・0x100・0x200 のどれかがあり 4 が無い) の番号
        // 【追加 0.3145】右寄せの枠 (語 9 が 2) の番号
        if (link?.frame) {
          try { const fr = JtdX.frames(link.frame); formatted.fixedFrames = fr.filter(f => f.fixed).map(f => f.id); formatted.textFrames = fr.filter(f => f.onText && !f.fixed).map(f => f.id); formatted.wrapFrames = fr.filter(f => f.wrap & 0x380 && !(f.wrap & 4)).map(f => f.id); formatted.rightFrames = fr.filter(f => f.hAlign === 2 && !f.fixed).map(f => f.id); }
          catch (e) { console.warn('一太郎の枠:', e); }
        }
      }
    } catch (e) { console.warn('一太郎の書式:', e); formatted = null; }
  }
  const blocks: any[] = Jtd.paragraphs(tokens);   // 段落・表 (表は rows を持つ。型は jtd を詰めるときに決める)
  let boxes: any[] = [];
  if (boxBytes?.length) {
    try { boxes = Jtd.layoutBoxes(boxBytes).filter((b: any) => !Jtd.blank(Jtd.textOf(b.blocks))); } catch (e) { console.warn('一太郎の枠の文字:', e); }
  }
  // 【追加 0.252】埋め込みの画像 (番号順。0.254 で PNG・GIF も)。合わないものは数だけ数えて注意書きに出す
  const images: any[] = [];
  const unread: number[] = [];   // 【変更 0.6521】Contents を読めなかった埋め込みの番号 (数は図 (\x03EmbeddedPress) を見てから決める)
  for (const em of (embeds || []).toSorted((a, b) => a.n - b.n)) {
    let im: any = null;
    try { im = Jtd.embeddedImage(em.bytes); } catch { im = null; }
    if (im) { im.n = em.n; im.placement = null; images.push(im); } else unread.push(em.n);
  }
  // 【追加 0.255】文字枠・図形 (番号順)。読めないものは数だけ数える
  const vectors: any[] = [];
  const snapTexts: { n: number; texts: any[] }[] = [];   // 【追加 0.268】図 (JSSnapShot32) の中の文字 [{ n, texts }]
  let badVectors = 0;
  for (const pr of (presses || []).toSorted((a, b) => a.n - b.n)) {
    let v: any = null;
    try { v = Jtd.parseEmbeddedPress(pr.bytes); } catch { v = null; }
    if (v) { v.n = pr.n; v.geometry = null; vectors.push(v); continue; }
    // 【追加 0.275】WMF の描画命令がそのまま入っている図
    try { v = Jtd.wmfSvg(pr.bytes); } catch (e) { console.warn('一太郎の図 (WMF):', e); v = null; }
    if (v) { v.n = pr.n; v.geometry = null; vectors.push(v); continue; }
    // 【追加 0.262】図形ではなくビットマップ (DIB) が入っているもの。本文の位置は未確認なので、画像の一覧 (本文の後ろ) に出す
    let dib: any = null;
    try { dib = Jtd.embeddedDib(pr.bytes); } catch { dib = null; }
    if (dib) { dib.n = pr.n; dib.placement = null; images.push(dib); continue; }
    // 【追加 0.268】JSSnapShot32 (GCI) の画像と文字。線・図形はまだ描かないので、文字は本文の後ろに一覧で出す
    let snap: any = null;
    try { snap = Jtd.snapshot32(pr.bytes); } catch { snap = null; }
    if (snap) {
      // 同じ埋め込みの Contents から画像を取り出せたときは、スナップショットの画像は同じ絵の描き直しなので出さない (二重になる)
      if (!images.some(im => im.n === pr.n)) for (const im of snap.images) { im.n = pr.n; im.placement = null; images.push(im); }
      // 【追加 0.270】線・図形・文字を SVG にできたら、ほかの図形 (EMF) と同じ扱いで出す (本文の位置に結べればそこへ、
      // 結べなければ本文の後ろの「文字枠・図形」の一覧)。そのときは「図の中の文字」の一覧には出さない (二重になる)
      let g: any = null;
      try { g = Jtd.gciSvg(pr.bytes); } catch { g = null; }
      if (g) { g.n = pr.n; g.geometry = null; vectors.push(g); continue; }
      if (snap.texts.length) snapTexts.push({ n: pr.n, texts: snap.texts });
      if (!snap.images.length && !snap.texts.length) badVectors++;
      continue;
    }
    badVectors++;
  }
  // 【変更 0.6521】Contents が画像でなくても、同じ埋め込みの図 (\x03EmbeddedPress) を描けたものは数えない (OLE の図・花子の図などは
  // Contents が元のアプリの形で、見た目は図の方にある)。0.6520 までは図を描けていても「対応していない形式」に数えていた
  const drawn = new Set<number>([...vectors.map(v => v.n), ...images.map(im => im.n), ...snapTexts.map(t => t.n)]);
  const unsupported = unread.filter(n => !drawn.has(n)).length;
  if (unsupported) warnings.push('埋め込みのうち ' + unsupported + ' 個は対応していない形式 (JPEG・PNG・GIF・EMF 以外の画像・図・OLE オブジェクトなど) のため表示していません。');
  if (badVectors) warnings.push('文字枠・図形のうち ' + badVectors + ' 個は対応していない形か壊れているため表示していません。');
  // 【追加 0.1023】図形 (/Frame の種類 4 の枠と /FigureData の FDMVector)。本文に目印が 1 つだけある枠は本文の位置に (geometry)、
  // 文字枠の文字に目印のある枠はその文字枠の中に (formatted.figures、枠の番号 → 図形) 置く。どちらでもないものは末尾の一覧に出る
  if (link?.frame && link.figs && link.figs.length) {
    try {
      const frames = JtdX.frames(link.frame);
      if (!allBoxes.length && boxBytes) { try { allBoxes = JtdX.textBoxes(boxBytes, link.box, link.frame); } catch { allBoxes = []; } }
      const boxAnchors: [number, number[]][] = allBoxes.flatMap(b => (b.anchors?.length ? [[b.layout, b.anchors] as [number, number[]]] : []));   // 【変更 0.3411】! (非 null 断言) を外した (コードレビュー 0.2905 の N-1)
      const inBox = new Set(boxAnchors.flatMap(([, ids]) => ids));
      const byFrame = new Map<number, any>();
      // 【変更 0.3411】枠の番号 → 本文の目印。0.3410 までは枠ごとに本文の全字句を見ていた (枠の数 × 字句の数。コードレビュー 0.2905 の N-3)
      const anchorsOf = new Map<number, JtdToken[]>();
      for (const t of tokens) if (t.kind === 'imageAnchor' && t.frameRef !== undefined) { const l = anchorsOf.get(t.frameRef); if (l) l.push(t); else anchorsOf.set(t.frameRef, [t]); }
      for (const ff of JtdFig.frameFigures(frames, link.figs, boxAnchors)) {
        const f = ff.frame;
        const v: any = { format: 'fdm', width: Math.max(1, f.w / 100 * 96 / 25.4), height: Math.max(1, f.h / 100 * 96 / 25.4), svg: ff.svg, texts: [], unsupportedRecords: [], approximate: false, geometry: null, frameId: f.id };
        if (!inBox.has(f.id)) {
          const at = anchorsOf.get(f.id) || [];
          if (at.length === 1) v.geometry = { index: -1, frameRef: f.id, x: f.x, y: f.y, width: f.w, height: f.h, vector: true, anchorByte: at[0].byteStart };
        } else { v.boxFrame = { x: f.x, y: f.y, w: f.w, h: f.h, fixed: f.fixed }; byFrame.set(f.id, v); }
        vectors.push(v);
      }
      if (formatted) formatted.figures = byFrame;
    } catch (e) { console.warn('一太郎の図形:', e); }
  }
  // 【追加 0.254】本文の参照位置と結び付ける (確かなものだけ)
  if (link && (images.length || vectors.length)) { try { Jtd.linkAnchors(link.info, link.frame, images, tokens, vectors); } catch (e) { console.warn('一太郎の画像の位置:', e); } }
  const text = Jtd.textOf(blocks);
  if (!text.trim() && !boxes.length && !images.length) warnings.push('本文の文字を取り出せませんでした (原本が空とは限りません)。');
  const stats = {
    chars: text.replace(/[\s​]/g, '').length,
    ruby: tokens.filter(t => t.kind === 'skipped' && t.selector === 0x82).length,
    tables: blocks.filter(b => b.rows).length,
    pageBreaks: blocks.filter(b => b.page).length,
    boxes: boxes.length,
    images: images.length,   // 【追加 0.252】
    placed: images.filter(im => im.placement).length,   // 【追加 0.254】本文の位置に入れた画像
    vectors: vectors.length,   // 【追加 0.255】文字枠・図形
    unsupported
  };
  return { blocks, boxes, images, vectors, snapTexts, warnings, stats, formatted, anchors: tokens.filter(t => t.kind === 'imageAnchor') };   // 【変更 0.260】formatted・anchors (画像の参照の並び) (0.268 snapTexts)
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
