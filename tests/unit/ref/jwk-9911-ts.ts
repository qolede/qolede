// 【凍結 0.9942】0.9941 の src/cad-engine/jwk.ts (JWK の読みと用紙の mm に直す所。0.9942 から rust/kernels の jwc_doc.rs)。import の位置だけ直した
// =================================================================================================
// 【追加 0.4521】DOS 版 Jw_cad の図形 (部品) のファイル JWK (先頭 "jw_cad(c)sym") の読み取り。
//   公開の資料は無く、ezjww も JWK は読まない (docs/JWC_FORMAT.md に「JWK/JWS files … are not supported」)。
//   【追加 0.5764】ezjww 0.8.0 (2026-12-16) から JWK を読むようになり、Jw_cad 10.02.1 で登録した JWK と、それを Jw_cad が変換した JWS の
//   組 12 個 (jwk_samples) が付いた。この読み取りの図形は 12 個とも Jw_cad の JWS と同じ (tests/unit/jwk-5764.test.ts)。
//   作者の見本 (samples\jwk の 196 個と、その中の自己解凍の書庫 19 個から出した 671 個)、Jw_cad 9.10 に付く 4 個、
//   建築フォーラム (farchi) の形鋼・レールの図形 514 個、計 1,222 個のバイトを並べて確かめた作り:
//   ・先頭 40 バイトの署名 "jw_cad(c)sym" + "." × 27 + NUL (全部同じ)。
//   ・40〜71 図形の名前 (CP932、NUL まで)、72〜103 添え書き (縮尺の「1/30」など)、104〜198 空白、199 LF。
//   ・200〜 CSV (NUL まで、399 が LF): 線の数, 円・円弧の数, 点の数, 文字の数, ?, ?, ?, 文字列の置き場のバイト数, 縮尺の分母。
//     5〜7 番目 (例「31.045696,54.521667,0.270457」) は Jw_cad の図形の一覧の小さな図の置き方らしく、描くのには使わない。
//   ・400 から 線 22 バイト × n、円・円弧 32 バイト × n、点 12 バイト × n、文字 24 バイト × n、文字列の置き場。
//     記録の中は JWC (jwc.ts) と同じ (座標は単精度、線種・線色・グループ<<4|レイヤ・…・フラグ)。
//     並びは JWC (線・円弧・文字・文字列・点) と違い、点が文字の前 (点と文字の両方がある 61 個で、この並びだけが筋が通った)。
//   ・JWC にある 仮点・文字の大きさの表・レイヤグループの縮尺・レイヤ名・用紙は持たない。
//   ・座標は実寸 (mm。例「押入 建具準備」は 1800 × 600)。図形を置いた図面の縮尺で用紙に載る。ここでは CSV の縮尺の分母で割り、
//     JWC と同じ用紙の mm にする (線の太さ・線種の形・文字の大きさが用紙の mm なので、Jw_cad の画面と同じ見え方になる)。
//   ・文字の大きさは記録に無く、文字種 (1〜10) だけ。置いた図面の文字種の表で決まるので、Jw_cad の既定の表 (DOS 版の見本の JWC の
//     ほとんどが持つ表と同じ) で描く。文字の色も文字種の色。
//   ・ファイルの終わりに、数えた記録の後ろに余りのあるものが 28 個 (別の図形の切れ端・0 の線など、前に使ったメモリの残りらしい)。
//     Jw_cad は数のとおり読むはずなので、余りは描かない。
//   見本は配布の条件があるのでリポジトリに入れない (試験は作った小さなファイルと、手元の見本のフォルダー JWK_SAMPLES)。
// =================================================================================================
import { UserError } from '../../../src/common/errors';
import { JWC_RECORDS, JWC_TEXT_BYTES, JWC_TEXT_POOL_BYTES } from '../../../src/common/limits';
import { CadDocument, ParseWarn } from '../../../src/cad-engine/common/model';
import { JwcReader } from './jwc-9902-ts';
import type { JwcHeader, JwcRecord, JwcShape } from './jwc-9902-ts';
import { SJIS_WHATWG } from './sjis-whatwg';   // 【試験用】

