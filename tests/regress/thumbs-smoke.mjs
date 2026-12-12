// 【追加 0.2241】縮小画像の無かった形式の縮小画像の煙試験: 3D の形 (STEP・IGES・BREP・STL・OBJ・GLB)・点群 (LAS・XYZ)・音声 (WAV)・
// 書庫 (ZIP・tar)・dbf・地図の図形 (GeoJSON・KML)・グリッド (.asc) を、その場で作ったファイル (STEP などは occt-import-js の試験のファイル) で
// 一覧に出し、どのタイルにも縮小画像が描かれる (アイコンのままでない) ことと、読めないもの (壊れた MP3・壊れた STL) はアイコンになることを確かめる。
//   node tests/regress/thumbs-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ] [実物のフォルダ]
//   実物のフォルダを渡すと、作った見本の代わりにその中のファイル (下のフォルダは見ない) を並べ、どれもアイコンのままでないかを見る
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3], real = process.argv[4];
if (shots) fs.mkdirSync(shots, { recursive: true });
const T = 'node_modules/@sunbox/occt-import-js/test/testfiles/';
const rd = f => fs.readFileSync(T + f);

function wav(sec) {
  const rate = 8000, n = Math.round(sec * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 3 * i / rate) * Math.sin(2 * Math.PI * 220 * i / rate) * 20000), 44 + i * 2);
  return b;
}
function las(n) {
  const H = 227, R = 26, b = Buffer.alloc(H + n * R);
  b.write('LASF', 0); b[24] = 1; b[25] = 2; b.writeUInt16LE(H, 94); b.writeUInt32LE(H, 96); b.writeUInt32LE(0, 100); b[104] = 2; b.writeUInt16LE(R, 105); b.writeUInt32LE(n, 107);
  for (let i = 0; i < 3; i++) { b.writeDoubleLE(0.01, 131 + i * 8); b.writeDoubleLE(0, 155 + i * 8); }
  b.writeDoubleLE(100, 179); b.writeDoubleLE(0, 187); b.writeDoubleLE(100, 195); b.writeDoubleLE(0, 203); b.writeDoubleLE(20, 211); b.writeDoubleLE(0, 219);
  for (let i = 0; i < n; i++) {
    const x = (i * 7919 % 10007) / 100.07, y = (i * 104729 % 10009) / 100.09, z = 10 + 8 * Math.sin(x / 15) * Math.cos(y / 12);
    const o = H + i * R;
    b.writeInt32LE(Math.round(x * 100), o); b.writeInt32LE(Math.round(y * 100), o + 4); b.writeInt32LE(Math.round(z * 100), o + 8);
    b.writeUInt16LE(Math.round(z * 3000), o + 20); b.writeUInt16LE(Math.round(x * 600), o + 22); b.writeUInt16LE(Math.round(y * 600), o + 24);
  }
  return b;
}
function zip(files) {
  const loc = [], cen = [];
  let off = 0;
  for (const [name, data] of files) {
    const nb = Buffer.from(name), crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, nb, data); cen.push(c, nb);
    off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(cen), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, e]);
}
function tar(files) {
  const parts = [];
  for (const [name, data] of files) {
    const h = Buffer.alloc(512);
    h.write(name, 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257);
    let sum = 0; for (const x of h) sum += x; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(h, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
function dbf(rows) {
  const fields = [['NAME', 'C', 12], ['KIND', 'C', 8], ['VAL', 'N', 8]];
  const hl = 32 + 32 * fields.length + 1, rl = 1 + fields.reduce((a, f) => a + f[2], 0);
  const b = Buffer.alloc(hl + rl * rows.length + 1, 0x20);
  b.fill(0, 0, hl); b[0] = 3; b[1] = 126; b[2] = 12; b[3] = 1; b.writeUInt32LE(rows.length, 4); b.writeUInt16LE(hl, 8); b.writeUInt16LE(rl, 10);
  fields.forEach((f, i) => { const p = 32 + i * 32; b.write(f[0], p); b.write(f[1], p + 11); b[p + 16] = f[2]; });
  b[hl - 1] = 0x0D;
  rows.forEach((r, i) => { let p = hl + i * rl; b[p++] = 0x20; fields.forEach((f, j) => { const v = String(r[j]); b.write(f[1] === 'N' ? v.padStart(f[2]) : v.padEnd(f[2]).slice(0, f[2]), p); p += f[2]; }); });
  b[b.length - 1] = 0x1A;
  return b;
}
function obj() {
  let s = ''; const N = 40, M = 16;
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const u = i / N * 2 * Math.PI, v = j / M * 2 * Math.PI; s += `v ${(3 + Math.cos(v)) * Math.cos(u)} ${Math.sin(v)} ${(3 + Math.cos(v)) * Math.sin(u)}\n`; }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * M + j + 1, b = ((i + 1) % N) * M + j + 1, c = ((i + 1) % N) * M + (j + 1) % M + 1, d = i * M + (j + 1) % M + 1; s += `f ${a} ${b} ${c}\nf ${a} ${c} ${d}\n`; }
  return Buffer.from(s);
}
function stl() {
  const q = (a, b, c, d) => [[a, b, c], [a, c, d]];
  const tris = [];
  const box = (x0, y0, z0, x1, y1, z1) => {
    const v = (x, y, z) => [x ? x1 : x0, y ? y1 : y0, z ? z1 : z0];
    tris.push(...q(v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)), ...q(v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)), ...q(v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)),
      ...q(v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)), ...q(v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)), ...q(v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)));
  };
  box(0, 0, 0, 4, 4, 1); box(1, 1, 1, 3, 3, 4);
  return Buffer.from('solid s\n' + tris.map(t => 'facet normal 0 0 0\nouter loop\n' + t.map(p => 'vertex ' + p.join(' ')).join('\n') + '\nendloop\nendfacet').join('\n') + '\nendsolid s\n');
}
const asc = () => {
  let s = 'ncols 80\nnrows 60\nxllcorner 0\nyllcorner 0\ncellsize 5\nNODATA_value -9999\n';
  for (let r = 0; r < 60; r++) { const row = []; for (let c = 0; c < 80; c++) row.push((50 + 30 * Math.sin(c / 9) * Math.cos(r / 7) + r * 0.5).toFixed(2)); s += row.join(' ') + '\n'; }
  return Buffer.from(s);
};
const geojson = Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [
  { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[139.0, 37.9], [139.05, 37.9], [139.06, 37.95], [139.0, 37.96], [139.0, 37.9]]] } },
  { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[138.99, 37.89], [139.03, 37.93], [139.07, 37.92]] } },
  { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [139.02, 37.94] } }] }));
