// =================================================================================================
// 【追加 0.1168】3D メッシュの関係ファイルを同じフォルダから探して読む (StepView の extras)。
//   ・OBJ: 中の mtllib の名前の .mtl (無ければ同じ名前の .mtl)。材質の色・透明度に使う。
//   ・glTF (.gltf): buffers の uri の .bin (data: で中に入っているものは読まない。src/mesh/gltf が自分で読む)。
//   ・【追加 0.2062】貼る画像 (テクスチャー): 読み取りの後に、名前で同じフォルダから探す (meshTextureFile)。
//   名前はフォルダの中の相対の場所として扱い、上 (..) や絶対の場所は探さない。大文字・小文字は問わない。
// =================================================================================================
import { AppState } from '../../base/app-state';
import type { FileRec } from '../../base/file-rec';
import { MESH_SIDE_BYTES, MESH_SIDE_HEAD_BYTES } from '../../../common/limits';
import { sniffTextEncoding } from '../../../common/text-encoding';
import type { MeshExtras, StepFormat } from './step-read';

/** フォルダの中の相対の名前 rel (a/b.bin など) を、fileData と同じフォルダから探す。無ければ null */
function meshSibling(fileData: FileRec, rel: string): FileRec | null {
  let name = rel.replaceAll('\\', '/');
  try { name = decodeURIComponent(name); } catch { /* % が壊れていればそのまま */ }
  name = name.replace(/^\.\//, '');
  if (!name || name.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(name) || name.split('/').includes('..')) return null;
  const dir = fileData.id.slice(0, fileData.id.lastIndexOf('/') + 1);
  const want = (dir + name).toLowerCase();
  const base = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
  for (const i of AppState.fileNameAll.get(base) || []) {
    const r = AppState.files[i];
    if (r?.file && r.id.toLowerCase() === want) return r;
  }
  return null;
}

/**
 * 【追加 0.2062】貼る画像の名前 (OBJ の map_Kd・glTF の images[].uri) から、同じフォルダのファイルを探す。
 * まず相対の場所として探し、無ければ (絶対の場所・別の PC のフォルダを書いたものも) 名前の最後の部分を同じフォルダの中で探す
 * (three.js の読み取りも、書き出した PC の場所は使えないので名前だけで探すのが普通)。見つからなければ null
 */
export function meshTextureFile(fileData: FileRec, name: string): Blob | null {
  const r = meshSibling(fileData, name);
  if (r?.file) return r.file;
  let n = name.replaceAll('\\', '/');
  try { n = decodeURIComponent(n); } catch { /* % が壊れていればそのまま */ }
  const base = n.slice(n.lastIndexOf('/') + 1).trim();
  if (!base || base === n.trim() || base === '..' || base === '.') return null;
  const r2 = meshSibling(fileData, base);
  return r2?.file || null;
}

async function textOf(r: FileRec | null, max: number): Promise<string | null> {   // ファイルの頭 max バイトを、文字コードを推し量って読む (無ければ null)
  if (!r || !r.file) return null;
  const u8 = new Uint8Array(await r.file.slice(0, max).arrayBuffer());
  return new TextDecoder(sniffTextEncoding(u8)).decode(u8);
}

/** OBJ の文字から mtllib の名前を拾う (空白を含む名前もあるので行の残り全体も候補にする) */
export function objMtlNames(head: string): string[] {
  const out: string[] = [];
  for (const m of head.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*$/gm)) {
    const rest = m[1];
    out.push(rest);
    for (const w of rest.split(/[ \t]+/)) if (w && w !== rest) out.push(w);
  }
  return out;
}

/** glTF の JSON から外部のバッファーの uri を拾う (data: は除く) */
export function gltfBufferUris(json: string): string[] {
  try {
    const j = JSON.parse(json) as { buffers?: { uri?: unknown }[] };
    return (j.buffers || []).map(b => b && typeof b.uri === 'string' ? b.uri : '').filter(u => u && !/^data:/i.test(u));
  } catch { return []; }
}

/** 形式に合わせて関係ファイルを読む。見つからなければ空 (読み取りの側が「見つからない」と知らせる) */
export async function meshExtras(fileData: FileRec, format: StepFormat): Promise<MeshExtras | null> {
  const f = fileData.file;
  if (!f) return null;
  if (format === 'obj') {
    const head = await textOf(fileData, MESH_SIDE_HEAD_BYTES);
    const names = head ? objMtlNames(head) : [];
    names.push(fileData.name.replace(/\.[^.]*$/, '') + '.mtl');
    const parts: string[] = [];
    const seen = new Set<FileRec>();
    for (const n of names) {
      const r = meshSibling(fileData, n);
      if (!r || seen.has(r)) continue;
      seen.add(r);
      const t = await textOf(r, MESH_SIDE_BYTES);
      if (t) parts.push(t);
      if (n === names[names.length - 1] && parts.length) break;
    }
    return parts.length ? { mtl: parts.join('\n') } : null;
  }
  if (format === 'gltf') {
    if (f.size > MESH_SIDE_BYTES) return null;
    const uris = gltfBufferUris(await f.text());
    const externals: Record<string, Uint8Array> = {};
    let n = 0;
    for (const u of uris) {
      const r = meshSibling(fileData, u);
      if (!r || !r.file || r.file.size > MESH_SIDE_BYTES) continue;
      let key = u;
      try { key = decodeURIComponent(u); } catch { /* そのまま */ }
      externals[key] = new Uint8Array(await r.file.arrayBuffer());
      n++;
    }
    return n ? { externals } : null;
  }
  return null;
}
