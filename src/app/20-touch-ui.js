        // =================================================================================================
        // 初期化
        // =================================================================================================
        // =================================================================================================
        // 【追加 0.194】指の操作と画面の配置 (TouchUI)
        //
        // 0.193 までは、写真 (img#view-image) と図面 (canvas#view-cad-drawing) が
        // touch-action:none なのに、受け手がマウスの mousedown / mousemove だけだった。
        // 指で触るとブラウザもビューワも動かず、移動も拡大もできなかった
        // (タッチ入力の試験で、写真・図面とも位置が変わらないことを確かめた)。
        // PDFium の表示は Pointer Events なので 1 本指の移動はできたが、ピンチは無かった。
        //
        // ここでは指 (pointerType === 'touch') だけを引き受け、マウスはこれまでどおり
        // 各表示の受け手に任せる。3 つの表示で同じ操作にする:
        //   1 本指のドラッグ … 移動 (パン)
        //   2 本指のピンチ   … 指の間を中心に拡大縮小 (2 本指のまま動かせば移動も)
        //   ダブルタップ     … 全体に合わせた表示 ⇔ 2.5 倍 を切り替え
        //   左右のスワイプ   … 全体に合わせて表示しているときだけ、前 / 次のファイルへ
        //                      (拡大しているときは、横に払っても移動になる)
        //
        // あわせて、画面の配置にかかわる次のものもここで受け持つ。
        //   ・ツリーの表示 / 非表示 (T キー・ツールバーの「ツリー」)。幅が狭い画面
        //     (900px 以下) では、ツリーを左から引き出す形にする。
        //   ・パンくず (#crumbs): 今いる場所を 1 行で出し、どの段も押せば移る。
        //   ・ツールバーの整理: 表示中のファイル用の操作 (拡大縮小・合わせ方・
        //     PDF の表示方式・レイヤ・サムネイルの列数) を右下の操作盤 (#view-dock) へ、
        //     一度決めたら変えない設定 (背景色・ホイールの向き・ツールバーの大きさ・
        //     共通キー優先) を ⚙ の設定 (#settings-pop) へ移す。要素は作り直さず
        //     移すだけなので、id とイベントはそのまま働く。
        // =================================================================================================
        const TouchUI = {
          DRAWER_MQ: '(max-width: 900px)',
          TREE_KEY: 'edeliv-viewer-tree-hidden',
          drawer: false,
          lastIndex: -1,
          init() {
            TouchUI.arrangeToolbar();
            TouchUI.initExtras();   // 【追加 0.202】
            TouchUI.initPhase1();   // 【追加 0.206】
            TouchUI.initPolish();   // 【追加 0.210】
            TouchUI.initRotate();   // 【追加 0.213】
            TouchUI.initTree();
            TouchUI.initCrumbs();
            TouchUI.initResizer();
            TouchUI.attachGestures();
            TouchUI.initPhase2();
            TouchUI.initPhase3();
            TouchUI.initStableDock();
          },
          // 0.233: DOM順とTab順を揃え、可変操作だけをスクロールする。
          initStableDock() {
            const dock = document.getElementById('view-dock');
            const tools = document.createElement('div'); tools.id = 'dock-tools';
            const file = document.getElementById('dock-file');
            Array.from(dock.children).forEach(el => { if (el !== file) tools.appendChild(el); });
            dock.append(tools, file);
            const layout = () => {
              const width = dock.parentElement.clientWidth;
              const scale = ToolbarSize.current / 100;
              const stacked = width < 720 * scale;
              const compact = width - 40 < 230 * scale;
              if (dock.classList.contains('dock-stacked') !== stacked || dock.classList.contains('dock-compact') !== compact) TouchUI.closeZoomMenu?.();
              dock.classList.toggle('dock-stacked', stacked);
              dock.classList.toggle('dock-compact', compact);
              TouchUI.updateRot();
            };
            let pending = false;
            const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; layout(); }); } };
            if (window.ResizeObserver) { const ro = new ResizeObserver(schedule); ro.observe(document.getElementById('viewer-column')); ro.observe(dock); }
            window.addEventListener('resize', schedule);
            layout(); TouchUI.refresh();
          },
          visibleControl(el) {
            if (!el || el.hidden || !el.getClientRects().length) return false;
            if (el.closest('#sidebar') && (document.body.classList.contains('tree-hidden') ||
                (document.body.classList.contains('tree-drawer') && !document.body.classList.contains('tree-open')))) return false;
            return getComputedStyle(el).visibility !== 'hidden';
          },
          bindMenuKeys(pop, trigger, close) {
            pop.addEventListener('keydown', e => {
              if (e.ctrlKey || e.altKey || e.metaKey) return;
              e.stopPropagation();
              if (e.key === 'Tab') { close(); trigger.focus(); return; }
              if (e.key === 'Escape') { e.preventDefault(); close(); trigger.focus(); return; }
              if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Backspace'].includes(e.key)) { e.preventDefault(); return; }
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              const buttons = Array.from(pop.querySelectorAll('button:not([hidden]):not(:disabled)'));
              if (!buttons.length) return;
              const i = buttons.indexOf(document.activeElement);
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
                (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
              buttons[next].focus();
            });
            pop.addEventListener('focusout', e => {
              if (e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== trigger) close();
            });
          },
          openSearch() {
            if (TouchUI.drawer) TouchUI.setDrawerOpen(true);
            else if (document.body.classList.contains('tree-hidden')) TouchUI.toggleTree();
            document.getElementById('tb-search').focus();
          },
          initPhase3() {
            const pane = document.getElementById('content-pane');
            const workspace = document.getElementById('workspace');
            const column = document.createElement('div'); column.id = 'viewer-column';
            pane.before(column); column.appendChild(pane);
            const shelf = document.createElement('div'); shelf.id = 'viewer-shelf'; column.appendChild(shelf);
            const attr = document.getElementById('overlay-attr');
            const host = document.createElement('aside'); host.id = 'attr-host'; host.setAttribute('aria-label', 'ファイル属性');
            host.innerHTML = '<div class="attr-heading"><strong>属性</strong><button type="button" id="attr-close">閉じる</button></div>';
            pane.appendChild(host); host.appendChild(attr);
            const close = document.getElementById('attr-close');
            close.addEventListener('click', () => {
              document.getElementById('attr-toggle-btn').click();
              const trigger = document.getElementById('attr-toggle-btn');
              (trigger.getClientRects().length ? trigger : document.getElementById('tb-more')).focus();
            });
            close.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
            host.addEventListener('keydown', e => {
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.click(); }
            });
            const controls = document.createElement('div'); controls.id = 'tree-controls';
            document.getElementById('sidebar').prepend(controls);
            const searchGroup = document.getElementById('tb-search').closest('.tb-group');
            const modeGroup = document.getElementById('tb-mode-group').closest('.tb-group');
            const entry = document.createElement('button'); entry.type = 'button'; entry.className = 'tb-btn';
            entry.id = 'tb-search-entry'; entry.textContent = '名前で検索'; entry.title = 'ツリーを開いて名前で検索 ( / )';
            const entryGroup = document.createElement('div'); entryGroup.className = 'tb-group';
            searchGroup.before(entryGroup); entryGroup.appendChild(entry);
            controls.append(modeGroup, searchGroup);
            controls.addEventListener('keydown', e => {
              if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) e.stopPropagation();
            });
            entry.addEventListener('click', () => TouchUI.openSearch());
            entry.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
            const row = document.createElement('div'); row.className = 'set-row';
            row.innerHTML = '<span class="set-label">閲覧領域の配置</span><div class="set-value">' +
              '<label><input type="checkbox" id="layout-pin-attr">属性を右側に固定 (広い画面のみ)</label>' +
              '<label><input type="checkbox" id="layout-bottom-dock">操作盤を内容の外の下端に置く</label>' +
              '<span class="set-note">未選択の場合は内容に重ねて表示します。右側固定は、ツリーを除いた幅が900px以上のときに適用します。</span></div>';
            document.getElementById('settings-pop').appendChild(row);
            const pin = document.getElementById('layout-pin-attr'), bottom = document.getElementById('layout-bottom-dock');
            for (const input of [pin, bottom]) {
              try { input.checked = localStorage.getItem('edeliv-' + input.id) === '1'; } catch (e) {}
              input.addEventListener('change', () => {
                try { localStorage.setItem('edeliv-' + input.id, input.checked ? '1' : '0'); } catch (e) {}
                apply();
              });
            }
            const tools = ['page-bar', 'text-tools', 'view-dock'].map(id => document.getElementById(id));
            const apply = () => {
              // object-fitの基準寸法が変わっても、自由拡大した写真の実倍率と中心を保つ。
              const imageState = AppState.imgState;
              const keepImage = currentViewKind() === 'image' && imageState && !imageState.fit;
              const imageWidth = keepImage ? ImageView.renderedSize().w : 0;
              const shown = attr.classList.contains('show');
              // 非表示になる直前の横幅を使い、固定状態の往復で判定が揺れないようにする。
              const available = column.clientWidth + (host.parentElement === workspace && !host.hidden ? host.offsetWidth : 0);
              host.hidden = !shown;
              document.getElementById('attr-toggle-btn').setAttribute('aria-expanded', String(shown));
              const pinned = pin.checked && !TouchUI.drawer && available >= 900;
              const target = pinned ? workspace : pane;
              let changed = false;
              if (host.parentElement !== target) { target.appendChild(host); changed = true; }
              const toolTarget = bottom.checked ? shelf : pane;
              for (const tool of tools) if (tool.parentElement !== toolTarget) { toolTarget.appendChild(tool); changed = true; }
              if (imageWidth > 0) {
                const width = ImageView.renderedSize().w;
                if (width > 0 && Math.abs(width - imageWidth) > 0.01) {
                  imageState.scale *= imageWidth / width;
                  ImageView.apply();
                }
              }
              const key = [shown, pinned, bottom.checked].join('/');
              if (changed || TouchUI.layoutKey !== key) { TouchUI.closeZoomMenu?.(); TouchUI.layoutKey = key; TouchUI.relayout(); }
            };
            new MutationObserver(apply).observe(attr, { attributes: true, attributeFilter: ['class'] });
            let scheduled = false;
            const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; apply(); }); } };
            if (window.ResizeObserver) { const observer = new ResizeObserver(schedule); observer.observe(workspace); observer.observe(column); }
            window.addEventListener('resize', schedule);
            apply();
          },
          // 0.231: リサイズ、ボタン倍率、実際の折り返しから整理段階を決める。
          initPhase2() {
            const tb = document.getElementById('toolbar');
            const pane = document.getElementById('content-pane');
            let frame = 0;
            const fit = () => {
              frame = 0;
              if (!tb.clientWidth) return;
              tb.classList.remove('toolbar-compact', 'toolbar-small', 'toolbar-tiny');
              const overflow = () => {
                const groups = Array.from(tb.children).filter(el => el.getBoundingClientRect().width > 0);
                return tb.scrollWidth > tb.clientWidth + 1 || groups.some(el =>
                  el.getBoundingClientRect().top > groups[0].getBoundingClientRect().top + 4);
              };
              if (overflow()) tb.classList.add('toolbar-compact');
              if (overflow()) tb.classList.add('toolbar-small');
              if (overflow()) tb.classList.add('toolbar-tiny');
              const scale = parseFloat(getComputedStyle(tb).getPropertyValue('--tb-scale')) || 1;
              pane.classList.toggle('controls-narrow', pane.clientWidth < 720 * scale);
            };
            const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
            if (window.ResizeObserver) {
              const observer = new ResizeObserver(schedule);
              observer.observe(tb); observer.observe(pane);
            }
            new MutationObserver(schedule).observe(tb, { attributes: true, attributeFilter: ['style'] });
            window.addEventListener('resize', schedule);
            document.getElementById('search-reset').addEventListener('click', () => {
              document.getElementById('tb-search-clear').click();
              const entry = document.getElementById('tb-search-entry');
              if (entry) entry.focus();
            });
            document.getElementById('search-show-results').addEventListener('click', () => {
              if (TouchUI.drawer) TouchUI.setDrawerOpen(true);
              else if (document.body.classList.contains('tree-hidden')) TouchUI.toggleTree();
              document.getElementById('file-tree').focus();
            });
            for (const id of ['search-reset', 'search-show-results']) {
              document.getElementById(id).addEventListener('keydown', e => {
                if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
              });
            }
            schedule();
          },
          updateSearchState() {
            const state = document.getElementById('search-state');
            const query = TreeView.filterText;
            state.hidden = !query;
            if (!query) return;
            const count = TreeView.searchHits || 0;
            const current = AppState.files[AppState.currentIndex];
            const nodeIndex = current && TreeView.idIndex.get(current.id);
            const excluded = current && (nodeIndex === undefined || !TreeView.nodes[nodeIndex].match);
            const label = '「' + document.getElementById('tb-search').value.trim() + '」' +
              (count ? ' ファイル一致 ' + count + ' 件' : ' 一致するファイルはありません') +
              (excluded ? '。表示中の項目は検索結果の対象外です。' : '');
            const text = document.getElementById('search-state-text');
            if (text.textContent !== label) text.textContent = label;
          },
          // -----------------------------------------------------------------------------------------------
          // ツールバーの整理
          arrangeToolbar() {
            const dock = document.getElementById('view-dock');
            const pop = document.getElementById('settings-pop');
            const groupOf = id => { const el = document.getElementById(id); return el ? el.closest('.tb-group') : null; };
            // 右下の操作盤: サムネイルの列数 / 拡大縮小・合わせ方 / PDF の表示方式 / レイヤ
            const cols = groupOf('tb-cols-dec');
            const zoom = groupOf('tb-fit-both');
            const pdf = document.getElementById('tb-pdf-mode');
            const layerBtn = document.getElementById('layer-toggle-btn');
            const layer = document.createElement('div');
            layer.className = 'tb-group';
            layer.id = 'dock-layer';
            if (layerBtn) layer.appendChild(layerBtn);
            if (cols) { cols.id = 'dock-cols'; dock.appendChild(cols); }
            if (zoom) { zoom.id = 'dock-zoom'; dock.appendChild(zoom); }
            if (pdf) dock.appendChild(pdf);
            dock.appendChild(layer);
            // 設定: 背景色 / ホイールの向き / ツールバーの大きさ / 共通キー優先
            const row = (label, node, note) => {
              if (!node) return;
              const r = document.createElement('div');
              r.className = 'set-row';
              const l = document.createElement('span');
              l.className = 'set-label';
              l.textContent = label;
              r.appendChild(l);
              const v = document.createElement('div');
              v.className = 'set-value';
              v.appendChild(node);
              if (note) { const n = document.createElement('span'); n.className = 'set-note'; n.textContent = note; v.appendChild(n); }
              r.appendChild(v);
              pop.appendChild(r);
            };
            row('右側の背景', groupOf('tb-bg-white'), '白・黒・システム。システムは Windows のダーク・ライトの設定に合わせます');
            const wheel = groupOf('tb-wheel-zoom-dir');
            row('ホイールの向き', wheel, 'ボタンを押すと、拡大と縮小の向きが入れ替わります');
            const size = document.querySelector('#statusbar .sb-size');
            if (size) {
              // 見出しの「ツールバー」は行の見出しと重なるので、選択欄だけを移す
              const sel = document.getElementById('sb-toolbar-size');
              size.remove();
              const g = document.createElement('div');
              g.className = 'tb-group';
              if (sel) g.appendChild(sel);
              row('ボタンの大きさ', g, '上のツールバーと右下の操作盤のボタンをまとめて変えます');
            }
            const keyBox = document.getElementById('pdf-key-priority');
            const keyLabel = keyBox ? keyBox.closest('label') : null;
            if (keyLabel) {
              const g = document.createElement('div');
              g.className = 'tb-group';
              g.appendChild(keyLabel);
              row('標準PDF', g, 'ON にすると、標準PDFの表示をクリックしたあとも ← → などのキーでファイルを送れます。PDF の中の検索・文字の選択を使うときは OFF にしてください');
            }
            // 空になったツールバーの区切りを消す
            document.querySelectorAll('#toolbar > .tb-group').forEach(g => { if (!g.children.length) g.remove(); });
            const btn = document.getElementById('tb-settings');
            const close = () => { pop.hidden = true; btn.classList.remove('active'); btn.setAttribute('aria-expanded', 'false'); };
            // 【追加 0.204】右上の × でも閉じる
            const x = document.getElementById('settings-close');
            if (x) x.addEventListener('click', () => { close(); btn.focus(); });
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const open = pop.hidden;
              pop.hidden = !open;
              btn.classList.toggle('active', open);
              btn.setAttribute('aria-expanded', String(open));
            });
            document.addEventListener('pointerdown', (e) => {
              if (!pop.hidden && !e.target.closest('#settings-pop') && !e.target.closest('#tb-settings')) close();
            });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); btn.focus(); e.stopPropagation(); } }, true);
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.202】右下の操作盤に足すもの (UI改善提案_0199 の 5.2・5.3・6.1・10)
          //   ・ファイルの位置「ファイル 12 / 84」と前 / 次
          //   ・今の合わせ方と倍率「全体 · 83%」。押すと合わせ方と倍率を選べる
          //   ・サムネイルの列数のボタンを「小さく / 大きく」に (＋で小さくなるのが分かりにくかった)
          //   ・PDF の表示方式のボタンに目的を書く
          // あわせて ⚙ の設定に「ファイルを送る範囲」を足し、ツールバーに「開く」を置く。
          initExtras() {
            const dock = document.getElementById('view-dock');
            // ファイルの位置と前 / 次
            const fg = document.createElement('div');
            fg.className = 'tb-group';
            fg.id = 'dock-file';
            fg.innerHTML = '<button class="tb-btn" id="dock-prev" title="同じ一覧の前のファイル (←)">◀</button>' +
              '<span id="dock-filepos" class="dock-label"></span>' +
              '<button class="tb-btn" id="dock-next" title="同じ一覧の次のファイル (→)">▶</button>';
            dock.insertBefore(fg, dock.firstChild);
            document.getElementById('dock-prev').addEventListener('click', () => navPrev());
            document.getElementById('dock-next').addEventListener('click', () => navNext());
            // 合わせ方と倍率
            const out = document.getElementById('tb-zoom-out');
            if (out) {
              const rb = document.createElement('button');
              rb.className = 'tb-btn';
              rb.id = 'zoom-readout';
              rb.title = '今の合わせ方と倍率。押すと合わせ方と倍率を選べます';
              rb.setAttribute('aria-haspopup', 'menu');
              rb.setAttribute('aria-expanded', 'false');
              out.after(rb);
              const menu = document.createElement('div');
              menu.id = 'zoom-menu';
              menu.setAttribute('role', 'menu');
              menu.hidden = true;
              // 【変更 0.206】操作盤の ⛶ ⇔ ⇕ 1:1 を隠し、このメニューにまとめた (UI改善提案_0204 の 4.3)
              // 【変更 0.211】表示の種類に合う項目だけを出す (UI洗練化提案_0209 の 5)。文字のファイルは
              // 文字の大きさを選ぶ (0.206 で 1:1 を隠したため、標準の大きさへ戻す手段が無くなっていた)。
              const items = [['both', '全体に合わせる'], ['width', '幅に合わせる'], ['height', '高さに合わせる'],
                ['1', '100% (等倍)'], null, [0.5, '50%'], [2, '200%'], [4, '400%'],
                ['tstd', '標準の大きさ (15px)'], null, ['t12', '12px'], ['t18', '18px'], ['t24', '24px'],
                null, ['rl', '左へ 90° 回す'], ['rr', '右へ 90° 回す']];   // 【追加 0.213】操作盤に収まらないときだけ出す
              menu.innerHTML = items.map(it => it ? '<button type="button" role="menuitem" data-v="' + it[0] + '">' + it[1] + '</button>'
                : '<div class="zm-sep" role="separator"></div>').join('');
              // 使えない合わせ方は薄くする (元のボタンが無効なとき)
              const src = { both: 'tb-fit-both', width: 'tb-fit-width', height: 'tb-fit-height', '1': 'tb-zoom-100' };
              document.body.appendChild(menu);
              const close = () => { menu.hidden = true; rb.setAttribute('aria-expanded', 'false'); };
              TouchUI.closeZoomMenu = close;
              TouchUI.bindMenuKeys(menu, rb, close);
              let anchorRect = null;
              const position = () => {
                const r = rb.getBoundingClientRect(), margin = 8, gap = 6;
                anchorRect = r;
                const vv = window.visualViewport;
                const left = vv ? vv.offsetLeft : 0, top = vv ? vv.offsetTop : 0;
                const width = vv ? vv.width : innerWidth, height = vv ? vv.height : innerHeight;
                menu.style.maxHeight = 'none'; menu.style.maxWidth = Math.max(0, width - margin * 2) + 'px';
                const h = menu.getBoundingClientRect().height;
                const above = Math.max(0, r.top - top - margin - gap);
                const below = Math.max(0, top + height - r.bottom - margin - gap);
                const up = h <= above || (h > below && above >= below);
                menu.style.maxHeight = (up ? above : below) + 'px';
                const box = menu.getBoundingClientRect();
                menu.style.left = Math.max(left + margin, Math.min(r.right - box.width, left + width - margin - box.width)) + 'px';
                menu.style.top = (up ? Math.max(top + margin, r.top - gap - box.height) : r.bottom + gap) + 'px';
              };
              window.addEventListener('resize', close);
              window.visualViewport?.addEventListener('resize', close);
              window.visualViewport?.addEventListener('scroll', close);
              document.addEventListener('scroll', e => {
                if (menu.hidden || menu.contains(e.target) || !anchorRect) return;
                const r = rb.getBoundingClientRect();
                // 入口を表示するためのスクロール通知が遅れて届く場合は閉じない。
                if (Math.abs(r.x - anchorRect.x) > 0.5 || Math.abs(r.y - anchorRect.y) > 0.5) close();
              }, true);
              rb.addEventListener('click', (e) => {
                e.stopPropagation();
                if (menu.hidden) {
                  TouchUI.closeMoreMenu?.();
                  const z = TouchUI.zoomState() || {};
                  const text = !!z.textPx, cad = !!z.rel;
                  menu.querySelectorAll('button[data-v]').forEach(b => {
                    const v = b.getAttribute('data-v');
                    const tv = v.charAt(0) === 't';
                    const o = document.getElementById(src[v] || '');
                    b.hidden = text ? !tv : (tv || (cad && v === '1'));
                    if (v === 'rl' || v === 'rr') b.hidden = !(dock.classList.contains('rot-in-menu') && ViewCmd.rotation() !== null);
                    b.disabled = !!(o && o.disabled);
                    if (!tv && !isNaN(Number(v)) && v !== '1') b.textContent = (cad ? '全体の ' : '') + Math.round(Number(v) * 100) + '%';
                  });
                  // 区切りは、前後に見える項目があるときだけ
                  menu.querySelectorAll('.zm-sep').forEach(sp => {
                    const vis = el => { while (el && (el.hidden || el.classList.contains('zm-sep'))) el = el.nextElementSibling; return el; };
                    const prevVis = (() => { let el = sp.previousElementSibling; while (el && el.hidden) el = el.previousElementSibling; return el && !el.classList.contains('zm-sep'); })();
                    const nx = vis(sp.nextElementSibling);
                    sp.hidden = !(prevVis && nx && !nx.classList.contains('zm-sep'));
                  });
                }
                menu.hidden = !menu.hidden;
                rb.setAttribute('aria-expanded', String(!menu.hidden));
                if (!menu.hidden) { position(); menu.querySelector('button:not([hidden]):not(:disabled)')?.focus(); }
              });
              menu.addEventListener('click', (e) => {
                const b = e.target.closest('button[data-v]');
                if (!b || b.disabled) return;
                const v = b.getAttribute('data-v');
                if (v === 'rl' || v === 'rr') ViewCmd.rotate(v === 'rl' ? -90 : 90);   // 【追加 0.213】
                else if (v === 'both' || v === 'width' || v === 'height') ViewCmd.fit(v);
                else if (v === 'tstd') TextView.actual();
                else if (v.charAt(0) === 't') { TextView.size = Number(v.slice(1)); TextView.save(); TextView.applyStyle(); }
                else {
                  const z = TouchUI.zoomState();
                  if (z && z.scale > 0) ViewCmd.zoom(Number(v) / z.scale);
                }
                close();
                if (TouchUI.visibleControl(rb)) rb.focus();
                TouchUI.updateReadout();
              });
              document.addEventListener('pointerdown', (e) => {
                if (!menu.hidden && !e.target.closest('#zoom-menu') && !e.target.closest('#zoom-readout')) close();
              });
              document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); rb.focus(); e.preventDefault(); e.stopPropagation(); } }, true);
              // 倍率はホイール・指・キーなど色々な所で変わるので、見えている間だけ少しずつ見直す
              setInterval(() => { if (!document.hidden) { TouchUI.updateReadout(); TouchUI.updateRot(); } }, 250);
            }
            // サムネイルの大きさ: 「小さく」(列を増やす) を左、「大きく」(列を減らす) を右に
            const dec = document.getElementById('tb-cols-dec'), inc = document.getElementById('tb-cols-inc');
            if (dec && inc) {
              inc.textContent = '小さく';
              inc.title = 'サムネイルを小さくする (1 行に並ぶ枚数が増える)';
              dec.textContent = '大きく';
              dec.title = 'サムネイルを大きくする (1 行に並ぶ枚数が減る)';
              const g = dec.parentElement;
              g.insertBefore(inc, g.firstChild);
              g.appendChild(dec);
              g.title = 'サムネイルの大きさ';
            }
            // PDF の表示方式に目的を書く
            const pj = document.getElementById('tb-pdf-js'), pn = document.getElementById('tb-pdf-native');
            // 【変更 0.206】括弧の部分は指の画面では隠す (操作盤を 1 段に収めるため。titleに全文がある)
            if (pj) pj.innerHTML = '見る<span class="pdf-eng">(PDFium)</span>';
            if (pn) pn.innerHTML = '検索・印刷<span class="pdf-eng">(標準)</span>';
            // ⚙ の設定: ファイルを送る範囲
            const pop = document.getElementById('settings-pop');
            if (pop) {
              const r = document.createElement('div');
              r.className = 'set-row';
              r.innerHTML = '<span class="set-label">ファイルを送る範囲</span><div class="set-value">' +
                '<label><input type="radio" name="nav-scope" value="folder"> 同じフォルダ (分類表示では同じ分類) のファイルだけ</label>' +
                '<label><input type="radio" name="nav-scope" value="tree"> ツリーの順 (フォルダも含む)</label>' +
                '<span class="set-note">← → ・◀ ▶ ・左右のスワイプで移る範囲です。「同じフォルダのファイルだけ」では、フォルダの最後で止まります</span></div>';
              const first = pop.querySelector('.set-row');
              pop.insertBefore(r, first || null);
              r.querySelectorAll('input[name="nav-scope"]').forEach(x => {
                x.checked = x.value === NavScope.mode;
                x.addEventListener('change', () => { if (x.checked) NavScope.set(x.value); });
              });
            }
            // 開く: 別の成果品フォルダを開くため、起動画面に戻る
            const ob = document.getElementById('tb-open');
            if (ob) ob.addEventListener('click', () => {
              if (window.confirm('別の電子成果品(電子納品物)フォルダを開くため、起動画面に戻ります。よろしいですか？')) { AppState.leaving = true; location.reload(); }
            });
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.206】UI改善提案_0204 の第 1 段 (作者が「第1段まで」を選んだ)
          //   ・⚙ 設定と印刷のパネルを、ツールバーの実際の下端の下に出す (--tb-bottom)。
          //     指の画面でツールバーが 2 段になると、設定が 2 段目に重なっていた。
          //   ・指で操作する画面では、使う頻度の低いボタン (ルート・属性・信憑性確認・全画面・印刷・?) を
          //     「…」の「その他」メニューへ移し、ツールバーを 1 段に収める。幅 900px 以下では
          //     分類 / フォルダもここへ。元のボタンは隠すだけで、メニューは元のボタンを押す。
          //     マウスの画面は今の並びのまま (CSS の pointer: coarse のときだけ)。
          initPhase1() {
            const root = document.documentElement;
            const tb = document.getElementById('toolbar');
            const setBottom = () => {
              const r = tb.getBoundingClientRect();
              if (r.height > 0) root.style.setProperty('--tb-bottom', Math.round(r.bottom) + 'px');
            };
            if (window.ResizeObserver) new ResizeObserver(setBottom).observe(tb);
            window.addEventListener('resize', setBottom);
            setBottom();
            // 「その他」
            const set = document.getElementById('tb-settings');
            if (!set) return;
            const more = document.createElement('button');
            more.className = 'tb-btn';
            more.id = 'tb-more';
            more.textContent = '…';
            more.title = 'その他の操作';
            more.setAttribute('aria-label', 'その他の操作');
            more.setAttribute('aria-haspopup', 'menu');
            more.setAttribute('aria-expanded', 'false');
            more.setAttribute('aria-controls', 'more-pop');
            set.after(more);
            const pop = document.createElement('div');
            pop.id = 'more-pop';
            pop.setAttribute('role', 'menu');
            pop.hidden = true;
            // 【変更 0.211】見出しでまとめた (UI洗練化提案_0209 の 3)
            const items = ['表示', ['tb-mode-group', '分類で表示', 'mode'], ['tb-mode-folder', 'フォルダで表示', 'mode'],
              ['fullscreen-btn', '全画面', 'fs'], '場所', ['tb-root', 'ルートへ'], ['tb-up', '1階層上へ'],
              ['btn-back', '閲覧履歴を戻る'], ['btn-forward', '閲覧履歴を進む'],
              '確認・出力', ['attr-toggle-btn', '属性', 'toggle'], ['tb-auth', '信憑性確認'], ['tb-print', '印刷'],
              'アプリ', ['tb-open', '別の成果品を開く'], ['tb-help', 'ヘルプ(キー操作)']];
            pop.innerHTML = items.map(it => typeof it === 'string'
              ? '<div class="mp-head" role="presentation">' + it + '</div>'
              : '<button type="button" role="menuitem" data-for="' + it[0] + '" data-kind="' + (it[2] || '') + '">' + it[1] + '</button>').join('');
            document.body.appendChild(pop);
            // ツールバーから全部「その他」へ移るまとまりは、区切りごと隠す
            const moved = new Set(['tb-root', 'attr-toggle-btn', 'tb-auth', 'fullscreen-btn', 'tb-print', 'tb-help']);
            document.querySelectorAll('#toolbar > .tb-group').forEach(g => {
              const kids = Array.from(g.children);
              if (kids.length && kids.every(k => moved.has(k.id))) g.classList.add('more-only');
            });
            const close = () => { pop.hidden = true; more.classList.remove('active'); more.setAttribute('aria-expanded', 'false'); };
            TouchUI.closeMoreMenu = close;
            TouchUI.bindMenuKeys(pop, more, close);
            const open = () => {
              TouchUI.closeZoomMenu?.();
              pop.querySelectorAll('button[data-for]').forEach(b => {
                const o = document.getElementById(b.getAttribute('data-for'));
                if (!o) { b.hidden = true; return; }
                b.hidden = TouchUI.visibleControl(o);
                b.disabled = !!o.disabled;
                const k = b.getAttribute('data-kind');
                if (k === 'mode' || k === 'toggle') b.setAttribute('aria-pressed', String(o.classList.contains('active')));
                else if (k === 'fs') b.setAttribute('aria-pressed', String(!!document.fullscreenElement));
              });
              pop.querySelectorAll('.mp-head').forEach(head => {
                let next = head.nextElementSibling, any = false;
                while (next && !next.classList.contains('mp-head')) { if (!next.hidden) any = true; next = next.nextElementSibling; }
                head.hidden = !any;
              });
              pop.hidden = false;
              more.classList.add('active');
              more.setAttribute('aria-expanded', 'true');
              const first = pop.querySelector('button:not([hidden]):not(:disabled)');
              if (first) first.focus();
            };
            more.addEventListener('click', (e) => { e.stopPropagation(); if (pop.hidden) open(); else close(); });
            pop.addEventListener('click', (e) => {
              const b = e.target.closest('button[data-for]');
              if (!b || b.disabled) return;
              close();
              more.focus();
              const o = document.getElementById(b.getAttribute('data-for'));
              if (o) o.click();
            });
            document.addEventListener('pointerdown', (e) => {
              if (!pop.hidden && !e.target.closest('#more-pop') && !e.target.closest('#tb-more')) close();
            });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); more.focus(); e.stopPropagation(); } }, true);
          },
          // -----------------------------------------------------------------------------------------------
          // 【追加 0.210】見た目の洗練 (UIの洗練化_0209)。CSS は [CSS] 10。
          //   ・ヘルプの中身を .help-body に包み、見出しと × を残して中だけを送る
          //   ・⚙ を線画のアイコンに
          //   ・操作盤の高さを --dock-h に入れ、ページ送り・文字の切替をその真上に置く
          initPolish() {
            const card = document.querySelector('#overlay-help .help-card');
            if (card && !card.querySelector('.help-body')) {
              const body = document.createElement('div');
              body.className = 'help-body';
              Array.from(card.children).forEach(el => {
                if (el.tagName !== 'H2' && !el.classList.contains('help-close')) body.appendChild(el);
              });
              card.appendChild(body);
            }
            const set = document.getElementById('tb-settings');
            if (set) { set.innerHTML = Icons.html('gear'); set.setAttribute('aria-label', '設定'); }
            const dock = document.getElementById('view-dock');
            if (dock && window.ResizeObserver) {
              const root = document.documentElement;
              new ResizeObserver(() => {
                const h = dock.hidden ? 0 : Math.round(dock.getBoundingClientRect().height);
                if (h > 0) root.style.setProperty('--dock-h', h + 'px');
              }).observe(dock);
            }
          },
          // 今の表示の倍率。{ scale: 1 = 100%, mode: 'both'|'width'|'height'|null }。出せないときは null。
          zoomState() {
            const s = PdfPane.session;
            if (s && s.pdf) return { scale: s.scale, mode: s.fitMode || null };
            const kind = currentViewKind();
            if (kind === 'image') {
              const r = ImageView.renderedSize(), el = ImageView.el;
              const nw = el.naturalWidth;
              if (!nw || !r.w) return null;
              const st = AppState.imgState, k = r.w / nw;
              const near = (a, b) => Math.abs(a - b) < 0.005 * Math.max(1, b);
              let mode = null;
              // 【変更 0.213】回しているときも、回したあとの見た目で合わせ方を判定する
              if (near(st.scale, ImageView.fitScale('both'))) mode = 'both';
              else if (near(st.scale, ImageView.fitScale('width'))) mode = 'width';
              else if (near(st.scale, ImageView.fitScale('height'))) mode = 'height';
              return { scale: k * st.scale, mode };
            }
            if (kind === 'cad') {
              const r = window.currentCadRenderer;
              if (!r || !r.doc || !r.view) return null;
              const mode = r.fitScale && Math.abs(r.view.scale / r.fitScale - 1) < 0.01 ? 'both' : null;
              // 【変更 0.211】図面の倍率は「全体に合わせた大きさ」を 100% として出す (画面の画素あたりの
              // 図面の単位では、人が読んで意味の分かる数にならなかった)。UI洗練化提案_0209 の 5
              if (r.fitScale > 0) return { scale: r.view.scale / r.fitScale, mode, rel: true };
              return { scale: r.view.scale, mode };
            }
            // 【追加 0.211】文字のファイル: 表 (CSV) は Excel と同じ倍率、文字は文字の大きさ (px)
            if (kind === 'text' && TextView.mode !== 'table') {
              return { scale: TextView.size / 15, mode: null, textPx: TextView.size };
            }
            if (kind === 'office' || kind === 'text') {
              const lib = OfficeView.lib;
              let z = null;
              if (lib) { try { z = lib.viewer.getScale(); } catch (e) {} } else if (OfficeView.content) z = OfficeView.zoom;
              return (typeof z === 'number' && z > 0) ? { scale: z, mode: null } : null;
            }
            return null;
          },
          updateReadout() {
            const rb = document.getElementById('zoom-readout');
            if (!rb) return;
            const g = document.getElementById('dock-zoom');
            if (g && g.hidden) return;
            const z = TouchUI.zoomState();
            let t = '';
            if (z) {
              const p = z.scale * 100;
              const pct = (p < 10 ? p.toFixed(1) : String(Math.round(p))) + '%';
              const name = { both: '全体', width: '幅', height: '高さ' }[z.mode];
              if (z.textPx) t = '文字 ' + z.textPx + 'px';            // 【追加 0.211】
              else if (z.rel) t = z.mode === 'both' ? '全体' : '全体の ' + pct;   // 【追加 0.211】図面
              else t = name ? name + ' · ' + pct : pct;
            }
            rb.hidden = !t;
            if (t) t += ' ▾';
            if (rb.textContent !== t) rb.textContent = t;
          },
          // 【追加 0.213】表示の回転のボタン (操作盤の倍率の右)。写真・画像・図面・PDF (PDFium) のときだけ出す。
          // 狭い画面で操作盤が 2 段に折り返すときは、ボタンを隠して倍率のメニューの中に出す (rot-in-menu)。
          initRotate() {
            const dock = document.getElementById('view-dock');
            if (!dock) return;
            const g = document.createElement('div');
            g.className = 'tb-group';
            g.id = 'dock-rot';
            g.hidden = true;
            g.innerHTML = '<button type="button" class="tb-btn" id="dock-rotl" title="左へ 90 度回す (Shift+R)">' + Icons.html('rotl', '左へ回す') + '</button>' +
              '<span class="dock-label" id="dock-rotdeg" hidden></span>' +
              '<button type="button" class="tb-btn" id="dock-rotr" title="右へ 90 度回す (R)">' + Icons.html('rotr', '右へ回す') + '</button>';
            const zoom = document.getElementById('dock-zoom');
            if (zoom && zoom.parentNode === dock) zoom.after(g); else dock.appendChild(g);
            document.getElementById('dock-rotl').addEventListener('click', () => ViewCmd.rotate(-90));
            document.getElementById('dock-rotr').addEventListener('click', () => ViewCmd.rotate(90));
          },
          updateRot() {
            const g = document.getElementById('dock-rot');
            if (!g) return;
            const dock = document.getElementById('view-dock');
            const tools = document.getElementById('dock-tools') || dock;
            const deg = ViewCmd.rotation();
            const on = deg !== null;
            if (g.hidden === on) g.hidden = !on;
            const lab = document.getElementById('dock-rotdeg');
            const t = on && deg ? deg + '°' : '';
            if (lab.textContent !== t) lab.textContent = t;
            if (lab.hidden !== !t) lab.hidden = !t;
            const title = t ? '表示を ' + t + ' 回しています (ファイルは変わりません)' : '';
            if (g.title !== title) g.title = title;
            // 操作盤が折り返して 2 段になるなら、倍率のメニューへ移す
            // 【変更 0.216】判定は、操作盤の置き場所の幅・見えている部品・文字が変わったときだけにする。
            // 0.215 までは 250 ms ごとに class を外して付け直し、何もしていない間も配置を計算し直していた
            // (コードレビュー_0213 の N4)。
            const host = tools;
            // 【変更 0.217】操作部の大きさ (⚙ の設定、--tb-scale) と指の画面かどうかも含める。0.216 は含めず、
            // 大きさを 200% などに変えて回転ボタンが 2 段目に折り返しても、メニューへ移さなかった
            // (外部のコードレビュー_0216 の R2)。
            const coarse = (TouchUI._coarseMq || (TouchUI._coarseMq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null));
            const sig = on + '|' + dock.hidden + '|' + (host ? host.clientWidth : 0) + '|' +
              ToolbarSize.current + '|' + (coarse && coarse.matches ? 1 : 0) + '|' +
              Array.from(tools.children).map(c => c.hidden ? 0 : 1).join('') + '|' + tools.textContent;
            if (sig === TouchUI._rotSig) return;
            TouchUI._rotSig = sig;
            dock.classList.remove('rot-in-menu');
            if (on && !dock.hidden) {
              const children = Array.from(tools.children).filter(c => !c.hidden && getComputedStyle(c).display !== 'none');
              const gap = parseFloat(getComputedStyle(tools).columnGap) || 0;
              const needed = children.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) + Math.max(0, children.length - 1) * gap;
              if (needed > tools.clientWidth + 1 && TouchUI.visibleControl(document.getElementById('zoom-readout'))) dock.classList.add('rot-in-menu');
            }
          },
          updateFilePos() {
            const g = document.getElementById('dock-file');
            if (!g) return false;
            const pos = NavScope.position();
            const on = !!AppState.files[AppState.currentIndex];
            g.hidden = !on;
            if (on) {
              const grouped = TreeMode.current === 'group';
              const label = pos ? (grouped ? '分類内 ' : 'フォルダ内 ') + pos.i + ' / ' + pos.n : 'ツリー順';
              const descriptionText = label + (TreeView.filterText ? ' (絞込中)' : '');
              const labelEl = document.getElementById('dock-filepos');
              labelEl.textContent = label; labelEl.title = descriptionText;
              g.setAttribute('role', 'group'); g.setAttribute('aria-label', descriptionText);
              document.getElementById('dock-prev').disabled = !hasPrevFile();
              document.getElementById('dock-next').disabled = !hasNextFile();
              for (const [dir, word, key] of [['prev', '前', '←'], ['next', '次', '→']]) {
                const description = pos ? '同じ' + (grouped ? '分類' : 'フォルダ') + 'の' + word + 'のファイル' : 'ツリー順の' + word + 'の項目（フォルダを含む）';
                for (const id of ['dock-' + dir, 'nav-' + dir]) {
                  const button = document.getElementById(id);
                  if (button) {
                    button.title = description + ' (' + key + ')';
                    button.setAttribute('aria-label', description);
                  }
                }
              }
            }
            return on;
          },
          // 選択や表示が変わったとき (updateNavState の末尾から呼ぶ)
          refresh() {
            if (TouchUI._menuIndex !== AppState.currentIndex) { TouchUI.closeZoomMenu?.(); TouchUI._menuIndex = AppState.currentIndex; }
            TouchUI.updateSearchState();
            const kind = currentViewKind();
            document.body.classList.toggle('view-gallery', kind === 'gallery');   // 【追加 0.210】端の ◀ ▶ を一覧で隠す
            const zoomBtn = document.getElementById('tb-fit-both');
            const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
            show('dock-cols', kind === 'gallery');
            show('dock-zoom', !!(zoomBtn && !zoomBtn.disabled));
            show('dock-layer', LayerPanel.available());   // 【変更 0.195】レイヤー化工事写真も
            TouchUI.updateFilePos();    // 【追加 0.202】
            TouchUI.updateReadout();    // 【追加 0.202】
            TouchUI.updateRot();        // 【追加 0.213】
            const dock = document.getElementById('view-dock');
            const tools = document.getElementById('dock-tools');
            const anyTools = Array.from((tools || dock).children).some(c => !c.hidden && getComputedStyle(c).display !== 'none');
            if (tools) tools.hidden = !anyTools;
            const any = anyTools || !document.getElementById('dock-file').hidden;
            dock.hidden = !any;
            if (!TouchUI.visibleControl(document.getElementById('zoom-readout'))) TouchUI.closeZoomMenu?.();
            TouchUI.updateCrumbs();
            // 引き出し式のツリーは、何かを選んだら引っ込める (選んだものが見えるように)。
            // フォルダを開くだけ (▶) なら選択は変わらないので、出したまま。
            // 読み込んだ直後の最初の選択 (ルート) では引っ込めない。
            if (AppState.currentIndex !== TouchUI.lastIndex) {
              const first = TouchUI.lastIndex === -1;
              TouchUI.lastIndex = AppState.currentIndex;
              if (TouchUI.drawer && !first) TouchUI.setDrawerOpen(false);
            }
          },
          // -----------------------------------------------------------------------------------------------
          // ツリーの表示 / 非表示と引き出し式
          initTree() {
            const mq = window.matchMedia ? window.matchMedia(TouchUI.DRAWER_MQ) : null;
            let hidden = false;
            try { hidden = localStorage.getItem(TouchUI.TREE_KEY) === '1'; } catch (e) {}
            document.body.classList.toggle('tree-hidden', hidden);
            const applyMode = (initial) => {
              TouchUI.drawer = !!(mq && mq.matches);
              document.body.classList.toggle('tree-drawer', TouchUI.drawer);
              // 引き出し式になった最初は、ツリーを出しておく (何も選べない画面にしない)
              if (TouchUI.drawer && initial) document.body.classList.add('tree-open');
              if (!TouchUI.drawer) document.body.classList.remove('tree-open');
              TouchUI.syncTreeButton();
              if (!initial) TouchUI.relayout();
            };
            applyMode(true);
            if (mq) {
              if (mq.addEventListener) mq.addEventListener('change', () => applyMode(false));
              else if (mq.addListener) mq.addListener(() => applyMode(false));
            }
            document.getElementById('tb-tree').addEventListener('click', () => TouchUI.toggleTree());
            document.getElementById('tree-backdrop').addEventListener('click', () => TouchUI.setDrawerOpen(false));
          },
          toggleTree() {
            if (TouchUI.drawer) { TouchUI.setDrawerOpen(!document.body.classList.contains('tree-open')); return; }
            const hidden = !document.body.classList.contains('tree-hidden');
            document.body.classList.toggle('tree-hidden', hidden);
            try { localStorage.setItem(TouchUI.TREE_KEY, hidden ? '1' : '0'); } catch (e) {}
            TouchUI.syncTreeButton();
            TouchUI.relayout();
          },
          setDrawerOpen(open) {
            document.body.classList.toggle('tree-open', !!open);
            TouchUI.syncTreeButton();
          },
          syncTreeButton() {
            const b = document.getElementById('tb-tree');
            if (!b) return;
            const shown = TouchUI.drawer ? document.body.classList.contains('tree-open')
              : !document.body.classList.contains('tree-hidden');
            b.classList.toggle('active', shown);
            b.setAttribute('aria-pressed', String(shown));
          },
          // 右側の幅が変わったことを、図面・サムネイル・PDF に知らせる
          relayout() {
            requestAnimationFrame(() => {
              window.dispatchEvent(new Event('resize'));
              try { Gallery.reflow(); } catch (e) {}
            });
          },
          // -----------------------------------------------------------------------------------------------
          // パンくず
          initCrumbs() {
            document.getElementById('crumbs').addEventListener('click', (e) => {
              if (e.target.closest('#crumb-list')) { goUp(); return; }   // 【追加 0.211】一覧へ
              const b = e.target.closest('button[data-id]');
              if (b) goToId(b.getAttribute('data-id'));
            });
          },
          updateCrumbs() {
            const host = document.getElementById('crumbs');
            if (!host) return;
            const f = AppState.files[AppState.currentIndex];
            if (!f) { host.textContent = ''; return; }
            const chain = [];
            let id = f.id, guard = 0;
            while (id && guard++ < 200) { chain.unshift(id); id = parentFolderId(id); }
            const label = (nid) => {
              const idx = AppState.fileIdMap.has(nid) ? AppState.fileIdMap.get(nid) : -1;
              const d = idx >= 0 ? AppState.files[idx] : null;
              return StatusBar._label(nid) || (d && d.name) || nid;
            };
            const parts = chain.map((nid, i) => {
              const last = i === chain.length - 1;
              const t = escapeHtml(label(nid));
              return last ? '<span class="crumb-cur" aria-current="location">' + t + '</span>'
                : '<button type="button" class="crumb" data-id="' + escapeHtml(nid) + '">' + t + '</button>';
            });
            host.innerHTML = parts.join('<span class="crumb-sep" aria-hidden="true">›</span>') +
              // 【追加 0.211】ファイルを見ているときは「一覧へ」(このファイルのある一覧に戻る。位置は保たれる)
              (f.type !== 'folder' && parentFolderId(f.id)
                ? '<button type="button" class="crumb-list" id="crumb-list" title="このファイルのある一覧へ戻る (Backspace)">一覧へ</button>' : '');
            host.scrollLeft = host.scrollWidth;   // 長いときは、今いる場所 (右端) を見せる
          },
          // -----------------------------------------------------------------------------------------------
          // ツリーとの境目: マウスの処理 (mousedown 等) はそのまま。指は Pointer Events で受ける。
          // ダブルクリック・ダブルタップでツリーを畳む / 戻す。
          initResizer() {
            const rz = document.getElementById('resizer-h');
            const side = document.getElementById('sidebar');
            let drag = null, lastTap = 0;
            rz.addEventListener('dblclick', () => TouchUI.toggleTree());
            rz.addEventListener('pointerdown', (e) => {
              if (e.pointerType !== 'touch') return;
              e.preventDefault();
              const now = Date.now();
              if (now - lastTap < 350) { lastTap = 0; TouchUI.toggleTree(); return; }
              lastTap = now;
              drag = { id: e.pointerId, x: e.clientX, w: side.offsetWidth };
              rz.setPointerCapture(e.pointerId);
              rz.classList.add('is-dragging');
            });
            rz.addEventListener('pointermove', (e) => {
              if (!drag || drag.id !== e.pointerId) return;
              const max = Math.max(240, window.innerWidth - 260);
              side.style.width = Math.min(max, Math.max(160, drag.w + e.clientX - drag.x)) + 'px';
            });
            const end = (e) => {
              if (!drag || drag.id !== e.pointerId) return;
              const moved = Math.abs(e.clientX - drag.x) > 4;
              drag = null;
              rz.classList.remove('is-dragging');
              if (moved) { lastTap = 0; TouchUI.relayout(); }
            };
            rz.addEventListener('pointerup', end);
            rz.addEventListener('pointercancel', end);
          },
          // -----------------------------------------------------------------------------------------------
          // 指の操作
          attachGestures() {
            const img = document.getElementById('view-image');
            TouchUI.gesture(img, {
              ready: () => img.offsetWidth > 0 && !!img.getAttribute('src'),
              fitted: () => AppState.imgState.scale <= ImageView.fitScale('both') * 1.001,
              // 【追加 0.202】横に収まっているときだけスワイプ (はみ出していればパン)
              // 【変更 0.213】回したあとの見た目の幅で調べる
              canSwipe: () => { const v = ImageView.visualSize(); return v.w * AppState.imgState.scale <= v.cw + 1; },
              pan: (dx, dy) => { AppState.imgState.tx += dx; AppState.imgState.ty += dy; requestAnimationFrame(ImageView.apply); },
              zoomAt: (x, y, f) => {
                const r = img.parentElement.getBoundingClientRect();
                ImageView.zoomAt(x - r.left, y - r.top, f);
              },
              fit: () => ImageView.fit('both')   // 【変更 0.213】reset() だと回転まで戻るため
            });
            const cad = document.getElementById('view-cad-drawing');
            const R = () => { const r = window.currentCadRenderer; return r && r.canvas === cad && r.doc ? r : null; };
            TouchUI.gesture(cad, {
              ready: () => !!R(),
              fitted: () => { const r = R(); return !r || !r.fitScale || r.view.scale <= r.fitScale * 1.01; },
              canSwipe: () => {
                const r = R(); if (!r) return true;
                const b = r._viewBounds || r.doc.effectiveBounds();
                return r.screenSpan(b).w * r.view.scale <= cad.clientWidth + 1;   // 【変更 0.213】回した向き
              },
              pan: (dx, dy) => { const r = R(); if (r) r.panBy(dx, dy); },   // 【変更 0.213】回した向きに直して動かす
              zoomAt: (x, y, f) => {
                const r = R(); if (!r) return;
                const b = cad.getBoundingClientRect();
                r.zoomAt(x - b.left, y - b.top, f);
              },
              fit: () => { const r = R(); if (r) r.fitToScreen('both'); }
            });
            const stage = PdfPane.stage;
            const S = () => { const s = PdfPane.session; return s && s.pdf && PdfPane.current(s) ? s : null; };
            TouchUI.gesture(stage, {
              ready: () => !!S(),
              fitted: () => { const s = S(); return !s || !!s.fitMode; },
              // 【修正 0.202】0.201 までは「幅・高さ・全体のどれかに合わせているか」で判定していたので、
              // 高さに合わせて横にはみ出したページを横へ動かそうとすると、別のファイルへ移っていた。
              canSwipe: () => {
                // 【変更 0.235】canvas は表示領域いっぱいになったので、ページの幅で判定する
                const s = S();
                return !s || PdfPane.pageCssWidth(s) <= stage.clientWidth + 1;
              },
              pan: (dx, dy) => { const s = S(); if (!s) return; s.tx += dx; s.ty += dy; PdfPane.applyTransform(s); },
              zoomAt: (x, y, f) => {
                const r = stage.getBoundingClientRect();
                PdfPane.zoom(f, x - r.left - r.width / 2, y - r.top - r.height / 2);
              },
              fit: () => PdfPane.fit(PdfPane.defaultFit())
            });
          },
          // el に指の操作をつける。ad は表示ごとの受け口:
          //   ready()  … 今この表示が出ているか
          //   fitted() … 全体に合わせた倍率以下か (ダブルタップで拡大するか全体に戻すかの判定)
          //   canSwipe() … 内容が横に収まっているか (このときだけ横スワイプでファイルを送る)。
          //                無ければ fitted() で代える
          //   pan(dx, dy) / zoomAt(clientX, clientY, 倍率) / fit()
          gesture(el, ad) {
            if (!el) return;
            const pts = new Map();
            let g = null;          // 今の操作
            let lastTap = { t: 0, x: 0, y: 0 };
            const SLOP = 10, SWIPE = 70, DOUBLE_MS = 320;
            const center = () => {
              const a = Array.from(pts.values());
              return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
            };
            const startOne = (p, lock) => ({ n: 1, sx: p.x, sy: p.y, lx: p.x, ly: p.y, t0: Date.now(), lock, moved: false });
            const resetSwipe = () => { el.style.translate = ''; };
            el.addEventListener('pointerdown', (e) => {
              if (e.pointerType !== 'touch' || !ad.ready()) return;
              e.preventDefault();
              e.stopPropagation();
              try { el.setPointerCapture(e.pointerId); } catch (err) {}
              pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pts.size === 1) {
                g = startOne({ x: e.clientX, y: e.clientY }, null);
              } else if (pts.size === 2) {
                resetSwipe();
                const c = center();
                g = { n: 2, cx: c.x, cy: c.y, d: c.d || 1 };
              }
            });
            el.addEventListener('pointermove', (e) => {
              if (e.pointerType !== 'touch' || !pts.has(e.pointerId) || !g) return;
              pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (g.n === 2 && pts.size >= 2) {
                const c = center();
                if (c.d > 0 && g.d > 0) ad.zoomAt(c.x, c.y, c.d / g.d);
                ad.pan(c.x - g.cx, c.y - g.cy);
                g.cx = c.x; g.cy = c.y; g.d = c.d || g.d;
                return;
              }
              if (g.n !== 1) return;
              const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
              if (!g.lock) {
                if (Math.hypot(dx, dy) < SLOP) return;
                g.moved = true;
                // 全体を見ているときの横向きの動きはスワイプ。それ以外は移動。
                const swipeOk = ad.canSwipe ? ad.canSwipe() : ad.fitted();
                g.lock = (swipeOk && Math.abs(dx) > Math.abs(dy) * 1.2) ? 'swipe' : 'pan';
                if (g.lock === 'pan') { ad.pan(dx, dy); g.lx = e.clientX; g.ly = e.clientY; return; }
              }
              if (g.lock === 'swipe') {
                // 指に少しついてくるように見せる (離すと戻る)
                el.style.translate = Math.max(-120, Math.min(120, dx * 0.4)) + 'px 0';
              } else {
                ad.pan(e.clientX - g.lx, e.clientY - g.ly);
                g.lx = e.clientX; g.ly = e.clientY;
              }
            });
            const up = (e) => {
              if (e.pointerType !== 'touch' || !pts.has(e.pointerId)) return;
              const p = pts.get(e.pointerId);
              pts.delete(e.pointerId);
              if (!g) return;
              if (g.n === 2) {
                // 2 本指から 1 本に減ったら、残った指で移動を続ける (倍率は飛ばさない)
                if (pts.size === 1) { const q = pts.values().next().value; g = startOne(q, 'pan'); g.moved = true; }
                else if (pts.size === 0) g = null;
                lastTap.t = 0;
                return;
              }
              if (pts.size > 0) return;
              const cur = g; g = null;
              if (cur.lock === 'swipe') {
                resetSwipe();
                const dx = p.x - cur.sx;
                if (e.type === 'pointerup' && Math.abs(dx) >= SWIPE) { if (dx < 0) navNext(); else navPrev(); }
                lastTap.t = 0;
                return;
              }
              if (cur.moved || e.type !== 'pointerup') { lastTap.t = 0; return; }
              // 触れて離しただけ: ダブルタップの判定
              const now = Date.now();
              if (now - lastTap.t < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
                lastTap.t = 0;
                if (ad.fitted()) ad.zoomAt(p.x, p.y, 2.5); else ad.fit();
              } else {
                lastTap = { t: now, x: p.x, y: p.y };
              }
            };
            el.addEventListener('pointerup', up);
            el.addEventListener('pointercancel', up);
          }
        };

        ViewTheme.init();
        WheelZoomDir.init();
        ToolbarSize.init();   // 【追加 0.172】
        LayerPanel.init();
        Gallery.init();
        PageBar.init();
        RefStrip.init();   // 【追加 0.150】
        ImageView.init();
        initToolbar();
