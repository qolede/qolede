// =================================================================================================
// 【追加 0.756】STEP・IGES・BREP と 3D メッシュ (glTF・OBJ・STL など) の 3D と部品の木 (StepView。TextView の「3D・部品」)。
// 並びは IFC (formats/ifc/ifc-view) と同じ: 左に組み立ての木、真ん中に 3D (formats/ifc/ifc-gl の IfcGl をそのまま使う)、右に概要・選んだ部品。
// 形は Worker が作る (formats/step/step-read。STEP・IGES・BREP は occt-import-js、メッシュは src/mesh)。木で選んだ部品が光り、3D でクリックした部品を木で選ぶ。
// 中身はすべて textContent で入れる (HTML として読まない)。
// =================================================================================================
import { STEP_AUTO_BYTES, STEP_FILE_BYTES, IFC_TREE_PAGE } from '../../../common/limits';
import type { StepGeom, StepNode } from '../../../occt/convert';
import type { IfcRow } from '../ifc/ifc-read';
import { IfcGl } from '../ifc/ifc-gl';
import { addGeomLoadButton, eyeSpan, propTable, setEye, toggleHidden, treeSetOpen } from '../ifc/ifc-view';   // 【追加 0.2281】木の開け閉めと属性の表 (48 回目のレビュー RF2)
import { isIfcSchema, isMeshFormat, isSxfSchema, readMeshGeometry, readStepGeometry, readStepHeadOf, type StepFormat, STEP_FORMAT_NAME, type StepHead, StepReadError } from './step-read';
import type { MeshExtras } from './step-read';
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { GsView } from '../points/gs-view';   // 【追加 0.11202】
import { htmlEl } from '../../../common/text/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { loadMeshTextures, textureNotes } from './mesh-texture';   // 【追加 0.2062】

// 【変更 0.769】BREP は単位を持たないので、数値のまま単位を付けない。0.766 までは BREP にも mm・m を付け、同じ概要の「単位なし」と食い違った
// (0.758 のレビューの BREP 寸法単位)
const mm = (v: number) => StepView.format === 'brep' ? v.toLocaleString('ja-JP', { maximumFractionDigits: 3 })
  : (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + ' m' : v.toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + ' mm');

interface Row { node: StepNode; parent: number; path: string; kids?: number[] }   // 部品の一覧の 1 行

// 【追加 0.1168】3D メッシュの見出しの名前 (src/mesh の info の名前 → 概要の欄の名前)。ここに無い名前は出さない
const MESH_INFO: [string, string][] = [
  ['format', '形式'], ['variant', '書き方'], ['version', '版'], ['generator', '作成ソフト'], ['application', '作成ソフト'], ['creator', '作成元'],
  ['copyright', '著作権'], ['header', '見出し'], ['comment', '注釈'], ['units', '元の単位'], ['unitAssumption', '単位の見立て'], ['upAxis', '上の向き'],
  ['materials', '材質の数'], ['mtllib', '材質ファイル (mtllib)'], ['objects', 'オブジェクトの数'], ['models', 'モデルの数'], ['meshes', 'メッシュの数'],
];
function meshValue(k: string, v: string | number): string {   // 3D メッシュの情報の値を画面に出す文字にする
  if (typeof v === 'number') return v.toLocaleString('ja-JP');
  if (k === 'variant') return v === 'ascii' ? '文字 (ASCII)' : v === 'binary' ? '2 進' : v;
  if (k === 'upAxis') {
    const a = /^([+-]?)([XYZ])/.exec(v);
    if (!a) return v;
    return a[1] + a[2] + ' 軸' + (/convert/.test(v) ? ' (Z 軸が上になるよう回して表示)' : /assum/.test(v) ? ' (見立て。ファイルに向きの情報が無い)' : '');
  }
  return v;
}

