// 【追加 0.11082】SOG (rust/kernels の gs_sog.rs) の復号を、仕様 (version 3) どおりの JS の素直な書き方と比べる。
// 4×4 の無劣化 WebP 5 枚 (means_l・means_u・quats・scales・sh0。乱数の画素) をその場の固定値で持ち、16 個のガウスの位置・色・不透明度・共分散を突き合わせる。
// 実物の .sog は環境変数 GS_SOG_SAMPLE に置いた時だけ開く (リポジトリには見本を入れない)。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { openKernels } from '../../src/common/wasm/kernels';

const WEBP: string[] = ["UklGRp4AAABXRUJQVlA4TJIAAAAvA8AAEH+gKJLUqAoFFAZ4YQDfKLj+uRMrUaMmkq2m/6H6Zr4KhOELA3jIocp0SiPbiVwuG59ACXRBATi6pQssJeDuURPJaiUEMfjAFBao8YAAejxA0qX7ZwJH26IaGhZq+5N+dvBTm7P+LqTL/ZASsRmDoPBP0mtG2babcQUQCUCMcMAhP1yw0RPdl4j+h/DQKw==", "UklGRpgAAABXRUJQVlA4TIsAAAAvA8AAEH+gNAAIydM0mQ1ks1ieIe6Lt4fayFaiAkjJr5xWaILq6MVMM2twjO9RE8lW0/5PMJDBFyZpcUGXy6xCTSRbTfUFpZKcfaAkWcIFHT1aoh2UEWzBZLMJ/OWfp7H5WFczv+xcAHyMP4Fr+Wu+MctgW5CK2UEgAZE9dhhjpxEu2GBJRP9jDG4VAA==", "UklGRnwAAABXRUJQVlA4TG8AAAAvA8AAAH+gJpKthjZn7CAA0fjIZab8YtTUttOcZK6aQnOEOHQwsdUxHpTEtmIp8AwlKENC8tCBALiv3zXzH7nFRAv2gVU4GBTET7EH+wzmTwNRDBf8U/bgri4xEAlAzDPEIXs0LxxwwJqI/gfjYxUA", "UklGRpgAAABXRUJQVlA4TIwAAAAvA8AAEH+gKJKkRsFlcvoiARNIQCY2eGNNaSRbzf+fHCStoF4DVJ864VsGwSYAgDS4f3TgoxOVyKeXwxLsURLbipWDMFTAfksg8QyKLISiwAZYFX/Uva3xO79biDUvQuj4hjra+JAkWYX56fPU14Nx3qi21/RzNAAIJCDKCPPcMcAsD+wwJqL/gc9hBQ==", "UklGRpwAAABXRUJQVlA4TI8AAAAvA8AAEH+gNJKt5sdKvvz9UgkOn8tAonCpETWRbDXdr76gryJiAr0MFRKgzmFGUW3t0D+YV7YKKCSiCAKIIMNMBEs1ta02sigbGzoQmBMR3UK2vubgIBA4RIzx/Pxq8/x7mus41dS69Qdeekr1S97v71DGyNKBw5nxWKDqIBKASE5p/vih++OaHRH9D9YaHgA="];
const PX: number[][][] = [[[168, 229, 184, 171], [238, 171, 20, 206], [245, 153, 204, 5], [37, 53, 213, 206], [192, 173, 6, 120], [63, 96, 236, 131], [118, 4, 87, 161], [124, 71, 42, 73], [237, 16, 194, 250], [10, 103, 206, 13], [143, 2, 38, 71], [133, 118, 36, 98], [196, 35, 57, 146], [50, 179, 145, 104], [206, 53, 141, 33], [181, 39, 151, 11]], [[180, 138, 66, 0], [165, 98, 123, 12], [144, 184, 24, 38], [129, 1, 202, 255], [85, 54, 228, 48], [127, 169, 1, 167], [109, 247, 16, 192], [78, 220, 8, 60], [189, 181, 64, 72], [8, 185, 88, 111], [191, 138, 99, 67], [48, 68, 100, 249], [67, 40, 127, 45], [33, 51, 206, 229], [217, 85, 53, 204], [120, 134, 31, 216]], [[14, 127, 160, 255], [208, 161, 116, 255], [83, 151, 198, 255], [173, 193, 54, 255], [126, 57, 118, 255], [107, 131, 59, 255], [52, 139, 181, 255], [63, 196, 144, 255], [138, 137, 135, 255], [15, 140, 59, 255], [252, 140, 76, 255], [51, 218, 125, 255], [151, 117, 140, 255], [189, 209, 48, 255], [71, 217, 216, 255], [124, 91, 112, 255]], [[45, 88, 184, 95], [72, 215, 222, 173], [36, 146, 75, 31], [190, 30, 190, 222], [190, 75, 79, 87], [255, 139, 49, 58], [133, 9, 97, 139], [135, 24, 60, 229], [52, 107, 73, 226], [194, 51, 72, 223], [74, 189, 116, 78], [92, 139, 189, 4], [184, 93, 52, 199], [243, 109, 30, 181], [205, 194, 94, 197], [89, 159, 78, 0]], [[109, 47, 177, 155], [250, 117, 220, 126], [15, 173, 204, 68], [116, 105, 201, 172], [148, 235, 105, 102], [187, 96, 8, 112], [18, 181, 41, 94], [239, 112, 47, 95], [226, 235, 130, 74], [192, 32, 100, 117], [233, 91, 57, 167], [6, 1, 3, 174], [74, 206, 104, 172], [130, 100, 39, 157], [176, 131, 240, 167], [138, 174, 209, 107]]];
const SH0 = 0.28209479177387814;
const MINS = [-2, -1, -3], MAXS = [2, 3, 1];
const CB0 = Array.from({ length: 256 }, (_, i) => -6 + i * 0.02);
const CB1 = Array.from({ length: 256 }, (_, i) => -1.5 + i * 0.012);

