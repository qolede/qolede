// 【追加 0.1128】IfcOpenShell で物を取り直す本体 (src/ios/worker.ts から呼ぶ。試験からも直に呼ぶ)。説明は worker.ts の頭
import { iosGlueSource } from '../common/lib-patches.mjs';
import { iosElem, type IosMaterial } from './convert';

type Raw = {   // IfcOpenShell の接続部のうち使う口
  loadPlugin(kind: string, id: string): Promise<void>;
  parse: { openBytes(b: Uint8Array, name: string, readonly: boolean): unknown };
  geom: {
    createSettings(): { setBool(k: string, v: boolean): void };   // 形を作る設定
    createIteratorWithIncludeExcludeId(kernel: string, s: unknown, f: unknown, ids: number[], include: boolean, threads: number): IosIterator;
  };
};
type IosColour = { getData(): number[] | null };   // IfcOpenShell の色
type IosGeometry = { verts(): ArrayLike<number>; faces(): ArrayLike<number>; materialIds(): ArrayLike<number>; materials(): { diffuse(): IosColour | null; transparency(): number | null }[] };   // IfcOpenShell の形 (頂点・面・材質)
type IosShape = { id(): number; asTriangulationElement(): { geometry(): IosGeometry } };   // IfcOpenShell の、形のできた物 1 つ
type IosIterator = { initialize(): boolean; get(): IosShape; next(): unknown };   // IfcOpenShell の、形を順に作る繰り返し

export interface IosJob { glue: string; api: string; wasm: ArrayBuffer; plugins: Record<string, ArrayBuffer>; schema: string; buffer: ArrayBuffer; ids: number[]; coord: number[] }   // 取り直し 1 回分の頼み
/** 取り直しの本体。load は ES モジュールの本文を読み込む関数 (Worker では blob: からの import、試験では data: URL)。post で結果を返す */
export async function runIos(d: IosJob, load: (text: string) => Promise<any>, post: (m: object, t?: Transferable[]) => void) {
  try {
    const glue = await load(iosGlueSource(d.glue)), api = await load(d.api);
    const manifest = { schema: { [d.schema]: { wasm: 'schema' } }, mapping: { [d.schema]: { wasm: 'mapping' } }, kernel: { manifold: { wasm: 'kernel' } } };
    const raw = await api.createIfcOpenshellModule(
      (o: object) => glue.default({ ...o, wasmBinary: new Uint8Array(d.wasm), print: () => {}, printErr: () => {} }),
      'ifcopenshell_wasm.wasm',
      { pluginBaseUrl: 'https://qolede.invalid/', pluginManifest: manifest, pluginLoader: (_u: string, p: { entry: { wasm: string } }) => new Uint8Array(d.plugins[p.entry.wasm]) },
    ) as Raw;
    await raw.loadPlugin('kernel', 'manifold');
    await raw.loadPlugin('schema', d.schema);
    await raw.loadPlugin('mapping', d.schema);
    const file = raw.parse.openBytes(new Uint8Array(d.buffer), 'model.ifc', true);
    const st = raw.geom.createSettings();
    st.setBool('use-world-coords', true);
    const it = raw.geom.createIteratorWithIncludeExcludeId('manifold', st, file, d.ids, true, 1);
    if (it.initialize()) {
      do {
        try {
          const sh = it.get(), g = sh.asTriangulationElement().geometry();
          const mats: IosMaterial[] = g.materials().map(m => {
            const c = m.diffuse(), rgb = c ? c.getData() : null;
            return { rgb: rgb && rgb.length >= 3 ? rgb : null, transparency: Number(m.transparency()) || 0 };
          });
          const el = iosElem(sh.id(), g.verts(), g.faces(), g.materialIds(), mats, d.coord);
          if (el.tris) post({ kind: 'elem', elem: el }, el.parts.flatMap(p => [p.pos.buffer, p.nrm.buffer, p.rgba.buffer] as ArrayBuffer[]));
        } catch { /* 物 1 つの失敗は飛ばす */ }
      } while (it.next());
    }
    post({ kind: 'done', tried: d.ids.length });
  } catch (err) {
    post({ kind: 'error', error: String((err as Error)?.message || err) });
  }
}