export const StepView = {
  host: null as HTMLElement | null,
  wrap: null as HTMLElement | null,
  tree: null as HTMLElement | null,
  side: null as HTMLElement | null,
  info: null as HTMLElement | null,
  gl: null as IfcGl | null,
  geom: null as StepGeom | null,
  head: null as StepHead | null,
  file: null as Blob | null,
  format: 'step' as StepFormat,
  extras: null as (() => Promise<MeshExtras | null>) | null,   // 【追加 0.1168】3D メッシュの関係ファイル (OBJ の .mtl・glTF の .bin) を同じフォルダから読む口
  textureFile: null as ((name: string) => Blob | null) | null,   // 【追加 0.2062】貼る画像を名前で同じフォルダから探す口
  meshInfo: null as Record<string, string | number> | null,   // 【追加 0.1168】3D メッシュの読み取りの見出し (形式・作成ソフト・単位など)
  nodes: [] as Row[],                       // 木の行の番号 → 部品
  top: [] as number[],                      // 一番上の行
  rows: new Map<number, HTMLElement>(),
  sel: null as number | null,
  fontSize: 13,
  seq: 0,
  back: null as (() => void) | null,   // 【追加 0.6073】
  /* 【追加 0.11202】Gaussian Splatting の GLB を開く口 (点群の画面 PointView が起動のときに置く。step-view が point-view を読むと輪になるため) */
  openGaussian: null as ((host: HTMLElement, file: File, alive: () => boolean) => void) | null,
  // STEP・IGES など (OCCT で形状にするもの) を開いて木と 3D を出す
  async show(host: HTMLElement, file: Blob, format: StepFormat, alive: () => boolean, note: (m: string[]) => void, extras?: () => Promise<MeshExtras | null>, textureFile?: (name: string) => Blob | null, back?: () => void) {
    StepView.dispose();
    const seq = StepView.seq;
    // 【追加 0.11202】KHR_gaussian_splatting を使う GLB は、メッシュではなく 3D Gaussian Splatting の画面 (点群の画面の入口) で開く
    if (format === 'glb' && file instanceof File) {
      const gaussian = await GsView.sniff(file);
      if (!alive() || seq !== StepView.seq) return;   // 調べている間に次のファイルが開かれた
      if (gaussian) {
        if (StepView.openGaussian) { host.textContent = ''; StepView.openGaussian(host, file, alive); }
        return;
      }
    }
    StepView.back = back || null;   // 【追加 0.6073】点群の画面から開いたとき (面のある PLY) の「点群」に戻る
    StepView.extras = extras || null;
    StepView.textureFile = textureFile || null;
    const ok = () => alive() && seq === StepView.seq;   // この表示がまだ続いているか
    host.textContent = '';
    host.classList.add('md-map');
    StepView.host = host;
    StepView.file = file;
    StepView.format = format;
    const wrap = htmlEl('div', 'ifc-wrap');
    wrap.style.fontSize = StepView.fontSize + 'px';
    host.appendChild(wrap);
    StepView.wrap = wrap;
    const head = format === 'step' ? await readStepHeadOf(file) : null;
    if (!ok()) return;
    StepView.head = head;
    if (head && isSxfSchema(head.schema)) {   // SXF の P21 を .stp で受け取ったとき。形は図面の読み取り (拡張子 .p21) で見る
      wrap.appendChild(htmlEl('div', 'ifc-msg', 'このファイルは SXF の図面 (P21、FILE_SCHEMA が ' + head.schema + ') です。3D のモデルではないので、ここでは描きません。拡張子を .p21 にすると図面として見られます。「文字」で中身を見られます。'));
      return;
    }
    if (head && isIfcSchema(head.schema)) {
      wrap.appendChild(htmlEl('div', 'ifc-msg', 'このファイルは IFC (FILE_SCHEMA が ' + head.schema + ') です。拡張子を .ifc にすると、IFC の 3D・階層で見られます。「文字」で中身を見られます。'));
      return;
    }
    StepView.layout();
    if (file.size > STEP_FILE_BYTES) {
      StepView.say('ファイルが大きすぎるので形状は読みません (' + mbText(STEP_FILE_BYTES) + ' まで)。「文字」で中身を見られます');
      return;
    }
    if (file.size <= STEP_AUTO_BYTES) { void StepView.load(ok, note); return; }
    StepView.say('大きなファイル (' + mbText(file.size) + ') なので、形状はまだ読んでいません。読むのに時間とメモリを使います');
    if (StepView.info?.parentElement) addGeomLoadButton(StepView.info, () => void StepView.load(ok, note));   // 【変更 0.5141】文の下に置く
  },
  say(t: string) { if (StepView.info) StepView.info.textContent = t; },
  // 帯・木・属性の欄を並べる
  layout() {
    const wrap = StepView.wrap;
    if (!wrap) return;
    wrap.textContent = '';
    const bar = htmlEl('div', 'ifc-bar');
    // 道具の欄にボタンを作る
    const btn = (t: string, fn: () => void) => { const b = htmlEl('button', '', t) as HTMLButtonElement; b.type = 'button'; b.addEventListener('click', fn); bar.appendChild(b); return b; };
    btn('概要', () => StepView.select(null));
    btn('全体を見る', () => { if (StepView.gl) { StepView.gl.touched = false; StepView.gl.refit(); } });   // 視点を最初に戻し、全体が入るようにする
    btn('選んだ部品へ寄る', () => StepView.focusSel());
    const back = StepView.back;
    if (back) btn('点群に戻る', back).title = '点群の 3D に戻る (点・色・測定・断面など)';   // 【追加 0.6073】
    const body = htmlEl('div', 'ifc-body');
    const tree = htmlEl('div', 'ifc-tree');
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', STEP_FORMAT_NAME[StepView.format] + ' の部品');
    tree.tabIndex = 0;
    tree.addEventListener('click', StepView.onClick);
    tree.addEventListener('keydown', StepView.onKey);
    const glBox = htmlEl('div', 'ifc-gl');
    StepView.info = htmlEl('div', 'ifc-gl-info');
    StepView.info.setAttribute('role', 'status');
    glBox.appendChild(StepView.info);
    const side = htmlEl('div', 'ifc-side');
    side.tabIndex = 0;
    body.append(tree, glBox, side);
    wrap.append(bar, body);
    StepView.tree = tree;
    StepView.side = side;
    StepView.select(null);
  },
  // 形状を Worker で三角形にして 3D に出し、部品の木を作る
  async load(ok: () => boolean, note: (m: string[]) => void) {
    const file = StepView.file, info = StepView.info;
    if (!file || !info) return;
    const what = STEP_FORMAT_NAME[StepView.format];
    const gl = new IfcGl(info.parentElement as HTMLElement, info);
    if (!gl.ready) {
      StepView.say(GlNote.unavailable('形状', gl.err));   // 【変更 0.1017】
      gl.dispose();
      return;
    }
    gl.canvas.setAttribute('aria-label', what + ' の形状の 3D');
    StepView.gl = gl;
    const t0 = performance.now();
    // 【修正 0.886】表示が替わったら経過の書き換えをやめる。0.885 までは、前の読み込みが部品の展開やファイルの読みを待つ間、
    // 次に開いた BREP などの状態欄を古い経過で書き換えた (0.822 の追加レビューの STEP 旧タイマー表示上書き)
    const tick = setInterval(() => {
      if (!ok()) { clearInterval(tick); return; }
      StepView.say(what + ' を読んでいます… ' + Math.round((performance.now() - t0) / 1000) + ' 秒 (大きなファイルは数十秒かかります)');
    }, 1000);
    StepView.say(what + ' を読んでいます…');
    let geom: StepGeom | null = null;
    const mesh = isMeshFormat(StepView.format);
    const meshNotes: string[] = [];
    try {
      if (mesh) {   // 【追加 0.1168】3D メッシュは src/mesh で読む (OBJ の材質・glTF の外部の .bin は同じフォルダから)
        let ex: MeshExtras | null = null;
        try { ex = StepView.extras ? await StepView.extras() : null; } catch (e) { console.warn('関係ファイルの読み取り:', e); }
        if (!ok()) { clearInterval(tick); return; }
        const r = await readMeshGeometry(file, ok, ex, StepView.format);   // 【変更 0.8461】形式の手がかり
        if (r && ok()) { geom = r.geom; meshNotes.push(...r.notes); StepView.meshInfo = r.info; }
      } else geom = await readStepGeometry(file, StepView.format, ok);
    } catch (e) {
      clearInterval(tick);
      if (!ok()) return;
      console.warn(what + ' の読み取り:', e);
      const why = e instanceof StepReadError && !e.message ? '' : ' (' + ((e as Error).message || e) + ')';
      StepView.say(what + ' ファイルを読み取れませんでした。対応していない作りか、ファイルが壊れている可能性があります' + why + '。「文字」で中身を見られます');
      return;
    }
    clearInterval(tick);
    if (!geom || !ok()) return;
    StepView.geom = geom;
    gl.reserve(geom.parts.length + 1);
    for (const p of geom.parts) if (p.tris) gl.grow(p.box[0], p.box[1], p.box[2], p.box[3], p.box[4], p.box[5]);
    for (const b of geom.batches) gl.addBatch(b);
    geom.batches = [];   // 頂点は GPU に渡したので持たない
    gl.onPick = ord => StepView.select(ord < 0 ? null : StepView.rowOfMesh(ord));
    gl.onVis = () => StepView.refreshEyes();   // 【追加 0.10811】
    gl.selBox = () => StepView.sel === null ? null : StepView.boxOf(Array.from(StepView.meshesUnder(StepView.sel)));   // 【追加 0.10812】
    gl.refit();
    StepView.buildTree();
    StepView.select(null);
    const shown = geom.parts.filter(p => p.tris).length;
    StepView.say(shown.toLocaleString('ja-JP') + ' 部品 ・ ' + geom.tris.toLocaleString('ja-JP') + ' 三角形 ・ ' + ((performance.now() - t0) / 1000).toFixed(1) + ' 秒 ・ ドラッグで回す、Shift+ドラッグで動かす、ホイールで拡大縮小、クリックで選ぶ');
    const notes: string[] = [];
    if (!geom.tris) notes.push(what + ' の中に面にできる形がありませんでした (線や点だけのファイル、または対応していない作り)');
    if (geom.rest) notes.push('三角形が多いため、' + geom.rest.toLocaleString('ja-JP') + ' 部品は読んでいません');
    if (StepView.format === 'brep') notes.push('BREP は単位を持たないため、ファイルの数値のまま描いています');
    notes.push(...meshNotes);
    if (notes.length) note(notes);
    // 【追加 0.2062】貼る画像 (テクスチャー) は形を描いた後で読み、届いたものから貼る
    const texs = geom.textures;
    geom.textures = undefined;
    if (texs?.length) {
      const rep = await loadMeshTextures(texs, gl, StepView.textureFile, () => ok() && StepView.gl === gl);
      const tn = textureNotes(rep);
      if (tn.length && ok() && StepView.gl === gl) note(tn);
    }
  },
  // ---- 木 ----
  buildTree() {
    const g = StepView.geom, tree = StepView.tree;
    if (!g || !tree) return;
    StepView.nodes = [];
    StepView.rows = new Map();
    tree.textContent = '';
    // 名前の無い根 (occt-import-js は必ず空の根を作る) は飛ばして、その子を並べる
    const top = !g.tree.name && !g.tree.meshes.length ? g.tree.children : [g.tree];
    StepView.top = top.map(n => StepView.add(n, -1));
    StepView.fill(tree, StepView.top, 0);
    if (StepView.top.length === 1) StepView.setOpen(StepView.top[0], true);   // 組み立ての一番上は開いておく
  },
  add(node: StepNode, parent: number) {   // 木に部品を足し、その子も足す
    const id = StepView.nodes.length;
    const pname = parent >= 0 ? StepView.nodes[parent].path + ' › ' : '';
    StepView.nodes.push({ node, parent, path: pname + StepView.label(node) });
    return id;
  },
  label(n: StepNode) {   // 部品の名前 (無ければ形の名前など)
    const g = StepView.geom;
    if (n.name) return n.name;
    if (n.meshes.length === 1 && g && g.parts[n.meshes[0]].name) return g.parts[n.meshes[0]].name;
    return '(名前なし)';
  },
  kids(id: number) {   // 部品 id の子の番号 (初めて見るときに作る)
    const r = StepView.nodes[id];
    if (!r) return [] as number[];
    if (!r.kids) {
      // 子の組み立てと、この行の部品 (形) を子として並べる。部品が 1 つだけで子が無ければ、行そのものが部品
      const k: number[] = r.node.children.map(c => StepView.add(c, id));
      if (r.node.meshes.length > 1 || (r.node.meshes.length && r.node.children.length)) {
        for (const m of r.node.meshes) k.push(StepView.add({ name: '', meshes: [m], children: [] }, id));
      }
      r.kids = k;
    }
    return r.kids;
  },
  hasKids(id: number) {   // 開ける部品か
    const n = StepView.nodes[id].node;
    return n.children.length > 0 || n.meshes.length > 1 || (n.meshes.length > 0 && n.children.length > 0);
  },
  fill(box: HTMLElement, ids: number[], from: number) {   // 子の行を from から 1 ページ分作る
    const end = Math.min(ids.length, from + IFC_TREE_PAGE);
    for (let i = from; i < end; i++) box.appendChild(StepView.row(ids[i]));
    if (end < ids.length) {
      const more = htmlEl('button', 'ifc-more', '続きを出す (残り ' + (ids.length - end).toLocaleString('ja-JP') + ' 件)') as HTMLButtonElement;
      more.type = 'button';
      more.addEventListener('click', () => { more.remove(); StepView.fill(box, ids, end); });
      box.appendChild(more);
    }
  },
  row(id: number) {   // 部品の行を作る
    const r = StepView.nodes[id];
    const n = htmlEl('div', 'ifc-n');
    n.dataset.id = String(id);
    n.setAttribute('role', 'treeitem');
    const h = htmlEl('div', 'ifc-h');
    const kids = StepView.hasKids(id);
    h.appendChild(htmlEl('span', 'ifc-tg', kids ? '▸' : ''));
    h.appendChild(eyeSpan());   // 【追加 0.10811】
    h.appendChild(htmlEl('span', 'ifc-ty', kids ? '組立' : '部品'));
    h.appendChild(htmlEl('span', 'ifc-name', StepView.label(r.node)));
    if (kids) n.setAttribute('aria-expanded', 'false');
    n.appendChild(h);
    StepView.rows.set(id, n);
    StepView.eyeOf(id, n);   // 【追加 0.10811】
    return n;
  },
  /* 【追加 0.10811】行の目の印 (配下の形のある部品のうち隠した数) */
  eyeOf(id: number, row: HTMLElement) {
    const gl = StepView.gl, g = StepView.geom;
    if (!gl || !g) return;
    let total = 0, hid = 0;
    for (const o of StepView.meshesUnder(id)) if (g.parts[o]?.tris) { total++; if (gl.isHidden(o)) hid++; }
    setEye(row, total, hid);
  },
  refreshEyes() { for (const [id, row] of StepView.rows) StepView.eyeOf(id, row); },   // 目の印をすべて今の表示に合わせる
  setOpen(id: number, open: boolean) {   // 部品の行を開く・閉じる
    treeSetOpen(StepView.rows, id, open, box => StepView.fill(box, StepView.kids(id), 0));   // 【変更 0.2281】IfcView と分け合う (48 回目のレビュー RF2)
  },
  onClick(ev: Event) {   // 木の行を押したとき
    const t = ev.target as HTMLElement;
    const h = t.closest && t.closest('.ifc-h');
    if (!h) return;
    const n = h.parentElement as HTMLElement;
    const id = Number(n.dataset.id);
    if (t.classList.contains('ifc-tg')) { StepView.setOpen(id, n.getAttribute('aria-expanded') !== 'true'); return; }
    if (t.classList.contains('ifc-eye')) { if (StepView.gl && t.textContent) toggleHidden(StepView.gl, Array.from(StepView.meshesUnder(id))); return; }   // 【追加 0.10811】
    if (n.hasAttribute('aria-expanded') && StepView.sel === id) StepView.setOpen(id, n.getAttribute('aria-expanded') !== 'true');
    StepView.select(id);
  },
  // 木を矢印のキーで動く (上下で行、左右で閉じる・開く)
  onKey(ev: KeyboardEvent) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const tree = StepView.tree;
    if (!tree) return;
    const cur = StepView.sel === null ? null : StepView.rows.get(StepView.sel) || null;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      if (cur && StepView.sel !== null) {
        const open = cur.getAttribute('aria-expanded') === 'true';
        if (ev.key === 'ArrowRight' && !open) StepView.setOpen(StepView.sel, true);
        else if (ev.key === 'ArrowLeft' && open) StepView.setOpen(StepView.sel, false);
        else if (ev.key === 'ArrowLeft') { const p = StepView.nodes[StepView.sel].parent; if (p >= 0) StepView.select(p); }
      }
      return;
    }
    const vis = Array.from(tree.querySelectorAll('.ifc-n')).filter(n => (n as HTMLElement).offsetParent !== null) as HTMLElement[];
    const i = cur ? vis.indexOf(cur) : -1;
    const nx = vis[ev.key === 'ArrowDown' ? i + 1 : Math.max(0, i - 1)];
    if (nx) StepView.select(Number(nx.dataset.id));
  },
  /* 部品 (ord) の行。木を開いて作る */
  rowOfMesh(ord: number): number | null {
    const g = StepView.geom;
    if (!g) return null;
    // 木の行をたどって、この部品を持つ一番深い行を探す (開いていない所は、ここで行を作る)
    const find = (ids: number[]): number | null => {
      for (const id of ids) {
        if (!StepView.meshesUnder(id).has(ord)) continue;
        const k = StepView.hasKids(id) ? find(StepView.kids(id)) : null;
        return k === null ? id : k;
      }
      return null;
    };
    return find(StepView.top);
  },
  meshesUnder(id: number) {   // 部品の下にある形の番号
    const out = new Set<number>(), st = [StepView.nodes[id].node];
    while (st.length) { const n = st.pop() as StepNode; for (const m of n.meshes) out.add(m); for (const c of n.children) st.push(c); }
    return out;
  },
  // 選んだ部品の行が出るまで、上から親を開く
  reveal(id: number) {
    const path: number[] = [];
    for (let p = StepView.nodes[id].parent; p >= 0; p = StepView.nodes[p].parent) path.unshift(p);
    // 【修正 0.875】IFC の木 (0.826) と同じに、上から 1 段ずつ、親を開き、その段の行がまだ無ければ「続きを出す」を押して出してから下る。
    // 0.874 までは、いちばん下の親の続きしか出さず、最上段は続きを出さなかったので、選んだ部品やその先祖が続きの後ろ (同じ親の子が
    // IFC_TREE_PAGE を超えた後ろ) にあると、行が出ず選んだ印も付かなかった (0.848 のレビュー B3)
    const chain = [...path, id];
    for (let k = 0; k < chain.length; k++) {
      if (k > 0) StepView.setOpen(chain[k - 1], true);
      if (StepView.rows.has(chain[k])) continue;
      const box = k === 0 ? StepView.tree : StepView.rows.get(chain[k - 1])?.querySelector(':scope > .ifc-k') as HTMLElement | null | undefined;
      if (!box) break;
      for (let more = box.querySelector(':scope > .ifc-more') as HTMLElement | null; more && !StepView.rows.has(chain[k]); more = box.querySelector(':scope > .ifc-more') as HTMLElement | null) more.click();
      if (!StepView.rows.has(chain[k])) break;
    }
    return StepView.rows.get(id) || null;
  },
  // 選んだ部品の情報を欄に出し、3D でも色を付ける (null なら概要)
  select(id: number | null) {
    const side = StepView.side;
    if (!side) return;
    if (StepView.sel !== null) StepView.rows.get(StepView.sel)?.classList.remove('ifc-sel');
    StepView.sel = id;
    side.textContent = '';
    side.scrollTop = 0;
    const ords = id === null ? [] : Array.from(StepView.meshesUnder(id));
    if (StepView.gl) StepView.gl.setSelected(ords);
    if (id === null) { StepView.overview(side); return; }
    const row = StepView.reveal(id);
    if (row) { row.classList.add('ifc-sel'); (row.querySelector(':scope > .ifc-h') as HTMLElement).scrollIntoView({ block: 'nearest' }); }
    const r = StepView.nodes[id], g = StepView.geom;
    side.appendChild(htmlEl('h3', 'ifc-title', StepView.label(r.node)));
    side.appendChild(htmlEl('div', 'ifc-path', r.path));
    const rows: IfcRow[] = [];
    if (g) {
      const ps = ords.map(o => g.parts[o]).filter(p => p?.tris);
      rows.push({ name: '部品の数', value: ps.length.toLocaleString('ja-JP') });
      rows.push({ name: '三角形の数', value: ps.reduce((a, p) => a + p.tris, 0).toLocaleString('ja-JP') });
      const b = StepView.boxOf(ords);
      if (b) rows.push({ name: '外形 (幅 × 奥行 × 高さ)', value: [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(mm).join(' × ') });
      if (ps.length === 1) {
        const p = ps[0];
        if (p.name) rows.push({ name: '形の名前', value: p.name });
        rows.push({ name: '面の数', value: p.faces.toLocaleString('ja-JP') });
        rows.push({ name: '色 (RGB)', value: p.color ? p.color.map(v => Math.round(v * 255)).join(', ') : '指定なし (既定の灰色で描いています)' });
      }
    }
    side.appendChild(StepView.table(rows));
  },
  boxOf(ords: number[]) {   // 形の集まりを囲む箱 (無ければ null)
    const g = StepView.geom;
    if (!g) return null;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const o of ords) {
      const p = g.parts[o];
      if (!p || !p.tris) continue;
      for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], p.box[i]); b[i + 3] = Math.max(b[i + 3], p.box[i + 3]); }
    }
    return b[3] >= b[0] ? b : null;
  },
  focusSel() {   // 選んだ部品へ寄る
    const gl = StepView.gl;
    if (!gl || StepView.sel === null) return;
    const b = StepView.boxOf(Array.from(StepView.meshesUnder(StepView.sel)));
    if (!b) return;
    gl.focus(b);
    gl.touched = true;
  },
  // 文書の概要 (見出しの情報・部品の数・三角形の数・範囲) を欄に出す
  overview(side: HTMLElement) {
    const what = STEP_FORMAT_NAME[StepView.format], head = StepView.head, g = StepView.geom, file = StepView.file;
    side.appendChild(htmlEl('h3', 'ifc-title', what + ' の概要'));
    const rows: IfcRow[] = [];
    const add = (name: string, v: string | undefined) => { if (v && v.trim()) rows.push({ name, value: v }); };   // 値のある行だけを表に足す
    if (head) {
      add('スキーマ (FILE_SCHEMA)', head.schema);
      add('ファイル名', head.name[0]); add('作成日時', head.name[1]); add('作成者', head.name[2]); add('組織', head.name[3]);
      add('処理系', head.name[4]); add('作成元', head.name[5]); add('承認', head.name[6]);
      add('説明', head.desc[0]);
    }
    if (file) add('大きさ', file.size.toLocaleString('ja-JP') + ' バイト');
    const mi = StepView.meshInfo;
    if (mi) for (const [k, label] of MESH_INFO) { const v = mi[k]; if (v !== undefined && v !== '') add(label, meshValue(k, v)); }
    if (g) {
      add('部品の数', g.parts.filter(p => p.tris).length.toLocaleString('ja-JP'));
      add('三角形の数', g.tris.toLocaleString('ja-JP'));
      const b = StepView.boxOf(g.parts.map(p => p.ord));
      if (b) add('外形 (幅 × 奥行 × 高さ)', [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(mm).join(' × '));
      add('単位', StepView.format === 'brep' ? 'ファイルの数値のまま (BREP は単位を持たない)' : 'mm にそろえて表示');
    }
    side.appendChild(StepView.table(rows));
    side.appendChild(htmlEl('div', 'ifc-none', StepView.format === 'ply'
      ? '面 (face) を三角形にして描いています (Qolédé の読み取り)。色は面の色、無ければ頂点の色の平均です。テクスチャーは貼りません。'   // 【追加 0.6073】
      : isMeshFormat(StepView.format)
      // 【変更 0.5541】テクスチャーは 0.2062 から貼っている (同じフォルダに画像があれば)。0.5531 まではこの説明が「描かず、材質の色で塗っています」のままだった
      ? '形は ezpzfile-cad (MIT) の読み取りを写したもので三角形にしています。貼る画像 (テクスチャー) は、同じフォルダにあれば貼り、無ければ材質の色で塗っています。'
      : '形は occt-import-js (Open CASCADE Technology) で三角形にしています。曲面は細かな三角形で近似しています。'));
  },
  table(rows: IfcRow[]) { return propTable(rows); },   // 【変更 0.2281】IfcView と分け合う (48 回目のレビュー RF2)
  zoomBy(f: number) {   // 文字の大きさを変える (9〜32)
    const s = Math.round(StepView.fontSize * f);
    StepView.fontSize = Math.max(9, Math.min(32, s === StepView.fontSize ? s + (f > 1 ? 1 : -1) : s));
    if (StepView.wrap) StepView.wrap.style.fontSize = StepView.fontSize + 'px';
  },
  fit() {   // 全体を見る向きと文字の大きさを元に戻す
    if (StepView.gl) { StepView.gl.touched = false; StepView.gl.refit(); }
    StepView.fontSize = 13;
    if (StepView.wrap) StepView.wrap.style.fontSize = '13px';
  },
  dispose() {   // STEP の表示を片付ける
    StepView.seq++;
    if (StepView.gl) { StepView.gl.dispose(); StepView.gl = null; }
    if (StepView.host) StepView.host.classList.remove('md-map');
    StepView.back = null;
    StepView.host = null; StepView.wrap = null; StepView.tree = null; StepView.side = null; StepView.info = null;
    StepView.geom = null; StepView.head = null; StepView.file = null; StepView.meshInfo = null; StepView.extras = null; StepView.textureFile = null; StepView.nodes = []; StepView.top = []; StepView.rows = new Map(); StepView.sel = null;
  }
};
