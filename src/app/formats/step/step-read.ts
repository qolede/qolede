// =================================================================================================
// 【追加 0.756】STEP (ISO 10303-21)・IGES・BREP の読み取りの本体側 (形にするのは Worker の occt-import-js。src/occt/worker.ts)。
//   ・同梱の wasm (Brotli + base64、【変更 0.9712】0.9711 までは gzip) は、初めて開いたときに展開して持っておく。Worker には毎回写しを渡す。
//   ・見出し (HEADER の FILE_DESCRIPTION・FILE_NAME・FILE_SCHEMA) は自前で読む (概要の欄と、SXF の P21 との見分け)。
//   ・SXF の P21 も同じ ISO 10303-21 の書式なので、FILE_SCHEMA で見分ける: SXF は ASSOCIATIVE_DRAUGHTING (AP202)。
// 画面の部品を読まない (試験から直に呼ぶ)。
// =================================================================================================
import wasmGz from '../../../vendor/occt/occt-import-js.wasm.br.b64.txt?pack';
import StepWorker from '../../../occt/worker.ts?worker&inline';
import MeshWorker from '../../../mesh/worker.ts?worker&inline';   // 【追加 0.1168】3D メッシュ (glTF・OBJ・STL・FBX・3DS)
import { devLog } from '../../../common/ignore';
import { STEP_HEAD_BYTES, STEP_HEAD_MAX_BYTES } from '../../../common/limits';
import type { StepGeom } from '../../../occt/convert';
import type { ThumbPixels } from '../../../common/geom-thumb';   // 【追加 0.2241】
import { parseIfcArgs, ifcValueText } from '../ifc/ifc-read';
import { unpackGzipBase64 } from '../../../common/base64';   // 【追加 0.1241】
import { streamBytes } from '../../../common/reader-context';   // 【追加 0.1632】
import { kernelsModule } from '../../../common/kernels';   // 【追加 0.9791】

// 【変更 0.1168】3D メッシュの形式 (gltf・glb・obj・stl・fbx・3ds) も同じ「3D・部品」の画面で見る。読むのは src/mesh (ezpzfile-cad の写し)
export type MeshFileFormat = 'gltf' | 'glb' | 'obj' | 'stl' | 'fbx' | '3ds' | 'ply';   // 【変更 0.6073】ply (面のある PLY を点群の画面から「面」で開く。拡張子の振り分けは点群のまま)
export type StepFormat = 'step' | 'iges' | 'brep' | MeshFileFormat;
export const MESH_EXTS: Record<string, MeshFileFormat> = { gltf: 'gltf', glb: 'glb', obj: 'obj', stl: 'stl', fbx: 'fbx', '3ds': '3ds' };
export const STEP_EXTS: Record<string, StepFormat> = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', brep: 'brep', brp: 'brep', ...MESH_EXTS };
export const STEP_FORMAT_NAME: Record<StepFormat, string> = { step: 'STEP', iges: 'IGES', brep: 'BREP', gltf: 'glTF', glb: 'glTF (GLB)', obj: 'OBJ', stl: 'STL', fbx: 'FBX', '3ds': '3DS', ply: 'PLY' };
export function isMeshFormat(f: StepFormat | null): f is MeshFileFormat { return !!f && (Object.hasOwn(MESH_EXTS, f) || f === 'ply'); }   // 3D メッシュの形式か (PLY を含む)
/** 【追加 0.1168】中身が 2 進の 3D メッシュか (「文字」で見ても読めない)。STL は先頭が solid でも 2 進のことがあるので、頭の 1 KB に制御文字があるかで見る */
export function isBinaryMesh(f: StepFormat | null, head: Uint8Array): boolean {
  if (f === 'glb' || f === 'fbx' || f === '3ds') return true;
  if (f !== 'stl') return false;
  const n = Math.min(head.length, 1024);
  for (let i = 0; i < n; i++) { const c = head[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32)) return true; }
  return false;
}

/** complete: 見出しの終わり (ENDSEC;) まで読めたか (【追加 0.769】)。tooLong: 上限まで読んでも見出しが終わらなかった (【追加 0.822】) */
export interface StepHead { schema: string; name: string[]; desc: string[]; complete?: boolean; tooLong?: boolean }

