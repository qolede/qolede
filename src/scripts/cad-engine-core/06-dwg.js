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
