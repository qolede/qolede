// 【追加 0.11321】0.11311 までの folder-scan.ts の、ファイルに付く記録を近い XML のものにする所 (strongMeta・strongNear) と、管理ファイルごとの
// 「書かれたファイルが見つかったフォルダ」の数え (xmlFileDirs)、無いファイルの行の置き場 (phantoms) を、そのまま 1 つの入れ物にした凍結した控え。
// 書き換えたのは、メモリー上の変数をクラスの欄にしたことだけ。いまは rust/kernels の scan_meta.rs の scan_claim・scan_phantom (突き合わせは wasm-kernels-claim.test.ts)
export interface ClaimFile { name: string; customPath?: string | null }
export class ClaimRef {
  strongMeta = new Set<string>();
  strongNear = new Map<string, number>();
  xmlFileDirs = new Map<string, Map<string, number>>();
  seen = new Set<string>();
  existing: Set<string>;
  constructor(public files: ClaimFile[]) { this.existing = new Set(files.map(f => (f.customPath || f.name).toLowerCase())); }
  /** true = 記録を付ける (folder-scan.ts では、false なら continue) */
  claim(at: number, strong: boolean, xmlKey: string, xmlDirLower: string): boolean {
    const actualFile = this.files[at];
    const actualFilePath = (actualFile.customPath || actualFile.name).toLowerCase();
    if (strong) {
      const dir = (actualFile.customPath || actualFile.name).replace(/[^/]*$/, '');
      let m = this.xmlFileDirs.get(xmlKey);
      if (!m) this.xmlFileDirs.set(xmlKey, m = new Map());
      m.set(dir, (m.get(dir) || 0) + 1);
    }
    if (strong) {
      const near = actualFilePath.startsWith(xmlDirLower) ? xmlDirLower.length : -1, had = this.strongNear.get(actualFilePath);
      if (had !== undefined && near < had) return false;
      this.strongNear.set(actualFilePath, near);
      this.strongMeta.add(actualFilePath);
    }
    else if (this.strongMeta.has(actualFilePath)) return false;
    return true;
  }
  phantom(xmlKey: string, xmlDir: string, rel: string): { name: string; path: string } | null {
    const parts = rel.split('/').map(x => x.trim()).filter(x => x && x !== '.' && x !== '..');
    const name = parts.pop() || rel;
    let dir = xmlDir;
    if (parts.length) dir = xmlDir + parts.join('/') + '/';
    else {
      const d = this.xmlFileDirs.get(xmlKey);
      if (d?.size) dir = [...d.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }
    const p = dir + name, key = p.toLowerCase();
    if (this.seen.has(key) || this.existing.has(key)) return null;
    this.seen.add(key);
    return { name, path: p };
  }
}
