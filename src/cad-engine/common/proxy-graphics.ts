// 【追加 0.1086】代理図形 (proxy entity graphics) を図形のモデルに直す。DWG と DXF で共通。
// Civil 3D・Architecture などの独自の図形 (AECC_*・AEC_* など) は、その製品が無いソフトでも描けるように、描いた結果の線・円弧・文字を
// 「代理図形」として図形の共通の欄に持つ (DWG は共通の見出しの「graphic present」の後ろ、DXF は 92 の大きさと 310 の 16 進の行)。
// 0.1065 までは読み飛ばしていて、Civil 3D の図面で線形・測点・ラベルが丸ごと出なかった。
// 決まりは ODA の DWG 仕様書 5.4.1 の 29 章「PROXY ENTITY GRAPHICS」。仕様書に無い所 (全体の頭の 2 つの RL、各項目の大きさは
// 8 バイトの頭を含むこと、型 38 の Unicode の文字 2、真の色の詰め方) は LibreDWG 0.15 の dwg_proxy_graphics (GPL-3.0) と
// acad-ts の ProxyGeometryReader (MIT) と、AutoCAD の書いた見本 (MULTILEADER の代理図形) で確かめた。コードは写していない。
// 【変更 0.9481】項目の読み・変換の行列・円と円弧・面の組の辺・格子・文字の置き方は rust/kernels (proxy_gfx.rs) に移した。ここは部品が返す命令の並びから
// 図形を作る。型 33 (LWPOLYLINE のビットの並び) も部品で読む (DwgBitReader は使わない)。文字の解読 (TextDecoder) はここに残した。
// 0.9480 までの TypeScript は tests/unit/ref/proxy-graphics-ts.ts に凍結し、wasm-kernels-9481.test.ts が同じ図形になるかを比べる。
import { CAD_PROXY_GFX_DEPTH, CAD_PROXY_GFX_PRIMS, DWG_POLY_POINTS } from '../../common/limits';
import { withKernels } from '../../common/wasm/kernels';
import { clipProxyEntity } from './proxy-clip';
import { CadArc, CadCircle, CadColor, CadHatch, CadLine, CadPolyline, CadText, CadXline, EntityProperties, ParseWarn, Point2D } from './model';
import type { CadEntity } from './model';
import { FormatError } from '../../common/errors';

/* 項目の型 (仕様書 29 章の番号) */
export const ProxyGfxType = {
  EXTENTS: 1, CIRCLE: 2, CIRCLE3PT: 3, ARC: 4, ARC3PT: 5, POLYLINE: 6, POLYGON: 7, MESH: 8, SHELL: 9, TEXT: 10, TEXT2: 11,
  XLINE: 12, RAY: 13, COLOR: 14, LAYER: 16, LINETYPE: 18, MARKER: 19, FILL: 20, TRUECOLOR: 22, LNWEIGHT: 23, LTSCALE: 24,
  THICKNESS: 25, PLOTSTYLE: 26, PUSH_CLIP: 27, POP_CLIP: 28, PUSH_XFORM: 29, PUSH_XFORM2: 30, POP_XFORM: 31, POLYLINE_NORMAL: 32,
  LWPOLYLINE: 33, MATERIAL: 34, MAPPER: 35, UTEXT: 36, UNKNOWN37: 37, UTEXT2: 38,
} as const;

export interface ProxyGfxOptions {   // 代理図形の読み方の指定
  /* 型 10・11 (コードページの文字) を読む解読器。無ければ windows-1252 */
  decoder?: TextDecoder | null;
  /* 型 33 (LWPOLYLINE のビットの並び) を読むときの DWG の版の下 2 桁 (15 = R2000、24 = R2010 …)。DXF は $ACADVER から */
  ver?: number;
  /* 【追加 0.14321】画層の表の並び (型 16 の番号はこの何番目か。0 から) */
  layers?: string[];
}

/* 代理図形の頭 (全体の大きさ・項目の数) が正しいか。DXF の 92 の後ろの 310 が別の用途 (図形のデータ) のこともあるので先に見る */
export function looksLikeProxyGraphics(u: Uint8Array | null | undefined): boolean {
  if (!u || u.length < 8) return false;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const total = dv.getInt32(0, true), count = dv.getInt32(4, true);
  return total >= 8 && total <= u.length && count >= 0 && count <= (total - 8) / 8;
}

/* 【追加 0.9481】部品 (proxy_gfx.rs) が項目の途中で止まった理由 (0.9480 までの TypeScript の例外と同じ文) */
const REASONS: Record<number, () => Error> = {
  1: () => new RangeError('代理図形が途中で切れている'),
  2: () => new RangeError('点の数がおかしい'),
  3: () => new RangeError('SHELL の頂点の数がおかしい'),
  4: () => new RangeError('SHELL の面の数がおかしい'),
  5: () => new RangeError('MESH の大きさがおかしい'),
  6: () => new RangeError('変換の入れ子が深すぎる'),
  7: () => new RangeError('LWPOLYLINE の大きさがおかしい'),
  8: () => new TypeError("Cannot read properties of undefined (reading '0')"),   // 点の無い扇形・弦 (0.9480 までは ring[-1] を読んで止まった)
  9: () => new FormatError('DWG の記録が区画の終わりを越えています'),   // 型 33 (LWPOLYLINE) のビットが足りない (0.9480 までの DwgBitReader と同じ文)
  10: () => new RangeError('LWPOLYLINE の件数が大きすぎる'),
};

