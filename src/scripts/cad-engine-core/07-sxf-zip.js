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
