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
// 【変更 0.9811】見出しと記録の読み (署名・CSV の数・上限・記録の並び・角度・文字の番地と置き場・断る理由・飛ばした記録の知らせ) は
//   rust/kernels/src/jwk.rs に移した。ここは部品の結果から記録を作り、用紙の mm に直して図面にするだけ (JWC と共通の所)。
//   0.9810 までの TypeScript は tests/unit/ref/jwk-ts.ts に凍結した。
// =================================================================================================
import { UserError } from '../common/errors';
import { JWC_RECORDS, JWC_TEXT_BYTES, JWC_TEXT_POOL_BYTES } from '../common/limits';
import { kernelsTextExact, takeF64, withKernels } from '../common/kernels';
import { CadDocument, ParseWarn } from './model';
import { JwcReader } from './jwc';
import type { JwcHeader, JwcRecord, JwcShape } from './jwc';

const HEADER = 400;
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

/** 部品 (jwk.rs の jwk_read) で見出しと記録を読む。作りが合わなければ UserError。飛ばした記録は ParseWarn に数える (warn が false なら数えない) */
function readAll(u8: Uint8Array, warn = true): { h: JwkHeader; records: JwcRecord[] } {
  const r = withKernels((k, put) => {
    const d = put(u8);
    const s = k.jwk_read(d.ptr, d.len, JWC_RECORDS, JWC_TEXT_POOL_BYTES, JWC_TEXT_BYTES);
    const tx = kernelsTextExact(k);
    k.text_free();
    return { s, f: takeF64(k), tx };
  });
  const { f, tx } = r;
  if (r.s !== 0) throw new UserError(tx(f[0]!, f[1]!));
  const h: JwkHeader = {
    name: tx(f[13]!, f[14]!), note: tx(f[15]!, f[16]!), counts: { lines: f[0]!, arcs: f[1]!, points: f[2]!, texts: f[3]! }, poolLength: f[4]!, scale: f[5]!,
    linesAt: f[6]!, arcsAt: f[7]!, pointsAt: f[8]!, textsAt: f[9]!, poolAt: f[10]!, end: f[11]!, trailing: f[12]!,
  };
  const records: JwcRecord[] = [];
  const stroke = (a: number) => ({ style: f[a]!, color: f[a + 1]!, group: f[a + 2]!, layer: f[a + 3]!, flags: f[a + 4]! });
  for (let at = 17; at < f.length;) {
    const kind = f[at]!;
    if (kind === 0) { records.push({ kind: 'line', x1: f[at + 1]!, y1: f[at + 2]!, x2: f[at + 3]!, y2: f[at + 4]!, stroke: stroke(at + 5) }); at += 10; }
    else if (kind === 1) { records.push({ kind: 'arc', cx: f[at + 1]!, cy: f[at + 2]!, r: f[at + 3]!, flatness: f[at + 4]!, start: f[at + 5]!, end: f[at + 6]!, tilt: f[at + 7]!, full: f[at + 8] === 1, stroke: stroke(at + 9) }); at += 14; }
    else if (kind === 2) { records.push({ kind: 'point', x: f[at + 1]!, y: f[at + 2]!, layer: { group: f[at + 3]!, layer: f[at + 4]! }, color: f[at + 5]!, flags: f[at + 6]! }); at += 7; }
    else if (kind === 3) { records.push({ kind: 'text', x1: f[at + 1]!, y1: f[at + 2]!, x2: f[at + 3]!, y2: f[at + 4]!, layer: { group: f[at + 5]!, layer: f[at + 6]! }, preset: f[at + 7]!, content: tx(f[at + 8]!, f[at + 9]!), bytes: f[at + 10]! }); at += 11; }
    else { if (warn) ParseWarn.skip(tx(f[at + 1]!, f[at + 2]!), tx(f[at + 3]!, f[at + 4]!)); at += 5; }
  }
  return { h, records };
}

export const JwkReader = {
  /** 先頭が "jw_cad(c)sym" か */
  isJwk(u8: Uint8Array) {
    return withKernels((k, put) => { const d = put(u8.subarray(0, 16)); return k.jwk_is(d.ptr, d.len) === 1; });
  },
  // -------------------------------------------------------------------------------------------------
  /** 見出し (400 バイト) と記録の並び。作りが合わなければ UserError */
  readHeader(u8: Uint8Array): JwkHeader {
    return readAll(u8, false).h;
  },
  // -------------------------------------------------------------------------------------------------
  /** 記録 (座標はファイルの実寸のまま)。並びは 線・円弧・点・文字。壊れた記録は飛ばして ParseWarn に数える。h は同じ u8 の readHeader */
  readRecords(u8: Uint8Array, _h: JwkHeader): JwcRecord[] {
    return readAll(u8).records;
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
    const { h, records } = readAll(new Uint8Array(buffer));
    const shapes = JwkReader.normalize(h, records);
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
