// 【凍結 0.11262】0.11261 の src/cad-engine/dwg-helpers.ts の parseHandlesSectionTs (0.6990 までの parseHandlesSection) の写し。
//   本体からは使わず、直さない。本体は rust/kernels の dwg_handles だけで読む
export function parseHandlesSectionTs(data: Uint8Array, objMap: Map<bigint, number>) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 0;
    while (pos < data.length) {
      if (pos + 2 > data.length) break;
      const secSize = view.getUint16(pos, false);
      pos += 2;
      if (secSize === 2) break;
      // 【バグ修正】secSize はファイル由来の 16bit 値で、実際に残っている
      // データ長より大きいことがある。そのままだと下の do-while が
      // data[pos++] で範囲外(undefined)を読み続け、0 とみなした値で
      // ゴミのハンドルを objMap に登録してしまう。実データ長でクランプする。
      const endPos = Math.min(pos - 2 + secSize, data.length);
      // 【バグ修正 0.131】ハンドルと位置は「1バイト7ビットの可変長整数」の
      // 差分として積み上げるが、以前は `r |= (b & 0x7F) << s` と 32bit の
      // シフトで組み立てていた。5バイト目 (s=28) で上位ビットが符号ビットへ
      // 食い込むため、2^32 を超えるハンドルを持つファイルでは値が負数に化ける。
      // 0.119 で readHandle() を `<<8` から `*256` に直したのと全く同じ話で、
      // ハンドル表側だけ手当てが漏れていた。この 2 つは「表のキー」と
      // 「参照の解決先」なので、食い違うと参照が 1 つも引けなくなる
      // (実測: pumping_station.dwg で 13,394 件中 13,267 件のキーが負数になり、
      //  ブロック表もモデル空間も引けずに図面が真っ白になっていた。
      //  オブジェクト自身が持つ自己ハンドルと突き合わせて確認済み)。
      // 【変更 0.131】さらにハンドルは BigInt で積み上げる。実データに 2^53 を
      // 超えるハンドルが存在し (pumping_station は中央値 1.7e19)、数値のままだと
      // 別々のハンドルが同じ値に潰れて objMap のキーが衝突する。
      // 位置(lastLoc)は展開後のオブジェクト節の中の位置なので数値のままでよい。
      let lastHandle = 0n,
        lastLoc = 0;
      while (pos < endPos) {
        let r: any = 0n,   // 【変更 0.294】BigInt と数を順に入れるので any
          mulB = 1n,
          b;
        // 【修正 0.760】ハンドルは最大 64 ビットなので 10 バイトまで (7 ビット × 10)。0x80 が続く入力で BigInt の掛け算が 2 乗に重くなり
        // (20 万バイトで約 9 秒)、データの外まで読み進んだ。超えたらこのチャンクは信用せず打ち切る
        let nb = 0, bad = false;
        do {
          b = data[pos++];
          if (++nb > 10 || pos > endPos + 1) { bad = true; break; }
          r += BigInt(b & 0x7F) * mulB;
          mulB *= 128n;
        } while (b & 0x80);
        if (bad) break;
        lastHandle += r;
        r = 0;
        let mul = 1;
        do {
          b = data[pos++];
          r += (b & 0x7F) * mul;
          mul *= 128;
        } while (b & 0x80);
        // 符号ビットは最終バイトの 0x40。その桁の重みは mul/2 になる。
        if (b & 0x40) r = -(r - mul / 2);
        lastLoc += r;
        // 位置が負・非現実的な値になったら、そのチャンクは信用せず打ち切る
        // (差分の積み上げなので、以降の値も連鎖して壊れているため)。
        // ハンドルは BigInt なので大きさの制限は要らない。
        if (!(lastHandle >= 0n && lastLoc >= 0 && lastLoc <= Number.MAX_SAFE_INTEGER)) break;
        objMap.set(lastHandle, lastLoc);
      }
      // 【変更 0.131】以前は記録を読み終えた位置から 2 バイト進めていた。
      // 記録がきれいに区切りで終わるファイルでは同じ結果になるが、
      // 上の打ち切りに入った場合や記録が境界をまたいだ場合に、次のチャンクの
      // 大きさを読む位置がずれる。チャンクの区切りで必ず同期し直す。
      pos = endPos + 2; // CRC
    }
  }
