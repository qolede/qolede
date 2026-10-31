// 【追加 0.379】06-dwg.ts から分けた (中身は 0.378 のまま)。
import { DWG_LAYER_ENTRIES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { CadArc, CadCircle, CadColor, CadDimension, CadEllipse, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, CadViewport, EntityProperties, ParseWarn, Point2D } from './00-model';
import { DwgBitReader } from './06-dwg-bits';
import { DwgHelpers } from './06-dwg-helpers';
// 【追加 0.319】型。ハンドルの参照 (readHandle の結果)
export interface DwgHandleRef { code: number; offset: bigint; }
/** オブジェクトを読むリーダーと、型・大きさ (getObjectReaderAndType の結果) */
export interface DwgObjInfo {
  reader: DwgBitReader; type: number; dsAlreadyConsumed: boolean; selfHandleAndEedConsumed: boolean;
  stringReader: DwgBitReader | null; handleReader: DwgBitReader | null; start: number; ds: number;
}
/** LAYOUT から読んだシートの名前・タブ順・用紙 */
export interface DwgLayoutInfo { name: string; tab: number; paperW: number; paperH: number; plotRot: number; units: number; margins: number[]; }
// =================================================================================================
// ====== DWG Shared Utilities ======
// =================================================================================================
export class BaseDwgParser {
  // 【追加 0.294】TypeScript のための値の宣言 (JS から推し量った型)
  declare objectMap: any;
  declare isR2013: any;
  declare objectsData: any;
  declare layerCtrl: any;
  declare insertHasAttribs: any;
  declare insertOwnedObjectCount: any;
  declare _layerNameCache: any;
  declare _lineTypeNameCache: any;
  declare _blockHeaderNameCache: any;
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】バージョンごとに異なるオブジェクト読み取り手段を統一する
  // 共通ヘルパー。Dwg2004Parserのthis.createObjReader(offset)はDwgBitReaderを
  // 返すのみでtype/ds(dataSizeBits)とも未読。Dwg2007/2010Parserの
  // this.createObjCtx(offset)は内部で既にtype+dsの両方を読み進めてしまう
  // (エンティティ解析フローの都合上)。この違いをdsAlreadyConsumedで
  // 呼び出し側に伝え、二重読み取りによるビット位置ずれを防ぐ。
  getObjectReaderAndType(offset: number): DwgObjInfo {
    if ((this as any).createObjReader) {
      const r = (this as any).createObjReader(offset);   // 【変更 0.294】派生クラス (Dwg2004Parser) が持つ
      // 【v0.91】ハンドルセクションへジャンプできるよう、type を読む前の
      // ビット位置(objectDataStart 相当)を控えておく。
      const start0 = r.position();
      return {
        reader: r,
        type: r.readBS(),
        dsAlreadyConsumed: false,
        selfHandleAndEedConsumed: false,
        stringReader: null,
        handleReader: null,
        start: start0,
        ds: 0
      };
    }
    const ctx = (this as any).createObjCtx(offset);   // 【変更 0.294】派生クラス (Dwg2007/2010Parser) が持つ
    // 【重大バグ修正】Dwg2010ParserのcreateObjCtxは、type+dsだけでなく
    // selfHandle(自己ハンドル)とEED(拡張エンティティデータ)のスキップまで
    // 内部で既に消費している(2007版はtype+dsのみ)。この違いを区別しないと、
    // 呼び出し側がselfHandle/EEDを二重に読んでビット位置がずれ、EOF例外に
    // なる(実データ: visualization_-_conference_room.dwg等のR2010ファイルで
    // 全てのブロック名が解決できなかった原因)。
    const isR2010 = this.constructor.name === 'Dwg2010Parser';
    return {
      reader: ctx.reader,
      type: ctx.type,
      dsAlreadyConsumed: true,
      selfHandleAndEedConsumed: isR2010,
      stringReader: ctx.stringReader,
      // 【v0.91】R2010 はハンドルセクションが本体とは別のリーダー
      // (handleReader)になっている。R2007 は本体リーダーを start+ds へ
      // 移動して読む。両者の違いをここで吸収する。
      handleReader: ctx.handleReader || null,
      start: ctx.start,
      ds: ctx.ds
    };
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】名前文字列を読む共通ヘルパー。R2004以前はT型(本体リーダーから
  // readText())、R2007以降はTU型(本体リーダーとは別の文字列ストリームから
  // readTU())という違いを吸収する。以前はr.readText()に固定していたため、
  // R2007/2010では本体リーダーの境界を超えてEOF例外になり、ブロック名等が
  // 常に解決できなかった(実データ: blocks_and_tables系ファイルで確認)。
  readNameString(r: DwgBitReader, stringReader: DwgBitReader | null): string {
    return stringReader ? stringReader.readTU() : r.readText();
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルからレイヤー名を解決する(mathacad Dwg2004/2007/2010Parser の
  // resolveLayerName() 相当)。以前はこのロジックが無く、全エンティティのレイヤー名が
  // 強制的に"0"になっていた。呼び出し元(各バージョンパーサー)はthis.objectMapを持つ前提。
  resolveLayerName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return "0";
    // 【性能バグ修正】以前はキャッシュが無く、同じハンドルに対して呼ばれる
    // 度にゼロからビット単位の解析をやり直していた。大量のエンティティが
    // 同じレイヤーを共有する実ファイル(landscape_plan.dwg等)では、本来
    // O(一意なレイヤー数)で済むはずの処理がO(エンティティ数)回の重い
    // 再解析になっており、大きなファイルで極端に遅くなる(ハングのように
    // 見える)原因になっていた。mathacad Java版のparsedObjectsキャッシュに
    // 相当するものを追加する。
    this._layerNameCache = this._layerNameCache || new Map();
    if (this._layerNameCache.has(handle)) return this._layerNameCache.get(handle);
    let result = "0";
    try {
      const {
        reader: r,
        type,
        dsAlreadyConsumed,
        selfHandleAndEedConsumed,
        stringReader
      } = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (type === 51) { // LAYERオブジェクトである場合のみ
        if (!dsAlreadyConsumed) r.readRL(); // dataSizeBits(2004のみ未読のため読む)
        if (!selfHandleAndEedConsumed) {
          r.readHandle(); // self handle
          let eed = r.readBS();
          while (eed > 0) {
            r.readHandle();
            r.skip(eed * 8);
            eed = r.readBS();
          }
        }
        r.readBL(); // numReactors
        r.readBit(); // xDicMissing
        const name = this.readNameString(r, stringReader);
        result = name || "0";
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.resolveLayerName", e); }
    this._layerNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91 重大バグ修正】DWG の LAYER オブジェクトから「名前」しか読み取って
  // いなかった。色・表示/非表示・凍結・印刷可否・線種・線幅は一切取り込まれず、
  // CadDocument には常に {"0": defaultLayer()} だけが登録されていた。
  // DWG のエンティティは既定で色も線幅も ByLayer なので、この結果
  //   ・レイヤーで色分けされた図面が全部同じ色(ACI 7)で描かれる
  //   ・レイヤーごとの線幅・線種が一切効かない
  //   ・非表示/凍結レイヤーがそのまま描画されてしまう
  //   ・v0.90 で追加したレイヤー表示/非表示 UI に実際のレイヤー色が出ない
  // という症状になっていた。mathacad の Dwg2004/2007/2010Parser にある
  // parseLayers() / parseLayerObject() を、バージョン差を吸収しつつ
  // BaseDwgParser 側へ 1 つにまとめて移植する。
  parseLayers() {
    const layers: Record<string, CadLayer> = {};
    const ctrl = this.layerCtrl;
    if (ctrl && this.objectMap.has(ctrl)) {
      try {
        const info = this.getObjectReaderAndType(this.objectMap.get(ctrl));
        const r = info.reader;
        // 【v0.91】R2004 は ds をここで初めて読む。handleSectionReader() が
        // start+ds へジャンプできるよう info 側にも書き戻す。
        if (!info.dsAlreadyConsumed) info.ds = r.readRL();
        if (!info.selfHandleAndEedConsumed) {
          r.readHandle();
          let eed = r.readBS();
          while (eed > 0) {
            r.readHandle();
            r.skip(eed * 8);
            eed = r.readBS();
          }
        }
        const numReactors = r.readBL();
        const xDicMissing = r.readBit();
        // 【v0.91 重大バグ修正】R2013+(AC1027/AC1032)は非エンティティ共通
        // データに has_ds_data ビットが 1 個増える。これを読み飛ばさないと
        // 以降のビット位置が 1 ビットずれ、numEntries が壊れた巨大値になり
        // レイヤー解析が丸ごと失敗していた(実データ: arc_2013.dwg・
        // polyline2d_line_2013.dwg で確認)。同じ処理が parseBlocks() 側には
        // 既にあり、レイヤー側だけ抜けていた。
        if (this.isR2013) r.readBit();
        const numEntries = r.readBL();
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // parent
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        // 【安全策】壊れたファイルでは numEntries が巨大値になりうるので上限を設ける
        const n = Math.max(0, Math.min(numEntries, DWG_LAYER_ENTRIES));
        for (let i = 0; i < n; i++) {
          const h = DwgHelpers.resolveHandle(hr.readHandle(), ctrl);
          const lay = this.parseLayerObject(h);
          if (lay) layers[lay.name] = lay;
        }
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayers", e); }
    }
    if (!layers["0"]) layers["0"] = CadLayer.defaultLayer();
    return layers;
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.134】LAYOUT オブジェクト (型 0x52 = 82) からシートの名前と
  // 並び順 (タブ順) を読む。返すのは 用紙空間ブロックのキー → {name, tab}。
  //
  // 0.133 でシートを取りこぼさなくなったが、並び順は blocks{} に入った順
  // (= BLOCK_CONTROL のハンドル列の順) のままで、同じ図面を DXF で開いた
  // ときと逆になっていた (pumping_station は DWG が [断面図, 平面図]、
  // DXF が [平面図, 断面図])。並び順は LAYOUT の「タブ順 (グループ 71)」が
  // 持っているので、そこから取る。シート名 (グループ 1) も同じ場所にあり、
  // 0.132 で入れた切替 UI がそのまま名前を出せるようになる。
  //
  // LAYOUT のデータ部の並び (ODA 仕様。R2004 以降):
  //   AcDbPlotSettings … ページ設定名(1) / プリンタ構成(2) / フラグ(70) /
  //     余白 4 つ(40..43) / 用紙幅(44) / 用紙高さ(45) / 用紙サイズ名(4) /
  //     プロット原点(46,47) / 用紙単位(72) / 回転(73) / 種別(74) /
  //     ウィンドウ最小(48,49) / 最大(140,141) / 実寸(142) / 図面単位(143) /
  //     スタイルシート(7) / 尺度種別(75) / 尺度(147) /
  //     用紙イメージ原点(148,149) / シェード出力 3 つ(76,77,78)
  //   AcDbLayout … シート名(1) / タブ順(71) / …
  // R2007 以降は文字列だけが別ストリームにあるので、本体側は文字列を
  // 読まずに進み、最後に文字列ストリームから 5 個目 (= シート名) を取る。
  //
  // 用紙幅・高さ・回転もこの並びの途中で取れるが、今は使っていない
  // (現状は外接矩形からの推測値 inferPaperSize を使っており、実測値へ
  //  差し替えると描画結果が変わるため、別の版で扱う)。
  parseLayoutInfos(psBlockKeyByHandle: Map<bigint, string>) {
    const res = new Map<string, DwgLayoutInfo>();
    if (!psBlockKeyByHandle || psBlockKeyByHandle.size === 0) return res;
    if (!this.objectMap || !this.objectsData) return res;
    for (const [h, off] of this.objectMap.entries()) {
      if (off < 0 || off >= this.objectsData.length) continue;
      // 型を見るだけの走査。ここで転ぶオブジェクトは図面の中身とは
      // 関係がない (ハンドル表に載っているだけの壊れた位置など) ので、
      // 利用者向けの「読み飛ばし件数」には数えない。
      let info;
      try {
        info = this.getObjectReaderAndType(off);
      } catch (e) { continue; }
      if (!info || info.type !== 82) continue; // LAYOUT 以外は見ない
      try {
        const r = info.reader,
          S = info.stringReader;
        if (!info.dsAlreadyConsumed) info.ds = r.readRL();
        if (!info.selfHandleAndEedConsumed) {
          r.readHandle(); // self handle
          let eed = r.readBS();
          while (eed > 0) {
            r.readHandle();
            r.skip(eed * 8);
            eed = r.readBS();
          }
        }
        const numReactors = r.readBL();
        const xDicMissing = r.readBit();
        if (this.isR2013) r.readBit(); // has_ds_data (R2013+)
        // R2007 以降は文字列が別ストリームなので本体側では読まない
        const T = () => {
          if (!S) r.readText();
        };
        // --- AcDbPlotSettings ---
        T(); // ページ設定名 (1)
        T(); // プリンタ / 構成ファイル (2)
        r.readBS(); // プロット設定フラグ (70)
        const mLeft = r.readBD(),
          mBottom = r.readBD(),
          mRight = r.readBD(),
          mTop = r.readBD(); // 余白 (40,41,42,43)
        const pW = r.readBD(),
          pH = r.readBD(); // 用紙幅 (44) / 用紙高さ (45)
        T(); // 用紙サイズ名 (4)
        r.readBD();
        r.readBD(); // プロット原点 (46,47)
        const pUnits = r.readBS(); // 用紙単位 (72) 0=inch / 1=mm / 2=pixel
        const pRot = r.readBS(); // プロット回転 (73)
        r.readBS(); // プロット種別 (74)
        r.readBD();
        r.readBD(); // ウィンドウ最小 (48,49)
        r.readBD();
        r.readBD(); // ウィンドウ最大 (140,141)
        r.readBD();
        r.readBD(); // 実寸 (142) / 図面単位 (143)
        T(); // 現在のスタイルシート (7)
        r.readBS(); // 尺度種別 (75)
        r.readBD(); // 尺度 (147)
        r.readBD();
        r.readBD(); // 用紙イメージ原点 (148,149)
        r.readBS();
        r.readBS();
        r.readBS(); // シェード出力 (76,77,78)
        // --- AcDbLayout ---
        let name;
        if (S) {
          // 文字列ストリームの 5 個目がシート名
          let s = "";
          for (let i = 0; i < 5; i++) s = S.readTU();
          name = s;
        } else {
          name = r.readText();
        }
        const tab = r.readBL(); // タブ順 (71)
        // --- ハンドル部から、このレイアウトが使う用紙空間ブロックを引く ---
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // 所有者 (ACAD_LAYOUT 辞書)
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        // 用紙空間ブロックの手前に入るハンドルの数は版によって違う
        // (実測: R2004 は 1 つ、R2007 以降は 2 つ)。数を決め打ちせず、
        // 解析済みの用紙空間ブロックのハンドルと一致するものを前から探す。
        // 版が増えても壊れないうえ、取り違えも起きない。
        // モデル空間の LAYOUT (「Model」タブ) は用紙空間ブロックを持たず、
        // ハンドル列も短いので、途中で終端に当たる。これは異常ではないので
        // 読み飛ばし件数には数えず、静かに打ち切る。
        let key: string | null = null;
        for (let i = 0; i < 6 && key === null; i++) {
          let bh;
          try { bh = DwgHelpers.resolveHandle(hr.readHandle(), h); } catch (e) { break; }
          const k = bh ? psBlockKeyByHandle.get(bh) : undefined;
          if (k !== undefined) key = k;
        }
        if (key === null) continue;
        // 同じブロックを指すレイアウトが 2 つあることは無いはずだが、
        // あった場合は先に見つけたほうを残す (後勝ちで上書きしない)。
        if (!res.has(key)) res.set(key, {
          name: name || "",
          tab: tab,
          // 【追加 0.135】用紙の実寸 (mm) と余白 (mm)、プロット回転。
          // 用紙単位 (72) が inch でも 44/45 は mm で入っている
          // (実測: ANSI A = 8.5×11 inch のシートが 215.9×279.4)。
          paperW: pW,
          paperH: pH,
          plotRot: pRot,
          units: pUnits,
          margins: [mLeft, mBottom, mRight, mTop]
        });
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayoutInfos", e); }
    }
    return res;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91】ハンドルセクションを読むリーダーを返す。R2010 は独立した
  // handleReader、R2004/R2007 は本体リーダーを start+ds へ移動したもの。
  handleSectionReader(info: DwgObjInfo) {
    if (info.handleReader) return info.handleReader;
    info.reader.positionSet(info.start + info.ds);
    return info.reader;
  }
  // -------------------------------------------------------------------------------------------------
  // 【v0.91】LAYER(オブジェクト型 51)を 1 件解析して CadLayer を返す。
  // ビットフィールド flag0 の並び(ODA 仕様):
  //   bit0=frozen / bit1=off / bit2=frozen_in_new / bit3=locked
  //   bit4=plotflag / bit5-9=線幅インデックス
  parseLayerObject(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return null;
    try {
      const info = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (info.type !== 51) return null; // LAYER 以外は無視する
      const r = info.reader;
      if (!info.dsAlreadyConsumed) info.ds = r.readRL(); // 【v0.91】上記と同じ
      if (!info.selfHandleAndEedConsumed) {
        r.readHandle();
        let eed = r.readBS();
        while (eed > 0) {
          r.readHandle();
          r.skip(eed * 8);
          eed = r.readBS();
        }
      }
      const numReactors = r.readBL();
      const xDicMissing = r.readBit();
      if (this.isR2013) r.readBit(); // 【v0.91】has_ds_data(上記と同じ)
      const entryName = this.readNameString(r, info.stringReader);
      if (!entryName) return null;
      r.readBit(); // 64bit フラグ
      // R2004 以前のみ xrefindex_plus1(BS)が存在する。R2007 以降は無い。
      if (!info.dsAlreadyConsumed) r.readBS();
      r.readBit(); // xDep
      const flag0 = r.readBS();
      const frozen = (flag0 & 1) !== 0;
      const on = (flag0 & 2) === 0; // bit1 が立っていると OFF
      const plotflag = (flag0 & 16) !== 0;
      const linewt = (flag0 >> 5) & 0x1F;
      r.readBS(); // 未使用(テストファイルでは常に 0)
      let colorIndex = Math.abs(r.readCMC());
      if (colorIndex === 0) colorIndex = 7;
      const upper = entryName.toUpperCase();
      // DEFPOINTS は AutoCAD の慣例で「表示はするが印刷しない」レイヤー
      const plottable = plotflag && upper !== "DEFPOINTS" &&
        upper !== "_LAYERNAMEFORDYNAMICCONSTRAINT";
      const lwMm = DwgHelpers.dwgLineWeightToMm(linewt);
      // 線種はハンドルセクション側にある。外部参照/プロットスタイル/
      // マテリアル(R2007+)などが先に並ぶため、LTYPE(型 52)に解決できる
      // 最初のハンドルを採用する(mathacad と同じく最大 5 個試す)。
      let layerLineType = "";
      try {
        const hr = this.handleSectionReader(info);
        hr.readHandle(); // parent
        for (let i = 0; i < numReactors; i++) hr.readHandle();
        if (!xDicMissing) hr.readHandle();
        for (let i = 0; i < 5; i++) {
          const resolved = DwgHelpers.resolveHandle(hr.readHandle(), handle);
          const ltName = this.resolveLineTypeName(resolved);
          if (ltName) {
            layerLineType = ltName;
            break;
          }
        }
      } catch (e) { ParseWarn.skip("BaseDwgParser.parseLayerObject", e); }
      return new CadLayer(entryName, CadColor.byIndex(colorIndex),
        on && !frozen, plottable, layerLineType, lwMm);
    } catch (e) {
      return null;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルから線種名を解決する(mathacad resolveLineTypeName() 相当)。
  // 以前はこのロジックが無く、全エンティティの線種が強制的に"CONTINUOUS"になっていた。
  resolveLineTypeName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return "";
    // 【性能バグ修正】上記resolveLayerNameと同じ理由でキャッシュを追加
    this._lineTypeNameCache = this._lineTypeNameCache || new Map();
    if (this._lineTypeNameCache.has(handle)) return this._lineTypeNameCache.get(handle);
    let result = "";
    try {
      const {
        reader: r,
        type,
        dsAlreadyConsumed,
        selfHandleAndEedConsumed,
        stringReader
      } = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (type === 52) { // LTYPEオブジェクトである場合のみ
        if (!dsAlreadyConsumed) r.readRL();
        if (!selfHandleAndEedConsumed) {
          r.readHandle();
          let eed = r.readBS();
          while (eed > 0) {
            r.readHandle();
            r.skip(eed * 8);
            eed = r.readBS();
          }
        }
        r.readBL();
        r.readBit();
        result = this.readNameString(r, stringReader);
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.resolveLineTypeName", e); }
    this._lineTypeNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 【機能追加】ハンドルからブロックヘッダー(BLOCK_HEADER)の名前を解決する
  // (mathacad readBlockHeaderName() 相当)。CadInsert/CadDimensionのブロック名解決に必須。
  // 以前はこのロジックが無く、CadInsertのブロック名が常に空文字列だったため、
  // ブロック定義と一切マッチせず、ブロック参照による図形が全く描画されなかった。
  readBlockHeaderName(handle: bigint) {
    if (!handle || !this.objectMap.has(handle)) return null;
    // 【性能バグ修正】上記resolveLayerNameと同じ理由でキャッシュを追加。
    // 同じブロックが多数回参照される実ファイル(blocks_and_tables系で
    // 同一の"Column"ブロックが100件以上参照される等)で特に効果が大きい。
    this._blockHeaderNameCache = this._blockHeaderNameCache || new Map();
    if (this._blockHeaderNameCache.has(handle)) return this._blockHeaderNameCache.get(handle);
    let result = null;
    try {
      // 【重大バグ修正】上記resolveLayerNameと同じ理由(dsAlreadyConsumed +
      // selfHandleAndEedConsumed)で修正。実データ(blocks_and_tables系・
      // visualization_-_conference_room.dwg等)で、この問題により
      // CadInsertのブロック名が空文字列・文字化け・途中切れ・EOF例外の
      // いずれかになっていたことを確認した。
      const {
        reader: r,
        type,
        dsAlreadyConsumed,
        selfHandleAndEedConsumed,
        stringReader
      } = this.getObjectReaderAndType(this.objectMap.get(handle));
      if (type === 49) { // BLOCK_HEADERオブジェクトである場合のみ
        if (!dsAlreadyConsumed) r.readRL();
        if (!selfHandleAndEedConsumed) {
          r.readHandle();
          let eed = r.readBS();
          while (eed > 0) {
            r.readHandle();
            r.skip(eed * 8);
            eed = r.readBS();
          }
        }
        r.readBL();
        r.readBit();
        result = this.readNameString(r, stringReader);
        // 【重大バグ修正】DWG形式の既知の仕様として、無名ブロック("*U"等の
        // アスタリスク始まりの名前)は複数の異なるブロック間で生の名前が
        // 重複しうる(Java版のコメント「*D uniquification」が示唆する既知の
        // 問題)。実データ(3D_Gas_station.dwg)で、多数の異なる無名ブロックが
        // 全て"*U"という同一名に衝突し、blocks{}辞書内で後勝ちの上書きが
        // 発生していた。結果、本来別々のはずの多数のCadInsertが全て同じ
        // (誤った)ブロック定義を参照し、局所ジオメトリが挿入位置ごとに
        // 異なる変換をかけられて「1点から放射状に広がる」視覚的破損を
        // 引き起こしていた。parseBlocks()側も同じヘルパーを使うことで
        // blocks{}辞書とCadInsert.blockName()の両方に一貫して反映させる。
        result = DwgHelpers.uniquifyAnonymousBlockName(result, handle);
      }
    } catch (e) { ParseWarn.skip("BaseDwgParser.readBlockHeaderName", e); }
    this._blockHeaderNameCache.set(handle, result);
    return result;
  }
  // -------------------------------------------------------------------------------------------------
  // 各バージョン共通の図形解析ロジック
  // isR2010Plus: R2010 以降 (AC1024/AC1027/AC1032) かどうか。
  // DIMENSION の先頭に 1 バイト増えるかどうかの判定に使う (下記参照)。
  // isR2013 とは別物なので注意 (R2010 = AC1024 では isR2013 は false)。
  parseEntityCommon(r: DwgBitReader, type: number, selfH: bigint, col: number, lw: number, stringReader: DwgBitReader | null = null, isR2013 = false, isR2010Plus = false, layerName = "0", lineTypeName = "CONTINUOUS") {
    let ent = null;
    if (type === 19) { // CadLine
      const z = r.readBit(),
        sx = r.readRD(),
        ex = r.readDD(sx),
        sy = r.readRD(),
        ey = r.readDD(sy);
      if (!z) {
        r.readRD();
        r.readDD(0);
      }
      r.readBT();
      r.readBE();
      ent = new CadLine(new Point2D(sx, sy), new Point2D(ex, ey), EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 18) { // CadCircle
      const cx = r.readBD(),
        cy = r.readBD();
      r.readBD();
      const rad = r.readBD();
      r.readBT();
      r.readBE();
      ent = new CadCircle(new Point2D(cx, cy), rad, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 17) { // CadArc
      const cx = r.readBD(),
        cy = r.readBD();
      r.readBD();
      const rad = r.readBD();
      r.readBT();
      r.readBE();
      ent = new CadArc(new Point2D(cx, cy), rad, r.readBD() * 180 / Math.PI, r.readBD() * 180 / Math.PI, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 77) { // CadPolyline
      const f = r.readBS(),
        hasB = (f & 0x10),
        hasW = (f & 0x20),
        hasV = (f & 0x400), // 2010用
        isC = (f & 0x200) || (f & 0x01);
      if (f & 0x04) r.readBD();
      if (f & 0x08) r.readBD();
      if (f & 0x02) r.readBT();
      const numP = r.readBL(),
        numB = hasB ? r.readBL() : 0,
        numV = hasV ? r.readBL() : 0, // 2010用
        numW = hasW ? r.readBL() : 0;
      const pts: number[][] = [];
      for (let i = 0; i < numP; i++) {
        if (i === 0) pts.push([r.readRD(), r.readRD()]);
        else pts.push(r.read2DD(pts[i - 1][0], pts[i - 1][1]));
      }
      const bulges: number[] = [];
      for (let i = 0; i < numB; i++) bulges.push(r.readBD());
      for (let i = 0; i < numV; i++) r.readBL();
      for (let i = 0; i < numW; i++) {
        r.readBD();
        r.readBD();
      }
      const verts = pts.map((p, i) => new CadPolyline.Vertex(new Point2D(p[0], p[1]), bulges[i] || 0));
      ent = new CadPolyline(verts, !!isC, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 44) { // CadMtext
      // 【最重要バグ修正】以前はtype===1(TEXT)と同一の(誤った)フィールド
      // レイアウトで処理されており、MTEXT専用の読み取り実装が一度も
      // 存在しなかった。実データ(blocks_and_tables系ファイルの
      // 「LIVING ROOM\nHRWD FLOOR」等、\P改行コードを含む部屋ラベル)は
      // MTEXT型であり、TEXT用のレイアウトで読むとビット位置が完全に
      // ずれてheight等がガベージ値(1e+167等)になっていた。mathacad
      // Dwg2004Parser.readMText()(20.4.46 MTEXT (44))の実装を移植する。
      const insertPt = r.read3BD();
      r.read3BD(); // extrusion
      const xDir = r.read3BD();
      const rectWidth = r.readBD();
      // 【重要】rect_heightはR2007以降のみ存在する追加フィールド(R2004には
      // 無い)。stringReaderの有無でバージョンを判定する(R2004はnull、
      // R2007以降は非null)。これを読み飛ばさないと後続の全フィールドが
      // 8バイト分ずれてしまう。
      if (stringReader) r.readBD(); // rect_height (R2007+のみ)
      const textHeight = r.readBD();
      const attachment = r.readBS();
      r.readBS(); // drawingDir
      r.readBD(); // extents height
      r.readBD(); // extents width
      const textVal = this.readNameString(r, stringReader);
      r.readBS(); // linespacingStyle
      r.readBD(); // linespacingFactor
      r.readBit(); // unknown
      let rotation = 0;
      if (xDir[0] !== 0 || xDir[1] !== 0) rotation = Math.atan2(xDir[1], xDir[0]) * 180 / Math.PI;
      ent = new CadMtext(new Point2D(insertPt[0], insertPt[1]), textHeight, textVal, rotation, rectWidth, attachment, "", EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 1) { // CadText
      // 【最重要バグ修正】以前はip=read3BD()で挿入点のみ読み、height・rotation・
      // widthFactor・alignPt・ha/va等は全てハードコードされたスタブ値
      // (height=5固定等)だった。実際のDWGバイナリに格納されている本来の値を
      // 一切読んでいなかったため、全てのテキストがheight=5として扱われ、
      // 用紙空間(インチ単位が多い小さな座標系)でこの値が使われると図面全体を
      // 覆うほど巨大に描画される「巨大テキスト」バグの直接原因だった
      // (実データ: blocks_and_tables_-_imperial/metric.dwgのタイトルブロックで
      // 確認)。mathacad Dwg2004Parser.readText()(20.4.3 TEXT (1))の完全な
      // 実装を移植する。dataFlagsビットフラグは「1の場合はデフォルト値を使い
      // 読み飛ばす、0の場合は値がストリームに存在する」という向きに注意。
      const dataFlags = r.readUnsignedByte();
      let elevation = 0;
      if ((dataFlags & 0x01) === 0) elevation = r.readRD();
      const insertPt = r.read2RD();
      let alignPt = null;
      if ((dataFlags & 0x02) === 0) alignPt = r.read2DD(insertPt[0], insertPt[1]);
      r.readBE(); // extrusion
      r.readBT(); // thickness
      let obliqueAngle = 0;
      if ((dataFlags & 0x04) === 0) obliqueAngle = r.readRD();
      let rotationAngle = 0;
      if ((dataFlags & 0x08) === 0) rotationAngle = r.readRD();
      const height = r.readRD();
      let widthFactor = 1.0;
      if ((dataFlags & 0x10) === 0) widthFactor = r.readRD();
      const textVal = this.readNameString(r, stringReader);
      let generation = 0;
      if ((dataFlags & 0x20) === 0) generation = r.readBS();
      let hAlign = 0;
      if ((dataFlags & 0x40) === 0) hAlign = r.readBS();
      let vAlign = 0;
      if ((dataFlags & 0x80) === 0) vAlign = r.readBS();
      const pos = new Point2D(insertPt[0], insertPt[1]);
      const align = alignPt ? new Point2D(alignPt[0], alignPt[1]) : pos;
      ent = new CadText(pos, height, textVal, rotationAngle * 180 / Math.PI, widthFactor > 0 ? widthFactor : 1.0, "", hAlign, vAlign, align, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 7) { // CadInsert
      const ip = r.read3BD(),
        d = r.readBB();
      let sx = 1,
        sy = 1;
      if (d === 0) {
        sx = r.readRD();
        sy = r.readDD(sx);
        r.readDD(sx);
      } else if (d === 1) {
        sy = r.readDD(1);
        r.readDD(1);
      } else if (d === 2) {
        sx = r.readRD();
        sy = sx;
      }
      const rot = r.readBD();
      r.readBE();
      r.readBit();
      r.readBL();
      ent = new CadInsert("", new Point2D(ip[0], ip[1]), sx, sy, rot * 180 / Math.PI, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 34) { // CadViewport
      const cx = r.readBD(),
        cy = r.readBD(),
        cz = r.readBD();
      const w = r.readBD(),
        h = r.readBD();
      const viewTarget = r.read3BD();
      const viewDir = r.read3BD();
      const viewTwist = r.readBD();
      const viewHeight = r.readBD();
      const lensLength = r.readBD();
      const frontClipZ = r.readBD();
      const backClipZ = r.readBD();
      const snapAngle = r.readBD();
      const viewCenter = r.read2RD();
      const modelCenterX = viewCenter[0] + viewTarget[0];
      const modelCenterY = viewCenter[1] + viewTarget[1];
      ent = new CadViewport(0, new Point2D(cx, cy), w, h, new Point2D(modelCenterX, modelCenterY), viewHeight);
    } else if (type === 27) { // CadPoint (20.4.28 POINT)
      const px = r.readBD(),
        py = r.readBD();
      r.readBD(); // z
      r.readBT(); // thickness
      r.readBE(); // extrusion
      r.readBD(); // x axis angle
      ent = new CadPoint(new Point2D(px, py), EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 31) { // CadSolid (20.4.30 SOLID)
      r.readBT(); // thickness
      r.readBD(); // elevation
      const c1 = r.read2RD(),
        c2 = r.read2RD(),
        c3 = r.read2RD(),
        c4 = r.read2RD();
      r.readBE(); // extrusion
      ent = new CadSolid(new Point2D(c1[0], c1[1]), new Point2D(c2[0], c2[1]), new Point2D(c3[0], c3[1]), new Point2D(c4[0], c4[1]), EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 35) { // CadEllipse (20.4.36 ELLIPSE)
      const ecx = r.readBD(),
        ecy = r.readBD();
      r.readBD(); // cz
      const smX = r.readBD(),
        smY = r.readBD();
      r.readBD(); // smAxisZ
      r.read3BD(); // extrusion
      const axisRatio = r.readBD(),
        eSa = r.readBD(),
        eEa = r.readBD();
      ent = new CadEllipse(new Point2D(ecx, ecy), new Point2D(smX, smY), axisRatio, eSa, eEa, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type === 36) { // CadSpline (20.4.37 SPLINE)
      const scenario = r.readBL(),
        degree = r.readBL();
      const knots = [],
        controlPoints = [],
        fitPoints = [];
      let flags = 0;
      if (scenario === 2) {
        r.readBD(); // fit tolerance
        r.read3BD(); // begin tangent
        r.read3BD(); // end tangent
        const numFitPts = r.readBL();
        for (let i = 0; i < numFitPts; i++) {
          const fx = r.readBD(),
            fy = r.readBD();
          r.readBD(); // fz
          fitPoints.push(new Point2D(fx, fy));
        }
      } else { // scenario 1
        const rational = r.readBit(),
          closed = r.readBit(),
          periodic = r.readBit();
        r.readBD(); // knot tolerance
        r.readBD(); // control tolerance
        const numKnots = r.readBL(),
          numCtrlPts = r.readBL(),
          weightPresent = r.readBit();
        if (closed) flags |= 1;
        if (periodic) flags |= 2;
        if (rational) flags |= 4;
        for (let i = 0; i < numKnots; i++) knots.push(r.readBD());
        for (let i = 0; i < numCtrlPts; i++) {
          const px = r.readBD(),
            py = r.readBD();
          r.readBD(); // pz
          controlPoints.push(new Point2D(px, py));
        }
        if (weightPresent)
          for (let i = 0; i < numCtrlPts; i++) r.readBD(); // weight(2Dでは無視)
      }
      ent = new CadSpline(degree, flags, knots, controlPoints, fitPoints, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    } else if (type >= 20 && type <= 26) { // CadDimension各種(ORDINATE/LINEAR/ALIGNED/ANG3PT/ANG2LN/RADIUS/DIAMETER)
      // LibreDWG dwg.spec COMMON_ENTITY_DIMENSION に基づく。
      // extrusionは3BD(ODA仕様のBEではない)、ins_scale/ins_rotationはDD(既定値1.0/0.0)を使用する。
      // 【バグ修正 0.131】R2010 以降は先頭に class_version (RC) が 1 バイト増える
      // (LibreDWG dwg.spec の DIMENSION_COMMON: SINCE(R_2010) FIELD_RC(class_version, 280))。
      // これを読み飛ばしていなかったため、以降のフィールドが 8 ビットずれ、
      // 文字位置(11)が桁違いの値になっていた。実測 (Airport.dwg / AC1032) では
      // 用紙空間の寸法が x=1,020,718,396 という座標を持ち、用紙の外接矩形を
      // 10 億まで広げていた。この 1 バイトを読むと (16,20)・(16,36) という
      // 用紙内の妥当な値になり、取りこぼしていた図形も 1 つ増える。
      // R2007 以前には無いフィールドなので、付けると逆に壊れる
      // (実測: house_plan.dwg / AC1021 で寸法 54 件の座標が全て 0 になる)。
      if (isR2010Plus) r.readUnsignedByte(); // class_version (280) R2010+
      r.read3BD(); // extrusion (210)
      const textMid = r.read2RD(); // text midpoint (11 x,y)
      r.readBD(); // elevation (31)
      r.readUnsignedByte(); // flag1 (RC)
      const userText = r.readText(); // user text (1)
      r.readBD(); // text rotation (53)
      r.readBD(); // horizontal direction (51)
      r.readDD(1.0);
      r.readDD(1.0);
      r.readDD(1.0); // ins_scale (DD×3、既定1.0)
      r.readDD(0.0); // ins_rotation (DD、既定0.0)
      const dimTypeMap: Record<number, number> = {
        20: 6,
        21: 0,
        22: 1,
        23: 5,
        24: 2,
        25: 4,
        26: 3
      };
      const dimType = dimTypeMap[type] !== undefined ? dimTypeMap[type] : 0;
      ent = new CadDimension("", new Point2D(textMid[0], textMid[1]), new Point2D(textMid[0], textMid[1]), null, null, dimType, userText, NaN, NaN, EntityProperties.of("0", "#000", "CONTINUOUS", 0.25));
    }
    if (ent) return DwgHelpers.setEntityProps(ent, selfH, layerName, col, lineTypeName, lw);
    return null;
  }
}
