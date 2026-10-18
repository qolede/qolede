        // ---- OLE 複合文書 (Excel 97-2003 の .xls、Word 97-2003 の .doc の器) -------------------------------
        function readCfb(buffer) {
          const u8 = new Uint8Array(buffer);
          const dv = new DataView(buffer);
          const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
          for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした。');
          const secSize = 1 << dv.getUint16(30, true);
          const miniSize = 1 << dv.getUint16(32, true);
          const nFat = dv.getUint32(44, true);
          const dirStart = dv.getUint32(48, true);
          // 【修正 0.185】規格で 4096 に決まっている値。ファイルの値をそのまま使うと、とても大きな値のとき
          // 小さな流れの読み取りで何 GB も確保しようとした。
          const miniCutoff = 4096;
          const miniFatStart = dv.getUint32(60, true);
          let difatSec = dv.getUint32(68, true);
          const secOff = (s) => (s + 1) * secSize;
          // FAT の置き場所の一覧 (DIFAT)
          const fatSecs = [];
          // 【修正 0.185】FAT の数はファイルの大きさから決まる上限で抑え、DIFAT の輪 (自分を指す) も止める。
          // 0.184 は 1 KB の細工したファイルで 1 GB を超えるメモリーを使った。
          const nFatMax = Math.min(nFat, Math.ceil(u8.length / secSize) + 1);
          const difatSeen = new Set();
          for (let i = 0; i < 109 && fatSecs.length < nFatMax; i++) {
            const s = dv.getUint32(76 + i * 4, true);
            if (s >= 0xFFFFFFFA) break;
            fatSecs.push(s);
          }
          for (let guard = 0; difatSec < 0xFFFFFFFA && fatSecs.length < nFatMax && guard < 100000; guard++) {
            if (difatSeen.has(difatSec)) break;
            difatSeen.add(difatSec);
            const o = secOff(difatSec);
            if (o + secSize > u8.length) break;
            for (let i = 0; i < secSize / 4 - 1 && fatSecs.length < nFatMax; i++) fatSecs.push(dv.getUint32(o + i * 4, true));
            difatSec = dv.getUint32(o + secSize - 4, true);
          }
          const per = secSize / 4;
          const fat = new Uint32Array(fatSecs.length * per);
          fatSecs.forEach((s, i) => {
            const o = secOff(s);
            if (o + secSize <= u8.length) fat.set(new Uint32Array(buffer.slice(o, o + secSize)), i * per);
          });
          const chain = (start, table) => {
            const out = [];
            const seen = new Set();
            for (let s = start; s < 0xFFFFFFFA && s < table.length && !seen.has(s); s = table[s]) {
              seen.add(s);
              out.push(s);
            }
            return out;
          };
          const readBig = (start, size) => {
            let secs = chain(start, fat);
            // 【修正 0.185】ファイルの外を指す鎖はそこで打ち切る (中身の無い 0 を大量に確保しない)
            const outside = secs.findIndex(s => secOff(s) >= u8.length);
            if (outside >= 0) secs = secs.slice(0, outside);
            const out = new Uint8Array(size !== undefined ? Math.min(size, secs.length * secSize) : secs.length * secSize);
            let p = 0;
            for (const s of secs) {
              if (p >= out.length) break;
              const o = secOff(s);
              const n = Math.min(secSize, out.length - p, Math.max(0, u8.length - o));
              out.set(u8.subarray(o, o + n), p);
              p += secSize;
            }
            return out;
          };
          // ディレクトリ
          const dirBytes = readBig(dirStart);
          const ents = [];
          for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
            const ddv = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
            const nameLen = ddv.getUint16(64, true);
            let name = '';
            for (let i = 0; i + 2 < nameLen && i < 64; i += 2) name += String.fromCharCode(ddv.getUint16(i, true));
            ents.push({
              name, type: ddv.getUint8(66), left: ddv.getUint32(68, true), right: ddv.getUint32(72, true),
              child: ddv.getUint32(76, true), start: ddv.getUint32(116, true), size: ddv.getUint32(120, true)
            });
          }
          const root = ents[0];
          if (!root) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした (目次がありません)。');
          // ミニストリーム (小さな流れはここにまとめて入っている)
          let miniFat = null, miniStream = null;
          const ensureMini = () => {
            if (miniFat) return;
            const mf = readBig(miniFatStart);
            miniFat = new Uint32Array(mf.buffer, mf.byteOffset, Math.floor(mf.length / 4));
            miniStream = readBig(root.start, root.size);
          };
          const readStream = (e) => {
            if (e.size < miniCutoff) {
              ensureMini();
              const secs = chain(e.start, miniFat);
              const out = new Uint8Array(Math.min(e.size, secs.length * miniSize));   // 【修正 0.185】実際にある分だけ
              let p = 0;
              for (const s of secs) {
                if (p >= out.length) break;
                const o = s * miniSize;
                const n = Math.min(miniSize, out.length - p);
                out.set(miniStream.subarray(o, o + n), p);
                p += miniSize;
              }
              return out;
            }
            return readBig(e.start, e.size);
          };
          // 根の直下にある名前だけを集める (埋め込みオブジェクトの中の同名の流れと混ぜない)
          const top = new Map();
          const walk = (i, depth) => {
            if (i >= ents.length || i === 0xFFFFFFFF || depth > 64) return;
            const e = ents[i];
            if (!e || top.has(e.name.toLowerCase())) return;
            top.set(e.name.toLowerCase(), e);
            walk(e.left, depth + 1);
            walk(e.right, depth + 1);
          };
          walk(root.child, 0);
          // 【追加 0.252】ある置き場所の子 (左右の枝をたどる。輪や深すぎる枝は止める)
          const kidsOf = (start) => {
            const out = [], seen = new Set();
            const go = (i, depth) => {
              if (i >= ents.length || i === 0xFFFFFFFF || depth > 64 || seen.has(i)) return;
              seen.add(i);
              const e = ents[i];
              if (!e || !e.type) return;
              out.push(e);
              go(e.left, depth + 1);
              go(e.right, depth + 1);
            };
            go(start, 0);
            return out;
          };
          return {
            has: (n) => top.has(n.toLowerCase()),
            names: () => Array.from(top.values()).map(e => e.name),
            // 【追加 0.252】根の直下より下の流れ (例: sub('EmbedItems') で子の一覧、at('EmbedItems', 'Embedding 1', 'Contents') で中身)。
            // 置き場所 (storage) の子は、根の直下と同じく左右の枝をたどって集める
            sub(...names) {
              let list = kidsOf(root.child);
              for (const n of names) {
                const e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
                if (!e || e.type !== 1) return [];
                list = kidsOf(e.child);
              }
              return list.map(e => e.name);
            },
            at(...names) {
              let list = kidsOf(root.child), e = null;
              for (const n of names) {
                e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
                if (!e) return null;
                list = e.type === 1 ? kidsOf(e.child) : [];
              }
              return e && e.type === 2 ? readStream(e) : null;
            },
            stream(n) {
              const e = top.get(n.toLowerCase());
              return e && e.type === 2 ? readStream(e) : null;
            }
          };
        }

        // 文書の概要 (\x05SummaryInformation)。表題・作成者・日時など。
        function readSummaryInfo(bytes) {
          const out = {};
          if (!bytes || bytes.length < 48) return out;
          try {
            const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const off = dv.getUint32(44, true);
            const cnt = dv.getUint32(off + 4, true);
            let cp = 1252;
            const props = [];
            for (let i = 0; i < cnt && i < 64; i++) props.push([dv.getUint32(off + 8 + i * 8, true), dv.getUint32(off + 12 + i * 8, true)]);
            for (const [id, po] of props) if (id === 1) cp = dv.getUint16(off + po + 4, true);
            const dec = new TextDecoder(cp === 932 ? 'shift_jis' : (cp === 65001 ? 'utf-8' : 'windows-1252'));
            for (const [id, po] of props) {
              const p = off + po;
              const type = dv.getUint32(p, true);
              let v = null;
              if (type === 30) {          // 文字列
                const n = dv.getUint32(p + 4, true);
                v = dec.decode(bytes.subarray(p + 8, p + 8 + Math.max(0, n - 1))).replace(/\0+$/, '');
              } else if (type === 31) {   // UTF-16 文字列
                const n = dv.getUint32(p + 4, true);
                let s = '';
                for (let k = 0; k < n - 1; k++) s += String.fromCharCode(dv.getUint16(p + 8 + k * 2, true));
                v = s;
              } else if (type === 64) {   // 日時 (1601 年からの 100ns)
                const lo = dv.getUint32(p + 4, true), hi = dv.getUint32(p + 8, true);
                const ms = (hi * 4294967296 + lo) / 10000 - 11644473600000;
                if (ms > 0) v = new Date(ms);
              } else if (type === 3) v = dv.getInt32(p + 4, true);
              const key = { 2: 'title', 3: 'subject', 4: 'creator', 8: 'lastModifiedBy', 12: 'created', 13: 'modified', 14: 'pages', 18: 'application' }[id];
              if (key && v !== null && v !== '') out[key] = v;
            }
          } catch (e) {}
          return out;
        }
        // docProps/core.xml・app.xml (OOXML の概要)
        async function readOoxmlProps(z) {
          const out = {};
          try {
            const core = await z.xml('docProps/core.xml');
            if (core) {
              const g = (n) => { const e = all(core, n)[0]; return e ? e.textContent.trim() : ''; };
              if (g('title')) out.title = g('title');
              if (g('creator')) out.creator = g('creator');
              if (g('lastModifiedBy')) out.lastModifiedBy = g('lastModifiedBy');
              const c = Date.parse(g('created')), m = Date.parse(g('modified'));
              if (isFinite(c)) out.created = new Date(c);
              if (isFinite(m)) out.modified = new Date(m);
            }
            const app = await z.xml('docProps/app.xml');
            if (app) {
              const g = (n) => { const e = all(app, n)[0]; return e ? e.textContent.trim() : ''; };
              if (g('Application')) out.application = g('Application') + (g('AppVersion') ? ' ' + g('AppVersion') : '');
              if (g('Pages')) out.pages = Number(g('Pages'));
            }
          } catch (e) {}
          return out;
        }
