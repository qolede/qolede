// DWG: 代理図形が空の立体・面 (PLANESURFACE など) は、形 (ACIS) の辺を描く
import { describe, expect, test } from 'vitest';
import { BaseDwgParser } from '../../src/cad-engine/dwg/base';

function run(cls: string, proxy: unknown) {
  const opened: object[] = [];
  const p = Object.create(BaseDwgParser.prototype) as any;
  p.objectMap = new Map([[1n, 0]]);
  p.classNames = new Map([[500, cls]]);
  p.ver = 27;
  p._openEntity = () => { const o = { type: 500, gfx: new Uint8Array(1) }; opened.push(o); return o; };
  p._proxyEntity = () => proxy;
  p._modelerEntity = (o: object) => (o === opened[1] ? ['acis'] : null);   // 開き直した図形で呼ぶ
  return p.parseEntity(1n);
}

describe('DWG の空の代理図形', () => {
  test('面は開き直して ACIS で描き、ほかの図形と中身のある代理図形はそのまま', () => {
    expect(run('PLANESURFACE', null)).toEqual(['acis']);
    expect(run('PLANESURFACE', ['proxy'])).toEqual(['proxy']);
    expect(run('AEC_WALL', null)).toBe(null);
  });
});
