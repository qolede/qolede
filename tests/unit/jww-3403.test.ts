// 【追加 0.3403】JWW・JWC の文字の始点は字の枠の下の端 (ベースラインではない)。字の下の余白 (高さの 0.14) だけ上げて描く
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadText } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, buf, header, newClass, text, w } from './jww-make';
import { makeJwc } from './jwc-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;

function paint(t: CadText): string[] {
  const log: string[] = [];
  const ctx: any = new Proxy({}, { get: (o: any, k: string) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : (...a: any[]) => { if (['translate', 'scale', 'fillText'].includes(k)) log.push(k + ':' + a.map((v: any) => typeof v === 'number' ? Math.round(v * 100) / 100 : v).join(',')); }), set: (o: any, k: string, v: any) => { o[k] = v; return true; } });
  const r: any = Object.create(CadRenderer.prototype);
  r.ctx = ctx; r.view = { scale: 10 }; r.theme = 'white'; r.doc = null;
  r.toScreen = (x: number, y: number) => [x * 10, -y * 10];
  r._minFontPx = () => 1;
  r._paintText(t, 10);
  return log;
}

describe('JWW・JWC の文字の上下の位置', () => {
  test('JWW の文字は印が付き、字の高さの 0.14 だけ上げて描く', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('ABC'), { ex: 3.75 }), ...w(0)]));
    const t = allEntities(doc)[0] as CadText;
    expect(t.jwwCell).toBe(true);
    const log = paint(t);
    // 字の高さ 2.5 mm = 25 画素 → 3.5 画素上げる
    expect(log).toContain('translate:0,-3.5');
    expect(log.some(s => s.startsWith('fillText:'))).toBe(true);
  });
  test('JWC の文字にも印が付く', async () => {
    const u8 = makeJwc({ texts: [{ s: [0, 0], e: [10, 0], preset: 1, layer: 0, bytes: ascii('ABC') }] });
    const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
    const t = allEntities(doc).find((e: any) => e instanceof CadText) as CadText | undefined;
    expect(t?.jwwCell).toBe(true);
  });
  test('ほかの形式の文字 (印なし) は今までどおりベースラインに描く', async () => {
    const doc: any = await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('ABC'), { ex: 3.75 }), ...w(0)]));
    const t = allEntities(doc)[0] as CadText;
    t.jwwCell = false;
    const log = paint(t);
    expect(log).not.toContain('translate:0,-3.5');
  });
});
