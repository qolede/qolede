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