/*
 * 代理図形を図形にする。base は代理図形を持つ図形の属性 (画層・色・線種・線の太さ)。
 * 描ける項目が 1 つも無ければ null。壊れた項目から後ろは読まない (前までに作った図形は返す)
 */
export function proxyGraphicsEntities(u: Uint8Array, base: EntityProperties, opt: ProxyGfxOptions = {}): CadEntity[] | null {
  if (!looksLikeProxyGraphics(u)) return null;
  // 【変更 0.9481】項目は部品で読み、命令の並び (proxy_gfx.rs の頭の説明) を受け取る
  const f = withKernels((k, put) => {
    const d = put(u);
    k.proxy_gfx(d.ptr, d.len, CAD_PROXY_GFX_DEPTH, opt.ver || 15, DWG_POLY_POINTS);
    const r = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    k.f64_free();
    return r;
  });
  let dec: TextDecoder | null = null;
  const decoder = () => (dec ??= opt.decoder || new TextDecoder('windows-1252'));   // 文字を読む仕組み (初めて要るときに作る)
  const out: CadEntity[] = [];
  let color: CadColor | null = null, lwMm: number | null = null, ltName: string | null = null;
  let layer: string | null = null, ltScale: number | null = null;   // 【追加 0.14321】型 16・24
  const clips: Point2D[][] = [];   // 【追加 0.14321】型 27・28 の切り抜き (入れ子)。点の無いものは何も切らない
  const props = () => {   // 今の色・線種などを入れた属性を作る
    const p = new EntityProperties(base.handle, layer ?? base.layerName, color || base.color, ltName === null ? base.lineTypeName : ltName, lwMm === null ? base.lineWeightMm : lwMm);
    if (ltScale !== null) p.ltScale = ltScale;
    else if (base.ltScale) p.ltScale = base.ltScale;
    if (base.alpha !== undefined) p.alpha = base.alpha;   // 【追加 0.1182】
    return p;
  };
  const add = (e: CadEntity) => { if (out.length < CAD_PROXY_GFX_PRIMS) out.push(e); };
  const push = (e: CadEntity) => {   // 切り抜きの中なら切ってから足す
    const on = clips.filter(c => c.length >= 3);
    if (on.length) for (const x of clipProxyEntity(e, on)) add(x);
    else add(e);
  };   // 図形を足す (数の上限まで)
  const pts = (i: number, n: number) => { const a: Point2D[] = []; for (let j = 0; j < n; j++) a.push(new Point2D(f[i + 2 * j], f[i + 2 * j + 1])); return a; };   // 並びの i から n 個の点
  replay: for (let i = 0; i < f.length;) {
    switch (f[i]) {
      case 1: push(new CadLine(new Point2D(f[i + 1], f[i + 2]), new Point2D(f[i + 3], f[i + 4]), props())); i += 5; break;
      case 2: push(new CadCircle(new Point2D(f[i + 1], f[i + 2]), f[i + 3], props())); i += 4; break;
      case 3: push(new CadArc(new Point2D(f[i + 1], f[i + 2]), f[i + 3], f[i + 4], f[i + 5], props())); i += 6; break;
      case 4: { const n = f[i + 2]; push(new CadPolyline(pts(i + 3, n).map(p => new CadPolyline.Vertex(p, 0)), f[i + 1] === 1, props())); i += 3 + 2 * n; break; }
      case 5: { const n = f[i + 1]; push(new CadHatch([pts(i + 2, n)], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props())); i += 2 + 2 * n; break; }
      case 6: push(new CadXline(new Point2D(f[i + 1], f[i + 2]), new Point2D(f[i + 3], f[i + 4]), f[i + 5] === 1, props())); i += 6; break;
      case 7: {
        const [, kind, at, nb, declared, raw0, x, y, hh, rot, wf, flags, obl] = f.subarray(i, i + 13);
        i += 13;
        const b = u.subarray(at, at + nb);
        const s = kind === 0 ? decoder().decode(b) : new TextDecoder('utf-16le').decode(b);
        // 長さが書かれていれば (-1 でなければ) その文字数で切る。raw が 0 の文字は %% などを置き換えない
        const t = declared >= 0 && declared < s.length ? s.slice(0, declared) : s;
        if (!t) break;
        const e = new CadText(new Point2D(x, y), hh, t, rot, wf, '', 0, 0, null, !!(flags & 4), props());
        // 1 = 左右に裏返す (backwards)、2 = 上下に裏返す (upside down)。DXF の TEXT の 71 (2・4) と同じ形で持つ
        const mir = ((flags & 1) ? 2 : 0) | ((flags & 2) ? 4 : 0);
        if (mir) e.mirror = mir;
        const ob = obl * 180 / Math.PI;
        if (Number.isFinite(ob) && Math.abs(ob) > 1e-6 && Math.abs(ob) < 85) e.oblique = ob;
        if (raw0) e.literal = true;
        push(e);
        break;
      }
      case 15: {   // 型 33 (LWPOLYLINE) の膨らみつきの折れ線
        const n = f[i + 2], v: InstanceType<typeof CadPolyline.Vertex>[] = [];
        for (let j = 0; j < n; j++) v.push(new CadPolyline.Vertex(new Point2D(f[i + 3 + 3 * j], f[i + 4 + 3 * j]), f[i + 5 + 3 * j]));
        push(new CadPolyline(v, f[i + 1] === 1, props()));
        i += 3 + 3 * n;
        break;
      }
      case 9: {
        const kd = f[i + 1];
        color = kd === 0 ? null : kd === 1 ? CadColor.byIndex(f[i + 2]) : kd === 2 ? CadColor.byLayer() : new CadColor(CadColor.RGB, f[i + 2], f[i + 3], f[i + 4]);
        i += 5;
        break;
      }
      case 10: { const kd = f[i + 1]; lwMm = kd === 1 ? EntityProperties.LW_BY_LAYER : kd === 2 ? EntityProperties.LW_DEFAULT : kd === 3 ? f[i + 2] / 100 : null; i += 3; break; }
      case 11: ltName = f[i + 1] === 1 ? '' : null; i += 2; break;   // ByLayer。ほかの番号 (線種の表の何番目か) は図形の線種のまま
      case 8: layer = opt.layers?.[f[i + 1]] ?? null; i += 2; break;
      case 16: ltScale = f[i + 1]; i += 2; break;
      case 17: {
        const n = f[i + 2], poly = pts(i + 3, n);
        // 境界の線 (「境界を描く」が 1 のとき)。自分の境界では切らない
        if (f[i + 1] === 1 && n >= 3) push(new CadPolyline(poly.map(p => new CadPolyline.Vertex(p, 0)), true, props()));
        clips.push(poly);
        i += 3 + 2 * n;
        break;
      }
      case 18: clips.pop(); i += 1; break;
      case 12:
        i += 2;
        if (out.length >= CAD_PROXY_GFX_PRIMS) { ParseWarn.skip('代理図形', new Error('図形が ' + CAD_PROXY_GFX_PRIMS.toLocaleString('ja-JP') + ' 個を超えたので、残りは描きませんでした')); break replay; }
        break;
      case 13: ParseWarn.skip('代理図形 (型 ' + f[i + 1] + ')', (REASONS[f[i + 2]] || REASONS[1])()); i += 3; break;
      case 14: ParseWarn.skip('代理図形', new Error('項目の大きさがおかしい (' + f[i + 1] + ')')); break replay;
      default: throw new RangeError('代理図形の部品の結果が読めない (' + f[i] + ')');
    }
  }
  return out.length ? out : null;
}