/**
 * 【追加 0.769】ISO 10303-21 の文を、文字列 ('…' の '' を含む) と注釈 (/* … *\/) を見分けて ; で区切る。注釈は文から除く。
 * 0.766 までは見出しを正規表現で切り出し、説明の文字列の中の ENDSEC; や、FILE_NAME の文字列の中の ); で見出しが切れ、
 * 注釈の中の偽の HEADER を本物として読んだ (0.758 のレビューの STEP 見出し文字列内 ENDSEC・ファイル名内区切り・コメント内見出し)
 */
function p21Statements(t: string, from: number, max: number): { stmts: string[]; end: number } {
  const stmts: string[] = [];
  let cur = '', i = from;
  while (i < t.length && stmts.length < max) {
    const c = t[i];
    if (c === "'") {
      const st = i;
      for (i++; i < t.length; i++) { if (t[i] === "'") { if (t[i + 1] === "'") i++; else break; } }
      cur += t.slice(st, i + 1); i++; continue;
    }
    if (c === '/' && t[i + 1] === '*') { const e = t.indexOf('*/', i + 2); if (e < 0) { i = t.length; break; } cur += ' '; i = e + 2; continue; }
    if (c === ';') { stmts.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  return { stmts, end: i };
}

/** 先頭の文字から HEADER を読む。ISO 10303-21 でなければ null */
export function readStepHead(text: string): StepHead | null {
  const t = text.replace(/^﻿/, '');
  if (!/^\s*ISO-10303-21\s*;/.test(t)) return null;
  const head: StepHead = { schema: '', name: [], desc: [], complete: false };
  // 文で見る: ISO-10303-21; の次が HEADER; (決まりの位置)。その後 ENDSEC; までの文が見出しの項目
  const { stmts } = p21Statements(t, t.indexOf(';') + 1, 64);
  if (!/^HEADER$/i.test(stmts[0] || '')) return head;
  for (const s of stmts.slice(1)) {
    if (/^ENDSEC$/i.test(s)) { head.complete = true; break; }
    const m = /^(FILE_DESCRIPTION|FILE_NAME|FILE_SCHEMA)\s*\(([\s\S]*)\)$/i.exec(s);
    if (!m) continue;
    let args: unknown[];
    try { args = parseIfcArgs(m[2]); } catch { continue; }
    // 入れ子の並びを平たい字の並びにする
    const flat = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(flat) : [ifcValueText(v)];
    const k = m[1].toUpperCase();
    if (k === 'FILE_SCHEMA') head.schema = flat(args[0]).filter(Boolean).join(', ');
    else if (k === 'FILE_NAME') head.name = args.map(a => flat(a).filter(Boolean).join(', '));
    else head.desc = args.map(a => flat(a).filter(Boolean).join(', '));
  }
  return head;
}
/** SXF (P21) の図面か */
export const isSxfSchema = (schema: string) => /ASSOCIATIVE_DRAUGHTING/i.test(schema);
/** IFC か (拡張子が違っても中身で) */
export const isIfcSchema = (schema: string) => /^\s*IFC/i.test(schema);
/** 3D の形を持つ STEP の応用 (AP203・AP214・AP242 など) か。.p21 で来たものを 3D に回すのに使う */
export const isStep3dSchema = (schema: string) =>
  !isSxfSchema(schema) && /CONFIG_CONTROL_DESIGN|AUTOMOTIVE_DESIGN|AP203|AP214|AP242|MANAGED_MODEL_BASED_3D_ENGINEERING|AP209|STRUCTURAL_ANALYSIS_DESIGN|SHIP_STRUCTURES|PLANT_SPATIAL/i.test(schema);

/** ファイルの先頭から見出しを読む。読めなければ null (例外にしない) */
export async function readStepHeadOf(file: Blob): Promise<StepHead | null> {
  try {
    const u8 = new Uint8Array(await file.slice(0, STEP_HEAD_BYTES).arrayBuffer());
    const head = readStepHead(new TextDecoder('utf-8').decode(u8));
    // 【追加 0.769】見出しが長く、先頭の範囲で ENDSEC; まで届かなければ、上限まで広げて読み直す。0.766 までは 256 KiB で切り、
    // 長い説明を持つ .p21 の FILE_SCHEMA を読めず CAD の図面と見て開いた (0.758 のレビューの STEP 見出し読込上限)
    if (head && !head.complete && file.size > STEP_HEAD_BYTES) {
      const more = new Uint8Array(await file.slice(0, Math.min(file.size, STEP_HEAD_MAX_BYTES)).arrayBuffer());
      const h2 = readStepHead(new TextDecoder('utf-8').decode(more));
      // 【追加 0.822】上限まで読んでも見出しが終わらなければ、黙って CAD の図面に回さず、呼ぶ側が知らせられるようにする
      if (h2 && !h2.complete && file.size > STEP_HEAD_MAX_BYTES) h2.tooLong = true;
      return h2;
    }
    return head;
  } catch (e) {
    devLog('STEP の見出し', e);
    return null;
  }
}

let wasmPromise: Promise<Uint8Array> | null = null;
function wasmBytes() {   // STEP などを読む部品の WebAssembly を解いたもの (1 度だけ解いて使い回す)
  if (!wasmPromise) {
    wasmPromise = (async () => {
      return unpackGzipBase64(await wasmGz());   // 【変更 0.1562】common/base64 の 1 つを使う
    })();
    wasmPromise.catch(() => { wasmPromise = null; });
  }
  return wasmPromise;
}

export class StepReadError extends Error {}

/**
 * 【追加 0.822】ファイル全体を片ずつ読む。alive が偽になったら読むのをやめて null を返す。Blob.arrayBuffer() は途中で止められず、
 * 0.821 までは大きなファイルの読み込み中に別のファイルへ移っても、最後まで読んでから捨てた (0.758 のレビューの STEP 中断後読込継続)
 */
export async function readBlobAlive(file: { size: number; stream(): ReadableStream<Uint8Array> }, alive: () => boolean): Promise<ArrayBuffer | null> {
  let out = new Uint8Array(file.size), n = 0;
  // 【変更 0.1632】片ずつ読む繰り返しは common/reader-context の streamBytes (0.1631 までは同じ繰り返しをここに書いていた)
  const ok = await streamBytes(file, value => {
    if (n + value.length > out.length) { const x = new Uint8Array(Math.max(out.length * 2, n + value.length)); x.set(out.subarray(0, n)); out = x; }
    out.set(value, n);
    n += value.length;
  }, { before: alive });
  if (!ok) return null;
  return n === out.length ? out.buffer as ArrayBuffer : out.slice(0, n).buffer as ArrayBuffer;
}

/** 形を読む。alive が偽になったら Worker を止めて null を返す。読めなかったら StepReadError */
/** 【追加 0.1735】Worker からの結果を受け取れなかった (構造化複製を戻せなかった。大きな形でメモリーが足りないときなど) ときの知らせ。
 *  0.1734 までは onmessageerror を受けず、Promise が決まらないまま「読み込み中」で止まり、Worker も止めずに残った (CAD・TIFF の Worker は受けていた) */
export const MSG_ERROR = 'Worker からの結果を受け取れませんでした (メモリーが足りないかもしれません)';
export async function readStepGeometry(file: Blob, format: StepFormat, alive: () => boolean): Promise<StepGeom | null> {   // STEP・IGES・BREP を Worker で読んで形を返す (表示が替わってやめたら null)
  // 【追加 0.769】読み始める前にも、表示が替わっていないか見る (替わっていれば、ファイル全体を読まない)。部品の展開は次の表示でも使うので待つ
  // (0.758 のレビューの STEP 中断後読込継続)
  const d = await runStepWorker(file, format, alive);
  return d && d.geom ? d.geom : null;
}
/** 【追加 0.2241】STEP・IGES・BREP の Worker を動かす (readStepGeometry と縮小画像 readGeomThumb が使う。0.2240 までは readStepGeometry の中) */
async function runStepWorker(file: Blob, format: StepFormat, alive: () => boolean, thumb?: number): Promise<{ geom?: StepGeom; thumb?: ThumbPixels | null } | null> {
  if (!alive()) return null;
  const bin = await wasmBytes();
  if (!alive()) return null;
  const buf = await readBlobAlive(file, alive);
  if (!buf || !alive()) return null;
  const wasm = bin.slice().buffer;
  return runWorker(new StepWorker(), alive, { wasm, buffer: buf, format, thumb, kernels: thumb ? kernelsModule() : null }, [wasm, buf]);   // 【変更 0.10871】kernels = 縮小画像を描く計算の部品
}
/** 【追加 0.2241】読み取りの Worker に頼んで、答え ({ok: true, …}) を返す。alive が偽になったら Worker を止めて null。読めなかったら StepReadError。
 *  0.2240 までは STEP と 3D メッシュに同じ 15 行の写しがあった */
function runWorker<T>(w: Worker, alive: () => boolean, msg: object, transfer: Transferable[]): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    const timer = setInterval(() => { if (!alive()) { clearInterval(timer); w.terminate(); resolve(null); } }, 200);
    const end = () => { clearInterval(timer); w.terminate(); };
    w.onmessage = (e: MessageEvent) => {
      end();
      const d = e.data as { ok: boolean; error?: string };
      if (d.ok) resolve(d as T);
      else reject(new StepReadError(d.error || ''));
    };
    w.onerror = (e: ErrorEvent) => { end(); e.preventDefault(); reject(new StepReadError(e.message || 'Worker の失敗')); };
    w.onmessageerror = () => { end(); reject(new StepReadError(MSG_ERROR)); };   // 【追加 0.1735】
    w.postMessage(msg, transfer);
  });
}

