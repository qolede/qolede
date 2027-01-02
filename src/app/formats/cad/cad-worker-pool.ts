// 【追加 0.379】01-cad-renderer.ts から分けた: 図面の解析の Worker の起こし方と取り消し、Worker から届いた図面の復元 (中身は 0.378 のまま)。
import { UserError, errorWithKind } from '../../../common/errors';   // 【追加 0.846】
import { CAD_BIG_MS_PER_MB, CAD_FILE_BYTES } from '../../../common/limits';
import { readWhole } from '../../../common/reader-context';   // 【追加 0.1772】【変更 0.1791】readWhole   // 【変更 0.516】上限は台帳から
import { Bounds2D, CadArc, CadBlock, CadCircle, CadColor, CadDimension, CadDocument, CadEllipse, CadEntity, CadHatch, CadHeader, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, CadWipeout, CadXline, EntityProperties, PaperLayout, Point2D, shxMaxBytes } from '../../../cad-engine/index';
import { kernelsModule } from '../../../common/wasm/kernels';   // 【追加 0.1601】
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { fileExt } from '../../../common/file-ext';   // 【追加 0.2261】拡張子の式を 1 つに (47 回目のレビュー RF1)
// =================================================================================================
// 【削除 0.299】let globalCadWorkerUrl (Worker の URL)。0.288・0.289 から作らなくなった。
// 【削除 0.1481】ezjww の WASM (gzip + base64) を読む getEzjwwPack。JWC は TypeScript の読み取り (cad-engine/jwc) になった
// 【削除 0.1631】packText (0.604〜。pack の文字から空白を外す)。最後に使っていた SHA-256 の pack が無くなった (base64ToBytes は空白を読み飛ばす)
// 【削除 0.1491】getInflatePack (inflate の WASM の pack)。展開は TypeScript になった (common/inflate-raw.ts)
// -------------------------------------------------------------------------------------------------
// 【変更 0.288】CAD 解析の Worker は、Vite が組み立てたもの (src/cad-engine/worker.js) を
// window.QdCadWorker として受け取って起こす。0.287 までの getCadWorkerUrl() は、
// script#cad-engine-core と JWC の接続部の文字をつないで Blob の URL を作っていた。
// globalCadWorkerUrl はもう作らない (0.299 で変数も消した)。
// -------------------------------------------------------------------------------------------------
// 【追加 0.212】図面の解析の取り消し (コードレビュー_0209 の M1)
//   0.211 までは解析を取り消す手段が無く、→ キーやスワイプで図面を送ると、前の図面の解析 Worker が
//   最後まで (最大 30 秒) 走り、結果をメイン側で組み立て直してから捨てていた。大きな図面 8 件を
//   続けて送ると 8 本が同時に動いた。表示用の解析は枠 'preview' で 1 本だけにし、次の解析を
//   始めるときと、表示を切り替えたとき (showPreview・resetAppState) に前の Worker を止める。
export const cadParseSlots = new Map<string, () => void>();   // 枠の名前 → 取り消す関数
export function cancelCadParse(slot: string) {   // slot で読んでいる途中の図面があれば、読むのをやめる
  const c = cadParseSlots.get(slot);
  if (c) c();
}
// 【追加 0.852】CAD の解析の Worker を使い回す (画面の待ち時間の改善_0852)。
//   0.851 までは 1 ファイルごとに new window.QdCadWorker() して、終わったら terminate していた。Worker を起こすたびに、
//   Worker の側で読み取り部 (約 500 KB の JS) を読み直し、JWC の接続部も評価し直すので、図面の縮小画像 1 枚ごとにその分だけ遅れた。
//   ・空いている Worker があれば使い、無ければ作る。同時に走る数は今までどおりで、上限は設けない。
//   ・終わったら空きに戻す。空きとして置くのは IDLE_MAX 本まで。空いて IDLE_MS 経ったら terminate してメモリを返す。
//   ・1 本の Worker は一度に 1 件だけ受け持つ。仕事には番号を付け、返信の番号が違えば捨てる。
//   ・タイムアウト・取り消し・onerror・onmessageerror・解析の失敗 (success: false) のときは、その Worker を terminate し、空きに戻さない。
export const CadWorkerPool = {
  IDLE_MAX: 3,   // 【変更 0.2081】2 → 3 (一覧の図面の縮小画像は読み取りを 3 本まで同時に走らせる。shell/thumbnails の CadThumbAhead)
  IDLE_MS: 30000,   // 30 秒
  idle: [] as { worker: Worker; timer: ReturnType<typeof setTimeout> }[],
  make: (): Worker => new window.QdCadWorker(),   // 試験で差し替える
  created: 0,       // 作った数 (試験・計測用)
  /* 空いている Worker を渡す。無ければ作る */
  acquire(): Worker {
    const it = CadWorkerPool.idle.pop();
    if (it) { clearTimeout(it.timer); return it.worker; }
    CadWorkerPool.created++;
    return CadWorkerPool.make();
  },
  /* 仕事が無事に終わった Worker を空きに戻す。空きが一杯なら terminate する */
  release(worker: Worker) {
    worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
    if (CadWorkerPool.idle.length >= CadWorkerPool.IDLE_MAX) { worker.terminate(); return; }
    const it = { worker, timer: setTimeout(() => {
      const i = CadWorkerPool.idle.indexOf(it);
      if (i >= 0) CadWorkerPool.idle.splice(i, 1);
      worker.terminate();
    }, CadWorkerPool.IDLE_MS) };
    CadWorkerPool.idle.push(it);
  },
  /* 空きの Worker をすべて止める (試験と後始末用) */
  clear() {
    for (const it of CadWorkerPool.idle.splice(0)) { clearTimeout(it.timer); it.worker.terminate(); }
  }
};
let cadJobSeq = 0;   // 【追加 0.852】仕事の番号
// 【変更 0.1761】maxBytes = 読む大きさの上限。ふだんは CAD_FILE_BYTES (50 MB)。大きな図面で「開く」を押したときは CAD_FILE_MAX_BYTES (1 GB) を渡す。
//   上限を超えて読むときは、時間切れも 50 MB を超えた 1 MB ごとに CAD_BIG_MS_PER_MB だけ延ばす
/* 【追加 0.1772】読み込みの進み具合。stage: read = ファイルを読む (f = 0〜1)、parse = 図形を読み取る (f = 0〜1。形式が知らせなければ null)、
 *  receive = 読み取った図形を受け取る (f = null) */
