        // -------------------------------------------------------------------------------------------------

        // =================================================================================================
        // 【新設 v0.89】ファイル属性 / EXIF の抽出
        //   管理XML由来の属性(従来から表示)に加えて、
        //     ・ファイルそのものの形式・バージョン
        //     ・DXF の ASCII / バイナリ の別、$ACADVER
        //     ・DWG のバージョン(AC1015=2000 …)
        //     ・SXF(SFC/P21)のレベル・схема・作成システム
        //     ・JWW のバージョン
        //     ・テキスト/XML の文字コード
        //     ・画像の画素数・ページ数
        //     ・JPEG/TIFF の EXIF(撮影日時・機種・GPS 等)
        //   を表示する。電子成果品のチェック(要領適合の確認)で実際に必要になる情報。
        // =================================================================================================
        // 内蔵ビューワ内部は別オリジンの場合があり、loadを成功判定には使えない。
        const NativePdf = {
          timer: null, WAIT_MS: 3000, CONFIRM_MS: 500, MAX_WAIT_MS: 30000,
          stop() {
            clearTimeout(NativePdf.timer);
            NativePdf.timer = null;
            document.getElementById('native-pdf-help').hidden = true;
          },
          help(message) {
            document.getElementById('native-pdf-message').textContent = message;
            document.getElementById('native-pdf-help').hidden = false;
          },
          inspect(frame) {
            try {
              const d = frame.contentDocument;
              if (!d) return 'unknown';
              if (d.readyState !== 'complete') return 'loading';
              if (d.contentType === 'application/pdf') return 'ok';
              if (d.URL === 'about:blank') return 'blank';
              if (d.contentType === 'text/html' && d.body && !d.body.textContent.trim() && !d.body.children.length) return 'blank';
              return 'unknown';
            } catch (e) { return 'unknown'; }
          },
          watch(token) {
            NativePdf.stop();
            let waited = 0, confirmed = false;
            const check = () => {
              NativePdf.timer = null;
              if (isPreviewStale(token) || PdfDisplay.activeMode !== 'native') return;
              if (document.hidden) { schedule(NativePdf.WAIT_MS); return; }
              const state = NativePdf.inspect(document.getElementById('view-doc'));
              if (state === 'ok') { NativePdf.stop(); return; }
              if (state === 'blank') {
                if (!confirmed) { confirmed = true; schedule(NativePdf.CONFIRM_MS); return; }
                if (!PdfDisplay.fallback('pdfjs', token, '標準PDF表示が空のままです。')) {
                  NativePdf.help('PDFiumと標準PDFの両方で表示を確認できませんでした。再試行する場合は');
                }
                return;
              }
              confirmed = false;
              if (state === 'loading' && waited < NativePdf.MAX_WAIT_MS) {
                schedule(NativePdf.WAIT_MS);
                return;
              }
              NativePdf.help(state === 'loading'
                ? '標準PDFの読み込みが終わりません。別の方式で表示する場合は'
                : '標準PDFの表示状態を確認できません。白画面・ダウンロードになった場合は');
            };
            const schedule = ms => {
              NativePdf.timer = setTimeout(() => { if (!document.hidden) waited += ms; check(); }, ms);
            };
            schedule(NativePdf.WAIT_MS);
          }
        };
        // 【変更 0.160】案内の中のボタンは、この表示だけ PDF.js で開き直す。
        // (0.186 から PDF.js は PDFium に替わった。0.193 でボタンの文字も「PDFiumで表示する」に直した)
        // codex 0.159 まではツールバーと同じ select() を呼んでいたため、白画面を
        // 1 度救っただけで、利用者が選んだ「標準PDF」の保存設定まで PDF.js に
        // 書き換えていた。自動の切り替え (fallback) と同じく保存設定は変えない。
        // 既定を変えたいときはツールバーのボタンを使う。
        document.getElementById('native-pdf-rescue').addEventListener('click', () => {
          const i = AppState.currentIndex;
          if (!PdfDisplay.isPdf(AppState.files[i])) return;
          showPreview(i, { force: true, pdfAttempt: PdfDisplay.attempt, pdfMode: 'pdfjs' });
        });

        const PdfMetadata = {
          cache: new WeakMap(),
          cancel: null,
          paper(page) {
            const box = page.view, unit = page.userUnit || 1;
            let w = Math.abs(box[2] - box[0]) * unit * 25.4 / 72;
            let h = Math.abs(box[3] - box[1]) * unit * 25.4 / 72;
            if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return '寸法不明';
            if (Math.abs(page.rotate || 0) % 180 === 90) [w, h] = [h, w];
            const short = Math.min(w, h), long = Math.max(w, h);
            // 許容差は従来の±2mmに統一。B列はJIS寸法。
            const sizes = [['A0',841,1189],['A1',594,841],['A2',420,594],['A3',297,420],
              ['A4',210,297],['A5',148,210],['A6',105,148],['B0',1030,1456],['B1',728,1030],
              ['B2',515,728],['B3',364,515],['B4',257,364],['B5',182,257],['B6',128,182]];
            const match = sizes.find(([, a, b]) => Math.abs(a - short) <= 2 && Math.abs(b - long) <= 2);
            return w.toFixed(1) + ' × ' + h.toFixed(1) + ' mm' +
              (match ? '／' + match[0] + ' ' + (w >= h ? '横' : '縦') + '相当（推定）' : '／定形判定なし');
          },
          // 【変更 0.161】「Z」(UTC) の後に時差が続く書き方は、時差が 0 のとき
          // (D:20240102030405Z00'00' など) だけ UTC として読む。0.160 は Z の後の
          // 数字を何でも受け付け、Z09'00' や Z99'99' も UTC と出していた。UTC と
          // 9 時間の時差は食い違っていてどちらが正しいか分からないので、こうした
          // 値は codex 0.160 と同じく元の文字列のまま出す。+09'00 のように末尾の '
          // を省いた書き方 (PDF 2.0) も受け付けているのと揃え、Z00'00 / Z0000 /
          // Z00 も UTC とする。
          date(value) {
            if (!value) return null;
            const text = String(value);
            const normalized = text.trim().replace(/Z00(?:'?00)?'?$/i, 'Z');
            const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}(?:'?\d{2})?'?)?$/i.exec(normalized);
            if (!m) return text;
            const year = Number(m[1]), month = Number(m[2] || 1), day = Number(m[3] || 1);
            const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
            const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
            if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
                Number(m[4] || 0) > 23 || Number(m[5] || 0) > 59 || Number(m[6] || 0) > 59) return text;
            const zone = m[7] ? m[7].replace(/'/g, '').toUpperCase() : '';
            const utc = zone === 'Z';
            if (zone && !utc && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(3) || 0) > 59)) return text;
            let result = m[1] + (m[2] ? '-' + m[2] : '') + (m[3] ? '-' + m[3] : '');
            if (m[4]) result += ' ' + m[4] + ':' + (m[5] || '00') + ':' + (m[6] || '00');
            if (utc) result += ' UTC';
            else if (zone) {
              result += ' UTC' + zone.slice(0, 3) + ':' + (zone.slice(3, 5) || '00');
            } else if (m[4]) result += '（タイムゾーン不明）';
            return result;
          },
          async html(fileData) {
            const cached = PdfMetadata.cache.get(fileData.file);
            if (cached) return cached;
            if (PdfMetadata.cancel) PdfMetadata.cancel();
            const token = AppState.previewToken;
            let task, worker, url, page;
            const operation = PdfAsync.operation(PdfAsync.INFO_MS, 'PDF情報の取得が12秒以内に終わりませんでした。');
            const cancel = () => operation.cancel(new Error('PDF情報取得を中止しました。'));
            PdfMetadata.cancel = cancel;
            const check = () => {
              operation.check();
              if (isPreviewStale(token)) throw new Error('表示が切り替わりました。');
            };
            try {
              let pdf;
              const s = PdfPane.session;
              if (s && s.fileData === fileData && s.pdf && PdfPane.current(s)) pdf = s.pdf;
              else {
                await operation.wait(window.ensurePdfJs()); check();
                worker = window.createPdfWorker();
                if (!worker || !window.pdfjsLib) throw new Error('PDF情報を取得できません。');
                url = URL.createObjectURL(fileData.file);
                task = window.pdfjsLib.getDocument({ url, worker, isEvalSupported: false,
                  cMapPacked: true, CMapReaderFactory: window.PdfCMapReaderFactory });
                task.onPassword = (updatePassword) => {
                  operation.cancel(new Error('暗号化PDFの情報はPDFiumで開いて確認してください。'));
                  updatePassword(null);   // 【追加 0.212】読み込み役の待ちを終わらせる (コードレビュー_0209 の M4)
                };
                pdf = await operation.wait(task.promise); check();
              }
              let metadata;
              try { metadata = await operation.wait(pdf.getMetadata()); }
              catch (e) { check(); metadata = null; }
              check();
              // 表示中のページや描画用scaleを使わず、必ず先頭ページの実寸を読む。
              page = await operation.wait(pdf.getPage(1)); check();
              const info = (metadata && metadata.info) || {};
              let html = FileInfo.row('ページ数', pdf.numPages + ' ページ');
              html += FileInfo.row('先頭ページの表示領域', PdfMetadata.paper(page));
              html += FileInfo.row('用紙判定について', '表示領域（CropBox）から推定。トリミング前の用紙寸法とは異なる場合があります。' +
                (pdf.numPages > 1 ? ' 2ページ目以降の用紙サイズは未確認です。' : ''));
              // 【変更 0.160】PDF の中に書かれた値の行は、Creator / Producer と同じく
              // 元の項目名を添えて揃えた。
              // 【変更 0.161】日時には「PDF」も付けた (codex 0.160 の名前)。0.160 の
              // 「更新日時（ModDate）」は、ファイル属性の「更新日時」(ファイルの
              // 保存日時) と頭が同じで、並ぶと見分けにくかった。
              if (info.Title) html += FileInfo.row('題名（Title）', info.Title);
              if (info.Author) html += FileInfo.row('作成者（Author）', info.Author);
              if (info.Creator) html += FileInfo.row('作成ソフト（Creator）', info.Creator);
              if (info.Producer) html += FileInfo.row('PDF生成ソフト（Producer）', info.Producer);
              if (info.CreationDate) html += FileInfo.row('PDF作成日時（CreationDate）', PdfMetadata.date(info.CreationDate));
              if (info.ModDate) html += FileInfo.row('PDF更新日時（ModDate）', PdfMetadata.date(info.ModDate));
              if (info.PDFFormatVersion) html += FileInfo.row('PDF解析バージョン', info.PDFFormatVersion);
              check();
              // メタデータ取得に失敗した場合は、次回もう一度試せるようキャッシュしない。
              if (metadata) PdfMetadata.cache.set(fileData.file, html);
              return html;
            } catch (e) {
              return FileInfo.row('PDF詳細情報', e.message);
            } finally {
              operation.finish();
              if (PdfMetadata.cancel === cancel) PdfMetadata.cancel = null;
              // 借りた文書は破棄しない。専用に開いた文書だけを閉じる。
              try { if (page && task) page.cleanup(); } catch (e) {}
              PdfAsync.release(task, worker).then(() => { if (url) URL.revokeObjectURL(url); });
            }
          }
        };

        // =================================================================================================
        // 【追加 0.197】工事写真の信憑性確認・改ざん検知 (PhotoAuth)
        //
        // J-COMSIA の「デジタル工事写真 信憑性チェックツール」は、写真をまるごと J-COMSIA の
        // サーバーへ送って判定している (ログインが要る)。このビューワは写真を外へ出さず、
        // 写真の中に書かれている信憑性確認・改ざん検知値を手元で計算し直して照らし合わせる。
        //
        // 調べて分かったこと (見本: ダットジャパン「現場DEカメラ」、ルクレ「蔵衛門クラウド」):
        //   ・小黒板情報電子化対応ソフトで撮った JPEG には APP5 (FFE5) に "DCPMI\0" で始まる
        //     区画があり、「信憑性確認・改ざん検知値（画像）」「信憑性確認・改ざん検知値（撮影日時）」の 2 つが
        //     64 桁の 16 進 (SHA-256) で、この順に入っている。
        //   ・画像の値 = SOS マーカー (FFDA) からファイルの終わりまでのバイト列の SHA-256。
        //   ・撮影日時の値 = Exif の DateTimeOriginal (9003) と SubSecTimeOriginal (9291) の
        //     値を、ファイルに入っているとおり (終端の NUL を含む) つないだバイト列の SHA-256。
        //   2 社の見本 3 枚で 6 つの値がすべて一致した。公式の仕様書を見たわけではないので、
        //   SubSecTimeOriginal が無い写真などの扱いは推定 (DateTimeOriginal だけで計算する)。
        //
        // レイヤー化写真 (SVG) は、写真レイヤ (dcp_org_img) と黒板レイヤ (dcp_chalkboard_img) に
        // 埋め込まれた JPEG を同じ方法で調べる。SVG 自身の dcpm:hashCode (注釈を含む SVG 全体の
        // 値と思われる) は計算方法が分からず、照合していない。
        //
        // J-COMSIA の「ベンダーチェック」(認定ソフトかどうか) は J-COMSIA の名簿が要るので
        // 行わず、写真に書かれたソフト名を出すだけにした。
        // =================================================================================================
        const PhotoAuth = {
          MAX_BYTES: 200 * 1024 * 1024,
          cache: new WeakMap(),
          pending: new WeakMap(),   // 【追加 0.219】調べている最中の写真 (同じ写真を二重に読まない)
          LABEL: { ok: 'OK', ng: 'NG', 'ng-img': 'NG(画像)', 'ng-date': 'NG(撮影日時)', partial: '一部未照合', none: '対象外', error: '読めません' },
          isTarget(name) {
            const ext = (String(name).split('.').pop() || '').toLowerCase();
            return ['jpg', 'jpeg', 'jpe', 'svg', 'svgz'].includes(ext);   // 【変更 0.250】svgz
          },
          hex(buf) {
            const u8 = new Uint8Array(buf);
            let s = '';
            for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
            return s;
          },
          async sha256(u8) {
            try {
              if (window.crypto && crypto.subtle) return PhotoAuth.hex(await crypto.subtle.digest('SHA-256', u8));
            } catch (e) { /* 下の自前の計算へ */ }
            return PhotoAuth.hex(PhotoAuth.sha256js(u8));
          },
          // crypto.subtle が使えない環境 (安全な文脈と見なされない場合) 向けの SHA-256
          sha256js(data) {
            const K = new Uint32Array([
              0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
              0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
              0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
              0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
              0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
              0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
              0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
              0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
            const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
            const n = data.length;
            const total = Math.ceil((n + 9) / 64) * 64;
            const tail = new Uint8Array(total - Math.floor(n / 64) * 64);
            tail.set(data.subarray(Math.floor(n / 64) * 64));
            tail[n % 64] = 0x80;
            const bits = n * 8;
            const tv = new DataView(tail.buffer);
            tv.setUint32(tail.length - 4, bits >>> 0);
            tv.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
            const W = new Uint32Array(64);
            const block = (dv, off) => {
              for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
              for (let i = 16; i < 64; i++) {
                const a = W[i - 15], b = W[i - 2];
                const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
                const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
              }
              let [a, b, c, d, e, f, g, h] = H;
              for (let i = 0; i < 64; i++) {
                const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
                const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
                h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
              }
              H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
            };
            const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const full = Math.floor(n / 64);
            for (let i = 0; i < full; i++) block(dv, i * 64);
            for (let off = 0; off < tail.length; off += 64) block(tv, off);
            const out = new Uint8Array(32);
            const ov = new DataView(out.buffer);
            for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
            return out;
          },
          // JPEG のマーカーを頭から辿る。Exif のサムネイルや MakerNote の中にも FFDA が
          // 現れるので、バイト列を探すのではなく区画の長さで飛ばす。
          scanJpeg(u8) {
            if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
            const r = { sos: -1, app1: [], appn: [] };   // 【変更 0.225】appn: APP0〜APP15 の区画 { m, seg }
            let off = 2;
            while (off + 4 <= u8.length) {
              if (u8[off] !== 0xFF) return r;
              const m = u8[off + 1];
              if (m === 0xFF) { off++; continue; }
              if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { off += 2; continue; }
              if (m === 0xDA) { r.sos = off; return r; }
              if (m === 0xD9) return r;
              const len = (u8[off + 2] << 8) | u8[off + 3];
              if (len < 2 || off + 2 + len > u8.length) return r;
              const seg = u8.subarray(off + 4, off + 2 + len);
              if (m === 0xE1) r.app1.push(seg);
              if (m >= 0xE0 && m <= 0xEF) r.appn.push({ m, seg });   // 【変更 0.225】APP5 だけでなく APP0〜APP15
              off += 2 + len;
            }
            return r;
          },
          // "DCPMI\0" で始まる区画の中の 64 桁の 16 進を順に拾う (1 つ目が画像、2 つ目が撮影日時)
          // 【変更 0.225】APP5 だけでなく APP0〜APP15 のどれでも探す (作り手によって使う区画が違うため)。
          // ファイルの頭から順に見て、最初に見つかった DCPMI の区画を使う。
          // 【変更 0.227】値 (64 桁の 16 進) を 1 つ以上拾えた区画を優先し、どの区画にも値が無いときだけ
          // 最初の DCPMI の区画を返す (値の無い区画が前にあっても後ろの値を見るため。コードレビュー_0226 の N9)
          dcpmiHashes(appn) {
            let first = null;
            for (const { m, seg } of appn) {
              if (seg.length < 6 || String.fromCharCode(...seg.subarray(0, 5)) !== 'DCPMI' || seg[5] !== 0) continue;
              const out = [];
              let run = '';
              for (let i = 6; i < seg.length && out.length < 2; i++) {
                const c = seg[i];
                const isHex = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
                if (isHex) { run += String.fromCharCode(c); continue; }
                if (run.length === 64) out.push(run.toLowerCase());
                run = '';
              }
              if (run.length === 64 && out.length < 2) out.push(run.toLowerCase());
              const r = { found: true, img: out[0] || '', date: out[1] || '', seg: 'APP' + (m - 0xE0) };
              if (out.length) return r;
              if (!first) first = r;
            }
            return first || { found: false };
          },
          // Exif の ASCII 項目を、ファイルに入っているままのバイト列で取り出す
          exifRaw(app1) {
            for (const seg of app1) {
              if (seg.length < 14 || String.fromCharCode(...seg.subarray(0, 4)) !== 'Exif') continue;
              const t = seg.subarray(6);
              const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
              const le = t[0] === 0x49;
              const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
              const readIfd = (o) => {
                const tags = new Map();
                if (o < 8 || o + 2 > t.length) return tags;
                const cnt = u16(o);
                for (let i = 0; i < cnt; i++) {
                  const e = o + 2 + i * 12;
                  if (e + 12 > t.length) break;
                  tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
                }
                return tags;
              };
              const bytesOf = (tg) => {
                if (!tg || tg.type !== 2) return null;
                const p = tg.count <= 4 ? tg.at : u32(tg.at);
                if (p + tg.count > t.length) return null;
                return t.slice(p, p + tg.count);
              };
              try {
                const ifd0 = readIfd(u32(4));
                const ex = ifd0.get(0x8769);
                const exif = ex ? readIfd(u32(ex.at)) : new Map();
                const sw = bytesOf(ifd0.get(0x0131));
                return { dto: bytesOf(exif.get(0x9003)), sub: bytesOf(exif.get(0x9291)),
                  software: sw ? new TextDecoder().decode(sw).replace(/\0+$/, '') : '' };
              } catch (e) { return null; }
            }
            return null;
          },
          async checkJpeg(u8) {
            const j = PhotoAuth.scanJpeg(u8);
            if (!j) return { status: 'error', note: 'JPEGとして読めません' };
            const d = PhotoAuth.dcpmiHashes(j.appn);
            const ex = PhotoAuth.exifRaw(j.app1) || {};
            const dto = ex.dto ? new TextDecoder().decode(ex.dto).replace(/\0+$/, '') : '';
            const base = { software: ex.software || '', shotAt: dto };
            if (!d.found) return Object.assign(base, { status: 'none', note: 'J-COMSIA方式の信憑性確認・改ざん検知値がありません (普通のカメラの写真か、別の方式の製品の写真)' });
            if (d.seg) base.seg = d.seg;   // 【追加 0.225】値が入っていた区画 (例 APP5)
            if (!d.img && !d.date) return Object.assign(base, { status: 'none', note: '小黒板情報はあるが、J-COMSIA方式の信憑性確認・改ざん検知値がありません' });
            let imgOk = null, dateOk = null;
            if (d.img) {
              if (j.sos < 0) imgOk = false;
              else imgOk = (await PhotoAuth.sha256(u8.subarray(j.sos))) === d.img;
            }
            if (d.date) {
              if (!ex.dto) dateOk = false;
              else {
                const parts = ex.sub ? [ex.dto, ex.sub] : [ex.dto];
                const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
                let o = 0;
                for (const p of parts) { buf.set(p, o); o += p.length; }
                dateOk = (await PhotoAuth.sha256(buf)) === d.date;
              }
            }
            const imgBad = imgOk === false, dateBad = dateOk === false;
            // 【変更 0.200】OK は画像と撮影日時の両方が一致したときだけ (コードレビュー_0199 の 4)。
            // 0.199 までは片方の値しか無くても「不一致が無い」ので OK にしていた。J-COMSIA 方式の写真は
            // 2 つの値を持つので、片方しか無いのは区画の破損か書き換えを疑う状態。「一部未照合」と出す。
            const status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : dateBad ? 'ng-date' :
              (imgOk === true && dateOk === true) ? 'ok' : 'partial';
            const out = Object.assign(base, { status, imgOk, dateOk });
            if (status === 'partial') out.note = !d.date ? '撮影日時の信憑性確認・改ざん検知値がありません (画像だけ照合しました)'
              : '画像の信憑性確認・改ざん検知値がありません (撮影日時だけ照合しました)';
            return out;
          },
          b64(s) {
            const bin = atob(s.replace(/\s+/g, ''));
            const u8 = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            return u8;
          },
          // SVG の中で id の付いた <g> の最初の埋め込み JPEG を取り出す
          // 【変更 0.200】SVG を XML として読み、その <g> の中の <image> だけを見る (コードレビュー_0199 の 2)。
          // 0.199 までは <g> の位置から文書の残り全体を文字列で探していたため、写真レイヤの JPEG が
          // 外部参照のとき、レイヤの外にある別の埋め込み JPEG を写真として照合することがあった。
          svgJpeg(doc, id) {
            const SVG = 'http://www.w3.org/2000/svg', XL = 'http://www.w3.org/1999/xlink';
            let g = null;
            for (const el of doc.getElementsByTagNameNS(SVG, 'g')) { if (el.getAttribute('id') === id) { g = el; break; } }
            if (!g) return null;
            for (const im of g.getElementsByTagNameNS(SVG, 'image')) {
              const h = (im.getAttribute('href') || im.getAttributeNS(XL, 'href') || '').trim();
              const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=\s]+)$/i.exec(h);
              if (m) { try { return { u8: PhotoAuth.b64(m[1]) }; } catch (e) { return { broken: true }; } }   // 0.203: 読めないことを伝える
            }
            return { external: true };
          },
          async checkSvg(text) {
            const xmp = (tag) => { const m = new RegExp('<dcpm:' + tag + '>([^<]*)</dcpm:' + tag + '>').exec(text); return m ? m[1].trim() : ''; };
            const vendor = xmp('vender'), software = xmp('software'), svgHash = xmp('hashCode');
            let doc = null;
            try {
              doc = new DOMParser().parseFromString(text, 'image/svg+xml');
              if (!doc.documentElement || doc.getElementsByTagName('parsererror').length) doc = null;
            } catch (e) { doc = null; }
            if (!doc) return { status: 'error', svg: true, note: 'SVG (XML) として読めません', software: [vendor, software].filter(Boolean).join(' ') };
            const photo = PhotoAuth.svgJpeg(doc, 'dcp_org_img');
            if (!photo) return { status: 'none', svg: true, note: 'レイヤー化写真 (写真レイヤ dcp_org_img) ではありません', software: [vendor, software].filter(Boolean).join(' ') };
            if (photo.broken) return { status: 'error', svg: true, note: '写真レイヤの JPEG (base64) を読めません', software: [vendor, software].filter(Boolean).join(' ') };
            if (photo.external) return { status: 'none', svg: true, note: '写真レイヤに JPEG が埋め込まれていません', software: [vendor, software].filter(Boolean).join(' ') };
            const r = await PhotoAuth.checkJpeg(photo.u8);
            r.svg = true;
            r.vendor = vendor;
            r.svgSoftware = software;
            r.svgHash = svgHash;
            const board = PhotoAuth.svgJpeg(doc, 'dcp_chalkboard_img');
            // 【変更 0.203】黒板レイヤがあるのに照合できないときも全体に反映する (コードレビュー_0200 の 3)。
            // 0.202 までは黒板の画像が不一致のときだけ反映し、黒板に信憑性確認・改ざん検知値が無い・読めない・
            // 外部参照のときも、写真レイヤが OK なら全体を OK にしていた。黒板レイヤが無い SVG (写真に
            // 焼き込んだもの) は今までどおり写真レイヤの判定だけで決める。
            if (board) {
              if (board.u8) r.board = await PhotoAuth.checkJpeg(board.u8);
              else r.board = { status: 'error', note: board.external ? '黒板レイヤに JPEG が埋め込まれていません' : '黒板レイヤの JPEG (base64) を読めません' };
            }
            if (r.board) {
              const b = r.board;
              const imgBad = r.imgOk === false || b.imgOk === false;
              const dateBad = r.dateOk === false || b.dateOk === false;
              if (imgBad || dateBad) r.status = imgBad && dateBad ? 'ng' : imgBad ? 'ng-img' : 'ng-date';
              else if (b.status !== 'ok' && r.status === 'ok') {
                r.status = 'partial';
                r.note = '黒板レイヤの画像を照合できませんでした (' + (b.note || PhotoAuth.LABEL[b.status] || b.status) + ')';
              }
            }
            return r;
          },
          // 【変更 0.219】一覧とツリーの裏の処理が同じ写真を同時に調べるときは、先の結果を待つ
          async check(file) {
            if (!file) return null;
            if (PhotoAuth.cache.has(file)) return PhotoAuth.cache.get(file);
            if (PhotoAuth.pending.has(file)) return PhotoAuth.pending.get(file);
            const p = PhotoAuth._check(file);
            PhotoAuth.pending.set(file, p);
            try { return await p; } finally { PhotoAuth.pending.delete(file); }
          },
          async _check(file) {
            let r;
            try {
              if (file.size > PhotoAuth.MAX_BYTES) r = { status: 'error', note: '大きすぎるため調べていません' };
              else {
                // 【変更 0.250】SVGZ は展開してから調べる (読めなければ理由が「読めません」の注記になる)
                // 【変更 0.279】拡張子が .svg の gzip も展開する (閲覧では出るのに「読めません」になっていた。コードレビュー_0277 の R3)
                const z = Svgz.isName(file.name) || (/\.svg$/i.test(file.name || '') && await Svgz.sniffGzip(file));
                const u8 = new Uint8Array(await (z ? await Svgz.toSvg(file, false) : file).arrayBuffer());   // 【変更 0.251】覚えない (R2)
                const isSvg = z || /\.svg$/i.test(file.name || '') || (u8[0] !== 0xFF && /<svg[\s>]/i.test(new TextDecoder().decode(u8.subarray(0, 4096))));
                r = isSvg ? await PhotoAuth.checkSvg(new TextDecoder().decode(u8)) : await PhotoAuth.checkJpeg(u8);
              }
            } catch (e) {
              r = { status: 'error', note: e && e.message ? e.message : String(e) };
            }
            PhotoAuth.cache.set(file, r);
            try { TreeAuth.onResult(file, r); } catch (e) {}   // 【追加 0.219】ツリーの印
            return r;
          },
          // 【追加 0.219】属性パネルの先頭とツリーのプレビューに出す 1 行
          icon(r) { return r.status === 'ok' ? '✅ ' : /^ng/.test(r.status) ? '❌ ' : r.status === 'partial' ? '⚠️ ' : ''; },
          summaryRow(r, more) {
            if (!r) return '';
            return FileInfo.row('信憑性確認・改ざん検知', PhotoAuth.icon(r) + (PhotoAuth.LABEL[r.status] || r.status) + (more ? ' (詳しくは下の「信憑性確認・改ざん検知」の段)' : ''));
          },
          mark(ok) { return ok === true ? '✅ 一致' : ok === false ? '❌ 不一致 (改竄の疑い)' : '—'; },
          async html(fileData) {
            if (!fileData || !fileData.file || !PhotoAuth.isTarget(fileData.name)) return '';
            const r = await PhotoAuth.check(fileData.file);
            if (!r) return '';
            const icon = PhotoAuth.icon(r);
            let h = '<div class="attr-row attr-header">信憑性確認・改ざん検知 (写真の中の値で照合)</div>';
            h += FileInfo.row('信憑性確認・改ざん検知', icon + PhotoAuth.LABEL[r.status] + (r.note ? ' : ' + r.note : ''));
            if (r.imgOk !== undefined) h += FileInfo.row(r.svg ? '画像 (写真レイヤ)' : '画像', PhotoAuth.mark(r.imgOk));
            if (r.dateOk !== undefined) h += FileInfo.row('撮影日時', PhotoAuth.mark(r.dateOk) + (r.shotAt ? ' ' + r.shotAt : ''));
            if (r.board) h += FileInfo.row('画像 (黒板レイヤ)', PhotoAuth.mark(r.board.imgOk) +
              (r.board.status !== 'ok' && r.board.imgOk !== false && r.board.note ? ' (' + r.board.note + ')' : ''));
            if (r.vendor || r.svgSoftware) h += FileInfo.row('作成ソフト (SVG)', [r.vendor, r.svgSoftware].filter(Boolean).join(' '));
            if (r.software && !r.svg) h += FileInfo.row('撮影ソフト', r.software);
            if (r.seg) h += FileInfo.row('信憑性確認・改ざん検知値の区画', r.seg + (r.svg ? ' (写真レイヤの JPEG)' : ''));   // 【追加 0.225】
            if (r.svgHash) h += FileInfo.row('SVG 全体の改竄検知値', '照合していません (計算方法が非公開のため、注釈の書き換えは見分けられません)');
            if (r.status !== 'none' && r.status !== 'error') {
              h += FileInfo.row('この照合について', 'J-COMSIA の公式ツールではありません。写真を外へ送らず手元で計算しています。認定ソフトかどうか (ベンダーチェック) は調べていません。');
            }
            return h;
          }
        };

        // 【追加 0.197】信憑性確認・改ざん検知の一覧 (読み込んだ成果品の JPEG・SVG をまとめて調べる)
        const AuthList = {
          el: null, rows: [], running: 0, ngOnly: false,
          isOpen() { return !!AuthList.el && AuthList.el.style.display === 'flex'; },
          toggle() { AuthList.isOpen() ? AuthList.hide() : AuthList.show(); },
          hide() { if (AuthList.el) AuthList.el.style.display = 'none'; AuthList.running++; },
          show() {
            AuthList.el = document.getElementById('overlay-auth');
            AuthList.el.style.display = 'flex';
            const ps = document.getElementById('auth-paper');   // 【追加 0.219】
            if (ps && PrintUI.prefs.authPaper) ps.value = PrintUI.prefs.authPaper;
            const pc = document.getElementById('auth-cols');   // 【追加 0.241】
            if (pc) pc.value = PrintUI.prefs.authCols === 'detail' ? 'detail' : 'std';
            AuthList.run();
          },
          // 【追加 0.241】写真 (PHOTO の下)、参考図 (PHOTO/DRA)
          PHOTO_RE: /(^|\/)PHOTO\//i,
          REF_RE: /(^|\/)PHOTO\/DRA\//i,
          // 【追加 0.241】ツリーの「分類」表示 (TreeMode.trees.group) を上からたどり、写真ごとに、その上の分類の
          // 名前 (写真-大分類・写真区分・工種・種別・細別のうち、ツリーに出ているもの) と分類の順番を返す。
          // 同じ分類の中はファイル名の順にする (ツリーは写真タイトルで並ぶが、紙では撮影・整理の順が読みやすい)
          classOrder() {
            const out = new Map();   // File → { seq: 分類の順番, path }
            if (!TreeMode.hasGroups || !TreeMode.trees || !TreeMode.trees.group) return out;
            const gseq = new Map();
            const walk = (nodes, path) => {
              for (const n of nodes) {
                const i = AppState.fileIdMap.get(n.id);
                const rec = i === undefined ? null : AppState.files[i];
                if (n.children && n.children.length) {
                  const isGroup = String(n.id).includes(GROUP_ID_SEP);
                  // 【変更 0.243】親と同じ名前の分類 (種別と細別が同じなど) は見出しを重ねない
                  const nm = isGroup ? ((rec && rec.name) || String(n.text || '')) : '';
                  walk(n.children, isGroup && nm !== path[path.length - 1] ? path.concat(nm) : path);
                } else if (rec && rec.file && rec.type !== 'folder' && !out.has(rec.file)) {
                  const key = path.join('\u0001');
                  if (!gseq.has(key)) gseq.set(key, gseq.size);
                  out.set(rec.file, { seq: gseq.get(key), path });
                }
              }
            };
            walk(TreeMode.trees.group, []);
            return out;
          },
          // 【変更 0.241】並びを写真の分類 (ツリーの「分類」表示と同じ順) にした。分類の無い成果品は
          // これまでどおり場所の名前順。参考図 (PHOTO/DRA) と PHOTO の外の画像は後ろに見出しを立ててまとめる。
          // sec: 0 = 分類のある写真、1 = 分類の無い写真、2 = 参考図、3 = PHOTO の外
          targets() {
            const seen = new Set();
            const out = [];
            const cls = AuthList.classOrder();
            AppState.files.forEach((fd, idx) => {
              if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
              seen.add(fd.file);
              const path = String(fd.file.customPath || fd.name);
              const c = cls.get(fd.file);
              const sec = AuthList.REF_RE.test(path) ? 2 : !AuthList.PHOTO_RE.test(path) ? 3 : c ? 0 : 1;
              const heads = sec === 2 ? ['参考図 (PHOTO/DRA)'] : sec === 3 ? ['PHOTO フォルダの外の画像'] : sec === 0 ? c.path : [];
              const title = fd.title && fd.title !== fd.name ? String(fd.title) : '';
              out.push({ idx, fd, path, sec, seq: c ? c.seq : 0, heads, title });
            });
            // 【変更 0.243】分類の並び: 写真区分 (基準に順のあるもの) はツリーと同じ基準の順、それより下の工種・種別・
            // 細別などは、その分類の最初の写真 (ファイル名の順) の順。PHOTO.XML の並びと同じになる (PhotoManager と同じ読み方)
            const cmpPath = (x, y) => String(x).localeCompare(String(y), 'ja', { numeric: true });
            const norm = v => String(v).replace(/および/g, '及び');
            const FIXED = new Set(((GROUP_SPECS.photo.order || {})['写真区分'] || []).map(norm));
            const SEP = '\u0001';
            const firstPath = new Map(), firstSeq = new Map();
            out.forEach(t => {
              if (t.sec !== 0) return;
              for (let k = 1; k <= t.heads.length; k++) {
                const key = t.heads.slice(0, k).join(SEP);
                const fp = firstPath.get(key);
                if (fp === undefined || cmpPath(t.path, fp) < 0) firstPath.set(key, t.path);
                const fs = firstSeq.get(key);
                if (fs === undefined || t.seq < fs) firstSeq.set(key, t.seq);
              }
            });
            const cmpClass = (a, b) => {
              const n = Math.min(a.heads.length, b.heads.length);
              for (let k = 0; k < n; k++) {
                if (a.heads[k] === b.heads[k]) continue;
                const ka = a.heads.slice(0, k + 1).join(SEP), kb = b.heads.slice(0, k + 1).join(SEP);
                if (FIXED.has(norm(a.heads[k])) && FIXED.has(norm(b.heads[k]))) return firstSeq.get(ka) - firstSeq.get(kb);
                return cmpPath(firstPath.get(ka), firstPath.get(kb)) || firstSeq.get(ka) - firstSeq.get(kb);
              }
              // 片方がもう片方の分類の中の分類にある: 直下の写真と、中の分類 (その最初の写真) を比べる
              if (a.heads.length < b.heads.length) return cmpPath(a.path, firstPath.get(b.heads.slice(0, n + 1).join(SEP))) || -1;
              if (b.heads.length < a.heads.length) return cmpPath(firstPath.get(a.heads.slice(0, n + 1).join(SEP)), b.path) || 1;
              return cmpPath(a.path, b.path);
            };
            out.sort((a, b) => a.sec - b.sec || (a.sec === 0 ? cmpClass(a, b) : cmpPath(a.path, b.path)));
            return out;
          },
          async run() {
            const my = ++AuthList.running;
            const list = AuthList.targets();
            AuthList.rows = list.map(t => ({ idx: t.idx, path: t.path, r: PhotoAuth.cache.get(t.fd.file) || null, file: t.fd.file,
              sec: t.sec, heads: t.heads, title: t.title }));   // 【変更 0.241】分類の見出し・写真タイトル
            AuthList.render();
            for (let i = 0; i < AuthList.rows.length; i++) {
              if (my !== AuthList.running) return;
              const row = AuthList.rows[i];
              if (!row.r) {
                row.r = await PhotoAuth.check(row.file);
                if (i % 10 === 9 || i === AuthList.rows.length - 1) AuthList.render();
              }
            }
            if (my === AuthList.running) AuthList.render();
          },
          render() {
            const rows = AuthList.rows;
            const cnt = { ok: 0, ng: 0, part: 0, none: 0, wait: 0 };
            rows.forEach(x => { if (!x.r) cnt.wait++; else if (x.r.status === 'ok') cnt.ok++; else if (/^ng/.test(x.r.status)) cnt.ng++;
              else if (x.r.status === 'partial') cnt.part++; else cnt.none++; });
            const sum = document.getElementById('auth-summary');
            sum.textContent = rows.length === 0 ? 'JPEG・SVG の写真がありません。'
              : `全 ${rows.length} 件 ・ OK ${cnt.ok} ・ NG ${cnt.ng}` + (cnt.part ? ` ・ 一部未照合 ${cnt.part}` : '') + ` ・ 対象外 ${cnt.none}` + (cnt.wait ? ` ・ 調べています… 残り ${cnt.wait}` : '');
            // 【追加 0.199】PHOTO/DRA の参考図は写真ではないので、内訳を添える
            const dra = rows.filter(x => /(^|\/)PHOTO\/DRA\//i.test(x.path)).length;
            if (dra) sum.textContent += ` (うち参考図 PHOTO/DRA ${dra} 件、写真 ${rows.length - dra} 件)`;
            // 【追加 0.219】調べ終わるまでは印刷できない (「…」の行が紙に出ないように)
            const pb = document.getElementById('auth-print');
            if (pb) {
              pb.disabled = rows.length === 0 || cnt.wait > 0;
              pb.title = rows.length === 0 ? '印刷する写真がありません' : cnt.wait > 0 ? '調べ終わると印刷できます' : 'この一覧を印刷します (Ctrl+P)';
            }
            const body = document.getElementById('auth-tbody');
            body.textContent = '';
            const frag = document.createDocumentFragment();
            AuthList.withHeads(AuthList.visible()).forEach((it) => {
              // 【追加 0.241】分類の見出し行 (押しても何もしない)
              if (it.head !== undefined) {
                const tr = document.createElement('tr');
                tr.className = 'auth-head';
                const td = document.createElement('td');
                td.colSpan = 7;
                td.style.paddingLeft = (6 + it.depth * 14) + 'px';
                td.textContent = it.head;
                tr.appendChild(td);
                frag.appendChild(tr);
                return;
              }
              const { x, i } = it;
              const tr = document.createElement('tr');
              tr.className = AuthList.rowClass(x);
              AuthList.cells(x, i).forEach(c => { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
              tr.title = 'クリックでこの写真を開きます';
              tr.addEventListener('click', () => { AuthList.hide(); showPreview(x.idx); });
              frag.appendChild(tr);
            });
            body.appendChild(frag);
          },
          // 【追加 0.219】画面と印刷で共通の、表示する行・行の色・行の中身
          visible() {
            const out = [];
            AuthList.rows.forEach((x, i) => {
              const st = x.r ? x.r.status : '';
              if (AuthList.ngOnly && !/^ng/.test(st) && st !== 'partial') return;   // 一部未照合も確かめるべき写真として出す (0.200)
              out.push({ x, i });
            });
            return out;
          },
          // 【追加 0.241】行の並びに、分類の変わり目の見出し { head, depth } を挟む (画面と印刷で共通)
          withHeads(list) {
            const out = [];
            let prev = [];
            list.forEach(it => {
              const h = it.x.heads || [];
              let d = 0;
              while (d < h.length && d < prev.length && h[d] === prev[d]) d++;
              for (let k = d; k < h.length; k++) out.push({ head: h[k], depth: k });
              prev = h;
              out.push(it);
            });
            return out;
          },
          rowClass(x) {
            const st = x.r ? x.r.status : '';
            return st === 'ok' ? 'auth-ok' : /^ng/.test(st) ? 'auth-ng' : st === 'partial' ? 'auth-part' : 'auth-none';
          },
          cells(x, i) {
            const st = x.r ? x.r.status : '';
            const ynd = v => v === true ? '一致' : v === false ? '不一致' : '';
            return [String(i + 1), x.path.replace(/\//g, '/\u200B'), x.r ? PhotoAuth.LABEL[st] : '…',
              x.r ? ynd(x.r.imgOk) : '', x.r ? ynd(x.r.dateOk) : '', x.r ? (x.r.shotAt || '') : '',
              x.r ? (st === 'partial' ? [[x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software, x.r.note].filter(Boolean).join(' ・ ')
                : ([x.r.vendor, x.r.svgSoftware].filter(Boolean).join(' ') || x.r.software || x.r.note || '')) : ''];
          },
          csv() {
            // 【変更 0.279】= + - @ (とタブ・CR) で始まる値は、Excel が式として動かさないよう頭に ' を付ける
            // (写真タイトル・作成ソフト・パスは成果品を作った側が書ける。コードレビュー_0277 の R2)
            const q = s => {
              let t = String(s == null ? '' : s);
              if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
              return '"' + t.replace(/"/g, '""') + '"';
            };
            const ynd = v => v === true ? '一致' : v === false ? '不一致' : '';
            const lines = [['No.', 'ファイル', '分類', '写真タイトル', '信憑性確認・改ざん検知', '画像', '撮影日時の値', '撮影日時', '作成ソフト', '備考'].map(q).join(',')];
            AuthList.rows.forEach((x, i) => {
              const r = x.r || {};
              lines.push([i + 1, x.path, (x.heads || []).join(' / '), x.title || '', r.status ? PhotoAuth.LABEL[r.status] : '未', ynd(r.imgOk), ynd(r.dateOk), r.shotAt || '',
                [r.vendor, r.svgSoftware].filter(Boolean).join(' ') || r.software || '', r.note || ''].map(q).join(','));
            });
            const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = '信憑性確認・改ざん検知結果.csv';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
          },
          init() {
            const b = document.getElementById('tb-auth');
            if (b) b.addEventListener('click', () => AuthList.toggle());
            document.getElementById('auth-close').addEventListener('click', () => AuthList.hide());
            document.getElementById('auth-ngonly').addEventListener('change', (e) => { AuthList.ngOnly = e.target.checked; AuthList.render(); });
            document.getElementById('auth-csv').addEventListener('click', () => AuthList.csv());
            // 【追加 0.219】印刷 (用紙は印刷の設定と一緒に覚える)
            document.getElementById('auth-print').addEventListener('click', () => PrintUI.run());
            const ps = document.getElementById('auth-paper');
            ps.addEventListener('change', () => { PrintUI.prefs.authPaper = ps.value; PrintUI.save(); });
            // 【追加 0.241】明細の列。標準は縦、詳しくは横に用紙を合わせる (選び直せる)
            const pc = document.getElementById('auth-cols');
            pc.addEventListener('change', () => {
              PrintUI.prefs.authCols = pc.value === 'detail' ? 'detail' : 'std';
              const pap = String(ps.value || 'A4-port').split('-')[0];
              const want = pap + (PrintUI.prefs.authCols === 'detail' ? '-land' : '-port');
              if (Array.from(ps.options).some(o => o.value === want)) { ps.value = want; PrintUI.prefs.authPaper = want; }
              PrintUI.save();
            });
            document.getElementById('overlay-auth').addEventListener('click', (e) => { if (e.target.id === 'overlay-auth') AuthList.hide(); });
          }
        };
        AuthList.init();

        // =================================================================================================
        // 【追加 0.219】ツリーの信憑性確認・改ざん検知の印 (TreeAuth)
        //
        // 写真の行の末尾に、OK は青地の「OK」、NG は赤地の「NG」、一部未照合は黄地の「一部」を付ける。
        // 対象外 (J-COMSIA 方式の値が無い) と読めない写真には付けない。行の文字の色は変えない
        // (選んだ行の地や黒の背景で青・赤の文字が読みにくくなるのと、色の見分けにくい人のため)。
        // フォルダ・分類の行には、その下の NG の数を「NG 3」と出す (畳んだ枝の中の NG も見つかる)。
        //
        // 印は調べ終わった写真 (PhotoAuth.cache) にだけ付ける。成果品を開いたとき (最初のファイルの
        // スキャン) には調べない (作者の指示。写真をすべて読むと CD やネットワークのフォルダで重い)。
        // 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に印が付く (lazy、既定)。
        // ⚙ の設定で auto を選んだときだけ、ツリーを組み終えた後に裏で 1 枚ずつ調べる。
        //
        // ツリーは見えている行だけを DOM にしている (TreeView.renderWindow)。結果が出たら、その行と
        // 祖先の行が画面にあれば印だけ差し替える (行を作り直すとダブルクリックが効かなくなるため。v0.94)。
        // =================================================================================================
        const TreeAuth = {
          KEY: 'edeliv-viewer-tree-auth',
          mode: 'lazy',   // 既定は調べない (作者の指示)
          gen: 0,
          idsOf: new Map(),   // File → その写真のノード id (同じ File を持つ行が複数あることもある)
          init() {
            try { const v = localStorage.getItem(TreeAuth.KEY); if (v === 'auto' || v === 'lazy') TreeAuth.mode = v; } catch (e) {}
            const pop = document.getElementById('settings-pop');
            if (!pop) return;
            const r = document.createElement('div');
            r.className = 'set-row';
            r.innerHTML = '<span class="set-label">ツリーの検証の印</span><div class="set-value">' +
              '<label><input type="radio" name="tree-auth" value="lazy"> 開いた写真と、信憑性確認・改ざん検知の一覧で調べた写真に付ける</label>' +
              '<label><input type="radio" name="tree-auth" value="auto"> 成果品を開いたら、裏ですべての写真を調べて付ける</label>' +
              '<span class="set-note">青の OK・赤の NG・黄の「一部」(一部未照合)。対象外の写真には付きません。一覧 (K キー) を一度開けば、すべての写真に付きます。下を選ぶと写真をすべて読むので、CD やネットワークのフォルダでは重くなります</span></div>';
            pop.appendChild(r);
            r.querySelectorAll('input[name="tree-auth"]').forEach(x => {
              x.checked = x.value === TreeAuth.mode;
              x.addEventListener('change', () => {
                if (!x.checked) return;
                TreeAuth.mode = x.value;
                try { localStorage.setItem(TreeAuth.KEY, TreeAuth.mode); } catch (e) {}
                if (TreeAuth.mode === 'auto') TreeAuth.scan(++TreeAuth.gen, AppState.datasetGeneration);
                else TreeAuth.gen++;
              });
            });
          },
          // 成果品のツリーを組み終えたときに呼ぶ
          start() {
            const g = ++TreeAuth.gen;
            TreeAuth.idsOf = new Map();
            AppState.files.forEach(fd => {
              if (!fd || fd.type === 'folder' || !fd.file || !PhotoAuth.isTarget(fd.name)) return;
              const l = TreeAuth.idsOf.get(fd.file);
              if (l) l.push(fd.id); else TreeAuth.idsOf.set(fd.file, [fd.id]);
            });
            if (TreeAuth.mode === 'auto') TreeAuth.scan(g, AppState.datasetGeneration);
          },
          alive(g, ds) { return g === TreeAuth.gen && ds === AppState.datasetGeneration && TreeAuth.mode === 'auto'; },
          idle() {
            return new Promise(res => {
              if (window.requestIdleCallback) requestIdleCallback(() => res(), { timeout: 300 });
              else setTimeout(res, 0);
            });
          },
          // 裏で 1 枚ずつ調べる。ツリーの上から (TreeView.nodes の並び) 調べるので、見えている写真から印が付く
          async scan(g, ds) {
            await TreeAuth.idle();
            const order = [];
            const seen = new Set();
            const take = (id) => {
              const i = AppState.fileIdMap.get(id);
              const fd = i === undefined ? null : AppState.files[i];
              if (!fd || fd.type === 'folder' || !fd.file || seen.has(fd.file) || !PhotoAuth.isTarget(fd.name)) return;
              seen.add(fd.file);
              order.push(fd.file);
            };
            (TreeView.nodes || []).forEach(n => take(n.id));
            AppState.files.forEach(fd => { if (fd) take(fd.id); });
            for (const file of order) {
              if (!TreeAuth.alive(g, ds)) return;
              if (PhotoAuth.cache.has(file)) continue;
              await TreeAuth.idle();
              if (!TreeAuth.alive(g, ds)) return;
              await PhotoAuth.check(file);
            }
          },
          // TreeView.build の後に呼ぶ。フォルダの NG の数を数え直す
          recount() {
            const nodes = TreeView.nodes;
            for (const n of nodes) n.authNg = 0;
            nodes.forEach((n, idx) => {
              if (n.hasKids) return;
              const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
              const fd = i === undefined ? null : AppState.files[i];
              const r = fd && fd.file ? PhotoAuth.cache.get(fd.file) : null;
              if (r && /^ng/.test(r.status)) for (let p = n.parent; p >= 0; p = nodes[p].parent) nodes[p].authNg++;
            });
          },
          badgeHtml(n) {
            if (n.hasKids || n.isFolder || n.isGroup) {
              return n.authNg ? '<span class="tree-auth ng" title="この下に信憑性確認・改ざん検知が NG の写真が ' + n.authNg + ' 枚あります">NG ' + n.authNg + '</span>' : '';
            }
            const i = AppState.fileIdMap ? AppState.fileIdMap.get(n.id) : undefined;
            const fd = i === undefined ? null : AppState.files[i];
            const r = fd && fd.file ? PhotoAuth.cache.get(fd.file) : null;
            if (!r) return '';
            if (r.status === 'ok') return '<span class="tree-auth ok" title="信憑性確認・改ざん検知: OK">OK</span>';
            if (/^ng/.test(r.status)) return '<span class="tree-auth ng" title="信憑性確認・改ざん検知: ' + escapeHtml(PhotoAuth.LABEL[r.status]) + '">NG</span>';
            if (r.status === 'partial') return '<span class="tree-auth part" title="信憑性確認・改ざん検知: 一部未照合">一部</span>';
            return '';
          },
          onResult(file, r) {
            const ids = TreeAuth.idsOf.get(file);
            if (!ids || !TreeView.rootEl) return;
            const touched = new Set();
            for (const id of ids) {
              const idx = TreeView.idIndex.get(id);
              if (idx === undefined) continue;
              touched.add(id);
              if (/^ng/.test(r.status)) {
                for (let p = TreeView.nodes[idx].parent; p >= 0; p = TreeView.nodes[p].parent) {
                  TreeView.nodes[p].authNg = (TreeView.nodes[p].authNg || 0) + 1;
                  touched.add(TreeView.nodes[p].id);
                }
              }
            }
            if (!touched.size || !TreeView.canvasEl) return;
            for (const row of TreeView.canvasEl.children) {
              if (!touched.has(row.dataset.id)) continue;
              const n = TreeView.nodeAt(row.dataset.id);
              if (!n) continue;
              const old = row.querySelector('.tree-auth');
              if (old) old.remove();
              const h = TreeAuth.badgeHtml(n);
              if (h) row.insertAdjacentHTML('beforeend', h);
            }
          },
          // ツリーのプレビュー (ツールチップ) に足す 1 行。調べ終わっていなければ空
          tipHtml(fd) {
            if (!fd || !fd.file || !PhotoAuth.isTarget(fd.name)) return '';
            return PhotoAuth.summaryRow(PhotoAuth.cache.get(fd.file), false);
          }
        };

