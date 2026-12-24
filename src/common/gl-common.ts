// =================================================================================================
// 【追加 0.10814】WebGL2 の小物 (3D の IfcGl・Gl3d と 2D の図面の GPU の描き方 cad-gl が共に使う)。
//   ・compileGlProgram: シェーダを作ってつなぐ (失敗したら理由の文字で投げる)。0.10813 までは formats/landxml/landxml-gl
//   ・mat4Perspective・mat4Ortho・mat4LookAt・mat4MulF32: 列を先にした 4×4 (WebGL の並び)。0.10813 までは formats/landxml/landxml-gl
//   ・rgba: 色の文字を 0〜255 の 4 つに。0.10813 までは formats/cad/cad-gl
// 線の作り (3D の太い線 formats/ifc/gl-lines と 2D の図面のかけら) は、要る物が違うので分けたまま
// =================================================================================================
export type Vec3 = [number, number, number];   // 3 次元のベクトル
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];   // ベクトルの差
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];   // 外積
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };   // 長さを 1 にしたベクトル (長さ 0 はそのまま)
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];   // 内積

// WebGL のシェーダを作ってつなぐ (失敗したら理由の文字で投げる)
export const compileGlProgram = (gl: WebGL2RenderingContext, vs: string, fs: string) => {
  const sh = (type: number, src: string) => {   // シェーダーを 1 つ作って組み立てる
    const s = gl.createShader(type);
    if (!s) throw new Error('シェーダを作れません');
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'シェーダの誤り');
    return s;
  };
  const prog = gl.createProgram();
  if (!prog) throw new Error('プログラムを作れません');
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'リンクの誤り');
  return prog;
};

// 列を先にした 4×4 (WebGL の並び)
export const mat4Perspective = (fovy: number, aspect: number, n: number, f: number) => {
  const t = 1 / Math.tan(fovy / 2);
  return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
};
/** 【追加 0.10814】正射影 (縦の半分の幅 hh、横は aspect 倍。近い・遠いは目からの距離で、近いは負でもよい) */
export const mat4Ortho = (hh: number, aspect: number, n: number, f: number) => {
  const hw = hh * aspect;
  return new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
};
export const mat4LookAt = (eye: Vec3, c: Vec3, up: Vec3) => {   // eye から c を見る行列 (up が上)
  const f = norm(sub(c, eye)), s = norm(cross(f, up)), u = cross(s, f);
  return new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
};
export const mat4MulF32 = (a: Float32Array, b: Float32Array) => {   // 4×4 の行列の積 a・b (列優先)
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
};

/** 色の文字 (#rrggbb・rgba(…)・名前) を 0〜255 の 4 つに */
let parseCtx: CanvasRenderingContext2D | null = null;
export function rgba(s: string): [number, number, number, number] {   // CSS の色 (#rrggbb・#rgb・rgb()・rgba()) を [R, G, B, A] (0〜255) にする
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255, 255]; }
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 255]; }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 255 : Math.round(Math.max(0, Math.min(1, +m[4])) * 255)];
  if (!parseCtx && typeof document !== 'undefined') parseCtx = document.createElement('canvas').getContext('2d');
  if (parseCtx) { parseCtx.fillStyle = '#000'; parseCtx.fillStyle = s; const t = String(parseCtx.fillStyle); if (t !== s) return rgba(t); }
  return [0, 0, 0, 255];
}