export type CadProgress = (stage: 'read' | 'parse' | 'receive', f: number | null) => void;
/* 【追加 0.1772】ファイルを少しずつ読み、読んだ割合を知らせる (丸ごとの arrayBuffer は進み具合が分からない)。
 *  【変更 0.1791】読む繰り返しは common/reader-context の readWhole。stopped (中止・別の図面を開いた) が真になったら読むのをやめて null。
 *  0.1790 までは中止を見ずに最後まで読み、1 GB の図面ではその間の数秒、図面の大きさの分のメモリーを取ったままだった (30 回目のレビュー R2) */
async function readWithProgress(file: File, onProgress: CadProgress, stopped: () => boolean): Promise<ArrayBuffer | null> {
  let last = 0;
  const u8 = await readWhole(file, at => {
    const now = performance.now();
    if (now - last > 100) { last = now; onProgress('read', at / file.size); }
  }, stopped);
  if (!u8) return null;
  if (u8.length !== file.size) throw new Error('ファイルを最後まで読めませんでした');
  onProgress('read', 1);
  return u8.buffer as ArrayBuffer;
}
// 【整理 0.110】new Promise(async …) をやめた。
// Promise の実行関数を async にすると、その中で投げた例外は Promise の
// reject にならず、素の unhandledrejection になる。ここは全体を
// try/catch で包んでいたので実害は無かったが、読む側にその保証が
// 見えない書き方だった。
// ファイルの読み出し (await) を Promise の外へ出し、Worker の
// コールバックを Promise にするという本来の役割だけを中に残す。
// 副次的に、タイムアウトの計測がディスク読み出しを含まなくなり、
// 「解析に 30 秒」という意図どおりの意味になる。
export async function parseCadInWorker(file: File, timeoutMs = 30000, slot: string | null = null, shxFile: Blob | null = null, maxBytes = CAD_FILE_BYTES, onProgress: CadProgress | null = null, paper: string | null = null) {   // 【変更 0.1772】onProgress   // 【変更 0.972】shxFile = Shapefile の索引 // 30,000ms=30秒
  if (file.size > maxBytes) {
    throw new UserError(`CADファイルが大きすぎます (${mbText(file.size)})。ブラウザのフリーズ防止のため処理をスキップしました。`);
  }
  if (file.size > CAD_FILE_BYTES) timeoutMs += Math.ceil((file.size - CAD_FILE_BYTES) / 1048576) * CAD_BIG_MS_PER_MB;
  const ext = fileExt(file.name);
  // 取り消したときに返す例外 (名前を AbortError に)
  const abortError = () => Object.assign(new Error('図面の解析を取り消しました。'), { name: 'AbortError' });
  let aborted = false, abortNow: (() => void) | null = null;
  // myCancel はこの解析を取り消す (同じ枠で次の解析が始まったときにも呼ばれる)。release は終わったら枠から自分を外す
  const myCancel = () => { aborted = true; if (abortNow) abortNow(); };
  const release = () => { if (slot && cadParseSlots.get(slot) === myCancel) cadParseSlots.delete(slot); };   // 自分が使っていた枠を空ける (ほかが使っていれば触らない)
  if (slot) { cancelCadParse(slot); cadParseSlots.set(slot, myCancel); }
  // メインスレッドで安全にバイナリ化してからWorkerへ送る
  let buffer;
  try { buffer = onProgress && file.size > 4 * 1048576 ? await readWithProgress(file, onProgress, () => aborted) : await file.arrayBuffer(); } catch (e) { release(); throw e; }   // 【変更 0.1772】大きいものは少しずつ読んで進み具合を出す。【変更 0.1791】中止したら読むのもやめる (null)
  if (!buffer) { release(); throw abortError(); }   // 【追加 0.1791】読んでいる間に中止した
  // 【追加 0.972】Shapefile の索引 (.shx)。読めなければ使わない (本体を頭から順に読む)
  let shx: ArrayBuffer | undefined;
  // 【変更 0.977】本体から見て多すぎる分は読まない (shxOffsets が「大きすぎる」と知らせる)
  if (shxFile && ext === 'shp') { try { shx = await shxFile.slice(0, shxMaxBytes(buffer.byteLength) + 8).arrayBuffer(); } catch { shx = undefined; } }
  if (aborted) { release(); throw abortError(); }
  const job = new Promise<CadDocument>((resolve, reject) => {
    {
      const worker = CadWorkerPool.acquire();   // 【変更 0.852】0.851 までは new window.QdCadWorker()
      const jobId = ++cadJobSeq;
      let done = false;
      // 【追加 0.852】失敗したときは、その Worker を止めて空きに戻さない (中の状態が壊れているかもしれないため)
      const fail = (err: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timeoutId);
        worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
        worker.terminate();
        reject(err);
      };
      abortNow = () => fail(abortError());
      const timeoutId = setTimeout(() => {
        fail(new UserError('CAD解析がタイムアウトしました。ファイルが複雑すぎるか破損しています。'));   // 【変更 0.852】0.846 の種類 (UserError) のまま、Worker を止めて空きに戻さない
      }, timeoutMs);
      worker.onmessage = (e) => {
        // 【追加 0.852】前の仕事の返信なら捨てる
        if (done || !e.data || e.data.job !== jobId) return;
        // 【追加 0.1772】読み取りの途中の進み具合 (終わりの返事ではない)
        if (typeof e.data.progress === 'number') { if (onProgress) onProgress(e.data.stage === 'send' ? 'receive' : 'parse', e.data.stage === 'send' ? null : e.data.progress); return; }
        const {
          success,
          doc,
          error,
          kind,
          warn
        } = e.data;
        if (!success) { fail(errorWithKind(error, kind)); return; }   // 【変更 0.852】0.846 の失敗の種類を付けたまま、Worker は捨てる
        done = true;
        clearTimeout(timeoutId);
        CadWorkerPool.release(worker);   // 【変更 0.852】0.851 までは terminate
        try {
          const rd: any = rehydrateCadDocument(doc);
          // 【追加 0.109】読み飛ばしの件数を文書に添えて持ち回る。
          // ステータスバーがこれを読んで「読み飛ばし N」を出す。
          if (rd && warn) {
            rd.parseWarn = warn;
            if (warn.count > 0) {
              console.warn('CAD解析で ' + warn.count + ' 件を読み飛ばしました:',
                file.name, warn.samples);
            }
          }
          resolve(rd);
        } catch (rehydrateErr) {
          reject(rehydrateErr);
        }
      };
      worker.onerror = (err) => {
        // 【修正 0.185】ErrorEvent のままだと理由が空や [object Event] と出ていた
        fail(new Error(err?.message || '図面の解析部でエラーが起きました。'));
      };
      // 【追加 0.108】onmessageerror = ワーカーからの返信を構造化複製で
      // 復元できなかった場合に発火する。これが無いと onmessage も onerror も
      // 呼ばれないまま 30 秒のタイムアウトを待つことになり、
      // 「タイムアウトしました」という実態と違うメッセージが出ていた。
      worker.onmessageerror = () => {
        fail(new Error('CAD解析の結果を受け取れませんでした (データの復元に失敗)。'));
      };
      worker.postMessage({
        job: jobId,   // 【追加 0.852】
        buffer: buffer,
        fileName: file.name,
        ext: ext,
        shx,   // 【追加 0.972】
        paper,   // DynaCAD の用紙の色を選んだとき
        kernels: kernelsModule()   // 【追加 0.1601】計算の部品 (組み立て済み。Worker は組み立て直さない)
      }, shx ? [buffer, shx] : [buffer]);
    }
  });
  return job.finally(release);
}
// -------------------------------------------------------------------------------------------------
// 【重大バグ修正】以前はエンティティ復元ロジックがrehydrateCadDocument内にインライン化されており、
// ブロック(plain._blocks)や用紙レイアウト(plain._paperLayouts)の中身はプレーンオブジェクトの
// まま(entities()等のメソッドを持たない)CadDocumentに渡されていた。Web Worker経由の
// postMessage(構造化複製)はクラスのプロトタイプを保持しないため、CadRenderer.render()が
// ブロック展開(block.entities())や用紙レイアウト判定(layout.hasViewports()等)を行うと
// 必ず例外が発生し、ブロック挿入や用紙レイアウトを含む全てのSFC/P21/DXF/DWG/JWWファイルで
// 描画が失敗していた。エンティティ復元処理を関数化し、トップレベル・ブロック内・
// 用紙レイアウト内のいずれでも同じロジックで正しく実クラスへ復元する。
const rehydrateColors = new WeakMap<object, CadColor>();   // 【追加 0.2081】受け取った色の入れ物 → 作り直した CadColor
/* 図形の属性を作り直す (【追加 0.2181】rehydrateEntity から分けた。数の並びで届いた線 (_linePack) も同じ作り方) */
function rehydrateProps(po: any) {
  // 【v0.90】構造化複製でプロトタイプが失われるため CadColor を作り直す。
  // 【変更 0.2081】Worker が同じ値の色を 1 つにして渡す (cad-engine/transfer-share) ので、同じ入れ物の色は同じ CadColor にする (色は書き換えない)
  let color = po.color && typeof po.color === 'object' ? rehydrateColors.get(po.color) : undefined;
  if (!color) { color = CadColor.of(po.color); if (po.color && typeof po.color === 'object') rehydrateColors.set(po.color, color); }
  const props = EntityProperties.of(po.layerName, color, po.lineTypeName, po.lineWeightMm);
  props.handle = po.handle;
  props.penAttr = po.penAttr;
  props.penNumber = po.penNumber;
  props.sxfColorCode = po.sxfColorCode;
  if (po.rasterIdx !== undefined) props.rasterIdx = po.rasterIdx;   // 【追加 0.575】
  if (po.ltScale !== undefined) props.ltScale = po.ltScale;   // 【追加 0.952】
  if (po.alpha !== undefined) props.alpha = po.alpha;   // 【追加 0.1182】
  if (po.fixAt) props.fixAt = new Point2D(po.fixAt.x, po.fixAt.y);   // 【追加 0.974】SXF の矢印・点マーカの置き場所
  if (po.rasterColor) props.rasterColor = CadColor.of(po.rasterColor);   // 【追加 0.576】
  if (po.jwwScreenColor) props.jwwScreenColor = CadColor.of(po.jwwScreenColor);   // 【追加 0.758】
  if (po.pointMm) props.pointMm = po.pointMm;   // 【追加 0.1232】
  // 【追加 0.14351】JWW の印。落ちていたので、画面では点マークが後ろのソリッドに隠れ、「元データのレイヤを優先する」の無いブロックの扱いも効かなかった
  if (po.jwwMark) props.jwwMark = true;
  if (po.jwwInBlock) props.jwwInBlock = true;
  if (po.jwwRefLayer) props.jwwRefLayer = true;
  return props;
}
export function rehydrateEntity(e: any) {   // e: Worker から構造化複製で届いた図形 (プロトタイプの無い入れ物)
  if (!e || !e._props) return null;
  const props = rehydrateProps(e._props);
  if (e.base && e.dir && e.ray !== undefined) {   // 【追加 0.971】
    const x = new CadXline(new Point2D(e.base.x, e.base.y), new Point2D(e.dir.x, e.dir.y), !!e.ray, props);
    if (e.noExtent) x.noExtent = true;   // 範囲に入れない印は写しにも持たせる
    return x;
  }
  if (Array.isArray(e.boundary) && e.frame !== undefined) return new CadWipeout(e.boundary.map((p: any) => new Point2D(p.x, p.y)), !!e.frame, props);   // 【追加 0.971】
  if (e.startPt && e.endPt) return new CadLine(new Point2D(e.startPt.x, e.startPt.y), new Point2D(e.endPt.x, e.endPt.y), props);
  if (e.r !== undefined && e.sa !== undefined) return new CadArc(new Point2D(e.centerPt.x, e.centerPt.y), e.r, e.sa, e.ea, props, e.isCw);
  if (e.r !== undefined && e.sa === undefined) return new CadCircle(new Point2D(e.centerPt.x, e.centerPt.y), e.r, props);
  if (e.verticesArr) {
    const pl = new CadPolyline(e.verticesArr.map((v: any) => new CadPolyline.Vertex(new Point2D(v.point.x, v.point.y), v.bulge)), e.closedFlag, props);
    if (e.segDash === true) pl.segDash = true;   // 【追加 0.2841】
    if (e.vpBorder === true) pl.vpBorder = true;
    return pl;
  }
  if (e.p1 && e.p2 && e.p3) return new CadSolid(new Point2D(e.p1.x, e.p1.y), new Point2D(e.p2.x, e.p2.y), new Point2D(e.p3.x, e.p3.y), e.p4 ? new Point2D(e.p4.x, e.p4.y) : null, props);
  if (e.txt !== undefined && e.wf !== undefined) {
    const rt = new CadText(new Point2D(e.pos.x, e.pos.y), e.h, e.txt, e.rot, e.wf, e.style, e.ha, e.va, e.alignPt ? new Point2D(e.alignPt.x, e.alignPt.y) : null, e.isVert, props);
    // 【修正 0.103】Workerからの構造化複製で fitW が失われないよう明示的に復元する。
    if (isFinite(e.fitW) && e.fitW > 0) rt.fitW = e.fitW;
    if (isFinite(e.fitSp) && e.fitSp !== 0) rt.fitSp = e.fitSp;
    if (e.literal) rt.literal = true;   // 【追加 0.475】
    if (e.halfSp) rt.halfSp = true;   // 【追加 0.616】
    if (e.halfUpright) rt.halfUpright = true;   // 【追加 0.12871】
    if (Array.isArray(e.jwwGlyphs)) rt.jwwGlyphs = e.jwwGlyphs;   // 【追加 0.3401】特殊文字
    if (e.jwwCell) rt.jwwCell = true;   // 【追加 0.3403】
    if (e.jwwKeepSize) rt.jwwKeepSize = true;   // 【追加】文字の背景を付けない文字
    if (typeof e.jwwEmbed === 'number') rt.jwwEmbed = e.jwwEmbed;   // 【追加 0.3405】埋め込み文字
    if (e.mirror) rt.mirror = e.mirror;   // 【追加 0.706】
    if (e.oblique) rt.oblique = e.oblique;   // 【追加 0.971】
    if (e.bold) rt.bold = true;   // 【追加 0.1232】
    return rt;
  }
  if (e.txt !== undefined && e.refW !== undefined) {
    const mt = new CadMtext(new Point2D(e.pos.x, e.pos.y), e.h, e.txt, e.rot, e.refW, e.ap, e.style, props);
    if (e.spacing) mt.spacing = e.spacing;   // 【追加 0.706】
    if (e.spacingExact) mt.spacingExact = true;   // 【追加 0.13901】
    if (e.cols) mt.cols = e.cols;   // 【追加 0.3434】段組み・図形の高さ・文字スタイルの幅係数と斜体
    if (e.defH) mt.defH = e.defH;
    if (e.styleWf) mt.styleWf = e.styleWf;
    if (e.styleObl) mt.styleObl = e.styleObl;
    if (e.back) mt.back = true;
    return mt;
  }
  if (e.ratioVal !== undefined) return new CadEllipse(new Point2D(e.centerPt.x, e.centerPt.y), new Point2D(e.majorEnd.x, e.majorEnd.y), e.ratioVal, e.sp, e.ep, props);
  if (e.cpts !== undefined) {
    const sp = new CadSpline(e.deg, e.flagsVal, e.knotsArr, e.cpts.map((p: any) => new Point2D(p.x, p.y)), (e.fitPts || []).map((p: any) => new Point2D(p.x, p.y)), props);
    if (Array.isArray(e.weights)) sp.weights = e.weights;   // 【追加 0.706】
    return sp;
  }
  if (e.dimType !== undefined) return new CadDimension(e.blkName, e.defPt ? new Point2D(e.defPt.x, e.defPt.y) : null, e.txtPos ? new Point2D(e.txtPos.x, e.txtPos.y) : null, e.fp1 ? new Point2D(e.fp1.x, e.fp1.y) : null, e.fp2 ? new Point2D(e.fp2.x, e.fp2.y) : null, e.dimType, e.txt, e.meas, e.ang, props, e.txtH, e.txtRot);
  if (e.boundariesArr !== undefined) {
    const h = new CadHatch(e.boundariesArr.map((loop: any[]) => loop.map((p: any) => new Point2D(p.x, p.y))), e.hType, e.pattern, e.ang, e.scl, props);
    if (e.opaque) h.opaque = true;   // 【追加 0.605】
    if (e.printTint !== undefined) h.printTint = e.printTint;   // 【追加 0.13051】印刷の薄い塗り (作り直すときに落ちて、黒く刷っていた)
    if (e.printColor !== undefined) h.printColor = e.printColor;   // 【追加 0.13221】印刷だけで使う元の色
    if (e.style) h.style = e.style;   // 【追加 0.706】
    if (Array.isArray(e.patLines)) h.patLines = e.patLines;
    if (e.patPaper) h.patPaper = true;   // 【追加 0.974】
    if (Array.isArray(e.textBoxes)) h.textBoxes = e.textBoxes;   // 【追加 0.3435】
    if (e.grad && typeof e.grad.c1 === 'string') h.grad = e.grad;   // 【追加 0.4164】
    return h;
  }
  if (e._blockName !== undefined && e.pos !== undefined) {
    const ins = new CadInsert(e._blockName, new Point2D(e.pos.x, e.pos.y), e.sx, e.sy, e.rot, props);
    if (Array.isArray(e.clip)) ins.clip = e.clip.map((q: any) => new Point2D(q.x, q.y));   // 【追加 0.1185】ブロックの切り抜き
    if (e.clipInv) ins.clipInv = true;   // 【追加 0.3436】反転
    if (e.clipFrame) ins.clipFrame = true;   // 【追加 0.13901】
    return ins;
  }
  if (e.pos !== undefined) return new CadPoint(new Point2D(e.pos.x, e.pos.y), props);
  return new CadEntity(props);
}
// -------------------------------------------------------------------------------------------------
/* 【追加 0.2181】Worker が数の並びにまとめて渡した図形 (cad-engine/transfer-share の TransferPack)。属性の表 (props) はハンドルを除いた値が
 *  同じ図形で 1 つを分け合うので、属性は図形ごとに作り直し、ハンドルは図形ごとの表から入れる。番号が並びの外なら null (並びから外す)
 *  【変更 0.3421】図形の並びの数は「番号 × 8 + 種類」(0 線・1 ポリライン・2 円・3 円弧・4 ソリッド・5 点・6 ハッチング)。0.2181 は線と
 *  ポリラインだけで、線が 0 以上、ポリラインが負だった */