function put(k: ReturnType<typeof openKernels>, b: Uint8Array | Float32Array) {
  const u = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  const p = k.alloc8(Math.max(1, u.length)) >>> 0;
  new Uint8Array(k.memory.buffer, p, u.length).set(u);
  return p;
}
function f64(k: ReturnType<typeof openKernels>, n: number) { return Array.from(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n)); }
function covOf(q: number[], s: number[]) {
  let [w, x, y, z] = q; const l = Math.hypot(w, x, y, z); w /= l; x /= l; y /= l; z /= l;
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
  const s2 = s.map(v => v * v);
  const c = (a: number, b: number) => R[a][0] * R[b][0] * s2[0] + R[a][1] * R[b][1] * s2[1] + R[a][2] * R[b][2] * s2[2];
  return [c(0, 0), c(0, 1), c(0, 2), c(1, 1), c(1, 2), c(2, 2)];
}
function setup() {
  const k = openKernels();
  k.gs_sog_begin(16, put(k, new Float32Array([...MINS, ...MAXS])));
  expect(k.gs_sog_codebook(0, put(k, new Float32Array(CB0)), 256)).toBe(0);
  expect(k.gs_sog_codebook(1, put(k, new Float32Array(CB1)), 256)).toBe(0);
  return k;
}

describe('SOG の復号', () => {
  test('仕様どおりの位置・色・不透明度・共分散', () => {
    const k = setup();
    WEBP.forEach((b64, kind) => {
      const d = Uint8Array.from(Buffer.from(b64, 'base64'));
      expect(k.gs_sog_image(kind, put(k, d), d.length)).toBe(0);
      expect(f64(k, 2)).toEqual([4, 4]);
    });
    expect(k.gs_sog_build(1 << 30)).toBe(0);
    const n = k.gs_count(); expect(n).toBe(16);
    const o = new Float32Array(k.memory.buffer, k.gs_ptr() >>> 0, n * 16).slice();
    const unlog = (v: number) => Math.sign(v) * (Math.exp(Math.abs(v)) - 1);
    for (let i = 0; i < n; i++) {
      const [l, u, q, sc, c] = PX.map(p => p[i]);
      for (let a = 0; a < 3; a++) {
        const qv = (u[a] << 8) | l[a];
        expect(o[i * 16 + a]).toBeCloseTo(unlog(MINS[a] + (MAXS[a] - MINS[a]) * (qv / 65535)), 3);
        expect(o[i * 16 + 4 + a]).toBeCloseTo(Math.min(1, Math.max(0, 0.5 + CB1[c[a]] * SH0)), 5);
      }
      expect(o[i * 16 + 3]).toBeCloseTo(Math.min(1, (c[3] / 204) ** 2), 5);
      const p = [0, 1, 2].map(a => (q[a] - 128) / 127); const r = Math.hypot(p[0], p[1], p[2]); const th = (Math.PI / 2) * r;
      const kk = r > 0 ? Math.sin(th) / r : 0;
      const cov = covOf([Math.cos(th), p[0] * kk, p[1] * kk, p[2] * kk], [0, 1, 2].map(a => Math.exp(CB0[sc[a]])));
      cov.forEach((v, j) => expect(o[i * 16 + 7 + j]).toBeCloseTo(v, 4 + (v > 1 ? 0 : 3)));
    }
  });
  test('足りない・壊れた入力', () => {
    const k = setup();
    expect(k.gs_sog_build(1000)).toBe(1);
    const bad = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(k.gs_sog_image(0, put(k, bad), bad.length)).toBe(1);
    const d = Uint8Array.from(Buffer.from(WEBP[0], 'base64'));
    expect(k.gs_sog_image(9, put(k, d), d.length)).toBe(3);
    expect(k.gs_sog_codebook(0, put(k, new Float32Array(10)), 10)).toBe(1);
  });
  const real = process.env.GS_SOG_SAMPLE;
  test.skipIf(!real)('実物の .sog (GS_SOG_SAMPLE の中身は meta.json と WebP を展開した場所)', () => {
    const dir = real as string;
    const m = JSON.parse(fs.readFileSync(dir + '/meta.json', 'utf8'));
    const k = openKernels();
    k.gs_sog_begin(m.count, put(k, new Float32Array([...m.means.mins, ...m.means.maxs])));
    k.gs_sog_codebook(0, put(k, new Float32Array(m.scales.codebook)), 256);
    k.gs_sog_codebook(1, put(k, new Float32Array(m.sh0.codebook)), 256);
    ['means_l', 'means_u', 'quats', 'scales', 'sh0'].forEach((f, i) => {
      const d = new Uint8Array(fs.readFileSync(dir + '/' + f + '.webp'));
      expect(k.gs_sog_image(i, put(k, d), d.length)).toBe(0);
    });
    expect(k.gs_sog_build(1 << 30)).toBe(0);
    expect(k.gs_count()).toBe(m.count);
  });
});
