import { DiffArgs } from '../../common/delivery/office-diff';   // 【追加 0.11946】
import { CAD_EXPAND_CALLS, CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES, CAD_EXPAND_ONE_ENTITIES } from '../../common/limits';   // 【変更 0.516】上限は台帳から
import { bulgePoints, linearEllipse, place, placePoints, textAffine, vpClip, dimDedupe, dimFillText, dimTextHeight } from './geom';   // 【追加 0.11051】(place は 0.11052)
import { CadArc, CadBlock, CadEntity, CadCircle, CadDimension, CadEllipse, CadHatch, CadInsert, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, EntityProperties, ownEntry, PaperLayout, Point2D } from './model';
// =================================================================================================
/* ブロック名 → ブロック (【追加 0.310】型) */
export type CadBlocks = Record<string, CadBlock>;

/*
 * DxfReader と DwgReader (ほかの CAD の読み取りも) が共に使う後始末。
 * 読み取った図形について、寸法の文字の重なりを消し、縦書きの文字のスタイルを当て、
 * 用紙のレイアウトを見つけ、ブロックを展開する。
 */
export class DocumentPostProcessor { // mathacad/reader/DocumentPostProcessor.java
  // 【追加 0.294】TypeScript のための値の宣言 (静的な値。式の展開の数を数える)
  declare static _expandOut: number;
  declare static _expandCallCount: number;
  static _inFix = false;   // 【追加 0.974】用紙に固定する SXF の記号を置いている最中 (下の emit)
  /* 【追加 0.1234】裏返して置いた部分図の文字を、字は裏返さず向き (基線) だけ裏返す (JWW。Jw_cad の描き方。jww-tools の扱いと同じ) */
  static _textUnmirrored = false;
  static owners: WeakMap<CadEntity, string[]> | null = null;   // 【追加 0.974】SXF: 入れ子の配置で展開した図形ごとに、配置のレイヤを控える (描く側が使う)
  static ownerFilter: ((layer: string) => boolean) | null = null;   // 控える配置のレイヤを絞る (DXF・DWG は凍結した画層だけ)。null は全部
  static clips: WeakMap<CadEntity, Point2D[][]> = new WeakMap();   // 【追加 0.1185】展開した図形ごとの切り抜きの境界 (置いた先の座標。入れ子なら外側も)。本体が描くときに切り抜く
  /* 【追加 0.8361】置いた先の座標で窓の外の図形を写さない見分け (用紙のビューポートで使う。ふだんは null)。cull が undefined なら写す、
   *  null なら写さない、図形 (印) を返したらその印を代わりに置く。seen は「見分けずに写した図形がある」を知らせる。
   *  入れ子の挿入を 1 つの挿入にまとめた (置いた先の座標になった) 所だけで見分ける (縦横の尺度が違う親の中・SXF の固定の記号の中は見分けない) */
  static placedCull: { cull(e: CadEntity, ins: CadInsert, blk: CadBlock): CadEntity | null | undefined; seen(): void } | null = null;
  static _placedOff = 0;
  // 【追加 0.3436】反転した切り抜き (境界の内を消して外を残す) の多角形。clips の中の多角形のうち、これに入っているものは外を残す
  static invClips: WeakSet<Point2D[]> = new WeakSet();
  static mapClip(poly: Point2D[], f: (q: Point2D) => Point2D): Point2D[] {   // 切り抜きの多角形を写す (外を残す印も引き継ぐ)
    const out = poly.map(f);
    if (this.invClips.has(poly)) this.invClips.add(out);
    return out;
  }
  static placements: WeakMap<CadEntity, CadInsert[]> | null = null;   // 【追加 0.1100】入れ子の配置で展開した図形ごとに、通った配置 (内側から外へ。置き場所ごとに別のもの) を控える (SXF の属性を押す側が使う)
  declare static _expandCut: boolean;   // 【追加 0.952】1 回の展開で上限 (呼び出し・図形の数・深さ) に当たった
  // -------------------------------------------------------------------------------------------------
  /*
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
    // 【変更 0.11182】升目に分けて近くの同じ文字・近い数を探す所 (と areNumericNearDuplicates) は rust/kernels の common/dim.rs (cad_dim_dedupe)。
    //   比べる順も結果も前と同じ (0.11181 までの TypeScript は凍結した tests/unit/ref/post-process-ts.ts)
    const removed = new Uint8Array(n);
    for (const i of dimDedupe(px, py, hh, canRemove, str)) removed[i] = 1;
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
  /*
   * 下の fillDimensionBlockText の説明: *D ブロックに寸法の文字を入れる。
   * DWG の寸法ブロックは MTEXT が空のことが多く、測った値は定義点からしか分からない。
   * そこで次のことをする。
   * 1. ブロックの中の点 (CadPoint) の初めの 2 つの距離を測る (画層は見ない)。
   * 2. 空の MTEXT を、測った値 (寸法の文に <> があればそこへ入れた文) に替える。
   * 3. 文字の無いブロックには、文字の位置があれば MTEXT を足す。
   * (値が求まらない寸法と、空白 1 つの寸法は何もしない)
   */
  // 【変更 0.11221】formatMeasurement (測った長さの字) と estimateDimTextHeight (文字の高さの見積り) は rust/kernels の common/dim.rs
  // (cad_dim_fill・cad_dim_text_h) に移した。前の TypeScript は tests/unit/ref/post-process-ts.ts
  // -------------------------------------------------------------------------------------------------
  static fillDimensionBlockText(entities: CadEntity[], blocks: CadBlocks): void {
    for (const e of entities) {
      if (!(e instanceof CadDimension)) continue;
      const block = ownEntry(blocks, e.blockName());   // 【変更 0.857】自分の持ち物だけ (ブロック名 constructor で TypeError になっていた)
      if (!block) continue;
      const defPoints = block.entities().filter((be: CadEntity): be is CadPoint => be instanceof CadPoint).map((pt: CadPoint) => pt.pos);
      if (defPoints.length < 2) continue; // mathacadは計測値を算出できない場合その寸法をスキップする
      // 【変更 0.11221】測った値の字と、空白 1 つ (値を出さない)・<> の置き換えは common/dim.rs (cad_dim_fill)
      const dimText = dimFillText(defPoints[0].x, defPoints[0].y, defPoints[1].x, defPoints[1].y, e.dimensionText() || '');
      if (dimText === null) continue;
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
        const mh: number[] = [], ln: number[] = [];   // 【変更 0.11221】高さの見積りは common/dim.rs (cad_dim_text_h)
        for (const be of block.entities()) {
          if (be instanceof CadMtext) mh.push(be.h);
          else if (be instanceof CadLine) ln.push(be.startPt.x, be.startPt.y, be.endPt.x, be.endPt.y);
        }
        const textHeight = dimTextHeight(mh, ln);
        blocks[e.blockName()] = new CadBlock(block.name(), block.basePoint(), [...block.entities(), new CadMtext(textMid, textHeight, dimText, 0, 0, 5, "", EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25))]);
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  /*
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
  /*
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
  /*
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
        if (t.halfUpright) nt.halfUpright = true;   // 【追加 0.12871】
        if (t.jwwGlyphs) nt.jwwGlyphs = t.jwwGlyphs;   // 【追加 0.3401】
        if (t.jwwCell) nt.jwwCell = true;   // 【追加 0.3403】
        if (t.jwwKeepSize) nt.jwwKeepSize = true;
        if (t.jwwEmbed !== undefined) nt.jwwEmbed = t.jwwEmbed;   // 【追加 0.3405】埋め込み文字
        if (t.bold) nt.bold = true;   // 【追加 0.1232】
        entities[i] = nt;
      }
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 図枠のブロックを名前で探して用紙のレイアウトにする (見つからない・線が無いときは null)
  static detectPaperLayout(blocks: CadBlocks, referencedBlocks: Set<string>, verticalStyles: Set<string> | null | undefined): PaperLayout | null {
    // 【変更 0.2845】使っているかどうかは、上の段だけでなくブロックの中の挿入・寸法も数える (入れ子でだけ使う部品を図枠にしない)
    const used = new Set(referencedBlocks);
    for (const b of Object.values(blocks)) for (const n of this.collectReferencedBlockNames(b.entities())) used.add(n);
    // 【変更 0.11946】名前の選び方は rust/kernels の paper_pick.rs の title_block (A0WAKU〜A4WAKU・A0〜A4、無ければ TITLE・BORDER・FRAME・WAKU・図枠を含む名前)
    const g = new DiffArgs(), all = Object.entries(blocks);
    g.num(all.length);
    for (const [name, b] of all) g.str(name).num(b && !used.has(name) && b.entities().length ? 1 : 0);
    const at = g.run((k, ...v) => k.title_block(...v));
    const tb: CadBlock | null = at < 0 ? null : all[at][1];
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
    const cut = () => {   // 展開を途中で省いたことを 1 度だけ知らせる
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
  /*
   * 【追加 0.2847】縦横の尺度が違う置き方の線形の部分 (a b; c d) で、向き rotDeg (度) の文字を写したときの向き (度)・字の高さの倍率 hk・
   * 幅係数の倍率 wk・基線の方向の伸び uk。【変更 0.11051】計算は rust/kernels の common/geom.rs (呼ぶのは common/geom.ts)
   */
  static textAffine = textAffine;
  // 【追加 0.706】楕円に線形の変換を掛けた楕円を CadEllipse の形で返す。【変更 0.11051】計算は rust/kernels の common/geom.rs
  static linearEllipse = linearEllipse;
  // 【追加 0.1179】多角形のビューポートの切り抜き: 境界にした用紙空間の図形 (閉じた折れ線・円・楕円・スプライン) を多角形にして vp.clip に入れる。
  // 境界の図形は用紙空間の図形としても描かれる (AutoCAD と同じ)。見つからない・3 点未満のときは今までどおり四角で切る
  static viewportClips(vps: CadViewport[], ents: CadEntity[]) {
    const want = vps.filter(v => v.clipHandle);
    if (!want.length) return;
    const byH = new Map<string, CadEntity>();
    for (const e of ents) { const h = e.properties && e.properties()?.handle; if (h) byH.set(String(h).toUpperCase(), e); }
    for (const v of want) {
      const e = byH.get(v.clipHandle!);
      // 【変更 0.11113】形を点にし、数でない点と閉じた最後の点を除くのは common/geom.rs の cad_vp_clip
      let pts: Point2D[] | null = null;
      if (e instanceof CadPolyline) pts = vpClip(3, e.vertices().flatMap(q => [q.point.x, q.point.y, q.bulge]));
      else if (e instanceof CadCircle) { const c = e.center(); pts = vpClip(1, [c.x, c.y, e.radius()]); }
      else if (e instanceof CadEllipse) { const c = e.center(), m = e.majorAxisEndpoint(); pts = vpClip(2, [c.x, c.y, m.x, m.y, e.minorRatio()]); }
      else if (e instanceof CadSpline) { const src = e.fitPoints && e.fitPoints().length >= 3 ? e.fitPoints() : e.controlPoints(); pts = vpClip(0, src.flatMap(q => [q.x, q.y]), src); }
      if (pts) v.clip = pts;
    }
  }
  // 【追加 0.706】ふくらみ (bulge) のある折れ線を、円弧の区間を 5 度ごとの点に分けた点列にする。【変更 0.11051】計算は rust/kernels の cad/common/geom.rs
  static bulgePoints = bulgePoints;
  /*
   * 【追加】JWW の部分図の中の画像の枠を置き直す (仕様書 8A.1)。幅と高さに X と Y の倍率の大きいほう (符号ごと比べる。負なら 1) を掛け、裏返さない。
   * 文字と同じに、X の倍率が負なら基準線の始点と終点を入れ替える (基準点は鏡像にした枠の左下)。out は線と同じに写した 4 隅で、書き換える
   */
  static placeJwwImage(e: CadPolyline, out: InstanceType<typeof CadPolyline.Vertex>[], insert: CadInsert) {
    const [c0, c1, , c3] = e.verticesArr.map((v: { point: Point2D }) => v.point) as [Point2D, Point2D, Point2D, Point2D];
    const swap = insert.xScale() < 0;
    const a = out[swap ? 3 : 0]!.point, b = out[swap ? 0 : 3]!.point;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) return;
    let k = Math.max(insert.xScale(), insert.yScale());
    if (!(k > 0)) k = 1;
    const w = Math.hypot(c3.x - c0.x, c3.y - c0.y) * k, h = Math.hypot(c1.x - c0.x, c1.y - c0.y) * k;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const at = (u: number, v: number) => new CadPolyline.Vertex(new Point2D(a.x + u * ux - v * uy, a.y + u * uy + v * ux), 0);
    out.splice(0, 4, at(0, 0), at(0, h), at(w, h), at(w, 0));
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
    const result: CadEntity[] = [];
    // 【機能追加 v0.90】ブロック内エンティティの色が ByBlock (ACI 0) の場合、
    // AutoCAD の仕様では挿入(INSERT)側の色を使う。CadColor 導入により
    // ByBlock を判定できるようになったので、展開時に解決しておく。
    // 【変更 0.706】線種・線幅の ByBlock も挿入側から引き継ぎ、レイヤ 0 の図形は挿入側のレイヤに置く (AutoCAD のブロックの決まり)。
    // 0.701 までは色の ByBlock だけを引き継ぎ、ByBlock の破線・太線は実線・0.25 mm に、レイヤ 0 の図形はレイヤ 0 の色になった
    // (0.680 のレビューの DXF ブロックの線種線幅・ブロック内のレイヤ 0)
    const ip = insert.properties();
    const resolveByBlock = (p: EntityProperties) => {   // ByBlock の色・線種・太さを、挿入した側の値にする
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
      if (p.jwwRefLayer) np.jwwRefLayer = true;   // 【追加 0.12871】
      if (p.jwwMark) np.jwwMark = true;   // 【追加 0.14351】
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
    // 【追加 0.11052】図形の形は rust/kernels の common/geom.rs の cad_place で置く (common/geom.ts の place・placePoints)。
    //   置き方の 7 数 (基点・倍率・挿入点・回転) を毎回渡す (入れ子の展開で部品に状態を持たない)。
    //   【変更 0.11053】文字・MTEXT・ハッチング・寸法・入れ子の挿入も。縦横の尺度が違う置き方 (0.706) の線形の部分 (LA〜LD) の式もそちら
    const PL = [block.basePoint().x, block.basePoint().y, insert.xScale(), insert.yScale(), insert.position().x, insert.position().y, insert.rotation()];
    const pts = (a: readonly Point2D[]) => placePoints(PL, a);   // 点の並びを置く先の座標に
    const tp = (q: Point2D) => pts([q])[0];   // 点 1 つを置く先の座標に
    const pt2 = (F: ArrayLike<number>, i: number) => new Point2D(F[i], F[i + 1]);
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
          // 【追加 0.14351】Jw_cad の点マークは裏返さず、回転だけを受ける (JWW の仕様書 4A)
          const sg = (v: number) => (v < 0 && !e._props.jwwMark ? -1 : 1);   // 符号だけを取る (0 は 1)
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
          const [a, b] = pts([e.startPt, e.endPt]);
          result.push(new CadLine(a, b, resolveByBlock(e._props)));
        } else if (e instanceof CadCircle || e instanceof CadArc) {
          // 【変更 0.706】縦横の尺度が違うときは楕円 (円弧は楕円弧) にする。0.701 までは X の尺度だけを半径に掛け、(2, 1) で入れた半径 5 の円が
          // 20 × 20 になった (0.680 のレビューの DXF ブロックの異なる尺度)。
          // 【修正 0.185・0.209・v0.89】鏡像の円弧は、円周上の点を写した先の角度から始め、掃引と回る向きを逆にする (式は cad/common/geom.rs の cad_place)
          const arc = e instanceof CadArc;
          const F = arc ? place(2, PL, [e.centerPt.x, e.centerPt.y, e.r, e.sa, e.ea, e.isCw ? 1 : 0]) : place(1, PL, [e.centerPt.x, e.centerPt.y, e.r]);
          if (F[0]) result.push(new CadEllipse(pt2(F, 1), pt2(F, 3), F[5], F[6], F[7], resolveByBlock(e._props)));
          else if (arc) result.push(new CadArc(pt2(F, 1), F[3], F[4], F[5], resolveByBlock(e._props), !!F[6]));
          else result.push(new CadCircle(pt2(F, 1), F[3], resolveByBlock(e._props)));
        } else if (e instanceof CadPolyline) {
          // 【追加 0.706】縦横の尺度が違うときのふくらみ (円弧の区間) は楕円弧になるので、点に分けてから置く (ふくらみ 0)。
          // 【修正 0.185】鏡像のときは、ふくらみ (bulge) の向きも反転する。式は common/geom.rs の cad_place (種類 3)
          const vs = e.verticesArr, d = new Float64Array(2 + 3 * vs.length);
          d[0] = e.closedFlag ? 1 : 0; d[1] = vs.length;
          vs.forEach((v: { point: Point2D; bulge: number }, i: number) => { d[2 + 3 * i] = v.point.x; d[3 + 3 * i] = v.point.y; d[4 + 3 * i] = v.bulge; });
          const F = place(3, PL, d), out: InstanceType<typeof CadPolyline.Vertex>[] = [];
          const split = !!F[0];   // 点に分けた
          for (let i = 1; i + 2 < F.length; i += 3) out.push(new CadPolyline.Vertex(pt2(F, i), split ? 0 : vs[(i - 1) / 3].bulge ? F[i + 2] : vs[(i - 1) / 3].bulge));
          if (e.jwwImage && DocumentPostProcessor._textUnmirrored && out.length === 4) DocumentPostProcessor.placeJwwImage(e, out, insert);
          const pl = new CadPolyline(out, e.closedFlag, resolveByBlock(e._props));
          if (e.jwwImage) pl.jwwImage = true;
          if (e.segDash && !split) pl.segDash = true;   // 【追加 0.2841】線種の模様を頂点ごとに始め直す印も写す (点に分けたふくらみの道は写さない)
          result.push(pl);
        } else if (e instanceof CadText) {
          {
            // 【追加 0.1234】JWW の裏返しの置き方は、文字の向き (基線の方向) を置き方の線形の部分で写した向きにする (字は裏返さない)。
            // 【追加 0.2847】縦横の尺度が違う置き方では、基線の向き・字の高さ・幅係数を置き方の線形の部分で写す。
            // 【修正 0.103】文字列長 (fitW・fitSp) も部分図の縮尺を受ける。式は common/geom.rs の place_text (【変更 0.11053】)
            const al = e.alignPt;
            // 【追加】JWW の部分図の文字 (仕様書 8A.1): 1 = ［文字も倍率］ (符号ごと移す)、2 = 大きさを変えない、3 = 大きさを変えない文字で［文字も倍率］もある
            const mode = !DocumentPostProcessor._textUnmirrored ? 0 : e.jwwKeepSize ? (insert.jwwTextMirror ? 3 : 2) : insert.jwwTextMirror ? 1 : 0;
            const F = place(6, PL, [e.rot, e.h, e.wf, e.fitW, e.fitSp, DocumentPostProcessor._textUnmirrored ? 1 : 0, e.pos.x, e.pos.y, al ? al.x : NaN, al ? al.y : NaN,
              // 【追加 0.12901】縦書きか、文字の長さ (等幅の幅を持たない字は、半角を半分に数えて高さと幅係数から)
              e.isVert ? 1 : 0, [...String(e.txt)].reduce((n: number, c: string) => n + (/[\x20-\x7e\uff61-\uff9f]/.test(c) ? 0.5 : 1), 0) * e.h * (e.wf || 1), e.jwwEnd ?? NaN, mode, [...String(e.txt)].length]);
            const nt = new CadText(pt2(F, 8), F[1], e.txt, F[0], F[2] ? F[3] : e.wf, e.style, e.ha, e.va, al ? pt2(F, 10) : null, e.isVert, resolveByBlock(e._props));
            if (F[4]) nt.fitW = F[5];
            if (F[6]) nt.fitSp = F[7];
            if (e.literal) nt.literal = true;   // 【追加 0.475】
            if (e.halfSp) nt.halfSp = true;   // 【追加 0.616】
            if (e.halfUpright) nt.halfUpright = true;   // 【追加 0.12871】
            if (e.jwwGlyphs) nt.jwwGlyphs = e.jwwGlyphs;   // 【追加 0.3401】特殊文字の字の並び
            if (e.jwwCell) nt.jwwCell = true;   // 【追加 0.3403】字の枠の下の端が始点
            if (e.jwwEmbed !== undefined) nt.jwwEmbed = e.jwwEmbed;   // 【追加 0.3405】埋め込み文字
            if (e.mirror) nt.mirror = e.mirror;   // 【追加 0.706】文字の鏡像の印 (ブロックの鏡像の置き方での文字の扱いは今までどおり)
            if (mode === 1 && insert.xScale() * insert.yScale() < 0) nt.mirror = (e.mirror || 0) ^ 4;   // 【追加】鏡文字 (基線で上下に返す)
            if (e.jwwKeepSize) nt.jwwKeepSize = true;
            if (e.oblique) nt.oblique = e.oblique;   // 【追加 0.971】斜体の角度
            if (e.bold) nt.bold = true;   // 【追加 0.1232】太字
            result.push(nt);
          }
        } else if (e instanceof CadMtext) {
          // 【変更 0.2847】縦横の尺度が違う置き方では、向き・字の高さ・枠の幅を基線の方向の伸びで写す (字の幅は MTEXT に係数が無いので変えない)
          // 【追加 0.3434】段組みの長さは横の倍率、図形の高さは縦の倍率を掛ける。式は common/geom.rs の place_mtext (【変更 0.11053】)
          const c = e.cols, hs = c ? c.heights : [];
          const F = place(7, PL, [e.rot, e.h, e.refW, e.pos.x, e.pos.y, e.defH ?? NaN, c ? c.width : NaN, c ? c.gutter : NaN, hs.length, ...hs]);
          const mt = new CadMtext(pt2(F, 3), F[1], e.txt, F[0], F[2], e.ap, e.style, resolveByBlock(e._props));
          if (e.spacing) mt.spacing = e.spacing;   // 【追加 0.706】
          if (e.spacingExact) mt.spacingExact = true;   // 【追加 0.13901】
          if (c) mt.cols = { ...c, width: F[6], gutter: F[7], heights: Array.from(F.subarray(8)) };
          if (e.defH) mt.defH = F[5];
          if (e.styleWf) mt.styleWf = e.styleWf;
          if (e.styleObl) mt.styleObl = e.styleObl;
          if (e.back) mt.back = true;
          result.push(mt);
        } else if (e instanceof CadSolid) {
          const [a, b, c, d] = pts([e.p1, e.p2, e.p3, e.p4!]);   // 【変更 0.11052】cad_place
          result.push(new CadSolid(a, b, c, d, resolveByBlock(e._props)));
        } else if (e instanceof CadPoint) {
          result.push(new CadPoint(pts([e.pos])[0], resolveByBlock(e._props)));   // 【変更 0.11052】cad_place
        } else if (e instanceof CadXline) {
          // 【追加 0.971】向きは線形の部分だけを掛ける (【変更 0.11052】cad_place の種類 5)
          const F = place(5, PL, [e.base.x, e.base.y, e.dir.x, e.dir.y]);
          result.push(new CadXline(pt2(F, 0), pt2(F, 2), e.ray, resolveByBlock(e._props)));
        } else if (e instanceof CadWipeout) {
          result.push(new CadWipeout(pts(e.boundary), e.frame, resolveByBlock(e._props)));   // 【追加 0.971】(【変更 0.11052】cad_place)
        } else if (e instanceof CadEllipse) {
          // 【追加 0.706】縦横の尺度が違うときは、長軸・短軸を変えた 2 つの直径から新しい楕円の軸を求める。同じときは長軸の端 (中心からの向き) に
          // 回転と尺度だけを掛け、【修正 0.185】鏡像なら媒介変数の角度も反転する。式は common/geom.rs の cad_place (種類 4)
          const F = place(4, PL, [e.centerPt.x, e.centerPt.y, e.majorEnd.x, e.majorEnd.y, e.ratioVal, e.sp, e.ep]);
          result.push(new CadEllipse(pt2(F, 0), pt2(F, 2), F[4], F[5], F[6], resolveByBlock(e._props)));
        } else if (e instanceof CadSpline) {
          const sp = new CadSpline(e.deg, e.flagsVal, e.knotsArr, pts(e.cpts), pts(e.fitPts), resolveByBlock(e._props));   // 【変更 0.11052】cad_place
          if (e.weights) sp.weights = e.weights;   // 【追加 0.706】重みはアフィン変換で変わらない
          result.push(sp);
        } else if (e instanceof CadHatch) {
          // 向き・尺度・グラデーションの向き (【追加 0.4164】鏡像なら向きを返す)・模様の線の組 (【追加 0.706】基準点は点として、向き・ずれ・破線の長さは
          // 線形の部分で変える。【変更 0.974】用紙の mm の破線はそのまま) は common/geom.rs の place_hatch (【変更 0.11053】)
          const L = e.patLines || [], d: number[] = [e.ang, e.scl, e.grad ? e.grad.ang : NaN, e.patPaper ? 1 : 0, L.length];
          for (const l of L) d.push(l.a, l.x, l.y, l.dx, l.dy, l.dash.length, ...l.dash);
          const F = place(8, PL, d);
          const h = new CadHatch(e.boundariesArr.map((loop: Point2D[]) => pts(loop)), e.hType, e.pattern, F[0], F[1], resolveByBlock(e._props));
          if (e.opaque) h.opaque = true;   // 【追加 0.605】
          if (e.printTint !== undefined) h.printTint = e.printTint;   // 【追加 0.13051】印刷の薄い塗り (作り直すときに落ちて、黒く刷っていた)
          if (e.printColor !== undefined) h.printColor = e.printColor;   // 【追加 0.13221】印刷だけで使う元の色
          if (e.style) h.style = e.style;   // 【追加 0.706】
          if (e.patPaper) h.patPaper = true;   // 【追加 0.974】
          if (e.textBoxes) h.textBoxes = e.textBoxes;   // 【追加 0.3435】
          if (e.grad) h.grad = { ...e.grad, ang: F[2] };
          if (e.patLines) {
            let i = 3;
            h.patLines = e.patLines.map(l => {
              const m = l.dash.length, o = { a: F[i], x: F[i + 1], y: F[i + 2], dx: F[i + 3], dy: F[i + 4], dash: e.patPaper ? l.dash : Array.from(F.subarray(i + 5, i + 5 + m)) };
              i += 5 + m;
              return o;
            });
          }
          result.push(h);
        } else if (e instanceof CadDimension) {
          // 【修正 0.209】寸法の向き (ang) は弧度で持っている。【修正 0.103】部分図 (sfig) の縮尺を寸法の文字の高さにも掛ける。
          //   式は common/geom.rs の cad_place の種類 9 (【変更 0.11053】)
          const q = [e.defPt, e.txtPos, e.fp1, e.fp2];
          const F = place(9, PL, [e.ang, e.meas, e.txtH, e.txtRot, ...q.flatMap(p => (p ? [p.x, p.y] : [NaN, NaN]))]);
          const at = (i: number) => (q[i] ? pt2(F, 4 + 2 * i) : null);   // 部品が返した i 番目の点 (無ければ null)
          result.push(new CadDimension(e.blkName, at(0), at(1), at(2), at(3), e.dimType, e.txt, F[1], F[0], resolveByBlock(e._props), F[2], F[3]));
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
        // 【変更 0.11053】見分けと、掛け合わせた置き方の式は common/geom.rs の cad_place の種類 10
        const C = place(10, PL, [e.position().x, e.position().y, e.xScale(), e.yScale(), e.rotation()]);
        if (C[0]) {
          const child = new CadInsert(e.blockName(), e.position(), e.xScale(), e.yScale(), e.rotation(), resolveByBlock(e._props));
          if (e.jwwTextMirror || insert.jwwTextMirror) child.jwwTextMirror = true;
          if (e.clip) { child.clip = e.clip; if (e.clipInv) child.clipInv = true; if (e.clipFrame) child.clipFrame = true; }   // 【追加 0.1185】(反転 0.3436)
          const pl = DocumentPostProcessor.placements;
          // 【追加 0.8361】子はこのブロックの座標で展開する (置いた先の座標でない) ので、中では窓で見分けない
          pc?.seen();
          let xs: CadEntity[];
          this._placedOff++;
          try { xs = this.transformInsertEntities(child, blocks[e.blockName()], blocks, depth + 1, nextVisited); } finally { this._placedOff--; }
          for (const x of xs) {
            const n0 = result.length;
            emit(x);
            const own = this.owners;   // 写した先の図形に、中の配置と自分の配置のレイヤを引き継ぐ (凍結した画層。SXF はここでは控えない)
            if (own && this.ownerFilter) {
              const ol = e.properties().layerName, ls = (own.get(x) || []).concat(this.ownerFilter(ol) ? [ol] : []);
              if (ls.length) for (let i = n0; i < result.length; i++) own.set(result[i], ls);
            }
            if (pl) for (let i = n0; i < result.length; i++) { const a = pl.get(x) || []; pl.set(result[i], a.concat([child])); }
            const xc = this.clips.get(x);   // 【追加 0.1185】子の切り抜きも親の置き方で
            if (xc) for (let i = n0; i < result.length; i++) this.clips.set(result[i], xc.map(poly => this.mapClip(poly, tp)));
          }
        } else {
          const own = DocumentPostProcessor.owners, ol = e.properties().layerName;   // 【追加 0.974】
          const pl = DocumentPostProcessor.placements;   // 【追加 0.1100】
          const child = new CadInsert(e.blockName(), pt2(C, 1), C[3], C[4], C[5], resolveByBlock(e._props));
          if (e.jwwTextMirror || insert.jwwTextMirror) child.jwwTextMirror = true;
          if (e.clip) { child.clip = e.clip; if (e.clipInv) child.clipInv = true; if (e.clipFrame) child.clipFrame = true; }   // 【追加 0.1185】ブロックの座標の境界は、合わせた置き方でそのまま使える (反転 0.3436)
          if (pc) { const r = pc.cull(child, child, blocks[e.blockName()]); if (r !== undefined) { if (r) result.push(r); continue; } }   // 【追加 0.8361】
          for (const x of this.transformInsertEntities(child, blocks[e.blockName()], blocks, depth + 1, nextVisited)) {
            if (own && (!this.ownerFilter || this.ownerFilter(ol))) { const a = own.get(x); if (a) a.push(ol); else own.set(x, [ol]); }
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
      const poly = pts(insert.clip);
      if (insert.clipInv) this.invClips.add(poly);   // 【追加 0.3436】
      for (const r of result) { const a = this.clips.get(r); this.clips.set(r, a ? a.concat([poly]) : [poly]); }
      // 【追加 0.13901】境界の線 ($XCLIPFRAME)。自分の境界では切らない
      if (insert.clipFrame) result.push(new CadPolyline(poly.map(q => new CadPolyline.Vertex(q, 0)), true, insert.properties()));
    }
    // 【追加 0.12871】JWW のブロックの参照に「元データのレイヤを優先する」の旗 (線種番号の 0x40) が無いときは、中身の表示は参照を置いたレイヤで決まる。
    //   部分図の定義と属性を分け合うので、写してからレイヤを替える
    if (ip?.jwwRefLayer) for (const x of result) {
      if (!x._props || x._props.layerName === ip.layerName) continue;
      const np = Object.assign(Object.create(Object.getPrototypeOf(x._props)), x._props) as EntityProperties;
      np.layerName = ip.layerName;
      x._props = np;
    }
    this._expandOut = (this._expandOut || 0) + result.length;
    return result;
  }
}