const SIGNATURE = 'jw_cad(c)sym';
const HEADER = 400;
const sjis = SJIS_WHATWG;   // 【試験用】ブラウザと同じ字 (Node の TextDecoder は表に無い組・0x80 などが違う。部品の jsutil.rs は WHATWG)
/** Jw_cad の文字種 1〜10 の既定 (色, 幅, 高さ, 字間。0.1 mm)。0 は使わない (自由な大きさは基線から) */
const PRESETS: Array<[number, number, number, number]> = [
  [0, 0, 0, 0], [1, 20, 20, 0], [1, 25, 25, 0], [2, 30, 30, 5], [2, 40, 40, 5], [3, 50, 50, 5],
  [3, 60, 60, 5], [4, 70, 70, 10], [4, 80, 80, 10], [5, 90, 90, 10], [5, 100, 100, 10]
];

export interface JwkHeader {
  name: string;           // 図形の名前 (40〜71)
  note: string;           // 添え書き (72〜103)
  counts: { lines: number; arcs: number; points: number; texts: number };
  poolLength: number;
  scale: number;          // 縮尺の分母 (正でなければ 1)
  linesAt: number; arcsAt: number; pointsAt: number; textsAt: number; poolAt: number;
  end: number;            // 記録の終わり
  trailing: number;       // 終わりの後ろの余り (描かない)
}

// bad は対応していない作りのときの知らせ。cstr はバイト a〜b の 0 で終わる Shift_JIS の字
const bad = (at: number, why: string) => new UserError('対応していない作りの JWK です (' + at + ' バイト目: ' + why + ')');
const cstr = (u8: Uint8Array, a: number, b: number) => { const s = u8.subarray(a, b); const z = s.indexOf(0); return sjis.decode(z < 0 ? s : s.subarray(0, z)).trim(); };

