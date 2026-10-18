        const FileInfo = {
          fmt(bytes) {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / 1024 / 1024).toFixed(2) + ' MB';
          },
          // 【追加 0.257】一太郎の「シート」と数の行 (0.253・0.249 の行を切り出した)。シートを切り替えたときは
          // replaceJtdRows で、属性の中のこの行だけを差し替える (Claude のコードレビュー_0256 の C2。0.256 は開いたときのまま)
          JTD_TAGS: ['シート', '文字数', 'ルビ', '表', '改ページ', '文字のある枠', '画像', '文字枠・図形'],
          jtdRows(c) {
            let html = '';
            if (c.jtdSheets && c.jtdSheets.length > 1) {   // 【追加 0.253】シート
              const k = c.jtdCurrent || 0;
              html += FileInfo.row('シート', c.jtdSheets.length + ' 枚中 ' + (k + 1) + ' 枚目「' + c.jtdSheets[k] + '」' +
                (k === c.jtdActive ? ' (一太郎で開いたときのシート)' : ' (一太郎で開いたときは ' + (c.jtdActive + 1) + ' 枚目「' + c.jtdSheets[c.jtdActive] + '」)'));
            }
            if (c.stats) {   // 【追加 0.249】jtdviewer.html の「文書の情報」に合わせる
              const st = c.stats, nf = (v) => Number(v || 0).toLocaleString('ja-JP');
              html += FileInfo.row('文字数', nf(st.chars) + ' 字 (空白を除く本文)');
              html += FileInfo.row('ルビ', nf(st.ruby) + ' 箇所');
              html += FileInfo.row('表', nf(st.tables) + ' 個');
              html += FileInfo.row('改ページ', nf(st.pageBreaks) + ' 箇所');
              html += FileInfo.row('文字のある枠', nf(st.boxes) + ' 個');
              html += FileInfo.row('画像', nf(st.images) + ' 枚' + (st.placed ? ' (うち本文の位置 ' + nf(st.placed) + ' 枚)' : '') +   // 【追加 0.252】(0.254 本文の位置)
                (st.unsupported ? '、表示できない埋め込み ' + nf(st.unsupported) + ' 個' : ''));
              if (st.vectors) html += FileInfo.row('文字枠・図形', nf(st.vectors) + ' 個 (本文の後ろに一覧。位置は再現しない)');   // 【追加 0.255】
            }
            return html;
          },
          replaceJtdRows(c) {
            const attrEl = document.getElementById('overlay-attr');
            if (!attrEl || !c || c.format !== 'jtd') return;
            const tagOf = (r) => { const t = r.querySelector('.attr-tag'); return t ? t.textContent : ''; };
            const rows = Array.from(attrEl.children).filter(r => r.classList.contains('attr-row'));
            const k = rows.findIndex(r => tagOf(r) === '表示の範囲');   // 一太郎の行はこの行の直後に並ぶ
            if (k < 0) return;
            const old = [];
            for (let j = k + 1; j < rows.length && FileInfo.JTD_TAGS.includes(tagOf(rows[j])); j++) old.push(rows[j]);
            rows[k].insertAdjacentHTML('afterend', safeSanitize(FileInfo.jtdRows(c)));
            old.forEach(r => r.remove());
          },
          row(tag, val) {
            if (val === undefined || val === null || val === '') return '';
            return `<div class="attr-row"><span class="attr-tag">${escapeHtml(String(tag))}</span> ${escapeHtml(String(val))}</div>`;
          },
          async head(file, n) {
            return new Uint8Array(await file.slice(0, n).arrayBuffer());
          },
          ascii(u8, from, len) {
            let s = '';
            for (let i = from; i < Math.min(u8.length, from + len); i++) s += String.fromCharCode(u8[i]);
            return s;
          },
          // 【追加】バイナリDXFのヘッダから $ACADVER の値(AC1032 等)を取り出す。
          //
          // バイナリDXFは "AutoCAD Binary DXF\r\n\x1A\x00" という22バイトの
          // 固定シグネチャで始まり、その直後からグループコードが並ぶ。
          // 実ファイル(電子成果品CADsample の arc_2000〜2013・line_2000〜2013 等)
          // を実測したところ、グループコードは大小に関わらず常に2バイトの
          // リトルエンディアン整数、値が文字列型のときは NUL 終端の ASCII
          // という単純な形で読めた。ヘッダー冒頭は必ず
          //   0/SECTION, 2/HEADER, 9/$ACADVER, 1/<バージョン>, …
          // の順(すべて文字列型のグループコード)なので、この並びだけを
          // 目当てに軽く辿れば十分で、汎用のバイナリDXFパーサは要らない。
          // 想定と違う並びに出会ったら例外にせず null を返す(表示が1行
          // 増えないだけで、他の属性表示には影響しない)。
          binaryDxfAcadVer(u8) {
            let pos = 22; // シグネチャ22バイトの直後から
            let sawAcadVerTag = false;
            for (let i = 0; i < 20 && pos + 2 <= u8.length; i++) {
              const code = u8[pos] | (u8[pos + 1] << 8);
              pos += 2;
              let s = '';
              while (pos < u8.length && u8[pos] !== 0) { s += String.fromCharCode(u8[pos]); pos++; }
              pos++; // NUL 終端を読み飛ばす
              if (sawAcadVerTag && code === 1) return s || null;
              sawAcadVerTag = (code === 9 && s === '$ACADVER');
            }
            return null;
          },
          // ---- 文字コードの推定 ------------------------------------------------------------------
          detectCharset(u8) {
            if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return 'UTF-8 (BOM付き)';
            if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return 'UTF-16LE (BOM付き)';
            if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return 'UTF-16BE (BOM付き)';
            // XML 宣言の encoding= を優先
            const head = FileInfo.ascii(u8, 0, 200);
            const m = /encoding\s*=\s*['"]([\w\-]+)['"]/i.exec(head);
            if (m) return m[1] + ' (宣言)';
            // UTF-8 として妥当かどうかで判定
            try {
              new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(0, Math.min(u8.length, 4096) & ~3));
              let hasMulti = false;
              for (let i = 0; i < u8.length; i++) if (u8[i] >= 0x80) { hasMulti = true; break; }
              return hasMulti ? 'UTF-8(推定)' : 'ASCII';
            } catch (e) {
              return 'Shift_JIS(推定)';
            }
          },
          // ---- 形式ごとの情報 --------------------------------------------------------------------
          async describeFormat(fileData) {
            const file = fileData.file;
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const u8 = await FileInfo.head(file, 4096);
            let html = '';
            if (ext === 'dxf') {
              const sentinel = FileInfo.ascii(u8, 0, 18);
              const isBinary = sentinel === 'AutoCAD Binary DXF';
              html += FileInfo.row('形式', 'DXF(Drawing Exchange Format)');
              html += FileInfo.row('DXF種別', isBinary ? 'バイナリDXF' : 'アスキーDXF');
              if (!isBinary) {
                const txt = new TextDecoder('shift_jis').decode(u8);
                const m = /\$ACADVER\s*[\r\n]+\s*1\s*[\r\n]+\s*(AC\d+)/.exec(txt);
                if (m) html += FileInfo.row('$ACADVER', m[1] + ' (' + FileInfo.acadVer(m[1]) + ')');
                html += FileInfo.row('文字コード', FileInfo.detectCharset(u8));
              } else {
                const ver = FileInfo.binaryDxfAcadVer(u8);
                if (ver) html += FileInfo.row('$ACADVER', ver + ' (' + FileInfo.acadVer(ver) + ')');
              }
            } else if (ext === 'dwg') {
              const ver = FileInfo.ascii(u8, 0, 6);
              html += FileInfo.row('形式', 'DWG (AutoCAD 図面)');
              html += FileInfo.row('バージョン', ver + ' (' + FileInfo.acadVer(ver) + ')');
            } else if (ext === 'sfc' || ext === 'p21' || ext === 'sxf' ||
              ext === 'sfz' || ext === 'p2z') {
              // 【追加 0.142】sfz / p2z は ZIP 圧縮された SXF。書庫の情報を先に
              // 出してから、中身を展開して従来と同じ HEADER の読み方をする。
              // 展開に失敗しても書庫の情報だけは出す (何が入っているかは見える)。
              let sxfBytes = u8;
              let innerKind = ext;
              const isZipped = (ext === 'sfz' || ext === 'p2z') &&
                u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4B;
              if (ext === 'sfz' || ext === 'p2z') {
                html += FileInfo.row('形式',
                  ext === 'sfz' ? 'SXF (SFZ / SFC を ZIP 圧縮)' : 'SXF (P2Z / P21 を ZIP 圧縮)');
              }
              if (!isZipped && (ext === 'sfz' || ext === 'p2z')) {
                // 中身が ZIP でない (圧縮せずに名前だけ変えたもの)。素の SXF として読む。
                html += FileInfo.row('書庫', 'ZIP ではありません (中身をそのまま SXF として読みます)');
                innerKind = SxfZipReader.sniffKind(u8, fileData.name);
              } else if (isZipped) {
                try {
                  if (typeof SxfZipReader === 'undefined') throw new Error('解析部が読み込まれていません');
                  const buf = await file.arrayBuffer();
                  const entries = SxfZipReader.listEntries(buf);
                  const target = SxfZipReader.pickEntry(entries);
                  if (entries.length > 1) html += FileInfo.row('書庫の中身', entries.length + ' 件');
                  if (target) {
                    html += FileInfo.row('圧縮前のファイル名', target.name);
                    html += FileInfo.row('圧縮前のサイズ', FileInfo.fmt(target.uSize));
                    html += FileInfo.row('圧縮方式', target.method === 0 ? '無圧縮' :
                      (target.method === 8 ? 'Deflate' : 'method=' + target.method));
                    // 【変更 0.212】先頭 4 KB だけ展開する (コードレビュー_0209 の M3)
                    const raw = await SxfZipReader.extract(buf, target, 4096);
                    sxfBytes = raw.subarray(0, Math.min(raw.length, 4096));
                    innerKind = SxfZipReader.sniffKind(raw, target.name);
                  } else {
                    // 書庫は開けたが SXF が入っていない。中身の名前を出して終わる。
                    html += FileInfo.row('書庫', 'SXF (SFC / P21) が見つかりません' +
                      (entries.length ? ': ' + entries.map(e => e.name).slice(0, 5).join(', ') : ''));
                    sxfBytes = null;
                  }
                } catch (e) {
                  html += FileInfo.row('展開', '失敗: ' + (e && e.message ? e.message : e));
                  sxfBytes = null;
                }
              } else {
                html += FileInfo.row('形式', ext === 'p21' ? 'SXF (P21 / STEP物理ファイル)' : 'SXF (SFC / フィーチャコメント形式)');
              }
              if (!sxfBytes) return html;
              const txt = new TextDecoder('shift_jis').decode(sxfBytes);
              if (ext === 'sfz' || ext === 'p2z') {
                html += FileInfo.row('中身の形式',
                  innerKind === 'p21' ? 'P21 (STEP物理ファイル)' : 'SFC (フィーチャコメント形式)');
              }
              // 【削除 0.128】FILE_SCHEMA は表示していたが、SXF の仕様上
              // 常に "ASSOCIATIVE_DRAUGHTING" 固定であり(実データでも全件
              // 一致)、ファイルごとに変わらない値を表示しても意味が無いとの
              // 指摘を受けて削除した。
              // 【追加 0.141】HEADER の文字列は ISO 10303-21 の書き方で
              // 符号化されている。日本語は \X2\<UTF-16 の 16 進>\X0\ になり、
              // そのまま出すと「\X2\FF2130DE…\X0\.p21」と見えてしまう。
              // 解析部が図形の文字に使っているデコーダをそのまま使う。
              const stepStr = (v) => {
                if (v == null) return v;
                try {
                  if (typeof SxfFeatureParser !== 'undefined' &&
                    typeof SxfFeatureParser.decodeStepString === 'function') {
                    return SxfFeatureParser.decodeStepString(v);
                  }
                } catch (e) {}
                return v;   // 解析部が居ないときは従来どおり素のまま
              };
              const desc = /FILE_DESCRIPTION\s*\(\s*\(\s*'([^']*)'/i.exec(txt);
              if (desc) html += FileInfo.row('FILE_DESCRIPTION', stepStr(desc[1]));
              const lvl = /SXF\s*(?:Ver\.?\s*)?([0-9]+\.[0-9]+)/i.exec(txt);
              if (lvl) html += FileInfo.row('SXFレベル', 'Ver. ' + lvl[1]);
              // 【追加】FILE_NAME の 5 番目のパラメータ(PREPROCESSOR_VERSION)。
              // SXF の HEADER は
              //   FILE_NAME(name, time_stamp, (author...), (organization...),
              //             preprocessor_version, originating_system, authorisation)
              // という並びで、3・4 番目がリスト(丸括弧)になっている。
              // 単純に文字列を順に拾うと3番目のリストの中身を作成日時と
              // 誤認するため、リスト2つぶんを読み飛ばしてから5番目を拾う。
              // 【追加 0.127】6 番目の ORIGINATING_SYSTEM(作成システム。
              // 実データでは "Jw_cad" 等)も同じ正規表現で拾えるので表示する。
              const fn = /FILE_NAME\s*\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*\(([^)]*)\)\s*,\s*\(([^)]*)\)\s*,\s*'([^']*)'\s*,\s*'([^']*)'/i.exec(txt);
              if (fn) {
                // 【変更 0.141】4 つとも STEP の文字列なので同じ扱いにする。
                // 実データで符号化が現れるのは原ファイル名 (123 件中 81 件) と
                // ORIGINATING_SYSTEM (63 件) だが、符号化されていない文字列は
                // デコーダがそのまま返すので、field ごとに分けない。
                html += FileInfo.row('原ファイル名', stepStr(fn[1]));
                html += FileInfo.row('作成日時', stepStr(fn[2]));
                html += FileInfo.row('PREPROCESSOR_VERSION', stepStr(fn[5]));
                html += FileInfo.row('ORIGINATING_SYSTEM', stepStr(fn[6]));
              }
              // 【変更 0.142】sfz / p2z では展開後の中身から判定する
              html += FileInfo.row('文字コード', FileInfo.detectCharset(sxfBytes));
            } else if (ext === 'jww' || ext === 'jwc') {
              // 【バグ修正】バージョンは "JwwData."/"JwcData." というASCII
              // シグネチャ(8バイト)の直後に、文字列ではなく4バイトの
              // リトルエンディアン符号なし整数として入っている(実測: 230→2.30、
              // 300→3.00、351→3.51、420→4.20、600→6.00、700→7.00。
              // ファイル名に付く "v2.30-2.51" 等のバージョン範囲表記とも一致)。
              // 以前はこれを ASCII の "JwwData.(\d+)" として正規表現で拾おうと
              // していたが、実体が数字の文字コードと一致しない生のバイト列
              // なのでほぼ常に不一致となり、バージョンが一度も表示されて
              // いなかった。
              const sig = FileInfo.ascii(u8, 0, 8);
              // 【追加 0.190】DOS 版の JWC は先頭が "jw_cad(c)data" で、版数は持たない
              if (FileInfo.ascii(u8, 0, 13) === 'jw_cad(c)data') html += FileInfo.row('形式', 'Jw_cad 図面 (DOS 版 JWC)');
              else html += FileInfo.row('形式', 'Jw_cad 図面');
              if ((sig === 'JwwData.' || sig === 'JwcData.') && u8.length >= 12) {
                const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
                const verRaw = dv.getUint32(8, true);
                html += FileInfo.row('バージョン', (verRaw / 100).toFixed(2));
              }
            } else if (ext === 'pdf') {
              const m = /%PDF-([0-9.]+)/.exec(FileInfo.ascii(u8, 0, 16));
              html += FileInfo.row('形式', 'PDF');
              if (m) html += FileInfo.row('PDFバージョン（ヘッダー）', m[1]);
              html += await PdfMetadata.html(fileData);
            } else if (ext === 'tif' || ext === 'tiff') {
              const le = u8[0] === 0x49 && u8[1] === 0x49;
              html += FileInfo.row('形式', 'TIFF');
              html += FileInfo.row('バイト順', le ? 'リトルエンディアン (II)' : 'ビッグエンディアン (MM)');
              if (TiffPager.fileData === fileData) {
                if (TiffPager.count) html += FileInfo.row('ページ数', TiffPager.count + ' ページ');
                if (TiffPager.size) html += FileInfo.row('画素数', TiffPager.size.w + ' × ' + TiffPager.size.h + ' px');
                const ti = TiffPager.info;
                if (ti) {
                  html += FileInfo.row('圧縮方式', ti.compression);
                  html += FileInfo.row('色の解釈', ti.photometric);
                  html += FileInfo.row('ビット/サンプル', ti.bitsPerSample);
                  html += FileInfo.row('サンプル/画素', ti.samplesPerPixel);
                  if (ti.xResolution) html += FileInfo.row('解像度', Math.round(ti.xResolution) + ' × ' + Math.round(ti.yResolution || ti.xResolution) + ' / ' + (ti.resolutionUnit || ''));
                  if (ti.software) html += FileInfo.row('作成ソフト', ti.software);
                  if (ti.description) html += FileInfo.row('説明', ti.description);
                }
              }
            } else if (ext === 'svgz') {   // 【追加 0.250】
              const gz = Svgz.isGzip(u8);
              html += FileInfo.row('形式', gz ? 'SVGZ (SVG を gzip で圧縮)' : (Svgz.looksSvg(u8) ? 'SVG (拡張子は .svgz だが圧縮していない)' : '不明 (gzip でも SVG でもない)'));
              if (gz) {
                try {
                  const svg = await Svgz.toSvg(file);
                  html += FileInfo.row('展開後のサイズ', FileInfo.fmt(svg.size) + ' (' + svg.size.toLocaleString() + ' バイト)');
                } catch (e) {
                  html += FileInfo.row('展開', e && e.message ? e.message : String(e));
                }
              }
            } else if (ext === 'png') {
              html += FileInfo.row('形式', 'PNG');
              if (u8.length > 24) {
                const dv = new DataView(u8.buffer, u8.byteOffset);
                html += FileInfo.row('画素数', dv.getUint32(16) + ' × ' + dv.getUint32(20) + ' px');
              }
            } else if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) {
              html += FileInfo.row('形式', 'JPEG');
              // 【追加 0.104】JPEG だけ画素数が出ていなかった。
              const px = await FileInfo.pixelSize(fileData);
              if (px) html += FileInfo.row('画素数', px.w + ' × ' + px.h + ' px (' + FileInfo.megaPixels(px.w, px.h) + ')');
            } else if (TextView.active && TextView.file === file) {
              // 【追加 0.179】表示のときに判定した文字コードと行数を出す
              const nm = (TextView.ENCODINGS.find(x => x[0] === TextView.encoding()) || ['', TextView.encoding()])[1];
              html += FileInfo.row('文字コード', nm + (TextView.enc === 'auto' ? ' (自動判定)' : ' (手動で選択)'));
              html += FileInfo.row('行数', TextView.lines.toLocaleString());
              if (TextView.guessed) html += FileInfo.row('表示', '中身が文字のため、文字として表示');
            } else if (['xml', 'txt', 'csv', 'htm', 'html'].includes(ext)) {
              html += FileInfo.row('文字コード', FileInfo.detectCharset(u8));
            } else if (FileTypeConfig.office.exts.includes(ext)) {
              // 【追加 0.178】Excel・Word: 表示のときに読んだ概要 (文書のプロパティ) を出す
              const c = OfficeView.infoCache.get(file);
              const fmtName = { xlsx: 'Excel ブック (Office Open XML)', xls: 'Excel 97-2003 ブック (BIFF8)',
                docx: 'Word 文書 (Office Open XML)', doc: 'Word 97-2003 文書', pptx: 'PowerPoint プレゼンテーション (Office Open XML)',
                jtd: '一太郎文書' };   // 【追加 0.247】
              html += FileInfo.row('形式', c ? fmtName[c.format] : (StatusBar.KIND[ext] || ext.toUpperCase()));
              if (c) {
                const inf = c.info || {};
                const d = (v) => v instanceof Date && !isNaN(v) ? v.toLocaleString('ja-JP') : '';
                html += FileInfo.row('表題', inf.title || '');
                html += FileInfo.row('作成者', inf.creator || '');
                html += FileInfo.row('最終更新者', inf.lastModifiedBy || '');
                html += FileInfo.row('作成日時 (文書)', d(inf.created));
                html += FileInfo.row('更新日時 (文書)', d(inf.modified));
                html += FileInfo.row('作成アプリ', inf.application || '');
                if (c.sheets) {
                  const hid = c.sheets.filter(s => s.state !== 'visible').length;
                  html += FileInfo.row('シート数', c.sheets.length + (hid ? ' (うち非表示 ' + hid + ')' : ''));
                }
                if (inf.pages) html += FileInfo.row(c.format === 'jtd' ? 'ページ数 (一太郎の記録)' : 'ページ数 (Word の記録)', inf.pages);   // 【変更 0.251】R12
                html += FileInfo.row('表示の方法', c.lib ? '表示用ライブラリ (@silurus/ooxml)' : (c.lite ? '内蔵の読み取り (簡易表示)' : '内蔵の読み取り'));
                if (c.format === 'jtd') html += FileInfo.row('表示の範囲', '本文の文字・ルビ・改ページ・表と、用紙・余白・行数、文字の書体・大きさ・太字・下線・色、段落の揃え・字下げ・行送り、表の罫線と線の種類 (読み取れた文書のみ)、埋め込まれた画像 (JPEG・PNG・GIF) と文字枠・図形 (位置の分かるものは用紙の上に重ねる)、枠の中の文字 (セルの結合・文字の回り込み・縦書き・ヘッダー・脚注・原本の改行位置とページ割りは再現しない)');   // 【追加 0.247】(0.249 で表と枠、0.260 で書式、0.261 で書体・行送り・罫線)
                if (c.format === 'jtd') html += FileInfo.jtdRows(c);   // 【変更 0.257】シートと数の行は jtdRows に (切り替えで差し替える)
              }
            }
            return html;
          },
          // ---- 画素数 --------------------------------------------------------------------------
          // 【追加 0.104】JPEG/PNG/GIF/BMP の画素数をヘッダから読む。
          // 表示中の <img> の naturalWidth に頼ると、サムネイル一覧のように
          // まだ読み込んでいない場合に取れないので、ファイル自身から求める。
          // 同じファイルを何度も読まないよう結果を控えておく。
          // Fileを鍵にして、別の成果品の同一IDや遅れて完了した旧処理を分離する。
          _pxCache: new WeakMap(),
          async pixelSize(fileData) {
            if (!fileData || !fileData.file) return null;
            const key = fileData.file;
            if (FileInfo._pxCache.has(key)) return FileInfo._pxCache.get(key);
            let r = null;
            try {
              r = await FileInfo._readPixelSize(fileData);
            } catch (e) {
              r = null;
            }
            if (r) FileInfo._pxCache.set(key, r);
            return r;
          },
          async _readPixelSize(fileData) {
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const f = fileData.file;
            if (ext === 'png') {
              const u8 = await FileInfo.head(f, 32);
              if (u8.length < 24) return null;
              const dv = new DataView(u8.buffer, u8.byteOffset);
              return { w: dv.getUint32(16), h: dv.getUint32(20) };
            }
            if (ext === 'gif') {
              const u8 = await FileInfo.head(f, 12);
              if (u8.length < 10) return null;
              return { w: u8[6] | (u8[7] << 8), h: u8[8] | (u8[9] << 8) };
            }
            if (ext === 'bmp') {
              const u8 = await FileInfo.head(f, 32);
              if (u8.length < 26) return null;
              const dv = new DataView(u8.buffer, u8.byteOffset);
              return { w: dv.getInt32(18, true), h: Math.abs(dv.getInt32(22, true)) };
            }
            if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) {
              // JPEG は SOFn マーカー(0xC0〜0xCF、ただし C4/C8/CC を除く)に
              // 縦横が入っている。マーカーを順に辿るだけなので先頭数十KBで足りるが、
              // EXIF サムネイルが大きいこともあるので 512KB まで見る。
              const u8 = await FileInfo.head(f, 512 * 1024);
              const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
              if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
              let off = 2;
              while (off + 9 < dv.byteLength) {
                if (dv.getUint8(off) !== 0xFF) { off++; continue; }
                const m = dv.getUint8(off + 1);
                if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
                if (m === 0xDA) break; // 画像データ開始
                const size = dv.getUint16(off + 2);
                if (size < 2) break;
                if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
                  return { h: dv.getUint16(off + 5), w: dv.getUint16(off + 7) };
                }
                off += 2 + size;
              }
              return null;
            }
            if (['tif', 'tiff'].includes(ext) && TiffPager.fileData === fileData && TiffPager.size) {
              return { w: TiffPager.size.w, h: TiffPager.size.h };
            }
            return null;
          },
          // 「123 万画素」表記。カタログ等で使われる丸め方に合わせる。
          megaPixels(w, h) {
            const mp = (w * h) / 10000;
            if (mp >= 100) return Math.round(mp) + ' 万画素';
            if (mp >= 10) return mp.toFixed(1) + ' 万画素';
            return Math.round(w * h / 1000) / 10 + ' 万画素';
          },
          acadVer(code) {
            const m = {
              'AC1006': 'R10', 'AC1009': 'R11/R12', 'AC1012': 'R13', 'AC1014': 'R14',
              'AC1015': '2000/2000i/2002', 'AC1018': '2004/2005/2006',
              'AC1021': '2007/2008/2009', 'AC1024': '2010/2011/2012',
              'AC1027': '2013〜2017', 'AC1032': '2018以降'
            };
            return m[code] || '不明';
          },
          // ---- EXIF ------------------------------------------------------------------------------
          async exifHtml(fileData) {
            const ext = (fileData.name.split('.').pop() || '').toLowerCase();
            const isJpeg = ['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext);
            const isTiff = ['tif', 'tiff'].includes(ext);
            if (!isJpeg && !isTiff) return '';
            try {
              const buf = await fileData.file.slice(0, 256 * 1024).arrayBuffer();
              const tags = isJpeg ? Exif.fromJpeg(buf) : Exif.fromTiff(buf);
              if (!tags || Object.keys(tags).length === 0) return '';
              let html = '<div class="attr-row attr-header">EXIF情報</div>';
              for (const [k, v] of Object.entries(tags)) html += FileInfo.row(k, v);
              return html;
            } catch (e) {
              return '';
            }
          },
          // ---- まとめ ----------------------------------------------------------------------------
          async html(fileData) {
            if (!fileData || !fileData.file) return '';
            const f = fileData.file;
            let html = '<div class="attr-row attr-header">ファイル属性</div>';
            html += FileInfo.row('ファイル名', fileData.name);
            html += FileInfo.row('格納パス', f.customPath || '');
            html += FileInfo.row('サイズ', FileInfo.fmt(f.size) + ' (' + f.size.toLocaleString() + ' バイト)');
            if (f.lastModified) html += FileInfo.row('更新日時', new Date(f.lastModified).toLocaleString('ja-JP'));
            try { html += await FileInfo.describeFormat(fileData); } catch (e) {}
            try { html += await FileInfo.exifHtml(fileData); } catch (e) {}
            try { html += await PhotoAuth.html(fileData); } catch (e) {}   // 【追加 0.197】
            return html;
          }
        };

        // =================================================================================================
        // 最小構成の EXIF リーダ(外部ライブラリ不要)
        //  ・JPEG の APP1(Exif) と TIFF の IFD を読む
        //  ・IFD0 / ExifIFD / GPSIFD の主要タグのみを人間可読な形にして返す
        // =================================================================================================
        const Exif = {
          TAGS: {
            0x010F: 'メーカー', 0x0110: '機種', 0x0112: '向き(Orientation)',
            0x011A: 'X解像度', 0x011B: 'Y解像度', 0x0128: '解像度単位',
            0x0131: 'ソフトウェア', 0x0132: '更新日時', 0x013B: '作成者',
            0x8298: '著作権', 0x0100: '画像幅', 0x0101: '画像高さ',
            0x9003: '撮影日時', 0x9004: 'デジタル化日時',
            0x829A: '露出時間', 0x829D: 'F値', 0x8827: 'ISO感度',
            0x9204: '露出補正', 0x920A: '焦点距離', 0xA002: '画素数(幅)', 0xA003: '画素数(高さ)',
            0x9207: '測光モード', 0x9209: 'フラッシュ', 0xA405: '35mm換算焦点距離',
            0xA434: 'レンズ'
          },
          GPS_TAGS: {
            0x0001: 'GPS緯度(N/S)', 0x0002: 'GPS緯度', 0x0003: 'GPS経度(E/W)',
            0x0004: 'GPS経度', 0x0005: 'GPS高度基準', 0x0006: 'GPS高度',
            0x0012: 'GPS測地系', 0x001D: 'GPS日付'
          },
          fromJpeg(buf) {
            const dv = new DataView(buf);
            if (dv.getUint16(0) !== 0xFFD8) return null;
            let off = 2;
            while (off + 4 < dv.byteLength) {
              if (dv.getUint8(off) !== 0xFF) break;
              const marker = dv.getUint8(off + 1);
              const size = dv.getUint16(off + 2);
              if (marker === 0xE1) {
                const sig = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5),
                  dv.getUint8(off + 6), dv.getUint8(off + 7));
                if (sig === 'Exif') return Exif._readTiff(dv, off + 10);
              }
              if (marker === 0xDA) break; // 画像データ開始
              off += 2 + size;
            }
            return null;
          },
          fromTiff(buf) {
            return Exif._readTiff(new DataView(buf), 0);
          },
          _readTiff(dv, base) {
            if (base + 8 > dv.byteLength) return null;
            const b0 = dv.getUint8(base), b1 = dv.getUint8(base + 1);
            let le;
            if (b0 === 0x49 && b1 === 0x49) le = true;
            else if (b0 === 0x4D && b1 === 0x4D) le = false;
            else return null;
            if (dv.getUint16(base + 2, le) !== 42) return null;
            const ifd0 = dv.getUint32(base + 4, le);
            const out = {};
            const sub = Exif._readIfd(dv, base, base + ifd0, le, Exif.TAGS, out);
            if (sub.exif) Exif._readIfd(dv, base, base + sub.exif, le, Exif.TAGS, out);
            if (sub.gps) {
              const g = {};
              Exif._readIfd(dv, base, base + sub.gps, le, Exif.GPS_TAGS, g);
              Exif._formatGps(g, out);
            }
            return out;
          },
          _readIfd(dv, base, off, le, dict, out) {
            const links = {};
            if (off + 2 > dv.byteLength) return links;
            const count = dv.getUint16(off, le);
            for (let i = 0; i < count; i++) {
              const e = off + 2 + i * 12;
              if (e + 12 > dv.byteLength) break;
              const tag = dv.getUint16(e, le);
              const type = dv.getUint16(e + 2, le);
              const num = dv.getUint32(e + 4, le);
              if (tag === 0x8769) { links.exif = dv.getUint32(e + 8, le); continue; }
              if (tag === 0x8825) { links.gps = dv.getUint32(e + 8, le); continue; }
              const name = dict[tag];
              if (!name) continue;
              const v = Exif._value(dv, base, e, type, num, le);
              if (v !== null && v !== undefined && v !== '') out[name] = Exif._pretty(tag, v);
            }
            return links;
          },
          _value(dv, base, entry, type, num, le) {
            const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
            const sz = sizes[type];
            if (!sz) return null;
            const total = sz * num;
            let p = entry + 8;
            if (total > 4) {
              p = base + dv.getUint32(entry + 8, le);
              if (p + total > dv.byteLength) return null;
            }
            if (type === 2) {
              let s2 = '';
              for (let i = 0; i < num; i++) {
                const c = dv.getUint8(p + i);
                if (c === 0) break;
                s2 += String.fromCharCode(c);
              }
              return s2.trim();
            }
            const vals = [];
            for (let i = 0; i < num && i < 8; i++) {
              const q = p + i * sz;
              if (q + sz > dv.byteLength) break;
              if (type === 1 || type === 7) vals.push(dv.getUint8(q));
              else if (type === 3) vals.push(dv.getUint16(q, le));
              else if (type === 4) vals.push(dv.getUint32(q, le));
              else if (type === 9) vals.push(dv.getInt32(q, le));
              else if (type === 5) {
                const a = dv.getUint32(q, le), b = dv.getUint32(q + 4, le);
                vals.push(b ? a / b : 0);
              } else if (type === 10) {
                const a = dv.getInt32(q, le), b = dv.getInt32(q + 4, le);
                vals.push(b ? a / b : 0);
              }
            }
            return vals.length === 1 ? vals[0] : vals;
          },
          _pretty(tag, v) {
            if (tag === 0x0112) {
              return { 1: '通常', 3: '180°回転', 6: '時計回り90°', 8: '反時計回り90°' }[v] || v;
            }
            if (tag === 0x829A) return (v < 1 && v > 0) ? ('1/' + Math.round(1 / v) + ' 秒') : (v + ' 秒');
            if (tag === 0x829D) return 'F' + (Math.round(v * 10) / 10);
            if (tag === 0x920A || tag === 0xA405) return (Math.round(v * 10) / 10) + ' mm';
            if (Array.isArray(v)) return v.join(', ');
            if (typeof v === 'number') return Math.round(v * 10000) / 10000;
            return v;
          },
          _formatGps(g, out) {
            const dms = (a) => Array.isArray(a) ? (a[0] + a[1] / 60 + a[2] / 3600) : a;
            if (g['GPS緯度'] !== undefined) {
              const lat = dms(g['GPS緯度']);
              const ref = g['GPS緯度(N/S)'] || 'N';
              out['GPS緯度'] = ref + ' ' + (Math.round(lat * 1000000) / 1000000) + '°';
            }
            if (g['GPS経度'] !== undefined) {
              const lon = dms(g['GPS経度']);
              const ref = g['GPS経度(E/W)'] || 'E';
              out['GPS経度'] = ref + ' ' + (Math.round(lon * 1000000) / 1000000) + '°';
            }
            if (g['GPS高度'] !== undefined) out['GPS高度'] = (Math.round(g['GPS高度'] * 100) / 100) + ' m';
            if (g['GPS日付'] !== undefined) out['GPS日付'] = g['GPS日付'];
          }
        };

        // =================================================================================================
        // ============================ v0.89 UI レイヤ ====================================================
        // =================================================================================================

        // =================================================================================================
        // レイヤーの表示 / 非表示 パネル (v0.90 新設)
        //
        // 図面の判読では「注記だけ消す」「寸法だけ残す」といった操作が効く。
        // CadColor 導入でレイヤー名と色が正しく取れるようになったので、実用になった。
        // ・チェックで個別に表示/非表示
        // ・[単独] でそのレイヤーだけ表示
        // ・全表示 / 全非表示 / 反転
        // 状態は図面ごと(表示中のファイルごと)にリセットされる。
        // =================================================================================================
        // =================================================================================================
        // 【追加 0.250】SVGZ (SVG を gzip で圧縮したもの)
        //
        // サーバーから届くときは Content-Encoding で展開されるが、ここでは手元のファイルを Blob URL で
        // <img> に渡すので、ブラウザは展開してくれない。DecompressionStream('gzip') で展開した SVG を
        // File にして返し、閲覧・縮小画像・信憑性確認はそれを SVG として使う。同じファイルは 1 度だけ
        // 展開する (WeakMap に約束を持つ)。中身が gzip でなく素の SVG なら、そのまま SVG として返す。
        // 読めないときは、利用者に見せる理由を message に入れた Error を投げる。
        // =================================================================================================
        const Svgz = {
          MAX_BYTES: 200 * 1024 * 1024,   // 展開後の上限
          // 【変更 0.251】覚えるのは新しい順に CACHE_MAX 件だけ (File → 約束)。0.250 は WeakMap で、鍵の File を
          // データセットが持ち続けるため、展開した中身が全部残っていた (コードレビュー_0250 の R2)。
          // 一覧の縮小画像・関連の帯・信憑性確認は覚えずに展開する (toSvg の第 2 引数を false にする)。
          cache: new Map(),
          CACHE_MAX: 3,
          isName(name) {
            return /\.svgz$/i.test(String(name || ''));
          },
          isGzip(u8) {
            return !!u8 && u8.length >= 2 && u8[0] === 0x1F && u8[1] === 0x8B;
          },
          // 【追加 0.279】ファイルの先頭が gzip の印か (拡張子が .svg の gzip を見分ける。コードレビュー_0277 の R3)
          async sniffGzip(file) {
            try { return Svgz.isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer())); } catch (e) { return false; }
          },
          // 先頭が SVG の文書らしいか (UTF-16 の BOM も見る)
          // 【変更 0.251】先頭 64 KB まで見る。0.250 は 4 KB で、長い注記や DOCTYPE の後に <svg が来る SVG を断っていた (R10)
          HEAD_BYTES: 65536,
          looksSvg(u8) {
            const head = u8.subarray(0, Svgz.HEAD_BYTES);
            let enc = 'utf-8';
            if (head.length >= 2 && head[0] === 0xFF && head[1] === 0xFE) enc = 'utf-16le';
            else if (head.length >= 2 && head[0] === 0xFE && head[1] === 0xFF) enc = 'utf-16be';
            return /<svg[\s>:]/i.test(new TextDecoder(enc).decode(head));
          },
          toSvg(file, remember = true) {
            let p = Svgz.cache.get(file);
            if (p) {
              Svgz.cache.delete(file);   // 新しい側へ並べ直す
              Svgz.cache.set(file, p);
              return p;
            }
            p = Svgz._toSvg(file);
            if (remember) {
              Svgz.cache.set(file, p);
              while (Svgz.cache.size > Svgz.CACHE_MAX) Svgz.cache.delete(Svgz.cache.keys().next().value);
              // 【変更 0.257】失敗も覚える (0251 の N1)。0.256 は失敗を外していたので、閲覧・属性・信憑性確認がそれぞれ
              // 展開し直した。覚えるのは 3 件までなので増えない
              p.catch(() => {});
            }
            return p;
          },
          // 【追加 0.251】一覧の縮小画像は 1 件ずつ展開する (見えている分を一度に展開しない。R5)
          thumbTail: Promise.resolve(),
          // 【変更 0.257】stale: 順番が来たときにもう要らなければ展開せずに AbortError で断る (0251 の N2)
          thumb(file, stale) {
            const p = Svgz.thumbTail.then(() => (stale && stale()) ? Promise.reject(new DOMException('', 'AbortError')) : Svgz.toSvg(file, false));
            Svgz.thumbTail = p.then(() => {}, () => {});
            return p;
          },
          async _toSvg(file) {
            const name = String(file.name || 'image.svgz').replace(/z$/i, '') || 'image.svg';
            const opt = { type: 'image/svg+xml', lastModified: file.lastModified || Date.now() };
            const head = new Uint8Array(await file.slice(0, Svgz.HEAD_BYTES).arrayBuffer());
            if (!Svgz.isGzip(head)) {
              if (Svgz.looksSvg(head)) return new File([file], name, opt);
              throw new Error('gzip で圧縮した SVG ではありません (gzip の印 1F 8B で始まらず、SVG の文書でもありません)。');
            }
            if (typeof DecompressionStream !== 'function') throw new Error('このブラウザは gzip の展開に対応していないため、SVGZ を開けません。');
            const chunks = [];
            let total = 0;
            try {
              const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.length;
                if (total > Svgz.MAX_BYTES) {
                  reader.cancel().catch(() => {});
                  throw Object.assign(new Error('展開すると ' + Math.round(Svgz.MAX_BYTES / 1048576) + ' MB を超えるため開きません。'), { svgzReason: true });
                }
                chunks.push(value);
              }
            } catch (e) {
              if (e && e.svgzReason) throw e;
              throw new Error('gzip の展開に失敗しました。ファイルが壊れているか、途中で切れています。');
            }
            const blob = new Blob(chunks, opt);
            if (!Svgz.looksSvg(new Uint8Array(await blob.slice(0, Svgz.HEAD_BYTES).arrayBuffer()))) {
              throw new Error('gzip は展開できましたが、中身が SVG ではありません。');
            }
            return new File([blob], name, opt);
          }
        };
        // =================================================================================================
        // 【追加 0.195】レイヤー化工事写真 (SVG) のレイヤの表示 / 非表示
        //
        // J-COMSIA・日建連の「工事写真レイヤ化」(デジタル写真管理情報基準 令和5年3月版で SVG 形式が
        // 明記された) は、写真・電子小黒板・注釈を 1 つの SVG に重ねたもの。0.194 までは SVG を
        // <img> にそのまま渡していたので、全部重ねた絵しか見られなかった。
        //
        // ● レイヤの見つけ方
        //   【0.196】J-COMSIA の形は <g id="dcp_org_img"> (写真)・<g id="dcp_chalkboard_img"> (電子小黒板)・
        //   <g id="dcp_annotation"> (注釈) が <svg> 直下に並ぶ (同会の SVG ビューワと見本 2 社で確認)。
        //   この形はそのまま下の拾い方で 1 枚ずつのレイヤになる。それ以外の SVG も、作ったソフトに依らない形で拾う。
        //   ルートの <svg> 直下の g・image・svg・use・a・switch を 1 枚のレイヤとする。直下が
        //   包みの g 1 つだけなら、その中へ (3 段まで) 降りる。直下に散らばった図形 (path・text など)
        //   は「その他の図形」として 1 枚にまとめる。2 枚以上見つかったときだけレイヤパネルを使える。
        // ● 名前
        //   inkscape:label → data-name → aria-label → 子の <title> → id → class の順に取り、
        //   写真 / 電子小黒板 / 注釈 らしい語を含めば、その日本語名を前に付ける。上に重なる
        //   (文書の後ろにある) ものから並べる。
        // ● 表示の切り替え
        //   読み込んだ SVG の DOM の display を書き換え、文字列に戻して Blob URL を作り直す。
        //   <img> に渡すので、SVG の中のスクリプトや外部の読み込みは今までどおり動かない。
        //   拡大率と位置は変えない。
        // ● 外部の画像
        //   <img> の SVG は隣のファイルを読めないので、<image> が相対パスで指している画像が
        //   読み込んだフォルダの中にあれば、data: URL に埋め込んでから表示する。
        // ● 状態はファイルごとに戻る (図面のレイヤと同じ)。
        // =================================================================================================
        const SvgLayers = {
          MAX_BYTES: 256 * 1024 * 1024,
          doc: null,
          layers: [],     // { el: [要素], name, kind, visible, count, origStyle: [..] }
          seq: 0,
          img: null,
          active() {
            return !!SvgLayers.doc && SvgLayers.layers.length >= 2 && currentViewKind() === 'image';
          },
          dispose() {
            ++SvgLayers.seq;
            SvgLayers.doc = null;
            SvgLayers.layers = [];
            SvgLayers.img = null;
          },
          isSvgFile(fileData) {
            const ext = String(fileData.name || '').split('.').pop().toLowerCase();
            return ext === 'svg' || ext === 'svgz';   // 【変更 0.250】svgz (load は gzip を展開して読む)
          },
          // 写真・電子小黒板・注釈のどれらしいか (名前・id・class から)
          classify(s) {
            const t = String(s || '').toLowerCase();
            if (!t) return '';
            if (/kokuban|blackboard|black_board|chalk|board|黒板|こくばん/.test(t)) return '電子小黒板';
            if (/annot|anotation|chuu?shaku|注釈|note|marker|マーカ|comment|memo|drawing|draw|handwrit|手書|overlay|markup/.test(t)) return '注釈';
            if (/photo|picture|pict|shashin|写真|背景|background|\bbg\b|image|img/.test(t)) return '写真';
            return '';
          },
          _isHidden(el) {
            if (el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden') return true;
            const st = el.getAttribute('style') || '';
            return /(^|;)\s*display\s*:\s*none/i.test(st) || /(^|;)\s*visibility\s*:\s*hidden/i.test(st);
          },
          findLayers(root) {
            const SVG = 'http://www.w3.org/2000/svg';
            const SKIP = new Set(['defs', 'title', 'desc', 'metadata', 'style', 'script', 'symbol', 'clipPath', 'mask',
              'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker', 'font', 'font-face', 'cursor', 'view']);
            const GROUP = new Set(['g', 'svg', 'image', 'use', 'a', 'switch']);
            const kids = (el) => Array.from(el.children).filter(c => c.namespaceURI === SVG && !SKIP.has(c.localName));
            let list = kids(root);
            for (let d = 0; d < 3 && list.length === 1 && list[0].localName !== 'image' && list[0].localName !== 'use'; d++) {
              const inner = kids(list[0]);
              if (inner.filter(c => GROUP.has(c.localName)).length < 2 && inner.length < 2) break;
              list = inner;
            }
            const out = [];
            const loose = [];
            for (const el of list) {
              if (GROUP.has(el.localName)) out.push({ el: [el] });
              else loose.push(el);
            }
            if (loose.length) out.push({ el: loose, loose: true });
            const INK = 'http://www.inkscape.org/namespaces/inkscape';
            out.forEach((L, i) => {
              const e = L.el[0];
              let label = '';
              if (!L.loose) {
                const title = Array.from(e.children).find(c => c.localName === 'title');
                label = (e.getAttributeNS(INK, 'label') || e.getAttribute('data-name') || e.getAttribute('aria-label') ||
                  (title ? title.textContent : '') || e.getAttribute('id') || e.getAttribute('class') || '').trim();
              }
              const hint = L.loose ? '' : [label, e.getAttribute('id'), e.getAttribute('class'), e.getAttribute('data-layer'),
                e.getAttribute('data-type')].filter(Boolean).join(' ');
              // J-COMSIA の決まった id (同会の SVG ビューワが見ている名前。見本 2 社とも同じ)
              const DCP = { dcp_org_img: '写真', dcp_chalkboard_img: '電子小黒板', dcp_annotation: '注釈' };
              const dcp = L.loose ? '' : (DCP[e.getAttribute('id')] || '');
              if (dcp) label = '';
              let kind = dcp || SvgLayers.classify(hint);
              // 名前の無い画像 1 枚だけのレイヤ
              const imgs = L.el.reduce((n, x) => n + (x.localName === 'image' ? 1 : 0) + x.getElementsByTagNameNS(SVG, 'image').length, 0);
              const shapes = L.el.reduce((n, x) => n + 1 + x.getElementsByTagName('*').length, 0);
              L.count = shapes;
              L.kind = kind;
              if (L.loose) L.name = 'その他の図形';
              else if (kind && label && !label.includes(kind)) L.name = kind + ' (' + label.slice(0, 40) + ')';
              else if (kind && label) L.name = label.slice(0, 60);
              else if (kind) L.name = kind;
              else if (label) L.name = label.slice(0, 60);
              else L.name = (imgs > 0 && shapes - imgs <= 1 ? '画像 ' : 'レイヤ ') + (i + 1);
              L.visible = !L.el.every(x => SvgLayers._isHidden(x));
              L.origStyle = L.el.map(x => x.getAttribute('style'));
              L.origDisplay = L.el.map(x => x.getAttribute('display'));
              L.origVis = L.el.map(x => x.getAttribute('visibility'));
            });
            // 名前の無い一番下の画像は写真とみなす (写真の上に黒板・注釈を重ねる形のため)
            if (out.length >= 2 && !out[0].loose && !out[0].kind && /^画像 /.test(out[0].name)) { out[0].kind = '写真'; out[0].name = '写真'; }
            // 同じ名前が並ぶと区別できないので番号を付ける
            const seen = new Map();
            for (const L of out) seen.set(L.name, (seen.get(L.name) || 0) + 1);
            const no = new Map();
            for (const L of out) {
              if (seen.get(L.name) > 1) { const k = (no.get(L.name) || 0) + 1; no.set(L.name, k); L.name += ' ' + k; }
            }
            out.forEach((L, i) => { L.key = String(i); });
            // 上に重なるものから並べる
            return out.reverse();
          },
          // <image> が隣のファイルを指していたら data: URL に埋め込む
          // 【変更 0.200】参照先は SVG の場所から相対パスをたどって探す (コードレビュー_0199 の 3)。
          // 0.199 まではファイル名だけで探し、同じフォルダ、無ければ成果品のどこかの同じ名前の
          // ファイルを使っていた。電子納品の写真は P0000001.JPG のように名前が重なりやすく、
          // 別の写真を正しい画像のように出しうる。見つからないときは埋め込まない (画像は出ない)。
          // 大文字・小文字は区別しない (Windows で作られ、.JPG と .jpg が混ざるため)。
          async inlineExternal(doc, fileData, stale) {
            const XL = 'http://www.w3.org/1999/xlink';
            const imgs = Array.from(doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image'));
            const base = String((fileData.file && fileData.file.customPath) || fileData.name || '').split('/');
            base.pop();
            let index = null;   // 小文字にした完全なパス → ファイル (要るときに 1 回だけ作る)
            let n = 0;
            const urls = new Map();   // 【追加 0.280】File → data: URL
            let total = 0;
            for (const im of imgs) {
              const href = im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '';
              if (!href || /^(data:|blob:|#)/i.test(href) || /^[a-z][a-z0-9+.-]*:\/\//i.test(href)) continue;
              let rel = href.split(/[?#]/)[0];
              try { rel = decodeURIComponent(rel); } catch (e) {}
              rel = rel.replace(/\\/g, '/');
              if (!rel || rel[0] === '/' || /^[a-z]:\//i.test(rel)) continue;   // 絶対パスは成果品の中を指せない
              let parts = base.slice();
              for (const seg of rel.split('/')) {
                if (!seg || seg === '.') continue;
                if (seg === '..') { if (parts.length > 1) parts.pop(); else { parts = null; break; } }
                else parts.push(seg);
              }
              if (!parts) continue;
              if (!index) {
                index = new Map();
                for (const f of AppState.files) {
                  const cp = f && f.file && f.file.customPath;
                  if (cp && !index.has(cp.toLowerCase())) index.set(cp.toLowerCase(), f);
                }
              }
              const hit = index.get(parts.join('/').toLowerCase());
              if (!hit || hit.file.size > 64 * 1024 * 1024) continue;
              // 【追加 0.280】同じファイルの data: URL は 1 回だけ作って使い回し、読む合計は 256 MB までにする
              // (コードレビュー_0279 の C6)。0.279 は同じ画像を何度指しても毎回読み、合計の上限も無かった
              let url = urls.get(hit.file);
              if (url === undefined) {
                if (total + hit.file.size > 256 * 1024 * 1024) continue;
                total += hit.file.size;
                url = await new Promise((res) => {
                  const r = new FileReader();
                  r.onload = () => res(r.result);
                  r.onerror = () => res(null);
                  r.readAsDataURL(hit.file);
                });
                urls.set(hit.file, url);
              }
              if (stale()) return n;
              if (!url) continue;
              im.setAttribute('href', url);
              if (im.hasAttributeNS(XL, 'href')) im.setAttributeNS(XL, 'xlink:href', url);
              n++;
            }
            return n;
          },
          async load(fileData, img, token) {
            SvgLayers.dispose();
            const seq = SvgLayers.seq;
            const stale = () => isPreviewStale(token) || seq !== SvgLayers.seq;
            const file = fileData.file;
            if (!file || file.size > SvgLayers.MAX_BYTES) return false;
            let doc = null;
            try {
              // 【変更 0.251】.svgz は閲覧で展開したもの (Svgz が覚えている) を読む。0.250 は圧縮したままの File を
              // 読み直してもう一度展開し、レイヤが無くても描き直していた (コードレビュー_0250 の R3)
              // 【変更 0.279】拡張子が .svg の gzip も同じく Svgz の展開を読む (上限 200 MB)。0.278 まではここで上限なしに
              // 展開し、<img> に出し直していた。今は閲覧 (PreviewStrategies.image) が展開したものを <img> に出している
              const z = Svgz.isName(fileData.name) || await Svgz.sniffGzip(file);
              let u8 = new Uint8Array(await (z ? await Svgz.toSvg(file) : file).arrayBuffer());
              if (stale()) return false;
              let enc = 'utf-8';
              if (u8.length >= 2 && ((u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF))) enc = u8[0] === 0xFF ? 'utf-16le' : 'utf-16be';
              else {
                const m = new TextDecoder('utf-8').decode(u8.subarray(0, 256)).match(/^<\?xml[^>]*encoding\s*=\s*['"]([^'"]+)['"]/i);
                if (m) enc = m[1];
              }
              let text;
              try { text = new TextDecoder(enc).decode(u8); } catch (e) { text = new TextDecoder('utf-8').decode(u8); }
              u8 = null;
              doc = new DOMParser().parseFromString(text, 'image/svg+xml');
            } catch (e) {
              console.debug('SVG の解析に失敗', e);
              return false;
            }
            if (stale() || !doc) return false;
            const root = doc.documentElement;
            if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return false;
            const layers = SvgLayers.findLayers(root);
            let inlined = 0;
            try { inlined = await SvgLayers.inlineExternal(doc, fileData, stale); } catch (e) { console.debug(e); }
            if (stale()) return false;
            if (layers.length < 2 && !inlined) return false;
            SvgLayers.doc = doc;
            SvgLayers.layers = layers;
            SvgLayers.img = img;
            if (inlined) SvgLayers.render();
            return true;
          },
          _apply(L) {
            L.el.forEach((x, i) => {
              const strip = (s) => String(s || '').replace(/(^|;)\s*display\s*:\s*none\s*(!important)?\s*(?=;|$)/gi, '$1')
                .replace(/(^|;)\s*visibility\s*:\s*hidden\s*(!important)?\s*(?=;|$)/gi, '$1').replace(/^[;\s]+|[;\s]+$/g, '');
              const base = strip(L.origStyle[i]);
              if (L.visible) {
                if (base) x.setAttribute('style', base); else x.removeAttribute('style');
                if (L.origDisplay[i] && L.origDisplay[i] !== 'none') x.setAttribute('display', L.origDisplay[i]); else x.removeAttribute('display');
                if (L.origVis[i] && L.origVis[i] !== 'hidden') x.setAttribute('visibility', L.origVis[i]); else x.removeAttribute('visibility');
              } else {
                x.setAttribute('style', (base ? base + ';' : '') + 'display:none');
              }
            });
          },
          render() {
            if (!SvgLayers.doc || !SvgLayers.img) return;
            for (const L of SvgLayers.layers) SvgLayers._apply(L);
            const s = new XMLSerializer().serializeToString(SvgLayers.doc);
            const url = createTrackedObjectURL(new Blob([s], { type: 'image/svg+xml' }));
            const old = AppState.previewUrl;
            AppState.previewUrl = url;
            SvgLayers.img.src = url;
            if (old) revokePreviewUrl(old);
          },
          // ---- レイヤパネルの受け口 (図面と同じ形) ----
          infos() {
            return SvgLayers.layers.map(L => ({ key: L.key, name: L.name, visible: L.visible, count: null, hex: null }));
          },
          setVisible(key, on) {
            const L = SvgLayers.layers.find(x => x.key === key);
            if (!L) return;
            L.visible = !!on;
            SvgLayers.render();
          },
          setAll(on, onlyKey) {
            for (const L of SvgLayers.layers) L.visible = (onlyKey !== undefined) ? (L.key === onlyKey) : !!on;
            SvgLayers.render();
          },
          invert() {
            for (const L of SvgLayers.layers) L.visible = !L.visible;
            SvgLayers.render();
          }
        };

