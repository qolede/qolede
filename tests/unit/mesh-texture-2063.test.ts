// 【追加 0.2063】FBX (LayerElementUV・Texture・Video の埋め込み画像・WrapMode・Scaling) と 3DS (0x4140・0xA354〜0xA35A) の貼る画像、TGA の読み取り
import { describe, it, expect } from 'vitest';
import { readMesh } from '../../src/mesh/index';
import { decodeTga } from '../../src/app/formats/step/mesh-texture';
import { uvFromBottom } from '../../src/mesh/common';
import type { MeshTexture } from '../../src/mesh/types';

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const tex = (r: { geometry: { textures?: MeshTexture[] } }, b: { texture?: number }) => r.geometry.textures![b.texture!];
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

function fbxAscii(opts: { video?: boolean; wrap?: boolean; scale?: number; uv?: boolean } = {}): Uint8Array {
  const uv = opts.uv === false ? '' : `
      LayerElementUV: 0 {
        MappingInformationType: "ByPolygonVertex"
        ReferenceInformationType: "IndexToDirect"
        UV: *6 { a: 0,0,1,0,0,1 }
        UVIndex: *3 { a: 0,1,2 }
      }`;
  return enc(`; FBX 7.4.0 project file
FBXHeaderExtension:  {
  FBXVersion: 7400
}
Objects:  {
  Geometry: 10, "Geometry::tri", "Mesh" {
    Vertices: *9 { a: 0,0,0,1,0,0,0,1,0 }
    PolygonVertexIndex: *3 { a: 0,1,-3 }${uv}
  }
  Model: 20, "Model::tri", "Mesh" {
  }
  Material: 30, "Material::m", "" {
  }
  Texture: 40, "Texture::t", "" {
    RelativeFilename: "img/red.png"
    Properties70:  {
      ${opts.wrap ? 'P: "WrapModeU", "enum", "", "",1' : ''}
      ${opts.scale ? `P: "Scaling", "Vector", "", "A",${opts.scale},${opts.scale},1` : ''}
    }
  }
  ${opts.video ? `Video: 50, "Video::v", "Clip" {
    RelativeFilename: "red.png"
    Content: , "${b64(PNG).slice(0, 8)}","${b64(PNG).slice(8)}"
  }` : ''}
}
Connections:  {
  C: "OO",20,0
  C: "OO",10,20
  C: "OO",30,20
  C: "OP",40,30, "DiffuseColor"
  ${opts.video ? 'C: "OO",50,40' : ''}
}
`);
}

function chunk(id: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(6 + body.length), dv = new DataView(out.buffer);
  dv.setUint16(0, id, true); dv.setUint32(2, out.length, true); out.set(body, 6);
  return out;
}
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const f32 = (...v: number[]) => new Uint8Array(new Float32Array(v).buffer);
const u16 = (...v: number[]) => new Uint8Array(new Uint16Array(v).buffer);
const cstr = (s: string) => cat(enc(s), Uint8Array.of(0));

function tds(opts: { uv?: boolean; uscale?: number } = {}): Uint8Array {
  const map = chunk(0xa200, cat(chunk(0xa300, cstr('RED.PNG')), ...(opts.uscale ? [chunk(0xa354, f32(opts.uscale))] : [])));
  const mat = chunk(0xafff, cat(chunk(0xa000, cstr('M')), map));
  const tri = chunk(0x4100, cat(
    chunk(0x4110, cat(u16(3), f32(0, 0, 0, 1, 0, 0, 0, 1, 0))),
    ...(opts.uv === false ? [] : [chunk(0x4140, cat(u16(3), f32(0, 0, 1, 0, 0, 1)))]),
    chunk(0x4120, cat(u16(1), u16(0, 1, 2, 0), chunk(0x4130, cat(cstr('M'), u16(1), u16(0))))),
  ));
  const obj = chunk(0x4000, cat(cstr('tri'), tri));
  return chunk(0x4d4d, cat(chunk(0x0002, Uint8Array.of(3, 0, 0, 0)), chunk(0x3d3d, cat(mat, obj))));
}