export const JwkReader = {
  /** 先頭が "jw_cad(c)sym" か */
  isJwk(u8: Uint8Array) {
    if (u8.length < SIGNATURE.length) return false;
    for (let i = 0; i < SIGNATURE.length; i++) if (u8[i] !== SIGNATURE.charCodeAt(i)) return false;
    return true;
  },
  // -------------------------------------------------------------------------------------------------
  /** 見出し (400 バイト) と記録の並び。作りが合わなければ UserError */
  readHeader(u8: Uint8Array): JwkHeader {
    if (!JwkReader.isJwk(u8)) throw new UserError('DOS 版 Jw_cad の図形 (JWK) として見分けられませんでした (先頭が "jw_cad(c)sym" ではありません)。');
    if (u8.length < HEADER) throw bad(u8.length, '見出し (400 バイト) の途中で終わっている');
    if (u8[199] !== 0x0A || u8[399] !== 0x0A) throw bad(u8[199] !== 0x0A ? 199 : 399, '見出しの区切りの改行が無い');
    let csvEnd = u8.indexOf(0, 200);
    if (csvEnd < 0 || csvEnd > 399) csvEnd = 399;
    const csv = String.fromCharCode(...u8.subarray(200, csvEnd)).trim();
    if (!/^[-+0-9.,eE ]*$/.test(csv)) throw bad(200, '図形の数の欄が数字でない');
    const f = csv.split(',').map(s => s.trim());
    if (f.length < 9) throw bad(200, '図形の数の欄が 9 個に足りない');
    const int = (i: number) => {
      const v = Number(f[i]);
      if (!Number.isInteger(v) || v < 0) throw bad(200, (i + 1) + ' 番目の数が 0 以上の整数でない');
      return v;
    };
    const counts = { lines: int(0), arcs: int(1), points: int(2), texts: int(3) };
    const poolLength = int(7);
    if (counts.lines + counts.arcs + counts.points + counts.texts > JWC_RECORDS) throw bad(200, '図形の数が多すぎる');
    if (poolLength > JWC_TEXT_POOL_BYTES) throw bad(200, '文字列の置き場が大きすぎる');
    const sc = Number(f[8]);
    const scale = sc > 0 && Number.isFinite(sc) ? sc : 1;
    const linesAt = HEADER, arcsAt = linesAt + counts.lines * 22, pointsAt = arcsAt + counts.arcs * 32;
    const textsAt = pointsAt + counts.points * 12, poolAt = textsAt + counts.texts * 24, end = poolAt + poolLength;
    if (u8.length < end) throw bad(u8.length, 'ファイルが図形の数より短い (途中で切れている)');
    return { name: cstr(u8, 40, 72), note: cstr(u8, 72, 104), counts, poolLength, scale, linesAt, arcsAt, pointsAt, textsAt, poolAt, end, trailing: u8.length - end };
  },
  // -------------------------------------------------------------------------------------------------
  /** 記録 (座標はファイルの実寸のまま)。並びは 線・円弧・点・文字。壊れた記録は飛ばして ParseWarn に数える */
  readRecords(u8: Uint8Array, h: JwkHeader): JwcRecord[] {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const f32 = (at: number) => dv.getFloat32(at, true);
    const out: JwcRecord[] = [];
    const stroke = (at: number) => ({ style: u8[at], color: u8[at + 1], group: u8[at + 2] >> 4, layer: u8[at + 2] & 15, flags: dv.getUint16(at + 4, true) });
    const fin = (...v: number[]) => v.every(Number.isFinite);
    for (let i = 0; i < h.counts.lines; i++) {
      const at = h.linesAt + i * 22;
      const x1 = f32(at), y1 = f32(at + 4), x2 = f32(at + 8), y2 = f32(at + 12);
      if (!fin(x1, y1, x2, y2)) { ParseWarn.skip('JWK の線 (' + at + ' バイト目)', '座標が数でない'); continue; }
      out.push({ kind: 'line', x1, y1, x2, y2, stroke: stroke(at + 16) });
    }
    const angle = (at: number) => dv.getInt32(at, true) / 65536;
    const wrap = (v: number) => { const w = ((v % 360) + 360) % 360; return w >= 360 ? 0 : w; };
    for (let i = 0; i < h.counts.arcs; i++) {
      const at = h.arcsAt + i * 32;
      const cx = f32(at), cy = f32(at + 4), r = f32(at + 8), fl = dv.getUint16(at + 12, true);
      if (!fin(cx, cy, r) || !(r > 0) || fl === 0) { ParseWarn.skip('JWK の円弧 (' + at + ' バイト目)', !fin(cx, cy, r) ? '座標が数でない' : r > 0 ? '扁平率が 0' : '半径が正でない'); continue; }
      // 角度は JWC と同じ (1/65536 度)。始まりと終わりの差が 360° なら全周、終わり 0 は 360° (始まり 283.5° 終わり 0 の円弧がある)
      const s0 = angle(at + 14), e0 = angle(at + 18), t0 = angle(at + 22);
      const closed = Math.abs(Math.abs(e0 - s0) - 360) <= 2 / 65536;
      const start = wrap(s0), end = closed ? start : wrap(e0);
      out.push({ kind: 'arc', cx, cy, r, flatness: fl / 10000, start, end, tilt: wrap(t0), full: start === end, stroke: stroke(at + 26) });
    }
    for (let i = 0; i < h.counts.points; i++) {
      const at = h.pointsAt + i * 12;
      const x = f32(at), y = f32(at + 4);
      if (!fin(x, y)) { ParseWarn.skip('JWK の点 (' + at + ' バイト目)', '座標が数でない'); continue; }
      out.push({ kind: 'point', x, y, layer: { group: u8[at + 8] >> 4, layer: u8[at + 8] & 15 }, color: u8[at + 9], flags: dv.getUint16(at + 10, true) });
    }
    // 文字の番地は DOS の far ポインタ (例 4000:0009)。1 つ目の文字が置き場の先頭なので、1 つ目の番地を引いた値が置き場の中の位置。
    //   番地が合わないときは、置き場の頭から NUL で区切って順に読む
    const refs: number[] = [];
    for (let i = 0; i < h.counts.texts; i++) refs.push(dv.getUint32(h.textsAt + i * 24 + 16, true));
    const base = refs.length ? refs[0] : 0;
    let seq = 0;
    for (let i = 0; i < h.counts.texts; i++) {
      const at = h.textsAt + i * 24;
      const x1 = f32(at), y1 = f32(at + 4), x2 = f32(at + 8), y2 = f32(at + 12);
      let rel = (refs[i] - base) >>> 0;
      if (rel >= h.poolLength) rel = seq;
      const sAt = h.poolAt + rel, lim = Math.min(h.poolAt + h.poolLength, sAt + JWC_TEXT_BYTES + 1);
      let n = u8.subarray(sAt, lim).indexOf(0);
      if (n < 0) n = Math.max(0, lim - sAt);
      seq = rel + n + 1;
      if (!fin(x1, y1, x2, y2)) { ParseWarn.skip('JWK の文字 (' + at + ' バイト目)', '座標が数でない'); continue; }
      const lay = u8[at + 21];
      out.push({ kind: 'text', x1, y1, x2, y2, layer: { group: lay >> 4, layer: lay & 15 }, preset: u8[at + 20], content: sjis.decode(u8.subarray(sAt, sAt + n)), bytes: n });
    }
    return out;
  },
  // -------------------------------------------------------------------------------------------------
  /** 用紙の mm にする (実寸を縮尺の分母で割る。原点は図形の基準点のまま) */
  normalize(h: JwkHeader, records: JwcRecord[]): JwcShape[] {
    const k = 1 / h.scale;
    const px = (x: number) => x * k, py = (y: number) => y * k;
    const out: JwcShape[] = [];
    for (const r of records) {
      if (r.kind === 'line') {
        out.push({ kind: 'line', group: r.stroke.group, layer: r.stroke.layer, color: r.stroke.color, style: JwcReader.style(r.stroke.style), x1: px(r.x1), y1: py(r.y1), x2: px(r.x2), y2: py(r.y2) });
      } else if (r.kind === 'arc') {
        out.push(JwcReader.arcShape(r, px, py, k));
      } else if (r.kind === 'point') {
        out.push({ kind: 'point', group: r.layer.group, layer: r.layer.layer, color: r.color, style: 1, x: px(r.x), y: py(r.y) });
      } else if (r.kind === 'text') {
        if (r.bytes === 0) continue;
        const x1 = px(r.x1), y1 = py(r.y1), x2 = px(r.x2), y2 = py(r.y2);
        const p = PRESETS[r.preset] || PRESETS[0];
        let sizeX: number, sizeY: number, spacing: number;
        if (p[1] > 0 && p[2] > 0) { sizeX = p[1] / 10; sizeY = p[2] / 10; spacing = p[3] / 10; }
        else { sizeX = sizeY = 2 * Math.hypot(x2 - x1, y2 - y1) / r.bytes || 2; spacing = 0; }   // 知らない文字種: 基線の長さから (JWC の自由な大きさと同じ)
        out.push({ kind: 'text', group: r.layer.group, layer: r.layer.layer, color: p[0] || 1, style: 1, x1, y1, x2, y2, sizeX, sizeY, spacing, angle: Math.atan2(r.y2 - r.y1, r.x2 - r.x1) * 180 / Math.PI, content: r.content });
      }
    }
    return out;
  },
  // -------------------------------------------------------------------------------------------------
  /** JWK を図面にする (用紙に並べず、図形の基準点を原点に。グループの縮尺は CSV の縮尺) */
  async parse(buffer: ArrayBuffer, _fileName: string | null = null): Promise<CadDocument> {
    const u8 = new Uint8Array(buffer);
    const h = JwkReader.readHeader(u8);
    const shapes = JwkReader.normalize(h, JwkReader.readRecords(u8, h));
    // JWC の図面にする所 (レイヤ・線色・線種・文字の組み方) をそのまま使う。見出しは JWK に無いものを既定にする
    const visible = { editable: true, visible: true, protected: false };
    const jh: JwcHeader = {
      profile: 'jwk_sym_v1', headerSize: HEADER,
      counts: { lines: h.counts.lines, arcs: h.counts.arcs, texts: h.counts.texts, points: h.counts.points, temps: 0 },
      paper: -1, extent: 0, writeGroup: 0, writeLayer: 0,
      groups: Array.from({ length: 16 }, () => ({ state: visible, scale: h.scale, writeLayer: 0, name: '', layers: Array.from({ length: 16 }, () => ({ state: visible, name: '' })) })),
      presets: PRESETS.map(([color, width, height, spacing]) => ({ color, width, height, spacing })), temps: [],
      linesAt: h.linesAt, arcsAt: h.arcsAt, textsAt: h.textsAt, poolAt: h.poolAt, poolLength: h.poolLength, pointsAt: h.pointsAt, namesAt: h.end, referenceBase: 0
    };
    const doc = JwcReader.toDocument(jh, shapes);
    const v = doc.header().variables;
    delete v.$PAPERSIZE;
    if (h.name) v.$JWKNAME = h.name;
    if (h.note) v.$JWKNOTE = h.note;
    v.$JWKSCALE = String(h.scale);
    if (h.trailing > 0) v.$JWKTRAILING = String(h.trailing);
    return doc;
  }
};