function packProps(sp: any, pis: any, phs: any, n: number) {
  if (!pis || !(n < pis.length)) return null;
  const po = sp.props[pis[n]];
  if (!po) return null;
  const props = rehydrateProps(po);
  props.handle = phs[n];
  return props;
}
// 数の並び a の i 番目からの 2 つを点にする
const P = (a: any, i: number) => new Point2D(a[i], a[i + 1]);
// Worker が数の並びにまとめた線・ポリラインなど (slot の下 3 ビットが種類、残りが番号) を図形に戻す
function shapeFromPack(sp: any, slot: number) {
  if (!(Number.isInteger(slot) && slot >= 0)) return null;
  const kind = slot % 8, n = (slot - kind) / 8;
  switch (kind) {
    case 0: {
      const xy = sp.lxy, o = n * 4, props = packProps(sp, sp.lpi, sp.lph, n);
      if (!props || !(o + 3 < xy.length)) return null;
      return new CadLine(P(xy, o), P(xy, o + 2), props);
    }
    case 1: {
      const props = packProps(sp, sp.ppi, sp.pph, n);
      if (!props || !(n + 1 < sp.po.length)) return null;
      const pv = sp.pv, a = sp.po[n], b = sp.po[n + 1];
      if (!(a <= b && b * 3 <= pv.length)) return null;
      const vs = new Array(b - a);
      for (let i = a; i < b; i++) vs[i - a] = new CadPolyline.Vertex(P(pv, i * 3), pv[i * 3 + 2]);
      const pl = new CadPolyline(vs, (sp.pc[n] & 1) === 1, props);
      if (sp.pc[n] & 2) pl.segDash = true;   // 【追加 0.2841】線種の模様を頂点ごとに始め直す
      return pl;
    }
    case 2: {
      const cv = sp.cv, o = n * 3, props = cv && packProps(sp, sp.cpi, sp.cph, n);
      if (!props || !(o + 2 < cv.length)) return null;
      return new CadCircle(P(cv, o), cv[o + 2], props);
    }
    case 3: {
      const av = sp.av, o = n * 5, props = av && packProps(sp, sp.api, sp.aph, n);
      if (!props || !(o + 4 < av.length)) return null;
      return new CadArc(P(av, o), av[o + 2], av[o + 3], av[o + 4], props, sp.acw[n] === 1);
    }
    case 4: {
      const sv = sp.sv, o = n * 8, props = sv && packProps(sp, sp.spi, sp.sph, n);
      if (!props || !(o + 7 < sv.length)) return null;
      return new CadSolid(P(sv, o), P(sv, o + 2), P(sv, o + 4), P(sv, o + 6), props);
    }
    case 5: {
      const v = sp.ptv, o = n * 2, props = v && packProps(sp, sp.ptpi, sp.ptph, n);
      if (!props || !(o + 1 < v.length)) return null;
      return new CadPoint(P(v, o), props);
    }
    case 6: {
      const props = sp.hv && packProps(sp, sp.hpi, sp.hph, n);
      if (!props || !(n + 1 < sp.hho.length)) return null;
      const hv = sp.hv, hlo = sp.hlo, la = sp.hho[n], lb = sp.hho[n + 1];
      if (!(la <= lb && lb < hlo.length)) return null;
      const loops = new Array(lb - la);
      for (let l = la; l < lb; l++) {
        const a = hlo[l], b = hlo[l + 1];
        if (!(a <= b && b * 2 <= hv.length)) return null;
        const pts = new Array(b - a);
        for (let i = a; i < b; i++) pts[i - a] = P(hv, i * 2);
        loops[l - la] = pts;
      }
      const h = new CadHatch(loops, sp.hm[n * 2], sp.hm[n * 2 + 1], sp.hs[n * 2], sp.hs[n * 2 + 1], props);
      if (sp.ho[n] === 1) h.opaque = true;
      return h;
    }
  }
  return null;
}
export function rehydrateCadDocument(plain: any) {   // plain: Worker から届いた CadDocument (プロトタイプの無い入れ物)
  if (!plain) return null;
  // 【変更 0.857】表は Object.prototype を継がない入れ物にする。constructor・toString という名前のレイヤー・ブロックを引いたとき、
  // 継いだ関数を「ある」と見なしていた (寸法のブロックで TypeError になり、図面が出なかった。0.802 のレビューの A5)
  const layers: Record<string, CadLayer> = Object.create(null);
  if (plain._layers) {
    for (const [name, l] of Object.entries(plain._layers)) {
      // 【重大バグ修正 v0.90】以前は lineTypeName と lineWeightMm を復元して
      // おらず、Worker から戻った時点で全レイヤーが既定値("" / -1.0)に
      // なっていた。resolveStrokeWidth()/resolveDashArray() は
      // 「エンティティが ByLayer のときレイヤーの値にフォールバックする」
      // 実装なので、実質レイヤーの線幅・線種が一度も効いていなかった。
      layers[name] = new CadLayer((l as any).name, CadColor.of((l as any).color), (l as any).visible, (l as any).plottable,
        (l as any).lineTypeName || "", ((l as any).lineWeightMm === undefined ? -1.0 : (l as any).lineWeightMm));
      if ((l as { frozen?: boolean }).frozen) layers[name].frozen = true;
      if (typeof (l as any).alpha === 'number') layers[name].alpha = (l as any).alpha;   // 【追加 0.1182】
    }
  }
  // 【追加 0.2181】Worker が数の並びにまとめた線・ポリライン (shapeFromPack)。図形の並びの数の所に作る
  const sp = plain._shapePack;
  const one = sp && sp.props && sp.lxy && sp.pv
    ? (e: any) => typeof e === 'number' ? shapeFromPack(sp, e) : rehydrateEntity(e)
    : rehydrateEntity;
  const entities = (plain._entities || []).map(one).filter((e: CadEntity | null) => e != null);
  // ブロックを実CadBlockへ復元(中のエンティティも再帰的に復元する)
  const blocks: Record<string, CadBlock> = Object.create(null);   // 【変更 0.857】上の layers と同じ
  if (plain._blocks) {
    for (const [name, b] of Object.entries(plain._blocks)) {
      const blockEntities = ((b as any).entitiesArr || []).map(one).filter((e: CadEntity | null) => e != null);   // ブロックの中の図形を元の型に戻す
      const basePt = (b as any).basePt ? new Point2D((b as any).basePt.x, (b as any).basePt.y) : new Point2D(0, 0);
      blocks[name] = new CadBlock((b as any)._name, basePt, blockEntities);
    }
  }
  // 用紙レイアウト・ビューポートを実クラスへ復元
  const paperLayouts = (plain._paperLayouts || []).map((pl: any) => {
    const plEntities = (pl.entitiesArr || []).map(one).filter((e: CadEntity | null) => e != null);   // 用紙の図形を元の型に戻す
    const viewports = (pl.viewportsArr || []).map((vp: any) => {   // ビューポートを元の型に戻す
      const v = new CadViewport(
        vp.id,
        new Point2D(vp.paperCenterPt.x, vp.paperCenterPt.y),
        vp.paperW, vp.paperH,
        new Point2D(vp.modelCenterPt.x, vp.modelCenterPt.y),
        vp.modelH
      );
      if (Array.isArray(vp.frozen) && vp.frozen.length) v.frozen = vp.frozen.map(String);   // 【追加 0.971】
      if (Array.isArray(vp.clip) && vp.clip.length >= 3) v.clip = vp.clip.map((q: any) => new Point2D(+q.x, +q.y));   // 【追加 0.1179】多角形のビューポート
      if (vp.twist) { v.twist = vp.twist; v.target = vp.target ? new Point2D(vp.target.x, vp.target.y) : new Point2D(0, 0); }   // 【追加 0.706】
      if (vp.tilt) { v.tilt = { ...vp.tilt }; v.target = vp.target ? new Point2D(vp.target.x, vp.target.y) : new Point2D(0, 0); }   // 見る向きの傾き
      return v;
    });
    const frameBounds = pl.frameBds ? new Bounds2D(pl.frameBds.minX, pl.frameBds.minY, pl.frameBds.maxX, pl.frameBds.maxY) : null;
    const drawingArea = pl.drawingAreaBds ? new Bounds2D(pl.drawingAreaBds.minX, pl.drawingAreaBds.minY, pl.drawingAreaBds.maxX, pl.drawingAreaBds.maxY) : null;
    return new PaperLayout(plEntities, frameBounds, drawingArea, viewports, pl.paperW, pl.paperH, pl.plotRot, pl.layoutName || '',
      { units: pl.paperUnits, margins: pl.paperMargins });
  });
  // 【修正 0.106】ヘッダは構造化複製でプロトタイプを失い、変数を引く
  // variable() が消えていた。DXF の $LWDISPLAY / $INSUNITS を描画側で
  // 見るようになったので、CadHeader として復元する。
  const hdrVars = (plain._header && plain._header.variables) ? plain._header.variables :
    (plain._header && typeof plain._header === 'object' ? plain._header : {});
  const rdoc = new CadDocument(new CadHeader(hdrVars), layers, blocks, entities, paperLayouts, plain._lineTypes);
  if (plain._sxfRasters) rdoc._sxfRasters = plain._sxfRasters;   // 【追加 0.575】
  if (plain._jww) rdoc._jww = plain._jww;   // 【追加 0.1033】JWW の用紙・レイヤグループ
  if (plain._dwgInfo) rdoc._dwgInfo = plain._dwgInfo;   // 【追加 0.1215】DWG の図面のプロパティ
  if (plain._sxfTitle) rdoc._sxfTitle = plain._sxfTitle;   // 【追加 0.578】
  if (plain._sxfSafName) rdoc._sxfSafName = plain._sxfSafName;   // 【追加 0.579】
  if (plain._sxfBg) rdoc._sxfBg = plain._sxfBg;
  if (plain._sxfFiles) rdoc._sxfFiles = plain._sxfFiles;         // 【追加 0.579】
  if (plain._sxfAtrf) rdoc._sxfAtrf = plain._sxfAtrf;
  if (plain._sxfGroupNames) rdoc._sxfGroupNames = plain._sxfGroupNames;   // 【追加 0.1100】            // 【追加 0.1099】
  if (plain._sxfOrder) rdoc._sxfOrder = true;   // 【追加 0.974】
  if (plain._fillsUnder) rdoc._fillsUnder = true;   // 【追加 0.14371】
  if (plain._sxfDup !== undefined) rdoc._sxfDup = plain._sxfDup;   // 【追加 0.14571】
  if (plain._sxfCheck) rdoc._sxfCheck = plain._sxfCheck;   // 【追加 0.974】
  if (plain._shp) rdoc._shp = plain._shp;   // 【追加 0.947】Shapefile の図形の数・範囲
  if (plain._sima) rdoc._sima = plain._sima;   // 【追加 0.956】SIMA の点・画地・縦断・横断
  if (plain._dm) rdoc._dm = plain._dm;   // 【追加 0.957】DM の図郭・要素の属性
  if (plain._dcz) rdoc._dcz = plain._dcz;   // 【追加 0.1342】DynaCAD の図面の版・題名・描いた図形の数
  if (plain._boundsSkipHidden) rdoc._boundsSkipHidden = true;   // 【追加 0.1362】
  if (plain._geo) rdoc._geo = plain._geo;   // 【追加 0.1183】地理的位置 (GEODATA)
  if (plain._sxfGeo) rdoc._sxfGeo = plain._sxfGeo;   // 【追加 0.7901】SXF の測地座標系の部分図
  if (plain._drawOrder) rdoc._drawOrder = true;   // 【追加 0.1184】描く順 (SORTENTSTABLE) で並べ替えた
  if (plain._lineTexts) rdoc._lineTexts = plain._lineTexts;
  if (plain._msLtScale) rdoc._msLtScale = plain._msLtScale;
  if (plain._textFonts) rdoc._textFonts = plain._textFonts;   // 【追加 0.4062】文字スタイルの TrueType の書体名
  return rdoc;
}
