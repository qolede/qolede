// 一覧の縮小画像が読み込んでいる最中の .doc は、同じ文書を開いた表示でその読み込み結果を使う。
// .doc の読み込み (旧形式の読みと組み版) は大きな文書で約 9 秒かかり、縮小画像の分と表示の分を別々に走らせると表示が倍近く待たされる。
export interface DocSlot { file: File; load: Promise<any>; claimed: boolean; }   // load: @silurus/ooxml の DocxDocument (型の宣言が無い)
let slot: DocSlot | null = null;
export const DocShare = {
  /* 縮小画像の側: 読み込みを始めたら知らせる */
  offer(file: File, load: Promise<any>): DocSlot {
    return (slot = { file, load, claimed: false });
  },
  /* 表示の側: 同じ文書を読み込み中なら受け取る (受け取った側が destroy する) */
  claim(file: File): Promise<any> | null {
    if (!slot || slot.file !== file || slot.claimed) return null;
    slot.claimed = true;
    return slot.load;
  },
  /* 縮小画像の側: 使い終えた。表示の側が受け取っていなければ true (縮小画像の側が destroy する) */
  end(s: DocSlot): boolean {
    if (slot === s) slot = null;
    return !s.claimed;
  },
};
