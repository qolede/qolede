//! Jw_cad (JWW・JWS・JWC・JWK)

pub(crate) mod jwc;   // JWC の展開の部品
pub(crate) mod jwc_doc;   // 【追加 0.9942】JWC・JWK を図形の並びに (jww/tape.rs の JwcOut)
pub(crate) mod tape;   // 【追加 0.6961】Jw_cad の JWW・JWS のバイトをなめる所 (読んだ値のテープ)
pub(crate) mod image;   // 【追加 0.10021】Jw_cad の画像を置く文字を枠に・埋め込み文字の見分け
pub(crate) mod pages;   // 【追加 0.9943】Jw_cad の図面を用紙に並べる
pub(crate) mod text;   // 【追加 0.9941】Jw_cad の文字の形 (特殊文字・字送り・縦字)
pub(crate) mod solid25d;   // 【追加 0.10991】Jw_cad の 2.5D の立体の線 (src/cad-engine/jww/solid25d.ts から)
