// @vitest-environment happy-dom
// 【追加 0.5764】JWK (src/cad-engine/jwk.ts) の答え合わせ。ezjww 0.8.0 (MIT) から ezjww のリポジトリに jwk_samples が入った:
//   Jw_cad 10.02.1 で登録した JWK 12 個 (native/) と、同じ Jw_cad が一括変換した JWS (converted/)。JWS は Jw_cad 自身が JWK を読んだ答え。
//   JWK を JwkReader で、JWS を JwcReader.parseJww (JWW の読み取り) で読み、図形 (線・円・円弧・楕円・点・文字の位置・大きさ・向き) が
//   すべて同じかを見る。0.5764 で 12 個とも同じだった。見本はリポジトリに入れない (配布の条件ではなく、見本を入れない決まりのため)。
//   git clone https://github.com/monozukuri-ai/ezjww して JWK_EZJWW=<ezjww>/jwk_samples で走らせる (無ければ飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { JwkReader } from '../../src/cad-engine/jww/jwk';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadArc, CadCircle, CadEllipse, CadLine, CadPoint, CadText } from '../../src/cad-engine/common/model';

const DIR = process.env.JWK_EZJWW || '';
const HAVE = !!DIR && fs.existsSync(path.join(DIR, 'native')) && fs.existsSync(path.join(DIR, 'converted'));
const r = (v: number) => Math.round(v * 100) / 100;
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;

/** 図形を並べ替えた文字の一覧にする (位置は 0.01 mm に丸める) */
function shapes(doc: any): string[] {
  const out: string[] = [];
  for (const e of doc.entities()) {
    if (e instanceof CadLine) out.push(`線 ${r(e.start().x)},${r(e.start().y)} ${r(e.end().x)},${r(e.end().y)}`);
    else if (e instanceof CadArc) out.push(`円弧 ${r(e.center().x)},${r(e.center().y)} r${r(e.radius())} ${r(e.startAngle())}〜${r(e.endAngle())}`);
    else if (e instanceof CadCircle) out.push(`円 ${r(e.center().x)},${r(e.center().y)} r${r(e.radius())}`);
    else if (e instanceof CadEllipse) out.push(`楕円 ${r(e.center().x)},${r(e.center().y)} ${r(e.majorAxisEndpoint().x)},${r(e.majorAxisEndpoint().y)} ${r(e.minorRatio())} ${r(e.startParam())}〜${r(e.endParam())}`);
    else if (e instanceof CadPoint) out.push(`点 ${r(e.position().x)},${r(e.position().y)}`);
    else if (e instanceof CadText) out.push(`文字 ${e.text()} ${r(e.position().x)},${r(e.position().y)} h${r(e.height())} ${r(e.rotation())}°`);
    else out.push(e.constructor.name);
  }
  return out.sort();
}

describe.skipIf(!HAVE)('JWK を Jw_cad 自身の変換 (JWS) と比べる (ezjww の jwk_samples)', () => {
  const names = HAVE ? fs.readdirSync(path.join(DIR, 'native')).filter(f => /\.jwk$/i.test(f)) : [];
  test.each(names)('%s', async (f) => {
    const n = f.replace(/\.jwk$/i, '');
    const jwk: any = await JwkReader.parse(ab(fs.readFileSync(path.join(DIR, 'native', f))), f);
    const jws: any = await JwcReader.parseJww(ab(fs.readFileSync(path.join(DIR, 'converted', n + '.jws'))), n + '.jws');
    const a = shapes(jwk);
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(shapes(jws));
  });
});