const kml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><LineString><coordinates>139.0,37.9 139.1,37.95 139.2,37.9</coordinates></LineString></Placemark><Placemark><Point><coordinates>139.1,37.92</coordinates></Point></Placemark></Document></kml>');
const xyz = () => { let s = ''; for (let i = 0; i < 3000; i++) { const x = i % 60, y = Math.floor(i / 60); s += `${x} ${y} ${(Math.sin(x / 8) + Math.cos(y / 6)) * 5}\n`; } return Buffer.from(s); };

const files = real ? fs.readdirSync(real).filter(n => fs.statSync(path.join(real, n)).isFile()).map(n => [n, fs.readFileSync(path.join(real, n))]) : [
  ['01-cube.stp', rd('cube-10x10mm/Cube 10x10.stp')],
  ['02-as1.stp', rd('cax-if/as1_pe_203.stp')],
  ['03-cube.igs', rd('cube-10x10mm/Cube 10x10.igs')],
  ['04-as1.brep', rd('cax-if-brep/as1_pe_203.brep')],
  ['05-steps.stl', stl()],
  ['06-torus.obj', obj()],
  ['07-points.las', las(200000)],
  ['08-points.xyz', xyz()],
  ['09-tone.wav', wav(3)],
  ['10-files.zip', zip([['図面/平面図.dxf', Buffer.from('0\nEOF\n')], ['写真/P0001.JPG', Buffer.alloc(10)], ['INDEX_D.XML', Buffer.from('<x/>')]])],
  ['11-files.tar', tar([['docs/a.txt', Buffer.from('a')], ['docs/b.txt', Buffer.from('bb')]])],
  ['12-table.dbf', dbf([['新潟', 'A', 12.5], ['長岡', 'B', 3], ['上越', 'C', 44]])],
  ['13-area.geojson', geojson],
  ['14-route.kml', kml],
  ['15-dem.asc', asc()],
  ['16-broken.mp3', Buffer.alloc(4096, 7)],
  ['17-broken.stl', Buffer.from('solid x\nfacet\nendsolid\n')],
  ['18-note.txt', Buffer.from('文字の縮小画像は今までどおり')],
];
const expectIcon = new Set(real ? [] : ['16-broken.mp3', '17-broken.stl']);

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  await ctx.route(/^https?:/, r => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const list = files.map(f => {
        const s = atob(f.b64), u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        return new File([u], f.name, { lastModified: 0 });
      });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files.map(([name, b]) => ({ name, b64: b.toString('base64') })));
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const t0 = Date.now();
  const tiles = () => page.evaluate(() => [...document.querySelectorAll('#gallery-container .gallery-item')].map(g => {
    const cv = g.querySelector('canvas');
    return { name: (g.querySelector('.gallery-name') || g).textContent.trim(), drawn: !!(cv && (cv.__renderedPx || cv.classList.contains('qd-thumb-frozen'))), icon: !!g.querySelector('.gallery-icon'), making: !!g.querySelector('.qd-thumb-making') };
  }));
  let list = [];
  for (let i = 0; i < 120; i++) {
    list = await tiles();
    if (list.length >= files.length && list.every(t => t.drawn || t.icon)) break;
    await page.waitForTimeout(250);
  }
  console.log('縮小画像がそろうまで ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒');
  for (const [name] of files) {
    const t = list.find(x => x.name.includes(name.replace(/\.[^.]+$/, '')));
    if (expectIcon.has(name)) check(name + ' はアイコン', !!t && t.icon && !t.drawn, JSON.stringify(t));
    else check(name + ' に縮小画像', !!t && t.drawn, JSON.stringify(t));
  }
  // 描いた縮小画像が白一色でないこと (凍らせた画像を読み戻して数える)
  const blank = await page.evaluate(async () => {
    const out = [];
    for (const g of document.querySelectorAll('#gallery-container .gallery-item')) {
      const cv = g.querySelector('canvas');
      if (!cv) continue;
      const url = cv.__frozenUrl;
      let n = 0;
      try {
        let src = cv;
        if (url) { const im = new Image(); im.src = url; await im.decode(); src = im; }
        const c = document.createElement('canvas'); c.width = 64; c.height = 64;
        const x = c.getContext('2d'); x.drawImage(src, 0, 0, 64, 64);
        const d = x.getImageData(0, 0, 64, 64).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) n++;
      } catch (e) { n = -1; }
      out.push({ name: (g.querySelector('.gallery-name') || g).textContent.trim(), n });
    }
    return out;
  });
  for (const b of blank) check(b.name + ' は白一色でない', b.n > 20, String(b.n));
  const sbGone = await page.waitForFunction(() => { const b = document.getElementById('sb-thumbs'); return !b || b.hidden; }, null, { timeout: 40000 }).then(() => true, () => false);
  check('作り終えたら進み具合の表示が消える', sbGone, await page.evaluate(() => (document.getElementById('sb-thumbs') || {}).textContent || ''));
  if (shots) await page.screenshot({ path: path.join(shots, 'thumbs.png') });
} finally {
  await browser.close();
}
if (errors.length) { console.log('NG ' + errors.length + ' 件'); process.exit(1); }
console.log('すべて ok');
