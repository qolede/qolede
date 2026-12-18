import { CAD_EXPAND_CALLS, CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES, CAD_EXPAND_ONE_ENTITIES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { CadArc, CadBlock, CadEntity, CadCircle, CadDimension, CadDocument, CadEllipse, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, EntityProperties, ownEntry, PaperLayout, Point2D } from './model';
// =================================================================================================
/**
 * DxfReader と DwgReader (ほかの CAD の読み取りも) が共に使う後始末。
 * 読み取った図形について、寸法の文字の重なりを消し、縦書きの文字のスタイルを当て、
 * 用紙のレイアウトを見つけ、ブロックを展開する。
 */
/** ブロック名 → ブロック (【追加 0.310】型) */
export type CadBlocks = Record<string, CadBlock>;

export class DocumentPostProcessor { // mathacad/reader/DocumentPostProcessor.java
  // 【追加 0.294】TypeScript のための値の宣言 (静的な値。式の展開の数を数える)
  declare static _expandOut: number;
  declare static _expandCallCount: number;
  static _inFix = false;
  /** 【追加 0.1234】裏返して置いた部分図の文字を、字は裏返さず向き (基線) だけ裏返す (JWW。Jw_cad の描き方。jww-tools の扱いと同じ) */
  static _textUnmirrored = false;
  static owners: WeakMap<CadEntity, string[]> | null = null;   // 【追加 0.974】SXF: 入れ子の配置で展開した図形ごとに、配置のレイヤを控える (描く側が使う)   // 【追加 0.974】用紙に固定する SXF の記号を置いている最中 (下の emit)
  static clips: WeakMap<CadEntity, Point2D[][]> = new WeakMap();
  /** 【追加 0.8361】置いた先の座標で窓の外の図形を写さない見分け (用紙のビューポートで使う。ふだんは null)。cull が undefined なら写す、
   *  null なら写さない、図形 (印) を返したらその印を代わりに置く。seen は「見分けずに写した図形がある」を知らせる。
   *  入れ子の挿入を 1 つの挿入にまとめた (置いた先の座標になった) 所だけで見分ける (縦横の尺度が違う親の中・SXF の固定の記号の中は見分けない) */
  static placedCull: { cull(e: CadEntity, ins: CadInsert, blk: CadBlock): CadEntity | null | undefined; seen(): void } | null = null;
  static _placedOff = 0;
  // 【追加 0.3436】反転した切り抜き (境界の内を消して外を残す) の多角形。clips の中の多角形のうち、これに入っているものは外を残す
  static invClips: WeakSet<Point2D[]> = new WeakSet();
  static mapClip(poly: Point2D[], f: (q: Point2D) => Point2D): Point2D[] {
    const out = poly.map(f);
    if (this.invClips.has(poly)) this.invClips.add(out);
    return out;
  }   // 【追加 0.1185】展開した図形ごとの切り抜きの境界 (置いた先の座標。入れ子なら外側も)。本体が描くときに切り抜く
  static placements: WeakMap<CadEntity, CadInsert[]> | null = null;   // 【追加 0.1100】入れ子の配置で展開した図形ごとに、通った配置 (内側から外へ。置き場所ごとに別のもの) を控える (SXF の属性を押す側が使う)
  declare static _expandCut: boolean;   // 【追加 0.952】1 回の展開で上限 (呼び出し・図形の数・深さ) に当たった
  // -------------------------------------------------------------------------------------------------
  /**
   * どこからも参照されない寸法ブロックを展開して足した文字のうち、前にある文字と同じ文で
   * 近くにあるもの (または差が 1% 未満の数) を消す (同じ測った値が二重に出るのを防ぐ)。
   * 近さの閾値は文字の高さの 5 倍 (大きな文字ほど広く見る)。
   * 対象と比べ方の詳しいことは下の【修正 0.872】・【性能改善 0.185】を見る。
   */
  // 【修正 0.872】消すのは「どこからも参照されない寸法ブロックを展開して足した文字」(entities の addedFrom 番目から後ろ) だけにした (0.848 のレビュー C3)。
  // 0.871 までは図面の直下の文字の全部 (JWW は全部の文字) が対象で、高さの 5 倍より近くにある同じ文字と、差が 1% 未満の数を消していた。
  // 表で上下に並ぶ同じ文字 (「〃」「D13」、小計と内訳が同じ値の行)、数表で隣り合う近い数 (「12.345」と「12.401」) が黙って欠けた
  // (見本の Test5.dxf は TEXT 43 個のうち 6 個、mensekihyo.jww は 48 個のうち 4 個)。足した文字は、今までどおり前にあるどの文字とも比べる
  static deduplicateDimensionTexts(entities: CadEntity[], addedFrom: number): void {
    if (!(addedFrom < entities.length)) return;   // 足した図形が無ければ、消すものも無い
    const added = new Set<CadEntity>();
    for (let i = Math.max(0, addedFrom); i < entities.length; i++) added.add(entities[i]);
    const texts = entities.filter((e): e is CadText => e instanceof CadText && !!e.text());
    const n = texts.length;
    if (n < 2) return;
    const canRemove = new Uint8Array(n);
    let anyAdded = false;
    for (let i = 0; i < n; i++) if (added.has(texts[i])) { canRemove[i] = 1; anyAdded = true; }
    if (!anyAdded) return;
    // 【性能改善 0.185】0.184 までは全部の組を比べていた (文字 2 万件で 30 秒ほど。図面の
    // 解析の制限時間を超えることがあった)。結果は変えずに、比べる相手を近くのものに絞る。
    //   ・C = 文字の高さの 95 パーセンタイル × 5 の升目に分ける。両方とも高さ × 5 が C 以下
    //     (= 閾値が C 以下) の組は、隣り合う升目 (3 × 3) の中にしかいない。
    //   ・高さ × 5 が C を超える文字 (と位置・高さが数でないもの) は「大」として、
    //     どの文字とも比べる (数は全体の 5% ほど)。
    //   ・比べる順番 (i が小さい方から、相手も小さい順) は 0.184 と同じにしてある。
    const px = new Float64Array(n), py = new Float64Array(n), hh = new Float64Array(n), str: string[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const t = texts[i], p = t.effectivePosition();
      px[i] = p.x; py[i] = p.y; hh[i] = Math.max(t.height(), 0.001); str[i] = t.text();
    }
    const hs: number[] = [];
    for (let i = 0; i < n; i++) if (Number.isFinite(hh[i])) hs.push(hh[i]);
    hs.sort((a, b) => a - b);
    const C = hs.length ? hs[Math.floor((hs.length - 1) * 0.95)] * 5 : NaN;
    const isBig = (i: number) => !(hh[i] * 5 <= C) || !Number.isFinite(px[i]) || !Number.isFinite(py[i]) || !Number.isFinite(px[i] / C) || !Number.isFinite(py[i] / C);
    const big: number[] = [], cells = new Map<string, number[]>();
    const cellOf = (i: number) => Math.floor(px[i] / C) + ',' + Math.floor(py[i] / C);
    for (let i = 0; i < n; i++) {
      if (isBig(i)) { big.push(i); continue; }
      const k = cellOf(i);
      let c = cells.get(k);
      if (!c) cells.set(k, c = []);
      c.push(i);
    }
    const removed = new Uint8Array(n);
    const test = (i: number, j: number) => {
      if (removed[j] || !canRemove[j]) return;
      const threshold = Math.max(hh[i], hh[j]) * 5;
      const dx = px[i] - px[j], dy = py[i] - py[j];
      if ((dx * dx + dy * dy) < threshold * threshold &&
        (str[i] === str[j] || this.areNumericNearDuplicates(str[i], str[j]))) {
        removed[j] = 1;
      }
    };
    for (let i = 0; i < n; i++) {
      if (removed[i]) continue;
      if (isBig(i)) { for (let j = i + 1; j < n; j++) test(i, j); continue; }
      const cx = Math.floor(px[i] / C), cy = Math.floor(py[i] / C);
      const cand: number[] = [];
      for (let ax = -1; ax <= 1; ax++) {
        for (let ay = -1; ay <= 1; ay++) {
          const c = cells.get((cx + ax) + ',' + (cy + ay));
          if (c) for (const j of c) if (j > i) cand.push(j);
        }
      }
      for (const j of big) if (j > i) cand.push(j);
      cand.sort((a, b) => a - b);
      for (const j of cand) test(i, j);
    }
    // 【重大修正】以前はfilter()した新しい配列を「返す」だけで、6箇所ある呼び出し元が
    // 全て戻り値を受け取っていなかったため、重複除去が実質どこでも効いていなかった。
    // mathacad(Java)のentities.removeAll(toRemove)と同様、配列そのものを破壊的に変更する。
    // (【変更 0.185】splice を 1 件ずつ呼ぶと、消す数が多いとき遅いので、詰め直す形にした)
    const toRemove = new Set<CadEntity>();
    for (let i = 0; i < n; i++) if (removed[i]) toRemove.add(texts[i]);
    if (toRemove.size > 0) {
      let w = 0;
      for (let i = 0; i < entities.length; i++) if (!toRemove.has(entities[i])) entities[w++] = entities[i];
      entities.length = w;
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 2 つの文字が、差が 1% 未満の同じ寸法の数を表しているかどうか。
   * 文字の全体が数のときだけ比べる (括弧・桁区切りのカンマは除く)。
   */
  static areNumericNearDuplicates(textA: string, textB: string): boolean {
    const a = textA.replace(/[()（）]/g, "").trim(),
      b = textB.replace(/[()（）]/g, "").trim();
    // 【修正 0.209】文字列の全体が数のときだけ比べる。0.208 は parseFloat で先頭の数だけを見ていたので、
    // 近くにある「1,500」と「1,800」、「2-D13」と「2-D16」、「1:100」と「1:50」を同じ文字とみなして片方を消していた。
    const NUM = /^[-+]?(\d+(\.\d*)?|\.\d+)$/;
    const ca = a.replaceAll(',', ''), cb = b.replaceAll(',', '');
    if (!NUM.test(ca) || !NUM.test(cb)) return false;
    const valA = parseFloat(ca),
      valB = parseFloat(cb);
    if (Number.isNaN(valA) || Number.isNaN(valB)) return false;
    return valA === 0 && valB === 0 ? true : Math.abs(valA - valB) / Math.max(Math.abs(valA), Math.abs(valB)) < 0.01;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 下の fillDimensionBlockText の説明: *D ブロックに寸法の文字を入れる (次の 2 つの関数はその手伝い)。
   * DWG の寸法ブロックは MTEXT が空のことが多く、測った値は定義点からしか分からない。
   * そこで次のことをする。
   * 1. ブロックの中の点 (CadPoint) の初めの 2 つの距離を測る (画層は見ない)。
   * 2. 空の MTEXT を、測った値 (寸法の文に <> があればそこへ入れた文) に替える。
   * 3. 文字の無いブロックには、文字の位置があれば MTEXT を足す。
   * (値が求まらない寸法と、空白 1 つの寸法は何もしない)
   */
  // mathacad/reader/DocumentPostProcessor.java: formatMeasurement()
  static formatMeasurement(value: number): string {
    if (value === Math.floor(value) && Number.isFinite(value)) {
      return String(Math.trunc(value));
    }
    let s = value.toFixed(4);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/reader/DocumentPostProcessor.java: estimateDimTextHeight()
  static estimateDimTextHeight(block: CadBlock): number {
    for (const e of block.entities()) {
      if (e instanceof CadMtext && e.h > 0) return e.h;
    }
    let totalLength = 0,
      lineCount = 0;
    for (const e of block.entities()) {
      if (e instanceof CadLine) {
        const dx = e.endPt.x - e.startPt.x,
          dy = e.endPt.y - e.startPt.y;
        totalLength += Math.sqrt(dx * dx + dy * dy);
        lineCount++;
      }
    }
    if (lineCount > 0) return (totalLength / lineCount) * 0.02;
    return 2.5;
  }
  // -------------------------------------------------------------------------------------------------
  static fillDimensionBlockText(entities: CadEntity[], blocks: CadBlocks): void {
    for (const e of entities) {
      if (!(e instanceof CadDimension)) continue;
      const block = ownEntry(blocks, e.blockName());   // 【変更 0.857】自分の持ち物だけ (ブロック名 constructor で TypeError になっていた)
      if (!block) continue;
      const defPoints = block.entities().filter((be: CadEntity): be is CadPoint => be instanceof CadPoint).map((pt: CadPoint) => pt.pos);
      let measurement = null;
      if (defPoints.length >= 2) {
        const dx = defPoints[1].x - defPoints[0].x,
          dy = defPoints[1].y - defPoints[0].y;
        measurement = this.formatMeasurement(Math.sqrt(dx * dx + dy * dy));
      }
      if (!measurement) continue; // mathacadは計測値を算出できない場合その寸法をスキップする
      let dimText = e.dimensionText();
      // 【変更 0.971】空白 1 つは「寸法の値を出さない」、文の中の <> は測った値に置き換える (仕様書の DIMENSION の 1)。
      // 0.970 までは「<>」だけのときしか置き換えず、空白 1 つの寸法に空白を足し、「L=<>」はそのまま出した
      if (dimText === " ") continue;
      if (!dimText || dimText === "<>") dimText = measurement;
      else if (dimText.includes("<>")) dimText = dimText.split("<>").join(measurement);
      let hasMtext = false,
        needsTextFill = false;
      for (const be of block.entities()) {
        if (be instanceof CadMtext) {
          hasMtext = true;
          if (!be.text()) needsTextFill = true;
        }
        // 【追加 0.953】寸法の値を TEXT で持つ図形の組 (R12 の形の DXF、AutoCAD でない道具の書き出し) も「文字あり」と数える。
        // 0.952 までは MTEXT だけを見て、同じ値をもう 1 つ足し、寸法の値が 2 つ重なって出た (0.952 のレビュー G-2)
        else if (be instanceof CadText && String(be.txt || '').trim()) hasMtext = true;
      }
      const textMid = e.textMidpoint();
      if (needsTextFill) {
        const newEnts = block.entities().map((be: CadEntity) => {
          if (be instanceof CadMtext && !be.text()) {
            return new CadMtext(be.pos, be.h, dimText, be.rot, be.refW, be.ap, be.style, be._props);
          }
          return be;
        });
        blocks[e.blockName()] = new CadBlock(block.name(), block.basePoint(), newEnts);
      } else if (!hasMtext && textMid) {   // 【変更 0.381】文字の位置の無い寸法には、文字を足さない
        const textHeight = this.estimateDimTextHeight(block);
        blocks[e.blockName()] = new CadBlock(block.name(), block.basePoint(), [...block.entities(), new CadMtext(textMid, textHeight, dimText, 0, 0, 5, "", EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25))]);
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 図形 (DIMENSION・INSERT) が参照しているブロックの名前を集める。
   */
  static collectReferencedBlockNames(entities: CadEntity[]): Set<string> {   // 【変更 0.1633】使っていなかった第 2 引数 (blocks) を外した
    const referenced = new Set<string>();
    for (const e of entities) {
      // 【重大修正・解消済み】CadInsertには以前blockName()というメソッドが無く、
      // e.blockName()を呼ぶと必ず例外が発生していた(CadInsertを含むドキュメントで
      // 常にクラッシュ)。現在はCadInsertにもblockName()を追加済み。
      if (e instanceof CadDimension) referenced.add(e.blockName());
      else if (e instanceof CadInsert) referenced.add(e.blockName());
    }
    return referenced;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * DIMENSION から参照されない寸法ブロック (*D##) を、原点に置いたものとして図形の並びへ展開する。
   * 中の入れ子の INSERT も展開する。ブロックの中の寸法が指す *D は参照されているとみなす。
   */
  static expandOrphanedDimensionBlocks(entities: CadEntity[], blocks: CadBlocks, referencedBlocks: Set<string>): void {
    const expand = this.expandBudget();   // 【変更 0.439】
    // 【追加 0.2846】ブロックの中の寸法が指す *D も使っているとみなす (ブロックを挿入したところで描く)。0.2845 までは原点にも出した
    referencedBlocks = new Set(referencedBlocks);
    for (const [n, b] of Object.entries(blocks)) if (!/^\*D/i.test(n)) for (const e of b.entities()) if (e instanceof CadDimension) referencedBlocks.add(e.blockName());
    for (const [name, block] of Object.entries(blocks)) {
      if (name.startsWith("*D") && !referencedBlocks.has(name)) for (const x of expand(new CadInsert(name, new Point2D(0, 0), 1, 1, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25)), block, blocks)) entities.push(x);
    }
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 文字のスタイルの名前が、縦書きのスタイルの組に入っている CadText に
   * 縦書きの印を付ける。
   * mathacad/reader/DocumentPostProcessor.java: resolveVerticalStyles()
   */
  static resolveVerticalStyles(entities: CadEntity[], verticalStyles: Set<string> | null | undefined): void {
    if (!verticalStyles || verticalStyles.size === 0) return;
    for (let i = 0; i < entities.length; i++) {
      const t = entities[i];
      if (t instanceof CadText && t.style && verticalStyles.has(t.style) && !t.isVert) {
        const nt = new CadText(t.pos, t.h, t.txt, t.rot, t.wf, t.style, t.ha, t.va, t.alignPt, true, t._props);
        // 【修正 0.131】ここは要素を作り直す関数なので、渡し忘れた属性は黙って消える。
        // 0.117 で replaceEntityProps() に入れたのと同じ手当てを揃えておく
        // (文字列長 fitW・字間 fitSp は、SXF の等幅組版に描画側が使う)。
        // 現状このメソッドは呼び出し元が常に空集合を渡すため到達しないが、
        // 将来 DXF/DWG の縦書きスタイルを拾うようにしたときに、
        // 0.117 と同じ落とし穴に嵌まらないようにしておく。
        if (Number.isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW;
        if (Number.isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp;
        if (t.literal) nt.literal = true;   // 【追加 0.475】
        if (t.halfSp) nt.halfSp = true;   // 【追加 0.616】
        if (t.jwwGlyphs) nt.jwwGlyphs = t.jwwGlyphs;   // 【追加 0.3401】
        if (t.jwwCell) nt.jwwCell = true;   // 【追加 0.3403】
        if (t.jwwEmbed !== undefined) nt.jwwEmbed = t.jwwEmbed;   // 【追加 0.3405】埋め込み文字
        if (t.bold) nt.bold = true;   // 【追加 0.1232】
        entities[i] = nt;
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  static detectPaperLayout(blocks: CadBlocks, referencedBlocks: Set<string>, verticalStyles: Set<string> | null | undefined): PaperLayout | null {
    // 【変更 0.2845】使っているかどうかは、上の段だけでなくブロックの中の挿入・寸法も数える (入れ子でだけ使う部品を図枠にしない)
    const used = new Set(referencedBlocks);
    for (const b of Object.values(blocks)) for (const n of this.collectReferencedBlockNames(b.entities())) used.add(n);
    let tb: CadBlock | null = null;
    for (const name of ["A0WAKU", "A1WAKU", "A2WAKU", "A3WAKU", "A4WAKU", "A0", "A1", "A2", "A3", "A4"]) {
      if (blocks[name] && !used.has(name) && blocks[name].entities().length) {
        tb = blocks[name];
        break;
      }
    }
    if (!tb)
      for (const [name, block] of Object.entries(blocks)) {
        // 【変更 0.2845】WAKU・図枠も図枠の名前とみなす
        if (!name.startsWith("*") && /TITLE|BORDER|FRAME|WAKU|図枠/.test(name.toUpperCase()) && !used.has(name) && block.entities().length) {
          tb = block;
          break;
        }
      }
    // 【変更 0.2845】0.2844 までは名前で当たらないとき「使っていない一番図形の多いブロック」を図枠にしていた。
    // 入れ子でだけ使う部品・使っていない定義・矢印のブロックを用紙にして、図面がその上に重なって出たので (ezdxf・GDAL の見本
    // 338 個のうち 31 個)、名前で当たったときだけにした
    if (!tb) return null;
    const tEnts = this.transformInsertEntities(new CadInsert(tb.name(), new Point2D(0, 0), 1, 1, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25)), tb, blocks, 0);
    if (!tEnts.length) return null;
    this.resolveVerticalStyles(tEnts, verticalStyles);
    let fb: any = null;
    for (const e of tEnts) {
      if (e instanceof CadLine || e instanceof CadArc || e instanceof CadCircle || e instanceof CadPolyline) fb = fb ? fb.expand(e.bounds()) : e.bounds();
    }
    return fb ? new PaperLayout(tEnts, fb, fb, [], fb.width(), fb.height(), 0) : null;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.439】1 つの図面の中で、上の段の INSERT をいくつ展開しても、作る図形の合計を EXPAND_DOC_MAX までにする。
  // transformInsertEntities の上限 (200 万) は上の段の展開 1 回ごとに 0 に戻るので、100 万件になる部分図の INSERT を
  // 上の段に N 個並べた小さな DXF で、N × 100 万件 (何 GB) を作れた。図面ごとに 1 つ作り、上の段の展開はこれを通す。
  static EXPAND_DOC_MAX = CAD_EXPAND_DOC_ENTITIES;
  // 【変更 0.952】上限で展開を省いたら onCut で知らせる (ステータスバーに「展開を省略」。0.951 までは console だけだった)
  static expandBudget(onCut?: () => void): (insert: CadInsert, block: CadBlock, blocks: CadBlocks) => CadEntity[] {
    let used = 0, warned = false;
    const cut = () => {
      if (warned) return;
      warned = true;
      console.warn('[Qolédé] 部分図 (ブロック) を展開した図形が多すぎるため、残りの展開を省きました。');
      if (onCut) onCut();
    };
    return (insert, block, blocks) => {
      if (used > DocumentPostProcessor.EXPAND_DOC_MAX) { cut(); return []; }
      DocumentPostProcessor._expandCut = false;
      const r = DocumentPostProcessor.transformInsertEntities(insert, block, blocks, 0);
      if (DocumentPostProcessor._expandCut) cut();
      used += r.length;
      return r;
    };
  }
  /**
   * 【追加 0.2847】縦横の尺度が違う置き方の線形の部分 (a b; c d) で、向き rotDeg (度) の文字を写したときの向き (度)・字の高さの倍率 hk・
   * 幅係数の倍率 wk・基線の方向の伸び uk。基線の向き u と字の上の向き v を写し、高さは U と V の張る面積 / |U|、幅は |U| / 高さの倍率。
   * 0.2846 までは高さに Y の尺度を掛けて回転を足すだけで、幅に X / Y を掛けず、ブロックの中で回した文字の向きも写さなかった
   * (GDAL の attrib-nested.dxf で幅 50% の細い字)
   */
  static textAffine(rotDeg: number, a: number, b: number, c: number, d: number) {
    const t = rotDeg * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
    const Ux = a * ct + b * st, Uy = c * ct + d * st;
    const uk = Math.hypot(Ux, Uy) || 1e-300, det = Math.abs(a * d - b * c);
    const hk = det / uk;
    return { rot: Math.atan2(Uy, Ux) * 180 / Math.PI, hk, wk: hk > 0 ? uk / hk : 1, uk };
  }
  // 【追加 0.706】楕円 (中心 + u cos t + v sin t。u・v は共役な半径) に線形の変換 (a b; c d) を掛けた楕円を、CadEllipse の形
  // (長軸の端 mx・my、短軸の比、反時計回りの媒介変数の範囲) で返す。変換した u・v は共役な半径のままなので、t0 だけ回して直交させ、
  // 長い方を長軸にし、裏返し (短軸が時計回りの側) なら媒介変数の向きを逆にする
  static linearEllipse(ux: number, uy: number, vx: number, vy: number, sp: number, ep: number, a: number, b: number, c: number, d: number) {
    const Ux = a * ux + b * uy, Uy = c * ux + d * uy, Vx = a * vx + b * vy, Vy = c * vx + d * vy;
    const t0 = 0.5 * Math.atan2(2 * (Ux * Vx + Uy * Vy), (Ux * Ux + Uy * Uy) - (Vx * Vx + Vy * Vy));
    const c0 = Math.cos(t0), s0 = Math.sin(t0);
    let px = Ux * c0 + Vx * s0, py = Uy * c0 + Vy * s0, qx = -Ux * s0 + Vx * c0, qy = -Uy * s0 + Vy * c0;
    let a0 = sp - t0, a1 = ep - t0;
    if (Math.hypot(qx, qy) > Math.hypot(px, py)) {   // 短い方が先に来たら、長い方を長軸にして π/2 ずらす
      const tx = px, ty = py; px = qx; py = qy; qx = -tx; qy = -ty;
      a0 -= Math.PI / 2; a1 -= Math.PI / 2;
    }
    const len = Math.hypot(px, py), ratio = len > 0 ? Math.hypot(qx, qy) / len : 1;
    if (px * qy - py * qx < 0) { const t = a0; a0 = -a1; a1 = -t; }   // 裏返し
    return { mx: px, my: py, ratio, sp: a0, ep: a1 };
  }
  // 【追加 0.1179】多角形のビューポートの切り抜き: 境界にした用紙空間の図形 (閉じた折れ線・円・楕円・スプライン) を多角形にして vp.clip に入れる。
  // 境界の図形は用紙空間の図形としても描かれる (AutoCAD と同じ)。見つからない・3 点未満のときは今までどおり四角で切る
  static viewportClips(vps: CadViewport[], ents: CadEntity[]) {
    const want = vps.filter(v => v.clipHandle);
    if (!want.length) return;
    const byH = new Map<string, CadEntity>();
    for (const e of ents) { const h = e.properties && e.properties()?.handle; if (h) byH.set(String(h).toUpperCase(), e); }
    for (const v of want) {
      const e = byH.get(v.clipHandle!);
      let pts: Point2D[] = [];
      if (e instanceof CadPolyline) pts = this.bulgePoints(e.vertices(), true);
      else if (e instanceof CadCircle) { const c = e.center(), r = e.radius(); for (let i = 0; i < 72; i++) { const t = i * Math.PI / 36; pts.push(new Point2D(c.x + r * Math.cos(t), c.y + r * Math.sin(t))); } }
      else if (e instanceof CadEllipse) {
        const c = e.center(), m = e.majorAxisEndpoint(), k = e.minorRatio();
        for (let i = 0; i < 72; i++) { const t = i * Math.PI / 36, a = Math.cos(t), b = Math.sin(t) * k; pts.push(new Point2D(c.x + m.x * a - m.y * b, c.y + m.y * a + m.x * b)); }
      } else if (e instanceof CadSpline) pts = (e.fitPoints && e.fitPoints().length >= 3 ? e.fitPoints() : e.controlPoints()).slice();
      pts = pts.filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));
      if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop();   // 閉じた折れ線の最後の点 (最初と同じ)
      if (pts.length >= 3) v.clip = pts;
    }
  }
  // 【追加 0.706】ふくらみ (bulge) のある折れ線を、円弧の区間を 5 度ごとの点に分けた点列にする
  static bulgePoints(vs: Array<{ point: Point2D; bulge: number }>, closed: boolean): Point2D[] {
    const out: Point2D[] = [];
    const n = vs.length;
    for (let i = 0; i < n; i++) {
      const a = vs[i].point;
      out.push(a);
      if (i === n - 1 && !closed) break;
      const b = vs[(i + 1) % n].point, bu = vs[i].bulge;
      if (!bu) continue;
      const th = 4 * Math.atan(bu), dx = b.x - a.x, dy = b.y - a.y, ch = Math.hypot(dx, dy);
      if (!(ch > 0)) continue;
      const r = ch / (2 * Math.sin(Math.abs(th) / 2)), hmid = r * Math.cos(Math.abs(th) / 2) * Math.sign(bu);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, cx = mx - dy / ch * hmid, cy = my + dx / ch * hmid;
      const st = Math.atan2(a.y - cy, a.x - cx), k = Math.max(2, Math.ceil(Math.abs(th) / (5 * Math.PI / 180)));
      for (let j = 1; j < k; j++) { const t = st + th * j / k; out.push(new Point2D(cx + r * Math.cos(t), cy + r * Math.sin(t))); }
    }
    if (closed && n > 0) out.push(vs[0].point);
    return out;
  }
  // ブロックの挿入 1 つを展開する: ブロックの中の図形を挿入点・倍率・回転で動かし、入れ子の挿入は深さと循環を見張りながら展開する
  static transformInsertEntities(insert: CadInsert, block: CadBlock, blocks: CadBlocks, depth: number, visitedNames?: Set<string>): CadEntity[] {
    // 【防御的機能追加】depth制限・visitedNames循環検出に加えて、未知の
    // 病理的ケース(想定していない別のブロック名衝突パターンなど)に備えた
    // 最終防衛線。1回のトップレベル展開あたりの総呼び出し回数に上限を設け、
    // サムネイル一括生成中に1つのファイルが処理キュー全体を止めてしまう
    // ことを防ぐ。
    if (depth === 0) { this._expandCallCount = 0; this._expandOut = 0; }
    this._expandCallCount = (this._expandCallCount || 0) + 1;
    if (this._expandCallCount > CAD_EXPAND_CALLS) { this._expandCut = true; return []; }
    // 【追加 0.185】1 回の展開で作る図形の数にも上限 (200 万)。入れ子の部分図を何段も
    // 重ねると、小さなファイルから何億もの図形ができてしまうため。
    if ((this._expandOut || 0) > CAD_EXPAND_ONE_ENTITIES) { this._expandCut = true; return []; }
    if (depth > CAD_EXPAND_DEPTH) { this._expandCut = true; return []; }
    // 【重大バグ修正】以前は深さ制限(10)のみで循環参照を防いでいたが、
    // 実データ(3D_Gas_station.dwg)で、複数の異なる無名ブロックが"*U"という
    // 同一の(切り詰められた)名前でblocks辞書に衝突し、結果として人為的な
    // 自己参照ループが発生。分岐数が多い場合、深さ10までの展開だけでも
    // 数百万回規模の呼び出しに達し、実質的にハングしていた。展開チェーン内で
    // 同じブロック名が既に登場していれば真の循環とみなし、即座に打ち切る。
    visitedNames = visitedNames || new Set();
    if (visitedNames.has(insert.blockName())) return [];
    const nextVisited = new Set(visitedNames);
    nextVisited.add(insert.blockName());
    const result: CadEntity[] = [],
      rotRad = insert.rotation() * Math.PI / 180,
      cos = Math.cos(rotRad),
      sin = Math.sin(rotRad);
    // 【機能追加 v0.90】ブロック内エンティティの色が ByBlock (ACI 0) の場合、
    // AutoCAD の仕様では挿入(INSERT)側の色を使う。CadColor 導入により
    // ByBlock を判定できるようになったので、展開時に解決しておく。
    // 【変更 0.706】線種・線幅の ByBlock も挿入側から引き継ぎ、レイヤ 0 の図形は挿入側のレイヤに置く (AutoCAD のブロックの決まり)。
    // 0.701 までは色の ByBlock だけを引き継ぎ、ByBlock の破線・太線は実線・0.25 mm に、レイヤ 0 の図形はレイヤ 0 の色になった
    // (0.680 のレビューの DXF ブロックの線種線幅・ブロック内のレイヤ 0)
    const ip = insert.properties();
    const resolveByBlock = (p: EntityProperties) => {
      if (!p) return p;
      const cBy = !!(p.color?.isByBlock && p.color.isByBlock());
      // 【変更 0.9551】線種の名前は 7 字のときだけ大文字にして比べる (図形ごとに大文字の文字を作らない)
      const ltn = p.lineTypeName;
      const ltBy = !!ltn && ltn.length === 7 && String(ltn).toUpperCase() === 'BYBLOCK';
      const lwBy = p.lineWeightMm === EntityProperties.LW_BY_BLOCK;
      const l0 = p.layerName === '0' && !!ip && !!ip.layerName && ip.layerName !== '0';
      const aBy = p.alpha === -1;   // 【追加 0.1182】透明度の ByBlock
      if (!cBy && !ltBy && !lwBy && !l0 && !aBy) return p;
      const np = EntityProperties.of(p.handle, l0 ? ip.layerName : p.layerName, cBy ? ip.color : p.color, ltBy ? ip.lineTypeName : p.lineTypeName, lwBy ? ip.lineWeightMm : p.lineWeightMm);
      np.sxfColorCode = p.sxfColorCode;
      np.penAttr = p.penAttr;
      np.penNumber = p.penNumber;
      if (p.rasterIdx !== undefined) np.rasterIdx = p.rasterIdx;   // 【追加 0.575】
      if (p.ltScale !== undefined) np.ltScale = p.ltScale;   // 【追加 0.952】
      if (aBy) { if (ip.alpha !== undefined) np.alpha = ip.alpha; } else if (p.alpha !== undefined) np.alpha = p.alpha;   // 【追加 0.1182】
      if (p.fixAt) np.fixAt = p.fixAt;   // 【追加 0.974】
      if (p.rasterColor) np.rasterColor = p.rasterColor;   // 【追加 0.576】
      if (p.jwwScreenColor) np.jwwScreenColor = p.jwwScreenColor;   // 【追加 0.758】
      if (p.pointMm) np.pointMm = p.pointMm;   // 【追加 0.1232】
      return np;
    };
    // 【追加 0.706】縦横の尺度が違う (非一様) ときの線形の部分 (ブロックの座標の差 → 置く先の差)
    const isxU = insert.xScale(), isyU = insert.yScale();
    const nonUni = Math.abs(Math.abs(isxU) - Math.abs(isyU)) > 1e-9 * Math.max(Math.abs(isxU), Math.abs(isyU));
    const LA = cos * isxU, LB = -sin * isyU, LC = sin * isxU, LD = cos * isyU;
    // 【変更 0.9551】基点・倍率・挿入点は置き方ごとに 1 度だけ読む (0.9541 までは点ごとに読み直した)。式は CadDocument.transformPt と同じ
    const bpx = block.basePoint().x, bpy = block.basePoint().y, tsx = insert.xScale(), tsy = insert.yScale(), ipx = insert.position().x, ipy = insert.position().y;
    const tp = (pt: Point2D) => {
      const dx = (pt.x - bpx) * tsx, dy = (pt.y - bpy) * tsy;
      return new Point2D(dx * cos - dy * sin + ipx, dx * sin + dy * cos + ipy);
    };
    // 【変更 0.706】図形 1 つを置く先へ変える (0.701 まではループの中にあった。入れ子の展開の後にも使う)
    const emit = (e: CadEntity) => {
        // 【追加 0.4681】図形でないもの (用紙のブロックに入っている CadViewport など) は写さない。壊れた DWG でモデルからそのブロックを
        //   挿入していると、描く所 (pushEntity の properties()) で止まり、図面がまるごと出なかった (R1)
        if (!(e instanceof CadEntity)) return;
        // 【追加 0.974】SXF の矢印・点マーカ (属性に置き場所 fixAt がある図形) は、置き場所を移し、回転 (と鏡像) だけを掛ける。
        // 部分図の縮尺・作図部品の倍率は掛けない (実装規約 1-4・1-6: 用紙の上の大きさで描く)。0.973 までは矢印を描かず、点マーカは点だけだった
        const fa = e._props?.fixAt;
        if (fa && !DocumentPostProcessor._inFix) {
          const at = tp(fa);
          const sg = (v: number) => (v < 0 ? -1 : 1);
          const one = new CadInsert('*SXFFIX', at, sg(insert.xScale()), sg(insert.yScale()), insert.rotation(), ip);
          DocumentPostProcessor._inFix = true;
          let xs: CadEntity[];
          try { xs = this.transformInsertEntities(one, new CadBlock('*SXFFIX', fa, [e]), blocks, depth + 1, nextVisited); } finally { DocumentPostProcessor._inFix = false; }
          for (const x of xs) {
            const np = Object.assign(Object.create(Object.getPrototypeOf(x._props)), x._props) as EntityProperties;
            np.fixAt = at;
            x._props = np;
            result.push(x);
          }
          return;
        }
        if (e instanceof CadLine) {
          result.push(new CadLine(tp(e.startPt), tp(e.endPt), resolveByBlock(e._props)));
        } else if (e instanceof CadCircle) {
          // 【変更 0.706】縦横の尺度が違うときは楕円にする。0.701 までは X の尺度だけを半径に掛け、(2, 1) で入れた半径 5 の円が 20 × 20 になった
          // (0.680 のレビューの DXF ブロックの異なる尺度)
          if (nonUni) {
            const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, 0, 2 * Math.PI, LA, LB, LC, LD);
            result.push(new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, resolveByBlock(e._props)));
          } else
          result.push(new CadCircle(tp(e.centerPt), e.r * Math.abs(insert.xScale()), resolveByBlock(e._props)));
        } else if (e instanceof CadArc && nonUni) {
          // 【追加 0.706】縦横の尺度が違うときの円弧は楕円弧にする (反時計回りの範囲で渡す。時計回りの円弧は終わりから始まりへ)
          const a0 = (e.isCw ? e.ea : e.sa) * Math.PI / 180, a1 = (e.isCw ? e.sa : e.ea) * Math.PI / 180;
          const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, a0, a1 > a0 ? a1 : a1 + 2 * Math.PI, LA, LB, LC, LD);
          result.push(new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, resolveByBlock(e._props)));
        } else if (e instanceof CadArc) {
          // 【重大修正】mathacad(DocumentPostProcessor.java)はミラー配置
          // (xScaleとyScaleの符号が異なる場合)で開始・終了角度を負反転+入替する。
          // 以前はこの処理が無く、ミラー配置されたブロック内の円弧(ドア開き等の
          // 左右反転コピーでよく使われる)が本来の掃引角ではなく補角側で描画され、
          // 270°のような大きく膨らんだ弧として現れていた。
          // 【修正 0.185】鏡像のときに「角度の入れ替え」と「回る向きの反転」を両方していたため、
          // 反転が 2 重になり、たとえば 0〜90° の円弧が残りの 270° 側に描かれていた。また回転の
          // 向きと、x・y とも負 (180° 回転と同じ) の場合も合っていなかった。
          // 角度は「円周上の点を実際に変換した先の角度」で求め、鏡像のときは掃引を逆向きにする
          // (開始角はそのまま、掃引の向きだけ反転)。円全体 (掃引 360°) もそのまま保たれる。
          // 0〜360° の 120 通り (鏡像・回転・向きの組み合わせ) で、変換した点と描く円弧が一致することを確かめた。
          const rotDeg = Math.atan2(sin, cos) * 180 / Math.PI;
          const isx = insert.xScale(), isy = insert.yScale();
          const mirrored = isx * isy < 0;
          const mapAng = (a: number) => Math.atan2(isy * Math.sin(a * Math.PI / 180), isx * Math.cos(a * Math.PI / 180)) * 180 / Math.PI + rotDeg;
          const sa = mapAng(e.sa);
          const ea = mirrored ? sa - (e.ea - e.sa) : sa + (e.ea - e.sa);
          // 【修正 v0.89】第6引数 isClockwise を渡し忘れており、ブロック内の
          // 時計回り円弧(SXF/JWWで多用)が全て反時計回りとして描画されていた。
          // ミラー配置(スケール符号違い)では掃引方向も反転する。
          const cwFlag = mirrored ? !e.isCw : e.isCw;
          result.push(new CadArc(tp(e.centerPt), e.r * Math.abs(insert.xScale()), sa, ea, resolveByBlock(e._props), cwFlag));   // 【修正 0.209】ByBlock の色
        } else if (e instanceof CadPolyline && nonUni && e.verticesArr.some((v: { bulge: number }) => !!v.bulge)) {
          // 【追加 0.706】縦横の尺度が違うときのふくらみ (円弧の区間) は楕円弧になるので、点に分けてから置く
          result.push(new CadPolyline(DocumentPostProcessor.bulgePoints(e.verticesArr, e.closedFlag).map(pt => new CadPolyline.Vertex(tp(pt), 0)), e.closedFlag, resolveByBlock(e._props)));
        } else if (e instanceof CadPolyline) {
          // 【修正 0.185】鏡像のときは、ふくらみ (bulge) の向きも反転する
          const bsign = (insert.xScale() * insert.yScale() < 0) ? -1 : 1;
          const pl = new CadPolyline(e.verticesArr.map((v: { point: Point2D; bulge: number }) => new CadPolyline.Vertex(tp(v.point), v.bulge ? v.bulge * bsign : v.bulge)), e.closedFlag, resolveByBlock(e._props));
          if (e.segDash) pl.segDash = true;   // 【追加 0.2841】線種の模様を頂点ごとに始め直す印も写す (点に分けたふくらみの道は写さない)
          result.push(pl);
        } else if (e instanceof CadText) {
          {
            let rot = e.rot + Math.atan2(sin, cos) * 180 / Math.PI;
            // 【追加 0.1234】JWW の裏返しの置き方: 文字の向き (基線の方向) を置き方の線形の部分で写した向きにする (字は裏返さない)。
            //   0.1233 までは回転だけを足したので、始点だけ裏返った位置から元の向きに書き、文字が隣へはみ出していた
            if (DocumentPostProcessor._textUnmirrored && isxU * isyU < 0) {
              const t = e.rot * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
              rot = Math.atan2(LC * ct + LD * st, LA * ct + LB * st) * 180 / Math.PI;
            }
            // 【追加 0.2847】縦横の尺度が違う置き方では、基線の向き・字の高さ・幅係数を置き方の線形の部分で写す (aff = 基線方向の伸び・高さ・回転)
            const aff = nonUni ? DocumentPostProcessor.textAffine(e.rot, LA, LB, LC, LD) : null;
            if (aff && !(DocumentPostProcessor._textUnmirrored && isxU * isyU < 0) && LA * LD - LB * LC > 0) rot = aff.rot;
            const nt = new CadText(tp(e.pos), aff ? e.h * aff.hk : e.h * Math.abs(insert.yScale()), e.txt, rot, aff ? e.wf * aff.wk : e.wf, e.style, e.ha, e.va, e.alignPt ? tp(e.alignPt) : null, e.isVert, resolveByBlock(e._props));
            // 【修正 0.103】文字列長も部分図の縮尺を受ける。
            const xk = aff ? aff.uk : Math.abs(insert.xScale());   // 【変更 0.2847】縦横の尺度が違うときは基線の方向の伸び
            if (Number.isFinite(e.fitW) && e.fitW > 0) nt.fitW = e.fitW * xk;
            if (Number.isFinite(e.fitSp) && e.fitSp !== 0) nt.fitSp = e.fitSp * xk;
            if (e.literal) nt.literal = true;   // 【追加 0.475】
            if (e.halfSp) nt.halfSp = true;   // 【追加 0.616】
            if (e.jwwGlyphs) nt.jwwGlyphs = e.jwwGlyphs;   // 【追加 0.3401】特殊文字の字の並び
            if (e.jwwCell) nt.jwwCell = true;   // 【追加 0.3403】字の枠の下の端が始点
            if (e.jwwEmbed !== undefined) nt.jwwEmbed = e.jwwEmbed;   // 【追加 0.3405】埋め込み文字
            if (e.mirror) nt.mirror = e.mirror;   // 【追加 0.706】文字の鏡像の印 (ブロックの鏡像の置き方での文字の扱いは今までどおり)
            if (e.oblique) nt.oblique = e.oblique;   // 【追加 0.971】斜体の角度
            if (e.bold) nt.bold = true;   // 【追加 0.1232】太字
            result.push(nt);
          }
        } else if (e instanceof CadMtext) {
          // 【変更 0.2847】縦横の尺度が違う置き方では、向き・字の高さ・枠の幅を基線の方向の伸びで写す (字の幅は MTEXT に係数が無いので変えない)
          const aff = nonUni ? DocumentPostProcessor.textAffine(e.rot, LA, LB, LC, LD) : null;
          const mrot = aff && LA * LD - LB * LC > 0 ? aff.rot : e.rot + Math.atan2(sin, cos) * 180 / Math.PI;
          const mt = new CadMtext(tp(e.pos), aff ? e.h * aff.hk : e.h * Math.abs(insert.yScale()), e.txt, mrot, e.refW * (aff ? aff.uk : Math.abs(insert.xScale())), e.ap, e.style, resolveByBlock(e._props));
          if (e.spacing) mt.spacing = e.spacing;   // 【追加 0.706】
          // 【追加 0.3434】段組みの長さは横の倍率、図形の高さは縦の倍率を掛ける
          const kx = Math.abs(insert.xScale()), ky = Math.abs(insert.yScale());
          if (e.cols) mt.cols = { ...e.cols, width: e.cols.width * kx, gutter: e.cols.gutter * kx, heights: e.cols.heights.map(v => v * ky) };
          if (e.defH) mt.defH = e.defH * ky;
          if (e.styleWf) mt.styleWf = e.styleWf;
          if (e.styleObl) mt.styleObl = e.styleObl;
          if (e.back) mt.back = true;
          result.push(mt);
        } else if (e instanceof CadSolid) {
          result.push(new CadSolid(tp(e.p1), tp(e.p2), tp(e.p3), tp(e.p4), resolveByBlock(e._props)));
        } else if (e instanceof CadPoint) {
          result.push(new CadPoint(tp(e.pos), resolveByBlock(e._props)));
        } else if (e instanceof CadXline) {
          // 【追加 0.971】向きは線形の部分だけを掛ける
          result.push(new CadXline(tp(e.base), new Point2D(LA * e.dir.x + LB * e.dir.y, LC * e.dir.x + LD * e.dir.y), e.ray, resolveByBlock(e._props)));
        } else if (e instanceof CadWipeout) {
          result.push(new CadWipeout(e.boundary.map(tp), e.frame, resolveByBlock(e._props)));   // 【追加 0.971】
        } else if (e instanceof CadEllipse && nonUni) {
          // 【追加 0.706】縦横の尺度が違うときは、長軸・短軸を変えた 2 つの直径から新しい楕円の軸を求める
          const r = e.ratioVal, ux = e.majorEnd.x, uy = e.majorEnd.y;
          const q = DocumentPostProcessor.linearEllipse(ux, uy, -uy * r, ux * r, e.sp, e.ep, LA, LB, LC, LD);
          result.push(new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, resolveByBlock(e._props)));
        } else if (e instanceof CadEllipse) {
          // majorEnd は中心からの相対ベクトルであるため、平行移動を含まない回転・スケールのみを適用する
          const sx = insert.xScale(),
            sy = insert.yScale();
          const mx = e.majorEnd.x * sx,
            my = e.majorEnd.y * sy;
          const newMajorEnd = new Point2D(mx * cos - my * sin, mx * sin + my * cos);
          // 【修正 0.185】鏡像のときは媒介変数の角度も反転する (短軸の向きが逆になるため t → -t。
          // 反時計回りに保つため開始と終了を入れ替える)
          const em = sx * sy < 0;
          result.push(new CadEllipse(tp(e.centerPt), newMajorEnd, e.ratioVal, em ? -e.ep : e.sp, em ? -e.sp : e.ep, resolveByBlock(e._props)));
        } else if (e instanceof CadSpline) {
          const sp = new CadSpline(e.deg, e.flagsVal, e.knotsArr, e.cpts.map(tp), e.fitPts.map(tp), resolveByBlock(e._props));
          if (e.weights) sp.weights = e.weights;   // 【追加 0.706】重みはアフィン変換で変わらない
          result.push(sp);
        } else if (e instanceof CadHatch) {
          const newAngle = e.ang + Math.atan2(sin, cos) * 180 / Math.PI;
          const newScale = e.scl * Math.abs(insert.xScale());
          const h = new CadHatch(e.boundariesArr.map((loop: Point2D[]) => loop.map(tp)), e.hType, e.pattern, newAngle, newScale, resolveByBlock(e._props));
          if (e.opaque) h.opaque = true;   // 【追加 0.605】
          if (e.style) h.style = e.style;   // 【追加 0.706】
          if (e.patPaper) h.patPaper = true;   // 【追加 0.974】
          if (e.textBoxes) h.textBoxes = e.textBoxes;   // 【追加 0.3435】
          // 【追加 0.4164】グラデーションの向きも置く先へ (鏡像なら向きを返す)
          if (e.grad) { const g = Math.atan2(LC * Math.cos(e.grad.ang * Math.PI / 180) + LD * Math.sin(e.grad.ang * Math.PI / 180), LA * Math.cos(e.grad.ang * Math.PI / 180) + LB * Math.sin(e.grad.ang * Math.PI / 180)); h.grad = { ...e.grad, ang: g * 180 / Math.PI }; }
          // 【追加 0.706】模様の線の組も置く先へ: 基準点は点として、向き・ずれ・破線の長さは線形の部分 (LA〜LD) で変える
          if (e.patLines) h.patLines = e.patLines.map(l => {
            const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
            const Ux = LA * ux + LB * uy, Uy = LC * ux + LD * uy, k = Math.hypot(Ux, Uy) || 1;
            const b = tp(new Point2D(l.x, l.y));
            return { a: Math.atan2(Uy, Ux) * 180 / Math.PI, x: b.x, y: b.y, dx: LA * l.dx + LB * l.dy, dy: LC * l.dx + LD * l.dy, dash: e.patPaper ? l.dash : l.dash.map(d => d * k) };   // 【変更 0.974】用紙の mm の破線はそのまま
          });
          result.push(h);
        } else if (e instanceof CadDimension) {
          // 【修正 0.209】寸法の向き (ang) は弧度で持っている。度を足していたので、回したブロックの中の寸法が別の向きになっていた
          const newAngle = e.ang + Math.atan2(sin, cos);
          const newMeas = e.meas * Math.abs(insert.xScale());
          result.push(new CadDimension(e.blkName, e.defPt ? tp(e.defPt) : null, e.txtPos ? tp(e.txtPos) : null, e.fp1 ? tp(e.fp1) : null, e.fp2 ? tp(e.fp2) : null, e.dimType, e.txt, newMeas, newAngle, resolveByBlock(e._props),
            // 【修正 0.103】部分図(sfig)の縮尺を寸法文字高にも適用する。
            // これを忘れると 1/100 の部分図の中の寸法値だけが100倍で描かれる。
            Number.isFinite(e.txtH) ? e.txtH * Math.abs(insert.yScale()) : NaN,
            Number.isFinite(e.txtRot) ? e.txtRot + Math.atan2(sin, cos) * 180 / Math.PI : NaN));
        } else {
          result.push(e);
        }
    };
    // 【追加 0.2846】寸法の図形の入ったブロック (*D…) を持つ寸法は、その中身を置き方どおりに展開する (入れ子の挿入と同じ)。0.2845 までは
    // 寸法の点だけを動かし、描く側は *D の中身をブロックを定義した位置のまま描いたので、動かしたり回したりして挿入したブロックの中の
    // 寸法が元の場所に出た (ezdxf の dimension_in_block.dxf)。*D の中の寸法は今までどおり (描く側が点から描く)
    const dimHost = /^\*D/i.test(block.name());
    // 【追加 0.8361】置いた先の座標で窓の外の図形を写さない (placedCull)。深さ 0 (呼ぶ側の図形の並び) は呼ぶ側が見分け済み
    const pc = depth > 0 && !this._placedOff && !this._inFix ? this.placedCull : null;
    for (const e0 of block.entities()) {
      if (depth === 0 && this.placedCull) this.placedCull.seen();
      const db = !dimHost && e0 instanceof CadDimension && e0.blockName() && ownEntry(blocks, e0.blockName()) ? blocks[e0.blockName()] : null;
      const e = db ? new CadInsert((e0 as CadDimension).blockName(), db.basePoint(), 1, 1, 0, e0._props) : e0;
      if (e instanceof CadInsert && ownEntry(blocks, e.blockName())) {   // 【変更 0.857】自分の持ち物だけ
        // 【追加 0.706】縦横の尺度が違う親に、180° の倍数でない向きの子を入れるときは、尺度と回転を掛け合わせて 1 つの INSERT にできない
        // (順を入れ替えられない)。子を親のブロックの座標で展開してから、親の変換を図形ごとに掛ける。0.701 までは掛け合わせたので、
        // 90° 回した子の線の長さが変わった (0.680 のレビューの DXF ブロックの異なる尺度)
        if (nonUni && Math.abs(Math.sin(e.rotation() * Math.PI / 180)) > 1e-12) {
          const child = new CadInsert(e.blockName(), e.position(), e.xScale(), e.yScale(), e.rotation(), resolveByBlock(e._props));
          if (e.clip) { child.clip = e.clip; if (e.clipInv) child.clipInv = true; }   // 【追加 0.1185】(反転 0.3436)
          const pl = DocumentPostProcessor.placements;
          // 【追加 0.8361】子はこのブロックの座標で展開する (置いた先の座標でない) ので、中では窓で見分けない
          pc?.seen();
          let xs: CadEntity[];
          this._placedOff++;
          try { xs = this.transformInsertEntities(child, blocks[e.blockName()], blocks, depth + 1, nextVisited); } finally { this._placedOff--; }
          for (const x of xs) {
            const n0 = result.length;
            emit(x);
            if (pl) for (let i = n0; i < result.length; i++) { const a = pl.get(x) || []; pl.set(result[i], a.concat([child])); }
            const xc = this.clips.get(x);   // 【追加 0.1185】子の切り抜きも親の置き方で
            if (xc) for (let i = n0; i < result.length; i++) this.clips.set(result[i], xc.map(poly => this.mapClip(poly, tp)));
          }
        } else {
          const own = DocumentPostProcessor.owners, ol = e.properties().layerName;   // 【追加 0.974】
          const pl = DocumentPostProcessor.placements;   // 【追加 0.1100】
          const child = new CadInsert(e.blockName(), CadDocument.transformPt(e.position(), block.basePoint().x, block.basePoint().y, insert.xScale(), insert.yScale(), cos, sin, insert.position().x, insert.position().y), e.xScale() * insert.xScale(), e.yScale() * insert.yScale(), (insert.xScale() * insert.yScale() < 0 ? insert.rotation() - e.rotation() : e.rotation() + insert.rotation()), resolveByBlock(e._props));
          if (e.clip) { child.clip = e.clip; if (e.clipInv) child.clipInv = true; }   // 【追加 0.1185】ブロックの座標の境界は、合わせた置き方でそのまま使える (反転 0.3436)
          if (pc) { const r = pc.cull(child, child, blocks[e.blockName()]); if (r !== undefined) { if (r) result.push(r); continue; } }   // 【追加 0.8361】
          for (const x of this.transformInsertEntities(child, blocks[e.blockName()], blocks, depth + 1, nextVisited)) {
            if (own) { const a = own.get(x); if (a) a.push(ol); else own.set(x, [ol]); }
            if (pl) { const a = pl.get(x); if (a) a.push(child); else pl.set(x, [child]); }
            result.push(x);
          }
        }
      } else {
        if (pc && e instanceof CadEntity) {   // 【追加 0.8361】SXF の固定の記号は見分けない (置く先が別)
          if (e._props?.fixAt) pc.seen();
          else { const r = pc.cull(e, insert, block); if (r !== undefined) { if (r) result.push(r); continue; } }
        }
        const n0 = result.length;
        emit(e);
        const ec = this.clips.get(e);   // 【追加 0.1185】既に切り抜きの付いた図形 (ビューの傾き・ビューポートへ置き直すとき) は境界も同じく置く
        if (ec) for (let i = n0; i < result.length; i++) this.clips.set(result[i], ec.map(poly => this.mapClip(poly, tp)));
      }
    }
    // 【追加 0.1185】ブロックの切り抜き (XCLIP): 境界を置いた先の座標にして、展開した図形ごとに控える (入れ子の内側の境界の後に足す)
    if (insert.clip && insert.clip.length >= 3) {
      const poly = insert.clip.map(tp);
      if (insert.clipInv) this.invClips.add(poly);   // 【追加 0.3436】
      for (const r of result) { const a = this.clips.get(r); this.clips.set(r, a ? a.concat([poly]) : [poly]); }
    }
    this._expandOut = (this._expandOut || 0) + result.length;
    return result;
  }
}