describe('0.2063 FBX の貼る画像', () => {
  it('Texture の名前と LayerElementUV を読み、v を上からの向きにする', async () => {
    const r = await readMesh(fbxAscii());
    const b = r.geometry.buckets.find((x) => x.texture !== undefined);
    expect(tex(r, b!).name).toBe('img/red.png');
    expect(tex(r, b!).bytes).toBeUndefined();
    expect(Array.from(b!.uvs!)).toEqual([0, 1, 1, 1, 0, 0]);
  });
  it('Video の Content (文字の FBX は base64、分かれていてもつなぐ) を埋め込みの画像として使う', async () => {
    const r = await readMesh(fbxAscii({ video: true }));
    const t = tex(r, r.geometry.buckets.find((x) => x.texture !== undefined)!);
    expect(Array.from(t.bytes!)).toEqual(Array.from(PNG));
  });
  it('WrapModeU=1 は端で止める、Scaling を座標に掛ける', async () => {
    const r = await readMesh(fbxAscii({ wrap: true, scale: 2 }));
    const b = r.geometry.buckets.find((x) => x.texture !== undefined)!;
    expect(tex(r, b).wrap).toEqual([33071, 10497]);
    expect(Array.from(b.uvs!)).toEqual([0, 1, 2, 1, 0, -1]);
  });
  it('座標が無ければ知らせて、色だけで描く', async () => {
    const r = await readMesh(fbxAscii({ uv: false }));
    expect(r.geometry.warnings.some((w) => /LayerElementUV/.test(w))).toBe(true);
  });
});

describe('0.2063 3DS の貼る画像', () => {
  it('0xA300 の名前と 0x4140 の座標を読む', async () => {
    const r = await readMesh(tds());
    const b = r.geometry.buckets.find((x) => x.texture !== undefined)!;
    expect(tex(r, b).name).toBe('RED.PNG');
    expect(Array.from(b.uvs!)).toEqual([0, 1, 1, 1, 0, 0]);
  });
  it('0xA354 (U の拡大) を掛ける', async () => {
    const r = await readMesh(tds({ uscale: 3 }));
    expect(Array.from(r.geometry.buckets.find((x) => x.texture !== undefined)!.uvs!)).toEqual([0, 1, 3, 1, 0, 0]);
  });
  it('座標が無ければ知らせる', async () => {
    const r = await readMesh(tds({ uv: false }));
    expect(r.geometry.warnings.some((w) => /0x4140/.test(w))).toBe(true);
  });
  it('uvFromBottom は拡大・移動の後に v を返す', () => {
    expect(uvFromBottom(0.5, 0.25, [2, 0.1, 1, 0.5])).toEqual([1.1, 0.25]);
  });
});

describe('0.2063 TGA', () => {
  const head = (type: number, w: number, h: number, bits: number, desc = 0) => { const a = new Uint8Array(18); a[2] = type; a[12] = w; a[14] = h; a[16] = bits; a[17] = desc; return a; };
  it('24 ビット・下から (既定) を上からの RGBA に', () => {
    const t = decodeTga(cat(head(2, 1, 2, 24), Uint8Array.of(0, 0, 255, 255, 0, 0)))!;   // 下の行: 赤 (BGR)、上の行: 青
    expect(t.width).toBe(1); expect(t.height).toBe(2);
    expect(Array.from(t.data)).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  });
  it('RLE の 32 ビット・上から', () => {
    const t = decodeTga(cat(head(10, 3, 1, 32, 0x28), Uint8Array.of(0x82, 0, 255, 0, 128)))!;   // 3 回くり返す緑、α 128
    expect(Array.from(t.data)).toEqual([0, 255, 0, 128, 0, 255, 0, 128, 0, 255, 0, 128]);
  });
  it('白黒 8 ビット', () => {
    const t = decodeTga(cat(head(3, 2, 1, 8, 0x20), Uint8Array.of(10, 200)))!;
    expect(Array.from(t.data)).toEqual([10, 10, 10, 255, 200, 200, 200, 255]);
  });
  it('壊れた・短いものは null', () => {
    expect(decodeTga(head(2, 4, 4, 24))).toBeNull();
    expect(decodeTga(Uint8Array.of(1, 2, 3))).toBeNull();
  });
});