/** 【追加 0.1168】3D メッシュの読み取りの結果。notes は読み取りの知らせ (単位の推定・読まなかった部分など) */
export interface MeshRead { geom: StepGeom; notes: string[]; info: Record<string, string | number> }
/** 【追加 0.1168】同じフォルダの関係ファイル。mtl は OBJ の材質 (.mtl の文字)、externals は glTF の外部の .bin・画像 (uri → 中身) */
export interface MeshExtras { mtl?: string | null; externals?: Record<string, Uint8Array> | null }

/** 【追加 0.1168】3D メッシュを読む (Worker の中で)。alive が偽になったら Worker を止めて null を返す。読めなかったら StepReadError */
// 【変更 0.8461】format: 拡張子から決めた形式 (中身で見分けられないときの手がかり。途中で切れたバイナリの STL)
export async function readMeshGeometry(file: Blob, alive: () => boolean, extras?: MeshExtras | null, format?: StepFormat | null): Promise<MeshRead | null> {
  const d = await runMeshWorker(file, alive, extras, 0, format);
  return d && d.geom ? { geom: d.geom, notes: d.notes || [], info: d.info || {} } : null;
}
async function runMeshWorker(file: Blob, alive: () => boolean, extras?: MeshExtras | null, thumb?: number, hint?: StepFormat | null) {   // 3D メッシュの Worker を動かす (thumb を渡すと、縮小画像も Worker の中で描く)
  if (!alive()) return null;
  const buf = await readBlobAlive(file, alive);
  if (!buf || !alive()) return null;
  return runWorker<{ geom?: StepGeom; notes?: string[]; info?: Record<string, string | number>; thumb?: ThumbPixels | null }>(new MeshWorker(), alive,
    { buffer: buf, mtl: extras?.mtl ?? null, externals: extras?.externals ?? null, thumb, hint: hint ?? null, kernels: kernelsModule() }, [buf]);   // 【変更 0.9791】kernels = 計算の部品 (メッシュの組み立て)
}

/**
 * 【追加 0.2241】一覧の縮小画像: STEP・IGES・BREP・3D メッシュを Worker で読み、Worker の中で size × size の画素に描いて受け取る
 * (形は本体へ戻さない。common/geom-thumb)。形が無ければ null、やめたら null、読めなければ StepReadError
 */
export async function readGeomThumb(file: Blob, format: StepFormat, size: number, alive: () => boolean, extras?: MeshExtras | null): Promise<ThumbPixels | null> {
  const d = isMeshFormat(format) ? await runMeshWorker(file, alive, extras, size, format) : await runStepWorker(file, format, alive, size);
  return d && d.thumb ? d.thumb : null;
}
