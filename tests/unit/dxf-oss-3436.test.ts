// 【追加 0.3436】DXF の OSS との突き合わせ (dxf-oss-1212) の I8: 反転した XCLIP (境界の内を消して外を残す)
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadInsert, DocumentPostProcessor, DxfReader, Point2D } from '../../src/cad-engine/index';
import { XClip } from '../../src/cad-engine/common/xclip';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mtx = [...I, ...I].map(v => `40\n${v}\n`).join('');
const filter = (pts: number[][]) => `0\nSPATIAL_FILTER\n5\nF1\n102\n{ACAD_XDICTIONARY\n360\nD2\n102\n}\n330\nD1\n100\nAcDbFilter\n100\nAcDbSpatialFilter\n70\n${pts.length}\n` + pts.map(p => `10\n${p[0]}\n20\n${p[1]}\n`).join('') + '210\n0\n220\n0\n230\n1\n11\n0\n21\n0\n31\n0\n71\n1\n72\n0\n73\n0\n' + mtx;
const objs = (inv: boolean) => {
  const s = '0\nDICTIONARY\n5\nD0\n330\nA1\n100\nAcDbDictionary\n3\nACAD_FILTER\n350\nD1\n'
    + '0\nDICTIONARY\n5\nD1\n330\nD0\n100\nAcDbDictionary\n3\nSPATIAL\n350\nF1\n'
    + filter([[0, 0], [100, 0], [100, 100], [0, 100]])
    + (inv ? '0\nDICTIONARY\n5\nD2\n330\nF1\n100\nAcDbDictionary\n3\nACAD_XREC_ROUNDTRIP\n360\nX1\n0\nXRECORD\n5\nX1\n102\n{ACAD_REACTORS\n330\nD2\n102\n}\n330\nD2\n100\nAcDbXrecord\n280\n1\n102\nACAD_INVERTEDCLIP_ROUNDTRIP\n10\n10\n20\n10\n30\n0\n10\n20\n20\n20\n30\n0\n102\nACAD_INVERTEDCLIP_ROUNDTRIP_COMPARE\n10\n0\n20\n0\n30\n0\n' : '');
  const out: Array<{ code: number; value: string }> = [];
  const l = s.split('\n');
  for (let i = 0; i + 1 < l.length; i += 2) out.push({ code: parseInt(l[i]), value: l[i + 1] });
  return out;
};
describe('I8 反転した XCLIP', () => {
  test('反転の記録があれば内側 (2 点は長方形) を境界にし、挿入を反転にする', () => {
    const clips = DxfReader.xclipOf(objectsOf(objs(true)));
    const poly = clips.get('A1')!;
    expect(poly.map(p => [p.x, p.y])).toEqual([[10, 10], [20, 10], [20, 20], [10, 20]]);
    const ins = new CadInsert('B', new Point2D(0, 0), 1, 1, 0, undefined as any);
    (ins as any)._props = { handle: 'A1' };
    (ins as any).properties = () => ({ handle: 'A1' });
    XClip.attach([[ins]], clips);
    expect(ins.clipInv).toBe(true);
  });
  test('反転の記録が無ければ今までどおり', () => {
    const clips = DxfReader.xclipOf(objectsOf(objs(false)));
    expect(clips.get('A1')!.length).toBe(4);
    expect(XClip.inverted.has(clips.get('A1')!)).toBe(false);
  });
  test('展開した図形の境界にも反転の印が付き、描く側は外を残す', () => {
    const a = [new Point2D(0, 0), new Point2D(1, 0), new Point2D(1, 1)];
    DocumentPostProcessor.invClips.add(a);
    const b = DocumentPostProcessor.mapClip(a, q => new Point2D(q.x + 1, q.y));
    expect(DocumentPostProcessor.invClips.has(b)).toBe(true);
    const r = fs.readFileSync('src/app/formats/cad/cad-renderer.ts', 'utf8');
    expect(r).toContain("if (inv) ctx.clip('evenodd'); else ctx.clip();");
  });
});
