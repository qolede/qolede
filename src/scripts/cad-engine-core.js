
      // =================================================================================================
      // 【新設 0.109】読み飛ばしの記録
      //
      // CAD のパーサは「1 要素が壊れていても残りは読める」ように、要素単位で
      // try/catch し、失敗したものを黙って捨てている。これ自体は正しい方針だが、
      // 0.108 までは catch (e) {} と書かれているだけで、何個捨てたのかも
      // 何が起きたのかも外から分からなかった。
      // 過去に起きた不具合 (DXF の polyface を座標として読んで放射状になった、
      // P21 が真っ白、PDF サムネイルが罫線だけ) は、いずれも
      // 「黙って落ちていたことに気付けない」ことが発見を遅らせている。
      //
      // ここでは件数と最初の数件だけを覚える。描画は今までどおり続行する。
      // 数はステータスバーに出すので、「線が足りない気がする」と感じたときに
      // 読み飛ばしが起きているかどうかを利用者自身が確かめられる。
      const ParseWarn = {
        count: 0,
        samples: [],
        MAX_SAMPLES: 5,
        reset() { ParseWarn.count = 0; ParseWarn.samples = []; },
        skip(where, err) {
          ParseWarn.count++;
          if (ParseWarn.samples.length < ParseWarn.MAX_SAMPLES) {
            ParseWarn.samples.push(where + ': ' + ((err && err.message) || err || '不明'));
          }
        },
        snapshot() { return { count: ParseWarn.count, samples: ParseWarn.samples.slice() }; }
      };
      // =================================================================================================
      class Point2D { // mathacad/model/Point2D.java
        constructor(x, y) {
          this.x = x;
          this.y = y;
        }
        translate(dx, dy) {
          return new Point2D(this.x + dx, this.y + dy);
        }
        distanceTo(other) {
          return Math.sqrt((other.x - this.x) ** 2 + (other.y - this.y) ** 2);
        }
      }
      // =================================================================================================
      class Bounds2D { // mathacad/model/Bounds2D.java
        constructor(minX, minY, maxX, maxY) {
          this.minX = minX;
          this.minY = minY;
          this.maxX = maxX;
          this.maxY = maxY;
        }
        width() {
          return this.maxX - this.minX;
        }
        height() {
          return this.maxY - this.minY;
        }
        expand(b) {
          return new Bounds2D(
            Math.min(this.minX, b.minX),
            Math.min(this.minY, b.minY),
            Math.max(this.maxX, b.maxX),
            Math.max(this.maxY, b.maxY)
          );
        }
        static of (x1, y1, x2, y2) {
          return new Bounds2D(
            Math.min(x1, x2),
            Math.min(y1, y2),
            Math.max(x1, x2),
            Math.max(y1, y2)
          );
        }
      }
      // =================================================================================================
      /**
       * AutoCAD Color Index (ACI) 標準 256 色パレット。
       * mathacad/model/property/AciColorTable.java 相当。
       * 0 = BYBLOCK / 256 = BYLAYER。
       * 【v0.90】以前は DwgHelpers.dwgColor() の中にローカル配列として置かれており、
       * 呼び出しのたびに 256 要素の配列を作り直していた(数万エンティティで無視できない)。
       * mathacad と同じく独立したテーブルに切り出す。
       */
      class AciColorTable { // mathacad/model/property/AciColorTable.java
        static TABLE = [
          "#000000", // 0: BYBLOCK (black placeholder)
          "#ff0000", // 1 red
          "#ffff00", // 2 yellow
          "#00ff00", // 3 green
          "#00ffff", // 4 cyan
          "#0000ff", // 5 blue
          "#ff00ff", // 6 magenta
          "#ffffff", // 7 white/black
          "#808080", // 8 dark grey
          "#c0c0c0", // 9 light grey
          "#ff0000", "#ff7f7f", "#a50000", "#a55252", "#7f0000", "#7f3f3f",
          "#4c0000", "#4c2626", "#260000", "#261313", "#ff3f00", "#ff9f7f", "#a52900", "#a56752",
          "#7f1f00", "#7f4f3f", "#4c1300", "#4c2f26", "#260900", "#261713", "#ff7f00", "#ffbf7f",
          "#a55200", "#a57c52", "#7f3f00", "#7f5f3f", "#4c2600", "#4c3926", "#261300", "#261c13",
          "#ffbf00", "#ffdf7f", "#a57c00", "#a59152", "#7f5f00", "#7f6f3f", "#4c3900", "#4c4226",
          "#261c00", "#262113", "#ffff00", "#ffff7f", "#a5a500", "#a5a552", "#7f7f00", "#7f7f3f",
          "#4c4c00", "#4c4c26", "#262600", "#262613", "#bfff00", "#dfff7f", "#7ca500", "#91a552",
          "#5f7f00", "#6f7f3f", "#394c00", "#424c26", "#1c2600", "#212613", "#7fff00", "#bfff7f",
          "#52a500", "#7ca552", "#3f7f00", "#5f7f3f", "#264c00", "#394c26", "#132600", "#1c2613",
          "#3fff00", "#9fff7f", "#29a500", "#67a552", "#1f7f00", "#4f7f3f", "#134c00", "#2f4c26",
          "#092600", "#172613", "#00ff00", "#7fff7f", "#00a500", "#52a552", "#007f00", "#3f7f3f",
          "#004c00", "#264c26", "#002600", "#132613", "#00ff3f", "#7fff9f", "#00a529", "#52a567",
          "#007f1f", "#3f7f4f", "#004c13", "#264c2f", "#002609", "#132617", "#00ff7f", "#7fffbf",
          "#00a552", "#52a57c", "#007f3f", "#3f7f5f", "#004c26", "#264c39", "#002613", "#13261c",
          "#00ffbf", "#7fffdf", "#00a57c", "#52a591", "#007f5f", "#3f7f6f", "#004c39", "#264c42",
          "#00261c", "#132621", "#00ffff", "#7fffff", "#00a5a5", "#52a5a5", "#007f7f", "#3f7f7f",
          "#004c4c", "#264c4c", "#002626", "#132626", "#00bfff", "#7fdfff", "#007ca5", "#5291a5",
          "#005f7f", "#3f6f7f", "#00394c", "#26424c", "#001c26", "#132126", "#007fff", "#7fbfff",
          "#0052a5", "#527ca5", "#003f7f", "#3f5f7f", "#00264c", "#26394c", "#001326", "#131c26",
          "#003fff", "#7f9fff", "#0029a5", "#5267a5", "#001f7f", "#3f4f7f", "#00134c", "#262f4c",
          "#000926", "#131726", "#0000ff", "#7f7fff", "#0000a5", "#5252a5", "#00007f", "#3f3f7f",
          "#00004c", "#26264c", "#000026", "#131326", "#3f00ff", "#9f7fff", "#2900a5", "#6752a5",
          "#1f007f", "#4f3f7f", "#13004c", "#2f264c", "#090026", "#171326", "#7f00ff", "#bf7fff",
          "#5200a5", "#7c52a5", "#3f007f", "#5f3f7f", "#26004c", "#39264c", "#130026", "#1c1326",
          "#bf00ff", "#df7fff", "#7c00a5", "#9152a5", "#5f007f", "#6f3f7f", "#39004c", "#42264c",
          "#1c0026", "#211326", "#ff00ff", "#ff7fff", "#a500a5", "#a552a5", "#7f007f", "#7f3f7f",
          "#4c004c", "#4c264c", "#260026", "#261326", "#ff00bf", "#ff7fdf", "#a5007c", "#a55291",
          "#7f005f", "#7f3f6f", "#4c0039", "#4c2642", "#26001c", "#261321", "#ff007f", "#ff7fbf",
          "#a50052", "#a5527c", "#7f003f", "#7f3f5f", "#4c0026", "#4c2639", "#260013", "#26131c",
          "#ff003f", "#ff7f9f", "#a50029", "#a55267", "#7f001f", "#7f3f4f", "#4c0013", "#4c262f",
          "#260009", "#261317",
          // 250-255: greys
          "#333333", "#5b5b5b", "#848484", "#adadad", "#d6d6d6", "#ffffff"
        ];
        static hex(index) {
          if (index === 256) return "#ffffff";       // BYLAYER のプレースホルダ
          return AciColorTable.TABLE[index] || "#000000";
        }
        static rgb(index) {
          const h = AciColorTable.hex(index);
          return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
        }
      }
      // =================================================================================================
      /**
       * mathacad/model/property/CadColor.java 相当。
       *
       * 【v0.90 の重要な変更】0.89 までは色を単なる hex 文字列で保持しており、
       * 「ByLayer(レイヤー色に従う)」という情報がモデルに存在しなかった。そのため
       * レンダラは「色が #FFFFFF なら ByLayer とみなす」というヒューリスティックで
       * 代替しており、明示的に白(ACI 7)を指定したエンティティまでレイヤー色に化けていた。
       * mathacad と同じく ACI 番号を保持し、isByLayer()/isByBlock() で判定する。
       *
       * aciIndex: 0=ByBlock, 1..255=標準色, 256=ByLayer, -1=ACI に対応しない実 RGB 指定
       *           (SXF のユーザー定義色や JWW のペン色など)
       */
      class CadColor { // mathacad/model/property/CadColor.java
        static BY_LAYER = 256;
        static BY_BLOCK = 0;
        static RGB = -1;
        constructor(aciIndex, r, g, b) {
          this.aciIndex = aciIndex;
          this.r = r;
          this.g = g;
          this.b = b;
        }
        static byIndex(aci) {
          if (!(aci >= 0 && aci <= 256)) aci = 7;
          const c = AciColorTable.rgb(aci);
          return new CadColor(aci, c[0], c[1], c[2]);
        }
        static byLayer() { return CadColor.byIndex(CadColor.BY_LAYER); }
        static byBlock() { return CadColor.byIndex(CadColor.BY_BLOCK); }
        static fromHex(hex, aciIndex = CadColor.RGB) {
          let h = String(hex || '').trim();
          if (h.length === 4 && h[0] === '#') h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
          const m = /^#([0-9a-fA-F]{6})$/.exec(h);
          if (!m) return new CadColor(aciIndex, 0, 0, 0);
          return new CadColor(aciIndex,
            parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16));
        }
        /** 数値(ACI) / hex 文字列 / CadColor / 構造化複製後のプレーンオブジェクト を受け付ける */
        static of(v) {
          if (v instanceof CadColor) return v;
          if (v === undefined || v === null) return CadColor.byLayer();
          if (typeof v === 'number') return CadColor.byIndex(v);
          if (typeof v === 'string') return CadColor.fromHex(v);
          if (typeof v === 'object' && typeof v.r === 'number') {
            return new CadColor(v.aciIndex === undefined ? CadColor.RGB : v.aciIndex, v.r, v.g, v.b);
          }
          return CadColor.byLayer();
        }
        isByLayer() { return this.aciIndex === CadColor.BY_LAYER; }
        isByBlock() { return this.aciIndex === CadColor.BY_BLOCK; }
        toHex() {
          const h = (v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0');
          return '#' + h(this.r) + h(this.g) + h(this.b);
        }
      }
      // =================================================================================================
      class CadLayer { // mathacad/model/CadLayer.java
        constructor(name, color, visible = true, plottable = true, lineTypeName = "", lineWeightMm = -1.0) {
          this.name = name;
          this.color = CadColor.of(color);   // 【v0.90】hex 文字列 / ACI 番号 / CadColor のいずれも受ける
          this.visible = visible;
          this.plottable = plottable;
          this.lineTypeName = lineTypeName;
          this.lineWeightMm = lineWeightMm;
        }
        static defaultLayer() {
          return new CadLayer("0", CadColor.byIndex(7), true, true, "", -1.0);
        }
      }
      // =================================================================================================
      class CadBlock { // mathacad/model/CadBlock.java
        constructor(name, basePoint, entities) {
          this._name = name;
          this.basePt = basePoint;
          this.entitiesArr = entities || [];
        }
        name() {
          return this._name;
        }
        basePoint() {
          return this.basePt;
        }
        entities() {
          return this.entitiesArr;
        }
      }
      // =================================================================================================
      // =================================================================================================
      // 【追加 0.106】DXF/DWG のテキスト制御コードを実際の文字に直す。
      //
      // TEXT / ATTRIB / 寸法値では %%d(度) %%c(直径) %%p(公差±) が広く使われ、
      // 日本の図面でも「φ600」「90°」のように必ず出てくる。これまで置換して
      // いなかったため、画面には "%%c600" "90%%d" と生のまま出ていた。
      // MTEXT の積み上げ文字 \S分子^分母; も未処理で、"70\S0.01^ 0.02;" が
      // そのまま表示されていた。
      //   %%d → °   %%c → ⌀   %%p → ±   %%% → %
      //   %%o %%u   → 上線・下線の切り替え。表示できないので取り除く
      //   %%nnn     → 文字コード指定
      //   \S a^b;   → a/b   (^ の他に / と # も区切りに使われる)
      // =================================================================================================
      function decodeCadTextCodes(s) {
        if (!s) return s;
        let t = s;
        // 積み上げ文字 (MTEXT)。区切りの前後の空白は表示上の詰め物なので落とす。
        t = t.replace(/\\S([^;^\/#]*)[\^\/#]([^;]*);/g, (m, a, b) => {
          const num = a.trim(),
            den = b.trim();
          if (num && den) return num + '/' + den;
          return num || den;
        });
        // 【追加 0.209】\U+XXXX は Unicode の文字 (コードページに無い文字。R2004 までの DXF や ezdxf などが書く)
        t = t.replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
        // %%nnn は数値の文字コード
        t = t.replace(/%%(\d{3})/g, (m, n) => {
          const c = parseInt(n, 10);
          return (c >= 32 && c <= 255) ? String.fromCharCode(c) : '';
        });
        t = t.replace(/%%[dD]/g, '\u00b0')
          .replace(/%%[cC]/g, '\u2300')
          .replace(/%%[pP]/g, '\u00b1')
          .replace(/%%[oOuUkK]/g, '')
          .replace(/%%%/g, '%');
        return t;
      }
      class CadHeader { // mathacad/model/CadHeader.java
        constructor(variables) {
          this.variables = variables || {};
        }
        variable(name) {
          return this.variables[name];
        }
        static empty() {
          return new CadHeader({});
        }
      }
      // =================================================================================================
      /**
       * Represents a VIEWPORT entity in paper space.
       * Defines a "window" into model space at a specific position and scale on the paper.
       *
       * @param id           viewport ID (DXF group 69)
       * @param paperCenter  center position in paper space (DXF groups 10, 20)
       * @param paperWidth   width in paper space units (DXF group 41)
       * @param paperHeight  height in paper space units (DXF group 40)
       * @param modelCenter  view center in model space (DXF groups 12, 22)
       * @param modelHeight  view height in model space (DXF group 45)
       */
      class CadViewport { // mathacad/model/CadViewport.java
        constructor(id, paperCenter, paperWidth, paperHeight, modelCenter, modelHeight) {
          this.id = id;
          this.paperCenterPt = paperCenter;
          this.paperW = paperWidth;
          this.paperH = paperHeight;
          this.modelCenterPt = modelCenter;
          this.modelH = modelHeight;
        }
        paperCenter() {
          return this.paperCenterPt;
        }
        paperWidth() {
          return this.paperW;
        }
        paperHeight() {
          return this.paperH;
        }
        modelCenter() {
          return this.modelCenterPt;
        }
        modelHeight() {
          return this.modelH;
        }
        modelWidth() {
          return this.paperH === 0 ? 0 : this.modelH * (this.paperW / this.paperH);
        }
        paperBounds() {
          return new Bounds2D(this.paperCenterPt.x - this.paperW / 2,
            this.paperCenterPt.y - this.paperH / 2,
            this.paperCenterPt.x + this.paperW / 2,
            this.paperCenterPt.y + this.paperH / 2);
        }
        modelBounds() {
          const mw = this.modelWidth();
          return new Bounds2D(this.modelCenterPt.x - mw / 2,
            this.modelCenterPt.y - this.modelH / 2,
            this.modelCenterPt.x + mw / 2,
            this.modelCenterPt.y + this.modelH / 2);
        }
      }
      // =================================================================================================
      /**
       * Represents a Paper Space layout with title block entities and viewport definitions.
       * Used for composed rendering where model space content is viewed through viewports
       * placed on a paper sheet with title blocks and annotations.
       *
       * @param entities       non-viewport entities in paper space (title block, text, lines)
       * @param frameBounds    overall paper bounds (computed from entities)
       * @param drawingArea    optional single drawing area (for legacy title-block-only detection)
       * @param viewports      viewport definitions mapping model space into paper space regions
       * @param paperWidthMm   actual paper media width in mm (0 if unknown)
       * @param paperHeightMm  actual paper media height in mm (0 if unknown)
       * @param plotRotation   plot rotation from AcDbPlotSettings (0=none, 1=90属, 2=180属, 3=270属)
       * @param plotInfo       {units, margins:[left,bottom,right,top]} from AcDbPlotSettings (0.135)
       */
      class PaperLayout { // mathacad/model/PaperLayout.java
        constructor(entities, frameBounds, drawingArea, viewports = [], paperWidthMm = 0, paperHeightMm = 0, plotRotation = 0, layoutName = '', plotInfo = null) {
          this.entitiesArr = entities || [];
          this.frameBds = frameBounds;
          this.drawingAreaBds = drawingArea;
          this.viewportsArr = viewports;
          this.paperW = paperWidthMm;
          this.paperH = paperHeightMm;
          this.plotRot = plotRotation;
          // 【追加 0.132】シート名。DXF は LAYOUT オブジェクト(グループ 1)から
          // 拾える。分からない形式では空文字のままで、UI 側が「番号 / 総数」
          // だけを出す。
          this.layoutName = layoutName || '';
          // 【追加 0.135】用紙の実寸を用紙空間の座標系へ持ち込むのに要る 2 つ。
          //   paperUnits … 用紙空間 1 単位が何か (0=inch / 1=mm / 2=pixel)。
          //     用紙幅・高さ (44/45) は用紙単位に関わらず必ず mm で入っているので、
          //     用紙空間の座標と比べるにはこの換算が要る。
          //     (実測: elevations.dwg の 36×24inch シートは 914.4×609.6 と入り、
          //      用紙空間の図形は 34.7×23.3 = inch。pumping_station は
          //      841×594 に対し図形が 816×544 = mm。)
          //   paperMargins … 印字可能領域の余白 (mm)。用紙空間の原点は
          //     印字可能領域の左下なので、用紙の左下は (-左余白, -下余白) になる。
          this.paperUnits = plotInfo && typeof plotInfo.units === 'number' ? plotInfo.units : 1;
          this.paperMargins = (plotInfo && plotInfo.margins) ? plotInfo.margins : null;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.135】用紙そのものの外形を、用紙空間の座標で返す。
        // 用紙寸法が分からなければ null。
        mediaBounds() {
          if (!this.hasPaperSize()) return null;
          const w = this.effectiveWidthMm(),
            h = this.effectiveHeightMm();
          if (!(w > 0 && h > 0) || !isFinite(w) || !isFinite(h)) return null;
          // 用紙幅・高さ (mm) を用紙空間の単位へ直す係数。
          // 【修正 0.139】0=inch とそれ以外、の 2 分岐にしていたため、
          // 2=pixel が mm の側に紛れ込んでいた。pixel は 1 単位が何 mm かが
          // 図面から決まらないので、用紙外形を出さない (図形の外接矩形を使う
          // 0.134 までの見え方に戻る)。実データでは 2 を宣言する図面が
          // 見つかっていないため、これで絵が変わる図面は無い。
          let u;
          if (this.paperUnits === 0) u = 1 / 25.4;
          else if (this.paperUnits === 1) u = 1;
          else return null;
          const m = this.paperMargins || [0, 0, 0, 0];
          // 回転が 90/270 のときは余白の向きも入れ替わるが、余白は用紙寸法に対して
          // 小さく (実データでは 0.8〜17.8mm)、外形の大きさは変わらないので、
          // ここでは向きを入れ替えずに左下の起点としてだけ使う。
          const x0 = -(m[0] || 0) * u,
            y0 = -(m[1] || 0) * u;
          return new Bounds2D(x0, y0, x0 + w * u, y0 + h * u);
        }
        entities() {
          return this.entitiesArr;
        }
        name() {
          return this.layoutName;
        }
        frameBounds() {
          return this.frameBds;
        }
        drawingArea() {
          return this.drawingAreaBds;
        }
        viewports() {
          return this.viewportsArr;
        }
        hasViewports() {
          return this.viewportsArr.length > 0;
        }
        hasPaperSize() {
          return this.paperW > 0 && this.paperH > 0;
        }
        effectiveWidthMm() {
          return (this.plotRot === 1 || this.plotRot === 3) ? this.paperH : this.paperW;
        }
        effectiveHeightMm() {
          return (this.plotRot === 1 || this.plotRot === 3) ? this.paperW : this.paperH;
        }
      }
      // =================================================================================================
      class EntityProperties { // mathacad/model/entity/EntityProperties.java
        // Line weight value meaning "use layer's line weight".
        static LW_BY_LAYER = -1.0;
        // Line weight value meaning "use block's line weight".
        static LW_BY_BLOCK = -2.0;
        // Line weight value meaning "use default line weight".
        static LW_DEFAULT = -3.0;
        constructor(handle, layerName, color, lineTypeName, lineWeightMm) {
          this.handle = handle;
          this.layerName = layerName;
          // 【v0.90】色は CadColor で保持する(ByLayer/ByBlock をモデルとして持つため)。
          // hex 文字列・ACI 番号を渡している既存の呼び出し側はそのまま動く。
          this.color = CadColor.of(color);
          this.lineTypeName = lineTypeName;
          this.lineWeightMm = lineWeightMm;
        }
        static defaults() {
          return new EntityProperties("0", "0", CadColor.byLayer(), "", EntityProperties.LW_BY_LAYER);
        }
        isColorByLayer() { return this.color.isByLayer(); }
        isColorByBlock() { return this.color.isByBlock(); }
        static of (...args) {
          if (args.length === 5) {
            // (handle, layerName, color, lineTypeName, lineWeightMm)
            return new EntityProperties(args[0], args[1], args[2], args[3], args[4]);
          } else {
            // (layerName, color, lineTypeName, lineWeightMm)
            return new EntityProperties("", args[0], args[1], args[2], args[3]);
          }
        }
      }
      // =================================================================================================
      class CadEntity { // mathacad/model/entity/CadEntity.java
        constructor(props) {
          this._props = props;
        }
        properties() {
          return this._props;
        }
        bounds() {
          return new Bounds2D(0, 0, 0, 0);
        }
      }
      // =================================================================================================
      class CadLine extends CadEntity { // mathacad/model/entity/CadLine.java
        constructor(start, end, props) {
          super(props);
          this.startPt = start;
          this.endPt = end;
        }
        start() {
          return this.startPt;
        }
        end() {
          return this.endPt;
        }
        bounds() {
          return new Bounds2D(
            Math.min(this.startPt.x, this.endPt.x),
            Math.min(this.startPt.y, this.endPt.y),
            Math.max(this.startPt.x, this.endPt.x),
            Math.max(this.startPt.y, this.endPt.y)
          );
        }
      }
      // =================================================================================================
      class CadCircle extends CadEntity { // mathacad/model/entity/CadCircle.java
        constructor(center, radius, props) {
          super(props);
          this.centerPt = center;
          this.r = radius;
        }
        center() {
          return this.centerPt;
        }
        radius() {
          return this.r;
        }
        bounds() {
          return new Bounds2D(
            this.centerPt.x - this.r,
            this.centerPt.y - this.r,
            this.centerPt.x + this.r,
            this.centerPt.y + this.r
          );
        }
      }
      // =================================================================================================
      class CadArc extends CadEntity { // mathacad/model/entity/CadArc.java
        constructor(center, radius, startAngle, endAngle, props, isClockwise = false) {
          super(props);
          this.centerPt = center;
          this.r = radius;
          this.sa = startAngle;
          this.ea = endAngle;
          this.isCw = isClockwise;
        }
        center() {
          return this.centerPt;
        }
        radius() {
          return this.r;
        }
        startAngle() {
          return this.sa;
        }
        endAngle() {
          return this.ea;
        }
        startPoint() {
          return new Point2D(
            this.centerPt.x + this.r * Math.cos(this.sa * Math.PI / 180),
            this.centerPt.y + this.r * Math.sin(this.sa * Math.PI / 180)
          );
        }
        endPoint() {
          return new Point2D(
            this.centerPt.x + this.r * Math.cos(this.ea * Math.PI / 180),
            this.centerPt.y + this.r * Math.sin(this.ea * Math.PI / 180)
          );
        }
        bounds() {
          return new Bounds2D(
            this.centerPt.x - this.r,
            this.centerPt.y - this.r,
            this.centerPt.x + this.r,
            this.centerPt.y + this.r
          );
        }
      }
      // =================================================================================================
      class CadPolyline extends CadEntity { // mathacad/model/entity/CadPolyline.java
        static Vertex = class {
          constructor(point, bulge = 0) {
            this.point = point;
            this.bulge = bulge;
          }
          hasBulge() {
            return Math.abs(this.bulge) > 1e-10;
          }
        };
        constructor(vertices, closed, props) {
          super(props);
          this.verticesArr = vertices;
          this.closedFlag = closed;
        }
        vertices() {
          return this.verticesArr;
        }
        closed() {
          return this.closedFlag;
        }
        bounds() {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const v of this.verticesArr) {
            const p = v.point || v;
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
          }
          return new Bounds2D(minX, minY, maxX, maxY);
        }
      }
      // =================================================================================================
      /**
       * DXF SOLID entity: a filled 2D triangle or quadrilateral.
       * Points p1,p2,p3,p4 define the corners (p4 may equal p3 for a triangle).
       * Note: DXF SOLID corner ordering is p1, p2, p4, p3 (not sequential).
       */
      class CadSolid extends CadEntity { // mathacad/model/entity/CadSolid.java
        constructor(p1, p2, p3, p4, props) {
          super(props);
          this.p1 = p1;
          this.p2 = p2;
          this.p3 = p3;
          this.p4 = p4 || p3;
        }
        bounds() {
          let minX = Math.min(this.p1.x, this.p2.x, this.p3.x, this.p4.x);
          let minY = Math.min(this.p1.y, this.p2.y, this.p3.y, this.p4.y);
          let maxX = Math.max(this.p1.x, this.p2.x, this.p3.x, this.p4.x);
          let maxY = Math.max(this.p1.y, this.p2.y, this.p3.y, this.p4.y);
          return new Bounds2D(minX, minY, maxX, maxY);
        }
      }
      // =================================================================================================
      class CadPoint extends CadEntity { // mathacad/model/entity/CadPoint.java
        constructor(pos, props) {
          super(props);
          this.pos = pos;
        }
        position() {
          return this.pos;
        }
        bounds() {
          return new Bounds2D(this.pos.x, this.pos.y, this.pos.x, this.pos.y);
        }
      }
      // =================================================================================================
      class CadInsert extends CadEntity { // mathacad/model/entity/CadInsert.java
        constructor(blockName, position, scaleX, scaleY, rotation, props) {
          super(props);
          // blockName()というアクセサメソッドと同名にできないため、内部フィールドは
          // _blockNameとする(CadEntity._propsなど本ファイル内の既存の命名規則に合わせる)。
          this._blockName = blockName;
          this.pos = position;
          this.sx = scaleX;
          this.sy = scaleY;
          this.rot = rotation;
        }
        blockName() {
          return this._blockName;
        }
        position() {
          return this.pos;
        }
        // mathacad/model/entity/CadInsert.java: insertionPoint() のエイリアス。
        // position()はJS版の既存呼び出し箇所で使われているため残し、
        // mathacad本来の名前insertionPoint()も新たに使えるようにする。
        insertionPoint() {
          return this.pos;
        }
        xScale() {
          return this.sx;
        }
        yScale() {
          return this.sy;
        }
        rotation() {
          return this.rot;
        }
        bounds() {
          // mathacad/model/entity/CadInsert.java: ブロックを展開せずには境界を決められないため、
          // 挿入点のみの0サイズ境界を返す。実際のINSERT境界は
          // CadDocument.effectiveBounds() がブロックを解決して計算する。
          return new Bounds2D(this.pos.x, this.pos.y, this.pos.x, this.pos.y);
        }
      }
      // =================================================================================================
      class CadEllipse extends CadEntity { // mathacad/model/entity/CadEllipse.java
        constructor(center, majorAxisEnd, ratio, startParam, endParam, props) {
          super(props);
          this.centerPt = center;
          this.majorEnd = majorAxisEnd;
          this.ratioVal = ratio;
          this.sp = startParam;
          this.ep = endParam;
        }
        center() {
          return this.centerPt;
        }
        majorAxisEndpoint() {
          return this.majorEnd;
        }
        minorRatio() {
          return this.ratioVal;
        }
        startParam() {
          return this.sp;
        }
        endParam() {
          return this.ep;
        }
        bounds() {
          // 【修正 v0.89】majorEnd は「中心からの相対ベクトル」であり中心座標ではない。
          // 以前は centerPt を減算していたため、原点から遠い位置にある楕円ほど
          // 半径が原点～中心の距離ぶん過大に評価され、effectiveBounds() が異常に
          // 膨らみ、fitToScreen() で図面全体が極端に小さく表示される原因になっていた。
          // (mathacad/model/entity/CadEllipse.java majorAxisLength() と同じ計算に合わせる)
          const majorLen = Math.sqrt(this.majorEnd.x * this.majorEnd.x + this.majorEnd.y * this.majorEnd.y);
          const minorLen = majorLen * this.ratioVal;
          const r = Math.max(Math.abs(majorLen), Math.abs(minorLen));
          return new Bounds2D(
            this.centerPt.x - r,
            this.centerPt.y - r,
            this.centerPt.x + r,
            this.centerPt.y + r
          );
        }
      }
      // =================================================================================================
      class CadSpline extends CadEntity { // mathacad/model/entity/CadSpline.java
        // mathacad本家の引数順序 (degree, flags, knots, controlPoints, fitPoints, properties) に合わせる。
        // 以前は独自に weights を持つ構造 (degree, controlPoints, knots, weights, props) になっており、
        // フィットポイントで定義されたスプラインのデータが失われる/制御点0件でクラッシュしうる問題があった。
        constructor(degree, flags, knots, controlPoints, fitPoints, props) {
          super(props);
          this.deg = degree;
          this.flagsVal = flags || 0;
          this.knotsArr = knots;
          this.cpts = controlPoints || [];
          this.fitPts = fitPoints || [];
        }
        degree() {
          return this.deg;
        }
        flags() {
          return this.flagsVal;
        }
        controlPoints() {
          return this.cpts;
        }
        knots() {
          return this.knotsArr;
        }
        fitPoints() {
          return this.fitPts;
        }
        isClosed() {
          return (this.flagsVal & 1) !== 0;
        }
        isPeriodic() {
          return (this.flagsVal & 2) !== 0;
        }
        bounds() {
          // mathacad/model/entity/CadSpline.java: 制御点があれば制御点、無ければフィットポイントを使う
          const points = this.cpts.length ? this.cpts : this.fitPts;
          if (!points.length) return new Bounds2D(0, 0, 0, 0);
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          for (const p of points) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
          }
          return new Bounds2D(minX, minY, maxX, maxY);
        }
      }
      // =================================================================================================
      /**
       * DXF DIMENSION entity.
       * Dimensions reference an anonymous block (group code 2, typically *D##)
       * that contains the visual representation (lines, arrowheads, text).
       * The renderer expands the referenced block, or computes geometry from
       * definition points if no block is available.
       *
       * @param blockName   name of the anonymous block (e.g. "*D1"), empty if unresolved
       * @param definitionPoint  definition point on the dimension line (DXF 10,20)
       * @param textMidpoint     middle point of dimension text (DXF 11,21)
       * @param featurePoint1    first feature/extension line point (DXF 13,23), may be null
       * @param featurePoint2    second feature/extension line point (DXF 14,24), may be null
       * @param dimensionType    dimension type flags (DXF 70)
       * @param dimensionText    user-supplied dimension text (DXF 1)
       * @param actualMeasurement measured value (DXF 42), NaN if unknown
       * @param dimRotation      dimension line rotation angle in radians, NaN if unset
       */
      class CadDimension extends CadEntity { // mathacad/model/entity/CadDimension.java
        constructor(blockName, defPoints, textPos, fp1, fp2, dimType, text, measurement, angle, props, textHeight, textRotDeg) {
          super(props);
          this.blkName = blockName;
          this.defPt = defPoints;
          this.txtPos = textPos;
          this.fp1 = fp1;
          this.fp2 = fp2;
          this.dimType = dimType;
          this.txt = text;
          this.meas = measurement;
          this.ang = angle;
          // 【修正 0.103】SXFの寸法拘束(*_dim_feature)は末尾10パラメータに
          // 「文字列・X・Y・文字高・文字列長・文字間隔・回転角・スラント・配置基点・書出し方向」
          // を持つ。以前はこの文字高を読まず、描画側で「寸法線中点と文字位置の距離×0.7」
          // という推定値を使っていたため、寸法線から離れた位置に文字を置く図面
          // (C0DF016Z.SFC の「遠心ボックス-D600 L=19.5m」等)で文字が10倍規模に
          // 巨大化していた。実測値を保持して描画側で使う。
          this.txtH = (typeof textHeight === 'number' && isFinite(textHeight) && textHeight > 0) ? textHeight : NaN;
          this.txtRot = (typeof textRotDeg === 'number' && isFinite(textRotDeg)) ? textRotDeg : NaN;
        }
        textHeight() {
          return this.txtH;
        }
        textRotation() {
          return this.txtRot;
        }
        blockName() {
          return this.blkName;
        }
        definitionPoint() {
          return this.defPt;
        }
        textMidpoint() {
          return this.txtPos;
        }
        featurePoint1() {
          return this.fp1;
        }
        featurePoint2() {
          return this.fp2;
        }
        dimensionType() {
          return this.dimType;
        }
        dimensionText() {
          return this.txt;
        }
        actualMeasurement() {
          return this.meas;
        }
        dimRotation() {
          return this.ang;
        }
        bounds() {
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          const pts = [this.defPt, this.txtPos, this.fp1, this.fp2].filter(p => p);
          for (const p of pts) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
          }
          return new Bounds2D(minX, minY, maxX, maxY);
        }
      }
      // =================================================================================================
      /**
       * Represents a hatched/filled area defined by one or more boundary loops.
       * <p>
       * Supports:
       * <ul>
       *   <li>Solid fill: single color fills the boundary area</li>
       *   <li>Line-pattern hatching: parallel lines at a given angle and spacing</li>
       *   <li>Predefined hatching: standard SXF/DXF hatch patterns</li>
       * </ul>
       */
      class CadHatch extends CadEntity { // mathacad/model/entity/CadHatch.java
        // mathacad/model/entity/CadHatch.java の HatchType enum と値を一致させる
        // (SOLID=0, LINE_PATTERN=1, PREDEFINED=2)。
        static HatchType = {
          SOLID: 0,
          LINE_PATTERN: 1,
          PREDEFINED: 2
        };
        constructor(boundaryLoops, hatchType, patternName, angle, scale, props) {
          super(props);
          this.boundariesArr = boundaryLoops;
          this.hType = hatchType;
          this.pattern = patternName;
          this.ang = angle;
          this.scl = scale;
        }
        boundaries() {
          return this.boundariesArr;
        }
        hatchType() {
          return this.hType;
        }
        patternName() {
          return this.pattern;
        }
        angle() {
          return this.ang;
        }
        spacing() {
          return this.scl;
        }
        bounds() {
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
          for (const loop of this.boundariesArr) {
            for (const p of loop) {
              minX = Math.min(minX, p.x);
              minY = Math.min(minY, p.y);
              maxX = Math.max(maxX, p.x);
              maxY = Math.max(maxY, p.y);
            }
          }
          return new Bounds2D(minX, minY, maxX, maxY);
        }
      }
      // =================================================================================================
      /**
       * DXF MTEXT entity: multiline text.
       * Group codes: 10,20=insertion point, 40=height, 1/3=text content,
       * 50=rotation angle, 71=attachment point, 44=line spacing factor.
       */
      class CadMtext extends CadEntity { // mathacad/model/entity/CadMtext.java
        constructor(insertionPoint, height, text, rotation, referenceWidth, attachmentPoint, styleName, props) {
          super(props);
          this.pos = insertionPoint;
          this.h = height;
          this.txt = text;
          this.rot = rotation;
          this.refW = referenceWidth;
          this.ap = attachmentPoint;
          this.style = styleName;
        }
        position() {
          return this.pos;
        }
        // mathacad/model/entity/CadMtext.java: insertionPoint() のエイリアス。
        // position()はJS版の既存呼び出し箇所で使われているため残し、
        // mathacad本来の名前insertionPoint()も新たに使えるようにする。
        insertionPoint() {
          return this.pos;
        }
        height() {
          return this.h;
        }
        text() {
          return this.txt;
        }
        rotation() {
          return this.rot;
        }
        referenceWidth() {
          return this.refW;
        }
        attachmentPoint() {
          return this.ap;
        }
        styleName() {
          return this.style;
        }
        lineSpacing() {
          return 1.2;
        }
        bounds() {
          const w = this.refW > 0 ? this.refW : this.h * this.txt.length * 0.6;
          return new Bounds2D(this.pos.x, this.pos.y - this.h, this.pos.x + w, this.pos.y);
        }
        /**
         * Strips MTEXT formatting codes to plain text.
         * AutoCAD MTEXT formatting includes:
         *   \P = paragraph break, \f...; = TrueType font, \F...; = SHX font,
         *   \p...; = paragraph settings, \H...; = height, \W...; = width factor,
         *   \A...; = alignment, \C...; = color, \T...; = tracking,
         *   \Q...; = oblique angle, \L/\l = underline, \O/\o = overline,
         *   \K/\k = strikethrough, \N = column break, \~ = non-breaking space,
         *   {...} = grouping with overrides like {\fArial;text}
         */
        plainText() {
          if (!this.txt) return "";
          const out = this.txt
            .replace(/\\P/g, "\n") // paragraph break
            //.replaceAll("\\\\[fF][^;]*;", "")                // font overrides (\fName|b0|i0;  \Fshx.shx|c1;)
            //.replaceAll("\\\\p[^;]*;", "")                   // paragraph settings (\pl0.9,t8.4;)
            .replace(/\\[fFpAaCcQqHhWwTtNn][^;]*;/g, "") // other formatting codes
            .replace(/\\[LlOoKk]/g, "") // toggle codes (no semicolon)
            .replace(/\{\\[^;]*;/g, "") // brace-enclosed overrides ({\fArial;)
            .replace(/[{}]/g, "") // remaining braces
            .replace(/\\~/g, " ") // non-breaking space
            .replace(/\\\\/g, "\\") // escaped backslash
            .trim();
          return decodeCadTextCodes(out);
        }
      }
      // =================================================================================================
      class CadText extends CadEntity {
        constructor(position, height, text, rotation, widthFactor, style, hAlign, vAlign, alignPoint, arg10, arg11) {
          // 下位互換性対応：引数が10個の場合は arg10 に props が入る
          let isVert = false;
          let props = null;
          if (typeof arg10 === 'boolean') {
            isVert = arg10;
            props = arg11;
          } else {
            props = arg10;
          }
          super(props);
          this.pos = position;
          this.h = height;
          this.txt = text;
          this.rot = rotation;
          this.wf = widthFactor;
          this.style = style;
          this.ha = hAlign;
          this.va = vAlign;
          this.alignPt = alignPoint;
          this.isVert = isVert;
        }
        effectivePosition() {
          return (this.ha !== 0 || this.va !== 0) && this.alignPt ? this.alignPt : this.pos;
        }
        position() {
          return this.pos;
        }
        alignmentPoint() {
          return this.alignPt;
        }
        height() {
          return this.h;
        }
        text() {
          return this.txt;
        }
        rotation() {
          return this.rot;
        }
        widthFactor() {
          return this.wf;
        }
        hAlign() {
          return this.ha;
        }
        vAlign() {
          return this.va;
        }
        styleName() {
          return this.style;
        }
        verticalStyle() {
          return this.isVert;
        }
        /**
         * 【機能追加】実データ(Airport.dwg)で、本来プレーンテキストのはずの
         * CadTextに"{\fArial|b1|i0|c0|p34;...}"のようなMTEXT形式の書式コードが
         * 埋め込まれているケースを確認した。CadMtext.plainText()と同じロジックで
         * 除去する(通常のCadTextにはこれらのパターンは出現しないため、
         * 混入していない場合は実質的に無害)。
         */
        plainText() {
          if (!this.txt) return "";
          const out = this.txt
            .replace(/\\P/g, "\n")
            .replace(/\\[fFpAaCcQqHhWwTtNn][^;]*;/g, "")
            .replace(/\\[LlOoKk]/g, "")
            .replace(/\{\\(?!S)[^;]*;/g, "")
            .replace(/[{}]/g, "")
            .replace(/\\~/g, " ")
            .replace(/\\\\/g, "\\")
            .trim();
          return decodeCadTextCodes(out);
        }
        bounds() {
          // Approximate: use position and estimated text width
          // mathacad/model/entity/CadText.java: text.length() * height * widthFactor * 0.6
          const estimatedWidth = this.txt.length * this.h * this.wf * 0.6;
          return new Bounds2D(this.pos.x, this.pos.y, this.pos.x + estimatedWidth, this.pos.y + this.h);
        }
      }
      // =================================================================================================
      class CadDocument { // mathacad/model/CadDocument.java
        // -------------------------------------------------------------------------------------------------
        constructor(header, layers, blocks, entities, paperLayouts, lineTypes) {
          this._header = header;
          this._layers = layers;
          this._blocks = blocks;
          this._entities = entities;
          // mathacad/model/CadDocument.java の委譲コンストラクタ(paperLayouts/lineTypes省略時は
          // List.of()/Map.of())に合わせて安全側のデフォルトを設定する
          this._paperLayouts = paperLayouts || [];
          this._lineTypes = lineTypes || {};
        }
        // -------------------------------------------------------------------------------------------------
        header() {
          return this._header;
        }
        // -------------------------------------------------------------------------------------------------
        layers() {
          return this._layers;
        }
        // -------------------------------------------------------------------------------------------------
        layer(name) {
          return this._layers[name] || CadLayer.defaultLayer();
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * 【v0.90】レイヤーの表示/非表示 UI のために追加。
         * layer() は未登録のレイヤー名に対して毎回 defaultLayer() を新規生成して返すため、
         * その戻り値に visible=false を書いても次の描画では元に戻ってしまう。
         * 実体を _layers に登録して、状態を持てるようにする。
         */
        ensureLayer(name) {
          if (!this._layers[name]) {
            this._layers[name] = new CadLayer(name, CadColor.byIndex(7), true, true, "", -1.0);
          }
          return this._layers[name];
        }
        // -------------------------------------------------------------------------------------------------
        blocks() {
          return this._blocks;
        }
        // -------------------------------------------------------------------------------------------------
        entities() {
          return this._entities;
        }
        // -------------------------------------------------------------------------------------------------
        paperLayouts() {
          return this._paperLayouts;
        }
        // -------------------------------------------------------------------------------------------------
        // 最初に開くレイアウト(シート)の番号。無ければ -1。
        //
        // 【重大バグ修正】以前は常に先頭(0番目)のレイアウトを選んでいた。
        // jw_cadは1ファイル内に複数の「シート」を持てるが、空のシート(未使用の
        // プレースホルダ)が先頭に来るケースがあり(実データで確認済み:
        // 10シート中、先頭はエンティティ3件のみでほぼ空、3番目のシートに
        // 実際のコンテンツ661件が入っていた)、常に先頭を選ぶと実質的に
        // 空白の画面が表示されてしまっていた。最もエンティティ数が多い
        // (=実質的な内容を持つ可能性が高い)レイアウトを選ぶことで回避する。
        // 【変更 0.132】0.131 まではシート切替の UI が無く、ここで選んだ 1 枚しか
        // 見られなかった。切替を入れたので、これは「最初に開く 1 枚」の意味になる。
        defaultPaperLayoutIndex() {
          if (this._paperLayouts.length === 0) return -1;
          let best = 0;
          let bestCount = this._paperLayouts[0].entities().length;
          for (let i = 1; i < this._paperLayouts.length; i++) {
            const count = this._paperLayouts[i].entities().length;
            if (count > bestCount) {
              best = i;
              bestCount = count;
            }
          }
          return best;
        }
        // -------------------------------------------------------------------------------------------------
        paperLayout() {
          const i = this.defaultPaperLayoutIndex();
          return i < 0 ? null : this._paperLayouts[i];
        }
        // -------------------------------------------------------------------------------------------------
        lineTypes() {
          return this._lineTypes;
        }
        // -------------------------------------------------------------------------------------------------
        bounds() {
          let result = null;
          for (const e of this._entities) {
            const b = e.bounds();
            result = result ? result.expand(b) : b;
          }
          return result || new Bounds2D(0, 0, 0, 0);
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Returns bounds expanded by resolving INSERT block contents, with a guard against
         * INSERT entities with extreme scale factors that would make content invisible.
         */
        effectiveBounds() {
          let result = this.bounds();
          let baseArea = result.width() * result.height();
          for (const entity of this._entities) {
            if (entity instanceof CadInsert) {
              const block = this._blocks[entity.blockName()];
              if (block) {
                const rotRad = entity.rotation() * Math.PI / 180;
                const cos = Math.cos(rotRad),
                  sin = Math.sin(rotRad);
                let insertBounds = null;
                for (const be of block.entities()) {
                  const b = CadDocument.transformInsertBounds(be.bounds(), entity, block, cos, sin);
                  insertBounds = insertBounds ? insertBounds.expand(b) : b;
                }
                if (insertBounds) {
                  const candidate = result.expand(insertBounds);
                  const candidateArea = candidate.width() * candidate.height();
                  // 異常なスケール値で図面全体が豆粒になるのを防ぐガード処理
                  if (baseArea > 0 && candidateArea > baseArea * 10) continue;
                  result = candidate;
                }
              }
            }
          }
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        static transformInsertBounds(b, insert, block, cos, sin) {
          const sx = insert.sx,
            sy = insert.sy;
          const bx = block.basePoint().x,
            by = block.basePoint().y;
          const ix = insert.pos.x,
            iy = insert.pos.y;
          const xs = [b.minX, b.maxX],
            ys = [b.minY, b.maxY];
          let rMinX = Infinity,
            rMinY = Infinity,
            rMaxX = -Infinity,
            rMaxY = -Infinity;
          for (const x of xs) {
            for (const y of ys) {
              const tx = (x - bx) * sx,
                ty = (y - by) * sy;
              const rx = tx * cos - ty * sin + ix,
                ry = tx * sin + ty * cos + iy;
              rMinX = Math.min(rMinX, rx);
              rMinY = Math.min(rMinY, ry);
              rMaxX = Math.max(rMaxX, rx);
              rMaxY = Math.max(rMaxY, ry);
            }
          }
          return new Bounds2D(rMinX, rMinY, rMaxX, rMaxY);
        }
        // -------------------------------------------------------------------------------------------------
        static transformPt(pt, bx, by, sx, sy, cos, sin, ix, iy) {
          const dx = (pt.x - bx) * sx,
            dy = (pt.y - by) * sy;
          return new Point2D(dx * cos - dy * sin + ix, dx * sin + dy * cos + iy);
        }
      }
      // =================================================================================================
      /**
       * Post-processing logic shared between DxfReader and DwgReader.
       * Operates on parsed CadEntities to deduplicate dimension texts,
       * resolve vertical text styles, detect paper layouts, and expand blocks.
       */
      class DocumentPostProcessor { // mathacad/reader/DocumentPostProcessor.java
        // -------------------------------------------------------------------------------------------------
        /**
         * Removes near-duplicate CadText entities that have the same text value
         * and are within a proximity threshold. Common with orphaned dimension blocks
         * that contain redundant measurements.
         * Uses a height-relative threshold so larger text gets a wider dedup radius.
         */
        static deduplicateDimensionTexts(entities) {
          const texts = entities.filter(e => e instanceof CadText && e.text());
          const n = texts.length;
          if (n < 2) return;
          // 【性能改善 0.185】0.184 までは全部の組を比べていた (文字 2 万件で 30 秒ほど。図面の
          // 解析の制限時間を超えることがあった)。結果は変えずに、比べる相手を近くのものに絞る。
          //   ・C = 文字の高さの 95 パーセンタイル × 5 の升目に分ける。両方とも高さ × 5 が C 以下
          //     (= 閾値が C 以下) の組は、隣り合う升目 (3 × 3) の中にしかいない。
          //   ・高さ × 5 が C を超える文字 (と位置・高さが数でないもの) は「大」として、
          //     どの文字とも比べる (数は全体の 5% ほど)。
          //   ・比べる順番 (i が小さい方から、相手も小さい順) は 0.184 と同じにしてある。
          const px = new Float64Array(n), py = new Float64Array(n), hh = new Float64Array(n), str = new Array(n);
          for (let i = 0; i < n; i++) {
            const t = texts[i], p = t.effectivePosition();
            px[i] = p.x; py[i] = p.y; hh[i] = Math.max(t.height(), 0.001); str[i] = t.text();
          }
          const hs = [];
          for (let i = 0; i < n; i++) if (isFinite(hh[i])) hs.push(hh[i]);
          hs.sort((a, b) => a - b);
          const C = hs.length ? hs[Math.floor((hs.length - 1) * 0.95)] * 5 : NaN;
          const isBig = (i) => !(hh[i] * 5 <= C) || !isFinite(px[i]) || !isFinite(py[i]) || !isFinite(px[i] / C) || !isFinite(py[i] / C);
          const big = [], cells = new Map();
          const cellOf = (i) => Math.floor(px[i] / C) + ',' + Math.floor(py[i] / C);
          for (let i = 0; i < n; i++) {
            if (isBig(i)) { big.push(i); continue; }
            const k = cellOf(i);
            let c = cells.get(k);
            if (!c) cells.set(k, c = []);
            c.push(i);
          }
          const removed = new Uint8Array(n);
          const test = (i, j) => {
            if (removed[j]) return;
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
            const cand = [];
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
          const toRemove = new Set();
          for (let i = 0; i < n; i++) if (removed[i]) toRemove.add(texts[i]);
          if (toRemove.size > 0) {
            let w = 0;
            for (let i = 0; i < entities.length; i++) if (!toRemove.has(entities[i])) entities[w++] = entities[i];
            entities.length = w;
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Checks if two text strings represent the same numeric dimension value
         * within a small tolerance (1% relative difference).
         */
        static areNumericNearDuplicates(textA, textB) {
          const a = textA.replace(/[()（）]/g, "").trim(),
            b = textB.replace(/[()（）]/g, "").trim();
          // 【修正 0.209】文字列の全体が数のときだけ比べる。0.208 は parseFloat で先頭の数だけを見ていたので、
          // 近くにある「1,500」と「1,800」、「2-D13」と「2-D16」、「1:100」と「1:50」を同じ文字とみなして片方を消していた。
          const NUM = /^[-+]?(\d+(\.\d*)?|\.\d+)$/;
          const ca = a.replace(/,/g, ''), cb = b.replace(/,/g, '');
          if (!NUM.test(ca) || !NUM.test(cb)) return false;
          const valA = parseFloat(ca),
            valB = parseFloat(cb);
          if (isNaN(valA) || isNaN(valB)) return false;
          return valA === 0 && valB === 0 ? true : Math.abs(valA - valB) / Math.max(Math.abs(valA), Math.abs(valB)) < 0.01;
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Fills in dimension text in *D blocks.
         * DWG files often store empty MTEXT in dimension blocks, with the actual
         * measurement value only computable from the definition points.
         * This method:
         * 1. Computes dimension measurement from definition points (CadPoint on "Defpoints" layer)
         * 2. Replaces empty MTEXT text with the computed measurement
         * 3. Adds MTEXT to blocks that have no text entity
         */
        // mathacad/reader/DocumentPostProcessor.java: formatMeasurement()
        static formatMeasurement(value) {
          if (value === Math.floor(value) && isFinite(value)) {
            return String(Math.trunc(value));
          }
          let s = value.toFixed(4);
          if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
          return s;
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/reader/DocumentPostProcessor.java: estimateDimTextHeight()
        static estimateDimTextHeight(block) {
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
        static fillDimensionBlockText(entities, blocks) {
          for (const e of entities) {
            if (!(e instanceof CadDimension)) continue;
            const block = blocks[e.blockName()];
            if (!block) continue;
            const defPoints = block.entities().filter(be => be instanceof CadPoint).map(pt => pt.pos);
            let measurement = null;
            if (defPoints.length >= 2) {
              const dx = defPoints[1].x - defPoints[0].x,
                dy = defPoints[1].y - defPoints[0].y;
              measurement = this.formatMeasurement(Math.sqrt(dx * dx + dy * dy));
            }
            if (!measurement) continue; // mathacadは計測値を算出できない場合その寸法をスキップする
            let dimText = e.dimensionText();
            if (!dimText || dimText === "<>") dimText = measurement;
            let hasMtext = false,
              needsTextFill = false;
            for (const be of block.entities()) {
              if (be instanceof CadMtext) {
                hasMtext = true;
                if (!be.text()) needsTextFill = true;
              }
            }
            if (needsTextFill) {
              const newEnts = block.entities().map(be => {
                if (be instanceof CadMtext && !be.text()) {
                  return new CadMtext(be.pos, be.h, dimText, be.rot, be.refW, be.ap, be.style, be._props);
                }
                return be;
              });
              blocks[e.blockName()] = new CadBlock(block.name(), block.basePoint(), newEnts);
            } else if (!hasMtext) {
              const textHeight = this.estimateDimTextHeight(block);
              blocks[e.blockName()] = new CadBlock(block.name(), block.basePoint(), [...block.entities(), new CadMtext(e.textMidpoint(), textHeight, dimText, 0, 0, 5, "", EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25))]);
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Collects block names that are referenced by entities (DIMENSION or INSERT).
         */
        static collectReferencedBlockNames(entities, blocks) {
          const referenced = new Set();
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
         * Expands orphaned dimension blocks (*D##) that aren't referenced by DIMENSION entities
         * into the entity list. Also recursively resolves nested INSERTs.
         */
        static expandOrphanedDimensionBlocks(entities, blocks, referencedBlocks) {
          for (const [name, block] of Object.entries(blocks)) {
            if (name.startsWith("*D") && !referencedBlocks.has(name)) for (const x of this.transformInsertEntities(new CadInsert(name, new Point2D(0, 0), 1, 1, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25)), block, blocks, 0)) entities.push(x);
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Sets the verticalStyle flag on CadText entities whose styleName
         * is in the given set of vertical text styles.
         * mathacad/reader/DocumentPostProcessor.java: resolveVerticalStyles()
         */
        static resolveVerticalStyles(entities, verticalStyles) {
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
              if (isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW;
              if (isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp;
              entities[i] = nt;
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        static detectPaperLayout(blocks, referencedBlocks, verticalStyles) {
          let tb = null;
          for (const name of ["A0WAKU", "A1WAKU", "A2WAKU", "A3WAKU", "A4WAKU", "A0", "A1", "A2", "A3", "A4"]) {
            if (blocks[name] && !referencedBlocks.has(name) && blocks[name].entities().length) {
              tb = blocks[name];
              break;
            }
          }
          if (!tb)
            for (const [name, block] of Object.entries(blocks)) {
              if (name.toUpperCase().match(/TITLE|BORDER|FRAME/) && !referencedBlocks.has(name) && block.entities().length) {
                tb = block;
                break;
              }
            }
          if (!tb) {
            let max = 0;
            for (const [n, b] of Object.entries(blocks)) {
              if (!n.startsWith("*") && !referencedBlocks.has(n) && b.entities().length > max) {
                max = b.entities().length;
                tb = b;
              }
            }
          }
          if (!tb) return null;
          const tEnts = this.transformInsertEntities(new CadInsert(tb.name(), new Point2D(0, 0), 1, 1, 0, EntityProperties.of("0", "0", "#000000", "CONTINUOUS", 0.25)), tb, blocks, 0);
          if (!tEnts.length) return null;
          this.resolveVerticalStyles(tEnts, verticalStyles);
          let fb = null;
          for (const e of tEnts) {
            if (e instanceof CadLine || e instanceof CadArc || e instanceof CadCircle || e instanceof CadPolyline) fb = fb ? fb.expand(e.bounds()) : e.bounds();
          }
          return fb ? new PaperLayout(tEnts, fb, fb, [], fb.width(), fb.height(), 0) : null;
        }
        // -------------------------------------------------------------------------------------------------
        static transformInsertEntities(insert, block, blocks, depth, visitedNames) {
          // 【防御的機能追加】depth制限・visitedNames循環検出に加えて、未知の
          // 病理的ケース(想定していない別のブロック名衝突パターンなど)に備えた
          // 最終防衛線。1回のトップレベル展開あたりの総呼び出し回数に上限を設け、
          // サムネイル一括生成中に1つのファイルが処理キュー全体を止めてしまう
          // ことを防ぐ。
          if (depth === 0) { this._expandCallCount = 0; this._expandOut = 0; }
          this._expandCallCount = (this._expandCallCount || 0) + 1;
          if (this._expandCallCount > 100000) return [];
          // 【追加 0.185】1 回の展開で作る図形の数にも上限 (200 万)。入れ子の部分図を何段も
          // 重ねると、小さなファイルから何億もの図形ができてしまうため。
          if ((this._expandOut || 0) > 2000000) return [];
          if (depth > 10) return [];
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
          const result = [],
            rotRad = insert.rotation() * Math.PI / 180,
            cos = Math.cos(rotRad),
            sin = Math.sin(rotRad);
          // 【機能追加 v0.90】ブロック内エンティティの色が ByBlock (ACI 0) の場合、
          // AutoCAD の仕様では挿入(INSERT)側の色を使う。CadColor 導入により
          // ByBlock を判定できるようになったので、展開時に解決しておく。
          const resolveByBlock = (p) => {
            if (!p || !p.color || !p.color.isByBlock || !p.color.isByBlock()) return p;
            const np = EntityProperties.of(p.handle, p.layerName, insert.properties().color, p.lineTypeName, p.lineWeightMm);
            np.sxfColorCode = p.sxfColorCode;
            np.penAttr = p.penAttr;
            np.penNumber = p.penNumber;
            return np;
          };
          for (const e0 of block.entities()) {
            const e = e0;
            // 【修正 0.185】result.push(...配列) は、要素が十数万を超えると呼び出しの上限を超えて
            // 描画全体が失敗したので、1 つずつ足す。
            if (e instanceof CadInsert && blocks[e.blockName()]) for (const x of this.transformInsertEntities(new CadInsert(e.blockName(), CadDocument.transformPt(e.position(), block.basePoint().x, block.basePoint().y, insert.xScale(), insert.yScale(), cos, sin, insert.position().x, insert.position().y), e.xScale() * insert.xScale(), e.yScale() * insert.yScale(), (insert.xScale() * insert.yScale() < 0 ? insert.rotation() - e.rotation() : e.rotation() + insert.rotation()), resolveByBlock(e._props)), blocks[e.blockName()], blocks, depth + 1, nextVisited)) result.push(x);
            else {
              const tp = (pt) => CadDocument.transformPt(pt, block.basePoint().x, block.basePoint().y, insert.xScale(), insert.yScale(), cos, sin, insert.position().x, insert.position().y);
              if (e instanceof CadLine) {
                result.push(new CadLine(tp(e.startPt), tp(e.endPt), resolveByBlock(e._props)));
              } else if (e instanceof CadCircle) {
                result.push(new CadCircle(tp(e.centerPt), e.r * Math.abs(insert.xScale()), resolveByBlock(e._props)));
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
                const mapAng = (a) => Math.atan2(isy * Math.sin(a * Math.PI / 180), isx * Math.cos(a * Math.PI / 180)) * 180 / Math.PI + rotDeg;
                const sa = mapAng(e.sa);
                const ea = mirrored ? sa - (e.ea - e.sa) : sa + (e.ea - e.sa);
                // 【修正 v0.89】第6引数 isClockwise を渡し忘れており、ブロック内の
                // 時計回り円弧(SXF/JWWで多用)が全て反時計回りとして描画されていた。
                // ミラー配置(スケール符号違い)では掃引方向も反転する。
                const cwFlag = mirrored ? !e.isCw : e.isCw;
                result.push(new CadArc(tp(e.centerPt), e.r * Math.abs(insert.xScale()), sa, ea, resolveByBlock(e._props), cwFlag));   // 【修正 0.209】ByBlock の色
              } else if (e instanceof CadPolyline) {
                // 【修正 0.185】鏡像のときは、ふくらみ (bulge) の向きも反転する
                const bsign = (insert.xScale() * insert.yScale() < 0) ? -1 : 1;
                result.push(new CadPolyline(e.verticesArr.map(v => new CadPolyline.Vertex(tp(v.point), v.bulge ? v.bulge * bsign : v.bulge)), e.closedFlag, resolveByBlock(e._props)));
              } else if (e instanceof CadText) {
                {
                  const nt = new CadText(tp(e.pos), e.h * Math.abs(insert.yScale()), e.txt, e.rot + Math.atan2(sin, cos) * 180 / Math.PI, e.wf, e.style, e.ha, e.va, e.alignPt ? tp(e.alignPt) : null, e.isVert, resolveByBlock(e._props));
                  // 【修正 0.103】文字列長も部分図の縮尺を受ける。
                  if (isFinite(e.fitW) && e.fitW > 0) nt.fitW = e.fitW * Math.abs(insert.xScale());
                  if (isFinite(e.fitSp) && e.fitSp !== 0) nt.fitSp = e.fitSp * Math.abs(insert.xScale());
                  result.push(nt);
                }
              } else if (e instanceof CadMtext) {
                result.push(new CadMtext(tp(e.pos), e.h * Math.abs(insert.yScale()), e.txt, e.rot + Math.atan2(sin, cos) * 180 / Math.PI, e.refW * Math.abs(insert.xScale()), e.ap, e.style, resolveByBlock(e._props)));
              } else if (e instanceof CadSolid) {
                result.push(new CadSolid(tp(e.p1), tp(e.p2), tp(e.p3), tp(e.p4), resolveByBlock(e._props)));
              } else if (e instanceof CadPoint) {
                result.push(new CadPoint(tp(e.pos), resolveByBlock(e._props)));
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
                result.push(new CadSpline(e.deg, e.flagsVal, e.knotsArr, e.cpts.map(tp), e.fitPts.map(tp), resolveByBlock(e._props)));
              } else if (e instanceof CadHatch) {
                const newAngle = e.ang + Math.atan2(sin, cos) * 180 / Math.PI;
                const newScale = e.scl * Math.abs(insert.xScale());
                result.push(new CadHatch(e.boundariesArr.map(loop => loop.map(tp)), e.hType, e.pattern, newAngle, newScale, resolveByBlock(e._props)));
              } else if (e instanceof CadDimension) {
                // 【修正 0.209】寸法の向き (ang) は弧度で持っている。度を足していたので、回したブロックの中の寸法が別の向きになっていた
                const newAngle = e.ang + Math.atan2(sin, cos);
                const newMeas = e.meas * Math.abs(insert.xScale());
                result.push(new CadDimension(e.blkName, e.defPt ? tp(e.defPt) : null, e.txtPos ? tp(e.txtPos) : null, e.fp1 ? tp(e.fp1) : null, e.fp2 ? tp(e.fp2) : null, e.dimType, e.txt, newMeas, newAngle, resolveByBlock(e._props),
                  // 【修正 0.103】部分図(sfig)の縮尺を寸法文字高にも適用する。
                  // これを忘れると 1/100 の部分図の中の寸法値だけが100倍で描かれる。
                  isFinite(e.txtH) ? e.txtH * Math.abs(insert.yScale()) : NaN,
                  isFinite(e.txtRot) ? e.txtRot + Math.atan2(sin, cos) * 180 / Math.PI : NaN));
              } else {
                result.push(e);
              }
            }
          }
          this._expandOut = (this._expandOut || 0) + result.length;
          return result;
        }
      }
      // =================================================================================================
      class SxfConstants { // mathacad/reader/sxf/SxfConstants.java
        // -------------------------------------------------------------------------------------------------
        // JIS Z 8312 / SXF Ver.3.1 で定義された15種の線種名とmm単位の破線パターン
        // (正の値=線分、負の値=空白)。mathacad/reader/sxf/SxfConstants.java の
        // LINE_TYPE_NAMES / LINE_TYPE_PATTERNS と一致させる。
        static LINE_TYPE_NAMES = [
          "CONTINUOUS", "DASHED", "CENTER", "PHANTOM", "DOT",
          "DASHDOT2", "PHANTOM2", "DASHDOT", "BORDER", "DIVIDE",
          "HIDDEN", "CENTER2", "PHANTOM3", "BORDER2", "ACAD_ISO02W100"
        ];
        static LINE_TYPE_PATTERNS = [
          null,
          [8.0, -4.0],
          [24.0, -4.0, 4.0, -4.0],
          [24.0, -4.0, 4.0, -4.0, 4.0, -4.0],
          [0.5, -4.0],
          [32.0, -4.0, 4.0, -4.0],
          [32.0, -4.0, 4.0, -4.0, 4.0, -4.0],
          [12.0, -4.0, 4.0, -4.0],
          [12.0, -4.0, 4.0, -4.0, 4.0, -4.0],
          [24.0, -4.0, 4.0, -4.0, 4.0, -4.0, 4.0, -4.0],
          [4.0, -2.0],
          [16.0, -3.0, 3.0, -3.0],
          [16.0, -3.0, 3.0, -3.0, 3.0, -3.0],
          [8.0, -3.0, 4.0, -3.0],
          [12.0, -3.0]
        ];
        // -------------------------------------------------------------------------------------------------
        static lineTypeName(code) {
          return (code >= 1 && code <= SxfConstants.LINE_TYPE_NAMES.length) ? SxfConstants.LINE_TYPE_NAMES[code - 1] : "";
        }
        // -------------------------------------------------------------------------------------------------
        static lineTypePattern(code) {
          return (code >= 1 && code <= SxfConstants.LINE_TYPE_PATTERNS.length) ? SxfConstants.LINE_TYPE_PATTERNS[code - 1] : null;
        }
        // -------------------------------------------------------------------------------------------------
        static buildLineTypeMap() {
          const map = {};
          for (let i = 0; i < SxfConstants.LINE_TYPE_PATTERNS.length; i++) {
            if (SxfConstants.LINE_TYPE_PATTERNS[i] !== null) {
              map[SxfConstants.LINE_TYPE_NAMES[i]] = SxfConstants.LINE_TYPE_PATTERNS[i];
            }
          }
          return map;
        }
        // -------------------------------------------------------------------------------------------------
        // SXF/ISO 128系の9種の線幅(mm)。mathacad の LINE_WIDTHS と一致させる。
        static LINE_WIDTHS = [0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 1.40, 2.00];
        static lineWidthMm(code) {
          return (code >= 1 && code <= SxfConstants.LINE_WIDTHS.length) ? SxfConstants.LINE_WIDTHS[code - 1] : 0.25;
        }
        // -------------------------------------------------------------------------------------------------
        // 【修正 v0.89】layerNames / userColors は呼び出し元によって Map だったり
        // プレーンオブジェクトだったりし(SFC経路=オブジェクト、P21経路=Map)、
        // Map に対して obj[key] 参照をしていたため P21 ではレイヤ名が常に解決できず
        // 数値文字列("1","2"…)になっていた。両方を受け付ける共通アクセサにする。
        static lookup(container, key) {
          if (!container) return undefined;
          if (typeof container.get === 'function') return container.get(key);
          return container[key];
        }
        static propsForEntity(layerCode, colorCode, ltCode, lwCode, layerNames, userColors) {
          const layerName = SxfConstants.lookup(layerNames, layerCode) || String(layerCode);
          const color = SxfConstants.resolveColor(colorCode, userColors);
          const lineType = SxfConstants.lineTypeName(ltCode);
          const lineWeight = SxfConstants.lineWidthMm(lwCode);
          // SXF に ByLayer の概念は無く、色番号は常に実際の色を指す。
          // ACI とは体系が違うので CadColor.RGB(=明示色) として保持する。
          const props = EntityProperties.of(layerName, CadColor.fromHex(color, CadColor.RGB), lineType, lineWeight);
          props.sxfColorCode = colorCode;
          return props;
        }
        // 【修正 v0.89】mathacad(SxfConstants.resolveColor)は 1-16 を常に規格の
        // 定義済み色から引き、userColors はユーザー定義色(17以上)にのみ使う。
        // 以前は userColors が 1-16 を上書きしてしまい、pre_defined_colour を
        // 含むSFCで文字色などが化けていた。また userColors の値が "rgb(r,g,b)"
        // 形式だったため CadRenderer.resolveDisplayColor() の #rrggbb 判定を
        // 通らず、白背景上で見えない色の補正が効かなかった。hex に統一する。
        static resolveColor(code, userColors) {
          if (code >= 1 && code <= 16) return SxfConstants.colorByIndex(code);
          const v = SxfConstants.lookup(userColors, code);
          if (v) return v;
          return '#000000';
        }
        static rgbToHex(r, g, b) {
          const c = (v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0');
          return '#' + c(r) + c(g) + c(b);
        }
        // -------------------------------------------------------------------------------------------------
        // JIS Z 8312 / SXF Ver.3.1 の16色定義(1-16)。mathacad の PREDEFINED_COLORS と
        // 完全一致させる(9-16の拡張色はCSS近似色ではなく規格値そのものを用いる)。
        static colorByIndex(idx) {
          const map = {
            1: '#000000', // Black
            2: '#ff0000', // Red
            3: '#00ff00', // Green
            4: '#0000ff', // Blue
            5: '#ffff00', // Yellow
            6: '#ff00ff', // Magenta
            7: '#00ffff', // Cyan
            8: '#ffffff', // White
            9: '#c00080', // Peony (牡丹) (192,0,128)
            10: '#804000', // Brown (茶) (128,64,0)
            11: '#ff8000', // Orange (橙) (255,128,0)
            12: '#80ff80', // Light Green (薄緑) (128,255,128)
            13: '#0080ff', // Bright Blue (明青) (0,128,255)
            14: '#8000ff', // Light Purple (薄紫) (128,0,255)
            15: '#808080', // Dark Gray (暗灰) (128,128,128)
            16: '#c0c0c0' // Light Gray (明灰) (192,192,192)
          };
          return map[idx] || '#000000';
        }
      }
      // =================================================================================================
      class SfcReader { // mathacad/reader/sfc/SfcReader.java
        // -------------------------------------------------------------------------------------------------
        static async parse(buffer, fileName) {
          const text = SfcReader.decodeText(buffer);
          const features = SfcReader.extractFeatures(text);
          // SfcReaderは内部でSxfFeatureParserを呼び出し完結させる
          return SxfFeatureParser.convert(features);
        }
        // -------------------------------------------------------------------------------------------------
        static decodeText(buffer) {
          const u8arr = new Uint8Array(buffer);
          if (u8arr.length >= 3 && u8arr[0] === 0xEF && u8arr[1] === 0xBB && u8arr[2] === 0xBF) {
            return new TextDecoder('utf-8').decode(u8arr.subarray(3));
          }
          // 【修正】SfcReader.javaはP21Reader.javaと優先順が逆で、Shift_JISを先に試し、
          // ISO-10303-21/HEADERマーカーが見つからない場合のみUTF-8にフォールバックする。
          const sjisText = new TextDecoder('shift_jis').decode(buffer);
          if (sjisText.includes('ISO-10303-21') || sjisText.includes('HEADER')) {
            return sjisText;
          }
          return new TextDecoder('utf-8').decode(buffer);
        }
        // -------------------------------------------------------------------------------------------------
        static SXF_COMMENT_SUFFIXES = ['SXF3.1*/', 'SXF3*/', 'SXF*/'];
        static SXF_FEATURE_PATTERN = /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/s;
        static extractFeatures(text) {
          const features = [];
          const dataStart = text.indexOf('DATA;');
          if (dataStart < 0) return features;
          const dataSection = text.substring(dataStart);
          let pos = 0;
          while (true) {
            const commentStart = dataSection.indexOf('/*SXF', pos);
            if (commentStart < 0) break;
            const lineEnd = dataSection.indexOf('\n', commentStart);
            if (lineEnd < 0) break;
            // 【重大な性能バグ修正 0.103】以前はコメント1件ごとに 'SXF*/' 'SXF3*/'
            // 'SXF3.1*/' の3つを dataSection 全体に対して indexOf していた。
            // ファイル中に 'SXF3*/' や 'SXF3.1*/' が1つも出てこない場合、その2回は
            // 毎回7MBの文字列を末尾まで走査することになり、フィーチャ5万件で
            // 実質 O(n²)。7MBのSFCで解析に3分以上かかり、30秒のワーカー
            // タイムアウトに達して「表示されない」ファイルが生じていた
            // (実データ: C0LC0010.SFC / C0PL0270.SFC)。
            // 終端子はいずれも '*/' で終わるので、直近の '*/' を1回だけ探し、
            // その直前が3つのいずれかであるかを後ろ向きに照合する。走査は線形。
            let commentEnd = -1;
            let scanFrom = lineEnd;
            while (true) {
              const ci = dataSection.indexOf('*/', scanFrom);
              if (ci < 0) break;
              let matched = -1;
              for (const suffix of SfcReader.SXF_COMMENT_SUFFIXES) {
                const st = ci + 2 - suffix.length;
                if (st >= lineEnd && dataSection.startsWith(suffix, st)) {
                  matched = st;
                  break;
                }
              }
              if (matched >= 0) {
                commentEnd = matched;
                break;
              }
              scanFrom = ci + 2;
            }
            if (commentEnd < 0) break;
            const commentBody = dataSection.substring(lineEnd + 1, commentEnd).trim();
            // 【重要修正】mathacadはPattern.DOTALLでこの正規表現をコンパイルしている。
            // sフラグが無いと「.」が改行に一致せず、パラメータが複数行に渡る図形
            // (点数の多いポリライン・ハッチ境界・スプライン等)が無言で欠落していた。
            const m = SfcReader.SXF_FEATURE_PATTERN.exec(commentBody);
            if (m) {
              const id = parseInt(m[1]);
              const name = m[2];
              const paramsStr = m[3].trim();
              const params = SfcReader.parseParams(paramsStr);
              features.push({
                id,
                name,
                params
              });
            } else {
              // 【追加 0.109】ここは「一致しなかったフィーチャを黙って捨てる」
              // 経路で、例外が出ないため 0.108 までは何の痕跡も残らなかった。
              // 実際、図形フィーチャを壊した SFC ではレイヤが 1 つ消えるのに
              // 件数は 0 のままだった。
              // 手持ちの実データ 12 件・のべ 236,649 コメントでは不一致 0 件
              // なので、ここが増えること自体が「読めていない」の信号になる。
              ParseWarn.skip('SfcReader.extractFeatures', '未対応のフィーチャ記述');
            }
            const closingSlash = dataSection.indexOf('*/', commentEnd);
            pos = closingSlash >= 0 ? closingSlash + 2 : commentEnd + 5;
          }
          return features;
        }
        // -------------------------------------------------------------------------------------------------
        static parseParams(s) {
          const result = [];
          let depth = 0,
            current = '',
            inString = false;
          for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (!inString && c === '/' && i + 1 < s.length && s[i + 1] === '*') {
              const end = s.indexOf('*/', i + 2);
              if (end >= 0) {
                i = end + 1;
                continue;
              }
            }
            if (c === '\\' && i + 1 < s.length && s[i + 1] === "'") {
              if (!inString) {
                inString = true;
                current += "'";
              } else {
                inString = false;
                current += "'";
              }
              i++;
              continue;
            }
            if (c === "'" && i + 1 < s.length && s[i + 1] === "'") {
              if (inString) {
                current += "'";
              } else {
                current += "''";
              }
              i++;
              continue;
            }
            if (c === "'" && !inString) {
              inString = true;
              current += c;
            } else if (c === "'" && inString) {
              inString = false;
              current += c;
            } else if (inString) {
              current += c;
            } else if (c === '(') {
              depth++;
              current += c;
            } else if (c === ')') {
              depth--;
              if (depth < 0) break;
              current += c;
            } else if (c === ',' && depth === 0) {
              result.push(current.trim());
              current = '';
            } else {
              current += c;
            }
          }
          if (current.trim()) result.push(current.trim());
          return result;
        }
      }
      // =================================================================================================
      /**
       * Shared SXF feature parser for SFC and P21 readers.
       * <p>
       * Converts parsed SXF feature instances into CadEntity objects.
       * Handles all geometric feature types defined in SXF Ver.3.1.
       */
      class SxfFeatureParser { // mathacad/reader/sxf/SxfFeatureParser.java
        static ARC_SEGMENTS = 32;
        // -------------------------------------------------------------------------------------------------
        static convert(features, headerVars) {
          const layers = {
            '0': CadLayer.defaultLayer()
          };
          const blocks = {};
          const layerNames = {};
          const layerNameList = [];
          const userColors = {};
          let sheetWidth = 0,
            sheetHeight = 0;
          for (const f of features) {
            try {
              switch (f.name) {
                case 'drawing_sheet_feature':
                  if (f.params.length >= 5) {
                    sheetWidth = SxfFeatureParser.parseDouble(f.params[3]);
                    sheetHeight = SxfFeatureParser.parseDouble(f.params[4]);
                  }
                  break;
                case 'layer_feature':
                  if (f.params.length >= 2) {
                    const p0 = SxfFeatureParser.stripQuotes(f.params[0]);
                    const p1 = SxfFeatureParser.stripQuotes(f.params[1]);
                    // 【重大修正 v0.89】JavaScriptの parseInt() は数値でない文字列に対して
                    // 例外ではなく NaN を返すため、この try/catch は決して機能していなかった。
                    // 実運用のSXFは layer_feature('レイヤ名', 表示状態) という「名前が先」の
                    // 形式が主流で、その場合 layerIdx=NaN・name=表示状態("1") となり、
                    // レイヤ名が全て "0"/"1" に化け、レイヤの色・表示状態・線種が一切
                    // 引けなくなっていた(mathacadはIntegerが例外を投げるため正しく動作)。
                    let name, layerIdx;
                    const parsedIdx = parseInt(p0, 10);
                    if (!isNaN(parsedIdx) && String(parsedIdx) === p0.trim()) {
                      layerIdx = parsedIdx;
                      name = p1;
                    } else {
                      name = p0;
                      layerIdx = layerNameList.length;
                    }
                    layerNames[layerIdx] = name;
                    layerNameList.push(name);
                    layers[name] = new CadLayer(name, CadColor.byIndex(7));
                  }
                  break;
                case 'pre_defined_colour':
                  if (f.params.length >= 4) {
                    const code = SxfFeatureParser.parseInt(f.params[0]);
                    const r = SxfFeatureParser.parseInt(f.params[1]);
                    const g = SxfFeatureParser.parseInt(f.params[2]);
                    const b = SxfFeatureParser.parseInt(f.params[3]);
                    userColors[code] = SxfConstants.rgbToHex(r, g, b);
                  }
                  break;
              }
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          // 【重大修正】以下、sfig_org(ブロック定義)・sfig_locate(ブロック挿入)・
          // composite_curve_org(複合曲線)・ハッチングの処理を追加。
          // mathacad/reader/sxf/SxfFeatureParser.java の process() に相当し、
          // 以前はこれらが一切実装されておらずSFC/SXFファイルでブロック・ハッチ・
          // 複合曲線が丸ごと欠落していた。
          const entityMap = {};
          const extraEntities = [];
          const sfigOrgs = [],
            sfigLocates = [],
            compositeCurveOrgs = [];
          const featureIds = features.map(f => f.id);
          // 【性能改善 0.104】フィーチャID → 出現位置 の索引。
          // 以前は featureIds.indexOf() で 5 万件の配列を毎回走査しており、
          // 部分図・複合曲線・作図部品の数だけ全走査が走っていた。
          const featureIdIndex = new Map();
          featureIds.forEach((id, i) => { if (!featureIdIndex.has(id)) featureIdIndex.set(id, i); });
          const featureIdxOf = (id) => { const v = featureIdIndex.get(id); return v === undefined ? -1 : v; };
          for (const f of features) {
            try {
              if (f.name === 'sfig_org_feature') {
                sfigOrgs.push(f);
              } else if (f.name === 'sfig_locate_feature') {
                sfigLocates.push(f);
              } else if (f.name === 'composite_curve_org_feature') {
                compositeCurveOrgs.push(f);
              } else {
                const ent = SxfFeatureParser.parseGeometricFeature(f.name, f.params, layerNames, userColors);
                if (ent) {
                  entityMap[f.id] = ent;
                  extraEntities.push(...SxfFeatureParser.parseMultiEntityExtras(f.name, f.params, layerNames, userColors));
                }
              }
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          // ブロック定義(sfig_org_feature)からCadBlockを構築
          const blockMembers = new Set();
          // 【0.103】直前の org の位置。org はまとまりの終端なので、
          // メンバーは (前の org の次) 〜 (この org の手前) になる。
          // ファイル中の出現順に処理する必要があるため sfigOrgs を並べ替える。
          let prevOrgIdx = -1;
          sfigOrgs.sort((a, b) => featureIdxOf(a.id) - featureIdxOf(b.id));
          for (const org of sfigOrgs) {
            try {
              const ps = org.params;
              if (ps.length < 2) continue;
              const blockName = SxfFeatureParser.unquote(ps[0]);
              const blockEntities = [];
              if (ps.length >= 6 && ps[5].trim().startsWith('(')) {
                // 形式(a): 明示的な参照リスト
                const bx = SxfFeatureParser.parseDouble(ps[2]);
                const by = SxfFeatureParser.parseDouble(ps[3]);
                for (const ref of SxfFeatureParser.parseIntList(ps[5])) {
                  if (entityMap[ref] !== undefined) {
                    blockEntities.push(entityMap[ref]);
                    blockMembers.add(ref);
                  }
                }
                blocks[blockName] = new CadBlock(blockName, new Point2D(bx, by), blockEntities);
              } else {
                // 【0.103 重大バグ修正】形式(b): sfig_org_feature(名前, 種別)
                //
                // 以前は最後の引数をメンバー数として読んでいた。しかしこの引数は
                // 「種別」(1=部分図 / 2=作図グループ / 3=作図部品)であって個数では
                // ない。種別 1 の部分図では parseInt('1') = 1 となり、メンバーが
                // 常に 1 個しか集まらなかった。
                //
                // 実際の SXF フィーチャモードでは sfig_org_feature は
                // 「そこまでが 1 つのまとまり」を示す終端マーカーで、メンバーは
                // 直前の org(または図形の先頭)から この org の直前までである。
                //
                // この読み違いのため、部分図に属する図形が部分図の外に取り残され、
                // sfig_locate_feature の配置(原点・回転・倍率)が適用されないまま
                // 生の実座標で描画されていた。1/100 の図面なら 100 倍の大きさに
                // なるので、画面には図面の隅の空白(真っ白)か、塗り潰しの内側
                // (真っ黒)だけが映る。実測でも C0CS015Z は 99.5% が白、
                // C0DF019Z は 61.3% が黒だった。
                //
                // 正しく配置すると、実データの A1 図面(841x594)で
                // (20,20)-(821,574) ちょうど 20mm 枠に収まることを確認済み。
                const orgIdx = featureIdxOf(org.id);
                if (orgIdx >= 0) {
                  const bx = 0, by = 0;   // 部分図の基準点は locate 側が持つ
                  for (let i = prevOrgIdx + 1; i < orgIdx; i++) {
                    const memberId = featureIds[i];
                    if (entityMap[memberId] !== undefined && !blockMembers.has(memberId)) {
                      blockEntities.push(entityMap[memberId]);
                      blockMembers.add(memberId);
                    }
                  }
                  prevOrgIdx = orgIdx;
                  blocks[blockName] = new CadBlock(blockName, new Point2D(bx, by), blockEntities);
                }
              }
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          // 複合曲線(composite_curve_org_feature)からCadPolylineを構築
          const compositeCurveMembers = new Set();
          for (const org of compositeCurveOrgs) {
            try {
              const ps = org.params;
              if (ps.length < 4) continue;
              const layer = SxfFeatureParser.parseInt(ps[0]);
              const color = SxfFeatureParser.parseInt(ps[1]);
              const lt = SxfFeatureParser.parseInt(ps[2]);
              const memberCount = SxfFeatureParser.parseInt(ps[3]);
              if (memberCount <= 0) continue;
              const orgIdx = featureIdxOf(org.id);
              if (orgIdx < 0) continue;
              const allVertices = [];
              for (let i = 1; i <= memberCount && orgIdx + i < featureIds.length; i++) {
                const memberId = featureIds[orgIdx + i];
                const member = entityMap[memberId];
                if (member instanceof CadPolyline) {
                  SxfFeatureParser.appendVertices(allVertices, member.vertices());
                  compositeCurveMembers.add(memberId);
                } else if (member instanceof CadLine) {
                  SxfFeatureParser.appendVertex(allVertices, member.start());
                  allVertices.push(new CadPolyline.Vertex(member.end()));
                  compositeCurveMembers.add(memberId);
                } else if (member instanceof CadArc) {
                  SxfFeatureParser.appendArcVertices(allVertices, member);
                  compositeCurveMembers.add(memberId);
                } else if (member instanceof CadCircle) {
                  SxfFeatureParser.appendCircleVertices(allVertices, member);
                  compositeCurveMembers.add(memberId);
                } else if (member instanceof CadEllipse) {
                  SxfFeatureParser.appendEllipseVertices(allVertices, member);
                  compositeCurveMembers.add(memberId);
                }
              }
              if (allVertices.length >= 2) {
                const props = SxfConstants.propsForEntity(layer, color, lt, 1, layerNames, userColors);
                entityMap[org.id] = new CadPolyline(allVertices, false, props);
              }
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          // エンティティ一覧を構築(ブロック・複合曲線のメンバーは除外)
          const entities = [];
          for (const idStr in entityMap) {
            const id = parseInt(idStr);
            if (!blockMembers.has(id) && !compositeCurveMembers.has(id)) {
              entities.push(entityMap[idStr]);
            }
          }
          entities.push(...extraEntities);
          // ブロック挿入(sfig_locate_feature)からCadInsertを追加(空ブロック参照はスキップ)
          const locatedBlockNames = new Set();
          for (const loc of sfigLocates) {
            try {
              const ps = loc.params;
              if (ps.length < 7) continue;
              const layerStr = SxfFeatureParser.stripQuotes(ps[0]);
              const blockName = SxfFeatureParser.unquote(ps[1]);
              locatedBlockNames.add(blockName);
              const block = blocks[blockName];
              if (!block || block.entities().length === 0) continue;
              const x = SxfFeatureParser.parseDouble(ps[2]);
              const y = SxfFeatureParser.parseDouble(ps[3]);
              const angle = SxfFeatureParser.parseDouble(ps[4]);
              const sx = SxfFeatureParser.parseDouble(ps[5]);
              const sy = SxfFeatureParser.parseDouble(ps[6]);
              const layerCode = SxfFeatureParser.resolveLayerCode(layerStr, layerNames);
              const props = SxfConstants.propsForEntity(layerCode, 1, 1, 1, layerNames, userColors);
              entities.push(new CadInsert(blockName, new Point2D(x, y), sx, sy, angle * 180 / Math.PI, props));
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          // 【機能改善】mathacad自身にも同じ制約があることをJavaソースで確認したが、
          // sfig_org_featureで定義されたブロックのうち、どのsfig_locate_featureからも
          // 参照されない「孤立ブロック」は、ブロックメンバーとして除外されたまま
          // 二度と復元されず、内容が完全に失われていた(実データで、主要な図面内容を
          // 含む5本の線分がこのパターンに該当し欠落することを確認済み)。DXF版の
          // 対応データはこれと全く同じ座標のまま直接エンティティとして存在しており、
          // 孤立ブロックは元々「常時表示・変形なしの内容」であったことが分かる。
          // 孤立ブロックの内容をその座標のまま直接エンティティ一覧に追加する。
          // 【安全化 v0.89】孤立ブロックの中身はブロックのローカル座標系で記録されている
          // 可能性があり、無条件に取り込むと図面本体から大きく離れた座標が混ざって
          // effectiveBounds()が暴走し、図面が豆粒になることがある。用紙範囲(既知の場合)
          // から大きく外れる孤立ブロックは取り込まない。
          SxfFeatureParser.appendOrphanBlocks(entities, blocks, locatedBlockNames, sheetWidth, sheetHeight);
          const paperLayouts = [];
          if (sheetWidth > 0 && sheetHeight > 0) {
            const fb = new Bounds2D(0, 0, sheetWidth, sheetHeight);
            paperLayouts.push(new PaperLayout([], fb, fb, [], sheetWidth, sheetHeight, 0));
          }
          // 第3パス: ハッチング(塗りつぶし)特徴の処理(境界解決にentityMapが必要なため最後に行う)。
          // 【修正済】ハッチ処理は境界解決に entityMap(Map) を必要とするため
          // SxfHatchParser に分離してある。0.88 では存在しないメソッド名を呼んでおり
          // (呼び出し元の try-catch で握りつぶされ) SFC/SXF のハッチが常に生成されなかった。
          const entityMapForHatch = new Map(Object.keys(entityMap).map(k => [parseInt(k), entityMap[k]]));
          for (const f of features) {
            try {
              const hatch = SxfHatchParser.parseHatchFeature(f, entityMapForHatch, layerNames, userColors);
              if (hatch) entities.push(hatch);
            } catch (e) { ParseWarn.skip("SxfFeatureParser.convert", e); }
          }
          DocumentPostProcessor.fillDimensionBlockText(entities, blocks); // ※SFCはブロックを持たないがパイプライン統一のため
          const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities, blocks);
          const expanded = [...entities];
          DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
          DocumentPostProcessor.deduplicateDimensionTexts(expanded);
          return new CadDocument(headerVars || {}, layers, blocks, expanded, paperLayouts, SxfConstants.buildLineTypeMap());
        }
        // -------------------------------------------------------------------------------------------------
        // 孤立ブロック(どのsfig_locate_featureからも参照されないsfig_org_feature)の
        // 中身を、用紙範囲から大きく外れない場合に限って直接エンティティへ取り込む。
        static appendOrphanBlocks(entities, blocks, locatedBlockNames, sheetWidth, sheetHeight) {
          const hasSheet = sheetWidth > 0 && sheetHeight > 0;
          const marginX = hasSheet ? sheetWidth : 0;
          const marginY = hasSheet ? sheetHeight : 0;
          for (const blockName in blocks) {
            if (locatedBlockNames.has(blockName)) continue;
            const ents = blocks[blockName].entities();
            if (!ents.length) continue;
            if (hasSheet) {
              let b = null;
              for (const e of ents) {
                const eb = e.bounds();
                if (!isFinite(eb.minX) || !isFinite(eb.minY)) continue;
                b = b ? b.expand(eb) : eb;
              }
              if (b && (b.minX < -marginX || b.minY < -marginY ||
                  b.maxX > sheetWidth + marginX || b.maxY > sheetHeight + marginY)) {
                continue; // 用紙から大きく外れる → 座標系が違う可能性が高いので取り込まない
              }
            }
            entities.push(...ents);
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Parses a geometric feature into a CadEntity, or returns null for non-geometric features.
         */
        static parseGeometricFeature(name, ps, layerNames, userColors) {
          const n = name.toLowerCase();
          // mathacad: point_marker_feature は layer,color,x,y の4パラメータのみ(線種・線幅は1,1固定)。
          // 以前はここが'point_feature'という誤った名前になっており、実際のSXFフィーチャー名
          // "point_marker_feature"と一致しないため、点マーカーが常に無視されていた。
          if (n === 'point_marker_feature' && ps.length >= 4) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const x = SxfFeatureParser.parseDouble(ps[2]);
            const y = SxfFeatureParser.parseDouble(ps[3]);
            return new CadPoint(new Point2D(x, y),
              SxfConstants.propsForEntity(layer, color, 1, 1, layerNames, userColors));
          }
          // mathacad: balloon_feature(引出線の丸囲み注記)の円部分。中心・半径はps[7,8,9]。
          if (n === 'balloon_feature' && ps.length >= 10) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[7]);
            const cy = SxfFeatureParser.parseDouble(ps[8]);
            const r = SxfFeatureParser.parseDouble(ps[9]);
            return new CadCircle(new Point2D(cx, cy), r,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if (n === 'line_feature' && ps.length >= 8) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const x0 = SxfFeatureParser.parseDouble(ps[4]);
            const y0 = SxfFeatureParser.parseDouble(ps[5]);
            const x1 = SxfFeatureParser.parseDouble(ps[6]);
            const y1 = SxfFeatureParser.parseDouble(ps[7]);
            return new CadLine(new Point2D(x0, y0), new Point2D(x1, y1),
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if (n === 'polyline_feature' && ps.length >= 7) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const vx = SxfFeatureParser.parseDoubleList(ps[5]);
            const vy = SxfFeatureParser.parseDoubleList(ps[6]);
            const vertices = [];
            for (let i = 0; i < Math.min(vx.length, vy.length); i++) {
              vertices.push(new CadPolyline.Vertex(new Point2D(vx[i], vy[i])));
            }
            if (vertices.length) return new CadPolyline(vertices, false,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if (n === 'circle_feature' && ps.length >= 7) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[4]);
            const cy = SxfFeatureParser.parseDouble(ps[5]);
            const r = SxfFeatureParser.parseDouble(ps[6]);
            return new CadCircle(new Point2D(cx, cy), r,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if (n === 'arc_feature' && ps.length >= 10) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[4]);
            const cy = SxfFeatureParser.parseDouble(ps[5]);
            const r = SxfFeatureParser.parseDouble(ps[6]);
            // 【訂正】以前「ps[7]はmathacadが読んでいないので無視すべき」と判断したが、
            // 実データ(SFC/P21)で検証した結果、ps[7]は実在する方向フラグだった:
            // ps[7]='0'は154件全てが自然に180°以下のスイープ、ps[7]='1'は17件中13件が
            // 自然には180°超のスイープになり、それらは全て補角を取るのが正しい(ドア開き等の
            // 小さい弧のペアと一致)。mathacad(Java)側はこの読み取りが欠落しているが、
            // 実際の見た目を優先し、ps[7]==='1'の場合は開始・終了角を入れ替えて掃引方向を反転する。
            // 【修正 v0.89】以前は開始角と終了角を入れ替えて掃引方向を反転させていたが、
            // それでは円弧の始点・終点が逆になり、複合曲線(composite_curve)の連結や
            // 破線位相の連続判定が壊れる。CadArc は isClockwise を持つので、
            // 角度はそのままに方向フラグで表現する(描画結果は同一)。
            const dir = SxfFeatureParser.parseInt(ps[7]);
            const sa = SxfFeatureParser.parseDouble(ps[8]);
            const ea = SxfFeatureParser.parseDouble(ps[9]);
            return new CadArc(new Point2D(cx, cy), r, sa, ea,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors), dir === 1);
          }
          if (n === 'text_string_feature' && ps.length >= 10) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const str = SxfFeatureParser.unquote(ps[3]);
            const x = SxfFeatureParser.parseDouble(ps[4]);
            const y = SxfFeatureParser.parseDouble(ps[5]);
            const angleDeg = ps.length > 9 ? SxfFeatureParser.parseDouble(ps[9]) : 0;
            // 【修正 0.103】text_string_feature のパラメータは
            //   [0]レイヤ [1]色 [2]フォント [3]文字列 [4]X [5]Y [6]文字高
            //   [7]文字列長 [8]文字間隔 [9]回転角 [10]スラント角
            //   [11]配置基点 [12]文字書出し方向
            // であるのに、[7][11][12] を全く読んでいなかった。とくに配置基点は
            // 常に「左下」として扱われていたため、図面枠の表題欄のように
            // 中央・右寄せで配置された文字(「○○○○」等)が
            // 文字幅のぶん右にずれてセル外へはみ出していた。
            // 配置基点(SXF): 1=左下 2=中下 3=右下 / 4=左中 5=中中 6=右中 / 7=左上 8=中上 9=右上
            // CadText(DXF準拠): ha 0=左 1=中央 2=右 / va 0=ベースライン 1=下 2=中央 3=上
            const bPnt = ps.length > 11 ? SxfFeatureParser.parseInt(ps[11]) : 1;
            const bIdx = (bPnt >= 1 && bPnt <= 9) ? bPnt : 1;
            const ha = (bIdx - 1) % 3; // 0=左 1=中 2=右
            const va = [1, 2, 3][Math.floor((bIdx - 1) / 3)]; // 1=下 2=中 3=上
            const dPnt = ps.length > 12 ? SxfFeatureParser.parseInt(ps[12]) : 1;
            // 【修正 0.103】文字書出し方向が縦書き(2)のとき、[6]と[7]の意味が入れ替わり
            // [6]=文字列長(縦方向の全長)・[7]=文字高 になる。実データで確認:
            //   C0PL002Z.SFC #49250 'ゲートボール場'(7文字) → [6]=22.7416 [7]=3.2488
            //   (22.7416 = 7 × 3.2488)
            // 従来は常に[6]を文字高として読んでいたため、地名注記が文字数倍
            // (この例で7倍)の巨大な文字として横書きで描かれていた。
            const p6 = SxfFeatureParser.parseDouble(ps[6]);
            const p7 = SxfFeatureParser.parseDouble(ps[7]);
            const isVert = (dPnt === 2);
            const h = isVert ? p7 : p6;
            const fitLen = isVert ? p6 : p7;
            const t = new CadText(new Point2D(x, y), h, str, angleDeg, 1.0, '', ha, va, new Point2D(x, y), isVert,
              SxfConstants.propsForEntity(layer, color, 1, 1, layerNames, userColors));
            // 文字列長(図面上で占めるべき長さ[mm])を保持し、描画側で等幅組版に使う。
            if (isFinite(fitLen) && fitLen > 0) t.fitW = fitLen;
            // 文字間隔([8])。「元設計図」のように字間を空けた表題文字で必要。
            const fitSp = ps.length > 8 ? SxfFeatureParser.parseDouble(ps[8]) : 0;
            if (isFinite(fitSp) && fitSp !== 0) t.fitSp = fitSp;
            return t;
          }
          // 【欠落補完】mathacadのSxfFeatureParser.javaにあるspline_featureがここに存在せず、
          // SFC/SXFファイルのスプラインが常に無視されていた。knotsは空のまま渡す
          // (SplineEvaluatorのフォールバックにより制御点を直線で結ぶ挙動がmathacadの実際の処理)。
          if (n === 'spline_feature' && ps.length >= 8) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const vx = SxfFeatureParser.parseDoubleList(ps[6]);
            const vy = SxfFeatureParser.parseDoubleList(ps[7]);
            const ctrlPts = [];
            for (let i = 0; i < Math.min(vx.length, vy.length); i++) ctrlPts.push(new Point2D(vx[i], vy[i]));
            if (ctrlPts.length) {
              return new CadSpline(3, 0, [], ctrlPts, [],
                SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
            }
          }
          // 【欠落補完 v0.89】以下 ellipse / ellipse_arc / radius / diameter / angular /
          // leader / label は mathacad(SxfFeatureParser.java)には存在するのに
          // SFC経路のJS実装にだけ無く、SFCファイルでは楕円・半径/直径寸法・角度寸法・
          // 引出線が丸ごと欠落していた(P21経路にはあり、同じデータでも形式で結果が
          // 変わってしまっていた)。mathacadのパラメータ位置に合わせて移植する。
          if (n === 'ellipse_feature' && ps.length >= 9) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[4]);
            const cy = SxfFeatureParser.parseDouble(ps[5]);
            const rx = SxfFeatureParser.parseDouble(ps[6]);
            const ry = SxfFeatureParser.parseDouble(ps[7]);
            const rot = SxfFeatureParser.parseDouble(ps[8]) * Math.PI / 180;
            return new CadEllipse(new Point2D(cx, cy),
              new Point2D(rx * Math.cos(rot), rx * Math.sin(rot)),
              rx > 0 ? ry / rx : 1.0, 0, 2 * Math.PI,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if (n === 'ellipse_arc_feature' && ps.length >= 12) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[4]);
            const cy = SxfFeatureParser.parseDouble(ps[5]);
            const rx = SxfFeatureParser.parseDouble(ps[6]);
            const ry = SxfFeatureParser.parseDouble(ps[7]);
            const rot = SxfFeatureParser.parseDouble(ps[9]) * Math.PI / 180;
            const sp = SxfFeatureParser.parseDouble(ps[10]) * Math.PI / 180;
            const ep = SxfFeatureParser.parseDouble(ps[11]) * Math.PI / 180;
            return new CadEllipse(new Point2D(cx, cy),
              new Point2D(rx * Math.cos(rot), rx * Math.sin(rot)),
              rx > 0 ? ry / rx : 1.0, sp, ep,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
          }
          if ((n === 'radius_dim_feature' || n === 'diameter_dim_feature') && ps.length >= 13) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[5]);
            const cy = SxfFeatureParser.parseDouble(ps[6]);
            const r = SxfFeatureParser.parseDouble(ps[7]);
            const dimX = SxfFeatureParser.parseDouble(ps[8]);
            const dimY = SxfFeatureParser.parseDouble(ps[9]);
            const t = SxfFeatureParser.parseDimTextTail(ps, dimX, dimY);
            return new CadDimension('', new Point2D(dimX, dimY), new Point2D(t.x, t.y),
              new Point2D(cx, cy), new Point2D(cx + r, cy),
              n.startsWith('radius') ? 4 : 3, t.txt, NaN, NaN,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors), t.h, t.rot);
          }
          if (n === 'angular_dim_feature' && ps.length >= 16) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const cx = SxfFeatureParser.parseDouble(ps[5]);
            const cy = SxfFeatureParser.parseDouble(ps[6]);
            const r = SxfFeatureParser.parseDouble(ps[7]);
            const sa = SxfFeatureParser.parseDouble(ps[8]) * Math.PI / 180;
            const ea = SxfFeatureParser.parseDouble(ps[9]) * Math.PI / 180;
            const t = SxfFeatureParser.parseDimTextTail(ps, cx, cy + r);
            return new CadDimension('', new Point2D(cx, cy), new Point2D(t.x, t.y),
              new Point2D(cx + r * Math.cos(sa), cy + r * Math.sin(sa)),
              new Point2D(cx + r * Math.cos(ea), cy + r * Math.sin(ea)),
              2, t.txt, NaN, NaN,
              SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors), t.h, t.rot);
          }
          if ((n === 'leader_feature' || n === 'label_feature') && ps.length >= 7) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const vx = SxfFeatureParser.parseDoubleList(ps[5]);
            const vy = SxfFeatureParser.parseDoubleList(ps[6]);
            if (vx.length >= 2) {
              const verts = [];
              for (let i = 0; i < Math.min(vx.length, vy.length); i++) verts.push(new CadPolyline.Vertex(new Point2D(vx[i], vy[i])));
              return new CadPolyline(verts, false,
                SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors));
            }
          }
          // 【欠落補完】mathacadのSxfFeatureParser.javaにあるlinear_dim_feature(parseLinearDim)が
          // ここに存在せず、SFC/SXFファイルの寸法線が一切表示されなかった。
          if (n === 'linear_dim_feature') {
            return SxfFeatureParser.parseLinearDim(ps, layerNames, userColors);
          }
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.103】SXFの寸法拘束フィーチャ(linear/curve/angular/radius/diameter)は
        // いずれも末尾10パラメータが共通の「文字要素」ブロックになっている:
        //   [-10]文字列 [-9]X [-8]Y [-7]文字高 [-6]文字列長 [-5]文字間隔
        //   [-4]回転角(度) [-3]スラント角 [-2]配置基点 [-1]書出し方向
        // 以前は寸法種別ごとに固定インデックス(ps[12]/ps[15]など)で文字列を
        // 読んでいたため、角度寸法では文字列の代わりに数値パラメータ('0.000000')が
        // 描画され、しかも文字高を読まないので巨大表示になっていた。
        static parseDimTextTail(ps, fbX, fbY) {
          const i = ps.length - 10;
          if (i < 0) return { txt: '', x: fbX, y: fbY, h: NaN, rot: NaN };
          const num = (k) => {
            const v = SxfFeatureParser.parseDouble(ps[k]);
            return isFinite(v) ? v : NaN;
          };
          const x = num(i + 1),
            y = num(i + 2),
            h = num(i + 3),
            rot = num(i + 6);
          return {
            txt: SxfFeatureParser.unquote(ps[i]),
            x: isFinite(x) ? x : fbX,
            y: isFinite(y) ? y : fbY,
            h: h,
            rot: rot
          };
        }
        // mathacad/reader/sxf/SxfFeatureParser.java の parseLinearDim() 相当。
        static parseLinearDim(ps, layerNames, userColors) {
          if (ps.length < 8) return null;
          let x1, y1, x2, y2, fp1x, fp1y, fp2x, fp2y,
            dimText = "",
            textX, textY,
            textH = NaN,
            textRot = NaN;
          if (ps.length >= 30) {
            x1 = SxfFeatureParser.parseDouble(ps[4]);
            y1 = SxfFeatureParser.parseDouble(ps[5]);
            x2 = SxfFeatureParser.parseDouble(ps[6]);
            y2 = SxfFeatureParser.parseDouble(ps[7]);
            fp1x = SxfFeatureParser.parseDouble(ps[9]);
            fp1y = SxfFeatureParser.parseDouble(ps[10]);
            fp2x = SxfFeatureParser.parseDouble(ps[16]);
            fp2y = SxfFeatureParser.parseDouble(ps[17]);
            const t = SxfFeatureParser.parseDimTextTail(ps, (x1 + x2) / 2, y1);
            dimText = t.txt;
            textX = t.x;
            textY = t.y;
            textH = t.h;
            textRot = t.rot;
          } else {
            x1 = SxfFeatureParser.parseDouble(ps[6]);
            y1 = SxfFeatureParser.parseDouble(ps[7]);
            x2 = SxfFeatureParser.parseDouble(ps[8]);
            y2 = SxfFeatureParser.parseDouble(ps[9]);
            fp1x = x1;
            fp1y = y1;
            fp2x = x2;
            fp2y = y2;
            if (ps.length > 16) {
              dimText = SxfFeatureParser.unquote(ps[16]);
              textX = ps.length > 17 ? SxfFeatureParser.parseDouble(ps[17]) : (x1 + x2) / 2;
              textY = ps.length > 18 ? SxfFeatureParser.parseDouble(ps[18]) : y1;
            } else {
              textX = (x1 + x2) / 2;
              textY = y1;
            }
          }
          const measurement = Math.sqrt((fp1x - fp2x) ** 2 + (fp1y - fp2y) ** 2);
          return new CadDimension("", new Point2D((x1 + x2) / 2, (y1 + y2) / 2), new Point2D(textX, textY), new Point2D(fp1x, fp1y), new Point2D(fp2x, fp2y), 0, dimText, measurement, NaN,
            SxfConstants.propsForEntity(SxfFeatureParser.parseInt(ps[0]), SxfFeatureParser.parseInt(ps[1]), SxfFeatureParser.parseInt(ps[2]), SxfFeatureParser.parseInt(ps[3]), layerNames, userColors), textH, textRot);
        }
        static parseMultiEntityExtras(name, ps, layerNames, userColors) {
          const n = name.toLowerCase();
          if ((n === 'leader_feature' || n === 'label_feature') && ps.length >= 15) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const props = SxfConstants.propsForEntity(layer, color, 1, 1, layerNames, userColors);
            const txt = SxfFeatureParser.unquote(ps[11]);
            if (txt) {
              const textX = SxfFeatureParser.parseDouble(ps[12]);
              const textY = SxfFeatureParser.parseDouble(ps[13]);
              const textH = SxfFeatureParser.parseDouble(ps[14]);
              // mathacad: ps.size()>17の場合、文字角度(度)が追加パラメータとして存在する
              const textAngleDeg = ps.length > 17 ? SxfFeatureParser.parseDouble(ps[17]) : 0;
              return [new CadText(new Point2D(textX, textY), textH, txt, textAngleDeg, 1.0, '', 0, 0, new Point2D(textX, textY), props)];
            }
          }
          // mathacad: balloon_feature(丸囲み引出線注記)の引出線ポリライン+文字部分
          if (n === 'balloon_feature' && ps.length >= 10) {
            const layer = SxfFeatureParser.parseInt(ps[0]);
            const color = SxfFeatureParser.parseInt(ps[1]);
            const lt = SxfFeatureParser.parseInt(ps[2]);
            const lw = SxfFeatureParser.parseInt(ps[3]);
            const props = SxfConstants.propsForEntity(layer, color, lt, lw, layerNames, userColors);
            const extras = [];
            const vx = SxfFeatureParser.parseDoubleList(ps[5]);
            const vy = SxfFeatureParser.parseDoubleList(ps[6]);
            if (vx.length >= 2) {
              const vertices = [];
              for (let i = 0; i < Math.min(vx.length, vy.length); i++) vertices.push(new CadPolyline.Vertex(new Point2D(vx[i], vy[i])));
              extras.push(new CadPolyline(vertices, false, props));
            }
            if (ps.length >= 18) {
              const txt = SxfFeatureParser.unquote(ps[14]);
              if (txt) {
                const textX = SxfFeatureParser.parseDouble(ps[15]);
                const textY = SxfFeatureParser.parseDouble(ps[16]);
                const textH = SxfFeatureParser.parseDouble(ps[17]);
                extras.push(new CadText(new Point2D(textX, textY), textH, txt, 0, 1.0, '', 0, 0, new Point2D(textX, textY), props));
              }
            }
            return extras;
          }
          return [];
        }
        // -------------------------------------------------------------------------------------------------
        static stripQuotes(s) {
          s = s.trim();
          if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1);
          return s;
        }
        // -------------------------------------------------------------------------------------------------
        static parseInt(s) {
          return parseInt(SxfFeatureParser.stripQuotes(s));
        }
        // -------------------------------------------------------------------------------------------------
        static parseDouble(s) {
          return parseFloat(SxfFeatureParser.stripQuotes(s));
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Removes quotes and decodes STEP escape sequences.
         * Used for text content (not numeric parameters).
         */
        static unquote(s) {
          return SxfFeatureParser.decodeStepString(SxfFeatureParser.stripQuotes(s));
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Decodes STEP (ISO 10303-21) string escape sequences:
         * - \X2\XXXX\X0\ → UTF-16 hex (each 4 hex digits = one code unit)
         * - \X\XX → ISO 8859-1 single byte
         * - '' → ' (STEP quote escaping)
         */
        static decodeStepString(s) {
          if (s.indexOf('\\') < 0 && s.indexOf("''") < 0) return s;
          let sb = '';
          let i = 0;
          while (i < s.length) {
            if (s.startsWith("\\X2\\", i)) {
              let end = s.indexOf("\\X0\\", i + 4);
              if (end < 0) {
                sb += s.substring(i);
                break;
              }
              let hex = s.substring(i + 4, end);
              for (let j = 0; j + 3 < hex.length; j += 4) {
                let cp = parseInt(hex.substring(j, j + 4), 16);
                sb += String.fromCodePoint(cp);
              }
              i = end + 4;
            } else if (s.startsWith("\\X\\", i) && i + 5 <= s.length) {
              let hex = s.substring(i + 3, i + 5);
              sb += String.fromCharCode(parseInt(hex, 16));
              i += 5;
            } else if (s.charAt(i) === '\'' && i + 1 < s.length && s.charAt(i + 1) === '\'') {
              sb += '\'';
              i += 2;
            } else {
              sb += s.charAt(i);
              i++;
            }
          }
          return sb;
        }
        // -------------------------------------------------------------------------------------------------
        static parseDoubleList(s) {
          s = SxfFeatureParser.stripQuotes(s.trim());
          if (s.startsWith('(')) s = s.slice(1);
          if (s.endsWith(')')) s = s.slice(0, -1);
          return s.split(',').map(p => parseFloat(p.trim())).filter(v => !isNaN(v));
        }
        // -------------------------------------------------------------------------------------------------
        static parseIntList(s) {
          s = SxfFeatureParser.stripQuotes(s.trim());
          if (s.startsWith('(')) s = s.slice(1);
          if (s.endsWith(')')) s = s.slice(0, -1);
          const result = [];
          for (let part of s.split(',')) {
            part = part.trim();
            if (part) {
              if (part.startsWith('#')) part = part.slice(1);
              result.push(parseInt(part));
            }
          }
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        static resolveLayerCode(layerStr, layerNames) {
          const n = parseInt(layerStr);
          if (!isNaN(n)) return n;
          for (const code in layerNames) {
            if (layerNames[code] === layerStr) return parseInt(code);
          }
          return 0;
        }
        // ---- Composite curve vertex helpers ----
        // -------------------------------------------------------------------------------------------------
        static appendVertex(allVertices, pt) {
          if (allVertices.length === 0) {
            allVertices.push(new CadPolyline.Vertex(pt));
          } else {
            const last = allVertices[allVertices.length - 1].point;
            if (Math.abs(pt.x - last.x) > 0.001 || Math.abs(pt.y - last.y) > 0.001) {
              allVertices.push(new CadPolyline.Vertex(pt));
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        static appendVertices(allVertices, newVerts) {
          if (newVerts.length === 0) return;
          if (allVertices.length === 0) {
            allVertices.push(...newVerts);
          } else {
            const first = newVerts[0].point;
            const last = allVertices[allVertices.length - 1].point;
            const startIdx = (Math.abs(first.x - last.x) < 0.001 && Math.abs(first.y - last.y) < 0.001) ? 1 : 0;
            allVertices.push(...newVerts.slice(startIdx));
          }
        }
        // -------------------------------------------------------------------------------------------------
        static appendArcVertices(allVertices, arc) {
          const sa0 = arc.startAngle() * Math.PI / 180;
          let ea = arc.endAngle() * Math.PI / 180;
          // 【修正 v0.89】時計回り円弧(isCw)を考慮していなかったため、複合曲線に
          // 取り込むと本来と逆側(補角)の弧が展開されていた。
          if (arc.isCw) {
            if (ea >= sa0) ea -= 2 * Math.PI;
          } else {
            if (ea <= sa0) ea += 2 * Math.PI;
          }
          const step = (ea - sa0) / SxfFeatureParser.ARC_SEGMENTS;
          for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
            const a = sa0 + step * j;
            SxfFeatureParser.appendVertex(allVertices, new Point2D(
              arc.center().x + arc.radius() * Math.cos(a),
              arc.center().y + arc.radius() * Math.sin(a)
            ));
          }
        }
        // -------------------------------------------------------------------------------------------------
        static appendCircleVertices(allVertices, circle) {
          const step = 2 * Math.PI / SxfFeatureParser.ARC_SEGMENTS;
          for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
            const a = step * j;
            SxfFeatureParser.appendVertex(allVertices, new Point2D(
              circle.center().x + circle.radius() * Math.cos(a),
              circle.center().y + circle.radius() * Math.sin(a)
            ));
          }
        }
        // -------------------------------------------------------------------------------------------------
        static appendEllipseVertices(allVertices, ellipse) {
          let sa = ellipse.startParam(),
            ea = ellipse.endParam();
          if (ea <= sa) ea += 2 * Math.PI;
          const step = (ea - sa) / SxfFeatureParser.ARC_SEGMENTS;
          const cx = ellipse.center().x,
            cy = ellipse.center().y;
          const me = ellipse.majorAxisEndpoint();
          const rx = Math.sqrt(me.x * me.x + me.y * me.y);
          const ry = rx * ellipse.minorRatio();
          const rot = Math.atan2(me.y, me.x);
          const cosR = Math.cos(rot),
            sinR = Math.sin(rot);
          for (let j = 0; j <= SxfFeatureParser.ARC_SEGMENTS; j++) {
            const a = sa + step * j;
            const ex = rx * Math.cos(a),
              ey = ry * Math.sin(a);
            SxfFeatureParser.appendVertex(allVertices, new Point2D(cx + ex * cosR - ey * sinR, cy + ex * sinR + ey * cosR));
          }
        }
      }
      // =================================================================================================
      // ====== P21 (STEP) 解析エンジン (SFCとは完全に独立) ======
      /**
       * Reader for P21 (ISO 10303-21 / STEP) files with SXF profile.
       * <p>
       * P21 is the STEP physical file format used by SXF for CAD data exchange.
       * Features are encoded as STEP entity instances in the DATA section, optionally
       * wrapped in SXF comment blocks (same as SFC) or as bare STEP instances.
       * <p>
       * The SXF profile defines entity types like DRAWING_SHEET_FEATURE, LINE_FEATURE, etc.
       * that map to CadEntity types. Entity references (#NNN) are resolved from a
       * global instance map.
       * <p>
       * Reference: ISO 10303-21 (STEP Physical File Format), SXF Ver.3.1 Specification
       */
      class P21Reader { // mathacad/reader/p21/P21Reader.java
        // -------------------------------------------------------------------------------------------------
        static async parse(buffer, fileName) {
          const text = this.decodeText(buffer);
          // Extract HEADER metadata
          const headerVars = this.extractHeaderMetadata(text);
          // Java版 P21Reader.java に準拠したモード判定
          // Detect AP202 mode vs feature mode
          if (text.includes("AP202_mode")) {
            return P21Ap202Parser.parse(text, headerVars);
          } else {
            const instances = this.parseInstances(text);
            // 【統一 v0.89】mathacad は SFC も P21(フィーチャーモード)も同一の
            // SxfFeatureParser に委譲している。JS版は SxfFeatureParser と
            // P21FeatureParser の2実装に分裂しており、対応フィーチャーや
            // レイヤ名解決の挙動が形式ごとに食い違っていた。実装を1本化する。
            return SxfFeatureParser.convert(instances, headerVars);
          }
        }
        // -------------------------------------------------------------------------------------------------
        static decodeText(buffer) {
          const u8arr = new Uint8Array(buffer);
          if (u8arr.length >= 3 && u8arr[0] === 0xEF && u8arr[1] === 0xBB && u8arr[2] === 0xBF) {
            return new TextDecoder('utf-8').decode(u8arr.subarray(3));
          }
          try {
            const utf8Text = new TextDecoder('utf-8', {
              fatal: true
            }).decode(buffer);
            if (utf8Text.includes('ISO-10303-21') || utf8Text.includes('HEADER')) {
              return utf8Text;
            }
          } catch (e) { ParseWarn.skip("P21Reader.decodeText", e); }
          return new TextDecoder('shift_jis').decode(buffer);
        }
        // -------------------------------------------------------------------------------------------------
        static extractHeaderMetadata(text) {
          const vars = {};
          const headerStart = text.indexOf("HEADER;");
          const headerEnd = text.indexOf("ENDSEC;", Math.max(0, headerStart));
          if (headerStart < 0 || headerEnd < 0) return vars;
          const header = text.substring(headerStart + 7, headerEnd);
          const fdIdx = header.indexOf("FILE_DESCRIPTION");
          if (fdIdx >= 0) {
            const pStart = header.indexOf('(', fdIdx);
            const pEnd = this.findMatchingParen(header, pStart);
            if (pStart >= 0 && pEnd >= 0) {
              let inner = header.substring(pStart + 1, pEnd).trim();
              const listEnd = inner.indexOf(')');
              if (listEnd >= 0) {
                let desc = inner.substring(0, listEnd + 1).trim();
                if (desc.startsWith("(")) desc = desc.substring(1);
                if (desc.endsWith(")")) desc = desc.substring(0, desc.length - 1);
                vars["$FILE_DESCRIPTION"] = this.unquote(desc);
              }
            }
          }
          const fnIdx = header.indexOf("FILE_NAME");
          if (fnIdx >= 0) {
            const pStart = header.indexOf('(', fnIdx);
            const pEnd = this.findMatchingParen(header, pStart);
            if (pStart >= 0 && pEnd >= 0) {
              const inner = header.substring(pStart + 1, pEnd).trim();
              const params = this.parseParamList(inner);
              if (params.length > 0) vars["$FILE_NAME"] = this.stripQuotes(params[0]);
              if (params.length > 1) vars["$FILE_DATE"] = this.stripQuotes(params[1]);
              if (params.length > 4) vars["$PREPROCESSOR"] = this.stripQuotes(params[4]);
              if (params.length > 5) vars["$ORIGINATING_SYSTEM"] = this.stripQuotes(params[5]);
            }
          }
          const fsIdx = header.indexOf("FILE_SCHEMA");
          if (fsIdx >= 0) {
            const pStart = header.indexOf('(', fsIdx);
            const pEnd = this.findMatchingParen(header, pStart);
            if (pStart >= 0 && pEnd >= 0) {
              let inner = header.substring(pStart + 1, pEnd).trim();
              if (inner.startsWith("(")) inner = inner.substring(1);
              if (inner.endsWith(")")) inner = inner.substring(0, inner.length - 1);
              vars["$FILE_SCHEMA"] = this.stripQuotes(inner);
            }
          }
          return vars;
        }
        // -------------------------------------------------------------------------------------------------
        static parseInstances(text) {
          const instances = new Map();
          const dataStart = text.indexOf("DATA;");
          if (dataStart < 0) throw new Error("P21 file missing DATA section");
          const dataSection = text.substring(dataStart + 5);
          const len = dataSection.length;
          // 【重大な性能バグ修正 0.106】P21 が全く表示されない原因。
          //
          // 以前はこの関数が 2 周していた。
          //   1周目: フィーチャコメントごとに 'SXF*/' 'SXF3*/' 'SXF3.1*/' の
          //          3 つをデータ部全体から indexOf していた。ファイル中に
          //          出てこない綴りは毎回末尾まで走査になる。
          //   2周目: '#' 1 個ごとに lastIndexOf('/*') と lastIndexOf('*/') で
          //          先頭方向へ逆走査し、コメント内かどうかを判定していた。
          //          '#' の位置が後ろになるほど走査距離が伸びる。
          // どちらもインスタンス数×ファイル長で効くので実質 O(n²) であり、
          // 2.4MB の P21 で解析に 19.5 秒 (プロファイル上 96.8% がこの関数)、
          // 6MB では 30 秒のワーカータイムアウトに達して解析結果が返らず、
          // サムネイルも主表示も何も出ない状態になっていた。
          // (同じ内容の SFC は 0.3 秒で読めていた)
          //
          // コメントと素の STEP インスタンスを 1 回の前進走査で拾うように改めた。
          // 次の '/*' と '#' の位置は控えておき、通り過ぎたときだけ探し直すので
          // 全体で線形になる。
          //
          // 併せて 2 点直した。
          //  ・終端の ';' を indexOf(';') で探していたため、文字列パラメータに
          //    ';' を含むインスタンスが途中で切られて丸ごと捨てられていた。
          //    引用符の内外を見ながら終端を探すようにした。
          //  ・元の実装の優先順位 (コメント側のフィーチャが素のインスタンスに
          //    優先する) はそのまま保つ。
          const fromComment = new Map();
          const plain = new Map();
          const FEATURE_RE = /#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)/s;
          let pos = 0;
          let nextC = dataSection.indexOf('/*', 0);
          let nextH = dataSection.indexOf('#', 0);
          while (pos < len) {
            if (nextC >= 0 && nextC < pos) nextC = dataSection.indexOf('/*', pos);
            if (nextH >= 0 && nextH < pos) nextH = dataSection.indexOf('#', pos);
            if (nextC < 0 && nextH < 0) break;
            const isComment = (nextC >= 0 && (nextH < 0 || nextC < nextH));
            if (isComment) {
              const close = dataSection.indexOf('*/', nextC + 2);
              const end = (close < 0) ? len : close;
              // コメントの中身。SXF フィーチャコメントなら
              //   SXF\n#10 = line_feature(...)\n SXF
              // のような形なので、位置を決め打ちせず正規表現で拾う。
              const inner = dataSection.substring(nextC + 2, end);
              const m = FEATURE_RE.exec(inner);
              if (m) {
                const id = parseInt(m[1], 10);
                fromComment.set(id, {
                  id: id,
                  name: m[2],
                  params: this.parseParamList(m[3].trim(), true)
                });
              }
              pos = (close < 0) ? len : close + 2;
              continue;
            }
            // 素の STEP インスタンス。引用符の中の ';' では切らない。
            let i = nextH,
              inStr = false;
            while (i < len) {
              const ch = dataSection[i];
              if (ch === "'") {
                // '' は文字列中のアポストロフィ
                if (inStr && dataSection[i + 1] === "'") {
                  i += 2;
                  continue;
                }
                inStr = !inStr;
              } else if (!inStr && ch === ';') {
                break;
              }
              i++;
            }
            if (i >= len) break;
            const line = dataSection.substring(nextH, i + 1).replace(/\s+/g, " ");
            const m2 = line.match(/#\s*(\d+)\s*=\s*(\w+)\s*\((.*)\)\s*;/s);
            if (m2) {
              const id = parseInt(m2[1], 10);
              if (!plain.has(id)) {
                plain.set(id, {
                  id: id,
                  name: m2[2],
                  params: this.parseParamList(m2[3].trim())
                });
              }
            }
            pos = i + 1;
          }
          for (const [id, v] of plain) instances.set(id, v);
          for (const [id, v] of fromComment) instances.set(id, v);
          return Array.from(instances.values());
        }
        // -------------------------------------------------------------------------------------------------
        static findMatchingParen(text, openPos) {
          let depth = 0,
            inString = false;
          for (let i = openPos; i < text.length; i++) {
            const c = text[i];
            if (!inString && c === '/' && i + 1 < text.length && text[i + 1] === '*') {
              const end = text.indexOf('*/', i + 2);
              if (end >= 0) {
                i = end + 1;
                continue;
              }
            }
            if (c === "'" && i + 1 < text.length && text[i + 1] === "'") {
              i++;
              continue;
            }
            if (c === "'" && !inString) inString = true;
            else if (c === "'" && inString) inString = false;
            else if (!inString) {
              if (c === '(') depth++;
              else if (c === ')') {
                depth--;
                if (depth === 0) return i;
              }
            }
          }
          return -1;
        }
        // -------------------------------------------------------------------------------------------------
        static parseParamList(s, sxfQuoting = false) {
          const result = [];
          let depth = 0,
            current = '',
            inString = false;
          for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (!inString && c === '/' && i + 1 < s.length && s[i + 1] === '*') {
              const end = s.indexOf('*/', i + 2);
              if (end >= 0) {
                i = end + 1;
                continue;
              }
            }
            if (sxfQuoting && c === '\\' && i + 1 < s.length && s[i + 1] === "'") {
              inString = !inString;
              current += "'";
              i++;
              continue;
            }
            if (c === "'" && i + 1 < s.length && s[i + 1] === "'") {
              current += inString ? "'" : "''";
              i++;
              continue;
            }
            if (c === "'" && !inString) {
              inString = true;
              current += c;
            } else if (c === "'" && inString) {
              inString = false;
              current += c;
            } else if (inString) {
              current += c;
            } else if (c === '(') {
              depth++;
              current += c;
            } else if (c === ')') {
              depth--;
              if (depth < 0) break;
              current += c;
            } else if (c === ',' && depth === 0) {
              result.push(current.trim());
              current = '';
            } else {
              current += c;
            }
          }
          if (current.trim() !== '') result.push(current.trim());
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        static stripQuotes(s) {
          s = s.trim();
          if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1);
          return s;
        }
        // -------------------------------------------------------------------------------------------------
        static unquote(s) {
          return this.decodeStepString(this.stripQuotes(s));
        }
        // -------------------------------------------------------------------------------------------------
        static decodeStepString(s) {
          if (!s || (s.indexOf('\\') < 0 && s.indexOf("''") < 0)) return s;
          let sb = '';
          let i = 0;
          while (i < s.length) {
            if (i === 0 && s.startsWith("\\'") && s.endsWith("\\'") && s.length >= 4) {
              s = s.slice(2, -2);
              continue;
            }
            if (s.startsWith("\\X2\\", i)) {
              let end = s.indexOf("\\X0\\", i + 4);
              if (end < 0) {
                sb += s.substring(i);
                break;
              }
              let hex = s.substring(i + 4, end);
              for (let j = 0; j + 3 < hex.length; j += 4) {
                // 【修正 0.185】16 進でない値は文字として残す (例外でファイル全体の読み込みが止まっていた)
                const hx = hex.substring(j, j + 4);
                sb += /^[0-9A-Fa-f]{4}$/.test(hx) ? String.fromCodePoint(parseInt(hx, 16)) : hx;
              }
              i = end + 4;
            } else if (s.startsWith("\\X\\", i) && i + 5 <= s.length && /^[0-9A-Fa-f]{2}$/.test(s.substring(i + 3, i + 5))) {
              sb += String.fromCharCode(parseInt(s.substring(i + 3, i + 5), 16));
              i += 5;
            } else if (s.charAt(i) === "'" && i + 1 < s.length && s.charAt(i + 1) === "'") {
              sb += "'";
              i += 2;
            } else {
              sb += s.charAt(i);
              i++;
            }
          }
          return sb;
        }
      }
      // =================================================================================================
      // P21 AP202モード専用パーサー
      // ---- AP202 STEP parsing ----
      class P21Ap202Parser { // mathacad/reader/p21/P21Reader.java
        // -------------------------------------------------------------------------------------------------
        static parse(text, headerVars) {
          const rawInstances = new Map();
          const complexMeta = new Map();
          const dataStart = text.indexOf("DATA;");
          if (dataStart < 0) throw new Error("P21 file missing DATA section");
          this.parseAp202Instances(text.substring(dataStart + 5), rawInstances, complexMeta);
          const layers = {
            "0": CadLayer.defaultLayer()
          };
          const blocks = {};
          const points = new Map();
          const axes = new Map(),
            axisDetails = new Map();
          const colors = new Map(),
            curveFonts = new Map(),
            widths = new Map();
          const curveStyles = new Map(),
            styleAssignments = new Map();
          const lineGeoms = new Map(),
            circleGeoms = new Map(),
            polylineGeoms = new Map();
          const trimmedCurves = new Map(),
            compositeSegments = new Map(),
            compositeCurves = new Map();
          const arrowGeoms = new Map(),
            symbolTargets = new Map(),
            symbolTargetScales = new Map(),
            symbolTypeNames = new Map();
          const textGeoms = new Map(),
            planarExtents = new Map(),
            textStyleColors = new Map();
          const fillAreaBoundaries = new Map();
          // 【追加 0.112】部分図の写像 (MAPPED_ITEM) を組み立てるための入れ物
          const symbolRepMaps = new Map();     // SYMBOL_REPRESENTATION_MAP: id -> {originRef, repRef}
          const subfigReps = new Map();        // DRAUGHTING_SUBFIGURE_REPRESENTATION: id -> [item refs]
          let sheetWidth = 0,
            sheetHeight = 0;
          for (const inst of rawInstances.values()) {
            if (inst.name === "CARTESIAN_POINT") {
              const pt = this.resolveCartesianPoint(inst.params);
              if (pt) points.set(inst.id, pt);
            } else if (inst.name === "AXIS2_PLACEMENT_2D") {
              const ps = inst.params;
              if (ps.length >= 2) {
                const pt = points.get(this.parseRef(ps[1]));
                if (pt) {
                  axes.set(inst.id, pt);
                  let angle = 0;
                  if (ps.length >= 3) {
                    const dirInst = rawInstances.get(this.parseRef(ps[2]));
                    if (dirInst && dirInst.name === "DIRECTION") {
                      const dp = this.resolveDirectionXY(dirInst.params);
                      if (dp) angle = Math.atan2(dp.y, dp.x) * 180 / Math.PI;
                    }
                  }
                  axisDetails.set(inst.id, {
                    center: pt,
                    angleDeg: angle
                  });
                }
              }
            } else if (inst.name === "DRAUGHTING_PRE_DEFINED_COLOUR") {
              if (inst.params.length > 0) {
                const cname = P21Reader.unquote(inst.params[0]).toLowerCase();
                const cmap = {
                  "red": "#ff0000",
                  "green": "#00ff00",
                  "blue": "#0000ff",
                  "yellow": "#ffff00",
                  "cyan": "#00ffff",
                  "magenta": "#ff00ff",
                  "white": "#ffffff",
                  "black": "#000000"
                };
                colors.set(inst.id, cmap[cname] || "#00ffff");
              }
            } else if (inst.name === "COLOUR_RGB") {
              if (inst.params.length >= 4) {
                const r = Math.round(parseFloat(inst.params[1]) * 255);
                const g = Math.round(parseFloat(inst.params[2]) * 255);
                const b = Math.round(parseFloat(inst.params[3]) * 255);
                colors.set(inst.id, SxfConstants.rgbToHex(r, g, b));   // 【修正 0.209】rgb() の形は色として読めず黒になっていた
              }
            } else if (inst.name === "DRAUGHTING_PRE_DEFINED_CURVE_FONT") {
              if (inst.params.length > 0) curveFonts.set(inst.id, P21Reader.unquote(inst.params[0]));
            } else if (inst.name === "LENGTH_MEASURE_WITH_UNIT") {
              if (inst.params.length > 0) {
                const val = inst.params[0].trim();
                const pStart = val.indexOf('('),
                  pEnd = val.lastIndexOf(')');
                if (pStart >= 0 && pEnd > pStart) widths.set(inst.id, parseFloat(val.substring(pStart + 1, pEnd)));
              }
            } else if (inst.name === "PLANAR_BOX") {
              if (inst.params.length >= 3) {
                const w = parseFloat(inst.params[1]),
                  h = parseFloat(inst.params[2]);
                if (w > sheetWidth) {
                  sheetWidth = w;
                  sheetHeight = h;
                }
              }
            }
          }
          for (const inst of rawInstances.values()) {
            if (inst.name === "CURVE_STYLE" && inst.params.length >= 4) {
              curveStyles.set(inst.id, {
                color: colors.get(this.parseRef(inst.params[3])) || "#000000",
                lineType: curveFonts.get(this.parseRef(inst.params[1])) || "CONTINUOUS",
                widthMm: widths.get(this.parseRef(inst.params[2])) || 0.25
              });
            } else if (inst.name === "PRESENTATION_STYLE_ASSIGNMENT" && inst.params.length > 0) {
              for (const ref of this.parseRefList(inst.params[0])) {
                if (curveStyles.has(ref)) {
                  styleAssignments.set(inst.id, curveStyles.get(ref));
                  break;
                }
              }
            } else if (inst.name === "LINE" && inst.params.length >= 3) {
              const start = points.get(this.parseRef(inst.params[1]));
              const vecInst = rawInstances.get(this.parseRef(inst.params[2]));
              if (start && vecInst && vecInst.name === "VECTOR" && vecInst.params.length >= 3) {
                const dirInst = rawInstances.get(this.parseRef(vecInst.params[1]));
                const mag = parseFloat(vecInst.params[2]);
                if (dirInst && dirInst.name === "DIRECTION") {
                  const dp = this.resolveDirectionXY(dirInst.params);
                  if (dp) {
                    const len = Math.sqrt(dp.x * dp.x + dp.y * dp.y);
                    if (len > 0) lineGeoms.set(inst.id, {
                      start: start,
                      direction: new Point2D(dp.x / len, dp.y / len),
                      length: mag
                    });
                  }
                }
              }
            } else if (inst.name === "CIRCLE" && inst.params.length >= 3) {
              const center = axes.get(this.parseRef(inst.params[1]));
              if (center) circleGeoms.set(inst.id, {
                center: center,
                radius: parseFloat(inst.params[2])
              });
            } else if (inst.name === "POLYLINE" && inst.params.length >= 2) {
              const pts = this.parseRefList(inst.params[1]).map(ref => points.get(ref)).filter(p => p);
              if (pts.length >= 2) polylineGeoms.set(inst.id, pts);
            } else if (inst.name === "COMPOSITE_CURVE_SEGMENT" && inst.params.length >= 3) {
              compositeSegments.set(inst.id, this.parseRef(inst.params[2]));
            } else if (inst.name === "COMPOSITE_CURVE" && inst.params.length >= 2) {
              compositeCurves.set(inst.id, this.parseRefList(inst.params[1]));
            } else if (inst.name === "SYMBOL_TARGET" && inst.params.length >= 4) {
              symbolTargets.set(inst.id, [this.parseRef(inst.params[1])]);
              symbolTargetScales.set(inst.id, [parseFloat(inst.params[2]), parseFloat(inst.params[3])]);
            } else if (inst.name === "SYMBOL_REPRESENTATION_MAP" && inst.params.length >= 2) {
              // 【追加 0.112】部分図の写像元 (原点の配置と、図形一式を持つ表現)
              symbolRepMaps.set(inst.id, {
                originRef: this.parseRef(inst.params[0]),
                repRef: this.parseRef(inst.params[1])
              });
            } else if (inst.name === "DRAUGHTING_SUBFIGURE_REPRESENTATION" && inst.params.length >= 2) {
              // 【追加 0.112】部分図に属する図形要素の一覧
              subfigReps.set(inst.id, this.parseRefList(inst.params[1]));
            } else if (inst.name === "PRE_DEFINED_TERMINATOR_SYMBOL" && inst.params.length > 0) {
              // 寸法線の端末記号 (矢印・斜線など)
              symbolTypeNames.set(inst.id, {
                kind: "terminator",
                name: P21Reader.unquote(inst.params[0])
              });
            } else if (inst.name === "PRE_DEFINED_POINT_MARKER_SYMBOL" && inst.params.length > 0) {
              // 【追加 0.113】点マーカー ('dot' など)。
              // 端末記号とは別物で、矢印として描いてはいけない。
              symbolTypeNames.set(inst.id, {
                kind: "marker",
                name: P21Reader.unquote(inst.params[0])
              });
            } else if (inst.name === "PLANAR_EXTENT" && inst.params.length >= 3) {
              planarExtents.set(inst.id, {
                w: parseFloat(inst.params[1]),
                h: parseFloat(inst.params[2])
              });
            } else if (inst.name === "TEXT_STYLE_FOR_DEFINED_FONT" && inst.params.length > 0) {
              const c = colors.get(this.parseRef(inst.params[0]));
              if (c) textStyleColors.set(inst.id, c);
            } else if (inst.name === "ANNOTATION_FILL_AREA" && inst.params.length >= 1) {
              const refs = this.parseRefList(inst.params[inst.params.length > 1 ? 1 : 0]);
              if (refs.length > 0) fillAreaBoundaries.set(inst.id, refs);
            }
          }
          for (const inst of rawInstances.values()) {
            if (inst.name === "TRIMMED_CURVE" && inst.params.length >= 6) {
              const basisRef = this.parseRef(inst.params[1]);
              const masterRep = inst.params[5].trim();
              if (lineGeoms.has(basisRef)) {
                const lg = lineGeoms.get(basisRef);
                if (masterRep.includes("CARTESIAN")) {
                  const s = points.get(this.extractRefFromTrim(inst.params[2])) || lg.start;
                  const e = points.get(this.extractRefFromTrim(inst.params[3])) || new Point2D(lg.start.x + lg.direction.x * lg.length, lg.start.y + lg.direction.y * lg.length);
                  trimmedCurves.set(inst.id, [s, e]);
                } else {
                  let p1 = this.extractParamValue(inst.params[2]),
                    p2 = this.extractParamValue(inst.params[3]);
                  if (isNaN(p1)) p1 = 0;
                  if (isNaN(p2)) p2 = lg.length;
                  trimmedCurves.set(inst.id, [new Point2D(lg.start.x + lg.direction.x * p1, lg.start.y + lg.direction.y * p1), new Point2D(lg.start.x + lg.direction.x * p2, lg.start.y + lg.direction.y * p2)]);
                }
              } else if (circleGeoms.has(basisRef)) {
                const cg = circleGeoms.get(basisRef);
                const sa = this.extractParamValue(inst.params[2]),
                  ea = this.extractParamValue(inst.params[3]);
                // 【重大バグ修正】STEP標準のsense_agreementフラグ(.T./.F.)を全く読んでおらず、
                // .F.(逆方向)の円ベースTRIMMED_CURVEが常に本来と逆の掃引方向(補角側)で
                // 描画されていた。実データで.F.のケースを確認し、開始・終了角をスワップする。
                const senseAgreement = inst.params.length > 4 ? inst.params[4].trim() : '.T.';
                if (!isNaN(sa) && !isNaN(ea)) {
                  let saDeg = sa * 180 / Math.PI,
                    eaDeg = ea * 180 / Math.PI;
                  if (senseAgreement === '.F.') {
                    const tmp = saDeg;
                    saDeg = eaDeg;
                    eaDeg = tmp;
                  }
                  trimmedCurves.set(inst.id, [cg.center.x, cg.center.y, cg.radius, saDeg, eaDeg]);
                }
              }
            } else if (inst.name === "DEFINED_SYMBOL" && inst.params.length >= 3) {
              const symbolRef = this.parseRef(inst.params[1]),
                targetRef = this.parseRef(inst.params[2]);
              const targetAxisRefs = symbolTargets.get(targetRef),
                targetScales = symbolTargetScales.get(targetRef);
              if (targetAxisRefs && targetScales) {
                const axisRef = targetAxisRefs[0],
                  tip = axes.get(axisRef) || points.get(axisRef),
                  ap = axisDetails.get(axisRef);
                if (tip) {
                  const angle = ap ? ap.angleDeg * Math.PI / 180 : 0;
                  // 【追加 0.113】記号の種類を持たせる。
                  // 0.112 まで種類を見ておらず、全ての DEFINED_SYMBOL を
                  // 矢印として描いていた。
                  const sym = symbolTypeNames.get(symbolRef);
                  arrowGeoms.set(inst.id, {
                    tip: tip,
                    direction: new Point2D(Math.cos(angle), Math.sin(angle)),
                    scaleX: targetScales[0],
                    scaleY: targetScales[1],
                    kind: sym ? sym.kind : "marker",
                    symName: sym ? sym.name : ""
                  });
                }
              }
            } else if (inst.name === "TEXT_LITERAL_WITH_EXTENT" && inst.params.length >= 3) {
              const txt = P21Reader.unquote(inst.params[1]),
                ptRef = this.parseRef(inst.params[2]);
              const pt = points.get(ptRef) || axes.get(ptRef),
                ap = axisDetails.get(ptRef);
              // 【追加 0.117】書出し方向 (STEP の text_path)。
              //   .RIGHT. / .LEFT. = 横書き、 .DOWN. / .UP. = 縦書き。
              // 縦書きだと PLANAR_EXTENT の幅と高さの意味が入れ替わるので、
              // ここで拾っておく必要がある (下の extent の扱いを参照)。
              const pathEnum = inst.params.length >= 5 ? String(inst.params[4]).trim().toUpperCase() : '';
              if (pt && txt) textGeoms.set(inst.id, {
                text: txt,
                position: pt,
                extentRef: inst.params.length >= 7 ? this.parseRef(inst.params[6]) : -1,
                rotationDeg: ap ? ap.angleDeg : 0,
                vertical: pathEnum === '.DOWN.' || pathEnum === '.UP.'
              });
            }
          }
          const entities = [],
            entityToInstanceId = new Map(),
            instanceIdToLayer = new Map();
          for (const inst of rawInstances.values()) {
            if (inst.name.includes("STYLED_ITEM") && inst.params.length >= 2) {
              const geomRef = this.parseRef(inst.params[inst.params.length - 1]),
                styleRefs = this.parseRefList(inst.params[inst.params.length - 2]);
              let color = "#000000",
                lineTypeName = "CONTINUOUS",
                lineWidth = 0.25;
              for (const ref of styleRefs) {
                if (styleAssignments.has(ref)) {
                  const sa = styleAssignments.get(ref);
                  color = sa.color;
                  lineTypeName = this.mapCurveFontToLineType(sa.lineType);
                  lineWidth = sa.widthMm;
                  break;
                }
              }
              const props = EntityProperties.of("0", color, lineTypeName, lineWidth);
              const entity = this.resolveAp202Geometry(geomRef, props, trimmedCurves, polylineGeoms, compositeCurves, compositeSegments, circleGeoms, textGeoms, points, arrowGeoms, fillAreaBoundaries, sheetWidth);
              if (entity) {
                entities.push(entity);
                entityToInstanceId.set(entity, inst.id);
              }
              if (textGeoms.has(geomRef)) {
                const textGeom = textGeoms.get(geomRef);
                let textColor = "#000000";
                for (const ref of styleRefs) {
                  if (textStyleColors.has(ref)) {
                    textColor = textStyleColors.get(ref);
                    break;
                  }
                  if (styleAssignments.has(ref)) {
                    textColor = styleAssignments.get(ref).color;
                    break;
                  }
                }
                // =====================================================================================
                // 【重大修正 0.117】縦書きのとき PLANAR_EXTENT の幅と高さは
                // 意味が入れ替わる。
                //
                // PLANAR_EXTENT(名前, 幅, 高さ) は「文字が占める外接矩形」であって
                // 文字高そのものではない。横書きなら 幅=文字列長 / 高さ=文字高、
                // 縦書きなら 幅=文字高 / 高さ=文字列長 になる。
                // 0.116 まで常に高さを文字高として読んでいたため、縦書きの
                // 文字列が「文字数ぶん巨大な横書き」として描かれていた。
                // 実データ (texttest.p21):
                //   PLANAR_EXTENT(' ',1200,8700) の縦書き 3 件が
                //   文字高 87mm / 49.5mm と解釈されていた (正しくは 12mm)。
                //   同じ図面の SFC 版は 25 文字すべて 12mm。
                // これは 0.103 で SFC 側に入れた修正 (text_string_feature の
                // [6]/[7] が縦書きで入れ替わる) と全く同じ話で、
                // AP202 側だけ手当てが漏れていた。
                // =====================================================================================
                const extent = planarExtents.get(textGeom.extentRef);
                const isVert = !!textGeom.vertical;
                let th = 3.5, fitLen = 0;
                if (extent) {
                  th = isVert ? extent.w : extent.h;
                  fitLen = isVert ? extent.h : extent.w;
                }
                const textEntity = new CadText(new Point2D(textGeom.position.x, textGeom.position.y), th, textGeom.text, textGeom.rotationDeg, 1.0, "", 0, 0, new Point2D(textGeom.position.x, textGeom.position.y), isVert, EntityProperties.of("0", textColor, "CONTINUOUS", 0.25));
                // 文字列長を渡しておくと、描画側が SFC と同じ等幅組版を行う。
                if (isFinite(fitLen) && fitLen > 0) textEntity.fitW = fitLen;
                entities.push(textEntity);
                entityToInstanceId.set(textEntity, inst.id);
              }
            } else if (inst.name === "PRESENTATION_LAYER_ASSIGNMENT" && inst.params.length >= 3) {
              const layerName = P21Reader.unquote(inst.params[0]);
              if (!layerName.startsWith("$$SXF_dummy")) {
                layers[layerName] = new CadLayer(layerName, CadColor.byIndex(7), true, true);
                for (const ref of this.parseRefList(inst.params[2])) instanceIdToLayer.set(ref, layerName);
              }
            }
          }
          // 【変更 0.112】差し替えの最中に entityToInstanceId を書き換えるので、
          // 反復対象は先に配列へ写してから回す。
          // 【性能改善 0.120】replaceEntityProps() 内の entities.indexOf(old) は
          // 配列の線形探索で、この差し替えはレイヤを持つほぼ全要素に対して行われる
          // ため、要素数の多い AP202 モードの STEP では実質 O(要素数²) になっていた。
          // entity→index の対応表を一度だけ作っておき、差し替えのたびに O(1) で
          // 引けるようにする(replaceEntityProps 側で差し替え後の対応も更新する)。
          const entityIndexMap = new Map();
          entities.forEach((e, i) => entityIndexMap.set(e, i));
          for (const [entity, instId] of [...entityToInstanceId.entries()]) {
            if (instanceIdToLayer.has(instId)) {
              const layerName = instanceIdToLayer.get(instId),
                oldProps = entity.properties();
              this.replaceEntityProps(entities, entity, EntityProperties.of(layerName, oldProps.color, oldProps.lineTypeName, oldProps.lineWeightMm), entityToInstanceId, entityIndexMap);
            }
          }
          for (const inst of rawInstances.values()) {
            if (inst.name === "DIMENSION_CALLOUT_RELATIONSHIP" && inst.params.length >= 4) {
              const linearDimMeta = complexMeta.get(this.parseRef(inst.params[2]));
              if (!linearDimMeta || !linearDimMeta.types.has("LINEAR_DIMENSION")) continue;
              let dimStart, dimEnd, dimText = "",
                textPos, dimCurveInstanceId = -1;
              for (const ref of linearDimMeta.calloutRefs) {
                const refMeta = complexMeta.get(ref);
                if (refMeta && refMeta.types.has("DIMENSION_CURVE") && rawInstances.has(ref)) {
                  dimCurveInstanceId = ref;
                  const geomRef = this.parseRef(rawInstances.get(ref).params[rawInstances.get(ref).params.length - 1]);
                  if (trimmedCurves.has(geomRef) && trimmedCurves.get(geomRef).length === 2) {
                    dimStart = trimmedCurves.get(geomRef)[0];
                    dimEnd = trimmedCurves.get(geomRef)[1];
                  }
                }
                if (refMeta && refMeta.types.has("ANNOTATION_TEXT_OCCURRENCE") && rawInstances.has(ref)) {
                  const geomRef = this.parseRef(rawInstances.get(ref).params[rawInstances.get(ref).params.length - 1]);
                  if (textGeoms.has(geomRef)) {
                    dimText = textGeoms.get(geomRef).text;
                    textPos = textGeoms.get(geomRef).position;
                  }
                }
              }
              if (dimStart && dimEnd) {
                const layerName = instanceIdToLayer.get(dimCurveInstanceId) || "0";
                const midPt = new Point2D((dimStart.x + dimEnd.x) / 2, (dimStart.y + dimEnd.y) / 2);
                entities.push(new CadDimension("", midPt, textPos || midPt, dimStart, dimEnd, 0, dimText, NaN, NaN, EntityProperties.of(layerName, "#000000", "CONTINUOUS", 0.25)));
              }
            }
          }
          // =============================================================================================
          // 【重大修正 0.112】部分図の写像 (MAPPED_ITEM) を適用する
          //
          // SXF の AP202 モードでは、図形は「モデル座標」で書かれ、用紙のどこに
          // どの縮尺で載せるかを MAPPED_ITEM が持っている:
          //   #157540 = ( … MAPPED_ITEM(#157490, #157530) … )
          //   #157490 = SYMBOL_REPRESENTATION_MAP(#157470, #157480)      写像元
          //   #157480 = DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_FM_-GLay-0-', (図形…))
          //   #157530 = SYMBOL_TARGET(' ', #157520, 0.005, 0.005)        配置先と倍率
          // 0.005 は縮尺 1/200 のこと。
          //
          // 0.111 まではこの写像を全く見ていなかったため、図形はモデル座標
          // (実データで 0〜90,141mm) のまま、用紙は A3 (420×297mm) として扱われ、
          // 図面全体が用紙のはるか外に置かれていた。解析自体は成功するので
          // ステータスバーには「図形 1,708 / レイヤ 10」と出るのに、
          // サムネイルも主表示も真っ白、という症状になっていた。
          // AP202 モードの P21 は全滅で、フィーチャモードの P21 だけが
          // 正しく出ていたため、これまでの回帰試験では見つからなかった
          // (手持ちの試験ファイルがフィーチャモードばかりだった)。
          //
          // 直し方は、同じ図面の SFC (フィーチャモード) 版と同じ形にすること。
          // 写像に属する図形をブロックへ入れ、倍率付きの CadInsert で用紙に貼る。
          // 描画時の座標変換は既存の実績あるコードがそのまま効く。
          // =============================================================================================
          {
            // 【性能改善 0.120】以前は MAPPED_ITEM 1 件ごとに entities 全体を
            // 走査して inBlock/rest へ振り分け、そのたびに entities を作り直して
            // いたため、写像の数だけ配列全体を舐める O(要素数×写像数) になって
            // いた。写像→対象インスタンス id の対応を先に 1 回で集約してから、
            // entities は 1 回だけ走査する形に変える。
            // (同じインスタンス id が複数の写像の itemRefs に載っている場合、
            //  従来コードは「先に処理した写像が先取りする」動きだったので、
            //  対応表への登録も先勝ちにして挙動を合わせる。)
            let mapSeq = 0;
            const mapInfos = [];
            const refToMapInfo = new Map();
            for (const meta of complexMeta.values()) {
              if (!meta || !meta.mappedItem) continue;
              const srm = symbolRepMaps.get(meta.mappedItem[0]);
              const tgtRef = meta.mappedItem[1];
              if (!srm) continue;
              const itemRefs = subfigReps.get(srm.repRef);
              if (!itemRefs || itemRefs.length === 0) continue;
              const tScale = symbolTargetScales.get(tgtRef);
              if (!tScale) continue;
              const sx = tScale[0],
                sy = tScale[1];
              if (!isFinite(sx) || !isFinite(sy) || sx === 0 || sy === 0) continue;
              const tAxisRef = symbolTargets.has(tgtRef) ? symbolTargets.get(tgtRef)[0] : -1;
              const tAxis = axisDetails.get(tAxisRef);
              const mAxis = axisDetails.get(srm.originRef);
              const tPt = tAxis ? tAxis.center : (points.get(tAxisRef) || new Point2D(0, 0));
              const mPt = mAxis ? mAxis.center : (points.get(srm.originRef) || new Point2D(0, 0));
              const rotDeg = (tAxis ? tAxis.angleDeg : 0) - (mAxis ? mAxis.angleDeg : 0);
              const blockName = '*SXF_MAP' + (++mapSeq);
              const info = { blockName, mPt, tPt, sx, sy, rotDeg, inBlock: [] };
              mapInfos.push(info);
              for (const ref of itemRefs) if (!refToMapInfo.has(ref)) refToMapInfo.set(ref, info);
            }
            if (mapInfos.length) {
              const rest = [];
              for (const e of entities) {
                const iid = entityToInstanceId.get(e);
                const info = iid !== undefined ? refToMapInfo.get(iid) : undefined;
                if (info) info.inBlock.push(e);
                else rest.push(e);
              }
              entities.length = 0;
              for (const x of rest) entities.push(x);   // 【修正 0.185】引数に広げない (大きな図面で失敗した)
              for (const info of mapInfos) {
                if (info.inBlock.length === 0) continue;
                // 写像元の原点をブロックの基準点にすると、CadInsert 側の座標変換
                // (基準点を引いて倍率と回転をかけ、配置点へ足す) が
                // STEP の写像の定義とそのまま一致する。
                blocks[info.blockName] = new CadBlock(info.blockName, new Point2D(info.mPt.x, info.mPt.y), info.inBlock);
                entities.push(new CadInsert(info.blockName, new Point2D(info.tPt.x, info.tPt.y), info.sx, info.sy, info.rotDeg,
                  EntityProperties.of("0", "#ffffff", "CONTINUOUS", 0.25)));
              }
            }
          }
          DocumentPostProcessor.fillDimensionBlockText(entities, blocks);
          const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities, blocks);
          const expanded = [...entities];
          DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
          DocumentPostProcessor.deduplicateDimensionTexts(expanded);
          const paperLayouts = [];
          if (sheetWidth > 0 && sheetHeight > 0) {
            const fb = new Bounds2D(0, 0, sheetWidth, sheetHeight);
            paperLayouts.push(new PaperLayout([], fb, fb, [], sheetWidth, sheetHeight, 0));
          }
          return new CadDocument(headerVars, layers, blocks, expanded, paperLayouts, SxfConstants.buildLineTypeMap());
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Parse AP202 instances, handling complex multi-type entities.
         * Complex entities: #id=(\nTYPE1()\nTYPE2()\n...\nSTYLED_ITEM(params)\n);
         * Also populates complexMeta with type tags and DRAUGHTING_CALLOUT refs for complex entities.
         */
        static parseAp202Instances(dataSection, instances, complexMeta) {
          let pos = 0;
          while (pos < dataSection.length) {
            while (pos < dataSection.length && /\s/.test(dataSection[pos])) pos++;
            if (pos >= dataSection.length || dataSection.startsWith("ENDSEC", pos)) break;
            if (dataSection.startsWith("/*", pos)) {
              // 【バグ修正 0.131】閉じていないコメントで無限ループしていた。
              // 以前は indexOf("*/") の戻り値に 2 を足していたため、'*/' が
              // 見つからないと -1 + 2 = 1、つまり pos がデータ部の先頭付近まで
              // 巻き戻っていた。そこから 1 文字ずつ前進走査して同じ '/*' に
              // 戻り、また 1 へ落ちる、を延々繰り返す。
              // ワーカーのタイムアウト(主表示 30 秒・サムネイル 8 秒)で最後は
              // 打ち切られるが、その間 CPU を 1 コア占有したうえ、利用者には
              // 「複雑すぎるか破損しています」という実態とずれた説明が出る。
              // 閉じていない以上そこから先は全てコメントの中なので、読むものは
              // 残っていない。ここで打ち切る (フィーチャモード側の
              // P21Reader.parseInstances は元から同じ扱いになっている)。
              const commentEnd = dataSection.indexOf("*/", pos + 2);
              if (commentEnd < 0) break;
              pos = commentEnd + 2;
              continue;
            }
            if (dataSection[pos] !== '#') {
              pos++;
              continue;
            }
            const eqIdx = dataSection.indexOf('=', pos);
            if (eqIdx < 0) break;
            const id = parseInt(dataSection.substring(pos + 1, eqIdx).trim());
            let afterEq = eqIdx + 1;
            while (afterEq < dataSection.length && /\s/.test(dataSection[afterEq])) afterEq++;
            if (dataSection[afterEq] === '(') {
              const closeParen = P21Reader.findMatchingParen(dataSection, afterEq);
              if (closeParen < 0) break;
              const body = dataSection.substring(afterEq + 1, closeParen).trim();
              const types = new Set(),
                calloutRefs = [];
              let scanPos = 0;
              while (scanPos < body.length) {
                let nameStart = scanPos;
                while (nameStart < body.length && !/[A-Za-z_]/.test(body[nameStart])) nameStart++;
                if (nameStart >= body.length) break;
                let nameEnd = nameStart;
                while (nameEnd < body.length && /[A-Za-z0-9_]/.test(body[nameEnd])) nameEnd++;
                const typeName = body.substring(nameStart, nameEnd);
                let parenStart = nameEnd;
                while (parenStart < body.length && /\s/.test(body[parenStart])) parenStart++;
                if (parenStart < body.length && body[parenStart] === '(') {
                  types.add(typeName);
                  if (typeName === "DRAUGHTING_CALLOUT") {
                    const pe = P21Reader.findMatchingParen(body, parenStart);
                    if (pe >= 0) calloutRefs.push(...this.parseRefList(body.substring(parenStart + 1, pe)));
                  }
                  const pe = P21Reader.findMatchingParen(body, parenStart);
                  scanPos = pe >= 0 ? pe + 1 : body.length;
                } else {
                  scanPos = nameEnd;
                }
              }
              // 【追加 0.112】MAPPED_ITEM(写像, 配置先) の引数を拾っておく。
              // SXF の AP202 モードでは、図面全体がこの複合インスタンスで
              // 包まれており、ここに縮尺と配置位置が入っている。
              // 0.111 まで、複合インスタンスは STYLED_ITEM を含むものしか
              // instances に登録しておらず、MAPPED_ITEM だけのものは
              // types に名前が残るだけで引数が捨てられていた。
              let mappedItem = null;
              const mapIdx = body.indexOf("MAPPED_ITEM");
              if (mapIdx >= 0) {
                const mpS = body.indexOf('(', mapIdx),
                  mpE = P21Reader.findMatchingParen(body, mpS);
                if (mpS >= 0 && mpE >= 0) {
                  const mp = P21Reader.parseParamList(body.substring(mpS + 1, mpE));
                  if (mp.length >= 2) mappedItem = [this.parseRef(mp[0]), this.parseRef(mp[1])];
                }
              }
              if (types.size > 0) complexMeta.set(id, {
                types,
                calloutRefs,
                mappedItem
              });
              const styledIdx = body.indexOf("STYLED_ITEM");
              if (styledIdx >= 0) {
                const pStart = body.indexOf('(', styledIdx),
                  pEnd = P21Reader.findMatchingParen(body, pStart);
                if (pStart >= 0 && pEnd >= 0) instances.set(id, {
                  id,
                  name: "STYLED_ITEM",
                  params: P21Reader.parseParamList(body.substring(pStart + 1, pEnd))
                });
              }
              const nextSemi = dataSection.indexOf(';', closeParen);
              if (nextSemi < 0) break;
              pos = nextSemi + 1;
            } else {
              // 【修正 0.209】引用符の中の ; では切らない ('A;B' のような文字で、その後ろの #nn を別の実体と読み違えていた)
              let semi = afterEq, inQ = false;
              while (semi < dataSection.length) {
                const ch = dataSection[semi];
                if (ch === "'") inQ = !inQ;
                else if (ch === ';' && !inQ) break;
                semi++;
              }
              const line = dataSection.substring(afterEq, semi).trim();
              pos = semi + 1;
              const pStart = line.indexOf('('),
                pEnd = line.lastIndexOf(')');
              if (pStart >= 0 && pEnd > pStart) {
                instances.set(id, {
                  id,
                  name: line.substring(0, pStart).trim(),
                  params: P21Reader.parseParamList(line.substring(pStart + 1, pEnd))
                });
              }
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        static parseRef(s) {
          s = s.trim();
          if (s === "$" || s === "*") return -1;
          if (s.startsWith("#")) return parseInt(s.substring(1));
          if (s.startsWith("(")) {
            const r = this.parseRefList(s);
            return r.length > 0 ? r[0] : -1;
          }
          return parseInt(s) || -1;
        }
        // -------------------------------------------------------------------------------------------------
        static parseRefList(s) {
          s = s.trim();
          if (s.startsWith("(")) s = s.slice(1, -1);
          return s.split(",").map(p => parseInt(p.trim().replace(/^#/, ''))).filter(p => !isNaN(p));
        }
        // -------------------------------------------------------------------------------------------------
        static resolveCartesianPoint(ps) {
          if (ps.length < 2) return null;
          const pts = ps[1].replace(/[()]/g, '').split(',');
          return pts.length >= 2 ? new Point2D(parseFloat(pts[0]), parseFloat(pts[1])) : null;
        }
        // -------------------------------------------------------------------------------------------------
        static resolveDirectionXY(ps) {
          return this.resolveCartesianPoint(ps);
        }
        // -------------------------------------------------------------------------------------------------
        static extractRefFromTrim(s) {
          const r = s.replace(/[()]/g, '').trim();
          return r.startsWith('#') ? parseInt(r.substring(1)) : -1;
        }
        // -------------------------------------------------------------------------------------------------
        static extractParamValue(s) {
          const m = s.match(/PARAMETER_VALUE\s*\(([^)]+)\)/i);
          return m ? parseFloat(m[1]) : NaN;
        }
        // -------------------------------------------------------------------------------------------------
        static mapCurveFontToLineType(f) {
          const l = (f || "").toLowerCase();
          return l === "chain" ? "CENTER" : l === "chain double dash" ? "PHANTOM" : l === "dashed" ? "DASHED" : l === "dotted" ? "DOT" : "CONTINUOUS";
        }
        // -------------------------------------------------------------------------------------------------
        // 【変更 0.112】idMap を受け取れるようにした。
        // この関数は要素を「作り直して差し替える」ので、呼んだあとは
        // 元のオブジェクトを鍵にした対応表が全部引けなくなる。
        // 0.111 まではそれで実害が無かったが、0.112 で入れた
        // 「どの要素がどの部分図に属するか」の照合が、レイヤ割り当ての
        // あとに走るため、差し替え後のオブジェクトで引けず 1 件も
        // 一致しなかった (実測 inBlock 0 / 1740)。
        // 差し替えたら対応表も付け替える。
        static replaceEntityProps(entities, old, newProps, idMap, entityIndex) {
          // 【性能改善 0.120】entityIndex (entity→index の Map) を渡された場合は
          // それで引く。渡されなければ従来どおり indexOf にフォールバックする。
          const idx = entityIndex ? entityIndex.get(old) : entities.indexOf(old);
          if (idx === undefined || idx < 0) return;
          if (old instanceof CadLine) entities[idx] = new CadLine(old.startPt, old.endPt, newProps);
          else if (old instanceof CadArc) entities[idx] = new CadArc(old.centerPt, old.r, old.sa, old.ea, newProps, old.isCw);
          else if (old instanceof CadCircle) entities[idx] = new CadCircle(old.centerPt, old.r, newProps);
          else if (old instanceof CadPolyline) entities[idx] = new CadPolyline(old.verticesArr, old.closedFlag, newProps);
          // 【修正 0.117】縦書きフラグと文字列長を引き継ぐ。
          // ここは要素を作り直す関数なので、渡し忘れた属性は黙って消える。
          // 0.117 で AP202 の縦書きを読めるようにしたが、レイヤ割り当てで
          // この関数を通った時点で isVert が落ち、文字高だけ正しいのに
          // 縦書きが横へ流れる状態になっていた (実測 縦書き 3 件 → 0 件)。
          else if (old instanceof CadText) {
            const nt = new CadText(old.pos, old.h, old.txt, old.rot, old.wf, old.style, old.ha, old.va, old.alignPt, !!old.isVert, newProps);
            if (isFinite(old.fitW) && old.fitW > 0) nt.fitW = old.fitW;
            if (isFinite(old.fitSp) && old.fitSp !== 0) nt.fitSp = old.fitSp;
            entities[idx] = nt;
          }
          // 【追加 0.185】塗りつぶし (CadHatch) にもレイヤーを付ける。0.184 は作り直す種類に無く、
          // 塗りつぶしだけがいつもレイヤー "0" のままで、レイヤーを隠しても消えなかった。
          else if (old instanceof CadHatch) {
            const nh = Object.assign(Object.create(Object.getPrototypeOf(old)), old);
            nh._props = newProps;
            entities[idx] = nh;
          }
          if (entities[idx] !== old && entityIndex) {
            entityIndex.delete(old);
            entityIndex.set(entities[idx], idx);
          }
          if (idMap && entities[idx] !== old && idMap.has(old)) {
            idMap.set(entities[idx], idMap.get(old));
            idMap.delete(old);
          }
        }
        // -------------------------------------------------------------------------------------------------
        static resolveAp202Geometry(geomRef, props, trimmedCurves, polylineGeoms, compositeCurves, compositeSegments, circleGeoms, textGeoms, points, arrowGeoms, fillAreaBoundaries, sheetWidthMm) {
          const tc = trimmedCurves.get(geomRef);
          if (tc) {
            if (tc.length === 2) return new CadLine(tc[0], tc[1], props);
            if (tc.length === 5) return new CadArc(new Point2D(tc[0], tc[1]), tc[2], tc[3], tc[4], props);
          }
          if (circleGeoms.has(geomRef)) return new CadCircle(circleGeoms.get(geomRef).center, circleGeoms.get(geomRef).radius, props);
          if (polylineGeoms.has(geomRef)) return new CadPolyline(polylineGeoms.get(geomRef).map(p => new CadPolyline.Vertex(p)), false, props);
          if (compositeCurves.has(geomRef)) {
            const allPts = [];
            for (const segRef of compositeCurves.get(geomRef)) {
              const basisRef = compositeSegments.get(segRef);
              if (polylineGeoms.has(basisRef)) {
                const sPts = polylineGeoms.get(basisRef);
                if (allPts.length === 0) allPts.push(...sPts);
                else allPts.push(...sPts.slice(1));
              } else if (trimmedCurves.has(basisRef) && trimmedCurves.get(basisRef).length === 2) {
                const tPts = trimmedCurves.get(basisRef);
                if (allPts.length === 0) allPts.push(tPts[0], tPts[1]);
                else allPts.push(tPts[1]);
              }
            }
            if (allPts.length >= 2) return new CadPolyline(allPts.map(p => new CadPolyline.Vertex(p)), false, props);
          }
          if (arrowGeoms.has(geomRef)) {
            const arrow = arrowGeoms.get(geomRef);
            // =========================================================================================
            // 【重大修正 0.113】記号の種類で描き分ける。
            //
            // 0.112 まで、DEFINED_SYMBOL は種類を見ずに全部「矢印」として
            // 描いていた。ところが手元のサンプル 19 個の AP202 P21 を調べると、
            // DEFINED_SYMBOL は 209 個すべてが
            // PRE_DEFINED_POINT_MARKER_SYMBOL('dot') = 点マーカーであり、
            // 本物の端末記号 (PRE_DEFINED_TERMINATOR_SYMBOL) は 1 つも無かった。
            // つまり、これまで描かれていた矢印はすべて誤りだった。
            // 0.112 で P21 が表示されるようになった結果、それが
            // 「寸法線に付いた大きな矢羽根」として見えるようになった。
            // 同じ図面の SFC 版にはこの記号が一切描かれない。
            // =========================================================================================
            if (arrow.kind !== "terminator") {
              // 点マーカー。実寸で描く (倍率がそのまま大きさ)。
              // 1/100 の図面では用紙上 0.01mm 相当となり、SFC 版と同じく
              // 実質見えない。1:1 の図面なら見える大きさで出る。
              const r = Math.abs(arrow.scaleX) * 0.5;
              if (!(r > 0)) return null;
              const pts = [];
              for (let i = 0; i < 8; i++) {
                const a = 2 * Math.PI * i / 8;
                pts.push(new CadPolyline.Vertex(new Point2D(arrow.tip.x + r * Math.cos(a), arrow.tip.y + r * Math.sin(a))));
              }
              return new CadPolyline(pts, true, props);
            }
            // 端末記号 (矢印)。大きさは SYMBOL_TARGET の倍率そのもの。
            // 0.112 まではここで「モデル座標の広がり ÷ 用紙幅」を掛けていたが、
            // それは MAPPED_ITEM の写像を適用していなかった時代の帳尻合わせで、
            // 0.112 で写像を正しく適用した今は二重補正になる。
            const arrowLen = Math.abs(arrow.scaleX);
            const cos = Math.cos(15 * Math.PI / 180),
              sin = Math.sin(15 * Math.PI / 180);
            const tip = arrow.tip,
              dx = arrow.direction.x,
              dy = arrow.direction.y;
            const lw = new Point2D(tip.x - (cos * dx - sin * dy) * arrowLen, tip.y - (cos * dy + sin * dx) * arrowLen);
            const rw = new Point2D(tip.x - (cos * dx + sin * dy) * arrowLen, tip.y - (cos * dy - sin * dx) * arrowLen);
            return new CadPolyline([new CadPolyline.Vertex(lw), new CadPolyline.Vertex(tip), new CadPolyline.Vertex(rw)], false, props);
          }
          if (fillAreaBoundaries.has(geomRef)) {
            const bounds = [];
            for (const bRef of fillAreaBoundaries.get(geomRef)) {
              if (polylineGeoms.has(bRef)) bounds.push([...polylineGeoms.get(bRef)]);
              else if (circleGeoms.has(bRef)) {
                const cg = circleGeoms.get(bRef),
                  pts = [];
                for (let i = 0; i <= 36; i++) pts.push(new Point2D(cg.center.x + cg.radius * Math.cos(2 * Math.PI * i / 36), cg.center.y + cg.radius * Math.sin(2 * Math.PI * i / 36)));
                bounds.push(pts);
              } else if (compositeCurves.has(bRef)) {
                const allPts2 = [];
                for (const segRef of compositeCurves.get(bRef)) {
                  const basisRef = compositeSegments.get(segRef);
                  if (polylineGeoms.has(basisRef)) {
                    const sPts = polylineGeoms.get(basisRef);
                    if (allPts2.length === 0) allPts2.push(...sPts);
                    else allPts2.push(...sPts.slice(1));
                  } else if (trimmedCurves.has(basisRef) && trimmedCurves.get(basisRef).length === 2) {
                    const tPts = trimmedCurves.get(basisRef);
                    if (allPts2.length === 0) allPts2.push(tPts[0], tPts[1]);
                    else allPts2.push(tPts[1]);
                  }
                }
                if (allPts2.length >= 3) bounds.push(allPts2);
              }
            }
            if (bounds.length > 0) return new CadHatch(bounds, 0, "", 0, 1.0, props);
          }
          return null;
        }
      }
      // =================================================================================================
      // =================================================================================================
      /**
       * SXF のハッチング(塗りつぶし)フィーチャー専用パーサー。
       *
       * 【v0.90】旧 P21FeatureParser を廃止した。0.89 までは SFC 用の SxfFeatureParser と
       * P21 用の P21FeatureParser という 2 つのフィーチャーパーサーが並存し、対応フィーチャーや
       * レイヤ名解決の挙動が形式ごとに食い違う原因になっていた。0.89 で SxfFeatureParser に
       * 一本化した際、互換のため旧実装を convertLegacy として残していたが、どこからも
       * 呼ばれていないため削除する。ハッチ処理(境界解決に entityMap を必要とするため
       * 他と実装形が異なる)だけをこのクラスに残す。
       */
      class SxfHatchParser { // mathacad/reader/sxf/SxfFeatureParser.java (parseHatchFeature 相当)
        static parseHatchFeature(f, entityMap, layerNames, userColors) {
          const n = f.name.toLowerCase(),
            ps = f.params;
          if (n === "fill_area_style_colour_feature" && ps.length >= 4) {
            const boundaries = this.extractBoundaries(ps, 2, entityMap);
            if (boundaries.length) return new CadHatch(boundaries, 0, "", 0, 1.0, SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), 1, 1, layerNames, userColors));
          } else if (n === "externally_defined_hatch_feature" && ps.length >= 6) {
            const boundaries = this.extractBoundaries(ps, 5, entityMap);
            if (boundaries.length) {
              const pattern = P21Reader.unquote(ps[4]);
              const angle = SxfHatchParser.resolvePredefHatchAngle(pattern);
              return new CadHatch(boundaries, CadHatch.HatchType.PREDEFINED, pattern, angle, 5.0, SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), parseInt(ps[2]), parseInt(ps[3]), layerNames, userColors));
            }
          } else if (n === "fill_area_style_hatching_feature" && ps.length >= 8) {
            const boundaries = this.extractBoundaries(ps, 6, entityMap);
            if (boundaries.length) return new CadHatch(boundaries, CadHatch.HatchType.LINE_PATTERN, "", parseFloat(ps[4]) * 180 / Math.PI, parseFloat(ps[5]), SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), parseInt(ps[2]), parseInt(ps[3]), layerNames, userColors));
          }
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/reader/sxf/SxfFeatureParser.java の resolvePredefHatchAngle() と厳密に一致させる。
        // 以前はincludes()の連鎖で近似しており、style_3/style_6は暗黙に0となっていたのは合っていたが、
        // 未知のパターン名に対するdefaultが0になっていた(mathacadは45)。
        static resolvePredefHatchAngle(patternName) {
          switch ((patternName || '').toLowerCase()) {
            case 'sxf_hatch_style_1':
              return 45;
            case 'sxf_hatch_style_2':
              return 135;
            case 'sxf_hatch_style_3':
              return 0;
            case 'sxf_hatch_style_4':
              return 90;
            case 'sxf_hatch_style_5':
              return 45;
            case 'sxf_hatch_style_6':
              return 0;
            case 'sxf_hatch_style_7':
              return 30;
            case 'sxf_hatch_style_8':
              return 60;
            default:
              return 45;
          }
        }
        // -------------------------------------------------------------------------------------------------
        static extractBoundaries(ps, startIdx, entityMap) {
          const boundaries = [];
          if (startIdx >= ps.length) return boundaries;
          const count = parseInt(ps[startIdx]),
            refIdx = startIdx + 1;
          const getPts = (e) => {
            if (!e) return [];
            if (e instanceof CadPolyline) return e.verticesArr.map(v => v.point);
            if (e instanceof CadLine) return [e.startPt, e.endPt];
            if (e instanceof CadCircle) {
              const pts = [];
              for (let i = 0; i <= 32; i++) pts.push(new Point2D(e.centerPt.x + e.r * Math.cos(2 * Math.PI * i / 32), e.centerPt.y + e.r * Math.sin(2 * Math.PI * i / 32)));
              return pts;
            }
            return [];
          };
          if (refIdx < ps.length && ps[refIdx].startsWith("(")) {
            for (const ref of P21Ap202Parser.parseRefList(ps[refIdx])) {
              const pts = getPts(entityMap.get(ref));
              if (pts.length) boundaries.push(pts);
            }
          } else {
            for (let i = 0; i < count && refIdx + i < ps.length; i++) {
              const pts = getPts(entityMap.get(parseInt(ps[refIdx + i])));
              if (pts.length) boundaries.push(pts);
            }
          }
          return boundaries;
        }
      }
      // =================================================================================================
      /**
       * Reads DXF ASCII files and produces a CadDocument.
       * Supports Japanese encodings (Shift_JIS, EUC-JP) via $DWGCODEPAGE detection.
       */
      class DxfReader { // mathacad/rwader/dxf/DxfReader.java
        // -------------------------------------------------------------------------------------------------
        // 【修正】引数を buffer に変更し、最初の2行を書き換え
        static async parse(buffer, providedFileName = null) {
          const fileName = providedFileName || "unknown.dxf";
          const u8 = new Uint8Array(buffer);
          const sentinel = "AutoCAD Binary DXF\r\n\x1A\x00";
          let isBinary = true;
          if (u8.length < 22) isBinary = false;
          else {
            for (let i = 0; i < 22; i++) {
              if (u8[i] !== sentinel.charCodeAt(i)) {
                isBinary = false;
                break;
              }
            }
          }
          let codes = [];
          if (isBinary) {
            let encoding = 'windows-1252';
            try {
              const testCodes = this.tokenizeBinary(buffer, encoding);
              for (let i = 0; i < testCodes.length - 1; i++) {
                if (testCodes[i].code === 9 && testCodes[i].value.trim() === "$DWGCODEPAGE") {
                  encoding = DwgHelpers.dxfCharset(testCodes[i + 1].value);   // 【修正 0.209】
                  break;
                }
                if (testCodes[i].code === 0 && testCodes[i].value.trim() === "ENDSEC") break;
              }
            } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
            codes = this.tokenizeBinary(buffer, encoding);
          } else {
            let text = new TextDecoder('utf-8').decode(buffer);
            // 【追加 0.106】バイト列として正しい UTF-8 かどうかを先に確かめる。
            // 多バイト文字を含む列がたまたま正しい UTF-8 になることはまず無いので、
            // 成功したら UTF-8 とみなしてよい。
            let isValidUtf8 = false;
            try {
              new TextDecoder('utf-8', { fatal: true }).decode(buffer);
              isValidUtf8 = true;
            } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
            let encoding = null;
            const lines = text.split(/\r?\n/);
            for (let i = 0; i < lines.length - 3; i++) {
              if (lines[i].trim() === '9' && lines[i + 1].trim().toUpperCase() === '$DWGCODEPAGE') {
                if (lines[i + 2].trim() === '3') {
                  const cp = lines[i + 3].trim().toUpperCase().replace('ANSI_', '');
                  // 【修正 0.106】getCharset() は DWG の数値コードページ用で、
                  // DXF が書く 'ASCII' 'UTF8' のような名前は表に無く、既定の
                  // windows-1252 に落ちていた。実データ entities.dxf は
                  // $DWGCODEPAGE=ASCII だが中身は UTF-8 で、直径記号 ⌀ が
                  // "âŒ€" に化けていた。名前で分かるものは名前で判定し、
                  // ASCII 宣言でも中身が UTF-8 として正しければ UTF-8 を使う。
                  if (cp === 'UTF8' || cp === 'UTF-8') encoding = 'utf-8';
                  else if (cp === 'ASCII' || cp === 'X3.4-1968' || cp === 'US-ASCII') encoding = isValidUtf8 ? 'utf-8' : 'windows-1252';
                  // 【修正 0.209】DXF の数字は Windows のコードページ (ANSI_932 = Shift_JIS)。0.208 は DWG の番号の表
                  // (22 = Shift_JIS など) で引いていたので、ANSI_932 の日本語がすべて windows-1252 として化けていた。
                  else if (/^\d+$/.test(cp)) encoding = DwgHelpers.dxfCharset(cp);
                  else if (cp === '932' || cp === 'SJIS' || cp === 'SHIFT_JIS') encoding = 'shift-jis';
                  else encoding = DwgHelpers.getCharset(cp);
                  break;
                }
              }
            }
            // コードページの指定が windows-1252 相当でも、中身が UTF-8 として
            // 妥当で非 ASCII を含むなら UTF-8 を優先する。
            if (isValidUtf8 && /[^\x00-\x7F]/.test(text) &&
              (encoding === 'windows-1252' || encoding === null)) encoding = 'utf-8';
            if (!encoding) {
              try {
                const sjisText = new TextDecoder('shift-jis', {
                  fatal: false
                }).decode(buffer);
                if (/[\ufffd]/.test(text) && !/[\ufffd]/.test(sjisText)) encoding = 'shift-jis';
              } catch (e) { ParseWarn.skip("DxfReader.parse", e); }
            }
            if (encoding) text = new TextDecoder(encoding).decode(buffer);
            const dxfLines = text.split(/\r?\n/);
            for (let i = 0; i < dxfLines.length; i += 2) {
              const codeStr = dxfLines[i].trim();
              if (!codeStr) continue;
              const code = parseInt(codeStr);
              const value = dxfLines[i + 1] !== undefined ? dxfLines[i + 1].trim() : '';
              codes.push({
                code,
                value
              });
              if (code === 0 && value.toUpperCase() === "EOF") break;
            }
          }
          const sections = this.splitSections(codes);
          const header = this.parseHeader(sections['HEADER'] || []);
          const tables = sections['TABLES'] || [];
          const layers = this.parseLayers(tables);
          const lineTypes = this.parseLineTypes(tables);
          const blocks = this.parseBlocks(sections['BLOCKS'] || []);
          const entResult = this.parseEntitiesSplit(sections['ENTITIES'] || []);
          const modelEntities = entResult.modelEntities;
          const blockViewports = this.parsePaperSpaceViewports(sections['BLOCKS'] || []);
          DocumentPostProcessor.fillDimensionBlockText(modelEntities, blocks);
          const referenced = DocumentPostProcessor.collectReferencedBlockNames(modelEntities, blocks);
          const expanded = [...modelEntities];
          DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
          DocumentPostProcessor.deduplicateDimensionTexts(expanded);
          const blockRecordHandles = this.parseBlockRecordHandles(tables);
          const layoutPaperSizes = this.parseLayoutPaperSizes(sections['OBJECTS'] || [], blockRecordHandles);
          let paperLayouts = this.buildPaperSpaceLayouts(blocks, blockViewports, entResult.paperEntities, entResult.paperViewports, layoutPaperSizes);
          if (paperLayouts.length === 0) {
            const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
            if (fallback) paperLayouts.push(fallback);
          }
          return new CadDocument(header, layers, blocks, expanded, paperLayouts, lineTypes);
        }
        // -------------------------------------------------------------------------------------------------
        static tokenizeBinary(buffer, encoding) {
          const view = new DataView(buffer);
          const decoder = new TextDecoder(encoding);
          const codes = [];
          let offset = 22; // skip sentinel
          while (offset < view.byteLength) {
            if (offset + 2 > view.byteLength) break;
            const code = view.getUint16(offset, true);
            offset += 2;
            let valStr = "";
            if ((code >= 10 && code <= 59) || (code >= 110 && code <= 149) || (code >= 210 && code <= 239) || (code >= 460 && code <= 469) || (code >= 1010 && code <= 1059)) {
              if (offset + 8 > view.byteLength) break;
              valStr = String(view.getFloat64(offset, true));
              offset += 8;
            } else if ((code >= 60 && code <= 79) || (code >= 170 && code <= 179) || (code >= 270 && code <= 289) || (code >= 370 && code <= 389) || (code >= 400 && code <= 409) || (code >= 1060 && code <= 1070)) {
              if (offset + 2 > view.byteLength) break;
              valStr = String(view.getInt16(offset, true));
              offset += 2;
            } else if ((code >= 80 && code <= 99) || (code >= 420 && code <= 429) || (code >= 440 && code <= 459) || code === 1071) {
              if (offset + 4 > view.byteLength) break;
              valStr = String(view.getInt32(offset, true));
              offset += 4;
            } else if (code >= 160 && code <= 169) {
              if (offset + 8 > view.byteLength) break;
              valStr = String(view.getBigInt64(offset, true));
              offset += 8;
            } else if (code >= 290 && code <= 299) {
              if (offset + 1 > view.byteLength) break;
              valStr = String(view.getInt8(offset));
              offset += 1;
            } else if (code >= 310 && code <= 319) {
              if (offset + 1 > view.byteLength) break;
              let len = view.getUint8(offset);
              offset++;
              if (offset + len > view.byteLength) len = view.byteLength - offset;
              for (let i = 0; i < len; i++) valStr += view.getUint8(offset + i).toString(16).padStart(2, '0');
              offset += len;
            } else {
              let end = offset;
              while (end < view.byteLength && view.getUint8(end) !== 0) end++;
              valStr = decoder.decode(new Uint8Array(buffer, offset, end - offset));
              offset = end + 1;
            }
            codes.push({
              code,
              value: valStr
            });
            if (code === 0 && valStr.trim().toUpperCase() === "EOF") break;
          }
          return codes;
        }
        // -------------------------------------------------------------------------------------------------
        static splitSections(codes) {
          const sections = {};
          let currentSection = null,
            expectingName = false,
            sectionCodes = [];
          for (const gc of codes) {
            if (gc.code === 0 && gc.value.trim() === "SECTION") {
              expectingName = true;
              currentSection = null;
              sectionCodes = [];
            } else if (gc.code === 2 && expectingName) {
              currentSection = gc.value.trim();
              expectingName = false;
              sectionCodes = [];
            } else if (gc.code === 0 && gc.value.trim() === "ENDSEC") {
              if (currentSection) sections[currentSection] = sectionCodes;
              currentSection = null;
              expectingName = false;
            } else if (currentSection) {
              sectionCodes.push(gc);
            }
          }
          return sections;
        }
        // -------------------------------------------------------------------------------------------------
        static parseHeader(codes) {
          const vars = {};
          let currentVar = null;
          for (const gc of codes) {
            if (gc.code === 9) currentVar = gc.value.trim();
            else if (currentVar) vars[currentVar] = gc.value.trim();
          }
          return new CadHeader(vars);
        }
        // -------------------------------------------------------------------------------------------------
        static parseLayers(codes) {
          const layers = {
            "0": CadLayer.defaultLayer()
          };
          // 【修正 v0.89】TABLE直後の「2 LAYER」(テーブル名)をレイヤ名として拾ってしまい、
          // どの図面にも "LAYER" という実在しないレイヤが1件必ず生成されていた。
          // LTYPEテーブル側と同じ inEntry 方式にして、最初の「0 LAYER」以降のみを
          // レイヤ定義として扱う。
          let inTable = false,
            inEntry = false,
            name = null,
            color = 7,
            visible = true,
            plot = true,
            lt = "",
            lw = -1,
            frozen = false;   // 【追加 0.209】凍結した画層 (70 の 1 ビット目) は描かない (DWG と同じ)
          // 【修正 0.209】370 は 1/100 mm (DWG の番号ではない)。0.208 は DWG の表で引いていたので 0.13 mm が 0.6 mm になっていた
          for (let i = 0; i < codes.length; i++) {
            const gc = codes[i];
            if (gc.code === 0 && gc.value.trim() === "TABLE") {
              if (i + 1 < codes.length && codes[i + 1].value.trim() === "LAYER") inTable = true;
            } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
              if (inTable && inEntry && name) layers[name] = new CadLayer(name, CadColor.byIndex(Math.abs(color)), visible && !frozen, plot && name.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
              inTable = false;
              inEntry = false;
              name = null;
            } else if (inTable) {
              if (gc.code === 0 && gc.value.trim() === "LAYER") {
                if (inEntry && name) layers[name] = new CadLayer(name, CadColor.byIndex(Math.abs(color)), visible && !frozen, plot && name.toUpperCase() !== "DEFPOINTS", lt, lw >= 0 ? lw / 100 : DwgHelpers.dwgLineWeightToMm(lw));
                inEntry = true;
                name = null;
                color = 7;
                visible = true;
                plot = true;
                lt = "";
                lw = -1;
                frozen = false;
              } else if (inEntry) {
                if (gc.code === 2) name = gc.value.trim();
                else if (gc.code === 70) frozen = (parseInt(gc.value) & 1) === 1;
                else if (gc.code === 6) lt = gc.value.trim();
                else if (gc.code === 62) {
                  color = parseInt(gc.value);
                  visible = color >= 0;
                } else if (gc.code === 290) plot = parseInt(gc.value) !== 0;
                else if (gc.code === 370) lw = parseInt(gc.value);
              }
            }
          }
          return layers;
        }
        // -------------------------------------------------------------------------------------------------
        static parseLineTypes(codes) {
          const ltypes = {};
          let inTable = false,
            inEntry = false,
            name = null,
            dashes = [];
          for (let i = 0; i < codes.length; i++) {
            const gc = codes[i];
            if (gc.code === 0 && gc.value.trim() === "TABLE") {
              if (i + 1 < codes.length && codes[i + 1].value.trim() === "LTYPE") inTable = true;
            } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
              if (inTable && inEntry && name && dashes.length > 0) ltypes[name] = dashes;
              inTable = false;
              inEntry = false;
            } else if (inTable) {
              if (gc.code === 0 && gc.value.trim() === "LTYPE") {
                if (inEntry && name && dashes.length > 0) ltypes[name] = dashes;
                inEntry = true;
                name = null;
                dashes = [];
              } else if (inEntry) {
                if (gc.code === 2) name = gc.value.trim();
                else if (gc.code === 49) dashes.push(parseFloat(gc.value));
              }
            }
          }
          return ltypes;
        }
        // -------------------------------------------------------------------------------------------------
        static parseBlocks(codes) {
          const blocks = {};
          let inHdr = false,
            inEnts = false,
            bName = null,
            bx = 0,
            by = 0,
            ents = [],
            eType = null,
            eCodes = [];
          const flush = () => {
            if (eType) {
              const e = this.handleEntity(eType, eCodes);
              if (e) ents.push(e);
            }
          };
          for (const gc of codes) {
            if (!inHdr && !inEnts) {
              if (gc.code === 0 && gc.value.trim() === "BLOCK") {
                inHdr = true;
                bName = null;
                bx = 0;
                by = 0;
                ents = [];
              }
            } else if (inHdr) {
              if (gc.code === 0) {
                if (gc.value.trim() === "ENDBLK") {
                  if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), ents);
                  inHdr = false;
                } else {
                  inHdr = false;
                  inEnts = true;
                  eType = gc.value.trim();
                  eCodes = [];
                }
              } else {
                if (gc.code === 2) bName = gc.value.trim();
                else if (gc.code === 10) bx = parseFloat(gc.value);
                else if (gc.code === 20) by = parseFloat(gc.value);
              }
            } else if (inEnts) {
              if (gc.code === 0) {
                flush();
                if (gc.value.trim() === "ENDBLK") {
                  if (bName) blocks[bName] = new CadBlock(bName, new Point2D(bx, by), ents);
                  inEnts = false;
                } else {
                  eType = gc.value.trim();
                  eCodes = [];
                }
              } else eCodes.push(gc);
            }
          }
          return blocks;
        }
        // -------------------------------------------------------------------------------------------------
        static parseEntitiesSplit(codes) {
          const modelEntities = [],
            paperEntities = [],
            paperViewports = [];
          let currentType = null,
            currentCodes = [],
            paperSpace = false;
          let inPoly = false,
            polyHdrs = [],
            verts = [],
            vrecs = [],
            polyFlags = 0,
            polyM = 0,
            polyN = 0,
            polyClosed = false,
            polyPS = false;
          let seenVp = false;
          const flush = () => {
            if (!currentType) return;
            if (paperSpace && currentType === "VIEWPORT") {
              const vp = this.parseViewportCodes(currentCodes, seenVp);
              if (vp) paperViewports.push(vp);
              seenVp = true;
            } else {
              const e = this.handleEntity(currentType, currentCodes);
              if (e) {
                if (paperSpace) paperEntities.push(e);
                else modelEntities.push(e);
              }
            }
          };
          for (const gc of codes) {
            if (gc.code === 0) {
              const nt = gc.value.trim();
              if (inPoly) {
                if (nt === "VERTEX") {
                  if (currentType === "VERTEX") {
                    verts.push(this.extractVertex(currentCodes));
                    vrecs.push(this.extractVertexRecord(currentCodes));
                  }
                  currentType = "VERTEX";
                  currentCodes = [];
                } else if (nt === "SEQEND") {
                  if (currentType === "VERTEX") {
                    verts.push(this.extractVertex(currentCodes));
                    vrecs.push(this.extractVertexRecord(currentCodes));
                  }
                  // 【重大バグ修正 0.106】3Dメッシュ(ポリフェイスメッシュ /
                  // 多角形メッシュ)を、ただの折れ線として読んでいた。
                  //
                  // ポリフェイスメッシュ(POLYLINE の 70 に 64 のビット)では、
                  // 続く VERTEX が 2 種類ある。
                  //   70 = 192 … 実際の頂点。10/20/30 に座標が入る
                  //   70 = 128 … 面の定義。71〜74 に頂点番号が入るだけで、
                  //               10/20/30 は 0 のまま
                  // 以前は後者も座標付きの頂点として扱っていたため、原点(0,0)へ
                  // 向かう線が面の数だけ引かれ、図面の一点から放射状に線が
                  // 伸びる状態になっていた(実データ shade.DXF / AutoCAD.DXF /
                  // DRACAD.DXF は 46,124 頂点に対し面定義が 41,811 個ある)。
                  // 面ごとに閉じた輪郭を作るように改めた。
                  const meshOut = this.buildMeshEntities(vrecs, polyFlags, polyM, polyN, this.extractProps(polyHdrs));
                  if (meshOut) {
                    for (const e of meshOut) {
                      if (polyPS) paperEntities.push(e);
                      else modelEntities.push(e);
                    }
                  } else if (verts.length) {
                    const poly = new CadPolyline(verts, polyClosed, this.extractProps(polyHdrs));
                    if (polyPS) paperEntities.push(poly);
                    else modelEntities.push(poly);
                  }
                  inPoly = false;
                  currentType = null;
                  currentCodes = [];
                } else {
                  currentType = nt;
                  currentCodes = [];
                }
                continue;
              }
              if (currentType !== null && currentType !== "POLYLINE") flush();
              if (nt === "POLYLINE") {
                inPoly = true;
                polyHdrs = [];
                verts = [];
                vrecs = [];
                polyFlags = 0;
                polyM = 0;
                polyN = 0;
                polyClosed = false;
                polyPS = false;
                currentType = "POLYLINE";
                currentCodes = [];
                paperSpace = false;
              } else {
                currentType = nt;
                currentCodes = [];
                paperSpace = false;
              }
            } else {
              currentCodes.push(gc);
              if (gc.code === 67 && parseInt(gc.value) === 1) paperSpace = true;
              if (inPoly && currentType === "POLYLINE") {
                polyHdrs.push(gc);
                if (gc.code === 70) {
                  polyFlags = parseInt(gc.value) || 0;
                  polyClosed = (polyFlags & 1) !== 0;
                }
                if (gc.code === 71) polyM = parseInt(gc.value) || 0;
                if (gc.code === 72) polyN = parseInt(gc.value) || 0;
                if (gc.code === 67 && parseInt(gc.value) === 1) polyPS = true;
              }
            }
          }
          if (currentType !== null && !inPoly) flush();
          return {
            modelEntities,
            paperEntities,
            paperViewports
          };
        }
        // -------------------------------------------------------------------------------------------------
        static extractVertex(codes) {
          let x = 0,
            y = 0,
            b = 0;
          for (const gc of codes) {
            if (gc.code === 10) x = parseFloat(gc.value);
            else if (gc.code === 20) y = parseFloat(gc.value);
            else if (gc.code === 42) b = parseFloat(gc.value);
          }
          return new CadPolyline.Vertex(new Point2D(x, y), b);
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.106】VERTEX を「種別つき」で取り出す。
        // メッシュの判定に 70(種別) と 71〜74(面を構成する頂点番号)が要る。
        static extractVertexRecord(codes) {
          let x = 0,
            y = 0,
            b = 0,
            flags = 0;
          const idx = [];
          for (const gc of codes) {
            if (gc.code === 10) x = parseFloat(gc.value);
            else if (gc.code === 20) y = parseFloat(gc.value);
            else if (gc.code === 42) b = parseFloat(gc.value);
            else if (gc.code === 70) flags = parseInt(gc.value) || 0;
            else if (gc.code >= 71 && gc.code <= 74) idx.push(parseInt(gc.value) || 0);
          }
          return { x: x, y: y, b: b, flags: flags, idx: idx };
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.106】3D メッシュ(ポリフェイスメッシュ / 多角形メッシュ)を
        // 面や格子の輪郭に展開する。メッシュでなければ null を返し、
        // 呼び出し側は従来どおり 1 本の折れ線として扱う。
        //   polyFlags bit 6 (64) … ポリフェイスメッシュ
        //   polyFlags bit 4 (16) … M×N の多角形メッシュ (71=M, 72=N)
        static buildMeshEntities(vrecs, polyFlags, polyM, polyN, props) {
          if (!vrecs || vrecs.length === 0) return null;
          const isPolyface = (polyFlags & 64) !== 0;
          const isMesh = (polyFlags & 16) !== 0;
          if (!isPolyface && !isMesh) return null;
          const out = [];
          if (isPolyface) {
            // 座標を持つ頂点(70 に 64 のビット)と、面の定義(64 が無い)を分ける
            const pts = [];
            const faces = [];
            for (const v of vrecs) {
              if ((v.flags & 64) !== 0) pts.push(new Point2D(v.x, v.y));
              else if ((v.flags & 128) !== 0 && v.idx.length) faces.push(v.idx);
            }
            if (pts.length === 0) return null;
            if (faces.length === 0) {
              // 面の定義が無ければ頂点だけの折れ線として扱う
              return null;
            }
            for (const f of faces) {
              const loop = [];
              for (const raw of f) {
                const i = Math.abs(raw);
                if (i >= 1 && i <= pts.length) {
                  const p = pts[i - 1];
                  const last = loop.length ? loop[loop.length - 1].point : null;
                  if (!last || last.x !== p.x || last.y !== p.y) loop.push(new CadPolyline.Vertex(p, 0));
                }
              }
              if (loop.length >= 2) out.push(new CadPolyline(loop, loop.length >= 3, props));
            }
            return out.length ? out : null;
          }
          // M×N の多角形メッシュ。行と列の線を引く。
          const m = polyM,
            n = polyN;
          const pts = vrecs.filter(v => (v.flags & 128) === 0 || (v.flags & 64) !== 0)
            .map(v => new Point2D(v.x, v.y));
          if (m < 2 || n < 2 || pts.length < m * n) return null;
          for (let i = 0; i < m; i++) {
            const row = [];
            for (let j = 0; j < n; j++) row.push(new CadPolyline.Vertex(pts[i * n + j], 0));
            if (row.length >= 2) out.push(new CadPolyline(row, false, props));
          }
          for (let j = 0; j < n; j++) {
            const col = [];
            for (let i = 0; i < m; i++) col.push(new CadPolyline.Vertex(pts[i * n + j], 0));
            if (col.length >= 2) out.push(new CadPolyline(col, false, props));
          }
          return out.length ? out : null;
        }
        static extractProps(codes) {
          let h = "0",
            l = "0",
            c = 256,
            lt = "",
            lw = -1;
          for (const gc of codes) {
            if (gc.code === 5) h = gc.value.trim();
            else if (gc.code === 8) l = gc.value.trim();
            else if (gc.code === 6) lt = gc.value.trim();
            else if (gc.code === 62) c = parseInt(gc.value);
            else if (gc.code === 370) lw = parseInt(gc.value);
          }
          let lwMm = -3.0;
          if (lw === -1) lwMm = -1.0;
          else if (lw === -2) lwMm = -2.0;
          else if (lw >= 0) lwMm = lw / 100.0;
          // 【v0.90】以前は ByLayer(256) を "#FFFFFF" に潰していたため、
          // 明示的な白(ACI 7)と区別できず、レンダラ側でヒューリスティック判定を
          // 強いていた。ACI 番号のまま CadColor に持たせる。
          // 負値は「レイヤー非表示」を意味するので絶対値を採る。
          return EntityProperties.of(h, l, CadColor.byIndex(c < 0 ? -c : c), lt, lwMm);
        }
        // -------------------------------------------------------------------------------------------------
        static getNum(codes, code, def) {
          for (const gc of codes)
            if (gc.code === code) return parseFloat(gc.value);
          return def;
        }
        // -------------------------------------------------------------------------------------------------
        static getStr(codes, code, def) {
          for (const gc of codes)
            if (gc.code === code) return gc.value.trim();
          return def;
        }
        // -------------------------------------------------------------------------------------------------
        static handleEntity(type, codes) {
          const p = this.extractProps(codes);
          if (type === "LINE") return new CadLine(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, 0), this.getNum(codes, 21, 0)), p);
          if (type === "CIRCLE") return new CadCircle(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), p);
          if (type === "ARC") return new CadArc(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 1), this.getNum(codes, 50, 0), this.getNum(codes, 51, 360), p);
          if (type === "POINT") return new CadPoint(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), p);
          if (type === "TEXT") {
            const px = this.getNum(codes, 10, 0),
              py = this.getNum(codes, 20, 0);
            const ax = this.getNum(codes, 11, px),
              ay = this.getNum(codes, 21, py);
            return new CadText(new Point2D(px, py), this.getNum(codes, 40, 2.5), this.getStr(codes, 1, ""), this.getNum(codes, 50, 0), this.getNum(codes, 41, 1), this.getStr(codes, 7, ""), this.getNum(codes, 72, 0), this.getNum(codes, 73, 0), new Point2D(ax, ay), false, p);
          }
          if (type === "MTEXT") {
            let txt = "";
            for (const gc of codes) {
              if (gc.code === 3) txt += gc.value;
            }
            for (const gc of codes) {
              if (gc.code === 1) txt += gc.value;
            }
            txt = txt.replace(/\\P/g, '\n');
            // 【修正 0.209】向きは 50 (角度) か、11・21 (文字の進む向き) のどちらかで書かれる。0.208 は 50 だけを見ていた
            let mrot = this.getNum(codes, 50, NaN);
            if (!isFinite(mrot)) {
              const dx = this.getNum(codes, 11, NaN), dy = this.getNum(codes, 21, NaN);
              mrot = (isFinite(dx) && isFinite(dy) && (dx !== 0 || dy !== 0)) ? Math.atan2(dy, dx) * 180 / Math.PI : 0;
            }
            return new CadMtext(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 40, 2.5), txt, mrot, this.getNum(codes, 41, 0), this.getNum(codes, 71, 1), this.getStr(codes, 7, ""), p);
          }
          if (type === "LWPOLYLINE") {
            const verts = [];
            let x = 0,
              y = 0,
              b = 0,
              hasP = false;
            for (const gc of codes) {
              if (gc.code === 10) {
                if (hasP) verts.push(new CadPolyline.Vertex(new Point2D(x, y), b));
                x = parseFloat(gc.value);
                b = 0;
                hasP = true;
              }
              if (gc.code === 20) y = parseFloat(gc.value);
              if (gc.code === 42) b = parseFloat(gc.value);
            }
            if (hasP) verts.push(new CadPolyline.Vertex(new Point2D(x, y), b));
            return new CadPolyline(verts, (this.getNum(codes, 70, 0) & 1) !== 0, p);
          }
          if (type === "ELLIPSE") return new CadEllipse(new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, 0), this.getNum(codes, 21, 0)), this.getNum(codes, 40, 1), this.getNum(codes, 41, 0), this.getNum(codes, 42, Math.PI * 2), p);
          if (type === "INSERT") return new CadInsert(this.getStr(codes, 2, ""), new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), this.getNum(codes, 41, 1), this.getNum(codes, 42, 1), this.getNum(codes, 50, 0), p);
          if (type === "DIMENSION") {
            const fp1X = this.getNum(codes, 13, NaN),
              fp1Y = this.getNum(codes, 23, NaN),
              fp2X = this.getNum(codes, 14, NaN),
              fp2Y = this.getNum(codes, 24, NaN),
              rot = this.getNum(codes, 50, NaN);
            return new CadDimension(this.getStr(codes, 2, ""), new Point2D(this.getNum(codes, 10, 0), this.getNum(codes, 20, 0)), new Point2D(this.getNum(codes, 11, this.getNum(codes, 10, 0)), this.getNum(codes, 21, this.getNum(codes, 20, 0))), isNaN(fp1X) ? null : new Point2D(fp1X, fp1Y), isNaN(fp2X) ? null : new Point2D(fp2X, fp2Y), this.getNum(codes, 70, 0), this.getStr(codes, 1, ""), this.getNum(codes, 42, NaN), isNaN(rot) ? NaN : rot * Math.PI / 180, p);
          }
          if (type === "SPLINE") {
            const deg = this.getNum(codes, 71, 3),
              flags = this.getNum(codes, 70, 0),
              cpts = [],
              knts = [],
              fpts = [];
            let x = 0,
              y = 0;
            for (const gc of codes) {
              if (gc.code === 10) x = parseFloat(gc.value);
              if (gc.code === 20) {
                y = parseFloat(gc.value);
                cpts.push(new Point2D(x, y));
              }
              if (gc.code === 11) x = parseFloat(gc.value);
              if (gc.code === 21) {
                y = parseFloat(gc.value);
                fpts.push(new Point2D(x, y));
              }
              if (gc.code === 40) knts.push(parseFloat(gc.value));
            }
            return new CadSpline(deg, flags, knts, cpts, fpts, p);
          }
          if (type === "HATCH") {
            // 【バグ修正 0.131】境界の頂点として 10/20 を無条件に拾っていた。
            // DXF の HATCH では 10/20 は境界の頂点以外にも使われる:
            //   ・基準点 (elevation point) … 100:AcDbHatch の直後、91 より前
            //   ・シードポイント            … 98 (個数) の後ろ
            // 実データ (ODA File Converter が書いた pumping_station) で、
            // 1 つの HATCH に 10/20 が 50 組あり、その内訳が
            // 基準点 1 + 境界頂点 42 (7 パス) + シードポイント 7 であることを
            // グループコード列で直接確認した。
            //
            // 実害は 2 つあった。
            //  ・基準点は必ず (0,0) なので、1 点だけのループとして紛れ込む。
            //    描画自体はされない (3 点未満のループは描画側で除外される) が、
            //    CadHatch.bounds() は数えるため、ハッチの外接矩形が必ず原点まで
            //    広がる。実測では A1 用紙の枠が [5,5,821,549] であるべきところ
            //    [0,-662,821,549] に膨らみ、図面が用紙の上半分へ押し上げられて
            //    いた。モデル空間側でも 1 つのハッチが y=-239,799 まで伸びていた。
            //  ・シードポイントは 98 の後ろに続くため、区切り (93) が来ないまま
            //    最後のループへ足されてしまう。こちらは実在するループに混ざるので
            //    実際に描画され、図面を斜めに横切る 1 本の線として見えていた。
            //
            // 境界データは 91 (境界パスの数) から始まり、75 (ハッチスタイル) /
            // 76 / 47 / 98 のいずれかで終わる。その区間の 10/20 だけを拾う。
            // 91 を持たない書き出しでは区間を判断できないので、その場合だけ
            // 従来どおり全部拾う (取りこぼすより従来の挙動のままの方が安全)。
            const gated = codes.some(gc => gc.code === 91);
            const loops = [];
            let cL = [];
            let x = 0,
              y = 0,
              inB = !gated;
            for (const gc of codes) {
              if (gated) {
                if (gc.code === 91) { inB = true; continue; }
                if (inB && (gc.code === 75 || gc.code === 76 || gc.code === 47 || gc.code === 98)) {
                  inB = false;
                  if (cL.length) {
                    loops.push(cL);
                    cL = [];
                  }
                  continue;
                }
                if (!inB) continue;
              }
              if (gc.code === 93) {
                if (cL.length) loops.push(cL);
                cL = [];
              }
              if (gc.code === 10) x = parseFloat(gc.value);
              if (gc.code === 20) {
                y = parseFloat(gc.value);
                cL.push(new Point2D(x, y));
              }
            }
            if (cL.length) loops.push(cL);
            // 【修正 0.209】塗りつぶし (70 の 1 ビット目、または模様の名前が SOLID) は塗りとして描く。0.208 は全部を線のハッチにしていた。
            // 線の向きと間隔は 1 本目の模様の線 (53 = 角度、45・46 = 次の線へのずれ) から取る。0.208 は 53 (角度) を間隔にしていた。
            const hPat = this.getStr(codes, 2, "SOLID");
            const hSolid = (this.getNum(codes, 70, 0) & 1) === 1 || hPat.trim().toUpperCase() === 'SOLID';
            let hAng = this.getNum(codes, 52, 0), hSp = NaN;
            const pa = this.getNum(codes, 53, NaN), pdx = this.getNum(codes, 45, NaN), pdy = this.getNum(codes, 46, NaN);
            if (isFinite(pa) && isFinite(pdx) && isFinite(pdy)) {
              const ar = pa * Math.PI / 180;
              const d = Math.abs(-Math.sin(ar) * pdx + Math.cos(ar) * pdy);
              if (d > 0) { hSp = d; hAng = pa; }
            }
            if (!(hSp > 0)) hSp = 3.175 * (this.getNum(codes, 41, 1) || 1);
            return new CadHatch(loops, hSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, hPat, hAng, hSp, p);
          }
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        static parsePaperSpaceViewports(codes) {
          const res = {};
          let cBlk = null,
            isPS = false,
            inHdr = false,
            cType = null,
            eCodes = [],
            seenVp = false;
          for (const gc of codes) {
            if (gc.code === 0 && gc.value.trim() === "BLOCK") {
              if (isPS && cType === "VIEWPORT" && eCodes.length) {
                const vp = this.parseViewportCodes(eCodes, seenVp);
                if (vp) {
                  res[cBlk] = res[cBlk] || [];
                  res[cBlk].push(vp);
                }
              }
              cBlk = null;
              isPS = false;
              inHdr = true;
              cType = null;
              eCodes = [];
              seenVp = false;
            } else if (inHdr && gc.code === 2) {
              cBlk = gc.value.trim();
              isPS = cBlk.startsWith("*Paper_Space");
            } else if (inHdr && gc.code === 0) {
              inHdr = false;
              if (isPS) {
                if (gc.value.trim() === "ENDBLK") {
                  cBlk = null;
                  isPS = false;
                } else {
                  cType = gc.value.trim();
                  eCodes = [];
                }
              }
            } else if (!inHdr && isPS) {
              if (gc.code === 0) {
                if (cType === "VIEWPORT") {
                  const vp = this.parseViewportCodes(eCodes, seenVp);
                  if (vp) {
                    res[cBlk] = res[cBlk] || [];
                    res[cBlk].push(vp);
                    seenVp = true;
                  }
                }
                if (gc.value.trim() === "ENDBLK") {
                  cBlk = null;
                  isPS = false;
                  cType = null;
                  seenVp = false;
                } else {
                  cType = gc.value.trim();
                  eCodes = [];
                }
              } else eCodes.push(gc);
            } else if (gc.code === 0 && gc.value.trim() === "ENDBLK") {
              inHdr = false;
              cBlk = null;
              isPS = false;
              seenVp = false;
            }
          }
          if (isPS && cType === "VIEWPORT" && eCodes.length) {
            const vp = this.parseViewportCodes(eCodes, seenVp);
            if (vp) {
              res[cBlk] = res[cBlk] || [];
              res[cBlk].push(vp);
            }
          }
          return res;
        }
        // -------------------------------------------------------------------------------------------------
        static parseViewportCodes(codes, isSub) {
          let id = 0,
            cx = 0,
            cy = 0,
            w = 0,
            h = 0,
            dcx = 0,
            dcy = 0,
            tx = 0,
            ty = 0,
            mh = 0;
          for (const gc of codes) {
            if (gc.code === 69) id = parseInt(gc.value);
            else if (gc.code === 10) cx = parseFloat(gc.value);
            else if (gc.code === 20) cy = parseFloat(gc.value);
            else if (gc.code === 40) w = parseFloat(gc.value);
            else if (gc.code === 41) h = parseFloat(gc.value);
            else if (gc.code === 12) dcx = parseFloat(gc.value);
            else if (gc.code === 22) dcy = parseFloat(gc.value);
            else if (gc.code === 17) tx = parseFloat(gc.value);
            else if (gc.code === 27) ty = parseFloat(gc.value);
            else if (gc.code === 45) mh = parseFloat(gc.value);
          }
          if (id === 1 || (id === 0 && !isSub) || mh <= 0 || h <= 0 || w <= 0) return null;
          return new CadViewport(id, new Point2D(cx, cy), w, h, new Point2D(dcx + tx, dcy + ty), mh);
        }
        // -------------------------------------------------------------------------------------------------
        static parseBlockRecordHandles(codes) {
          const m = {};
          let inT = false,
            inE = false,
            h = null,
            n = null;
          for (let i = 0; i < codes.length; i++) {
            const gc = codes[i];
            if (gc.code === 0 && gc.value.trim() === "TABLE") {
              if (i + 1 < codes.length && codes[i + 1].value.trim() === "BLOCK_RECORD") inT = true;
            } else if (gc.code === 0 && gc.value.trim() === "ENDTAB") {
              if (inT) {
                if (inE && h && n) m[h] = n;
                inT = false;
                inE = false;
              }
            } else if (inT) {
              if (gc.code === 0 && gc.value.trim() === "BLOCK_RECORD") {
                if (inE && h && n) m[h] = n;
                inE = true;
                h = null;
                n = null;
              } else if (inE) {
                if (gc.code === 5) h = gc.value.trim().toUpperCase();
                else if (gc.code === 2) n = gc.value.trim();
              }
            }
          }
          return m;
        }
        // -------------------------------------------------------------------------------------------------
        static parseLayoutPaperSizes(codes, brMap) {
          const sz = [];
          let inL = false,
            inPS = false,
            inLS = false,
            w = 0,
            h = 0,
            rot = 0,
            tab = -1,
            isM = false,
            brH = null,
            lname = "",
            units = 1,
            marg = [0, 0, 0, 0];
          for (const gc of codes) {
            if (gc.code === 0) {
              if (inL && !isM && w > 0 && h > 0 && tab >= 0) sz.push({
                tab,
                w,
                h,
                rot,
                name: lname,
                units,
                margins: marg,
                bName: brH ? brMap[brH.toUpperCase()] : null
              });
              inL = gc.value.trim() === "LAYOUT";
              inPS = false;
              inLS = false;
              w = 0;
              h = 0;
              rot = 0;
              tab = -1;
              isM = false;
              brH = null;
              lname = "";
              units = 1;
              marg = [0, 0, 0, 0];
            } else if (inL) {
              if (gc.code === 100) {
                const sc = gc.value.trim();
                inPS = (sc === "AcDbPlotSettings");
                if (sc === "AcDbLayout") {
                  inLS = true;
                  inPS = false;
                }
              } else if (inPS) {
                // 【追加 0.135】余白 (40..43) と用紙単位 (72) も拾う。
                // 用紙の外形を用紙空間の座標へ持ち込むのに要る (PaperLayout.mediaBounds)。
                if (gc.code === 40) marg[0] = parseFloat(gc.value);
                else if (gc.code === 41) marg[1] = parseFloat(gc.value);
                else if (gc.code === 42) marg[2] = parseFloat(gc.value);
                else if (gc.code === 43) marg[3] = parseFloat(gc.value);
                else if (gc.code === 44) w = parseFloat(gc.value);
                else if (gc.code === 45) h = parseFloat(gc.value);
                else if (gc.code === 72) units = parseInt(gc.value);
                else if (gc.code === 73) rot = parseInt(gc.value);
              } else if (inLS) {
                if (gc.code === 1) {
                  lname = gc.value.trim();
                  isM = lname.toUpperCase() === "MODEL";
                } else if (gc.code === 71) tab = parseInt(gc.value);
                else if (gc.code === 330) brH = gc.value.trim();
              }
            }
          }
          if (inL && !isM && w > 0 && h > 0 && tab >= 0) sz.push({
            tab,
            w,
            h,
            rot,
            name: lname,
            units,
            margins: marg,
            bName: brH ? brMap[brH.toUpperCase()] : null
          });
          return sz.sort((a, b) => a.tab - b.tab);
        }
        // -------------------------------------------------------------------------------------------------
        static buildPaperSpaceLayouts(blocks, vpMap, pEnts, pVps, sizes) {
          const sMap = {};
          for (const s of sizes)
            if (s.bName) sMap[s.bName] = s;
          const res = [];
          const build = (ents, vps, sz) => {
            const validVps = vps.filter(v => v.modelHeight() > 0);
            if (validVps.length === 0 && ents.length === 0) return null;
            let fb = null;
            for (const e of ents) {
              const b = e.bounds();
              fb = fb ? fb.expand(b) : b;
            }
            for (const v of validVps) {
              const b = v.paperBounds();
              fb = fb ? fb.expand(b) : b;
            }
            if (!fb) return null;
            return new PaperLayout(ents, fb, fb, validVps, sz ? sz.w : 0, sz ? sz.h : 0, sz ? sz.rot : 0,
              sz ? (sz.name || "") : "",
              sz ? { units: sz.units, margins: sz.margins } : null);
          };
          if (pEnts.length || pVps.length) {
            const sz = sMap["*Paper_Space"];
            const lay = build(pEnts, pVps, sz);
            if (lay) res.push({
              tab: sz ? sz.tab : 0,
              lay
            });
          }
          for (const [bName, blk] of Object.entries(blocks)) {
            if (!bName.startsWith("*Paper_Space") || bName === "*Paper_Space") continue;
            const sz = sMap[bName],
              lay = build(blk.entities(), vpMap[bName] || [], sz);
            if (lay) res.push({
              tab: sz ? sz.tab : 999999,
              lay
            });
          }
          return res.sort((a, b) => a.tab - b.tab).map(x => x.lay);
        }
      }
      // =================================================================================================
      // ====== DWG Shared Utilities ======
      // =================================================================================================
      class BaseDwgParser {
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】バージョンごとに異なるオブジェクト読み取り手段を統一する
        // 共通ヘルパー。Dwg2004Parserのthis.createObjReader(offset)はDwgBitReaderを
        // 返すのみでtype/ds(dataSizeBits)とも未読。Dwg2007/2010Parserの
        // this.createObjCtx(offset)は内部で既にtype+dsの両方を読み進めてしまう
        // (エンティティ解析フローの都合上)。この違いをdsAlreadyConsumedで
        // 呼び出し側に伝え、二重読み取りによるビット位置ずれを防ぐ。
        getObjectReaderAndType(offset) {
          if (this.createObjReader) {
            const r = this.createObjReader(offset);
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
          const ctx = this.createObjCtx(offset);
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
        readNameString(r, stringReader) {
          return stringReader ? stringReader.readTU() : r.readText();
        }
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】ハンドルからレイヤー名を解決する(mathacad Dwg2004/2007/2010Parser の
        // resolveLayerName() 相当)。以前はこのロジックが無く、全エンティティのレイヤー名が
        // 強制的に"0"になっていた。呼び出し元(各バージョンパーサー)はthis.objectMapを持つ前提。
        resolveLayerName(handle) {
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
          const layers = {};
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
              const n = Math.max(0, Math.min(numEntries, 65536));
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
        parseLayoutInfos(psBlockKeyByHandle) {
          const res = new Map();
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
              let key = null;
              for (let i = 0; i < 6 && key === null; i++) {
                let bh;
                try { bh = DwgHelpers.resolveHandle(hr.readHandle(), h); } catch (e) { break; }
                if (bh && psBlockKeyByHandle.has(bh)) key = psBlockKeyByHandle.get(bh);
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
        handleSectionReader(info) {
          if (info.handleReader) return info.handleReader;
          info.reader.positionSet(info.start + info.ds);
          return info.reader;
        }
        // -------------------------------------------------------------------------------------------------
        // 【v0.91】LAYER(オブジェクト型 51)を 1 件解析して CadLayer を返す。
        // ビットフィールド flag0 の並び(ODA 仕様):
        //   bit0=frozen / bit1=off / bit2=frozen_in_new / bit3=locked
        //   bit4=plotflag / bit5-9=線幅インデックス
        parseLayerObject(handle) {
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
        resolveLineTypeName(handle) {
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
        readBlockHeaderName(handle) {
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
        parseEntityCommon(r, type, selfH, col, lw, stringReader = null, isR2013 = false, isR2010Plus = false, layerName = "0", lineTypeName = "CONTINUOUS") {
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
            const pts = [];
            for (let i = 0; i < numP; i++) {
              if (i === 0) pts.push([r.readRD(), r.readRD()]);
              else pts.push(r.read2DD(pts[i - 1][0], pts[i - 1][1]));
            }
            const bulges = [];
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
            const dimTypeMap = {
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
      // =================================================================================================
      class DwgBitReader { // mathacad/reader/dwg/DwgBitReader.java
        // -------------------------------------------------------------------------------------------------
        constructor(data, startBit = 0, endBit = data.length * 8) {
          this.data = data;
          this.bitPosition = startBit;
          // 【修正 0.185】終わりの位置はデータの長さを超えない (ファイルの値が大きいと、外を 0 として
          // 読み続け、件数の大きな繰り返しが何億回も回った)
          this.endBit = Math.min(endBit, data.length * 8);
          // 【性能改善 0.120】TextDecoder の生成はここでは行わず、readText() で
          // 実際に使うときまで遅延する。DwgBitReader は DWG 内のオブジェクト
          // 1 件につき 1〜3 個作られる(createObjReader 等)が、readText() を
          // 一度も呼ばないオブジェクトが大半で、毎回の TextDecoder 生成が
          // 無駄になっていた。
          this.textDecoder = null;
          // 【性能改善 0.120】readRD()/readDD() は 8 バイトの一時 ArrayBuffer+DataView を
          // 読み取りのたびに新規確保していた。RD は座標・半径・角度など図面中の
          // ほぼ全ての実数値で使われ、DWG 1 件で数百万回呼ばれうるため、使い回せる
          // スクラッチ領域をここで 1 回だけ確保しておく。同期処理で再入しないので
          // 使い回して問題ない。
          this._scratchBuf8 = new ArrayBuffer(8);
          this._scratchView8 = new DataView(this._scratchBuf8);
        }
        // -------------------------------------------------------------------------------------------------
        setTextCharset(cs) {
          try {
            this.textDecoder = new TextDecoder(cs);
          } catch (e) { ParseWarn.skip("DwgBitReader.setTextCharset", e); }
        }
        // -------------------------------------------------------------------------------------------------
        position() {
          return this.bitPosition;
        }
        // -------------------------------------------------------------------------------------------------
        positionSet(p) {
          this.bitPosition = p;
        }
        // -------------------------------------------------------------------------------------------------
        hasMore() {
          return this.bitPosition < this.endBit;
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Primitive bit reading ----
        /** Read a single bit (B). */
        readBit() {
          if (this.bitPosition >= this.endBit || this.bitPosition < 0) throw new Error("EOF"); // ← バッファオーバーラン防止を追加 (【0.185】負の位置も)
          const b = (this.data[this.bitPosition >> 3] >> (7 - (this.bitPosition & 7))) & 1;
          this.bitPosition++;
          return b === 1;
        }
        // -------------------------------------------------------------------------------------------------
        /** Read N bits as unsigned int. */
        readBits(n) {
          let r = 0;
          for (let i = 0; i < n; i++) r = (r << 1) | (this.readBit() ? 1 : 0);
          return r;
        }
        // -------------------------------------------------------------------------------------------------
        /** Read N bits as unsigned long. */
        //    long readBitsLong(int n) {
        //        long result = 0;
        //        for (int i = 0; i < n; i++) {
        //            result = (result << 1) | (readBit() ? 1 : 0);
        //        }
        //        return result;
        //    }
        // -------------------------------------------------------------------------------------------------
        // ---- Compound types (Chapter 2) ----
        /** BB: special 2-bit code. */
        readBB() {
          return this.readBits(2);
        }
        // -------------------------------------------------------------------------------------------------
        /** 3B: bit triplet (1-3 bits), returns 0-7. */
        read3B() {
          if (!this.readBit()) return 0;
          if (!this.readBit()) return 2;
          return this.readBit() ? 7 : 6;
        }
        // -------------------------------------------------------------------------------------------------
        /** BS: bitshort (16 bits compressed). */
        readBS() {
          const code = this.readBits(2);
          return code === 0 ? this.readRS() : code === 1 ? this.readUnsignedByte() : code === 2 ? 0 : 256;
        }
        // -------------------------------------------------------------------------------------------------
        /** OT: object type (R2010+). 2-bit prefix + variable payload. */
        readOT() {
          const code = this.readBits(2);
          return code === 0 ? this.readUnsignedByte() : code === 1 ? this.readUnsignedByte() + 0x1F0 : this.readUnsignedRS();
        }
        // -------------------------------------------------------------------------------------------------
        /** BL: bitlong (32 bits compressed). */
        readBL() {
          const code = this.readBits(2);
          return code === 0 ? this.readRL() : code === 1 ? this.readUnsignedByte() : 0;
        }
        // -------------------------------------------------------------------------------------------------
        /** BLL: bitlonglong (64 bits compressed, R24+). */
        //    long readBLL() {
        //        int length = read3B();
        //        long result = 0;
        //        int shift = 0;
        //        for (int i = 0; i < length; i++) {
        //            result |= ((long) readUnsignedByte()) << shift;
        //            shift += 8;
        //        }
        //        return result;
        //    }
        // -------------------------------------------------------------------------------------------------
        /** BD: bitdouble. */
        readBD() {
          const code = this.readBits(2);
          return code === 0 ? this.readRD() : code === 1 ? 1.0 : 0.0;
        }
        // -------------------------------------------------------------------------------------------------
        /** DD: bitdouble with default. */
        readDD(defVal) {
          const code = this.readBits(2);
          if (code === 0) return defVal;
          if (code === 3) return this.readRD();
          const view = this._scratchView8;
          view.setFloat64(0, defVal, true);
          if (code === 1) {
            for (let i = 0; i < 4; i++) view.setUint8(i, this.readUnsignedByte());
          } else {
            // 【重大バグ修正】以前は単純な位置ベースのマッピング(DataViewへの
            // 直接書き込み)を使っていたが、これはJava版の
            // (b1<<40)|(b0<<32)|(b5<<24)|(b4<<16)|(b3<<8)|b2という特殊な
            // バイト組み立て順序と全く一致しておらず、完全に異なるビット配置に
            // なっていた。実データ(blocks_and_tables_-_imperial.dwgのタイトル
            // ブロック内ロゴ)で、ポリライン頂点座標が「一見それらしい範囲に
            // 収まるが完全にランダムな」値になり、線が無秩序に交差する
            // 「スクリブル」状の破損として現れていた原因だった。Java版と
            // 全く同じビットシフト組み立てロジックに置き換える(BigIntを使い
            // JSの32bit整数演算の桁あふれを避ける)。
            const b0 = BigInt(this.readUnsignedByte());
            const b1 = BigInt(this.readUnsignedByte());
            const b2 = BigInt(this.readUnsignedByte());
            const b3 = BigInt(this.readUnsignedByte());
            const b4 = BigInt(this.readUnsignedByte());
            const b5 = BigInt(this.readUnsignedByte());
            const defBits = view.getBigUint64(0, true);
            const lower48 = (b1 << 40n) | (b0 << 32n) | (b5 << 24n) | (b4 << 16n) | (b3 << 8n) | b2;
            const combined = lower48 | (defBits & 0xFFFF000000000000n);
            view.setBigUint64(0, combined, true);
            return view.getFloat64(0, true);
          }
          return view.getFloat64(0, true);
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Raw types ----
        /** RC: raw char (8 bits, unsigned). */
        readUnsignedByte() {
          return this.readBits(8);
        }
        // -------------------------------------------------------------------------------------------------
        /** RS: raw short (16 bits, little-endian). */
        readRS() {
          let v = this.readUnsignedByte() | (this.readUnsignedByte() << 8);
          return v >= 0x8000 ? v - 0x10000 : v;
        }
        // -------------------------------------------------------------------------------------------------
        /** RS as unsigned. */
        readUnsignedRS() {
          return this.readUnsignedByte() | (this.readUnsignedByte() << 8);
        }
        // -------------------------------------------------------------------------------------------------
        /** RL: raw long (32 bits, little-endian).
         *
         * 【意図的に符号付きのままにしている】JS の `|`/`<<` は 32bit 符号付き演算なので、
         * 最上位ビットが立った値はここで負数になる。仕様上 RL は符号なしなので
         * `>>> 0` を付けるのが「正しい」ように見えるが、実際に付けて実ファイルで
         * 測ったところ描画要素が減った:
         *   Airport.dwg      33479 → 33431 要素
         *   Little Square.dwg 12859 → 12520 要素
         * 原因は readBL() 経由の値。読み位置がわずかにずれた箇所では、本来カウンタで
         * ない場所を BL として読むこと自体は避けられない (Airport で 164 件、
         * Little Square で 361 件。いずれも 3183212612 という同じ値が並ぶ)。
         * 負数のままなら `for (i = 0; i < count; i++)` が空回りして解析が続くが、
         * 符号なしにすると数十億回のループに入り、readBit() の EOF 例外で
         * オブジェクトごと捨てられてしまう。負数がカウンタの暴走を止める側に
         * 働いているので、そのままにする。 */
        readRL() {
          return this.readUnsignedByte() | (this.readUnsignedByte() << 8) | (this.readUnsignedByte() << 16) | (this.readUnsignedByte() << 24);
        }
        // -------------------------------------------------------------------------------------------------
        /** RD: raw double (64 bits, IEEE 754, little-endian). */
        readRD() {
          const view = this._scratchView8;
          for (let i = 0; i < 8; i++) view.setUint8(i, this.readUnsignedByte());
          return view.getFloat64(0, true);
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Point types ----
        /** 2RD: 2 raw doubles. */
        read2RD() {
          return [this.readRD(), this.readRD()];
        }
        // -------------------------------------------------------------------------------------------------
        /** 2BD: 2 bitdoubles. */
        //    double[] read2BD() {
        //        return new double[]{readBD(), readBD()};
        //    }
        // -------------------------------------------------------------------------------------------------
        /** 3BD: 3 bitdoubles. */
        read3BD() {
          return [this.readBD(), this.readBD(), this.readBD()];
        }
        // -------------------------------------------------------------------------------------------------
        /** 2DD: 2 DD with defaults. */
        read2DD(dx, dy) {
          return [this.readDD(dx), this.readDD(dy)];
        }
        // -------------------------------------------------------------------------------------------------
        /** BE: BitExtrusion. */
        readBE() {
          return this.readBit() ? [0, 0, 1] : this.read3BD();
        }
        // -------------------------------------------------------------------------------------------------
        /** BT: BitThickness. */
        readBT() {
          return this.readBit() ? 0 : this.readBD();
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Modular types ----
        /** MC: modular char (signed).
         * 【バグ修正】MC は 32bit の値を 1 バイト 7 ビットで運ぶ符号化なので、
         * 正当な値なら 5 バイト (35 ビット) までで終わる。継続ビットが立ち続ける
         * 壊れたデータでは s が 32 を超え、JS の `<<` がシフト量を 32 で
         * 剰余するため、値が黙って化ける。表現できない時点でエラーにする
         * (呼び出し元は readBit() の "EOF" と同じく try/catch で受けている)。 */
        readMC() {
          let r = 0,
            s = 0,
            b;
          do {
            if (s >= 35) throw new Error("MC: 継続バイトが多すぎます");
            b = this.readUnsignedByte();
            r |= (b & 0x7F) << s;
            s += 7;
          } while (b & 0x80);
          return (b & 0x40) ? -(r & ~(1 << (s - 1))) : r;
        }
        // -------------------------------------------------------------------------------------------------
        /** Unsigned MC. */
        readUnsignedMC() {
          let r = 0,
            s = 0,
            b;
          do {
            if (s >= 35) throw new Error("MC: 継続バイトが多すぎます");
            b = this.readUnsignedByte();
            r |= (b & 0x7F) << s;
            s += 7;
          } while (b & 0x80);
          return r;
        }
        // -------------------------------------------------------------------------------------------------
        /** MS: modular short. */
        //    int readMS() {
        //        int result = 0;
        //        int shift = 0;
        //        int word;
        //        do {
        //            int lo = readUnsignedByte();
        //            int hi = readUnsignedByte();
        //            word = lo | (hi << 8);
        //            result |= (word & 0x7FFF) << shift;
        //            shift += 15;
        //        } while ((word & 0x8000) != 0);
        //        return result;
        //    }
        // -------------------------------------------------------------------------------------------------
        // ---- Handle references ----
        /** H: handle reference. Returns [code, offset]. */
        readHandle() {
          const code = this.readBits(4),
            counter = this.readBits(4);
          // 【バグ修正】counter は最大 15 を取りうるが、`<<` は 32bit 符号付き演算のため
          // 5 バイト目以降で上位ビットが失われ、壊れた/細工されたハンドルで
          // オフセットを誤って解決してしまう(0.119 で乗算に変えた)。
          // 【変更 0.131】さらに BigInt にした。DWG のハンドルは 64bit で、
          // 実データに 2^53 を超えるものが存在する (ODA File Converter が書き出した
          // pumping_station は中央値 1.7e19。DXF 側の正解ハンドルとも一致)。
          // JS の数値は 2^53 までしか整数を正確に表せないため、そこを超えると
          // 別々のハンドルが同じ値に潰れ、ブロック表・モデル空間・レイヤの参照が
          // 一つも引けなくなる (図面が丸ごと真っ白になる)。
          let offset = 0n;
          for (let i = 0; i < counter; i++) offset = offset * 256n + BigInt(this.readUnsignedByte());
          return {
            code,
            offset
          };
        }
        // -------------------------------------------------------------------------------------------------
        /** Resolve a handle reference relative to a base handle. */
        //    static int resolveHandle(long handleRef, int baseHandle) {
        //        int code = (int) (handleRef >> 32);
        //        int offset = (int) (handleRef & 0xFFFFFFFFL);
        //        return switch (code) {
        //            case 2, 3, 4, 5 -> offset;
        //            case 6 -> baseHandle + 1;
        //            case 8 -> baseHandle - 1;
        //            case 0xA -> baseHandle + offset;
        //            case 0xC -> baseHandle - offset;
        //            default -> offset; // Soft/hard pointer/owner
        //        };
        //    }
        // -------------------------------------------------------------------------------------------------
        //    static int handleOffset(long handleRef) {
        //        return (int) (handleRef & 0xFFFFFFFFL);
        //    }
        // -------------------------------------------------------------------------------------------------
        //    static int handleCode(long handleRef) {
        //        return (int) (handleRef >> 32);
        //    }
        // -------------------------------------------------------------------------------------------------
        // ---- Text types ----
        /** T: text (R2004 and earlier) - bitshort length + codepage-encoded bytes. */
        readText() {
          const len = this.readBS();
          if (len <= 0) return "";
          const bytes = new Uint8Array(len);
          for (let i = 0; i < len; i++) bytes[i] = this.readUnsignedByte();
          // 【機能改善】実データ(R2004)で、名前文字列が末尾にNUL終端バイトを
          // 含んだ長さで格納されているケースを確認した(例: レイヤー名"0"が
          // 長さ2・バイト列[0x30,0x00]として保存されていた)。ビット読み取り自体は
          // 仕様通りだが、名前として使う際に紛れ込む末尾NUL文字は常に無意味な
          // 終端記号なので除去する。
          if (!this.textDecoder) this.textDecoder = new TextDecoder('windows-1252');
          return this.textDecoder.decode(bytes).replace(/\0+$/, '');
        }
        // -------------------------------------------------------------------------------------------------
        /** TU: Unicode text (R2007+) - bitshort length + UTF-16LE characters. */
        readTU() {
          const count = this.readBS();
          if (count <= 0) return "";
          const bytes = new Uint8Array(count * 2);
          for (let i = 0; i < count; i++) {
            bytes[i * 2] = this.readUnsignedByte();
            bytes[i * 2 + 1] = this.readUnsignedByte();
          }
          return new TextDecoder('utf-16le').decode(bytes).replace(/\0/g, '');
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Color types ----
        /** ENC: entity color (R2004+). Returns color index (0-256). */
        readENC() {
          const c = this.readBS();
          if (c & 0x4000) this.readBL();
          if (c & 0x2000) this.readBL();
          if (c & 0x8000) this.readUnsignedByte();
          return c & 0x1FF;
        }
        // -------------------------------------------------------------------------------------------------
        /** CMC: CmColor (R2004). Returns color index from BS. */
        readCMC() {
          return this.readBS();
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Utility ----
        /** Advance to the next byte boundary. */
        //    void advanceToByteBoundary() {
        //        int remainder = bitPosition & 7;
        //        if (remainder != 0) {
        //            bitPosition += (8 - remainder);
        //        }
        //    }
        // -------------------------------------------------------------------------------------------------
        /** Skip N bits. */
        skip(n) {
          this.bitPosition += n;
        }
        // -------------------------------------------------------------------------------------------------
        /** Read CRC (RS at byte boundary). */
        //    int readCRC() {
        //        advanceToByteBoundary();
        //        return readUnsignedRS();
        //    }
        // =================================================================================================
      }
      /**
       * LZ77-variant decompressor for DWG R2004+ file format.
       * Based on the Open Design Specification for .dwg files, Section 4.7.
       * <p>
       * Implementation follows the same algorithm as dwg-lib's Expander (MIT license).
       */
      class DwgDecompressor { // mathacad/reader/dwg/DwgDecompressor.java
        // -------------------------------------------------------------------------------------------------
        /**
         * Decompresses data using the DWG R2004 LZ77 variant.
         *
         * @param compressed       the compressed data bytes
         * @param decompressedSize the expected decompressed size
         * @return the decompressed data
         */
        static decompress(comp, decSize) {
          const out = new Uint8Array(decSize);
          let inPos = 0,
            outPos = 0;
          // 【バグ修正】comp は Uint8Array なので、範囲外を comp[inPos] で読むと
          // 例外にならず undefined を返す。undefined はどの比較(!==0x11 等)も
          // true 側に転び、算術に混ざれば NaN になって < 0x10 も false になるため、
          // 壊れた/末尾を切り詰めた圧縮データでは inPos が際限なく進み続けて
          // ループが終わらなくなる(ワーカーがハングする)。1バイトずつこの
          // nextByte() 経由で読み、バッファ終端に達したら例外にして呼び出し元の
          // try/catch (ParseWarn.skip 等)に処理を委ねる。
          const nextByte = () => {
            if (inPos >= comp.length) throw new Error("DwgDecompressor: 圧縮データが途中で終わっています");
            return comp[inPos++];
          };
          // Read initial literal run
          /**
           * Reads a literal length value. Peeks at the next byte first;
           * if it's an opcode (> 0x0F), returns 0 without consuming.
           */
          const getLitLen = () => {
            let op = comp[inPos];
            if (op === undefined) throw new Error("DwgDecompressor: 圧縮データが途中で終わっています");
            if (op > 0x0F) return 0;
            inPos++;
            let run = 0;
            if (op === 0x00) {
              run += 0x0F;
              while ((op = nextByte()) === 0x00) run += 0xFF;
            }
            return run + op + 3;
          };
          const initLit = getLitLen();
          for (let i = 0; i < initLit; i++) out[outPos++] = nextByte();
          let op1;
          while ((op1 = nextByte()) !== 0x11) {
            if (op1 < 0x10) break;
            let compBytes, compOff, litCount;
            if (op1 === 0x10) {
              let run = 0,
                op;
              while ((op = nextByte()) === 0x00) run += 0xFF;
              compBytes = run + op + 9;
              const b1 = nextByte(),
                b2 = nextByte();
              compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
              litCount = b1 & 3;
              if (litCount === 0) litCount = getLitLen();
            } else if (op1 <= 0x1F) {
              compBytes = (op1 & 0x0F) + 2;
              const b1 = nextByte(),
                b2 = nextByte();
              compOff = ((b1 >> 2) | (b2 << 6)) + 0x3FFF;
              litCount = b1 & 3;
              if (litCount === 0) litCount = getLitLen();
            } else if (op1 === 0x20) {
              let run = 0,
                op;
              while ((op = nextByte()) === 0x00) run += 0xFF;
              compBytes = run + op + 0x21;
              const b1 = nextByte(),
                b2 = nextByte();
              compOff = (b1 >> 2) | (b2 << 6);
              litCount = b1 & 3;
              if (litCount === 0) litCount = getLitLen();
            } else if (op1 <= 0x3F) {
              compBytes = op1 - 0x1E;
              const b1 = nextByte(),
                b2 = nextByte();
              compOff = (b1 >> 2) | (b2 << 6);
              litCount = b1 & 3;
              if (litCount === 0) litCount = getLitLen();
            } else {
              compBytes = ((op1 & 0xF0) >> 4) - 1;
              const op2 = nextByte();
              compOff = (op2 << 2) | ((op1 & 0x0C) >> 2);
              litCount = op1 & 3;
              if (litCount === 0) litCount = getLitLen();
            }
            // Copy duplicated bytes from previous output
            // Note: length can exceed offset (overlapping copy is intentional in LZ77)
            let dupFrom = outPos - compOff - 1;
            for (let i = 0; i < compBytes; i++) out[outPos++] = out[dupFrom++];
            // Copy literal bytes from input
            for (let i = 0; i < litCount; i++) out[outPos++] = nextByte();
          }
          return out;
        }
      }
      // =================================================================================================
      class DwgHelpers {
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】DWG形式の既知の仕様として、無名ブロック("*U"等のアスタリスク
        // 始まりの名前)は複数の異なるブロック間で生の名前が重複しうる。
        // readBlockHeaderName()とparseBlocks()の両方で同じロジックを使うことで、
        // CadInsert.blockName()とblocks{}辞書のキーが必ず一致するようにする。
        static uniquifyAnonymousBlockName(rawName, handle) {
          // 【v0.91 修正】*Model_Space / *Paper_Space / *Paper_Space0 … は
          // DWG の予約名で、ファイル内に必ず 1 つずつしか存在しない。これらまで
          // ハンドル接尾辞を付けてしまうと、名前で直接引く箇所
          // (blocks["*Paper_Space"] や bName === "*Paper_Space" の判定)が
          // 一致しなくなる。予約名は一意化の対象から外す。
          // 【補足 0.131】この「予約名は一意化しない」判断は「予約名はファイル内に
          // 1 つずつしか存在しない」という前提に立っているが、これは誤りである。
          // レイアウト (シート) が複数ある DWG では *Paper_Space という
          // BLOCK_HEADER がその数だけ存在しうる (実測: pumping_station に 2 つ)。
          // その結果 blocks{} で後勝ちの上書きが起き、2 枚目以降のシートが消える。
          // 直すには用紙空間まわりの解析全体に手を入れる必要があり、0.131 では
          // 見送った。【0.133 で対応】名前ではなく blocks{} へ入れる直前に
          // キーを一意化する (uniqueBlockKey) 方式にしたので、ここは従来どおり
          // 予約名をそのまま返してよい。
          if (rawName && /^\*(Model_Space|Paper_Space)\d*$/i.test(rawName)) return rawName;
          if (rawName && rawName.startsWith('*')) {
            return rawName + '_h' + handle.toString(16);
          }
          return rawName;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.133】blocks{} へ入れるときのキーを決める。
        //
        // DWG はオブジェクトをハンドルで識別するので、BLOCK_HEADER の名前は
        // 重複してよい。シートが複数ある図面では *Paper_Space という名前の
        // BLOCK_HEADER が複数存在し (実測: pumping_station に 2 つ)、名前を
        // そのままキーにすると後勝ちで上書きされ、2 枚目以降のシートが消えていた。
        //
        // 一意化の対象は用紙空間だけに絞る。ふつうのブロックは CadInsert が
        // 名前で引くので、勝手に別名にすると参照が切れる (用紙空間は INSERT の
        // 対象にならないので、この心配がない)。接尾辞は '#' + 連番。DXF 側の
        // *Paper_Space0 のような数字だけの接尾辞にすると、実在する別の
        // BLOCK_HEADER 名と衝突しうるので使わない。
        static uniqueBlockKey(blocks, name) {
          if (!Object.prototype.hasOwnProperty.call(blocks, name)) return name;
          if (!/^\*paper_space/i.test(name)) return name; // 従来どおり上書き
          for (let i = 2; i < 4096; i++) {
            const k = name + '#' + i;
            if (!Object.prototype.hasOwnProperty.call(blocks, k)) return k;
          }
          return name;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.133】BLOCK_CONTROL のハンドル列の末尾にある *PAPER_SPACE を
        // 解析対象の一覧へ足す。
        //
        // ODA の仕様では、BLOCK_CONTROL のハンドル列は entry を numEntries 個
        // 並べたあとに *MODEL_SPACE と *PAPER_SPACE の 2 つが続く。この末尾の 2 つは
        // entry 側には含まれない (実測: pumping_station は BLOCK_HEADER 41 個に対し
        // entry が 39 個)。0.132 まで entry ぶんしか読んでいなかったため、
        // 「現在のレイアウト」の用紙空間ブロックを一度も解析していなかった。
        //
        // *MODEL_SPACE のほうは parseModelSpaceEntities() が別途読むので足さない
        // (足しても parseBlocks() 側の *Model_Space 除外で落ちるだけ)。
        // 念のため entry 側に同じハンドルがあれば二重には足さない。
        static appendPaperSpaceHandle(hdrs, psH) {
          if (!psH) return;
          for (const h of hdrs)
            if (h === psH) return;
          hdrs.push(psH);
        }
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】mathacad Dwg2004Parser.isOverallPageViewport() の移植。
        // AutoCADが用紙空間に自動生成する「概要ページビューポート」(モデル空間の
        // 特定範囲ではなく、用紙全体をそのまま映すだけの特殊な最初のビューポート)を
        // 検出する。このビューポートはmodelCenter/modelHeightがpaperCenter/
        // paperHeightとほぼ一致するという特徴的なパターンを持つ(単位系の違いを
        // 吸収するため、用紙サイズの20%を閾値とする相対判定を使う)。
        static isOverallPageViewport(vp) {
          const dx = Math.abs(vp.modelCenter().x - vp.paperCenter().x);
          const dy = Math.abs(vp.modelCenter().y - vp.paperCenter().y);
          const dh = Math.abs(vp.modelHeight() - vp.paperHeight());
          const threshold = Math.max(1.0, Math.max(vp.paperWidth(), vp.paperHeight()) * 0.2);
          return dx < threshold && dy < threshold && dh < threshold;
        }
        // -------------------------------------------------------------------------------------------------
        static generateMagicSequence(len) {
          const m = new Uint8Array(len);
          let seed = 1;
          for (let i = 0; i < len; i++) {
            seed = Math.imul(seed, 0x343FD) + 0x269EC3 | 0;
            m[i] = (seed >>> 16) & 0xFF;
          }
          return m;
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.209】DXF の $DWGCODEPAGE (ANSI_932 のような Windows のコードページ) から文字コードの名前へ
        static dxfCharset(v) {
          const cp = String(v || '').trim().toUpperCase().replace('ANSI_', '');
          if (cp === 'UTF8' || cp === 'UTF-8') return 'utf-8';
          const win = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251',
            1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258' };
          if (/^\d+$/.test(cp)) return win[parseInt(cp, 10)] || 'windows-1252';
          if (cp === 'SJIS' || cp === 'SHIFT_JIS') return 'shift_jis';
          return 'windows-1252';
        }
        static getCharset(cp) {
          const m = {
            22: 'shift_jis',
            24: 'big5',
            25: 'euc-kr',
            28: 'windows-1250',
            29: 'windows-1251',
            30: 'windows-1252',
            31: 'gb2312',
            38: 'shift_jis',
            43: 'utf-8'
          };
          return m[cp] || 'windows-1252';
        }
        // -------------------------------------------------------------------------------------------------
        static extractString(bytes) {
          let len = 0;
          while (len < bytes.length && bytes[len] !== 0) len++;
          return new TextDecoder('windows-1252').decode(bytes.subarray(0, len));
        }
        // -------------------------------------------------------------------------------------------------
        static findSentinel(data, sentinel) {
          for (let i = 0; i <= data.length - sentinel.length; i++) {
            let match = true;
            for (let j = 0; j < sentinel.length; j++) {
              if (data[i + j] !== sentinel[j]) {
                match = false;
                break;
              }
            }
            if (match) return i;
          }
          return -1;
        }
        // -------------------------------------------------------------------------------------------------
        // 【変更 0.131】ハンドルは BigInt で扱う (readHandle のコメント参照)。
        // base には 0n や既存のハンドル(BigInt)が渡る。数値が混ざると BigInt との
        // 演算で TypeError になるので、ここで受け口を BigInt に揃えておく。
        static resolveHandle(ref, base) {
          const b = (typeof base === 'bigint') ? base : BigInt(base || 0);
          switch (ref.code) {
            case 2:
            case 3:
            case 4:
            case 5:
              return ref.offset;
            case 6:
              return b + 1n;
            case 8:
              return b - 1n;
            case 0xA:
              return b + ref.offset;
            case 0xC:
              return b - ref.offset;
            default:
              return ref.offset;
          }
        }
        // -------------------------------------------------------------------------------------------------
        // 【v0.90】256 色テーブルは AciColorTable へ移動した(呼び出しごとの再生成をやめた)。
        static dwgColor(index) { // mathacad/model/property/AciColorTable.java
          return AciColorTable.hex(index);
        }
        // -------------------------------------------------------------------------------------------------
        static dwgLineWeightToMm(lw) {
          const m = {
            0: 0,
            1: 0.05,
            2: 0.09,
            3: 0.13,
            4: 0.15,
            5: 0.18,
            6: 0.2,
            7: 0.25,
            8: 0.3,
            9: 0.35,
            10: 0.4,
            11: 0.5,
            12: 0.53,
            13: 0.6,
            14: 0.7,
            15: 0.8,
            16: 0.9,
            17: 1.0,
            18: 1.06,
            19: 1.2,
            20: 1.4,
            21: 1.58,
            22: 2.0,
            23: 2.11
          };
          // 【修正 v0.90】DWG/DXF の線幅コードには 29=ByLayer / 30=ByBlock / 31=既定
          // という特別値があり、未定義(-1)も含めて全て 0.25mm に潰していた。
          // これらは EntityProperties の LW_BY_LAYER(-1) / LW_BY_BLOCK(-2) /
          // LW_DEFAULT(-3) として返し、レイヤーの線幅にフォールバックできるようにする。
          if (lw === 29 || lw === -1) return EntityProperties.LW_BY_LAYER;
          if (lw === 30 || lw === -2) return EntityProperties.LW_BY_BLOCK;
          if (lw === 31 || lw === -3) return EntityProperties.LW_DEFAULT;
          if (lw < 0) return EntityProperties.LW_BY_LAYER;
          return m[lw] !== undefined ? m[lw] : 0.25;
        }
        // -------------------------------------------------------------------------------------------------
        static setEntityProps(entity, handle, layerName, colorIndex, lineTypeName, lineweight) {
          const lwMm = this.dwgLineWeightToMm(lineweight);
          // 【v0.90】DWG も ACI 番号のまま保持する (256=ByLayer / 0=ByBlock)
          entity._props = EntityProperties.of(handle.toString(16), layerName, CadColor.byIndex(colorIndex), lineTypeName, lwMm);
          return entity;
        }
        // -------------------------------------------------------------------------------------------------
        static parseHandlesSection(data, objMap) {
          const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
          let pos = 0;
          while (pos < data.length) {
            if (pos + 2 > data.length) break;
            const secSize = view.getUint16(pos, false);
            pos += 2;
            if (secSize === 2) break;
            // 【バグ修正】secSize はファイル由来の 16bit 値で、実際に残っている
            // データ長より大きいことがある。そのままだと下の do-while が
            // data[pos++] で範囲外(undefined)を読み続け、0 とみなした値で
            // ゴミのハンドルを objMap に登録してしまう。実データ長でクランプする。
            const endPos = Math.min(pos - 2 + secSize, data.length);
            // 【バグ修正 0.131】ハンドルと位置は「1バイト7ビットの可変長整数」の
            // 差分として積み上げるが、以前は `r |= (b & 0x7F) << s` と 32bit の
            // シフトで組み立てていた。5バイト目 (s=28) で上位ビットが符号ビットへ
            // 食い込むため、2^32 を超えるハンドルを持つファイルでは値が負数に化ける。
            // 0.119 で readHandle() を `<<8` から `*256` に直したのと全く同じ話で、
            // ハンドル表側だけ手当てが漏れていた。この 2 つは「表のキー」と
            // 「参照の解決先」なので、食い違うと参照が 1 つも引けなくなる
            // (実測: pumping_station.dwg で 13,394 件中 13,267 件のキーが負数になり、
            //  ブロック表もモデル空間も引けずに図面が真っ白になっていた。
            //  オブジェクト自身が持つ自己ハンドルと突き合わせて確認済み)。
            // 【変更 0.131】さらにハンドルは BigInt で積み上げる。実データに 2^53 を
            // 超えるハンドルが存在し (pumping_station は中央値 1.7e19)、数値のままだと
            // 別々のハンドルが同じ値に潰れて objMap のキーが衝突する。
            // 位置(lastLoc)は展開後のオブジェクト節の中の位置なので数値のままでよい。
            let lastHandle = 0n,
              lastLoc = 0;
            while (pos < endPos) {
              let r = 0n,
                mulB = 1n,
                b;
              do {
                b = data[pos++];
                r += BigInt(b & 0x7F) * mulB;
                mulB *= 128n;
              } while (b & 0x80);
              lastHandle += r;
              r = 0;
              let mul = 1;
              do {
                b = data[pos++];
                r += (b & 0x7F) * mul;
                mul *= 128;
              } while (b & 0x80);
              // 符号ビットは最終バイトの 0x40。その桁の重みは mul/2 になる。
              if (b & 0x40) r = -(r - mul / 2);
              lastLoc += r;
              // 位置が負・非現実的な値になったら、そのチャンクは信用せず打ち切る
              // (差分の積み上げなので、以降の値も連鎖して壊れているため)。
              // ハンドルは BigInt なので大きさの制限は要らない。
              if (!(lastHandle >= 0n && lastLoc >= 0 && lastLoc <= Number.MAX_SAFE_INTEGER)) break;
              objMap.set(lastHandle, lastLoc);
            }
            // 【変更 0.131】以前は記録を読み終えた位置から 2 バイト進めていた。
            // 記録がきれいに区切りで終わるファイルでは同じ結果になるが、
            // 上の打ち切りに入った場合や記録が境界をまたいだ場合に、次のチャンクの
            // 大きさを読む位置がずれる。チャンクの区切りで必ず同期し直す。
            pos = endPos + 2; // CRC
          }
        }
        // -------------------------------------------------------------------------------------------------
        static finishDocument(entities, blocks, layoutInfos, psHandles, objMap, layers) {
          DocumentPostProcessor.fillDimensionBlockText(entities, blocks);
          const referenced = DocumentPostProcessor.collectReferencedBlockNames(entities, blocks);
          const expanded = [...entities];
          DocumentPostProcessor.expandOrphanedDimensionBlocks(expanded, blocks, referenced);
          DocumentPostProcessor.deduplicateDimensionTexts(expanded);
          const paperLayouts = [];
          // 用紙サイズの推測 (Java側の inferPaperSize と同等のロジック)
          const inferPaperSize = (frameBounds) => {
            if (!frameBounds) return [0, 0, 0];
            const boundsW = frameBounds.width();
            const boundsH = frameBounds.height();
            const paperSizes = [
              [1189, 841],
              [841, 594],
              [594, 420],
              [420, 297],
              [297, 210]
            ];
            const w = Math.max(boundsW, boundsH);
            const h = Math.min(boundsW, boundsH);
            let bestScore = Infinity;
            let bestPaperW = 420,
              bestPaperH = 297;
            for (const size of paperSizes) {
              const printableW = size[0] - 40;
              const printableH = size[1] - 20;
              const score = Math.abs(printableW - w) + Math.abs(printableH - h);
              if (score < bestScore) {
                bestScore = score;
                bestPaperW = size[0];
                bestPaperH = size[1];
              }
            }
            if (boundsW >= boundsH) {
              return [bestPaperW, bestPaperH, 0];
            } else {
              return [bestPaperH, bestPaperW, 0];
            }
          };
          const entries = [];
          // blocks に格納されている *Paper_Space 系のブロックからペーパースペースを構築
          for (const [bName, blk] of Object.entries(blocks)) {
            if (!bName.toUpperCase().startsWith("*PAPER_SPACE")) continue;
            const psEnts = [];
            const viewports = [];
            // エンティティとビューポートを振り分け
            for (const e of blk.entities()) {
              if (e instanceof CadViewport) {
                // 【重大バグ修正】AutoCADが用紙空間に自動生成する「概要ページ
                // ビューポート」(モデル空間ではなく用紙全体をそのまま映す特殊な
                // 最初のビューポート)を除外する。以前はこれを通常のビューポートと
                // 区別せず全て含めていたため、実データ(3D_Gas_station.dwg・
                // Airport.dwg)で、この概要ビューポートのmodelCenter/modelHeightが
                // 用紙側の値とほぼ完全に一致する(本来のモデル空間座標を表して
                // いない)にも関わらずモデル空間全体をこの誤った基準で合成し、
                // 「1点から放射状に広がる」視覚的破損を引き起こしていた。
                // Java版のisOverallPageViewport()と同じ判定基準を移植する。
                //
                // 【重大バグ修正】さらに実データ(Little_Square.dwg)で、
                // paperCenterが正確に(0,0)という明らかに異常な値になっている
                // ビューポートを発見した。これは上記の「概要ページビューポート」
                // とは異なるパターン(modelCenterとは全く一致しない)だが、
                // paperHeight自体はmodelHeightと完全一致しており、用紙側の
                // 位置情報が正しく読み取れていない(未初期化のままゼロになって
                // いる)ことを示唆する。このようなビューポートも同様に除外しないと、
                // モデル空間全体を用紙原点付近に誤って合成し、他の正当な
                // ビューポートと重なって深刻な視覚的破損を引き起こす。
                const hasZeroPaperCenter = e.paperCenter().x === 0 && e.paperCenter().y === 0 &&
                  Math.abs(e.paperHeight() - e.modelHeight()) < 0.001;
                if (!DwgHelpers.isOverallPageViewport(e) && !hasZeroPaperCenter) {
                  viewports.push(e);
                }
              } else {
                psEnts.push(e);
              }
            }
            if (psEnts.length === 0 && viewports.length === 0) continue;
            let frameBounds = null;
            for (const e of psEnts) {
              const b = e.bounds();
              frameBounds = frameBounds ? frameBounds.expand(b) : b;
            }
            for (const v of viewports) {
              const b = v.paperBounds();
              frameBounds = frameBounds ? frameBounds.expand(b) : b;
            }
            if (!frameBounds) continue;
            let paperW, paperH, plotRotation, tabOrder;
            // 【変更 0.134】並び順とシート名を LAYOUT から取る。
            // LAYOUT が見つからなかったブロックは、これまでどおり見つけた順で
            // 後ろに並べる (10 万を足して、タブ順を持つものより必ず後にする)。
            const li = layoutInfos ? layoutInfos.get(bName) : null;
            tabOrder = li ? li.tab : (100000 + entries.length);
            // 【変更 0.135】用紙の実寸と回転を LAYOUT の実測値から取る。
            // 0.134 まではここで inferPaperSize() が「外接矩形に一番近い A 判」を
            // 当て推量していた。実データでは外れることが多く、たとえば
            // landscape_plan.dwg は 24×36inch (914.4×609.6mm) の図面なのに
            // A4 (297×210) と推測していた。LAYOUT が無いブロック
            // (タイトルブロック推定のフォールバックなど) は従来どおり推測を使う。
            let plotInfo = null;
            if (li && li.paperW > 0 && li.paperH > 0) {
              paperW = li.paperW;
              paperH = li.paperH;
              plotRotation = li.plotRot || 0;
              plotInfo = { units: li.units, margins: li.margins };
            } else {
              const inferred = inferPaperSize(frameBounds);
              paperW = inferred[0];
              paperH = inferred[1];
              plotRotation = inferred[2];
            }
            entries.push({
              tab: tabOrder,
              seq: entries.length, // タブ順が同じときに順番がぶれないように
              lay: new PaperLayout(psEnts, frameBounds, frameBounds, viewports,
                paperW, paperH, plotRotation, li ? li.name : "", plotInfo)
            });
          }
          // タブ順序でソートして追加
          entries.sort((a, b) => (a.tab - b.tab) || (a.seq - b.seq));
          for (const e of entries) {
            paperLayouts.push(e.lay);
          }
          if (paperLayouts.length === 0) {
            const fallback = DocumentPostProcessor.detectPaperLayout(blocks, referenced, new Set());
            if (fallback) paperLayouts.push(fallback);
          }
          // 【v0.91 重大バグ修正】ここで常に {"0": defaultLayer()} を渡していたため、
          // DWG のレイヤー情報(色・線種・線幅・表示状態)が全て捨てられていた。
          // パーサーが解析したレイヤー表があればそれを使う。
          const layerTable = (layers && Object.keys(layers).length) ? layers : {
            "0": CadLayer.defaultLayer()
          };
          // LAYER テーブルに載っていないレイヤー名をエンティティが参照している
          // 場合(壊れたファイル・外部参照など)も、レイヤー表示/非表示 UI が
          // 取りこぼさないよう既定値で登録しておく。
          const regLayer = (e) => {
            const ln = e && e._props ? e._props.layerName : null;
            if (ln && !layerTable[ln]) {
              layerTable[ln] = new CadLayer(ln, CadColor.byIndex(7), true, true, "", -1.0);
            }
          };
          for (const e of expanded) regLayer(e);
          for (const pl of paperLayouts) {
            for (const e of pl.entities()) regLayer(e);
          }
          return new CadDocument({}, layerTable, blocks, expanded, paperLayouts, {});
        }
      }
      // =================================================================================================
      // ====== DWG R2004 Parser ======
      /**
       * Parser for DWG R2004 (AC1018) file format.
       * <p>
       * Implements the container format from Chapter 4 of the ODA DWG specification,
       * with R2004-specific object data encoding (Chapter 20).
       * <p>
       * The R2004 format uses the same container format as R2010+ (encrypted file header,
       * section pages, LZ77 compression), but differs in object-level encoding:
       * <ul>
       *   <li>Object type encoded as BS (bitshort), not OT</li>
       *   <li>Object data includes RL (size in bits before handles)</li>
       *   <li>Strings are T (codepage-encoded), not TU (Unicode)</li>
       *   <li>No separate string/handle streams within objects</li>
       * </ul>
       */
      class Dwg2004Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2004Parser.java
        // -------------------------------------------------------------------------------------------------
        constructor(buffer) {
          super();
          this.fileBuffer = new DataView(buffer);
          this.data = new Uint8Array(buffer);
          this.sectionPages = [];
          this.objectMap = new Map();
          this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
          this.layerCtrl = 0n;
          this.ltypeCtrl = 0n;
          this.psBlockHandles = [];
          // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
          // parseBlocks() が埋め、parseLayoutInfos() が引く。
          this.psBlockKeyByHandle = new Map();
          this.objectsData = null;
          this.textCharset = 'windows-1252';
        }
        // -------------------------------------------------------------------------------------------------
        parse() {
          this.readFileHeader();
          const blocks = this.parseBlocks();
          const entities = this.parseModelSpaceEntities();
          // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。
          // LAYOUT から読んだシート名・タブ順をここで渡す。
          return DwgHelpers.finishDocument(entities, blocks,
            this.parseLayoutInfos(this.psBlockKeyByHandle),
            this.psBlockHandles, this.objectMap, this.parseLayers());
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Container Format (Chapter 4) ----
        readFileHeader() {
          // 4.1 R2004 File Header
          this.textCharset = DwgHelpers.getCharset(this.fileBuffer.getInt16(0x13, true));
          // Decrypt the 0x6C bytes at offset 0x80
          const magic = DwgHelpers.generateMagicSequence(0x6C);
          const decrypted = new Uint8Array(0x6C);
          for (let i = 0; i < 0x6C; i++) decrypted[i] = this.data[0x80 + i] ^ magic[i];
          const hdr = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
          // 【重大バグ修正】以前は0x44/0x48/0x50から読んでいたが、これは12バイトずれている。
          // 正しいレイアウト(ODA仕様 4.1節): 0x28=lastSectionPageId(4) 0x2C=lastSectionPageEndAddress(8)
          // 0x34=repeatedHeaderDataAddr(8) 0x3C=gapAmount(4) 0x40=sectionPageAmount(4)
          // 0x44=0x20固定値(4) 0x48=0x80固定値(4) 0x4C=0x40固定値(4)
          // 0x50=sectionPageMapId(4) 0x54=sectionPageMapAddress(8) 0x5C=sectionMapId(4)
          const pageMapId = hdr.getInt32(0x50, true);
          const pageMapAddr = hdr.getBigInt64(0x54, true);
          const secMapId = hdr.getInt32(0x5C, true);
          const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
          const mapBuf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
          let addr = 0x100,
            pos = 0;
          while (pos < mapData.length) {
            const pageNum = mapBuf.getInt32(pos, true);
            pos += 4;
            const secSize = mapBuf.getInt32(pos, true);
            pos += 4;
            if (pageNum <= 0 && pos + 16 <= mapData.length) pos += 16;
            this.sectionPages.push({
              id: pageNum,
              addr,
              size: secSize
            });
            addr += secSize;
          }
          const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
          const secMapData = this.readSystemSection(secMapPage.addr, 0x4163003B);
          this.readDataSectionMap(secMapData);
        }
        // -------------------------------------------------------------------------------------------------
        readSystemSection(offset, expectedType) {
          const type = this.fileBuffer.getInt32(offset, true);
          if (type !== expectedType) throw new Error("Invalid section type");
          const decSize = this.fileBuffer.getInt32(offset + 4, true);
          const compSize = this.fileBuffer.getInt32(offset + 8, true);
          return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
        }
        // -------------------------------------------------------------------------------------------------
        readDataSectionMap(mapData) {
          const buf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
          const numDesc = buf.getInt32(0, true);
          let pos = 20;
          // 修正: ヘッダーデータを遅延解析するために保持する変数を追加
          let headerData = null;
          for (let i = 0; i < numDesc; i++) {
            pos += 8; // Size of section (8バイト、未使用)をスキップ
            const pageCount = buf.getInt32(pos, true);
            pos += 4;
            const maxDecSize = buf.getInt32(pos, true);
            pos += 4;
            pos += 4; // 【重大バグ修正】不明な固定値フィールド(4バイト)のみをスキップする。
            // 以前はここで12バイト分スキップしていたため、本来compressedフラグを
            // 読むべき位置でsectionIdの値を誤って読んでおり(そしてセクション名の
            // 読み取り開始位置も4バイトずれて)、名前比較が一致せずファイル全体が
            // 読めなくなっていた。
            const comp = buf.getInt32(pos, true);
            pos += 4; // compressed
            pos += 4; // sectionId(未使用、スキップ)
            pos += 4; // encrypted(未使用、スキップ)
            const nameBytes = new Uint8Array(mapData.buffer, mapData.byteOffset + pos, 64);
            const name = DwgHelpers.extractString(nameBytes);
            pos += 64;
            if (name === "AcDb:AcDbObjects" || name === "AcDb:Handles" || name === "AcDb:Header") {
              const pages = [];
              let total = 0;
              for (let p = 0; p < pageCount; p++) {
                const pId = buf.getInt32(pos, true);
                pos += 4;
                const dSize = buf.getInt32(pos, true);
                pos += 12;
                const page = this.sectionPages.find(x => x.id === pId);
                const cData = this.data.subarray(page.addr + 32, page.addr + 32 + dSize);
                const dData = comp === 2 ? DwgDecompressor.decompress(cData, maxDecSize) : cData;
                pages.push(dData);
                total += dData.length;
              }
              const combined = new Uint8Array(total);
              let cOff = 0;
              for (const p of pages) {
                combined.set(p, cOff);
                cOff += p.length;
              }
              // 分岐処理を修正
              if (name === "AcDb:AcDbObjects") this.objectsData = combined;
              else if (name === "AcDb:Handles") DwgHelpers.parseHandlesSection(combined, this.objectMap);
              else if (name === "AcDb:Header") headerData = combined; // 即座に解析せず保持
            } else {
              pos += pageCount * 16;
            }
          }
          // 【重大バグ修正】以前はblockCtrl等を探すオブジェクトスキャンが
          // if(headerData)の中に誤って入れ子になっており、AcDb:Headerセクションが
          // 何らかの理由で読み取れない場合、このスキャン自体が実行されず
          // blockCtrl=0のままになっていた(実データ: building.dwgでモデル空間の
          // 全エンティティが見つからずentities=0になる原因だった)。
          // ヘッダー本体の解析(未使用のセンチネル検索のみ)とオブジェクトスキャンは
          // 本来無関係なので、スキャンは常に実行するよう分離する。
          if (headerData) {
            this.parseHeaderSection(headerData);
          } else {
            this.scanForControlObjects();
          }
        }
        // -------------------------------------------------------------------------------------------------
        parseHeaderSection(data) {
          const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
          let sPos = DwgHelpers.findSentinel(data, sentinel);
          if (sPos < 0) sPos = 0;
          else sPos += 16;
          this.scanForControlObjects();
        }
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】blockCtrl/layerCtrl/ltypeCtrlをオブジェクトマップ全体から
        // 探す処理を独立したメソッドに抽出(headerDataの有無に関わらず常に呼べるようにする)
        scanForControlObjects() {
          for (const [h, off] of this.objectMap.entries()) {
            if (off < 0 || off >= this.objectsData.length) continue;
            try {
              const r = this.createObjReader(off);
              const type = r.readBS();
              if (type === 48) this.blockCtrl = h;
              else if (type === 50) this.layerCtrl = h;
              else if (type === 56) this.ltypeCtrl = h;
            } catch (e) { ParseWarn.skip("Dwg2004Parser.scanForControlObjects", e); }
          }
        }
        // -------------------------------------------------------------------------------------------------
        createObjReader(offset) {
          // 【重大バグ修正】offsetがundefined/NaNの場合の無限ループを防止
          // (2007/2010版のcreateObjCtxと同じ原因)
          if (!Number.isInteger(offset) || offset < 0) {
            throw new Error("createObjReader: 無効なoffset(" + offset + ")");
          }
          const view = new DataView(this.objectsData.buffer, this.objectsData.byteOffset, this.objectsData.byteLength);
          let size = 0,
            shift = 0,
            word, pos = offset;
          do {
            word = view.getUint16(pos, true);
            pos += 2;
            size |= (word & 0x7FFF) << shift;
            shift += 15;
          } while (word & 0x8000);
          const r = new DwgBitReader(this.objectsData, pos * 8, (pos + size) * 8);
          r.setTextCharset(this.textCharset);
          return r;
        }
        // -------------------------------------------------------------------------------------------------
        parseBlocks() {
          const blocks = {};
          if (!this.blockCtrl) return blocks;
          try {
            const r = this.createObjReader(this.objectMap.get(this.blockCtrl));
            const start = r.position();
            r.readBS();
            const ds = r.readRL();
            r.readHandle();
            const eed = r.readBS();
            if (eed > 0) return blocks; // minimal skip
            const numReactors = r.readBL();
            const xD = r.readBit();
            const numEntries = r.readBL();
            r.positionSet(start + ds);
            r.readHandle();
            for (let i = 0; i < numReactors; i++) r.readHandle();
            if (!xD) r.readHandle();
            const hdrs = [];
            for (let i = 0; i < numEntries; i++) hdrs.push(DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl));
            const msH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
            const psH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
            if (psH) this.psBlockHandles.push(psH);
            // 【追加 0.133】末尾の *PAPER_SPACE も解析対象に入れる。詳細は
            // DwgHelpers.appendPaperSpaceHandle() のコメント。
            DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
            for (const h of hdrs) {
              if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
              const br = this.createObjReader(this.objectMap.get(h));
              const bst = br.position();
              if (br.readBS() !== 49) continue;
              const bds = br.readRL();
              br.readHandle();
              const beed = br.readBS();
              if (beed > 0) continue;
              const bReac = br.readBL();
              const bxD = br.readBit();
              const rawBName = br.readText();
              if (rawBName.startsWith("*Model_Space")) continue;
              // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
              // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
              // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
              // uniquifyAnonymousBlockNameのコメントを参照。
              const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
              br.readBit();
              br.readBS();
              br.readBit();
              br.readBit();
              br.readBit();
              br.readBit();
              br.readBit();
              br.readBit();
              const oCnt = br.readBL();
              const basePt = br.read3BD();
              br.readText();
              let c = 0,
                b;
              do {
                b = br.readUnsignedByte();
                c++;
              } while (c < 100 && b !== 0);
              br.positionSet(bst + bds);
              br.readHandle();
              for (let i = 0; i < bReac; i++) br.readHandle();
              if (!bxD) br.readHandle();
              br.readHandle();
              br.readHandle();
              const oHdrs = [];
              for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(br.readHandle(), h));
              const ents = [];
              for (const eh of oHdrs) {
                const ent = this.parseEntity(eh);
                if (ent) ents.push(ent);
              }
              // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前に
              // キーを一意化する (ふつうのブロックは従来どおり後勝ちの上書き)。
              const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
              blocks[bKey] = new CadBlock(bKey, new Point2D(basePt[0], basePt[1]), ents);
              // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える。
              // LAYOUT (シート名・タブ順) と結び付けるのに使う。
              if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
            }
          } catch (e) { ParseWarn.skip("Dwg2004Parser.parseBlocks", e); }
          return blocks;
        }
        // -------------------------------------------------------------------------------------------------
        parseModelSpaceEntities() {
          const ents = [];
          if (!this.blockCtrl) return ents;
          try {
            const r = this.createObjReader(this.objectMap.get(this.blockCtrl));
            const start = r.position();
            r.readBS();
            const ds = r.readRL();
            r.readHandle();
            const eed = r.readBS();
            if (eed > 0) return ents;
            const numReactors = r.readBL();
            const xD = r.readBit();
            const numEntries = r.readBL();
            r.positionSet(start + ds);
            r.readHandle();
            for (let i = 0; i < numReactors; i++) r.readHandle();
            if (!xD) r.readHandle();
            for (let i = 0; i < numEntries; i++) r.readHandle();
            const msH = DwgHelpers.resolveHandle(r.readHandle(), this.blockCtrl);
            const br = this.createObjReader(this.objectMap.get(msH));
            const bst = br.position();
            br.readBS();
            const bds = br.readRL();
            br.readHandle();
            const beed = br.readBS();
            if (beed > 0) return ents;
            const bReac = br.readBL();
            const bxD = br.readBit();
            br.readText();
            br.readBit();
            br.readBS();
            br.readBit();
            br.readBit();
            br.readBit();
            br.readBit();
            br.readBit();
            br.readBit();
            const oCnt = br.readBL();
            br.read3BD();
            br.readText();
            let c = 0,
              b;
            do {
              b = br.readUnsignedByte();
              c++;
            } while (c < 100 && b !== 0);
            br.positionSet(bst + bds);
            br.readHandle();
            for (let i = 0; i < bReac; i++) br.readHandle();
            if (!bxD) br.readHandle();
            br.readHandle();
            br.readHandle();
            const oHdrs = [];
            for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(br.readHandle(), msH));
            for (const eh of oHdrs) {
              const ent = this.parseEntity(eh);
              if (ent) ents.push(ent);
            }
          } catch (e) { ParseWarn.skip("Dwg2004Parser.parseModelSpaceEntities", e); }
          return ents;
        }
        // -------------------------------------------------------------------------------------------------
        parseEntity(h) {
          if (!this.objectMap.has(h)) return null;
          try {
            const r = this.createObjReader(this.objectMap.get(h));
            const objectDataStart = r.position();
            const type = r.readBS();
            const ds = r.readRL();
            const selfH = DwgHelpers.resolveHandle(r.readHandle(), 0n);
            let eed = r.readBS();
            while (eed > 0) {
              r.readHandle();
              r.skip(eed * 8);
              eed = r.readBS();
            }
            if (r.readBit()) {
              const gSize = r.readRL();
              r.skip(gSize * 8);
            }
            const mode = r.readBB(),
              reac = r.readBL(),
              xD = r.readBit(),
              col = r.readENC();
            r.readBD();
            const ltF = r.readBB(),
              plF = r.readBB();
            r.readBS();
            const lw = r.readUnsignedByte();
            // 図形固有データを解析(この時点ではレイヤー"0"・線種"CONTINUOUS"の仮値)
            let entity = this.parseEntityCommon(r, type, selfH, col, lw);
            if (!entity) return null;
            // 【機能追加】ハンドルストリーム(objectDataStart+ds)にジャンプし、
            // 所有者・リアクター・XDictionary・レイヤー・線種・プロットスタイルの
            // 各ハンドルを読み、レイヤー名・線種名を正しく解決する
            r.positionSet(objectDataStart + ds);
            const hasOwner = (mode === 0);
            if (hasOwner) r.readHandle();
            for (let i = 0; i < reac; i++) r.readHandle();
            if (!xD) r.readHandle();
            const layerHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
            const layerName = this.resolveLayerName(layerHandle);
            let lineTypeName = "";
            if (ltF === 3) {
              const ltHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              lineTypeName = this.resolveLineTypeName(ltHandle);
            }
            if (plF === 3) r.readHandle();
            entity = DwgHelpers.setEntityProps(entity, selfH, layerName, col, lineTypeName, lw);
            // CadInsertはハンドルストリームの続きにブロックヘッダーハンドルを持つ
            // (属性付きの場合は所有ATTRIBハンドル群+SEQENDハンドルが先に入る)
            if (entity instanceof CadInsert && type === 7) {
              if (this.insertHasAttribs) {
                for (let i = 0; i < (this.insertOwnedObjectCount || 0); i++) r.readHandle();
                r.readHandle(); // SEQENDハンドル
              }
              const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadInsert(blockName, entity.insertionPoint(), entity.xScale(), entity.yScale(), entity.rotation(), entity.properties());
              }
            }
            // CadDimensionも同様にDIMSTYLEハンドル+BLOCK_HEADERハンドルを持つ
            if (entity instanceof CadDimension && type >= 20 && type <= 26) {
              r.readHandle(); // DIMSTYLEハンドル(スキップ)
              const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadDimension(blockName, entity.definitionPoint(), entity.textMidpoint(), entity.featurePoint1(), entity.featurePoint2(), entity.dimensionType(), entity.dimensionText(), entity.actualMeasurement(), entity.dimRotation(), entity.properties(), entity.txtH, entity.txtRot);
              }
            }
            return entity;
          } catch (e) {
            return null;
          }
        }
      }
      // =================================================================================================
      // ====== DWG R2007 Parser ======
      /**
       * Parser for DWG R2007 (AC1021) file format.
       * <p>
       * Implements the R2007-specific container format based on LibreDWG's decode_r2007.c:
       * <ul>
       *   <li>Reed-Solomon de-interleaving (not XOR magic) for the file header at 0x80</li>
       *   <li>R2007-specific LZ77 decompression with byte reordering</li>
       *   <li>Pages start at offset 0x480</li>
       *   <li>System pages use RS(255,239), data pages use RS(255,251)</li>
       *   <li>Section names are UTF-16LE</li>
       * </ul>
       * <p>
       * Object-level encoding (Chapter 20):
       * <ul>
       *   <li>Object type encoded as BS (bitshort), not OT</li>
       *   <li>Object data includes RL (size in bits before handles)</li>
       *   <li>Strings are TU (UTF-16LE Unicode), not T (codepage-encoded)</li>
       *   <li>No separate string/handle streams within objects</li>
       *   <li>Entity common data includes materialFlags (BB) and shadowFlags (RC)</li>
       * </ul>
       */
      class Dwg2007Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2007Parser.java
        // -------------------------------------------------------------------------------------------------
        constructor(buffer) {
          super();
          this.fileBuffer = new DataView(buffer);
          this.data = new Uint8Array(buffer);
          this.pagesMap = new Map();
          this.sectionInfos = [];
          this.objectMap = new Map();
          this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
          this.layerCtrl = 0n; // 【v0.91】

          this.psBlockHandles = [];
          // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
          // parseBlocks() が埋め、parseLayoutInfos() が引く。
          this.psBlockKeyByHandle = new Map();
          this.objectsData = null;
        }
        // -------------------------------------------------------------------------------------------------
        parse() {
          this.readFileHeader();
          const blocks = this.parseBlocks();
          const entities = this.parseModelSpaceEntities();
          // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。
          // LAYOUT から読んだシート名・タブ順をここで渡す。
          return DwgHelpers.finishDocument(entities, blocks,
            this.parseLayoutInfos(this.psBlockKeyByHandle),
            this.psBlockHandles, this.objectMap, this.parseLayers());
        }
        // -------------------------------------------------------------------------------------------------
        // ==== R2007 Container Format ====
        // ---- RS de-interleaving ----
        /**
         * Reed-Solomon de-interleaving (NOT real error correction -- just byte reordering).
         * dst[i * dataSize + j] = src[i + j * blockCount]
         */
        static decodeRs(src, blocks, size) {
          const dst = new Uint8Array(blocks * size);
          for (let i = 0; i < blocks; i++) {
            let b = i;
            for (let j = 0; j < size; j++) {
              if (b < src.length) dst[i * size + j] = src[b];
              b += blocks;
            }
          }
          return dst;
        }
        // -------------------------------------------------------------------------------------------------
        // ---- R2007 Decompression (translated from LibreDWG decode_r2007.c) ----
        /**
         * R2007-specific LZ77 decompression with byte reordering.
         * Faithfully translated from LibreDWG's decompress_r2007() in decode_r2007.c.
         * <p>
         * Uses mutable int arrays for src/dst positions to simulate C pointer arithmetic.
         */
        static decompressR2007(src, dstSize) {
          const dst = new Uint8Array(dstSize);
          let si = 0,
            di = 0;
          if (src.length < 2 || dstSize === 0) return dst;
          let op = src[si++];
          let len = 0;
          if ((op & 0xF0) === 0x20) {
            // 【重大バグ修正】Java版は length を読む前に2バイトスキップしている
            // (si += 2)。この処理が欠落していたため、最初から2バイトずれた
            // 位置を読んでおり、R2007形式のファイルヘッダー解凍が常に破綻していた。
            si += 2;
            len = src[si++] & 7;
            if (len === 0) return dst;
          }
          const readLit = () => {
            let l = op + 8;
            if (l === 0x17) {
              if (si >= src.length) return l;
              let n = src[si++];
              l += n;
              if (n === 0xFF) {
                do {
                  if (si + 1 >= src.length) break;
                  n = src[si++] | (src[si++] << 8);
                  l += n;
                } while (n === 0xFFFF);
              }
            }
            return l;
          };
          const copyMap = [
            [],
            [0],
            [1, 0],
            [2, 1, 0],
            [0, 1, 2, 3],
            [4, 0, 1, 2, 3],
            [5, 1, 2, 3, 4, 0],
            [6, 5, 1, 2, 3, 4, 0],
            [0, 1, 2, 3, 4, 5, 6, 7],
            [8, 0, 1, 2, 3, 4, 5, 6, 7],
            [9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
            [10, 9, 1, 2, 3, 4, 5, 6, 7, 8, 0],
            [8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
            [12, 8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7],
            [13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
            [14, 13, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 0],
            [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [9, 10, 11, 12, 13, 14, 15, 16, 8, 0, 1, 2, 3, 4, 5, 6, 7],
            [17, 9, 10, 11, 12, 13, 14, 15, 16, 1, 2, 3, 4, 5, 6, 7, 8, 0],
            [18, 17, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [22, 21, 20, 16, 17, 18, 19, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [26, 25, 17, 18, 19, 20, 21, 22, 23, 24, 16, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [29, 28, 24, 25, 26, 27, 16, 17, 18, 19, 20, 21, 22, 23, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7],
            [30, 26, 27, 28, 29, 18, 19, 20, 21, 22, 23, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17, 2, 3, 4, 5, 6, 7, 8, 9, 1, 0]
          ];
          while (si < src.length) {
            if (len === 0) len = readLit();
            if (di + len > dstSize || si + len > src.length) len = Math.min(dstSize - di, src.length - si);
            if (len <= 0) break;
            while (len >= 32) {
              dst.set(src.subarray(si + 24, si + 32), di);
              dst.set(src.subarray(si + 16, si + 24), di + 8);
              dst.set(src.subarray(si + 8, si + 16), di + 16);
              dst.set(src.subarray(si, si + 8), di + 24);
              si += 32;
              di += 32;
              len -= 32;
            }
            if (len > 0) {
              const m = copyMap[len];
              for (let k = 0; k < len; k++) dst[di + k] = src[si + m[k]];
              si += len;
              di += len;
              len = 0;
            }
            if (si >= src.length) break;
            op = src[si++];
            let off = 0,
              iLen = 0;
            const rI = () => {
              switch (op >> 4) {
                case 0:
                  iLen = (op & 0xF) + 0x13;
                  off = src[si++];
                  op = src[si++];
                  iLen += ((op >> 3) & 0x10);
                  off += ((op & 0x78) << 5) + 1;
                  break;
                case 1:
                  iLen = (op & 0xF) + 3;
                  off = src[si++];
                  op = src[si++];
                  off += ((op & 0xF8) << 5) + 1;
                  break;
                case 2:
                  off = src[si++] | (src[si++] << 8);
                  iLen = op & 7;
                  if ((op & 8) === 0) {
                    op = src[si++];
                    iLen += (op & 0xF8);
                  } else {
                    off++;
                    iLen += (src[si++] << 3);
                    op = src[si++];
                    iLen += ((op & 0xF8) << 8) + 0x100;
                  }
                  break;
                default:
                  iLen = op >> 4;
                  off = op & 0xF;
                  op = src[si++];
                  off += ((op & 0xF8) << 1) + 1;
                  break;
              }
            };
            rI();
            while (true) {
              if (di + iLen > dstSize) iLen = dstSize - di;
              if (iLen <= 0 || off > di) break;
              let ref = di - off;
              for (let k = 0; k < iLen; k++) dst[di + k] = dst[ref + k];
              di += iLen;
              len = op & 7;
              if (len !== 0 || si >= src.length) break;
              op = src[si++];
              if ((op >> 4) === 0) break;
              if ((op >> 4) === 0xF) op &= 0xF;
              rI();
            }
          }
          return dst;
        }
        // -------------------------------------------------------------------------------------------------
        // ---- R2007 File Header ----
        readFileHeader() {
          // Read 0x3D8 bytes at offset 0x80
          // RS de-interleave with blockCount=3, dataSize=239 -> 717 bytes
          const rsDec = Dwg2007Parser.decodeRs(this.data.subarray(0x80, 0x80 + 0x3D8), 3, 239);
          // First 32 bytes of decoded data:
          // seqCrc(8), seqKey(8), comprCrc(8), comprLen(4), len2(4)
          const hdr = new DataView(rsDec.buffer, rsDec.byteOffset, rsDec.byteLength);
          const compL = hdr.getInt32(24, true);
          const fhData = compL > 0 ? Dwg2007Parser.decompressR2007(rsDec.subarray(32, 32 + compL), 272) : rsDec.subarray(32, 304);
          const fh = new DataView(fhData.buffer, fhData.byteOffset, fhData.byteLength);
          const pMapOff = fh.getBigInt64(56, true),
            pMapC = fh.getBigInt64(80, true),
            pMapU = fh.getBigInt64(88, true);
          const pMapCorr = fh.getBigInt64(24, true);
          const secMapId = fh.getBigInt64(192, true),
            secMapC = fh.getBigInt64(176, true),
            secMapU = fh.getBigInt64(200, true),
            secMapCorr = fh.getBigInt64(216, true);
          const pMapData = this.readSystemPage(pMapC, pMapU, pMapCorr, 0x480 + Number(pMapOff));
          const pb = new DataView(pMapData.buffer, pMapData.byteOffset, pMapData.byteLength);
          let cOff = 0x480;
          for (let i = 0; i < pb.byteLength; i += 16) {
            const s = pb.getBigInt64(i, true),
              id = pb.getBigInt64(i + 8, true);
            if (s <= 0 && id <= 0) break;
            if (id > 0) this.pagesMap.set(Number(id), {
              s,
              off: cOff
            });
            cOff += Number(s);
          }
          const secMapData = this.readSystemPage(secMapC, secMapU, secMapCorr, this.pagesMap.get(Number(secMapId)).off);
          const sb = new DataView(secMapData.buffer, secMapData.byteOffset, secMapData.byteLength);
          let p = 0;
          let headerData = null; // 【重大バグ修正】ループ外のif(headerData)で参照するため、ここで宣言する
          while (p + 64 <= sb.byteLength) {
            const nLen = sb.getBigInt64(p + 32, true),
              pCnt = sb.getBigInt64(p + 56, true);
            p += 64;
            if (nLen < 0 || nLen > 1024) break; // 明らかに不正な値のみ本当に打ち切る
            if (nLen === 0) continue; // 【重大バグ修正】name長0・ページ数0の空(未使用)エントリは
            // リストの終端ではなくスキップ対象。実データ(building.dwg)で、この空エントリの
            // 直後にAcDb:Header等の本来のセクションが続くケースを確認した。
            const nameBytes = new Uint8Array(secMapData.buffer, secMapData.byteOffset + p, Number(nLen));
            const sName = new TextDecoder('utf-16le').decode(nameBytes).replace(/\0/g, '');
            p += Number(nLen);
            const pages = [];
            for (let k = 0; k < Number(pCnt); k++) {
              pages.push({
                pId: Number(sb.getBigInt64(p + 16, true)),
                uSize: Number(sb.getBigInt64(p + 24, true)),
                cSize: Number(sb.getBigInt64(p + 32, true))
              });
              p += 56;
            }
            if (sName === "AcDb:AcDbObjects") this.objectsData = this.readDataSection(pages);
            else if (sName === "AcDb:Handles") DwgHelpers.parseHandlesSection(this.readDataSection(pages), this.objectMap);
            else if (sName === "AcDb:Header") headerData = this.readDataSection(pages);
          }
          // 【重大バグ修正】以前はblockCtrlを探すオブジェクトスキャンがif(headerData)の
          // 中に誤って入れ子になっており、AcDb:Headerセクションが読み取れない場合に
          // スキャン自体が実行されなかった(実データ: building.dwgでentities=0になる
          // 原因だった)。ヘッダー本体の解析(未使用のセンチネル検索)とは無関係な
          // ので、スキャンは常に実行する。
          if (headerData) {
            const hd = headerData;
            const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
            let sPos = DwgHelpers.findSentinel(hd, sentinel);
            if (sPos < 0) sPos = 0;
            else sPos += 16;
          }
          for (const [h, off] of this.objectMap.entries()) {
            try {
              const ctx = this.createObjCtx(off);
              if (ctx.type === 48) this.blockCtrl = h;
              // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
              // R2007/R2010 では parseLayers() が起動すらできなかった。
              else if (ctx.type === 50) this.layerCtrl = h;
            } catch (e) { ParseWarn.skip("Dwg2007Parser.readFileHeader", e); }
          }
        }
        // -------------------------------------------------------------------------------------------------
        readSystemPage(sComp, sUncomp, repeat, fileOff) {
          const peSize = ((Number(sComp) + 7) & ~7) * Number(repeat);
          const bc = Math.floor((peSize + 238) / 239);
          const rsSize = (bc * 255 + 7) & ~7;
          const rsData = this.data.subarray(fileOff, fileOff + rsSize);
          const peData = Dwg2007Parser.decodeRs(rsData, bc, 239);
          return Number(sComp) < Number(sUncomp) ? Dwg2007Parser.decompressR2007(peData.subarray(0, Number(sComp)), Number(sUncomp)) : peData.subarray(0, Number(sUncomp));
        }
        // -------------------------------------------------------------------------------------------------
        readDataSection(pages) {
          const bufs = [];
          let tot = 0;
          for (const p of pages) {
            const phys = this.pagesMap.get(p.pId);
            if (!phys) continue;
            const peSize = (p.cSize + 7) & ~7;
            const bc = Math.floor((peSize + 250) / 251);
            const rsSize = (bc * 255 + 7) & ~7;
            const rsData = this.data.subarray(phys.off, phys.off + rsSize);
            const peData = Dwg2007Parser.decodeRs(rsData, bc, 251);
            const d = p.cSize < p.uSize ? Dwg2007Parser.decompressR2007(peData.subarray(0, p.cSize), p.uSize) : peData.subarray(0, p.uSize);
            bufs.push(d);
            tot += d.length;
          }
          const out = new Uint8Array(tot);
          let c = 0;
          for (const b of bufs) {
            out.set(b, c);
            c += b.length;
          }
          return out;
        }
        // -------------------------------------------------------------------------------------------------
        // 【機能追加】resolveLayerName等のオブジェクト検査用に、type/dsを一切
        // 読み進めない「素の」リーダーを返す。createObjCtxはtype+dsまで読み進めて
        // しまうため(エンティティ解析フローでは都合が良いが)、オブジェクト種別を
        // 自分で読みたい呼び出し元には不向き。サイズデコード処理のみを共有する。
        createRawObjectReader(offset) {
          if (!Number.isInteger(offset) || offset < 0) {
            throw new Error("createRawObjectReader: 無効なoffset(" + offset + ")");
          }
          const view = new DataView(this.objectsData.buffer, this.objectsData.byteOffset, this.objectsData.byteLength);
          let size = 0,
            shift = 0,
            word, pos = offset;
          do {
            word = view.getUint16(pos, true);
            pos += 2;
            size |= (word & 0x7FFF) << shift;
            shift += 15;
          } while (word & 0x8000);
          return new DwgBitReader(this.objectsData, pos * 8, (pos + size) * 8);
        }
        // -------------------------------------------------------------------------------------------------
        createObjCtx(offset) {
          // 【重大バグ修正】offsetがundefined/NaNの場合、DataView.getUint16等が
          // 暗黙的に0へ変換してしまい、pos(=offset+2など)がNaNになっても
          // 同じ理由で常にオフセット0を読み続けるため、サイズ用の
          // do...whileループが終了条件(高位ビット)を満たす限り無限ループに陥る。
          // (実データで確認: 無効ハンドル0を誤って解決しようとして発生)
          if (!Number.isInteger(offset) || offset < 0) {
            throw new Error("createObjCtx: 無効なoffset(" + offset + ")");
          }
          const view = new DataView(this.objectsData.buffer, this.objectsData.byteOffset, this.objectsData.byteLength);
          let size = 0,
            shift = 0,
            word, pos = offset;
          do {
            word = view.getUint16(pos, true);
            pos += 2;
            size |= (word & 0x7FFF) << shift;
            shift += 15;
          } while (word & 0x8000);
          const dataStartBit = pos * 8,
            dataEndBit = (pos + size) * 8;
          const r = new DwgBitReader(this.objectsData, dataStartBit, dataEndBit);
          const type = r.readBS();
          const ds = r.readRL();
          // 【重大バグ修正】以前は境界チェックを一切行わずhasStringsBitPosの
          // ビットを読んでいたため、ds(dataSizeBits)が実際のオブジェクトサイズと
          // 矛盾する場合に範囲外のビット位置を参照し、文字列ストリームの検出が
          // 誤動作していた(実データ: BLOCK_HEADER等のstringReaderが常にnullに
          // なり、ブロック名が解決できなかった)。mathacad Dwg2007Parser.java の
          // 完全な境界チェック(hasStringsBitPos/rsBitPos/hiRsBitPos/
          // stringStreamStartBitそれぞれ)を移植する。
          let str = null;
          const hasStringsBitPos = dataStartBit + ds - 1;
          if (hasStringsBitPos > dataStartBit && hasStringsBitPos < dataEndBit) {
            const hasStringStream = ((this.objectsData[hasStringsBitPos >> 3] >> (7 - (hasStringsBitPos & 7))) & 1) === 1;
            if (hasStringStream) {
              const rsBitPos = hasStringsBitPos - 16;
              if (rsBitPos >= dataStartBit) {
                const sizeReader = new DwgBitReader(this.objectsData, rsBitPos, hasStringsBitPos);
                let strDataSize = sizeReader.readUnsignedRS();
                let sizeInfoBits = 17; // 16ビットRS + フラグ1ビット
                if (strDataSize & 0x8000) {
                  const hiRsBitPos = rsBitPos - 16;
                  if (hiRsBitPos >= dataStartBit) {
                    const hiReader = new DwgBitReader(this.objectsData, hiRsBitPos, rsBitPos);
                    const hiSize = hiReader.readUnsignedRS();
                    strDataSize = (strDataSize & 0x7FFF) | (hiSize << 15);
                    sizeInfoBits += 16;
                  }
                }
                const stringStreamEndBit = dataStartBit + ds - sizeInfoBits;
                const stringStreamStartBit = stringStreamEndBit - strDataSize;
                if (stringStreamStartBit >= dataStartBit && stringStreamStartBit < stringStreamEndBit) {
                  str = new DwgBitReader(this.objectsData, stringStreamStartBit, stringStreamEndBit);
                }
              }
            }
          }
          return {
            reader: r,
            stringReader: str,
            type,
            ds,
            start: pos * 8
          };
        }
        // -------------------------------------------------------------------------------------------------
        parseBlocks() {
          const blocks = {};
          if (!this.blockCtrl) return blocks;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
            ctx.reader.readHandle();
            let eed = ctx.reader.readBS();
            while (eed > 0) {
              ctx.reader.readHandle();
              ctx.reader.skip(eed * 8);
              eed = ctx.reader.readBS();
            }
            const nReac = ctx.reader.readBL();
            const xD = ctx.reader.readBit();
            const nEnt = ctx.reader.readBL();
            ctx.reader.positionSet(ctx.start + ctx.ds);
            ctx.reader.readHandle();
            for (let i = 0; i < nReac; i++) ctx.reader.readHandle();
            if (!xD) ctx.reader.readHandle();
            const hdrs = [];
            for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl));
            // 【追加 0.133】末尾は *MODEL_SPACE, *PAPER_SPACE の順。
            const msH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
            const psH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
            if (psH) this.psBlockHandles.push(psH);
            DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
            for (const h of hdrs) {
              if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
              const bCtx = this.createObjCtx(this.objectMap.get(h));
              if (bCtx.type !== 49) continue;
              bCtx.reader.readHandle();
              let beed = bCtx.reader.readBS();
              while (beed > 0) {
                bCtx.reader.readHandle();
                bCtx.reader.skip(beed * 8);
                beed = bCtx.reader.readBS();
              }
              const bnReac = bCtx.reader.readBL();
              const bxD = bCtx.reader.readBit();
              const rawBName = bCtx.stringReader ? bCtx.stringReader.readTU() : "";
              if (rawBName.startsWith("*Model_Space")) continue;
              // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
              // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
              // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
              // uniquifyAnonymousBlockNameのコメントを参照。
              const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              const oCnt = bCtx.reader.readBL();
              const basePt = bCtx.reader.read3BD();
              bCtx.reader.positionSet(bCtx.start + bCtx.ds);
              bCtx.reader.readHandle();
              for (let i = 0; i < bnReac; i++) bCtx.reader.readHandle();
              if (!bxD) bCtx.reader.readHandle();
              bCtx.reader.readHandle();
              bCtx.reader.readHandle();
              const oHdrs = [];
              for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.reader.readHandle(), h));
              const ents = [];
              for (const eh of oHdrs) {
                const ent = this.parseEntity(eh);
                if (ent) ents.push(ent);
              }
              // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前に
              // キーを一意化する (ふつうのブロックは従来どおり後勝ちの上書き)。
              const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
              blocks[bKey] = new CadBlock(bKey, new Point2D(basePt[0], basePt[1]), ents);
              // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える。
              // LAYOUT (シート名・タブ順) と結び付けるのに使う。
              if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
            }
          } catch (e) { ParseWarn.skip("Dwg2007Parser.parseBlocks", e); }
          return blocks;
        }
        // -------------------------------------------------------------------------------------------------
        parseModelSpaceEntities() {
          const ents = [];
          if (!this.blockCtrl) return ents;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
            ctx.reader.readHandle();
            let eed = ctx.reader.readBS();
            while (eed > 0) {
              ctx.reader.readHandle();
              ctx.reader.skip(eed * 8);
              eed = ctx.reader.readBS();
            }
            const nReac = ctx.reader.readBL();
            const xD = ctx.reader.readBit();
            const nEnt = ctx.reader.readBL();
            ctx.reader.positionSet(ctx.start + ctx.ds);
            ctx.reader.readHandle();
            for (let i = 0; i < nReac; i++) ctx.reader.readHandle();
            if (!xD) ctx.reader.readHandle();
            for (let i = 0; i < nEnt; i++) ctx.reader.readHandle();
            const msH = DwgHelpers.resolveHandle(ctx.reader.readHandle(), this.blockCtrl);
            const bCtx = this.createObjCtx(this.objectMap.get(msH));
            bCtx.reader.readHandle();
            let beed = bCtx.reader.readBS();
            while (beed > 0) {
              bCtx.reader.readHandle();
              bCtx.reader.skip(beed * 8);
              beed = bCtx.reader.readBS();
            }
            const bnReac = bCtx.reader.readBL();
            const bxD = bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            const oCnt = bCtx.reader.readBL();
            bCtx.reader.read3BD();
            bCtx.reader.positionSet(bCtx.start + bCtx.ds);
            bCtx.reader.readHandle();
            for (let i = 0; i < bnReac; i++) bCtx.reader.readHandle();
            if (!bxD) bCtx.reader.readHandle();
            bCtx.reader.readHandle();
            bCtx.reader.readHandle();
            const oHdrs = [];
            for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.reader.readHandle(), msH));
            for (const eh of oHdrs) {
              const ent = this.parseEntity(eh);
              if (ent) ents.push(ent);
            }
          } catch (e) { ParseWarn.skip("Dwg2007Parser.parseModelSpaceEntities", e); }
          return ents;
        }
        // -------------------------------------------------------------------------------------------------
        parseEntity(h) {
          if (!this.objectMap.has(h)) return null;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(h));
            const r = ctx.reader;
            // 2007固有のエンティティヘッダ読み込み
            const selfH = DwgHelpers.resolveHandle(r.readHandle(), 0n);
            let eed = r.readBS();
            while (eed > 0) {
              r.readHandle();
              r.skip(eed * 8);
              eed = r.readBS();
            }
            if (r.readBit()) {
              const gSize = r.readRL();
              r.skip(gSize * 8);
            }
            const mode = r.readBB(),
              reac = r.readBL(),
              xD = r.readBit(),
              col = r.readENC();
            r.readBD();
            const ltF = r.readBB(),
              plF = r.readBB();
            const matF = r.readBB();
            const shF = r.readUnsignedByte();
            r.readBS();
            const lw = r.readUnsignedByte();
            // 共通の図形解析ロジックへ委譲(2007では文字列読み取りにctx.stringReaderを渡す)
            let entity = this.parseEntityCommon(r, ctx.type, selfH, col, lw, ctx.stringReader, false);
            if (!entity) return null;
            // 【機能追加】ハンドルストリーム(ctx.start+ctx.ds)にジャンプし、レイヤー名・
            // 線種名を正しく解決する(以前はこの部分が欠落していた)
            r.positionSet(ctx.start + ctx.ds);
            const hasOwner = (mode === 0);
            if (hasOwner) r.readHandle();
            for (let i = 0; i < reac; i++) r.readHandle();
            if (!xD) r.readHandle();
            const layerHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
            const layerName = this.resolveLayerName(layerHandle);
            let lineTypeName = "";
            if (ltF === 3) {
              const ltHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              lineTypeName = this.resolveLineTypeName(ltHandle);
            }
            if (plF === 3) r.readHandle();
            if (matF === 3) r.readHandle(); // R2007+: マテリアルハンドル
            if (shF === 3) r.readHandle(); // R2007+: シャドウハンドル
            entity = DwgHelpers.setEntityProps(entity, selfH, layerName, col, lineTypeName, lw);
            // CadInsert/CadDimensionのブロック名解決(Dwg2004Parserと同様のロジック)
            if (entity instanceof CadInsert && ctx.type === 7) {
              if (this.insertHasAttribs) {
                for (let i = 0; i < (this.insertOwnedObjectCount || 0); i++) r.readHandle();
                r.readHandle(); // SEQENDハンドル
              }
              const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadInsert(blockName, entity.insertionPoint(), entity.xScale(), entity.yScale(), entity.rotation(), entity.properties());
              }
            }
            if (entity instanceof CadDimension && ctx.type >= 20 && ctx.type <= 26) {
              r.readHandle(); // DIMSTYLEハンドル(スキップ)
              const blockHeaderHandle = DwgHelpers.resolveHandle(r.readHandle(), selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadDimension(blockName, entity.definitionPoint(), entity.textMidpoint(), entity.featurePoint1(), entity.featurePoint2(), entity.dimensionType(), entity.dimensionText(), entity.actualMeasurement(), entity.dimRotation(), entity.properties(), entity.txtH, entity.txtRot);
              }
            }
            return entity;
          } catch (e) {
            return null;
          }
        }
      }
      // =================================================================================================
      // ====== DWG R2010 Parser ======
      /**
       * Parser for DWG R2010+ (AC1024/AC1027/AC1032) file format.
       * <p>
       * The R2010+ format shares the same container format as R2004 (encrypted file header,
       * section pages, LZ77 compression), but differs in object-level encoding:
       * <ul>
       *   <li>Object data split into 3 streams: data, string, handle</li>
       *   <li>Strings are TU (UTF-16LE), not T (codepage-encoded)</li>
       *   <li>Handle stream position computed from object end (not from RL data size)</li>
       *   <li>Object type uses OT encoding (2-bit prefix + 1/2 bytes), not BS</li>
       *   <li>Additional fields: materialFlags, shadowFlags, visualStyle handles</li>
       * </ul>
       */
      class Dwg2010Parser extends BaseDwgParser { // mathacad/reader/dwg/Dwg2010Parser.java
        // -------------------------------------------------------------------------------------------------
        constructor(buffer) {
          super();
          this.fileBuffer = new DataView(buffer);
          this.data = new Uint8Array(buffer);
          this.sectionPages = [];
          this.objectMap = new Map();
          this.blockCtrl = 0n;   // 【変更 0.131】ハンドルは BigInt
          this.layerCtrl = 0n; // 【v0.91】
          this.psBlockHandles = [];
          // 【追加 0.134】用紙空間ブロックの「ハンドル → blocks{} のキー」。
          // parseBlocks() が埋め、parseLayoutInfos() が引く。
          this.psBlockKeyByHandle = new Map();
          this.objectsData = null;
          this.isR2013 = false;
        }
        // -------------------------------------------------------------------------------------------------
        parse() {
          this.readFileHeader();
          const blocks = this.parseBlocks();
          const entities = this.parseModelSpaceEntities();
          // 【変更 0.134】第 3 引数はこれまで常に空の Map だった。
          // LAYOUT から読んだシート名・タブ順をここで渡す。
          return DwgHelpers.finishDocument(entities, blocks,
            this.parseLayoutInfos(this.psBlockKeyByHandle),
            this.psBlockHandles, this.objectMap, this.parseLayers());
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Container Format (Chapter 4, same as R2004) ----
        // Package-private for debug test access
        readFileHeader() {
          const vStr = String.fromCharCode(...this.data.subarray(0, 6));
          this.isR2013 = (vStr === "AC1027" || vStr === "AC1032");
          const magic = DwgHelpers.generateMagicSequence(0x6C);
          const decrypted = new Uint8Array(0x6C);
          for (let i = 0; i < 0x6C; i++) decrypted[i] = this.data[0x80 + i] ^ magic[i];
          const hdr = new DataView(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength);
          // 【重大バグ修正】Dwg2004Parserと同じ12バイトのオフセットずれ。
          // ODA仕様「R2010はファイルヘッダーがR2004と同じ」と明記されている。
          const pageMapId = hdr.getInt32(0x50, true);
          const pageMapAddr = hdr.getBigInt64(0x54, true);
          const secMapId = hdr.getInt32(0x5C, true);
          const mapData = this.readSystemSection(0x100 + Number(pageMapAddr), 0x41630E3B);
          const mapBuf = new DataView(mapData.buffer, mapData.byteOffset, mapData.byteLength);
          let addr = 0x100,
            pos = 0;
          while (pos < mapData.length) {
            const pageNum = mapBuf.getInt32(pos, true);
            pos += 4;
            const secSize = mapBuf.getInt32(pos, true);
            pos += 4;
            if (pageNum <= 0 && pos + 16 <= mapData.length) pos += 16;
            this.sectionPages.push({
              id: pageNum,
              addr,
              size: secSize
            });
            addr += secSize;
          }
          const secMapPage = this.sectionPages.find(p => p.id === Number(secMapId));
          const secMapData = this.readSystemSection(secMapPage.addr, 0x4163003B);
          const buf = new DataView(secMapData.buffer, secMapData.byteOffset, secMapData.byteLength);
          const numDesc = buf.getInt32(0, true);
          let sPos = 20;
          let headerData = null; // 【重大バグ修正】以前はforループ内で宣言されており、
          // ループ外のif(headerData)到達時にはブロックスコープ外でReferenceErrorになっていた
          for (let i = 0; i < numDesc; i++) {
            sPos += 8;
            const pageCount = buf.getInt32(sPos, true);
            sPos += 4;
            const maxDecSize = buf.getInt32(sPos, true);
            sPos += 4;
            sPos += 4; // 【重大バグ修正】不明な固定値フィールド(4バイト)のみをスキップする
            // (以前は12バイト分スキップしており、compressedフラグをsectionIdの値で
            // 誤って読み、セクション名の読み取り開始位置も4バイトずれていた)
            const comp = buf.getInt32(sPos, true);
            sPos += 4; // compressed
            sPos += 4; // sectionId(未使用、スキップ)
            sPos += 4; // encrypted(未使用、スキップ)
            const nameBytes = new Uint8Array(secMapData.buffer, secMapData.byteOffset + sPos, 64);
            const name = DwgHelpers.extractString(nameBytes);
            sPos += 64;
            if (name === "AcDb:AcDbObjects" || name === "AcDb:Handles" || name === "AcDb:Header") {
              const pages = [];
              let total = 0;
              for (let p = 0; p < pageCount; p++) {
                const pId = buf.getInt32(sPos, true);
                sPos += 4;
                const dSize = buf.getInt32(sPos, true);
                sPos += 12;
                const page = this.sectionPages.find(x => x.id === pId);
                const cData = this.data.subarray(page.addr + 32, page.addr + 32 + dSize);
                const dData = comp === 2 ? DwgDecompressor.decompress(cData, maxDecSize) : cData;
                pages.push(dData);
                total += dData.length;
              }
              const combined = new Uint8Array(total);
              let cOff = 0;
              for (const p of pages) {
                combined.set(p, cOff);
                cOff += p.length;
              }
              if (name === "AcDb:AcDbObjects") this.objectsData = combined;
              else if (name === "AcDb:Handles") DwgHelpers.parseHandlesSection(combined, this.objectMap);
              else if (name === "AcDb:Header") headerData = combined;
            } else {
              sPos += pageCount * 16;
            }
          }
          // 【重大バグ修正】以前はblockCtrlを探すオブジェクトスキャンがif(headerData)の
          // 中に誤って入れ子になっており、AcDb:Headerセクションが読み取れない場合に
          // スキャン自体が実行されなかった(実データ: building.dwgでentities=0になる
          // 原因だった)。スキャンは常に実行する。
          if (headerData) {
            const sentinel = new Uint8Array([0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F]);
            let ssPos = DwgHelpers.findSentinel(headerData, sentinel);
            if (ssPos < 0) ssPos = 0;
            else ssPos += 16;
          }
          for (const [h, off] of this.objectMap.entries()) {
            try {
              const ctx = this.createObjCtx(off);
              if (ctx.type === 48) this.blockCtrl = h;
              // 【v0.91】LAYER_CONTROL(型 50)を探していなかったため、
              // R2007/R2010 では parseLayers() が起動すらできなかった。
              else if (ctx.type === 50) this.layerCtrl = h;
            } catch (e) { ParseWarn.skip("Dwg2010Parser.readFileHeader", e); }
          }
        }
        // -------------------------------------------------------------------------------------------------
        readSystemSection(offset, expectedType) {
          const type = this.fileBuffer.getInt32(offset, true);
          const decSize = this.fileBuffer.getInt32(offset + 4, true);
          const compSize = this.fileBuffer.getInt32(offset + 8, true);
          return DwgDecompressor.decompress(this.data.subarray(offset + 20, offset + 20 + compSize), decSize);
        }
        // -------------------------------------------------------------------------------------------------
        createObjCtx(byteOffset) {
          // 【重大バグ修正】2007版と同じ理由で、無効なbyteOffset(undefined/NaN)は
          // 無限ループを引き起こすため、事前に検出して例外を投げる
          if (!Number.isInteger(byteOffset) || byteOffset < 0) {
            throw new Error("createObjCtx: 無効なbyteOffset(" + byteOffset + ")");
          }
          const buf = new DataView(this.objectsData.buffer, this.objectsData.byteOffset, this.objectsData.byteLength);
          let size = 0,
            shift = 0,
            word, pos = byteOffset;
          do {
            word = buf.getUint16(pos, true);
            pos += 2;
            size |= (word & 0x7FFF) << shift;
            shift += 15;
          } while (word & 0x8000);
          let handleStreamBits = 0,
            hShift = 0,
            b;
          do {
            b = this.objectsData[pos++];
            handleStreamBits |= (b & 0x7F) << hShift;
            hShift += 7;
          } while (b & 0x80);
          const dataStartBit = pos * 8,
            bitsize = size * 8 - handleStreamBits;
          const handleStartBit = dataStartBit + bitsize;
          // 【重大バグ修正】以前は境界チェックを一切行わずhsBitのビットを読んで
          // いたため、bitsizeが実際のオブジェクトサイズと矛盾する場合に範囲外の
          // ビット位置を参照し、文字列ストリームの範囲が不正になっていた(実データ:
          // architectural_example-imperial.dwgでブロック名が"*U"のように途中で
          // 切れる原因になっていた)。mathacad Dwg2010Parser.java の完全な
          // 境界チェックを移植する。
          let strStart = handleStartBit,
            strEnd = handleStartBit;
          const hsBit = handleStartBit - 1;
          const hasStringStream = hsBit >= dataStartBit &&
            ((this.objectsData[hsBit >> 3] >> (7 - (hsBit & 7))) & 1) === 1;
          if (hasStringStream) {
            const rsBitPos = hsBit - 16;
            if (rsBitPos >= dataStartBit) {
              const sizeR = new DwgBitReader(this.objectsData, rsBitPos, hsBit);
              let strDataSize = sizeR.readUnsignedRS();
              let infoBits = 17;
              if (strDataSize & 0x8000) {
                const hiRsBitPos = rsBitPos - 16;
                if (hiRsBitPos >= dataStartBit) {
                  const hiR = new DwgBitReader(this.objectsData, hiRsBitPos, rsBitPos);
                  strDataSize = (strDataSize & 0x7FFF) | (hiR.readUnsignedRS() << 15);
                  infoBits += 16;
                }
              }
              strEnd = handleStartBit - infoBits;
              strStart = strEnd - strDataSize;
              if (strStart < dataStartBit) strStart = strEnd; // 不正な場合は空範囲にする
            }
          }
          const dR = new DwgBitReader(this.objectsData, dataStartBit, strStart);
          const type = dR.readOT();
          const selfH = DwgHelpers.resolveHandle(dR.readHandle(), 0n);
          let eed = dR.readBS();
          while (eed > 0) {
            dR.readHandle();
            dR.skip(eed * 8);
            eed = dR.readBS();
          }
          const sR = strStart < strEnd ? new DwgBitReader(this.objectsData, strStart, strEnd) : null;
          const hR = new DwgBitReader(this.objectsData, handleStartBit, (pos + size) * 8);
          return {
            reader: dR,
            stringReader: sR,
            handleReader: hR,
            type,
            selfH
          };
        }
        // -------------------------------------------------------------------------------------------------
        parseBlocks() {
          const blocks = {};
          if (!this.blockCtrl) return blocks;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
            const nReac = ctx.reader.readBL();
            const xD = ctx.reader.readBit();
            if (this.isR2013) ctx.reader.readBit();
            const nEnt = ctx.reader.readBL();
            ctx.handleReader.readHandle();
            for (let i = 0; i < nReac; i++) ctx.handleReader.readHandle();
            if (!xD) ctx.handleReader.readHandle();
            const hdrs = [];
            for (let i = 0; i < nEnt; i++) hdrs.push(DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl));
            // 【追加 0.133】末尾は *MODEL_SPACE, *PAPER_SPACE の順。
            const msH = DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl);
            const psH = DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl);
            if (psH) this.psBlockHandles.push(psH);
            DwgHelpers.appendPaperSpaceHandle(hdrs, psH);
            for (const h of hdrs) {
              if (!this.objectMap.has(h)) continue; // 無効/存在しないハンドルはスキップ
              const bCtx = this.createObjCtx(this.objectMap.get(h));
              if (bCtx.type !== 49) continue;
              const bnReac = bCtx.reader.readBL();
              const bxD = bCtx.reader.readBit();
              if (this.isR2013) bCtx.reader.readBit();
              const rawBName = bCtx.stringReader ? bCtx.stringReader.readTU() : "";
              if (rawBName.startsWith("*Model_Space")) continue;
              // 【重大バグ修正】readBlockHeaderNameと同じ一意化ロジックを適用しないと、
              // CadInsert.blockName()(一意化済み)とblocks{}辞書のキー(未一意化)が
              // 食い違い、ブロック参照が一切見つからなくなる。詳細はDwgHelpers.
              // uniquifyAnonymousBlockNameのコメントを参照。
              const bName = DwgHelpers.uniquifyAnonymousBlockName(rawBName, h);
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              bCtx.reader.readBit();
              const oCnt = bCtx.reader.readBL();
              const basePt = bCtx.reader.read3BD();
              bCtx.handleReader.readHandle();
              for (let i = 0; i < bnReac; i++) bCtx.handleReader.readHandle();
              if (!bxD) bCtx.handleReader.readHandle();
              bCtx.handleReader.readHandle();
              bCtx.handleReader.readHandle();
              const oHdrs = [];
              for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.handleReader.readHandle(), h));
              const ents = [];
              for (const eh of oHdrs) {
                const ent = this.parseEntity(eh);
                if (ent) ents.push(ent);
              }
              // 【変更 0.133】同名の *Paper_Space が複数あるので、入れる直前に
              // キーを一意化する (ふつうのブロックは従来どおり後勝ちの上書き)。
              const bKey = DwgHelpers.uniqueBlockKey(blocks, bName);
              blocks[bKey] = new CadBlock(bKey, new Point2D(basePt[0], basePt[1]), ents);
              // 【追加 0.134】用紙空間だけ「ハンドル → blocks{} のキー」を控える。
              // LAYOUT (シート名・タブ順) と結び付けるのに使う。
              if (/^\*paper_space/i.test(bName)) this.psBlockKeyByHandle.set(h, bKey);
            }
          } catch (e) { ParseWarn.skip("Dwg2010Parser.parseBlocks", e); }
          return blocks;
        }
        // -------------------------------------------------------------------------------------------------
        parseModelSpaceEntities() {
          const ents = [];
          if (!this.blockCtrl) return ents;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(this.blockCtrl));
            const nReac = ctx.reader.readBL();
            const xD = ctx.reader.readBit();
            if (this.isR2013) ctx.reader.readBit();
            const nEnt = ctx.reader.readBL();
            ctx.handleReader.readHandle();
            for (let i = 0; i < nReac; i++) ctx.handleReader.readHandle();
            if (!xD) ctx.handleReader.readHandle();
            for (let i = 0; i < nEnt; i++) ctx.handleReader.readHandle();
            const msH = DwgHelpers.resolveHandle(ctx.handleReader.readHandle(), this.blockCtrl);
            const bCtx = this.createObjCtx(this.objectMap.get(msH));
            const bnReac = bCtx.reader.readBL();
            const bxD = bCtx.reader.readBit();
            if (this.isR2013) bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            bCtx.reader.readBit();
            const oCnt = bCtx.reader.readBL();
            bCtx.reader.read3BD();
            bCtx.handleReader.readHandle();
            for (let i = 0; i < bnReac; i++) bCtx.handleReader.readHandle();
            if (!bxD) bCtx.handleReader.readHandle();
            bCtx.handleReader.readHandle();
            bCtx.handleReader.readHandle();
            const oHdrs = [];
            for (let i = 0; i < oCnt; i++) oHdrs.push(DwgHelpers.resolveHandle(bCtx.handleReader.readHandle(), msH));
            for (const eh of oHdrs) {
              const ent = this.parseEntity(eh);
              if (ent) ents.push(ent);
            }
          } catch (e) { ParseWarn.skip("Dwg2010Parser.parseModelSpaceEntities", e); }
          return ents;
        }
        // -------------------------------------------------------------------------------------------------
        parseEntity(h) {
          if (!this.objectMap.has(h)) return null;
          try {
            const ctx = this.createObjCtx(this.objectMap.get(h));
            const r = ctx.reader;
            // 2010固有のエンティティヘッダ読み込み
            if (r.readBit()) {
              const gSize = r.readRL();
              r.skip(gSize * 8);
            }
            const mode = r.readBB(),
              reac = r.readBL(),
              xD = r.readBit();
            if (this.isR2013) r.readBit();
            const col = r.readENC();
            r.readBD();
            const ltF = r.readBB(),
              plF = r.readBB();
            const matF = r.readBB();
            const shF = r.readUnsignedByte();
            const hsF1 = r.readBit(),
              hsF2 = r.readBit(),
              hsF3 = r.readBit();
            r.readBS();
            const lw = r.readUnsignedByte();
            // 共通の図形解析ロジックへ委譲(2010では ctx.selfH を使用し、isR2013フラグも渡す)
            // 第 8 引数 true = R2010 以降。このパーサが扱う AC1024/AC1027/AC1032 は
            // すべて R2010 以降なので固定で渡す (isR2013 は AC1027/AC1032 のみ真)。
            let entity = this.parseEntityCommon(r, ctx.type, ctx.selfH, col, lw, ctx.stringReader, this.isR2013, true);
            if (!entity) return null;
            // 【機能追加】ハンドルストリーム(ctx.handleReaderとして既に分離されている)から
            // レイヤー名・線種名を正しく解決する(以前はこの部分が欠落していた)
            const hr = ctx.handleReader;
            const hasOwner = (mode === 0);
            if (hasOwner) hr.readHandle();
            for (let i = 0; i < reac; i++) hr.readHandle();
            if (!xD) hr.readHandle();
            const layerHandle = DwgHelpers.resolveHandle(hr.readHandle(), ctx.selfH);
            const layerName = this.resolveLayerName(layerHandle);
            let lineTypeName = "";
            if (ltF === 3) {
              const ltHandle = DwgHelpers.resolveHandle(hr.readHandle(), ctx.selfH);
              lineTypeName = this.resolveLineTypeName(ltHandle);
            }
            if (plF === 3) hr.readHandle();
            if (matF === 3) hr.readHandle(); // R2007+: マテリアルハンドル
            if (shF === 3) hr.readHandle(); // R2007+: シャドウハンドル
            if (hsF1) hr.readHandle(); // R2010+: フルビジュアルスタイル
            if (hsF2) hr.readHandle(); // R2010+: 面ビジュアルスタイル
            if (hsF3) hr.readHandle(); // R2010+: エッジビジュアルスタイル
            entity = DwgHelpers.setEntityProps(entity, ctx.selfH, layerName, col, lineTypeName, lw);
            // CadInsert/CadDimensionのブロック名解決(Dwg2004/2007Parserと同様のロジック)
            if (entity instanceof CadInsert && ctx.type === 7) {
              if (this.insertHasAttribs) {
                for (let i = 0; i < (this.insertOwnedObjectCount || 0); i++) hr.readHandle();
                hr.readHandle(); // SEQENDハンドル
              }
              const blockHeaderHandle = DwgHelpers.resolveHandle(hr.readHandle(), ctx.selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadInsert(blockName, entity.insertionPoint(), entity.xScale(), entity.yScale(), entity.rotation(), entity.properties());
              }
            }
            if (entity instanceof CadDimension && ctx.type >= 20 && ctx.type <= 26) {
              hr.readHandle(); // DIMSTYLEハンドル(スキップ)
              const blockHeaderHandle = DwgHelpers.resolveHandle(hr.readHandle(), ctx.selfH);
              const blockName = this.readBlockHeaderName(blockHeaderHandle);
              if (blockName) {
                entity = new CadDimension(blockName, entity.definitionPoint(), entity.textMidpoint(), entity.featurePoint1(), entity.featurePoint2(), entity.dimensionType(), entity.dimensionText(), entity.actualMeasurement(), entity.dimRotation(), entity.properties(), entity.txtH, entity.txtRot);
              }
            }
            return entity;
          } catch (e) {
            return null;
          }
        }
      }
      // =================================================================================================
      // ====== DWG Parser (Entry Point) ======
      /**
       * Reads DWG files and produces a CadDocument.
       * <p>
       * Supports AutoCAD 2004-2006 (AC1018) via {@link Dwg2004Parser},
       * AutoCAD 2007-2009 (AC1021) via {@link Dwg2007Parser}, and
       * AutoCAD 2010-2025 (AC1024/AC1027/AC1032) via {@link Dwg2010Parser}.
       * <p>
       * AutoCAD 2000-2002 (AC1015) and R14 (AC1014) are not yet supported as DWG;
       * use DXF format instead.
       * <p>
       * Supported entity types: LINE, CIRCLE, ARC, LWPOLYLINE, TEXT, MTEXT,
       * INSERT, POINT, SOLID, DIMENSION, ELLIPSE, SPLINE.
       */
      class DwgReader { //mathacad/reader/dwg/DwgReader.java
        // -------------------------------------------------------------------------------------------------
        // 【修正】引数を buffer に変更し、中身を書き換え
        static async parse(buffer, providedFileName = null) {
          if (buffer.byteLength < 6) throw new Error("Invalid DWG file: too small.");
          const u8 = new Uint8Array(buffer, 0, 6);
          let vStr = "";
          for (let i = 0; i < 6; i++) vStr += String.fromCharCode(u8[i]);
          if (vStr === "AC1018") return new Dwg2004Parser(buffer).parse();
          if (vStr === "AC1021") return new Dwg2007Parser(buffer).parse();
          if (vStr === "AC1024" || vStr === "AC1027" || vStr === "AC1032") return new Dwg2010Parser(buffer).parse();
          // 【v0.91】未対応バージョンのとき、利用者に何が起きたのか分かる日本語の
          // メッセージを出す。以前は "Unsupported DWG version: AC1014" とだけ出て、
          // 「壊れたファイル」なのか「対応していないだけ」なのか判別できなかった。
          const VER_NAMES = {
            "AC1006": "R10", "AC1009": "R11/R12", "AC1012": "R13",
            "AC1014": "R14 (AutoCAD Release 14)", "AC1015": "AutoCAD 2000/2000i/2002"
          };
          const known = VER_NAMES[vStr];
          throw new Error(
            "このDWGは未対応のバージョンです: " + vStr + (known ? " = " + known : "") +
            "。対応しているのは AutoCAD 2004以降 (AC1018 / AC1021 / AC1024 / AC1027 / AC1032) です。" +
            "DXF または SXF(P21/SFC)に変換してからご覧ください" +
            "(電子納品要領ではCAD製図データはSXFが標準です)。"
          );
        }
      }
      // =================================================================================================
      /**
       * 【新設 0.142】SFZ / P2Z (ZIP 圧縮された SXF) を読む。
       *
       * SXF では、SFC を ZIP 圧縮したものを .sfz、P21 を ZIP 圧縮したものを
       * .p2z という拡張子で扱うことになっている。中身は普通の ZIP なので、
       * 書庫を開いて中の 1 ファイルを取り出し、既存の SfcReader / P21Reader に
       * そのまま渡す。
       *
       * 展開は DecompressionStream('deflate-raw') に任せる。TIFF の Deflate で
       * すでに使っている仕組みで、ワーカーの中でも使える。自前の inflate は
       * 持たない (同じものを 2 つ抱えないため)。
       */
      class SxfZipReader {
        // -------------------------------------------------------------------------------------------------
        static async parse(buffer, providedFileName = null) {
          // 拡張子が sfz / p2z でも中身が ZIP でないことがある (圧縮せずに
          // 名前だけ変えたもの)。書庫の入口は "PK" なので、そうでなければ
          // 素の SXF として読む。
          const sig = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
          if (!(sig.length === 2 && sig[0] === 0x50 && sig[1] === 0x4B)) {
            const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2048));
            const kind = SxfZipReader.sniffKind(head, providedFileName || '');
            if (kind === 'p21') return await P21Reader.parse(buffer, providedFileName);
            return await SfcReader.parse(buffer, providedFileName);
          }
          const entries = SxfZipReader.listEntries(buffer);
          if (entries.length === 0) {
            throw new Error('ZIP 書庫の中にファイルが見つかりませんでした。');
          }
          const target = SxfZipReader.pickEntry(entries);
          if (!target) {
            throw new Error('ZIP 書庫の中に SXF (SFC / P21) が見つかりませんでした。' +
              '中身: ' + entries.map(e => e.name).slice(0, 5).join(', '));
          }
          const bytes = await SxfZipReader.extract(buffer, target);
          const inner = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          const kind = SxfZipReader.sniffKind(bytes, target.name);
          // 図面の名前は、書庫の中の名前ではなく成果品の中でのファイル名を使う。
          // ツリーやステータスバーに出ている名前と食い違わないようにするため。
          const name = providedFileName || target.name;
          if (kind === 'p21') return await P21Reader.parse(inner, name);
          return await SfcReader.parse(inner, name);
        }
        // -------------------------------------------------------------------------------------------------
        // 中央ディレクトリを読んで、書庫に入っているファイルの一覧を返す。
        // (ローカルヘッダを頭から舐めるやり方は、データ記述子付きの書庫で
        //  サイズが 0 になっていて追えないことがあるため使わない)
        static listEntries(buffer) {
          const u8 = new Uint8Array(buffer);
          const dv = new DataView(buffer);
          const eocd = SxfZipReader._findEocd(u8);
          if (eocd < 0) throw new Error('ZIP 書庫として読めませんでした (終端レコードがありません)。');
          const count = dv.getUint16(eocd + 10, true);
          let cdOff = dv.getUint32(eocd + 16, true);
          const cdSize = dv.getUint32(eocd + 12, true);
          // ZIP64: 0xFFFFFFFF は「本当の値は ZIP64 側にある」の合図
          if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) {
            const loc = SxfZipReader._findZip64Locator(u8, eocd);
            if (loc < 0) throw new Error('ZIP64 の書庫は読めませんでした。');
            const z64 = Number(dv.getBigUint64(loc + 8, true));
            if (dv.getUint32(z64, true) !== 0x06064b50) throw new Error('ZIP64 の書庫は読めませんでした。');
            cdOff = Number(dv.getBigUint64(z64 + 48, true));
          }
          const out = [];
          let p = cdOff;
          for (let i = 0; i < 65535 && p + 46 <= u8.length; i++) {
            if (dv.getUint32(p, true) !== 0x02014b50) break;
            const flags = dv.getUint16(p + 8, true);
            const method = dv.getUint16(p + 10, true);
            let cSize = dv.getUint32(p + 20, true);
            let uSize = dv.getUint32(p + 24, true);
            const nameLen = dv.getUint16(p + 28, true);
            const extraLen = dv.getUint16(p + 30, true);
            const cmtLen = dv.getUint16(p + 32, true);
            let lho = dv.getUint32(p + 42, true);
            const nameBytes = u8.subarray(p + 46, p + 46 + nameLen);
            // 名前の文字コード: ビット 11 が立っていれば UTF-8、でなければ
            // 作成環境の符号 (日本語 Windows では Shift_JIS) が普通。
            const name = SxfZipReader._decodeName(nameBytes, (flags & 0x800) !== 0);
            // ZIP64 の拡張フィールドから本当のサイズ・位置を拾う
            if (cSize === 0xFFFFFFFF || uSize === 0xFFFFFFFF || lho === 0xFFFFFFFF) {
              const ex = SxfZipReader._zip64Extra(dv, p + 46 + nameLen, extraLen);
              if (ex) {
                if (uSize === 0xFFFFFFFF && ex.length > 0) uSize = ex.shift();
                if (cSize === 0xFFFFFFFF && ex.length > 0) cSize = ex.shift();
                if (lho === 0xFFFFFFFF && ex.length > 0) lho = ex.shift();
              }
            }
            out.push({ name, method, cSize, uSize, lho, encrypted: (flags & 0x1) !== 0 });
            p += 46 + nameLen + extraLen + cmtLen;
            if (out.length >= count && count > 0) break;
          }
          return out;
        }
        // -------------------------------------------------------------------------------------------------
        // 取り出す 1 件を選ぶ。SXF の規定では中身は 1 ファイルだが、
        // 実物では書庫作成ツールが余計なものを入れていることがあるので、
        // 拡張子で選べるようにしておく。
        static pickEntry(entries) {
          const usable = entries.filter(e =>
            !e.name.endsWith('/') &&
            !/^__MACOSX\//.test(e.name) &&
            !/(^|\/)\.[^/]*$/.test(e.name));
          if (usable.length === 0) return null;
          const byExt = (re) => usable.find(e => re.test(e.name));
          return byExt(/\.(sfc|p21|sxf)$/i) || (usable.length === 1 ? usable[0] : null);
        }
        // -------------------------------------------------------------------------------------------------
        // 【変更 0.212】want (バイト数) を渡すと、先頭のその分だけ展開して止める (コードレビュー_0209 の M3)。
        // 属性パネルは中身の形式を見分けるのに先頭 4 KB しか使わないのに、0.211 までは全体 (最大 1 GB)
        // をメイン側で展開していた。
        static async extract(buffer, entry, want = 0) {
          if (entry.encrypted) throw new Error('暗号化された ZIP 書庫は開けません。');
          const dv = new DataView(buffer);
          const u8 = new Uint8Array(buffer);
          // 【追加 0.217】位置と大きさが書庫の中に収まるかを先に確かめる (外部のコードレビュー_0216 の R1)
          const bad = () => new Error('ZIP 書庫が途中で切れているか、中身の大きさの記録が正しくありません。');
          if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) ||
            entry.lho + 30 > u8.length) throw bad();
          if (dv.getUint32(entry.lho, true) !== 0x04034b50) {
            throw new Error('ZIP 書庫の中身の位置が正しくありません。');
          }
          const nameLen = dv.getUint16(entry.lho + 26, true);
          const extraLen = dv.getUint16(entry.lho + 28, true);
          const start = entry.lho + 30 + nameLen + extraLen;
          // 【変更 0.217】記録された圧縮後の大きさが書庫の残りより大きければ、末尾で切り詰めて続けず、断る。
          // 0.216 までは切り詰めて続けたので、偽の圧縮後の大きさを先の確保の基準に使えた (外部のコードレビュー_0216 の R1)。
          if (start > u8.length || start + entry.cSize > u8.length) throw bad();
          const raw = u8.subarray(start, start + entry.cSize);
          if (entry.method === 0) return raw;          // 無圧縮
          if (entry.method !== 8) {
            throw new Error('未対応の ZIP 圧縮方式です (method=' + entry.method + ')。' +
              '対応しているのは 無圧縮 と Deflate です。');
          }
          if (typeof DecompressionStream === 'undefined') {
            throw new Error('この環境では ZIP 圧縮された SXF を展開できません。');
          }
          const ds = new DecompressionStream('deflate-raw');
          const w = ds.writable.getWriter();
          w.write(raw).catch(() => {}); w.close().catch(() => {});
          const chunks = [];
          let len = 0;
          const r = ds.readable.getReader();
          // 【修正 0.185】書庫に書かれた大きさ (無ければ 512 MB、最大 1 GB) を超えて展開しない。
          // 0.184 は展開した量を見ておらず、小さな書庫が何 GB にも膨らむ「圧縮爆弾」で落ちた。
          const limit = Math.min(entry.uSize > 0 ? entry.uSize : 512 * 1024 * 1024, 1024 * 1024 * 1024);
          const cap = want > 0 ? Math.min(want, limit) : limit;
          // 【変更 0.212】書庫に書かれた大きさが分かるときは、その大きさの配列へ直接書く。0.211 までは
          // 断片を集めてから 1 本に写したので、展開している間は中身の約 2 倍を持っていた。
          let out = null;
          // 【変更 0.216】先に確保するのは、圧縮した大きさから有り得る分 (Deflate は 1 バイトが最大で約 1,032 バイト)
          // まで。書庫に書かれた大きさは偽れるので、0.215 までは中身 1 KB でも「1 GB」とあれば 1 GB を確保した
          // (コードレビュー_0213 の N5)。足りなくなったら断片を集める方式に移る。
          if (!(want > 0) && entry.uSize > 0) {
            // 【変更 0.217】基準は確かめた実際の圧縮データの量 (raw.length) にし、さらに 64 MB を上限にする
            // (外部のコードレビュー_0216 の R1)。大きな中身は、足りなくなったところで断片を集める方式に移る。
            const first = Math.min(cap, raw.length * 1032 + 1024, 64 * 1024 * 1024);
            try { out = new Uint8Array(first); } catch (e) { out = null; }
          }
          for (;;) {
            const s = await r.read();
            if (s.done) break;
            const v = s.value;
            const k = Math.min(v.length, cap - len);
            const part = k === v.length ? v : v.subarray(0, k);
            if (out && len + k > out.length) { chunks.push(out.subarray(0, len)); out = null; }   // 【追加 0.216】
            if (out) out.set(part, len); else chunks.push(part);
            len += k;
            if (len >= cap) { try { await r.cancel(); } catch (e) {} break; }
          }
          if (out) return len === out.length ? out : out.slice(0, len);
          const res = new Uint8Array(len);
          let off = 0;
          for (const c of chunks) { res.set(c, off); off += c.length; }
          return res;
        }
        // -------------------------------------------------------------------------------------------------
        // 中身が SFC か P21 か。SXF はどちらも "ISO-10303-21;" で始まるので、
        // 拡張子ではなく FILE_DESCRIPTION の表記で見分ける
        // (フィーチャモード = SFC / AP202 モード = P21)。
        // 分からないときだけ書庫の中の拡張子に頼る。
        static sniffKind(bytes, entryName) {
          let head = '';
          const n = Math.min(bytes.length, 2048);
          for (let i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
          if (/feature_mode/i.test(head)) return 'sfc';
          if (/AP202_mode/i.test(head)) return 'p21';
          if (/\.p21$/i.test(entryName || '')) return 'p21';
          return 'sfc';
        }
        // -------------------------------------------------------------------------------------------------
        static _findEocd(u8) {
          // 終端レコードは末尾にある。コメントは最大 65535 バイトなので
          // 末尾 64KB + 22 バイトだけ見れば足りる。
          const min = Math.max(0, u8.length - (0xFFFF + 22));
          for (let i = u8.length - 22; i >= min; i--) {
            if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) return i;
          }
          return -1;
        }
        // -------------------------------------------------------------------------------------------------
        static _findZip64Locator(u8, eocd) {
          for (let i = eocd - 20; i >= 0 && i > eocd - 4096; i--) {
            if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x06 && u8[i + 3] === 0x07) return i;
          }
          return -1;
        }
        // -------------------------------------------------------------------------------------------------
        // 拡張フィールドから ZIP64 (0x0001) の 8 バイト値を順に取り出す
        static _zip64Extra(dv, off, len) {
          let p = off;
          const end = off + len;
          while (p + 4 <= end) {
            const id = dv.getUint16(p, true);
            const size = dv.getUint16(p + 2, true);
            if (id === 0x0001) {
              const vals = [];
              for (let q = p + 4; q + 8 <= p + 4 + size; q += 8) vals.push(Number(dv.getBigUint64(q, true)));
              return vals;
            }
            p += 4 + size;
          }
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        static _decodeName(bytes, isUtf8) {
          try {
            return new TextDecoder(isUtf8 ? 'utf-8' : 'shift_jis').decode(bytes);
          } catch (e) {
            let s = '';
            for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
            return s;
          }
        }
      }
      // =================================================================================================
      /**
       * Low-level binary reader for JWW (Jw_cad) files.
       * JWW uses little-endian byte order and MFC CArchive serialization.
       * Strings are encoded in Shift_JIS (with UTF-8 fallback validation).
       */
      class JwwBinaryReader { // mathacad/reader/jww/JwwBinaryReader.java
        // -------------------------------------------------------------------------------------------------
        constructor(buffer) {
          this.view = new DataView(buffer);
          this.pos = 0;
        }
        // -------------------------------------------------------------------------------------------------
        position() {
          return this.pos;
        }
        // -------------------------------------------------------------------------------------------------
        setPosition(pos) {
          this.pos = pos;
        }
        // -------------------------------------------------------------------------------------------------
        remaining() {
          return this.view.byteLength - this.pos;
        }
        // -------------------------------------------------------------------------------------------------
        readByte() {
          const v = this.view.getInt8(this.pos);
          this.pos += 1;
          return v;
        }
        // -------------------------------------------------------------------------------------------------
        readUByte() {
          const v = this.view.getUint8(this.pos);
          this.pos += 1;
          return v;
        }
        // -------------------------------------------------------------------------------------------------
        readWord() {
          const v = this.view.getUint16(this.pos, true);
          this.pos += 2;
          return v;
        }
        // -------------------------------------------------------------------------------------------------
        readDword() {
          const v = this.view.getInt32(this.pos, true);
          this.pos += 4;
          return v;
        }
        // -------------------------------------------------------------------------------------------------
        readDouble() {
          const v = this.view.getFloat64(this.pos, true);
          this.pos += 8;
          return v;
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Reads a double at an absolute position without changing the current position.
         */
        peekDouble(position) {
          return this.view.getFloat64(position, true);
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Reads raw bytes.
         */
        readBytes(len) {
          if (len < 0 || this.pos + len > this.view.byteLength) throw new Error("EOF");
          const arr = new Uint8Array(this.view.buffer, this.view.byteOffset + this.pos, len);
          this.pos += len;
          return arr;
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Reads an MFC CString: byte-length prefix, or 0xFF marker + WORD length.
         * Decoded from Shift_JIS (validated UTF-8 first to handle misidentified files).
         */
        readCString() {
          let first = this.readUByte();
          if (first === 0xFF) {
            const word = this.readWord();
            // 【重大バグ修正】長さ拡張マーカー(0xFF)の後に読んだWORDが0xFFFEの場合、
            // これは文字列長ではなくUTF-16LEのBOM(バイトオーダーマーク)。
            // Unicode版jw_cad(v10.01以降等)が保存したCStringはこの形式になり、
            // 以前はこの0xFFFEをそのまま「長さ65534」と誤読し、後続の大量のバイナリ
            // データを文字列として読み込んでしまい、以降のエンティティ解析が
            // 完全に破綻していた(文字化けの根本原因)。
            if (word === 0xFFFE) {
              const charCount = this.readUByte();
              if (charCount === 0) return "";
              const bytes = this.readBytes(charCount * 2);
              return new TextDecoder('utf-16le').decode(bytes);
            }
            const len = word;
            if (len === 0) return "";
            const bytes = this.readBytes(len);
            try {
              return new TextDecoder('utf-8', {
                fatal: true
              }).decode(bytes);
            } catch (e) {
              return new TextDecoder('shift_jis').decode(bytes);
            }
          }
          const len = first;
          if (len === 0) return "";
          const bytes = this.readBytes(len);
          // 【修正】mathacadはUTF-8として厳密に妥当か検証したうえでUTF-8を優先し、
          // ダメな場合のみShift_JISにフォールバックする。以前は順序が逆だった。
          try {
            return new TextDecoder('utf-8', {
              fatal: true
            }).decode(bytes);
          } catch (e) {
            return new TextDecoder('shift_jis').decode(bytes);
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Searches forward for the byte pattern 0xFF 0xFF followed by a valid class name.
         * Returns the position of the 0xFF 0xFF marker, or -1 if not found.
         */
        findMfcClassTag(className) {
          const nameBytes = new TextEncoder().encode(className);
          const limit = this.view.byteLength - 6 - nameBytes.length;
          for (let i = this.pos; i < limit; i++) {
            if (this.view.getUint8(i) === 0xFF && this.view.getUint8(i + 1) === 0xFF) {
              const nameLen = this.view.getUint16(i + 4, true);
              if (nameLen === nameBytes.length) {
                let match = true;
                for (let j = 0; j < nameLen; j++) {
                  if (this.view.getUint8(i + 6 + j) !== nameBytes[j]) {
                    match = false;
                    break;
                  }
                }
                if (match) return i;
              }
            }
          }
          return -1;
        }
      }
      // =================================================================================================
      class MfcClassTracker {
        // -------------------------------------------------------------------------------------------------
        constructor() {
          this.mapCount = 1;
          this.classAtIndex = {};
        }
        // DWG のクラス表/オブジェクト表を、読み進めた順に数えながら覚える。
        //
        // DWG はオブジェクトの型を「表の何番目か」で持つため、出てきた順に
        // 番号を振らないと型が引けない。registerObject は名前を持たない
        // エントリで、番号だけ進めれば足りる。
        registerClass(name) {
          this.classAtIndex[this.mapCount++] = name;
        }
        registerObject() {
          this.mapCount++;
        }
        classAtIndexStr(index) {
          return this.classAtIndex[index];
        }
      }
      // =================================================================================================
      /**
       * Reader for JWW (Jw_cad) binary file format.
       * <p>
       * JWW files use MFC CArchive serialization with a heterogeneous CObArray
       * for the main entity list. Entity types are identified by MFC class tags
       * where class references use the shared map index (not a sequential counter).
       * <p>
       * Supported entity types: CDataSen (line), CDataEnko (arc/circle/ellipse),
       * CDataTen (point), CDataMoji (text), CDataSolid (filled shape),
       * CDataBlock (block reference), CDataSunpou (dimension → line + text).
       * <p>
       * Reference: <a href="https://www.jwcad.net/jwdatafmt.txt">JWW Data Format</a>
       */
      class JwwReader { // mathacad/reader/jww/JwwReader.java
        // -------------------------------------------------------------------------------------------------
        // 【修正】引数を buffer に変更し、最初の2行を書き換え
        static async parse(buffer, providedFileName = null) {
          const reader = new JwwBinaryReader(buffer);
          const magic = String.fromCharCode(...reader.readBytes(8));
          if (magic !== 'JwwData.') throw new Error("Not a JWW file");
          const version = reader.readDword();
          if (version < 200) throw new Error("JWW version too old");
          const memo = reader.readCString();
          const paperSizeCode = reader.readDword();
          reader.readDword(); // m_nWriteGLay
          const groupScales = [];
          const basePos = reader.position();
          for (let g = 0; g < 16; g++) {
            try {
              const s = reader.peekDouble(basePos + g * 148 + 8);
              groupScales.push(s > 0 && s < 1000000 && !isNaN(s) ? s : 1.0);
            } catch (e) {
              groupScales.push(1.0);
            }
          }
          reader.setPosition(basePos + 16 * 148);
          let entityStart = -1;
          for (const cn of ["CDataSen", "CDataMoji", "CDataEnko", "CDataTen", "CDataBlock", "CDataSolid", "CDataSunpou"]) {
            reader.setPosition(0);
            const pos = reader.findMfcClassTag(cn);
            if (pos > 0 && (entityStart === -1 || pos < entityStart)) entityStart = pos;
          }
          if (entityStart < 0) throw new Error("Could not find entity data section");
          const entityCount = JwwReader.readMfcCount(reader, entityStart);
          const mfc = new MfcClassTracker();
          let entities = [];
          const blocks = {};
          for (let i = 0; i < entityCount; i++) {
            // 【修正 0.185】途中で切れたファイルでは、ここで例外になり全部の図形を失っていた。読めた分で止める。
            let className;
            try { className = JwwReader.readMfcClassTag(reader, mfc); } catch (e) { ParseWarn.skip("JwwReader.readMfcClassTag", e); break; }
            if (!className) {
              mfc.registerObject();
              continue;
            }
            try {
              JwwReader.parseEntityInto(reader, className, version, entities);
            } catch (e) {
              break;
            }
          }
          // 【重大バグ修正】jw_cadは印刷設定等のアプリケーション内部設定を、
          // CDataMoji(テキスト)エンティティとしてy=-1000という固定の特殊座標に
          // 埋め込んで保存することがある(実データで確認: 「Printer_Orientation = 0」
          // 「View_Direct2d = 0」等)。これは可視の図面内容ではなく、jw_cad自身も
          // 画面上には表示しない。以前はこれをそのまま図面エンティティとして扱って
          // いたため、図面全体のバウンディングボックス計算がy=-1000まで異常に拡大され、
          // 本来1ページに収まるはずの図面が「複数ページへの分割が必要」と誤判定され、
          // かつ分割後の各ページが最小カバレッジ閾値を満たせず全ページが棄却される
          // (=画面が真っ白になる)という致命的なバグを引き起こしていた。
          entities = entities.filter(e => !(e instanceof CadText && e.position().y === -1000 && /^[A-Za-z][A-Za-z0-9_]*\s*=\s*-?[\d.]+$/.test(e.text())));
          JwwReader.parseBlockDefinitions(reader, mfc, blocks, version);
          JwwReader.applyTextHeightCorrection(entities, blocks);
          const expanded = [];
          const toRemove = new Set();
          // すべての CadInsert (寸法ブロック・一般ブロック含む) を1回のループで展開する
          for (const e of entities) {
            if (e instanceof CadInsert) {
              const b = blocks[e.blockName()];
              if (b) {
                for (const x of DocumentPostProcessor.transformInsertEntities(e, b, blocks, 0)) expanded.push(x);   // 【修正 0.185】
                toRemove.add(e);
              }
            }
          }
          entities = entities.filter(e => !toRemove.has(e)).concat(expanded);
          DocumentPostProcessor.deduplicateDimensionTexts(entities);
          const layers = {
            "0": CadLayer.defaultLayer()
          };
          for (const e of entities) {
            const ln = e._props.layerName;
            if (!layers[ln]) layers[ln] = new CadLayer(ln, CadColor.byIndex(7), true, true);
          }
          // Paper sizes: index → {width_mm, height_mm}
          const pSizes = [
            [841, 1189], // 0: A0
            [594, 841], // 1: A1
            [420, 594], // 2: A2
            [297, 420], // 3: A3
            [210, 297] // 4: A4
          ];
          let paperW = 0,
            paperH = 0;
          if (paperSizeCode >= 0 && paperSizeCode < pSizes.length) {
            paperW = pSizes[paperSizeCode][1];
            paperH = pSizes[paperSizeCode][0];
          }
          let paperLayouts = [];
          if (paperW > 0 && paperH > 0 && entities.length > 0) {
            paperLayouts = JwwReader.createPageLayouts(entities, paperW, paperH);
            entities = []; // All entities mapped to pages
          }
          const header = new CadHeader({
            "$JWWVERSION": String(version),
            "$MEMO": memo,
            "$PAPERSIZE": String(paperSizeCode)
          });
          return new CadDocument(header, layers, blocks, entities, paperLayouts, JwwReader.jwwLineTypes());
        }
        // -------------------------------------------------------------------------------------------------
        // 【バグ修正 0.131】要素数を WORD 1 個としてしか読んでいなかった。
        //
        // JWW の図形一覧は MFC の CObArray として直列化されており、その要素数は
        // CArchive::WriteCount が次の 2 通りで書く:
        //     0xFFFF 未満 … WORD 1 個
        //     0xFFFF 以上 … WORD 0xFFFF に続けて DWORD
        // 以前は entityStart-2 の WORD を無条件に件数として読んでいたため、
        // 65,535 件以上の図面では「DWORD の上位ワード」を件数と誤読していた。
        // 例えば 100,000 件 (0x000186A0) なら 1 と読まれ、図形が 1 個だけ
        // 読まれた時点で終わる = 実質ほぼ真っ白になる。
        //
        // ややこしいのは、拡張形式かどうかを目印の 0xFFFF だけでは判定しきれない点。
        // 通常形式でも「件数の 6 バイト手前がたまたま FF FF」というファイルはありえて、
        // そのとき DWORD として読むと上位に本来の件数が乗るため、値の大小だけでは
        // 区別できない (件数 12 なら 12<<16 = 786,432 という、それらしい値になる)。
        // そこで、残りのファイル長から見て有り得ない件数なら拡張形式ではないと
        // みなす。1 要素は最小のもの (CDataTen) でも 35 バイト前後を占めるので、
        // 「残りバイト数 ÷ 16」を超える件数は物理的にありえない。
        // この判定に外れた場合は従来と 1 バイトも変わらない読み方に落ちる。
        static readMfcCount(reader, tagPos) {
          if (tagPos >= 6) {
            reader.setPosition(tagPos);
            const restBytes = reader.remaining();
            reader.setPosition(tagPos - 6);
            const escape = reader.readWord();          // 拡張形式なら 0xFFFF
            const wide = reader.readDword() >>> 0;     // 続く DWORD が真の件数
            if (escape === 0xFFFF && wide >= 0xFFFF && wide <= restBytes / 16) return wide;
          }
          reader.setPosition(tagPos - 2);
          return reader.readWord();
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Reads an MFC class tag and returns the class name.
         * Handles both new class registrations (0xFFFF) and existing class references (0x8xxx).
         */
        static readMfcClassTag(reader, mfc) {
          const tag = reader.readWord();
          if (tag === 0xFFFF) {
            reader.readWord();
            const nameLen = reader.readWord();
            const className = String.fromCharCode(...reader.readBytes(nameLen));
            mfc.registerClass(className);
            mfc.registerObject();
            return className;
          } else if ((tag & 0x8000) !== 0) {
            const className = mfc.classAtIndexStr(tag & 0x7FFF);
            mfc.registerObject();
            return className;
          }
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        // JWW lineStyle byte → line type name.
        // 0=solid, 1=dashed, 2=dash-dot(center), 3=dash-dot-dot(phantom), 4-8=user-defined patterns
        /** Standard JWW line type dash patterns (mm values: positive=dash, negative=gap). */
        static jwwLineTypes() {
          return {
            "JWW_DASHED": [2.0, -1.0], // 点線 (short dash)
            "JWW_CENTER": [8.0, -2.0, 1.0, -2.0], // 一点鎖線
            "JWW_PHANTOM": [8.0, -2.0, 1.0, -2.0, 1.0, -2.0], // 二点鎖線
            "JWW_DASH4": [6.0, -1.5, 0.5, -1.5, 0.5, -1.5, 0.5, -1.5], // ランダム線4
            "JWW_DASH5": [6.0, -2.0, 2.0, -2.0], // ランダム線5
            "JWW_DASH6": [10.0, -2.0], // ランダム線6
            "JWW_DASH7": [0.5, -1.0], // ランダム線7 (dots)
            "JWW_DASH8": [3.0, -1.5, 0.5, -1.5] // ランダム線8
          };
        }
        // -------------------------------------------------------------------------------------------------
        static readCDataBase(reader, version) {
          const groupNum = reader.readDword();
          // JWW v700 CDataBase: BYTE penAttr + BYTE penColor + BYTE lineStyle (3 separate bytes,
          // not BYTE lineStyle + WORD colorNum as older formats used).
          // penColor values >= 100 are offset: actual pen = penColor - 100.
          const penAttr = reader.readUByte(),
            colorNum = reader.readUByte(),
            lineStyle = reader.readUByte();
          const width = version >= 351 ? reader.readWord() : 0;
          const layerNum = reader.readWord(),
            layerGroupNum = reader.readWord(),
            flags = reader.readWord();
          const pen = colorNum >= 100 ? colorNum - 100 : colorNum;
          const lwMm = [0.13, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 0.40, 0.13][pen] || 0.18;
          const ltNames = ["", "JWW_DASHED", "JWW_CENTER", "JWW_PHANTOM", "JWW_DASH4", "JWW_DASH5", "JWW_DASH6", "JWW_DASH7", "JWW_DASH8"];
          const lineType = ltNames[lineStyle] || "";
          const colors = ["#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#000000", "#808080", "#c0c0c0"];
          const color = colors[pen] || "#000000";
          // jw_cad にも ByLayer は無いので明示色として保持する
          const props = EntityProperties.of(`G${layerGroupNum}-L${layerNum}`, CadColor.fromHex(color, CadColor.RGB), lineType, lwMm);
          props.penAttr = penAttr;
          props.penNumber = pen;
          return props;
        }
        // -------------------------------------------------------------------------------------------------
        static parseEntityInto(reader, className, version, entities) {
          if (className === "CDataSunpou") {
            JwwReader.readCDataBase(reader, version);
            entities.push(JwwReader.parseCDataSen(reader, version));
            const text = JwwReader.parseCDataMoji(reader, version);
            if (text.text()) entities.push(text);
          } else {
            const e = JwwReader.parseEntity(reader, className, version);
            if (e) entities.push(e);
          }
        }
        // -------------------------------------------------------------------------------------------------
        static parseEntity(reader, className, version) {
          if (className === "CDataSen") return JwwReader.parseCDataSen(reader, version);
          if (className === "CDataMoji") return JwwReader.parseCDataMoji(reader, version);
          if (className === "CDataEnko") return JwwReader.parseCDataEnko(reader, version);
          if (className === "CDataBlock") return JwwReader.parseCDataBlock(reader, version);
          if (className === "CDataTen") return JwwReader.parseCDataTen(reader, version);
          if (className === "CDataSolid") return JwwReader.parseCDataSolid(reader, version);
          throw new Error("Unknown JWW entity type: " + className);
        }
        // -------------------------------------------------------------------------------------------------
        static parseCDataSen(reader, version) {
          const p = JwwReader.readCDataBase(reader, version);
          return new CadLine(new Point2D(reader.readDouble(), reader.readDouble()), new Point2D(reader.readDouble(), reader.readDouble()), p);
        }
        // -------------------------------------------------------------------------------------------------
        static parseCDataMoji(reader, version) {
          const p = JwwReader.readCDataBase(reader, version);
          const sx = reader.readDouble(),
            sy = reader.readDouble(),
            ex = reader.readDouble(),
            ey = reader.readDouble();
          reader.readDword();
          const sizeX = reader.readDouble(),
            sizeY = reader.readDouble();
          reader.readDouble();
          const rot = reader.readDouble(); // degrees (unlike CDataEnko/CDataBlock which use radians)
          const fontName = reader.readCString(),
            text = reader.readCString();
          // JWW CDataMoji stores character size as (sizeX, sizeY) = (width, height).
          // Use sizeY directly as the character height, matching LibreCAD behavior.
          let h = sizeY;
          if (h <= 0) h = Math.abs(sizeX);
          if (h <= 0) h = 2.5;
          return new CadText(new Point2D(sx, sy), h, text, rot, 1.0, fontName, 0, 0, new Point2D(sx, sy), p);
        }
        // -------------------------------------------------------------------------------------------------
        static parseCDataEnko(reader, version) {
          const p = JwwReader.readCDataBase(reader, version);
          const cx = reader.readDouble(),
            cy = reader.readDouble(),
            r = reader.readDouble();
          const sa = reader.readDouble(), // radians (not scaled)
            arc = reader.readDouble(), // sweep in radians (not scaled)
            rot = reader.readDouble(), // rotation in radians (not scaled)
            ecc = reader.readDouble(); // ratio (not scaled)
          const full = reader.readDword();
          // Full circle or ellipse
          if (full !== 0) {
            if (Math.abs(ecc - 1.0) < 1e-6) {
              return new CadCircle(new Point2D(cx, cy), r, p);
            } else {
              // Ellipse: major axis along rotation angle
              return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, 0, 2 * Math.PI, p);
            }
          } else {
            // Arc or elliptical arc
            if (Math.abs(ecc - 1.0) < 1e-6) {
              // mathacad同様、負の角度になり得るケースに備えて剰余を二重に取る
              const norm = (deg) => (((deg % 360) + 360) % 360);
              let startDeg = norm((sa + rot) * 180 / Math.PI);
              let endDeg = norm((sa + arc + rot) * 180 / Math.PI);
              // 【重大バグ修正】arc(掃引角)は負値(時計回り)を取り得るが、start/endを
              // 独立に[0,360)へ正規化するとこの符号(方向)情報が失われ、負のarcを持つ
              // 円弧が常に補角側(本来と逆側、270°等)で描画されていた。SFC(arc_featureの
              // ps[7])・P21(TRIMMED_CURVEのsense_agreement)で見つかったのと同じ
              // 「方向情報の欠落」パターン。arcが負の場合は開始・終了をスワップすることで
              // 正しい掃引方向にする(実データ171件全てで180°超スイープが解消することを確認済み)。
              if (arc < 0) {
                const tmp = startDeg;
                startDeg = endDeg;
                endDeg = tmp;
              }
              return new CadArc(new Point2D(cx, cy), r, startDeg, endDeg, p);
            } else {
              // 【修正 0.209】負の開き角は始まりと終わりを入れ替える (円弧と同じ。逆側を描いていた)
              return new CadEllipse(new Point2D(cx, cy), new Point2D(r * Math.cos(rot), r * Math.sin(rot)), ecc, arc < 0 ? sa + arc : sa, arc < 0 ? sa : sa + arc, p);
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        static parseCDataBlock(reader, version) {
          // 【重大修正】以前は bNum(double,8B)+dword+dword+insertPt(2×double)+scaleX+scaleY+rot で
          // 計56バイト読んでいたが、mathacadの実構造は rx,ry,sx,sy,rotation(5×double)+blockIndex(dword)
          // の計44バイト。ズレたままだとこのエンティティ以降の解析位置が全てずれ、
          // ファイル内に一つでもブロック挿入(CDataBlock)があると以降の図形が全て壊れる。
          const p = JwwReader.readCDataBase(reader, version);
          const rx = reader.readDouble(),
            ry = reader.readDouble(); // block insertion point (基点)
          const sx = reader.readDouble(),
            sy = reader.readDouble(); // block scale factors (not coordinates)
          const rot = reader.readDouble(); // radians
          const blockIndex = reader.readDword();
          return new CadInsert("BLOCK_" + blockIndex, new Point2D(rx, ry), sx, sy, rot * 180 / Math.PI, p);
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Parses CDataTen (point data). Returns null for construction/snap points
         * (which are auxiliary and don't appear in DXF output). Only returns CadPoint
         * for explicit point markers (penAttr==100).
         */
        static parseCDataTen(reader, version) {
          const p = JwwReader.readCDataBase(reader, version);
          const px = reader.readDouble(),
            py = reader.readDouble();
          reader.readDword(); // isTemp — mathacad同様、値自体は使わず読み捨てるだけ(位置合わせのため必須)
          // 【重大修正】判定はisTemp(直後に読んだ無関係なDWORD)ではなく、CDataBase由来のpenAttrで行う。
          // mathacad: if (base.penAttr() == 100) のみ追加3フィールド(markerCode/rotation/scale)が存在する。
          if (p.penAttr === 100) {
            reader.readDword(); // markerCode
            reader.readDouble(); // rotation
            reader.readDouble(); // scale
            return new CadPoint(new Point2D(px, py), p);
          }
          // 通常の点(測点・スナップ点)は補助要素として描画抑制する
          return null;
        }
        // -------------------------------------------------------------------------------------------------
        static parseCDataSolid(reader, version) {
          const p = JwwReader.readCDataBase(reader, version);
          // 【重大バグ修正】ファイルのバイト順を p1,p4,p2,p3 とラベル付けしていたが、
          // これは共通のCadSolid描画ロジック(p1→p2→p4→p3の対角順、SXF/DXF由来)と
          // 噛み合わず、JWW由来のハッチング(CDataSolid)が蝶ネクタイ状に自己交差して
          // 描画される原因になっていた。実データで検証したところ、ファイルは単純に
          // 四角形の頂点を順番(隣接順)に格納しており、p1,p2,p4,p3とラベル付けすることで
          // 共通描画ロジック(p1→p2→p4→p3)がそのまま正しい非交差の四角形を描くようになる。
          const p1x = reader.readDouble(),
            p1y = reader.readDouble(),
            p2x = reader.readDouble(),
            p2y = reader.readDouble();
          const p4x = reader.readDouble(),
            p4y = reader.readDouble(),
            p3x = reader.readDouble(),
            p3y = reader.readDouble();
          // mathacadは pen==10 のRGB(DWORD)を読み捨てるだけで独自色には使わない。
          // 独自色を適用すると他箇所と色表現(hex文字列)が食い違い、白黒補正等が効かなくなる。
          if (p.penNumber === 10) {
            reader.readDword();
          }
          return new CadSolid(new Point2D(p1x, p1y), new Point2D(p2x, p2y), new Point2D(p3x, p3y), new Point2D(p4x, p4y), p);
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Block definitions (CDataList) ----
        static parseBlockDefinitions(reader, mfc, blocks, version) {
          if (reader.remaining() < 4) return;
          try {
            const bCnt = reader.readWord();
            if (bCnt <= 0 || bCnt > 10000) return;
            for (let i = 0; i < bCnt; i++) {
              if (JwwReader.readMfcClassTag(reader, mfc) !== "CDataList") break;
              JwwReader.readCDataBase(reader, version);
              const bNum = reader.readDword();
              reader.readDword();
              reader.readDword();
              const bName = reader.readCString(),
                nCnt = reader.readWord();
              const bEnts = [];
              for (let j = 0; j < nCnt; j++) {
                const nCls = JwwReader.readMfcClassTag(reader, mfc);
                if (nCls) try {
                  JwwReader.parseEntityInto(reader, nCls, version, bEnts);
                } catch (e) {
                  break;
                }
              }
              const name = bName || "BLOCK_" + bNum;
              blocks[name] = new CadBlock(name, new Point2D(0, 0), bEnts);
              // "BLOCK_X" での登録も常に行う（Javaの元コードに準拠）
              if (name !== "BLOCK_" + bNum) {
                blocks["BLOCK_" + bNum] = new CadBlock("BLOCK_" + bNum, new Point2D(0, 0), bEnts);
              }
            }
          } catch (e) {
            console.warn("JWW Block parsing error:", e);
          }
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Detects and corrects text heights for JWW files that store text at
         * block-definition scale (half the paper-mm height).
         * <p>
         * Some JWW files define all entities (including direct text) at a reduced
         * scale, with CadInsert entities using a uniform scale factor to bring
         * block content to paper size. Direct text entities lack this INSERT
         * expansion, so they need the same factor applied explicitly.
         * <p>
         * Detection: if all non-dimension CadInsert entities in the entity list
         * share the same yScale value (>1), that factor is applied to all CadText
         * heights in both the entity list and all block definitions.
         */
        static applyTextHeightCorrection(entities, blocks) {
          // Collect yScale values from non-dimension INSERTs
          let unanScale = 0,
            unan = true,
            count = 0,
            hasText = false;
          for (const e of entities) {
            if (e instanceof CadInsert) {
              const b = blocks[e.blockName()];
              if (b && !JwwReader.isDimensionLikeBlock(b)) {
                const ys = Math.abs(e.sy);
                count++;
                if (unanScale === 0) unanScale = ys;
                else if (Math.abs(unanScale - ys) > 0.001) {
                  unan = false;
                  break;
                }
                // Check if any scaled INSERT references a block with text
                if (Math.abs(ys - 1.0) > 0.001 && !hasText)
                  if (b.entities().some(be => be instanceof CadText)) hasText = true;
              }
            }
          }
          // Apply correction only if there's a unanimous scale > 1 across
          // a meaningful number of non-dim INSERTs
          if (!unan || count < 2 || unanScale <= 1.001) return;
          // Scale direct text heights UP by unanimousScale (they are at reduced scale).
          // Block text is NOT scaled here because it will be multiplied by the INSERT
          // yScale during rendering, which naturally produces the correct paper-mm size.
          for (let i = 0; i < entities.length; i++) {
            if (entities[i] instanceof CadText) {
              const t = entities[i];
              // 【修正 0.131】以前は引数 10 個で呼んでおり、縦書きフラグ(isVert)が
              // 常に false へ戻り、文字列長(fitW)・字間(fitSp)も落ちていた。
              // 0.117 で replaceEntityProps() に入れたのと同じ手当てを揃える。
              // fitW/fitSp は文字高と同じ「用紙上の長さ」なので、文字高に掛けるのと
              // 同じ倍率で拡大する(掛けないと等幅組版だけ縮小前の寸法で行われる)。
              // 現状の JWW 経路はこの 3 つを一度も設定しないため、この変更で
              // 挙動が変わるファイルは無い(引数 10 個でも props は正しく渡っており、
              // 属性が消えていたわけではない)。
              const nt = new CadText(t.pos, t.h * unanScale, t.txt, t.rot, t.wf, t.style,
                t.ha, t.va, t.alignPt, !!t.isVert, t._props);
              if (isFinite(t.fitW) && t.fitW > 0) nt.fitW = t.fitW * unanScale;
              if (isFinite(t.fitSp) && t.fitSp !== 0) nt.fitSp = t.fitSp * unanScale;
              entities[i] = nt;
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        static isDimensionLikeBlock(block) {
          if (block.entities().length > 15) return false;
          let hT = false,
            hL = false,
            hC = false;
          for (const e of block.entities()) {
            if (e instanceof CadText) hT = true;
            if (e instanceof CadLine) hL = true;
            if (e instanceof CadCircle || e instanceof CadArc) hC = true;
          }
          return hT && hL && !hC;
        }
        // -------------------------------------------------------------------------------------------------
        // ---- Page layout creation ----
        /**
         * Creates paper layouts by detecting vertical separator lines to determine
         * page boundaries. Falls back to a fixed grid if no separators are detected.
         */
        static createPageLayouts(entities, paperW, paperH) {
          let minX = Infinity,
            maxX = -Infinity,
            minY = Infinity,
            maxY = -Infinity;
          for (const e of entities) {
            const b = e.bounds();
            if (b.minX < minX) minX = b.minX;
            if (b.maxX > maxX) maxX = b.maxX;
            if (b.minY < minY) minY = b.minY;
            if (b.maxY > maxY) maxY = b.maxY;
          }
          // If content fits in a single page, return single centered layout
          if (maxX - minX <= paperW * 1.1 && maxY - minY <= paperH * 1.1) {
            const cx = (minX + maxX) / 2,
              cy = (minY + maxY) / 2;
            const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
            return [new PaperLayout(entities, fb, fb, [], paperW, paperH, 0)];
          }
          const sep = JwwReader.detectPageSeparators(entities, paperW);
          if (sep) return JwwReader.createPagesFromSeparators(entities, paperW, paperH, sep);
          return JwwReader.createPagesWithFixedGrid(entities, paperW, paperH, minX, maxX, minY, maxY);
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Detects vertical separator lines that define page boundaries.
         * Returns split positions (outer edges + interior separator midpoints)
         * and the Y extent of the frame lines, or null if not enough separators found.
         */
        static detectPageSeparators(entities, paperW) {
          let maxVSpan = 0;
          for (const e of entities) {
            if (e instanceof CadLine) {
              const dx = Math.abs(e.endPt.x - e.startPt.x),
                dy = Math.abs(e.endPt.y - e.startPt.y);
              if (dx < 1.0 && dy > maxVSpan) maxVSpan = dy;
            }
          }
          if (maxVSpan < 100) return null;
          const minYSpan = maxVSpan * 0.9;
          let xPos = [],
            fMinY = Infinity,
            fMaxY = -Infinity;
          for (const e of entities) {
            if (e instanceof CadLine) {
              const dx = Math.abs(e.endPt.x - e.startPt.x),
                dy = Math.abs(e.endPt.y - e.startPt.y);
              if (dx < 1.0 && dy >= minYSpan) {
                xPos.push((e.startPt.x + e.endPt.x) / 2);
                const yMin = Math.min(e.startPt.y, e.endPt.y),
                  yMax = Math.max(e.startPt.y, e.endPt.y);
                if (yMin < fMinY) fMinY = yMin;
                if (yMax > fMaxY) fMaxY = yMax;
              }
            }
          }
          if (xPos.length < 3) return null;
          xPos.sort((a, b) => a - b);
          let clusters = [
            [xPos[0]]
          ];
          for (let i = 1; i < xPos.length; i++) {
            const x = xPos[i],
              cur = clusters[clusters.length - 1];
            if (x - cur[cur.length - 1] <= 15.0) cur.push(x);
            else clusters.push([x]);
          }
          const merged = [
            [...clusters[0]]
          ];
          for (let i = 1; i < clusters.length; i++) {
            const cur = clusters[i],
              prev = merged[merged.length - 1];
            if (cur[0] - prev[prev.length - 1] < paperW * 0.25) prev.push(...cur);
            else merged.push([...cur]);
          }
          if (merged.length < 3) return null;
          const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
          return {
            splits,
            fMinY,
            fMaxY
          };
        }
        // -------------------------------------------------------------------------------------------------
        static createPagesFromSeparators(entities, paperW, paperH, sep) {
          const cy = (sep.fMinY + sep.fMaxY) / 2,
            yMin = cy - paperH / 2,
            yMax = cy + paperH / 2;
          const lays = [];
          for (let i = 0; i < sep.splits.length - 1; i++) {
            const sC = (sep.splits[i] + sep.splits[i + 1]) / 2;
            const xMin = sC - paperW / 2,
              xMax = sC + paperW / 2;
            const pEnts = entities.filter(e => {
              const b = e.bounds(),
                ecx = (b.minX + b.maxX) / 2;
              return ecx >= sep.splits[i] && ecx <= sep.splits[i + 1] && b.maxY >= yMin && b.minY <= yMax;
            });
            if (pEnts.length) lays.push(new PaperLayout(pEnts, new Bounds2D(xMin, yMin, xMax, yMax), new Bounds2D(xMin, yMin, xMax, yMax), [], paperW, paperH, 0));
          }
          return lays;
        }
        // -------------------------------------------------------------------------------------------------
        /**
         * Fallback: fixed grid page tiling with area coverage filtering.
         */
        static createPagesWithFixedGrid(entities, paperW, paperH, minX, maxX, minY, maxY) {
          const iMin = Math.floor((minX + paperW / 2) / paperW),
            iMax = Math.floor((maxX + paperW / 2 - 0.001) / paperW);
          const jMin = Math.floor((minY + paperH / 2) / paperH),
            jMax = Math.floor((maxY + paperH / 2 - 0.001) / paperH);
          const lays = [];
          for (let j = jMax; j >= jMin; j--) {
            for (let i = iMin; i <= iMax; i++) {
              const pMinX = i * paperW - paperW / 2,
                pMinY = j * paperH - paperH / 2,
                pMaxX = pMinX + paperW,
                pMaxY = pMinY + paperH;
              const pEnts = entities.filter(e => {
                const b = e.bounds();
                return b.maxX >= pMinX && b.minX <= pMaxX && b.maxY >= pMinY && b.minY <= pMaxY;
              });
              if (pEnts.length) {
                let emx = Infinity,
                  eMx = -Infinity,
                  emy = Infinity,
                  eMy = -Infinity;
                for (const e of pEnts) {
                  const b = e.bounds(),
                    cx1 = Math.max(b.minX, pMinX),
                    cy1 = Math.max(b.minY, pMinY),
                    cx2 = Math.min(b.maxX, pMaxX),
                    cy2 = Math.min(b.maxY, pMaxY);
                  if (cx1 <= cx2 && cy1 <= cy2) {
                    if (cx1 < emx) emx = cx1;
                    if (cx2 > eMx) eMx = cx2;
                    if (cy1 < emy) emy = cy1;
                    if (cy2 > eMy) eMy = cy2;
                  }
                }
                if (((eMx - emx) * (eMy - emy)) / (paperW * paperH) >= 0.10) {
                  lays.push(new PaperLayout(pEnts, new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), [], paperW, paperH, 0));
                }
              }
            }
          }
          return lays;
        }
      }
      // =================================================================================================
      /**
       * Evaluates B-spline curves using De Boor's algorithm.
       */
      class CoordinateTransform { // mathacad/transform/CoordinateTransform.java
        // 引数の形からJavaの3つのコンストラクタ((bounds,margin,scale) / (bounds,margin) / (offsetX,offsetY,maxY,scale))
        // を判別する。(offsetX,offsetY,maxY,scale)はJavaではprivateでforModelInPaper()/forViewport()専用。
        constructor(a, b, c, d) {
          if (a instanceof Bounds2D) {
            const bounds = a,
              margin = b,
              scale = (c === undefined ? 1.0 : c);
            this.offsetX = -bounds.minX + margin;
            this.offsetY = -bounds.minY + margin;
            this.maxY = bounds.height() + 2 * margin;
            this.scale = scale;
          } else {
            this.offsetX = a;
            this.offsetY = b;
            this.maxY = c;
            this.scale = d;
          }
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/transform/CoordinateTransform.java: forModelInPaper()
        // モデル空間をdrawingArea(用紙座標系)へアスペクト比を保って中央寄せで収める変換を作る。
        static forModelInPaper(modelBounds, drawingArea, paperBounds, margin, outputScale = 1.0) {
          const fitScaleX = drawingArea.width() / modelBounds.width();
          const fitScaleY = drawingArea.height() / modelBounds.height();
          const fitScale = Math.min(fitScaleX, fitScaleY);
          const usedW = modelBounds.width() * fitScale;
          const usedH = modelBounds.height() * fitScale;
          const padX = (drawingArea.width() - usedW) / 2;
          const padY = (drawingArea.height() - usedH) / 2;
          const oX = -modelBounds.minX + (drawingArea.minX + padX - paperBounds.minX + margin) / fitScale;
          const oY = -modelBounds.minY + (drawingArea.minY + padY - paperBounds.minY + margin) / fitScale;
          const mY = (paperBounds.height() + 2 * margin) / fitScale;
          return new CoordinateTransform(oX, oY, mY, fitScale * outputScale);
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad/transform/CoordinateTransform.java: forViewport()
        static forViewport(viewport, paperBounds, margin, outputScale = 1.0) {
          const modelH = viewport.modelHeight();
          const vpScale = modelH > 0 ? viewport.paperHeight() / modelH : 1.0;
          const mc = viewport.modelCenter(),
            pc = viewport.paperCenter();
          const oX = -mc.x + (pc.x - paperBounds.minX + margin) / vpScale;
          const oY = -mc.y + (pc.y - paperBounds.minY + margin) / vpScale;
          const mY = (paperBounds.height() + 2 * margin) / vpScale;
          return new CoordinateTransform(oX, oY, mY, vpScale * outputScale);
        }
        // -------------------------------------------------------------------------------------------------
        x(worldX) {
          return (worldX + this.offsetX) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        // mathacad同様、SVG/PDF出力用にY軸を反転する(上原点)。キャンバスのtoScreen()は
        // 別途独自にY反転を行うため、キャンバス合成用途ではこのy()ではなくoffsetY/scale
        // フィールドを直接使い、反転なしの用紙Y座標を計算する。
        y(worldY) {
          return (this.maxY - (worldY + this.offsetY)) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        length(worldLength) {
          return Math.abs(worldLength) * this.scale;
        }
        // -------------------------------------------------------------------------------------------------
        transform(world) {
          return new Point2D(this.x(world.x), this.y(world.y));
        }
        // -------------------------------------------------------------------------------------------------
        // キャンバス合成専用: Y反転を行わない「用紙座標系」へのオフセット+スケール変換。
        // toScreen()が別途Y反転込みで画面へ写像するため、ここでは反転させない。
        toPaperPoint(world) {
          return new Point2D((world.x + this.offsetX) * this.scale, (world.y + this.offsetY) * this.scale);
        }
      }
      // =================================================================================================
      class SplineEvaluator { // mathacad/transform/SplineEvaluator.java
        // -------------------------------------------------------------------------------------------------
        /**
         * Evaluates a B-spline at sample points, returning an approximation as a polyline.
         */
        // 【性能改善 0.120】制御点・ノット・次数はエンティティごとに不変なので、
        // De Boor 法によるサンプリング結果は毎フレーム(パン・ズームのたび)
        // 再計算する必要が無い。ent.__bb (バウンディングボックス) と同じ要領で
        // エンティティ自身にキャッシュする。
        static evaluate(spline) {
          if (spline.__splineEvalCache !== undefined) return spline.__splineEvalCache;
          const result = SplineEvaluator._evaluateUncached(spline);
          spline.__splineEvalCache = result;
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        static _evaluateUncached(spline) {
          const controlPoints = spline.controlPoints();
          if (controlPoints.length === 0) {
            return spline.fitPoints().length === 0 ? [] : spline.fitPoints();
          }
          const knots = spline.knots();
          const degree = spline.degree();
          const n = controlPoints.length;
          // 【修正 0.185】次数が 1〜10 の整数でなければ制御点を結ぶだけにする (負の次数で例外になっていた)
          if (!Number.isInteger(degree) || degree < 1 || degree > 10) return controlPoints;
          if (!knots || knots.length < n + degree + 1) {
            // ノットベクトルが不足している場合は制御点を直接結ぶ
            return controlPoints;
          }
          const tMin = knots[degree];
          const tMax = knots[n];
          const samples = Math.min(Math.max(n * 8, 64), 20000);   // 【修正 0.185】上限 (制御点がとても多いと固まった)
          const result = [];
          for (let i = 0; i <= samples; i++) {
            let t = tMin + (tMax - tMin) * i / samples;
            t = Math.max(tMin, Math.min(tMax - 1e-10, t));
            result.push(this.deBoor(degree, knots, controlPoints, t));
          }
          return result;
        }
        // -------------------------------------------------------------------------------------------------
        // De Boor's Algorithm
        static deBoor(degree, knots, controlPoints, t) {
          const n = controlPoints.length;
          let k = degree;
          // 【性能改善 0.185】区間は二分探索で探す (0.184 は先頭から順に見ていた)。
          // knots[i] <= t となる最大の i を探し、t < knots[i + 1] なら採る。ノットは昇順なので結果は同じ。
          {
            let lo = degree, hi = n - 1;
            if (lo <= hi && t >= knots[lo]) {
              while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (knots[mid] <= t) lo = mid; else hi = mid - 1; }
              if (t < knots[lo + 1]) k = lo;
            }
          }
          const d = Array.from({
            length: degree + 1
          }, () => [0, 0]);
          for (let j = 0; j <= degree; j++) {
            const idx = Math.max(0, Math.min(n - 1, k - degree + j));
            d[j][0] = controlPoints[idx].x;
            d[j][1] = controlPoints[idx].y;
          }
          for (let r = 1; r <= degree; r++) {
            for (let j = degree; j >= r; j--) {
              const idx = k - degree + j;
              const denom = knots[idx + degree - r + 1] - knots[idx];
              if (Math.abs(denom) < 1e-12) continue;
              const alpha = (t - knots[idx]) / denom;
              d[j][0] = (1 - alpha) * d[j - 1][0] + alpha * d[j][0];
              d[j][1] = (1 - alpha) * d[j - 1][1] + alpha * d[j][1];
            }
          }
          return new Point2D(d[degree][0], d[degree][1]);
        }
      }
      // =================================================================================================
    