/* DXF の群 (92 の大きさの後ろの 310 の 16 進の行) から代理図形のバイト列を取り出す。無ければ null */
export function proxyBytesFromDxf(codes: { code: number; value: string; bin?: Uint8Array }[]): Uint8Array | null {
  let i = codes.findIndex(c => c.code === 92);
  if (i < 0) return null;
  const n = parseInt(codes[i].value, 10);
  if (!(n >= 8 && n <= 0x7FFFFFFF)) return null;
  // 【追加 0.8311】バイナリ DXF の 310 はバイトのまま持つ (DxfBinCode)。16 進の文字を経ずにつなぐ (結果は下の文字の道と同じ)
  if (codes[i + 1]?.bin) {
    const bins: Uint8Array[] = [];
    let got = 0;
    for (let k = i + 1; k < codes.length && got < n; k++) {
      const b = codes[k].bin;
      if (codes[k].code !== 310 || !b) break;
      bins.push(b); got += b.length;
    }
    if (got < 8) return null;
    const u = new Uint8Array(Math.min(n, got));
    for (let o = 0, k = 0; o < u.length; k++) { const b = bins[k].subarray(0, u.length - o); u.set(b, o); o += b.length; }
    return looksLikeProxyGraphics(u) ? u : null;
  }
  const parts: string[] = [];
  let have = 0;
  for (i++; i < codes.length && have < n * 2; i++) {
    const c = codes[i];
    if (c.code !== 310) { if (parts.length) break; continue; }
    const h = c.value.trim();
    parts.push(h);
    have += h.length;
  }
  if (have < 16) return null;
  const hex = parts.join('').slice(0, n * 2);
  if (!/^[0-9A-Fa-f]*$/.test(hex)) return null;
  const u = new Uint8Array(hex.length >> 1);
  for (let k = 0; k < u.length; k++) u[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
  return looksLikeProxyGraphics(u) ? u : null;
}
