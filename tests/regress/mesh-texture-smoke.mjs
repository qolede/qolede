// 【追加 0.2062】3D メッシュの貼る画像 (テクスチャー) の煙試験: 組み立てた HTML で、
//   ・OBJ + .mtl の map_Kd (同じフォルダの PNG。赤と青の左右 2 色) を貼る (画面の左右で色が分かれる)
//   ・GLB の中の PNG (緑) を貼る
//   ・画像が見つからない OBJ は材質の色 (灰色) のまま描き、知らせが出る
// を確かめる。見本はこの中で作る (pngjs で PNG を作る)。
//   node tests/regress/mesh-texture-smoke.mjs <Qolede0NNN.html> [画面を撮るフォルダ]
// ブラウザは Edge。QD_BROWSER に実行ファイルを指すと、それを使う。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';

const html = process.argv[2], shots = process.argv[3];
const png = (w, h, f) => { const p = new PNG({ width: w, height: h }); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y), o = (y * w + x) * 4; p.data[o] = c[0]; p.data[o + 1] = c[1]; p.data[o + 2] = c[2]; p.data[o + 3] = 255; } return PNG.sync.write(p); };
const redBlue = png(64, 64, x => x < 32 ? [220, 30, 30] : [30, 30, 220]);
const green = png(8, 8, () => [30, 200, 30]);
// 【追加 0.2063】24 ビットの TGA (下から、BGR)。上半分が青、下半分が赤
const tga = (() => { const w = 16, h = 16, a = Buffer.alloc(18 + w * h * 3); a[2] = 2; a[12] = w; a[14] = h; a[16] = 24; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = 18 + (y * w + x) * 3, red = y < h / 2; a[o] = red ? 30 : 220; a[o + 1] = 30; a[o + 2] = red ? 220 : 30; } return a; })();
// 正方形 1 枚 (X-Y 面。OBJ は Y が上なので、上から見ると X-Z 面に立つ)
const obj = (mtl) => 'mtllib ' + mtl + '\nv 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl m\nf 1/1 2/2 3/3 4/4\n';
function glb() {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), uv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const parts = [Buffer.from(pos.buffer), Buffer.from(uv.buffer), Buffer.from(idx.buffer), green];
  const offs = []; let n = 0;
  for (const p of parts) { offs.push(n); n += (p.length + 3) & ~3; }
  const bin = Buffer.alloc(n); parts.forEach((p, i) => p.copy(bin, offs[i]));
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, buffers: [{ byteLength: n }],
    bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: offs[i], byteLength: p.length })),
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' }, { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' }],
    images: [{ bufferView: 3, mimeType: 'image/png' }], textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, doubleSided: true }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  }));
  const jl = (json.length + 3) & ~3, j = Buffer.alloc(jl, 0x20); json.copy(j);
  const out = Buffer.alloc(12 + 8 + jl + 8 + n);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(jl, 12); out.writeUInt32LE(0x4e4f534a, 16); j.copy(out, 20);
  out.writeUInt32LE(n, 20 + jl); out.writeUInt32LE(0x004e4942, 24 + jl); bin.copy(out, 28 + jl);
  return out;
}
const files = [
  ['wall.obj', Buffer.from(obj('wall.mtl'))], ['wall.mtl', Buffer.from('newmtl m\nKd 1 1 1\nmap_Kd tex/wall.png\n')], ['tex/wall.png', redBlue],
  ['lost.obj', Buffer.from(obj('lost.mtl'))], ['lost.mtl', Buffer.from('newmtl m\nKd 0.5 0.5 0.5\nmap_Kd nothing.png\n')],
  ['green.glb', glb()],
  ['tga.obj', Buffer.from(obj('tga.mtl'))], ['tga.mtl', Buffer.from('newmtl m\nKd 1 1 1\nmap_Kd TEX.TGA\n')], ['tex.tga', tga],
];
const data = files.map(f => f[1].toString('base64')), names = files.map(f => f[0]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const exe = process.env.QD_BROWSER || process.env.QD_CHROMIUM;
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : { channel: 'msedge' }), headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('console', m => { if (m.type() === 'error' && !/blob:/.test(m.text())) check('コンソールのエラー', false, m.text().slice(0, 200)); });
  await page.exposeFunction('__qdRead', i => data[i]);
  await page.addInitScript(names => {
    const file = async i => { const b = atob(await window.__qdRead(i)), u = new Uint8Array(b.length); for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k); return new File([u], names[i].split('/').pop(), { lastModified: 0 }); };
    const dir = (prefix, name) => ({ kind: 'directory', name, async *values() {
      const subs = new Set();
      for (let i = 0; i < names.length; i++) {
        if (!names[i].startsWith(prefix)) continue;
        const rest = names[i].slice(prefix.length);
        if (rest.includes('/')) { const d = rest.split('/')[0]; if (!subs.has(d)) { subs.add(d); yield dir(prefix + d + '/', d); } }
        else yield { kind: 'file', name: rest, getFile: () => file(i) };
      }
    } });
    window.showDirectoryPicker = async () => dir('', 'MESH');
  }, names);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async (n, wantNote) => {
    await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n);
    await page.waitForFunction(() => { const w = document.querySelector('#view-md .ifc-gl-info') || document.querySelector('#view-md .ifc-msg'); return w && /三角形|読み取れ|描けるもの/.test(w.textContent); }, null, { timeout: 60000 });
    await page.waitForFunction(re => new RegExp(re).test(document.getElementById('text-note')?.textContent || ''), wantNote.source, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const shot = await page.locator('#view-md canvas').first().screenshot();
    if (shots) fs.writeFileSync(path.join(shots, n.replace(/\W/g, '_') + '.png'), shot);
    const p = PNG.sync.read(shot);
    const cnt = { red: 0, blue: 0, green: 0, grey: 0 };
    for (let i = 0; i < p.data.length; i += 4) {
      const r = p.data[i], g = p.data[i + 1], b = p.data[i + 2];
      if (r > 120 && g < 70 && b < 70) cnt.red++;
      else if (b > 120 && r < 70 && g < 70) cnt.blue++;
      else if (g > 120 && r < 70 && b < 70) cnt.green++;
      else if (Math.abs(r - g) < 8 && Math.abs(g - b) < 8 && r > 40 && r < 160) cnt.grey++;
    }
    return { note: await page.locator('#text-note').innerText(), cnt };
  };
  const a = await open('wall.obj', /貼りました/);
  check('OBJ: 貼った知らせ', /貼る画像 \(テクスチャー\) 1 枚を貼りました/.test(a.note), a.note.slice(0, 200));
  check('OBJ: 赤と青の両方が見える', a.cnt.red > 2000 && a.cnt.blue > 2000, JSON.stringify(a.cnt));
  const b = await open('lost.obj', /見つからない/);
  check('OBJ: 画像が無い知らせ', /同じフォルダに見つからない.*nothing\.png/.test(b.note), b.note.slice(0, 200));
  check('OBJ: 画像が無ければ赤・青は出ない', b.cnt.red < 50 && b.cnt.blue < 50, JSON.stringify(b.cnt));
  const c = await open('green.glb', /貼りました/);
  check('GLB: 中の画像 (緑) を貼る', c.cnt.green > 2000, JSON.stringify(c.cnt));
  const d = await open('tga.obj', /貼りました/);
  check('OBJ: TGA (名前の大小違い) を貼る', d.cnt.red > 2000 && d.cnt.blue > 2000, JSON.stringify(d.cnt) + ' ' + d.note.slice(0, 200));
} finally {
  await browser.close();
}
if (errors.length) { console.log('失敗 ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
