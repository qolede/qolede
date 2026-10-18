        // -------------------------------------------------------------------------------------------------
        // =================================================================================================
        // 【追加 0.150】関連の帯 (RefStrip)
        //
        // 「参考図 1 枚 + それを参照している写真」を 1 つの群として、上端の帯に
        // 並べる。写真を見ているときも参考図を見ているときも中身は同じで、
        // 強調されるタイルが動くだけになる。0.149 までは向きごとに別の部品
        // (参考図ボタン / 戻るボタン / 一覧) を出していたので、居場所によって
        // 出るものが変わっていた。
        //
        // ● 写真が参考図を 2 枚以上持つ場合
        //   その写真は 2 つの群に属する。区切り線を挟んで両方とも並べる。
        //   「いまどちらの群を見ているか」という隠れた状態を作らないため。
        //
        // ● 群が変わらないうちは組み直さない
        //   サムネイルには持ち回しの控えが無いので、群の中を 1 枚ずつ送るたびに
        //   組み直すと、20 枚の群では移動のたびに 20 枚を作り直すことになる。
        //   群の同一性は「参考図の正規化した名前の並び」で見て、同じなら強調を
        //   動かすだけにする。
        //
        // ● サムネイルは画像だけ
        //   CAD と PDF はアイコンにする。図面 1 枚の解析に数百ミリ秒かかること
        //   があり、帯は移動のたびに触るため。参考図は写真管理基準の PHOTO/DRA
        //   に置かれる画像が大半なので、実用上はほとんど絵が出る。
        //
        // 【変更 0.245】帯を「参考図の札 + 選んだ札の写真」に組み替えた
        // (reports/写真と参考図の関連表示_UI改善案_0243の検討.md の第1段・第2段、作者が選んだ)。
        // 0.244 までは群を全部並べていたので、写真が参考図を 2 枚以上持つと同じ写真が
        // 2 度並び、別の写真へ移るたびに群が組み替わっていた。
        //
        //   [札 札 札] [◀ 写真 2 / 12 ▶] [写真 写真 写真 …]                     [▲]
        //
        // ● 札
        //   いま見ているファイルの参考図を XML の順に並べる (自分が参考図なら自分を先頭に)。
        //   同梱されていない参考図も灰色の札で出す (0.244 までは帯を開くとどこにも出なかった)。
        //   参考図から写真へ戻る前 (元の写真がある間) は、元の写真の札を並べるので、
        //   兄弟の参考図へそのまま移れる。札が 4 枚以上か幅が足りないときは、
        //   選んでいる札と「▾ 参考図 N」の 1 つにまとめ、押すと一覧を出す。
        // ● 基準 (base)
        //   写真の並びは、選んでいる札 (基準) の写真だけ。持つ状態はこの 1 つ。
        //   帯の中の操作 (札・写真・関連写真の ◀ ▶) と参考図ボタン・属性の「開く」で
        //   移ったときは基準を保ち、ツリー・一覧・検索・右下の送り・履歴で移ったときは
        //   移った先から決め直す (自分が参考図なら自分、写真なら最初の参考図)。
        // ● 関連写真の送り
        //   札と写真のあいだに固定幅で置く。キーは割り当てない (←→ は右下の送りのまま)。
        // ● 戻る
        //   新しい「戻る」は作らない。参考図を開く前に見ていた写真は refReturn に控え、
        //   帯では ▶ の印、畳んだときは右下の「写真に戻る」で示す (どの入口でも同じ)。
        // =================================================================================================
        const RefStrip = {
          KEY: 'edeliv-viewer-refstrip',
          el: null,
          body: null,
          openN: null,
          collapsed: false,
          visible: false, // 札があって帯を出せる状態か
          obs: null,      // 写真の並びの中だけを見る遅延読み込み
          base: '',       // 【追加 0.245】基準の参考図 (正規化した名前)
          keepFor: -1,    // 【追加 0.245】この添字へ帯の中から移るときは基準を保つ
          cardKey: '',    // いま組んである札の鍵
          photoKey: '',   // いま組んである写真の並びの鍵 (= 基準)
          cards: [],      // { key, index (同梱なしは -1), raw, photos }
          photos: [],     // 基準の写真の添字
          cardsEl: null, navEl: null, photosEl: null, menuEl: null,
          init() {
            RefStrip.el = document.getElementById('ref-strip');
            if (!RefStrip.el) return;
            RefStrip.body = RefStrip.el.querySelector('.rs-body');
            RefStrip.openN = RefStrip.el.querySelector('.rs-open-n');
            let v = null;
            try { v = localStorage.getItem(RefStrip.KEY); } catch (e) {}
            RefStrip.collapsed = (v === '1');
            RefStrip.el.querySelector('.rs-toggle').onclick = (e) => {
              e.stopPropagation();
              RefStrip.setCollapsed(true);
            };
            RefStrip.el.querySelector('.rs-open').onclick = (e) => {
              e.stopPropagation();
              RefStrip.setCollapsed(false);
            };
            // preventDefault を呼ぶので passive:false が要る。
            RefStrip.el.addEventListener('wheel', RefStrip.onWheel, { passive: false });
            // 札の一覧は外を押すか Esc で閉じる
            document.addEventListener('pointerdown', (e) => {
              if (RefStrip.menuEl && !RefStrip.menuEl.hidden &&
                !e.target.closest('.rs-menu') && !e.target.closest('.rs-more')) RefStrip.closeMenu(false);
            }, true);
          },
          get expanded() {
            return RefStrip.visible && !RefStrip.collapsed;
          },
          // 成果品を読み直すときに全部捨てる。畳んだ/開いたの設定だけは残す。
          reset() {
            RefStrip.visible = false;
            RefStrip.base = '';
            RefStrip.keepFor = -1;
            RefStrip.cardKey = '';
            RefStrip.photoKey = '';
            RefStrip.cards = [];
            RefStrip.photos = [];
            RefStrip.closeMenu(false);
            RefStrip.disconnectObs();
            if (RefStrip.body) RefStrip.body.innerHTML = '';
            RefStrip.cardsEl = RefStrip.navEl = RefStrip.photosEl = null;
            RefStrip.apply();
          },
          // 【追加 0.151】帯の上のホイールを横送りにする。
          // ブラウザが縦の回転を自動で横へ回してくれることを当てにしていたが、
          // 実測では overflow-x:auto のこの帯の上で回しても scrollLeft は動か
          // なかった (拡大縮小が止まっただけで、帯は動かないまま)。明示的に送る。
          // 【変更 0.245】送るのは写真の並びだけ。
          onWheel(e) {
            const b = RefStrip.photosEl;
            if (!b || !RefStrip.expanded || e.target.closest('.rs-menu')) return;
            e.preventDefault();   // 帯の上で下の写真が拡大縮小されないように
            if (b.scrollWidth <= b.clientWidth) return;   // 送る先が無い
            // 横の回転(横スクロール付きマウス・トラックパッド)はそのまま使い、
            // 縦の回転は横に読み替える。行単位で来る環境では 1 行を 16px とする。
            let d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (e.deltaMode === 1) d *= 16;
            if (!d) return;
            b.scrollLeft += d;
          },
          // 【追加 0.245】札を作る元のファイル。参考図を見ていて、開く前の写真が
          // 控えてあるときはその写真 (兄弟の参考図へ移れるように)。それ以外は自分。
          cardSourceOf(index) {
            const rr = AppState.refReturn;
            if (rr && rr.to === index && AppState.files[rr.from]) return rr.from;
            return index;
          },
          // 札の並び。自分が参考図なら自分を先頭に、続いて XML に書かれた順の参考図。
          // 同梱されていない参考図も (index:-1 で) 入れる。
          cardsFor(index) {
            const cards = [];
            const seen = new Set();
            const addKey = (key, raw) => {
              if (!key || seen.has(key)) return;
              seen.add(key);
              const i = refIndexOf(key, src);   // 【変更 0.279】同じ成果品の中の図 (R1)
              const photos = i >= 0 ? refSourcesOf(AppState.files[i]) : [];
              // 同梱されているのに写真が 1 枚も無いものは札にしない (並べる写真が無いため)
              if (i >= 0 && photos.length === 0) return;
              cards.push({ key: key, index: i, raw: raw, photos: photos });
            };
            const addSelf = (i) => {
              const f = AppState.files[i];
              if (f && f.name && refSourcesOf(f).length > 0) addKey(normRefName(f.name), f.name);
            };
            const addRefsOf = (i) => {
              const f = AppState.files[i];
              if (f && f.refFiles) f.refFiles.forEach(raw => addKey(normRefName(raw), String(raw).trim()));
            };
            const src = RefStrip.cardSourceOf(index);
            addSelf(src);
            addRefsOf(src);
            // 元の写真の札を並べているときも、いま見ている参考図は必ず入れる
            if (src !== index) addSelf(index);
            return cards;
          },
          // 札から基準を決める。保てるなら保ち、だめなら自分、次に最初の同梱された札。
          chooseBase(index, cards, keep) {
            const ok = (k) => cards.some(c => c.key === k && c.index >= 0);
            if (keep && ok(RefStrip.base)) return RefStrip.base;
            const f = AppState.files[index];
            const self = f && f.name ? normRefName(f.name) : '';
            if (ok(self)) return self;
            const first = cards.find(c => c.index >= 0);
            return first ? first.key : '';
          },
          // showPreview から呼ぶ。帯を開いた状態で出せたかを返す
          // (呼び出し側は、出せなかったときだけ右下のボタンを出す)。
          update(index, fileData) {
            if (!RefStrip.el) return false;
            const keep = RefStrip.keepFor === index;
            RefStrip.keepFor = -1;
            const cards = RefStrip.cardsFor(index);
            const base = RefStrip.chooseBase(index, cards, keep);
            if (!base) {
              RefStrip.reset();
              return false;
            }
            RefStrip.base = base;
            RefStrip.cards = cards;
            RefStrip.closeMenu(false);
            const baseCard = cards.find(c => c.key === base);
            const cardKey = cards.map(c => c.key + (c.index < 0 ? '!' : '')).join('|') + '#' + base;
            if (!RefStrip.body.firstChild) RefStrip.skeleton();
            if (cardKey !== RefStrip.cardKey) {
              RefStrip.buildCards();
              RefStrip.cardKey = cardKey;
            }
            if (base !== RefStrip.photoKey) {
              RefStrip.photos = baseCard.photos;
              RefStrip.buildPhotos();
              RefStrip.photoKey = base;
            }
            RefStrip.visible = true;
            // 畳んだときのつまみ。参考図の数と、基準の参考図の写真の数を分けて出す
            // (0.244 までの「関連 (N)」は群のタイル数の合計で、どちらとも合わなかった)。
            if (RefStrip.openN) {
              RefStrip.openN.textContent = '🗺️ ' + cards.length + '・📷 ' + RefStrip.photos.length;
              RefStrip.openN.parentElement.title = '関連の帯を開く (参考図 ' + cards.length +
                ' 件・' + refLabelOf(AppState.files[baseCard.index]) + ' の写真 ' + RefStrip.photos.length + ' 枚)';
            }
            RefStrip.apply();
            RefStrip.mark(index);
            return RefStrip.expanded;
          },
          apply() {
            const pane = document.getElementById('content-pane');
            RefStrip.el.classList.toggle('show', RefStrip.visible);
            RefStrip.el.classList.toggle('expanded', RefStrip.expanded);
            RefStrip.el.classList.toggle('is-collapsed', RefStrip.visible && RefStrip.collapsed);
            if (pane) pane.classList.toggle('has-strip', RefStrip.expanded);
          },
          setCollapsed(v) {
            RefStrip.collapsed = !!v;
            try { localStorage.setItem(RefStrip.KEY, RefStrip.collapsed ? '1' : '0'); } catch (e) {}
            RefStrip.closeMenu(false);
            RefStrip.apply();
            if (RefStrip.expanded) {
              RefStrip.buildCards();   // 畳んでいる間は幅が測れないので、開いたら札を組み直す
              RefStrip.mark(AppState.currentIndex);
            }
            // 帯を畳んだら右下のボタンが要る。開いたら要らない。
            const f = AppState.files[AppState.currentIndex];
            if (f) renderRefButtons(AppState.currentIndex, f);
          },
          skeleton() {
            RefStrip.body.innerHTML = '';
            RefStrip.cardsEl = document.createElement('div');
            RefStrip.cardsEl.className = 'rs-cards';
            RefStrip.cardsEl.setAttribute('role', 'group');
            RefStrip.cardsEl.setAttribute('aria-label', '参考図');
            RefStrip.navEl = document.createElement('div');
            RefStrip.navEl.className = 'rs-nav';
            RefStrip.navEl.setAttribute('role', 'group');
            RefStrip.navEl.innerHTML =
              '<button class="rs-nav-prev" title="この参考図の前の写真">◀</button>' +
              '<span class="rs-nav-pos"></span>' +
              '<button class="rs-nav-next" title="この参考図の次の写真">▶</button>';
            RefStrip.navEl.querySelector('.rs-nav-prev').onclick = (e) => { e.stopPropagation(); RefStrip.step(-1); };
            RefStrip.navEl.querySelector('.rs-nav-next').onclick = (e) => { e.stopPropagation(); RefStrip.step(1); };
            RefStrip.photosEl = document.createElement('div');
            RefStrip.photosEl.className = 'rs-photos';
            RefStrip.photosEl.setAttribute('role', 'group');
            RefStrip.body.appendChild(RefStrip.cardsEl);
            RefStrip.body.appendChild(RefStrip.navEl);
            RefStrip.body.appendChild(RefStrip.photosEl);
            RefStrip.cardKey = '';
            RefStrip.photoKey = '';
          },
          // 札を 1 枚ずつ並べるか、まとめるか。4 枚以上か、並べると写真の並びが
          // 狭くなりすぎる (帯の幅の 4 割を超える) ときにまとめる。
          // 幅が 520px に満たないときは、選んでいる札も「▾」の中に入れる ('tight')。
          // スマホの縦では、札と送りだけで帯が埋まり写真が見えなくなるため。
          compactCards() {
            const n = RefStrip.cards.length;
            const w = RefStrip.el.clientWidth;
            if (w > 0 && w < 520 && n >= 2) return 'tight';
            if (n >= 4) return true;
            return w > 0 && n >= 2 && n * 92 > w * 0.4;
          },
          buildCards() {
            const c = RefStrip.cardsEl;
            if (!c) return;
            RefStrip.closeMenu(false);
            c.innerHTML = '';
            const cards = RefStrip.cards;
            const compact = RefStrip.compactCards();
            cards.forEach(card => {
              if (compact && (compact === 'tight' || card.key !== RefStrip.base)) return;
              c.appendChild(RefStrip.cardTile(card));
            });
            if (compact) {
              const more = document.createElement('button');
              more.className = 'rs-more';
              more.title = 'この写真の参考図をすべて表示 (' + cards.length + ' 件)';
              more.setAttribute('aria-haspopup', 'true');
              more.setAttribute('aria-expanded', 'false');
              const missing = cards.filter(x => x.index < 0).length;
              // 'tight' では選んでいる札の名前もここに出す (札そのものは一覧から開く)
              const bc = cards.find(x => x.key === RefStrip.base);
              const bname = compact === 'tight' && bc && bc.index >= 0 ? refCapOf(AppState.files[bc.index]) : '';
              more.innerHTML = '<span class="rs-more-arrow">▾</span>' +
                (bname ? '<span class="rs-more-base">✓ ' + escapeHtml(bname) + '</span>' : '<span>参考図</span>') +
                '<span>' + cards.length + ' 件</span>' +
                (missing ? '<span class="rs-more-miss">同梱なし ' + missing + '</span>' : '');
              more.onclick = (e) => { e.stopPropagation(); RefStrip.toggleMenu(); };
              c.appendChild(more);
            }
            RefStrip.loadCardThumbs();
          },
          // 札。押すとその参考図を開いて基準にする。同梱なしは案内だけ出して何も変えない。
          cardTile(card) {
            const missing = card.index < 0;
            const f = missing ? null : AppState.files[card.index];
            const b = document.createElement('button');
            const sel = card.key === RefStrip.base;
            b.className = 'rs-tile is-ref' + (sel ? ' is-base' : '') + (missing ? ' is-missing' : '');
            b.dataset.key = card.key;
            if (!missing) b.dataset.i = String(card.index);
            const label = missing ? card.raw : refLabelOf(f);
            b.title = missing
              ? '参考図: ' + card.raw + '\nこの参考図は電子成果品に含まれていません'
              : '参考図: ' + label + (f.name ? '\n' + f.name : '') + '\nこの参考図の写真 ' + card.photos.length + ' 枚' +
                (sel ? '\n(いま写真を並べている参考図)' : '');
            if (sel) b.setAttribute('aria-pressed', 'true');
            const th = document.createElement('div');
            th.className = 'rs-thumb';
            if (missing) {
              const d = document.createElement('div');
              d.className = 'rs-icon';
              d.textContent = '🗺️';
              th.appendChild(d);
              const note = document.createElement('div');
              note.className = 'rs-miss';
              note.textContent = '同梱なし';
              th.appendChild(note);
            } else {
              th.appendChild(RefStrip.thumbNode(f, card.index));
              const bd = document.createElement('div');
              bd.className = 'rs-badge';
              bd.textContent = sel ? '✓' : '🗺️';
              th.appendChild(bd);
              const n = document.createElement('div');
              n.className = 'rs-count';
              n.textContent = '📷' + card.photos.length;
              th.appendChild(n);
            }
            const cap = document.createElement('div');
            cap.className = 'rs-cap';
            cap.textContent = missing ? card.raw.replace(/^.*[\\/]/, '') : refCapOf(f);
            b.appendChild(th);
            b.appendChild(cap);
            b.onclick = (e) => {
              e.stopPropagation();
              RefStrip.pickCard(card);
            };
            return b;
          },
          pickCard(card) {
            RefStrip.closeMenu(false);
            if (card.index < 0) {
              // 押す前から灰色で分かるようにしてあるが、押されたら理由と XML の綴りを出す。
              // 主画面・基準・元の写真はどれも変えない。
              showToast('参考図「' + card.raw + '」は電子成果品に含まれていません。電子成果品フォルダ内にファイルが存在するか確認してください。', 'warning');
              return;
            }
            RefStrip.openRef(card.index);
          },
          // 【追加 0.245】参考図を開く入口をここにまとめる (札・右下の参考図ボタン・属性の「開く」)。
          // 0.244 までは帯のタイルだけ showPreview を直接呼び、元の写真を控えていなかった。
          openRef(refIndex) {
            const cur = AppState.currentIndex;
            const rf = AppState.files[refIndex];
            if (!rf) return;
            RefStrip.base = normRefName(rf.name);
            RefStrip.keepFor = refIndex;
            if (cur === refIndex) {
              // 同じ参考図を押しただけ。基準だけ切り替える
              const f = AppState.files[cur];
              if (f) { RefStrip.update(cur, f); renderRefButtons(cur, f); }
              return;
            }
            // 元の写真: いまの写真がこの図を挙げていればそれ。参考図から兄弟の参考図へ
            // 移るときは、最初の写真を引き継ぐ。どちらでもなければ、いま見ているもの。
            let from = cur;
            const curF = AppState.files[cur];
            const lists = curF && curF.refFiles && curF.refFiles.some(r => normRefName(r) === RefStrip.base);
            if (!lists && AppState.refReturn && AppState.refReturn.to === cur && AppState.files[AppState.refReturn.from]) {
              from = AppState.refReturn.from;
            }
            AppState.refReturn = (from >= 0 && from !== refIndex) ? { from: from, to: refIndex } : null;
            showPreview(refIndex);
          },
          // 帯の中から写真へ移る。基準は保つ。
          openPhoto(i) {
            RefStrip.keepFor = i;
            showPreview(i);
          },
          // 関連写真の送り。参考図を見ているとき (並びの中にいないとき) は ▶ で先頭へ。
          step(dir) {
            const list = RefStrip.photos;
            if (!list.length) return;
            const at = list.indexOf(AppState.currentIndex);
            let j;
            if (at < 0) j = dir > 0 ? 0 : -1;
            else j = at + dir;
            if (j < 0 || j >= list.length) return;
            RefStrip.openPhoto(list[j]);
          },
          updateNav(index) {
            const nav = RefStrip.navEl;
            if (!nav) return;
            const list = RefStrip.photos;
            const at = list.indexOf(index);
            const pos = nav.querySelector('.rs-nav-pos');
            pos.textContent = '写真 ' + (at < 0 ? '–' : (at + 1)) + ' / ' + list.length;
            const bf = AppState.files[refIndexOf(RefStrip.base, index)];   // 【変更 0.279】
            const name = bf ? refLabelOf(bf) : '';
            pos.title = name + ' の写真 ' + list.length + ' 枚' + (at < 0 ? '' : ' のうち ' + (at + 1) + ' 枚目');
            nav.setAttribute('aria-label', 'この参考図の写真の送り: ' + pos.title);
            nav.querySelector('.rs-nav-prev').disabled = at <= 0;
            nav.querySelector('.rs-nav-next').disabled = at >= list.length - 1;
            if (RefStrip.photosEl) RefStrip.photosEl.setAttribute('aria-label', name + ' の写真');
          },
          toggleMenu() {
            if (RefStrip.menuEl && !RefStrip.menuEl.hidden) RefStrip.closeMenu(true);
            else RefStrip.openMenu();
          },
          openMenu() {
            let m = RefStrip.menuEl;
            if (!m) {
              m = document.createElement('div');
              m.className = 'rs-menu';
              m.setAttribute('role', 'menu');
              m.hidden = true;
              m.addEventListener('keydown', (e) => {
                const items = [...m.querySelectorAll('.rs-menu-item')];
                const k = items.indexOf(document.activeElement);
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); RefStrip.closeMenu(true); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); (items[k + 1] || items[0]).focus(); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); (items[k - 1] || items[items.length - 1]).focus(); }
                else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation();
                else if (e.key === 'Tab') RefStrip.closeMenu(false);
              });
              RefStrip.el.appendChild(m);
              RefStrip.menuEl = m;
            }
            m.innerHTML = '';
            RefStrip.cards.forEach(card => {
              const b = document.createElement('button');
              b.className = 'rs-menu-item' + (card.key === RefStrip.base ? ' is-base' : '') + (card.index < 0 ? ' is-missing' : '');
              b.setAttribute('role', 'menuitem');
              const f = card.index >= 0 ? AppState.files[card.index] : null;
              const title = f ? refLabelOf(f) : card.raw;
              const name = f ? f.name : '';
              b.innerHTML = '<span class="rs-mi-mark">' + (card.key === RefStrip.base ? '✓' : '🗺️') + '</span>' +
                '<span class="rs-mi-title">' + escapeHtml(title) +
                (name && name !== title ? '<small>' + escapeHtml(name) + '</small>' : '') + '</span>' +
                '<span class="rs-mi-n">' + (f ? '📷 ' + card.photos.length + ' 枚' : '同梱なし') + '</span>';
              b.onclick = (e) => { e.stopPropagation(); RefStrip.pickCard(card); };
              m.appendChild(b);
            });
            m.hidden = false;
            const more = RefStrip.el.querySelector('.rs-more');
            if (more) {
              more.setAttribute('aria-expanded', 'true');
              m.style.left = Math.max(4, more.getBoundingClientRect().left - RefStrip.el.getBoundingClientRect().left) + 'px';
            }
            const first = m.querySelector('.is-base') || m.querySelector('.rs-menu-item');
            if (first) first.focus();
          },
          // focusBack: 一覧を閉じたら開いたボタンへ戻す (キーで閉じたとき)
          closeMenu(focusBack) {
            const m = RefStrip.menuEl;
            if (!m || m.hidden) return;
            m.hidden = true;
            const more = RefStrip.el && RefStrip.el.querySelector('.rs-more');
            if (more) {
              more.setAttribute('aria-expanded', 'false');
              if (focusBack) more.focus();
            }
          },
          buildPhotos() {
            RefStrip.disconnectObs();
            const p = RefStrip.photosEl;
            p.innerHTML = '';
            RefStrip.photos.forEach(pi => p.appendChild(RefStrip.tile(pi)));
            p.scrollLeft = 0;
            RefStrip.observe();
          },
          tile(i) {
            const f = AppState.files[i];
            const b = document.createElement('button');
            b.className = 'rs-tile';
            b.dataset.i = String(i);
            b.title = refLabelOf(f) + (f && f.name ? '\n' + f.name : '');
            const th = document.createElement('div');
            th.className = 'rs-thumb';
            th.appendChild(RefStrip.thumbNode(f, i));
            const cap = document.createElement('div');
            cap.className = 'rs-cap';
            cap.textContent = refCapOf(f);
            b.appendChild(th);
            b.appendChild(cap);
            b.onclick = (e) => {
              e.stopPropagation();
              RefStrip.openPhoto(i);
            };
            return b;
          },
          thumbNode(f, i) {
            if (f && f.type === 'image') {
              const img = document.createElement('img');
              img.dataset.i = String(i);
              img.alt = '';
              return img;
            }
            const d = document.createElement('div');
            d.className = 'rs-icon';
            const ext = (f && f.name ? f.name.split('.').pop() : '').toLowerCase();
            d.textContent = (f && f.type === 'cad') || FileTypeConfig.cad.exts.includes(ext)
              ? FileTypeConfig.cad.icon
              : (f && f.type === 'text' ? '📝' : (f && f.type === 'office' ? (/^x/.test(ext) ? '📗' : (/^p/.test(ext) ? '📙' : '📘')) : '📄'));   // 【変更 0.178】
            return d;
          },
          // 縮小画像を 1 枚読み込む。TIFF は自前で展開する。
          loadThumb(el) {
            const f = AppState.files[Number(el.dataset.i)];
            if (!f || !f.file) return;
            const ext = (f.name.split('.').pop() || '').toLowerCase();
            if (ext === 'tif' || ext === 'tiff') {
              const generation = AppState.datasetGeneration;
              const stale = () => !el.isConnected || generation !== AppState.datasetGeneration;
              decodeTiffToBlobUrl(f.file, stale).then(u => {
                if (stale()) { revokePreviewUrl(u); return; }
                el.onload = () => revokePreviewUrl(u);
                el.onerror = () => revokePreviewUrl(u);
                el.src = u;
              }).catch(error => {
                if (!stale() && error.name !== 'AbortError') showTiffThumbnailError(el, error, 'rs-icon');
              });
            } else {
              // 【変更 0.250】SVGZ は展開した SVG を出す
              const p = ext === 'svgz' ? Svgz.toSvg(f.file, false) : Promise.resolve(f.file);   // 【変更 0.251】覚えない (R2)
              p.then(src => {
                if (!el.isConnected) return;
                const u = createTrackedObjectURL(src);
                el.onload = () => revokePreviewUrl(u);
                el.onerror = () => revokePreviewUrl(u);
                el.src = u;
              }).catch(e => { if (el.isConnected) showTiffThumbnailError(el, e, 'rs-icon'); });
            }
          },
          // 札は多くて 3 枚 (まとめたときは 1 枚) なので、すぐ読み込む。
          loadCardThumbs() {
            if (!RefStrip.cardsEl) return;
            RefStrip.cardsEl.querySelectorAll('img[data-i]').forEach(el => RefStrip.loadThumb(el));
          },
          // 写真の並びの中に入ってきたものだけ読み込む。ギャラリーの thumbObserver は
          // root が一覧なのでここでは効かない。並びを root にした別の観測を持つ。
          observe() {
            const p = RefStrip.photosEl;
            if (!p) return;
            if (!('IntersectionObserver' in window)) {
              p.querySelectorAll('img[data-i]').forEach(el => RefStrip.loadThumb(el));
              return;
            }
            RefStrip.obs = new IntersectionObserver((ents, o) => {
              ents.forEach(en => {
                if (!en.isIntersecting) return;
                o.unobserve(en.target);
                RefStrip.loadThumb(en.target);
              });
            }, { root: p, rootMargin: '0px 200px' });
            p.querySelectorAll('img[data-i]').forEach(el => RefStrip.obs.observe(el));
          },
          disconnectObs() {
            if (RefStrip.obs) {
              RefStrip.obs.disconnect();
              RefStrip.obs = null;
            }
          },
          // 強調を動かし、見えていなければ横に送る。
          // scrollIntoView は祖先も動かしうるので、並びの中だけを自分で送る。
          mark(index) {
            if (!RefStrip.body) return;
            RefStrip.updateNav(index);
            const from = (AppState.refReturn && AppState.refReturn.to === index)
              ? AppState.refReturn.from : -1;
            let cur = null;
            RefStrip.body.querySelectorAll('.rs-tile').forEach(t => {
              const i = t.dataset.i === undefined ? -2 : Number(t.dataset.i);
              t.classList.toggle('is-current', i === index);
              t.classList.toggle('is-from', i === from && i !== index);
              if (i === index && !t.classList.contains('is-ref')) cur = t;
            });
            const b = RefStrip.photosEl;
            if (!b || !RefStrip.expanded) return;
            // 幅が取れていないときは送らない。ウインドウが最小化されていたり、
            // まだ配置が済んでいないと clientWidth が 0 になり、そのまま計算
            // すると見当違いの位置まで送ってしまう (実測: 先頭を選んでいるのに
            // scrollLeft が 160 になった)。幅が戻ったときは resize で送り直す。
            if (b.clientWidth <= 0) return;
            // 参考図を見ているときは、元の写真が見えるように送る
            if (!cur && from >= 0) cur = b.querySelector('.rs-tile[data-i="' + from + '"]');
            if (!cur) return;
            const bx = b.getBoundingClientRect().left;
            const left = cur.getBoundingClientRect().left - bx + b.scrollLeft;
            const w = cur.offsetWidth;
            if (left < b.scrollLeft) b.scrollLeft = Math.max(0, left - 8);
            else if (left + w > b.scrollLeft + b.clientWidth) b.scrollLeft = left + w - b.clientWidth + 8;
          }
        };
        // -------------------------------------------------------------------------------------------------
        // 窓の大きさが変わると、帯に入る枚数も変わる。現在地が外へ出ることが
        // あるので送り直す。幅が 0 の状態 (最小化など) から戻ったときの復帰も
        // ここが受け持つ。
        // 【変更 0.245】札を並べるか、まとめるかも幅で変わるので組み直す。
        window.addEventListener('resize', () => {
          if (!RefStrip.expanded) return;
          const c = RefStrip.cardsEl;
          const now = !c || !c.querySelector('.rs-more') ? false : (c.querySelector('.rs-tile') ? true : 'tight');
          if (RefStrip.compactCards() !== now) RefStrip.buildCards();
          RefStrip.mark(AppState.currentIndex);
        });
        // -------------------------------------------------------------------------------------------------
        // 右下のボタンに出す名前。ツリーと同じ表示名を使い、無ければファイル名。
        // 0.148 までの参考図ボタンと同じ決め方。
        function refLabelOf(f) {
          if (!f) return '';
          return f.smartLabel || f.name || '';
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.150】帯のタイルに出す名前。こちらは表題だけにする。
        // ツリーの表示名は「[施工状況写真] 護岸工 施工状況 1」のように写真区分の
        // 接頭辞が付く。帯では同じ群のタイルに同じ接頭辞が並ぶうえ、幅が 96px
        // しかないので、接頭辞で埋まって肝心の表題が読めなくなる。
        function refCapOf(f) {
          if (!f) return '';
          return f.title || f.smartLabel || f.name || '';
        }
        // -------------------------------------------------------------------------------------------------
        // 右下のボタン群。
        // 【変更 0.150】関連の帯が開いているあいだは何も出さない。同じ行き先への
        // 入口が画面に 2 つ出るのを避けるため。帯を畳んでいるとき (または群が
        // 無くて帯が出ないとき) だけ、0.149 と同じ 2 種類を出す。
        //   📷 写真に戻る: ○○   参考図ボタンで飛んで来たときだけ
        //   🗺️ 参考図: ○○       この写真の参考図へ
        // 0.149 の「この図の写真 (N件)」の一覧は帯に吸収したので無くした。
        function renderRefButtons(index, fileData) {
          const refContainer = document.getElementById('floating-ref-container');
          if (!refContainer) return;
          refContainer.innerHTML = '';

          // 飛んで来た控えは、飛び先を離れた時点で捨てる。持ち続けると、後から
          // 別の道で同じ図を開いたときに、関係の無い写真へ戻る案内が出てしまう。
          // 帯の ▶ 印もこの控えを見るので、帯だけのときもここで面倒を見る。
          let backIndex = -1;
          if (AppState.refReturn && AppState.refReturn.to === index) {
            backIndex = AppState.refReturn.from;
          } else {
            AppState.refReturn = null;
          }
          if (RefStrip.expanded) return;

          if (backIndex >= 0 && AppState.files[backIndex]) {
            const backBtn = document.createElement('button');
            backBtn.className = 'floating-ref-btn is-back';
            backBtn.title = '参考図を開く前に見ていた写真へ戻ります';
            backBtn.innerHTML = '<span style="font-size:18px;">📷</span> 写真に戻る: ' +
              escapeHtml(refLabelOf(AppState.files[backIndex]));
            backBtn.onclick = (e) => {
              e.stopPropagation();
              RefStrip.openPhoto(backIndex);   // 【変更 0.245】帯の基準は保つ
            };
            refContainer.appendChild(backBtn);
          }

          if (fileData.refFiles && fileData.refFiles.length > 0) {
            // 【修正 0.149】重複の判定を、正規化した名前でするようにした。
            // 0.148 までは生の文字列のまま Set に入れていたので、同じ図が
            // 「位置図.JPG」と「位置図.jpg」、あるいはフォルダ付きと無しの
            // 2 通りで書かれていると、同じ図へ飛ぶ同じ表題のボタンが 2 つ
            // 並んでいた。表示に使う文字列は最初に出てきた書き方のままにする。
            const uniqueRefs = [];
            const seenRefs = new Set();
            fileData.refFiles.forEach(rn => {
              const k = normRefName(rn);
              if (!k || seenRefs.has(k)) return;
              seenRefs.add(k);
              uniqueRefs.push(rn);
            });
            uniqueRefs.forEach(refName => {
              let displayTitle = refName;
              // 【修正 0.148】jumpToFileName と同じ正規化を通す。ここだけ素の
              // toLowerCase() のままだと、フォルダ付きで書かれた参考図はボタンの
              // 表題がファイル名のままなのに押すと開ける、というちぐはぐな状態になる。
              const lowerRefName = normRefName(refName);
              const targetIndex = refIndexOf(lowerRefName, index);   // 【変更 0.279】同じ成果品の中の図 (R1)
              const targetObj = targetIndex !== -1 ? AppState.files[targetIndex] : null;
              if (targetObj && targetObj.smartLabel) {
                displayTitle = targetObj.smartLabel;
              }
              const btn = document.createElement('button');
              // 【変更 0.152】実体が同梱されていない参考図は、押す前に分かるように
              // する。0.151 までは同じ見た目のボタンが出て、押して初めて
              // 「見つかりませんでした」と言われていた。
              const missing = targetIndex === -1;
              btn.className = 'floating-ref-btn' + (missing ? ' is-missing' : '');
              if (missing) btn.title = 'この参考図は電子成果品に含まれていません';
              btn.innerHTML = `<span style="font-size:18px;">🗺️</span> 参考図: ${escapeHtml(displayTitle)}` +
                (missing ? '<span class="ref-missing-note">同梱なし</span>' : '');
              btn.onclick = (e) => {
                e.stopPropagation();
                jumpToFileName(refName);
              };
              refContainer.appendChild(btn);
            });
          }
        }
        // -------------------------------------------------------------------------------------------------
        async function showPreview(index, options = {}) {
          if (index < 0 || index >= AppState.files.length) return;
          if (AppState.currentIndex === index && !options.force) {
            // 【修正 v0.89】同じファイルを再選択したとき isNavigating が true のまま
            // 残り、次の通常選択が履歴に積まれなくなっていた。
            AppState.isNavigating = false;
            updateHistoryButtons();
            return;
          }
          if (!AppState.isNavigating && !options.force) {
            AppState.history.splice(AppState.historyPointer + 1);
            AppState.history.push(index);
            AppState.historyPointer++;
          }
          AppState.isNavigating = false;
          updateHistoryButtons();
          NativePdf.stop();
          if (PdfMetadata.cancel) PdfMetadata.cancel();
          PdfPane.dispose();
          OfficeView.dispose();   // 【追加 0.178】
          TextView.dispose();     // 【追加 0.179】
          if (AppState.previewUrl) {
            revokePreviewUrl(AppState.previewUrl);
            AppState.previewUrl = null;
          }
          if (window.currentCadRenderer) {
            window.currentCadRenderer.destroy();
            window.currentCadRenderer = null;
          }
          AppState.currentIndex = index;
          PdfDisplay.begin(AppState.files[index], options);
          PdfDisplay.update();
          // 【追加 0.110】この表示の世代番号。await をまたぐ処理は、
          // 自分の番がまだ続いているかをこの番号で確かめる。
          const token = ++AppState.previewToken;
          const attrToken = ++AppState.attrToken;
          cancelCadParse('preview');   // 【追加 0.212】前の図面の解析を止める (コードレビュー_0209 の M1)
          PdfFocus.handed = false;
          clearTimeout(PdfFocus.timer);
          const fileData = AppState.files[index];
          PageBar.hide();
          LayerPanel.hide();
          SvgLayers.dispose();   // 【追加 0.195】
          document.querySelectorAll('.viewer-element').forEach(el => el.style.display = 'none');
          document.getElementById('view-text').textContent = '';
          const viewImageEl = document.getElementById('view-image');
          viewImageEl.removeAttribute('src');
          if (typeof window.resetImageTransform === 'function') window.resetImageTransform();
          document.getElementById('view-doc').src = 'about:blank';
          if (fileData.type !== 'unsupported' && fileData.type !== 'folder' && fileData.type !== 'text' && fileData.type !== 'cad' &&
            fileData.type !== 'office' && fileData.file) {   // 【変更 0.178】office も URL は要らない
            AppState.previewUrl = createTrackedObjectURL(fileData.file);
          }
          const strategy = PreviewStrategies[fileData.type] || PreviewStrategies.unsupported;
          await strategy(fileData, viewImageEl, token);
          // 【追加 0.110】表示の組み立てに時間がかかっている間に別のファイルへ
          // 移られていたら、この先 (属性パネル・参照図面ボタン・ステータスバー) は
          // すべて古い情報なので、書かずに終える。
          if (isPreviewStale(token)) return;
          AppState.isThumbPaused = false;
          processThumbQueue();
          // サニタイズ処理を通して安全に挿入
          const rawHtml = fileData.attrHtml || `<div class="attr-row attr-note">※XML上に紐づく属性情報が見つかりません。</div>`;
          const attrEl = document.getElementById('overlay-attr');
          attrEl.innerHTML = safeSanitize(rawHtml);
          // 【追加 0.152】属性の中の参考図ボタンにも「同梱なし」を出す。
          // このボタンの文字列は XML を解析した時点で作られており、そのときには
          // まだ逆引き索引もファイル名の索引も無い。差し込んだ後の DOM を見て
          // 印を付けるのが、解析側に手を入れずに済む一番素直な方法。
          attrEl.querySelectorAll('.ref-jump-btn[data-filename]').forEach(b => {
            const nm = b.getAttribute('data-filename') || '';
            if (refIndexOf(normRefName(nm), index) >= 0) return;   // 【変更 0.279】
            b.classList.add('is-missing');
            b.title = 'この参考図は電子成果品に含まれていません';
            b.textContent = '🗺️ ' + nm + ' (同梱なし)';
          });
          // 【追加 v0.89】XML由来の属性に続けて、ファイル自身の属性(形式・バージョン・
          // 文字コード等)と EXIF を非同期で追記する。表示中のファイルが切り替わって
          // いたら破棄する(遅延して古い情報が出るのを防ぐ)。
          if (fileData.file) {
            FileInfo.html(fileData).then(extra => {
              if (attrToken !== AppState.attrToken || isPreviewStale(token)) return;
              if (extra) attrEl.insertAdjacentHTML('beforeend', safeSanitize(extra));
              // 【追加 0.219】信憑性確認・改ざん検知の結果を先頭の段 (管理XMLの属性情報) にも 1 行で出す
              const ar = PhotoAuth.isTarget(fileData.name) ? PhotoAuth.cache.get(fileData.file) : null;
              if (ar) {
                const sum = safeSanitize(PhotoAuth.summaryRow(ar, true));
                const hd = attrEl.querySelector('.attr-header');
                if (hd) hd.insertAdjacentHTML('afterend', sum); else attrEl.insertAdjacentHTML('afterbegin', sum);
              }
            }).catch(() => {});
          }
          // 【変更 0.150】関連の帯を先に更新し、右下のボタンはその結果で決める。
          RefStrip.update(index, fileData);
          renderRefButtons(index, fileData);
          // ツリーの選択状態を同期(祖先を自動展開してスクロール)
          if (TreeView.rootEl) TreeView.select(fileData.id, true);
          // ツールバーの状態(上へ/ルート/前後ボタン)を更新
          updateNavState();
        }
