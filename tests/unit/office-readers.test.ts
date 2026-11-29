// @vitest-environment happy-dom
// Office・一太郎の読み取りの単体試験 (Vitest)。見本を OfficeCore.open で開き、形式・シートの数・本文の量などを記録して、
// 次からの変化を見張る (記録は __snapshots__)。表示 (HTML を組む所) は試さない。それは回帰試験 (tests/regress) で見る。
// 一太郎の見本は「一太郎文書ファイル解析\sample」、Office の見本は「電子成果品ビューワー」の中 (どちらもこの repo の外)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';

const VIEWER = path.resolve(__dirname, '../../..');
const JTD_DIR = process.env.QD_JTD_SAMPLES || path.resolve(VIEWER, '../一太郎文書ファイル解析/sample');
const jtds = fs.existsSync(JTD_DIR) ? fs.readdirSync(JTD_DIR).filter(f => /\.jtd$/i.test(f)).sort().map(f => path.join(JTD_DIR, f)) : [];
// xlsx・docx (XML) は happy-dom の DOMParser では名前空間の扱いがブラウザと違い、正しく読めないので、ここでは試さない
// (ブラウザでの表示は回帰試験で見ている)。古い形式 (doc) は XML を使わないので試せる。
const others = ['tests/legacy-doc/feature-showcase.doc', 'tests/legacy-doc/japanese.doc', 'tests/legacy-doc/encrypted.doc'].map(f => path.join(VIEWER, f));

// 文書のモデルから、変わったら気づきたい量を取り出す (形が分からない所は数えない)
function summary(doc: any) {
  const s: any = { kind: doc.kind, format: doc.format };
  if (doc.sheets) s.sheets = doc.sheets.length;
  try { if (doc.stats) s.stats = JSON.parse(JSON.stringify(doc.stats)); } catch { /* 取れない形式 */ }
  const m = doc.model;
  if (m) {
    const blocks = m.blocks || [];
    let chars = 0;
    const walk = (b: any) => { for (const it of b.items || []) if (typeof it.text === 'string') chars += it.text.length; };
    blocks.forEach(walk);
    s.model = { blocks: blocks.length, chars, boxes: (m.boxes || []).length, images: (m.images || []).length, vectors: (m.vectors || []).length };
  }
  if (doc.info) s.info = Object.fromEntries(Object.entries(doc.info).filter(([, v]) => typeof v === 'string' || typeof v === 'number'));
  return s;
}

async function openFile(full: string) {
  const u8 = fs.readFileSync(full);
  const file = new File([u8], path.basename(full), { lastModified: 0 });
  try { const doc = await OfficeCore.open(file); const s = summary(doc); doc.destroy && doc.destroy(); return s; }
  catch (e: any) { return { error: String(e && e.message).slice(0, 60) }; }
}

// 【変更 0.945】一太郎の見本が無いとき (見本はリポジトリに入れない) は飛ばす。今までは試験が 0 件で FAIL になった
describe.skipIf(!jtds.length)('一太郎の読み取り', () => {
  for (const full of jtds) test(path.basename(full), async () => { expect(await openFile(full)).toMatchSnapshot(); }, 60000);
});
describe('Office の読み取り', () => {
  for (const full of others) test.skipIf(!fs.existsSync(full))(path.basename(full), async () => { expect(await openFile(full)).toMatchSnapshot(); }, 60000);
});
// 【追加 0.448】外の見本のうち、いくつ見つかって試したかを試験の名前に出す (一太郎は sample のフォルダにある .jtd の数)。
// 環境変数 QD_REQUIRE_SAMPLES=1 のときは、一太郎の見本のフォルダが無い・Office の見本が欠けていれば失敗にする。
{
  const missing = others.filter(f => !fs.existsSync(f)).map(f => path.basename(f));
  test(`外の見本 (一太郎・Office): 一太郎 ${jtds.length} 件 (${fs.existsSync(JTD_DIR) ? 'フォルダあり' : 'フォルダが無い'})、Office ${others.length} 件中 ${others.length - missing.length} 件を試した`, () => {
    if (process.env.QD_REQUIRE_SAMPLES) { expect(fs.existsSync(JTD_DIR)).toBe(true); expect(missing).toEqual([]); }
  });
}
