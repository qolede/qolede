
      /* =====================================================================================
         TiffDecoder — 電子成果品ビューワ内蔵 TIFF デコーダ (外部ライブラリ不要)

         対応:
           ・バイト順 II / MM、マルチページ(IFDチェーン)、SubIFD(縮小版)の除外
           ・圧縮 1(無圧縮) / 2(CCITT modified Huffman) / 3(CCITT G3 T.4)
                   / 4(CCITT G4 T.6) / 5(LZW) / 7(JPEG) / 8,32946(Deflate) / 32773(PackBits)
           ・PhotometricInterpretation 0(WhiteIsZero) / 1(BlackIsZero) / 2(RGB)
                   / 3(Palette) / 5(CMYK)
           ・BitsPerSample 1 / 2 / 4 / 8 / 16、SamplesPerPixel 1 / 3 / 4
           ・PlanarConfiguration 1(chunky) / 2(planar)
           ・ストリップ配置・タイル配置、Predictor 2(水平差分)、FillOrder 2(LSB first)

         電子納品の図面ラスタは CCITT G4 の白黒が圧倒的に多いため、G4 を最優先で
         実装・検証している。
         ===================================================================================== */
      (function (root) {
        'use strict';

        // ---- ビットリーダ (MSB first) ---------------------------------------------------
        function BitReader(u8) {
          this.d = u8;
          this.pos = 0;   // bit position
          this.len = u8.length * 8;
        }
        BitReader.prototype.peek = function (n) {
          var v = 0, p = this.pos;
          for (var i = 0; i < n; i++) {
            var bit = (p + i < this.len) ? ((this.d[(p + i) >> 3] >> (7 - ((p + i) & 7))) & 1) : 0;
            v = (v << 1) | bit;
          }
          return v;
        };
        BitReader.prototype.skip = function (n) { this.pos += n; };
        BitReader.prototype.read = function (n) { var v = this.peek(n); this.pos += n; return v; };
        BitReader.prototype.eof = function () { return this.pos >= this.len; };
        BitReader.prototype.align = function () { this.pos = (this.pos + 7) & ~7; };

        // ---- CCITT 符号表 ---------------------------------------------------------------
        // [run, "ビット列"] の素直な表から、長さ別のルックアップを作る。
        var WHITE_TERM = [
          [0, '00110101'], [1, '000111'], [2, '0111'], [3, '1000'], [4, '1011'], [5, '1100'],
          [6, '1110'], [7, '1111'], [8, '10011'], [9, '10100'], [10, '00111'], [11, '01000'],
          [12, '001000'], [13, '000011'], [14, '110100'], [15, '110101'], [16, '101010'],
          [17, '101011'], [18, '0100111'], [19, '0001100'], [20, '0001000'], [21, '0010111'],
          [22, '0000011'], [23, '0000100'], [24, '0101000'], [25, '0101011'], [26, '0010011'],
          [27, '0100100'], [28, '0011000'], [29, '00000010'], [30, '00000011'], [31, '00011010'],
          [32, '00011011'], [33, '00010010'], [34, '00010011'], [35, '00010100'], [36, '00010101'],
          [37, '00010110'], [38, '00010111'], [39, '00101000'], [40, '00101001'], [41, '00101010'],
          [42, '00101011'], [43, '00101100'], [44, '00101101'], [45, '00000100'], [46, '00000101'],
          [47, '00001010'], [48, '00001011'], [49, '01010010'], [50, '01010011'], [51, '01010100'],
          [52, '01010101'], [53, '00100100'], [54, '00100101'], [55, '01011000'], [56, '01011001'],
          [57, '01011010'], [58, '01011011'], [59, '01001010'], [60, '01001011'], [61, '00110010'],
          [62, '00110011'], [63, '00110100']
        ];
        var WHITE_MAKEUP = [
          [64, '11011'], [128, '10010'], [192, '010111'], [256, '0110111'], [320, '00110110'],
          [384, '00110111'], [448, '01100100'], [512, '01100101'], [576, '01101000'],
          [640, '01100111'], [704, '011001100'], [768, '011001101'], [832, '011010010'],
          [896, '011010011'], [960, '011010100'], [1024, '011010101'], [1088, '011010110'],
          [1152, '011010111'], [1216, '011011000'], [1280, '011011001'], [1344, '011011010'],
          [1408, '011011011'], [1472, '010011000'], [1536, '010011001'], [1600, '010011010'],
          [1664, '011000'], [1728, '010011011']
        ];
        var BLACK_TERM = [
          [0, '0000110111'], [1, '010'], [2, '11'], [3, '10'], [4, '011'], [5, '0011'],
          [6, '0010'], [7, '00011'], [8, '000101'], [9, '000100'], [10, '0000100'],
          [11, '0000101'], [12, '0000111'], [13, '00000100'], [14, '00000111'], [15, '000011000'],
          [16, '0000010111'], [17, '0000011000'], [18, '0000001000'], [19, '00001100111'],
          [20, '00001101000'], [21, '00001101100'], [22, '00000110111'], [23, '00000101000'],
          [24, '00000010111'], [25, '00000011000'], [26, '000011001010'], [27, '000011001011'],
          [28, '000011001100'], [29, '000011001101'], [30, '000001101000'], [31, '000001101001'],
          [32, '000001101010'], [33, '000001101011'], [34, '000011010010'], [35, '000011010011'],
          [36, '000011010100'], [37, '000011010101'], [38, '000011010110'], [39, '000011010111'],
          [40, '000001101100'], [41, '000001101101'], [42, '000011011010'], [43, '000011011011'],
          [44, '000001010100'], [45, '000001010101'], [46, '000001010110'], [47, '000001010111'],
          [48, '000001100100'], [49, '000001100101'], [50, '000001010010'], [51, '000001010011'],
          [52, '000000100100'], [53, '000000110111'], [54, '000000111000'], [55, '000000100111'],
          [56, '000000101000'], [57, '000001011000'], [58, '000001011001'], [59, '000000101011'],
          [60, '000000101100'], [61, '000001011010'], [62, '000001100110'], [63, '000001100111']
        ];
        var BLACK_MAKEUP = [
          [64, '0000001111'], [128, '000011001000'], [192, '000011001001'], [256, '000001011011'],
          [320, '000000110011'], [384, '000000110100'], [448, '000000110101'],
          [512, '0000001101100'], [576, '0000001101101'], [640, '0000001001010'],
          [704, '0000001001011'], [768, '0000001001100'], [832, '0000001001101'],
          [896, '0000001110010'], [960, '0000001110011'], [1024, '0000001110100'],
          [1088, '0000001110101'], [1152, '0000001110110'], [1216, '0000001110111'],
          [1280, '0000001010010'], [1344, '0000001010011'], [1408, '0000001010100'],
          [1472, '0000001010101'], [1536, '0000001011010'], [1600, '0000001011011'],
          [1664, '0000001100100'], [1728, '0000001100101']
        ];
        var EXT_MAKEUP = [
          [1792, '00000001000'], [1856, '00000001100'], [1920, '00000001101'],
          [1984, '000000010010'], [2048, '000000010011'], [2112, '000000010100'],
          [2176, '000000010101'], [2240, '000000010110'], [2304, '000000010111'],
          [2368, '000000011100'], [2432, '000000011101'], [2496, '000000011110'],
          [2560, '000000011111']
        ];

        // CCITT の符号表を「ビット長ごとの引き表」に組み替える。
        //
        // FAX 符号は可変長 (2〜14 ビット) のハフマン符号なので、読む側は
        // 「2 ビット読んで表に有るか、無ければ 3 ビット…」と伸ばしながら探す。
        // そのため長さ別に分けた表 byLen[長さ][符号値] = 連続画素数 を作る。
        function buildTable(lists) {
          // byLen[len] = { code -> run }
          var byLen = [];
          lists.forEach(function (list) {
            list.forEach(function (e) {
              var run = e[0], bits = e[1], len = bits.length;
              if (!byLen[len]) byLen[len] = {};
              byLen[len][parseInt(bits, 2)] = run;
            });
          });
          return byLen;
        }
        var WHITE_TABLE = buildTable([WHITE_TERM, WHITE_MAKEUP, EXT_MAKEUP]);
        var BLACK_TABLE = buildTable([BLACK_TERM, BLACK_MAKEUP, EXT_MAKEUP]);

        // 「同じ色が続く長さ」を 1 つ読む。
        //
        // CCITT では 64 以上の長さを makeup 符号 (64 の倍数) と
        // terminating 符号 (0〜63) の組で表す。1728 画素なら
        // makeup 1728 + terminating 0 のように続くので、terminating が
        // 来るまで足し込む。guard は壊れたデータで無限に回らないための保険。
        // 戻り値 -1 は「表に無い符号が来た」= これ以上読めない、の意。
        function readRun(br, table) {
          // makeup を積みながら terminating (<64) が来るまで読む
          var total = 0;
          for (var guard = 0; guard < 64; guard++) {
            var found = -1, flen = 0;
            for (var len = 2; len <= 14; len++) {
              var t = table[len];
              if (!t) continue;
              var v = br.peek(len);
              if (t[v] !== undefined) { found = t[v]; flen = len; break; }
            }
            if (found < 0) return total > 0 ? total : -1;
            br.skip(flen);
            total += found;
            if (found < 64) return total;   // terminating code
          }
          return total;
        }

        // 変化点リスト(cur)から 1 行分の 0/1 画素を書き出す
        function fillRow(rowBuf, changes, width) {
          var color = 0, pos = 0;
          for (var i = 0; i < changes.length && pos < width; i++) {
            var end = Math.min(changes[i], width);
            if (color) { for (var x = pos; x < end; x++) rowBuf[x] = 1; }
            pos = end;
            color ^= 1;
          }
          if (color) { for (var x2 = pos; x2 < width; x2++) rowBuf[x2] = 1; }
        }

        // 1 行を「1 次元符号 (MH)」として読む。
        //
        // 出力の changes は「色が変わる位置」の配列で、必ず白から始まる。
        // 例: 白 10 / 黒 5 / 白 … なら [10, 15, …]。
        // 画素の並びではなく変化点で持つのは、次の行を 2 次元符号で読むときに
        // 参照行として使うためで、CCITT の仕様がその形を前提にしている。
        function decode1DRow(br, width, changes) {
          var pos = 0, color = 0;
          while (pos < width) {
            var run = readRun(br, color ? BLACK_TABLE : WHITE_TABLE);
            if (run < 0) return false;
            pos += run;
            if (pos > width) pos = width;
            changes.push(pos);
            color ^= 1;
          }
          return true;
        }

        // 1 行を「2 次元符号 (MR/MMR)」として読む。G4 はこれだけを使う。
        //
        // 2 次元符号は「1 つ上の行との差分」で表す。用語は T.4/T.6 の規定どおり:
        //   a0 … 今見ている位置        a1 … 次に色が変わる位置
        //   b1 … 参照行で a0 より右にある、a0 と反対色への最初の変化点
        //   b2 … b1 の次の変化点
        // 垂直モードなら a1 を b1 からの ±3 画素以内で表し、水平モードなら
        // 1 次元と同じ長さ符号を 2 つ読み、パスモードなら b2 まで進む。
        // ref は 1 つ上の行の変化点配列 (最初の行は「全部白」として空配列)。
        function decode2DRow(br, width, ref, changes) {
          // 【修正 0.209】参照行は毎回頭から探さず、前の位置から進める (変化の多い行で 2 乗の時間がかかっていた)
          var a0 = -1, color = 0, i = 0;
          while (a0 < width) {
            // b1 / b2 を参照行から求める
            while (i > 0 && ref[i - 1] > a0) i--;
            while (i < ref.length && ref[i] <= a0) i++;
            if ((i & 1) !== color) i++;
            var b1 = (i < ref.length) ? ref[i] : width;
            var b2 = (i + 1 < ref.length) ? ref[i + 1] : width;
            if (b1 > width) b1 = width;
            if (b2 > width) b2 = width;

            // モード符号
            if (br.peek(1) === 1) {                      // V0 : 1
              br.skip(1);
              changes.push(b1); a0 = b1; color ^= 1;
            } else if (br.peek(3) === 1) {               // H : 001
              br.skip(3);
              var s = (a0 < 0) ? 0 : a0;
              var r1 = readRun(br, color ? BLACK_TABLE : WHITE_TABLE);
              var r2 = readRun(br, color ? WHITE_TABLE : BLACK_TABLE);
              if (r1 < 0 || r2 < 0) return false;
              var a1 = Math.min(width, s + r1);
              var a2 = Math.min(width, a1 + r2);
              changes.push(a1); changes.push(a2);
              a0 = a2;
            } else if (br.peek(4) === 1) {               // Pass : 0001
              br.skip(4);
              a0 = b2;
            } else if (br.peek(3) === 3) {               // VR1 : 011
              br.skip(3);
              var p = Math.min(width, b1 + 1);
              changes.push(p); a0 = p; color ^= 1;
            } else if (br.peek(3) === 2) {               // VL1 : 010
              br.skip(3);
              var p2 = Math.max(0, b1 - 1);
              changes.push(p2); a0 = p2; color ^= 1;
            } else if (br.peek(6) === 3) {               // VR2 : 000011
              br.skip(6);
              var p3 = Math.min(width, b1 + 2);
              changes.push(p3); a0 = p3; color ^= 1;
            } else if (br.peek(6) === 2) {               // VL2 : 000010
              br.skip(6);
              var p4 = Math.max(0, b1 - 2);
              changes.push(p4); a0 = p4; color ^= 1;
            } else if (br.peek(7) === 3) {               // VR3 : 0000011
              br.skip(7);
              var p5 = Math.min(width, b1 + 3);
              changes.push(p5); a0 = p5; color ^= 1;
            } else if (br.peek(7) === 2) {               // VL3 : 0000010
              br.skip(7);
              var p6 = Math.max(0, b1 - 3);
              changes.push(p6); a0 = p6; color ^= 1;
            } else {
              return false;                              // EOL / EOFB / 未対応の拡張
            }
          }
          return true;
        }

        function skipEol(br) {
          // 000000000001 (12bit) の EOL を、詰めビットを飛ばしつつ読み捨てる
          var skipped = false;
          for (var guard = 0; guard < 64; guard++) {
            if (br.eof()) return skipped;
            if (br.peek(12) === 1) { br.skip(12); skipped = true; continue; }
            if (br.peek(1) === 0 && br.peek(12) === 0) { br.skip(1); continue; } // fill bits
            break;
          }
          return skipped;
        }

        /**
         * CCITT G3/G4 を 1bpp の Uint8Array(0=白,1=黒) に展開する。
         * mode: 2 = modified Huffman, 3 = G3, 4 = G4
         */
        function decodeCCITT(u8, width, height, mode, t4options, byteAlign) {
          var br = new BitReader(u8);
          var out = new Uint8Array(width * height);
          var ref = [width, width];
          var is2D = (mode === 4);
          var g3_2d = (mode === 3) && ((t4options & 1) !== 0);

          for (var y = 0; y < height; y++) {
            if (br.eof()) break;
            var changes = [];
            var ok;

            if (mode === 2) {
              // modified Huffman は行の先頭がバイト境界に揃う
              br.align();
              ok = decode1DRow(br, width, changes);
            } else if (mode === 3) {
              // 【修正 0.209】EOL のバイト揃え (T4Options の 4) は、EOL の「終わり」が揃うように前に 0 を詰めるもの。
              // 先に align() すると EOL の頭の 0 を飛ばして EOL を見失っていた。詰めた 0 は skipEol が読み飛ばす。
              skipEol(br);
              var rowIs2D = false;
              if (g3_2d) { rowIs2D = (br.read(1) === 0); }
              ok = rowIs2D ? decode2DRow(br, width, ref, changes) : decode1DRow(br, width, changes);
            } else {
              if (byteAlign) br.align();
              ok = decode2DRow(br, width, ref, changes);
            }
            if (!ok && changes.length === 0) break;

            fillRow(out.subarray(y * width, (y + 1) * width), changes, width);
            changes.push(width); changes.push(width);
            ref = changes;
          }
          return out;
        }

        // ---- PackBits -------------------------------------------------------------------
        function decodePackBits(u8, expected) {
          var out = new Uint8Array(expected);
          var o = 0, i = 0;
          while (i < u8.length && o < expected) {
            var n = u8[i++];
            if (n < 128) {
              var c = n + 1;
              for (var k = 0; k < c && o < expected && i < u8.length; k++) out[o++] = u8[i++];
            } else if (n > 128) {
              var c2 = 257 - n;
              var v = u8[i++];
              for (var k2 = 0; k2 < c2 && o < expected; k2++) out[o++] = v;
            } // n === 128 は no-op
          }
          return out;
        }

        // ---- LZW (TIFF 版: MSB first, early change) --------------------------------------
        function decodeLZW(u8, expected) {
          var out = new Uint8Array(expected);
          var o = 0;
          var dict = new Array(4096);
          var dictLen = 0;
          // LZW の辞書を初期状態へ戻す。
          // 0〜255 は 1 バイトそのもの、256=Clear、257=EOD が予約なので
          // 新しい語は 258 番から積む。TIFF は Clear 符号のたびにここへ戻る。
          function resetDict() {
            dict.length = 0;
            for (var i = 0; i < 256; i++) dict[i] = [i];
            dict[256] = null; dict[257] = null;
            dictLen = 258;
          }
          resetDict();
          var bitLen = 9, bitPos = 0, total = u8.length * 8, prev = null;
          // 次の符号を 1 つ読む。TIFF の LZW は符号長が 9→12 ビットへ
          // 伸びていくので、bitLen は呼び出し側が辞書の埋まり具合で増やす。
          // データが尽きたら EOD(257) を返して打ち切る。
          function next() {
            if (bitPos + bitLen > total) return 257;
            var v = 0;
            for (var i = 0; i < bitLen; i++) {
              var p = bitPos + i;
              v = (v << 1) | ((u8[p >> 3] >> (7 - (p & 7))) & 1);
            }
            bitPos += bitLen;
            return v;
          }
          for (var guard = 0; guard < 1 << 26; guard++) {
            var code = next();
            if (code === 257) break;               // EOI
            if (code === 256) { resetDict(); bitLen = 9; prev = null; continue; }
            var entry;
            if (code < dictLen && dict[code]) entry = dict[code];
            else if (prev) entry = prev.concat([prev[0]]);
            else break;
            for (var i2 = 0; i2 < entry.length; i2++) { if (o < expected) out[o++] = entry[i2]; }
            if (prev && dictLen < 4096) { dict[dictLen++] = prev.concat([entry[0]]); }   // 【修正 0.209】辞書は 4096 まで
            prev = entry;
            // early change: 次のコードを読む前に 1 個手前で幅を広げる
            if (dictLen + 1 >= 512 && bitLen === 9) bitLen = 10;
            else if (dictLen + 1 >= 1024 && bitLen === 10) bitLen = 11;
            else if (dictLen + 1 >= 2048 && bitLen === 11) bitLen = 12;
            if (o >= expected) break;
          }
          return out;
        }

        // ---- Deflate --------------------------------------------------------------------
        async function inflate(u8, limit) {
          // 【修正 0.185】limit (このブロックに要る大きさ) を超えて展開しない (圧縮爆弾対策)
          if (!(limit > 0)) limit = MAX_DECODE_BYTES;
          if (typeof DecompressionStream === 'undefined') {
            throw new Error('この環境では Deflate 圧縮の TIFF を展開できません。');
          }
          var tryOne = async function (fmt) {
            var ds = new DecompressionStream(fmt);
            var w = ds.writable.getWriter();
            w.write(u8).catch(function () {}); w.close().catch(function () {});
            var chunks = [], r = ds.readable.getReader(), len = 0;
            for (;;) {
              var s = await r.read();
              if (s.done) break;
              chunks.push(s.value); len += s.value.length;
              if (len >= limit) { try { await r.cancel(); } catch (e) {} break; }
            }
            len = Math.min(len, limit);
            var out = new Uint8Array(len), off = 0;
            for (var ci = 0; ci < chunks.length && off < len; ci++) {
              var c = chunks[ci], k = Math.min(c.length, len - off);
              out.set(k === c.length ? c : c.subarray(0, k), off); off += k;
            }
            return out;
          };
          try { return await tryOne('deflate'); } catch (e) { return await tryOne('deflate-raw'); }
        }

        // ---- FillOrder 2 (LSB first) のためのビット反転 -----------------------------------
        var REV = (function () {
          var t = new Uint8Array(256);
          for (var i = 0; i < 256; i++) {
            var v = i, r = 0;
            for (var b = 0; b < 8; b++) { r = (r << 1) | (v & 1); v >>= 1; }
            t[i] = r;
          }
          return t;
        })();
        // 各バイトのビット順を逆にする (0b10110000 → 0b00001101)。
        // TIFF の FillOrder=2 は「1 バイトの中で下位ビットから並ぶ」という
        // 珍しい格納順で、そのままでは符号表と噛み合わないため入れ替える。
        // REV は 256 通りを先に作っておいた対応表。
        function reverseBits(u8) {
          var o = new Uint8Array(u8.length);
          for (var i = 0; i < u8.length; i++) o[i] = REV[u8[i]];
          return o;
        }

        // ---- IFD 解析 --------------------------------------------------------------------
        var TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

        // budget: 1 つのファイルで読む値の数の残り (【追加 0.185】listPages が全 IFD で共有する)。
        // 0.184 は 1 項目あたり 10 万個までの上限しか無く、全項目が同じ場所を指す細工した
        // 100 KB ほどのファイルで、何十秒も止まり何 GB も使った。
        function readIfd(dv, off, le, budget) {
          budget = budget || { left: 8000000 };
          // 【バグ修正】count・エントリ・次IFDオフセットはすべてファイル由来の値で、
          // 壊れた/末尾を切り詰めたTIFFでは実際のバッファ長を超えうる。以前は
          // 数値型(ASCII以外)の読み取りだけ dv.byteLength と突き合わせていたが、
          // ASCII(type===2)の読み取りとエントリ自体の読み取りには無く、
          // DataView の getUint8/getUint16/getUint32 は範囲外だと例外を投げるため
          // 未捕捉の RangeError になりうる。他の箇所と同じく、範囲外なら
          // 静かに打ち切る方針に揃える。
          if (off + 2 > dv.byteLength) return { tags: {}, next: 0 };
          var count = dv.getUint16(off, le);
          var tags = {};
          for (var i = 0; i < count; i++) {
            var e = off + 2 + i * 12;
            if (e + 12 > dv.byteLength) break;
            // 【修正 0.209】項目の数も予算から引く (重なった IFD を何千もつないだファイルで、数十秒止まっていた)
            if (budget.left <= 0) break;
            budget.left--;
            var tag = dv.getUint16(e, le);
            var type = dv.getUint16(e + 2, le);
            var num = dv.getUint32(e + 4, le);
            var size = (TYPE_SIZE[type] || 1) * num;
            var p = (size > 4) ? dv.getUint32(e + 8, le) : (e + 8);
            var vals = [];
            if (type === 2) {
              var s = '';
              for (var k = 0; k < num && budget.left > 0; k++, budget.left--) {
                if (p + k >= dv.byteLength) break;
                var c = dv.getUint8(p + k);
                if (c === 0) break;
                s += String.fromCharCode(c);
              }
              vals = [s];
            } else {
              var limit = Math.max(0, Math.min(num, 100000, budget.left));
              budget.left -= limit;
              for (var j = 0; j < limit; j++) {
                var q = p + j * (TYPE_SIZE[type] || 1);
                if (q + (TYPE_SIZE[type] || 1) > dv.byteLength) break;
                switch (type) {
                  case 1: case 7: vals.push(dv.getUint8(q)); break;
                  case 3: vals.push(dv.getUint16(q, le)); break;
                  case 4: vals.push(dv.getUint32(q, le)); break;
                  case 5: vals.push(dv.getUint32(q, le) / (dv.getUint32(q + 4, le) || 1)); break;
                  case 6: vals.push(dv.getInt8(q)); break;
                  case 8: vals.push(dv.getInt16(q, le)); break;
                  case 9: vals.push(dv.getInt32(q, le)); break;
                  case 10: vals.push(dv.getInt32(q, le) / (dv.getInt32(q + 4, le) || 1)); break;
                  default: vals.push(dv.getUint8(q)); break;
                }
              }
            }
            tags[tag] = vals;
          }
          var nextOffPos = off + 2 + count * 12;
          var nextOff = (nextOffPos + 4 <= dv.byteLength) ? dv.getUint32(nextOffPos, le) : 0;
          return { tags: tags, next: nextOff };
        }

        // IFD タグの「最初の 1 個」を取り出す小さな補助。
        // TIFF のタグ値は常に配列 (要素数 1 のことが多い) だが、単一値として
        // 使いたい場所が多く、その都度書き下すと読みにくい。名前の t1 は
        // 「tag の 1 個目」の意。
        function t1(tags, tag, dflt) {
          var v = tags[tag];
          return (v && v.length) ? v[0] : dflt;
        }

        /** ページ(IFD)の一覧を返す。SubIFD(縮小版)は除外する。 */
        function listPages(buffer) {
          var dv = new DataView(buffer);
          if (dv.byteLength < 8) throw new Error('TIFFとして短すぎます。');
          var b0 = dv.getUint8(0), b1 = dv.getUint8(1);
          var le;
          if (b0 === 0x49 && b1 === 0x49) le = true;
          else if (b0 === 0x4D && b1 === 0x4D) le = false;
          else throw new Error('TIFFのバイト順マーク(II/MM)がありません。');
          var magic = dv.getUint16(2, le);
          if (magic === 43) throw new Error('BigTIFF形式には対応していません。');
          if (magic !== 42) throw new Error('TIFFのマジックナンバーが不正です。');

          var off = dv.getUint32(4, le);
          var pages = [], all = [], guard = 0;
          var seen = {};
          var budget = { left: 8000000 };
          while (off > 0 && off < dv.byteLength && guard++ < 4096 && !seen[off]) {
            seen[off] = true;
            var r = readIfd(dv, off, le, budget);
            var w = t1(r.tags, 256, 0), h = t1(r.tags, 257, 0);
            var sub = t1(r.tags, 254, 0);
            var page = { tags: r.tags, width: w, height: h, le: le };
            all.push(page);
            if (w > 0 && h > 0 && !(sub & 1)) pages.push(page);
            off = r.next;
          }
          return pages.length ? pages : all;
        }

        // ---- サンプル取り出し -------------------------------------------------------------
        function sampleReader(bytes, bps, le) {
          // bps に応じて i 番目のサンプルを 0..255 に正規化して返す関数を作る
          if (bps === 8) return function (i) { return bytes[i]; };
          // 16bit は上位バイトのみを採る。バイト順で位置が変わる。
          if (bps === 16) return le ? function (i) { return bytes[i * 2 + 1] | 0; }
                                    : function (i) { return bytes[i * 2] | 0; };
          if (bps === 1) return function (i) { return ((bytes[i >> 3] >> (7 - (i & 7))) & 1) * 255; };
          if (bps === 2) return function (i) { return (((bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 255 / 3) | 0; };
          if (bps === 4) return function (i) { return (((bytes[i >> 1] >> (4 - 4 * (i & 1))) & 15) * 255 / 15) | 0; };
          return function () { return 0; };
        }

        // TIFF の Predictor=2 (水平差分) を元に戻す。
        //
        // 圧縮率を上げるため、画素値をそのままではなく「左隣との差」で
        // 格納していることがある。復号後にここで左隣を足し戻さないと、
        // 右へ行くほど階調が崩れた画像になる。
        // predictor が 2 以外 (1 = 差分なし) なら何もしない。
        // spp は 1 画素あたりのサンプル数 (RGB なら 3)。同じ色成分どうしで
        // 差分を取るので、spp 個ぶん手前の値を足す。
        // 【修正 0.191】0.190 までは 8 ビットのときしか差分を戻しておらず、16 ビットの
        // 灰色や RGB (Deflate・LZW + Predictor 2) で、右へ行くほど値が崩れていた。
        // 16・32 ビットは 1 サンプルを複数バイトで持つので、ファイルのバイト順 (le) で
        // 値に組み立ててから足し、同じ順で書き戻す。桁あふれは切り捨てる (仕様どおり)。
        function applyPredictor(bytes, predictor, width, spp, bps, le) {
          if (predictor !== 2) return bytes;
          if (bps === 8) {
            for (var y = 0, rowLen = width * spp; y * rowLen < bytes.length; y++) {
              var base = y * rowLen;
              for (var x = spp; x < rowLen; x++) {
                if (base + x >= bytes.length) break;
                bytes[base + x] = (bytes[base + x] + bytes[base + x - spp]) & 0xff;
              }
            }
          } else if (bps === 16 || bps === 32) {
            var nb = bps / 8;
            var rowSamples = width * spp;
            var rowBytes = rowSamples * nb;
            var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            for (var y2 = 0; y2 * rowBytes < bytes.length; y2++) {
              var base2 = y2 * rowBytes;
              for (var x2 = spp; x2 < rowSamples; x2++) {
                var at = base2 + x2 * nb;
                if (at + nb > bytes.length) break;
                var prev = at - spp * nb;
                if (nb === 2) dv.setUint16(at, (dv.getUint16(at, le) + dv.getUint16(prev, le)) & 0xffff, le);
                else dv.setUint32(at, (dv.getUint32(at, le) + dv.getUint32(prev, le)) >>> 0, le);
              }
            }
          }
          return bytes;
        }

        // ---- 本体 -------------------------------------------------------------------------
        // 【追加 0.131】展開バッファの上限。細工された TIFF に数百MB〜数GBの確保を
        // 試みさせられるのを防ぐ。ページ全体(width×height×SamplesPerPixel)と
        // ブロック単位(タイル/ストリップ)の両方で同じ値を使う。
        // 現実の上限との関係: 画素数の上限は 120e6 なので、RGBA(4サンプル)の
        // 最大構成でも 480MB でこの値に収まる。
        var MAX_DECODE_BYTES = 500 * 1024 * 1024;
        /**
         * pageIndex ページ目を RGBA に展開する。
         * @returns {Promise<{width:number,height:number,rgba:Uint8Array,pageCount:number,pageIndex:number,info:object}>}
         */
        async function decode(buffer, pageIndex) {
          var pages = listPages(buffer);
          if (!pages.length) throw new Error('TIFFのページ(IFD)が見つかりません。');
          pageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex | 0));
          var pg = pages[pageIndex];
          var tags = pg.tags, le = pg.le;
          var width = pg.width, height = pg.height;
          if (!(width > 0 && height > 0)) throw new Error('画像サイズが不正です。');
          if (width * height > 120e6) throw new Error('画像が大きすぎます (' + width + '×' + height + ')。');

          var comp = t1(tags, 259, 1);
          var photometric = t1(tags, 262, comp === 4 || comp === 3 || comp === 2 ? 0 : 1);
          var spp = t1(tags, 277, 1);
          // 【バグ修正】SamplesPerPixel はタグ由来の値で上限が無いため、細工された
          // 値だと後段の width*height*spp のバッファ確保が肥大化する。現実の CAD
          // 成果物で使われる形式(グレースケール/RGB/RGBA/パレット程度)を大きく
          // 超えないよう上限を設ける。
          if (!(spp > 0 && spp <= 32)) throw new Error('SamplesPerPixelの値が不正です (' + spp + ')。');
          var bpsArr = tags[258] && tags[258].length ? tags[258] : [1];
          var bps = bpsArr[0];
          var planar = t1(tags, 284, 1);
          var predictor = t1(tags, 317, 1);
          var fillOrder = t1(tags, 266, 1);
          var t4opt = t1(tags, 292, 0);
          var t6opt = t1(tags, 293, 0);
          var palette = tags[320] || null;
          var extraSamples = tags[338] || [];

          var u8all = new Uint8Array(buffer);

          // --- JPEG (compression 7) は ImageBitmap に任せる -------------------------------
          // JPEG 圧縮 TIFF は「ストリップ(またはタイル)ごとに 1 つの JPEG ストリーム」に
          // なっているのが普通で、1 枚目だけ展開すると画像の一部しか取れない。
          // 各ブロックを個別に展開して合成する。
          if (comp === 7 || comp === 6) {
            var jOffs = tags[324] || tags[273] || [];
            var jCnts = tags[325] || tags[279] || [];
            if (!jOffs.length) throw new Error('JPEG圧縮TIFFのデータ位置が不明です。');
            var jTileW = t1(tags, 322, 0), jTileH = t1(tags, 323, 0);
            var jTiled = jTileW > 0 && jTileH > 0;
            var jRps = t1(tags, 278, height);
            if (!(jRps > 0)) jRps = height;
            var jBlockW = jTiled ? jTileW : width;
            var jBlockH = jTiled ? jTileH : jRps;
            var jAcross = jTiled ? Math.ceil(width / jTileW) : 1;
            var jTables = tags[347];
            var out = new Uint8Array(width * height * 4);
            for (var jb = 0; jb < jOffs.length; jb++) {
              var jso = jOffs[jb], jsc = (jCnts.length > jb) ? jCnts[jb] : (u8all.length - jso);
              if (jso >= u8all.length) continue;
              if (jso + jsc > u8all.length) jsc = u8all.length - jso;
              var strip = u8all.subarray(jso, jso + jsc);
              var jbuf;
              if (jTables && jTables.length > 2 && strip.length > 2 && strip[0] === 0xFF && strip[1] === 0xD8) {
                // JPEGTables は SOI…EOI。末尾 EOI を除いた部分を前置し、
                // ストリップ側は先頭 SOI を落として連結する。
                var head = new Uint8Array(jTables.slice(0, jTables.length - 2));
                jbuf = new Uint8Array(head.length + strip.length - 2);
                jbuf.set(head, 0);
                jbuf.set(strip.subarray(2), head.length);
              } else {
                jbuf = strip.slice();
              }
              var px = await blobToRgbaRaw(new Blob([jbuf], { type: 'image/jpeg' }));
              if (!px) continue;
              var bx0 = (jb % jAcross) * jBlockW;
              var by0 = ((jb / jAcross) | 0) * jBlockH;
              for (var yy = 0; yy < px.height; yy++) {
                var gy = by0 + yy;
                if (gy >= height) break;
                for (var xx = 0; xx < px.width; xx++) {
                  var gx = bx0 + xx;
                  if (gx >= width) break;
                  var si = (yy * px.width + xx) * 4, di = (gy * width + gx) * 4;
                  out[di] = px.data[si]; out[di + 1] = px.data[si + 1];
                  out[di + 2] = px.data[si + 2]; out[di + 3] = px.data[si + 3];
                }
              }
            }
            return { width: width, height: height, rgba: out, pageCount: pages.length, pageIndex: pageIndex, info: pageInfo(tags, comp, photometric, bps, spp) };
          }

          // --- ストリップ / タイル ---------------------------------------------------------
          var tileW = t1(tags, 322, 0), tileH = t1(tags, 323, 0);
          var isTiled = tileW > 0 && tileH > 0;
          var offsets, counts, blockW, blockH, blocksAcross, blocksDown;
          if (isTiled) {
            offsets = tags[324] || []; counts = tags[325] || [];
            blockW = tileW; blockH = tileH;
            blocksAcross = Math.ceil(width / tileW);
            blocksDown = Math.ceil(height / tileH);
          } else {
            offsets = tags[273] || []; counts = tags[279] || [];
            var rps = t1(tags, 278, height);
            if (!(rps > 0)) rps = height;
            blockW = width; blockH = rps;
            blocksAcross = 1;
            blocksDown = Math.ceil(height / rps);
          }
          if (!offsets.length) throw new Error('画像データの位置(StripOffsets/TileOffsets)がありません。');

          var planes = (planar === 2) ? spp : 1;
          var sppPerPlane = (planar === 2) ? 1 : spp;

          // 出力バッファ (サンプル値を 0..255 で保持)
          // 【バグ修正 0.131】0.119 で SamplesPerPixel の上限(32)と、下のブロック単位の
          // 上限は設けたが、この配列だけ「画素数 × サンプル数」の上限が無かった。
          // 画素数の上限は 120e6 なので、SamplesPerPixel を 32 と宣言されると
          // ここで 3.8GB の確保を試みることになる。実際には RangeError になって
          // ワーカーの try/catch に拾われるが、「確保を試みる前に弾く」という
          // 0.119 の方針からは漏れていた。ブロック側と同じ上限を使う。
          if (width * height * spp > MAX_DECODE_BYTES) {
            throw new Error('画像データが大きすぎます (' + width + '×' + height +
              ' × ' + spp + ' サンプル)。');
          }
          var samples = new Uint8Array(width * height * spp);

          var blockCount = blocksAcross * blocksDown;
          for (var pl = 0; pl < planes; pl++) {
            for (var bi = 0; bi < blockCount; bi++) {
              var idx = pl * blockCount + bi;
              if (idx >= offsets.length) break;
              var so = offsets[idx];
              var sc = (counts && counts.length > idx) ? counts[idx] : (u8all.length - so);
              if (so >= u8all.length) continue;
              if (so + sc > u8all.length) sc = u8all.length - so;
              var raw = u8all.subarray(so, so + sc);
              if (fillOrder === 2) raw = reverseBits(raw);

              var bx = bi % blocksAcross, by = (bi / blocksAcross) | 0;
              var bwPix = isTiled ? blockW : width;
              var bhPix = isTiled ? blockH : Math.min(blockH, height - by * blockH);
              if (bhPix <= 0) continue;
              var rowBytes = Math.ceil(bwPix * sppPerPlane * bps / 8);
              var expected = rowBytes * bhPix;
              // 【バグ修正】ストリップは高さを height に対してクランプしているが、
              // タイル(TileWidth/TileLength、タグ322/323)は仕様上クランプ対象では
              // なく、ページ全体の画素数チェック(120e6件)も素通りする。細工された
              // TileWidth/TileLength や BitsPerSample を入れると、ここで数百MB〜数GB
              // のバッファ確保を試みることになるため、展開前に上限を設ける。
              // 【変更 0.131】上限値を MAX_DECODE_BYTES に切り出した(ページ全体の
              // 確保にも同じ上限を使うため。2 か所の値がずれないようにする)。
              if (expected > MAX_DECODE_BYTES) throw new Error('画像データのブロックサイズが大きすぎます。');

              var data;
              if (comp === 1) data = raw;
              else if (comp === 32773) data = decodePackBits(raw, expected);
              else if (comp === 5) data = decodeLZW(raw, expected);
              else if (comp === 8 || comp === 32946) data = await inflate(raw, expected);
              else if (comp === 2 || comp === 3 || comp === 4) {
                // 【修正 0.185】CCITT は 1 画素 1 バイトで展開するので、画素数でも上限を見る
                if (bwPix * bhPix > MAX_DECODE_BYTES) throw new Error('画像データのブロックサイズが大きすぎます。');
                var mode = comp;
                var byteAlign = (comp === 2) ? true : ((comp === 3 ? (t4opt & 4) : (t6opt & 4)) !== 0);
                var bits = decodeCCITT(raw, bwPix, bhPix, mode, t4opt, byteAlign);
                // bits: 0=白 1=黒 → 1bpp のパック形式に戻さず直接展開する
                for (var yy = 0; yy < bhPix; yy++) {
                  var gy = by * blockH + yy;
                  if (gy >= height) break;
                  for (var xx = 0; xx < bwPix; xx++) {
                    var gx = bx * blockW + xx;
                    if (gx >= width) break;
                    // decodeCCITT は白ラン=0 / 黒ラン=1 のビットを返す。ここでは
                    // 「生のサンプル値」として格納し、白黒の向きは後段の
                    // PhotometricInterpretation (0=WhiteIsZero なら反転) に委ねる。
                    samples[(gy * width + gx) * spp] = bits[yy * bwPix + xx] ? 255 : 0;
                  }
                }
                continue;
              } else {
                throw new Error('未対応の圧縮方式です (Compression=' + comp + ')。');
              }

              // 【修正 0.191】無圧縮のときの data はファイルの中身そのもの (raw) なので、差分を戻すと
              // 元のバッファを書き換えてしまい、2 回目の表示で二重に足される。そのときは写しに戻す。
              if (predictor === 2 && data === raw) data = raw.slice();
              data = applyPredictor(data, predictor, bwPix, sppPerPlane, bps, le);
              var get = sampleReader(data, bps, le);
              var perRow = bwPix * sppPerPlane;
              for (var y2 = 0; y2 < bhPix; y2++) {
                var gy2 = by * blockH + y2;
                if (gy2 >= height) break;
                var rowStartSample = Math.floor(y2 * rowBytes * 8 / bps);
                for (var x2 = 0; x2 < bwPix; x2++) {
                  var gx2 = bx * blockW + x2;
                  if (gx2 >= width) break;
                  for (var c = 0; c < sppPerPlane; c++) {
                    var si = rowStartSample + x2 * sppPerPlane + c;
                    var dstC = (planar === 2) ? pl : c;
                    samples[(gy2 * width + gx2) * spp + dstC] = get(si);
                  }
                }
              }
            }
          }

          // --- RGBA へ ---------------------------------------------------------------------
          var rgbaOut = new Uint8Array(width * height * 4);
          var n = width * height;
          var invert = (photometric === 0);
          if (photometric === 3 && palette) {
            var entries = palette.length / 3;
            var maxIdx = (1 << bps) - 1;
            for (var i = 0; i < n; i++) {
              // パレット参照時、sampleReader が 0..255 に正規化しているので戻す
              var v = samples[i * spp];
              var pi = (bps >= 8) ? v : Math.round(v * maxIdx / 255);
              if (pi >= entries) pi = entries - 1;
              rgbaOut[i * 4] = palette[pi] >> 8;
              rgbaOut[i * 4 + 1] = palette[entries + pi] >> 8;
              rgbaOut[i * 4 + 2] = palette[2 * entries + pi] >> 8;
              rgbaOut[i * 4 + 3] = 255;
            }
          } else if (photometric === 5 && spp >= 4) {         // CMYK
            for (var i5 = 0; i5 < n; i5++) {
              var C = samples[i5 * spp], M = samples[i5 * spp + 1], Y = samples[i5 * spp + 2], K = samples[i5 * spp + 3];
              rgbaOut[i5 * 4] = 255 - Math.min(255, C + K);
              rgbaOut[i5 * 4 + 1] = 255 - Math.min(255, M + K);
              rgbaOut[i5 * 4 + 2] = 255 - Math.min(255, Y + K);
              rgbaOut[i5 * 4 + 3] = 255;
            }
          } else if (spp >= 3) {
            var hasAlpha = spp >= 4 && extraSamples.length > 0;
            for (var i3 = 0; i3 < n; i3++) {
              rgbaOut[i3 * 4] = samples[i3 * spp];
              rgbaOut[i3 * 4 + 1] = samples[i3 * spp + 1];
              rgbaOut[i3 * 4 + 2] = samples[i3 * spp + 2];
              rgbaOut[i3 * 4 + 3] = hasAlpha ? samples[i3 * spp + 3] : 255;
            }
          } else {
            for (var i1 = 0; i1 < n; i1++) {
              var g = samples[i1 * spp];
              if (invert) g = 255 - g;
              rgbaOut[i1 * 4] = g;
              rgbaOut[i1 * 4 + 1] = g;
              rgbaOut[i1 * 4 + 2] = g;
              rgbaOut[i1 * 4 + 3] = (spp >= 2 && extraSamples.length) ? samples[i1 * spp + 1] : 255;
            }
          }

          return {
            width: width, height: height, rgba: rgbaOut,
            pageCount: pages.length, pageIndex: pageIndex,
            info: pageInfo(tags, comp, photometric, bps, spp)
          };
        }

        // ステータスバーと属性パネルに出す「TIFF の諸元」を組み立てる。
        // 圧縮方式と測光解釈は数値のままでは伝わらないので日本語名にする。
        function pageInfo(tags, comp, photometric, bps, spp) {
          var COMP = {
            1: '無圧縮', 2: 'CCITT 1D (Modified Huffman)', 3: 'CCITT Group 3 (T.4)',
            4: 'CCITT Group 4 (T.6)', 5: 'LZW', 6: 'JPEG (旧方式)', 7: 'JPEG',
            8: 'Deflate', 32773: 'PackBits', 32946: 'Deflate'
          };
          var PHOTO = { 0: 'WhiteIsZero', 1: 'BlackIsZero', 2: 'RGB', 3: 'パレット', 4: 'マスク', 5: 'CMYK', 6: 'YCbCr' };
          return {
            compression: COMP[comp] || ('不明 (' + comp + ')'),
            photometric: PHOTO[photometric] || String(photometric),
            bitsPerSample: bps,
            samplesPerPixel: spp,
            xResolution: t1(tags, 282, null),
            yResolution: t1(tags, 283, null),
            resolutionUnit: ({ 1: '単位なし', 2: 'inch', 3: 'cm' })[t1(tags, 296, 2)] || null,
            software: t1(tags, 305, null),
            description: t1(tags, 270, null)
          };
        }

        // JPEG 圧縮された TIFF を、ブラウザのデコーダに任せて RGBA 画素へ展開する。
        // JPEG デコーダを自前で書くのは割に合わないので、Blob にして
        // createImageBitmap へ渡す。ここはワーカーの中で DOM の canvas が
        // 使えないため、OffscreenCanvas がある環境ではそれを使う。
        async function blobToRgbaRaw(blob) {
          if (typeof createImageBitmap === 'undefined') {
            throw new Error('この環境ではJPEG圧縮TIFFを展開できません。');
          }
          var bmp = await createImageBitmap(blob);
          try {
          var cx;
          if (typeof OffscreenCanvas !== 'undefined') {
            var cv = new OffscreenCanvas(bmp.width, bmp.height);
            cx = cv.getContext('2d');
          } else if (typeof document !== 'undefined') {
            var cv2 = document.createElement('canvas');
            cv2.width = bmp.width; cv2.height = bmp.height;
            cx = cv2.getContext('2d');
          } else {
            throw new Error('この環境ではJPEG圧縮TIFFを展開できません。');
          }
          cx.drawImage(bmp, 0, 0);
          var id = cx.getImageData(0, 0, bmp.width, bmp.height);
          return { width: id.width, height: id.height, data: new Uint8Array(id.data.buffer) };
          } finally {
            bmp.close();
            if (cv) { cv.width = 0; cv.height = 0; }
            if (cv2) { cv2.width = 0; cv2.height = 0; }
          }
        }

        root.TiffDecoder = {
          listPages: listPages,
          decode: decode,
          pageCount: function (buffer) { return listPages(buffer).length; },
          // テスト用に内部関数も公開する
          _internal: { decodeCCITT: decodeCCITT, decodeLZW: decodeLZW, decodePackBits: decodePackBits }
        };
      })(typeof self !== 'undefined' ? self : this);
