/* Ikony na pulpicie: siatka, przeciąganie, zaznaczanie myszą (ramka), menu kontekstowe i właściwości.
 * Pulpit to folder główny na Dysku Google: jego zawartość (foldery, pliki) pojawia się tu jako ikony. */
(function () {
  'use strict';

  var CELL_W = 84;
  var CELL_H = 82;
  var PAD = 8;
  var KEY = 'a.iconpos';
  var DRAG_THRESHOLD = 4;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var desktop = null;
  var layer = null;
  var icons = [];
  var pos = {};                  // klucz ikony -> { c, r }
  var activeLayoutMode = window.matchMedia('(max-width: 720px)').matches ? 'mobile' : 'desktop';
  var remoteLayouts = {};
  var selected = new Set();
  var signedIn = false;
  var pendingCell = null;        // docelowa komórka dla nowo tworzonego elementu
  var remoteLayoutLoaded = false;
  var remoteLayoutDisabled = false;
  var remoteLayoutTimer = null;
  var remoteLayoutLoad = null;
  var garageReady = false;
  var resolveGarageReady;
  var garageReadyPromise = new Promise(function (resolve) { resolveGarageReady = resolve; });
  var desktopClipboard = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function keyOf(icon) { return icon.dataset.key; }
  function labelOf(icon) { return $('.icon-label', icon).textContent; }
  function itemOf(icon) { return icon._item || null; }
  function drive() { return window.Drive || null; }
  function localLayoutKey(mode) { return mode === 'mobile' ? KEY + '.mobile' : KEY; }
  function layoutMode() { return window.matchMedia('(max-width: 720px)').matches ? 'mobile' : 'desktop'; }

  function cellAt(clientX, clientY) {
    var r = desktop.getBoundingClientRect();
    return {
      c: Math.max(0, Math.floor((clientX - r.left - PAD) / CELL_W)),
      r: Math.max(0, Math.floor((clientY - r.top - PAD) / CELL_H))
    };
  }

  function selectedItems() {
    return Array.from(selected).map(itemOf).filter(Boolean);
  }

  function grid() {
    return {
      cols: Math.max(1, Math.floor((desktop.clientWidth - PAD) / CELL_W)),
      rows: Math.max(1, Math.floor((desktop.clientHeight - PAD) / CELL_H))
    };
  }

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(localLayoutKey(activeLayoutMode)) || '{}');
      Object.keys(raw).forEach(function (k) {
        var p = raw[k];
        if (p && Number.isInteger(p.c) && Number.isInteger(p.r) && p.c >= 0 && p.r >= 0) pos[k] = { c: p.c, r: p.r };
      });
    } catch (e) { pos = {}; }
  }

  function save() {
    try { localStorage.setItem(localLayoutKey(activeLayoutMode), JSON.stringify(pos)); } catch (e) { /* storage niedostępny */ }
    if (!remoteLayoutLoaded || remoteLayoutDisabled) return;
    clearTimeout(remoteLayoutTimer);
    remoteLayoutTimer = setTimeout(saveRemote, 350);
  }

  async function loadRemoteLayout() {
    var client = window.AAuth && window.AAuth.supabaseClient && window.AAuth.supabaseClient();
    if (!client) return false;
    var sessionResult = await client.auth.getSession();
    var user = sessionResult.data && sessionResult.data.session && sessionResult.data.session.user;
    if (sessionResult.error || !user) return false;

    var result = await client.from('desktop_icon_layout').select('positions').eq('owner_id', user.id).maybeSingle();
    if (result.error) {
      remoteLayoutDisabled = true;
      console.warn('Nie udało się wczytać układu ikon z Supabase:', result.error.message);
      return false;
    }
    var saved = result.data && result.data.positions;
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      if (Object.prototype.hasOwnProperty.call(saved, 'desktop') || Object.prototype.hasOwnProperty.call(saved, 'mobile')) {
        remoteLayouts = saved;
      } else {
        remoteLayouts.desktop = saved;
      }
      if (remoteLayouts[activeLayoutMode] && typeof remoteLayouts[activeLayoutMode] === 'object') {
        pos = {};
        Object.keys(remoteLayouts[activeLayoutMode]).forEach(function (k) {
          var cell = remoteLayouts[activeLayoutMode][k];
          if (cell && Number.isInteger(cell.c) && Number.isInteger(cell.r) && cell.c >= 0 && cell.r >= 0) {
            pos[k] = { c: cell.c, r: cell.r };
          }
        });
      }
    }
    remoteLayoutLoaded = true;
    return true;
  }

  async function saveRemote() {
    var client = window.AAuth && window.AAuth.supabaseClient && window.AAuth.supabaseClient();
    if (!client || remoteLayoutDisabled || !remoteLayoutLoaded) return;
    var sessionResult = await client.auth.getSession();
    var user = sessionResult.data && sessionResult.data.session && sessionResult.data.session.user;
    if (sessionResult.error || !user) return;
    var result = await client.from('desktop_icon_layout').upsert({
      owner_id: user.id,
      positions: Object.assign({}, remoteLayouts, { [activeLayoutMode]: Object.assign({}, pos) }),
      updated_at: new Date().toISOString()
    }, { onConflict: 'owner_id' });
    if (result.error) {
      remoteLayoutDisabled = true;
      console.warn('Nie udało się zapisać układu ikon w Supabase:', result.error.message);
    }
  }

  function key(c, r) { return c + ':' + r; }

  /* Najbliższa wolna komórka siatki względem (c, r). */
  function nearestFree(c, r, taken) {
    var g = grid();
    c = Math.max(0, Math.min(g.cols - 1, c));
    r = Math.max(0, Math.min(g.rows - 1, r));
    if (!taken.has(key(c, r))) return { c: c, r: r };
    var best = null;
    var bestD = Infinity;
    for (var cc = 0; cc < g.cols; cc++) {
      for (var rr = 0; rr < g.rows; rr++) {
        if (taken.has(key(cc, rr))) continue;
        var d = (cc - c) * (cc - c) + (rr - r) * (rr - r);
        if (d < bestD) { bestD = d; best = { c: cc, r: rr }; }
      }
    }
    return best || { c: c, r: r };
  }

  function defaults() {
    var g = grid();
    var taken = new Set();
    var changed = false;
    icons.forEach(function (icon) { var p = pos[keyOf(icon)]; if (p) taken.add(key(p.c, p.r)); });
    var i = 0;
    icons.forEach(function (icon) {
      var k = keyOf(icon);
      if (pos[k]) return;
      var target;
      if (pendingCell && k.indexOf('d:') === 0) {
        target = nearestFree(pendingCell.c, pendingCell.r, taken);
      } else {
        var c;
        var r;
        do {
          if (activeLayoutMode === 'mobile') { c = i % g.cols; r = Math.floor(i / g.cols); }
          else { c = Math.floor(i / g.rows); r = i % g.rows; }
          i++;
        } while (taken.has(key(c, r)) && i < 2000);
        target = { c: c, r: r };
      }
      pos[k] = target;
      taken.add(key(target.c, target.r));
      changed = true;
    });
    if (changed) pendingCell = null;
    return changed;
  }

  function cellOf(icon) {
    var p = pos[keyOf(icon)];
    var g = grid();
    // Okno przeglądarki mogło się zmniejszyć – ikony pozostają w widocznej siatce.
    return { c: Math.min(p.c, g.cols - 1), r: Math.min(p.r, g.rows - 1) };
  }

  function layout() {
    if (defaults()) save();
    icons.forEach(function (icon) {
      var cell = cellOf(icon);
      icon.style.left = (PAD + cell.c * CELL_W) + 'px';
      icon.style.top = (PAD + cell.r * CELL_H) + 'px';
      icon.style.transform = '';
    });
  }

  function arrange() {
    pos = {};
    layout();
    save();
  }

  /* --- zaznaczenie ---------------------------------------------------- */

  function renderSelection() {
    icons.forEach(function (icon) { icon.classList.toggle('selected', selected.has(icon)); });
  }

  function selectOnly(icon) {
    selected = new Set(icon ? [icon] : []);
    renderSelection();
  }

  /* --- przeciąganie ikon ------------------------------------------------ */

  function onIconPointerDown(e) {
    var icon = e.currentTarget;
    if (e.button !== 0) return;
    if (e.ctrlKey || e.metaKey) {
      if (selected.has(icon)) selected.delete(icon); else selected.add(icon);
      renderSelection();
    } else if (!selected.has(icon)) {
      selectOnly(icon);
    }
    icon.focus({ preventScroll: true });

    if (window.matchMedia('(pointer: coarse)').matches) return;
    // Ikony plików z Dysku Google mają włączone natywne przeciąganie (draggable) – obsługuje je dragstart/drag/dragend,
    // żeby dało się je wyciągnąć na pulpit prawdziwego komputera. Tu obsługujemy tylko resztę (foldery, logowanie).
    if (icon.draggable) return;
    var moving = Array.from(selected);
    var startX = e.clientX;
    var startY = e.clientY;
    var pointer = e.pointerId;
    var dragging = false;

    function move(ev) {
      if (ev.pointerId !== pointer) return;
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      if (!dragging) {
        if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
        dragging = true;
        document.body.classList.add('dragging');
        moving.forEach(function (m) { m.classList.add('moving'); });
        try { icon.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
      }
      moving.forEach(function (m) { m.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; });
      var D = drive();
      if (D && D.paintDrop) {
        var items = moving.map(itemOf).filter(Boolean);
        var target = items.length === moving.length ? D.dropTargetAt(ev.clientX, ev.clientY, items.map(function (i) { return i.id; }), moving) : null;
        D.paintDrop(target && items.some(function (i) { return !i.parents || i.parents[0] !== target.id; }) ? target : null);
      }
    }

    function end(ev) {
      if (ev.pointerId !== pointer) return;
      icon.removeEventListener('pointermove', move);
      icon.removeEventListener('pointerup', end);
      icon.removeEventListener('pointercancel', end);
      try { icon.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
      if (!dragging) return;
      document.body.classList.remove('dragging');
      var D = drive();
      var items = moving.map(itemOf).filter(Boolean);
      var target = D && items.length === moving.length ? D.dropTargetAt(ev.clientX, ev.clientY, items.map(function (i) { return i.id; }), moving) : null;
      if (D && D.paintDrop) D.paintDrop(null);
      if (target && items.some(function (i) { return !i.parents || i.parents[0] !== target.id; })) {
        moving.forEach(function (m) {
          m.classList.remove('moving');
          m.style.transform = '';
          m.style.visibility = 'hidden';
        });
        D.moveItems(items, target.id).then(function () {
          moving.forEach(function (m) { if (m.isConnected) m.style.visibility = ''; });
          layout();
        });
        return;
      }
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      var taken = new Set();
      icons.forEach(function (o) { if (moving.indexOf(o) === -1) { var c = cellOf(o); taken.add(key(c.c, c.r)); } });
      moving.forEach(function (m) {
        var from = cellOf(m);
        var targetCell = nearestFree(from.c + Math.round(dx / CELL_W), from.r + Math.round(dy / CELL_H), taken);
        taken.add(key(targetCell.c, targetCell.r));
        pos[keyOf(m)] = targetCell;
        m.classList.remove('moving');
      });
      layout();
      save();
    }

    icon.addEventListener('pointermove', move);
    icon.addEventListener('pointerup', end);
    icon.addEventListener('pointercancel', end);
  }

  /* --- natywne przeciąganie plików (reorganizacja / przenoszenie do folderu / wyciąganie na pulpit systemu) --- */

  var dragState = null;

  function onIconDragStart(e) {
    var icon = e.currentTarget;
    if (window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); return; }
    if (!selected.has(icon)) selectOnly(icon);
    var moving = Array.from(selected).filter(function (m) { return m.draggable; });
    if (moving.indexOf(icon) === -1) moving = [icon];

    var D = drive();
    var item = itemOf(icon);
    if (D && item && !item.garage && !D.isFolder(item)) {
      var url = D.downloadUrlFor(item.id);
      if (url) {
        var mime = item.mimeType || 'application/octet-stream';
        try { e.dataTransfer.setData('DownloadURL', mime + ':' + encodeURIComponent(item.name) + ':' + url); } catch (err) { /* niektóre przeglądarki ograniczają typy danych w dataTransfer */ }
      }
    }
    e.dataTransfer.effectAllowed = 'copyMove';
    document.body.classList.add('dragging');
    moving.forEach(function (m) { m.classList.add('moving'); });
    dragState = { moving: moving, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, lastX: e.clientX, lastY: e.clientY };
  }

  function onIconDrag(e) {
    if (!dragState) return;
    // Przeglądarki czasem wysyłają zerowe współrzędne przy niektórych zdarzeniach "drag" – ignoruj je.
    if (e.clientX === 0 && e.clientY === 0) return;
    var dx = e.clientX - dragState.startX;
    var dy = e.clientY - dragState.startY;
    dragState.dx = dx;
    dragState.dy = dy;
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    dragState.moving.forEach(function (m) { m.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; });
    var D = drive();
    if (D && D.paintDrop) {
      var items = dragState.moving.map(itemOf).filter(Boolean);
      var target = items.length === dragState.moving.length ? D.dropTargetAt(e.clientX, e.clientY, items.map(function (i) { return i.id; }), dragState.moving) : null;
      D.paintDrop(target && items.some(function (i) { return !i.parents || i.parents[0] !== target.id; }) ? target : null);
    }
  }

  function onIconDragEnd(e) {
    if (!dragState) return;
    var moving = dragState.moving;
    var lastX = e.clientX || dragState.lastX;
    var lastY = e.clientY || dragState.lastY;
    document.body.classList.remove('dragging');
    var D = drive();
    var items = moving.map(itemOf).filter(Boolean);
    var target = D && items.length === moving.length ? D.dropTargetAt(lastX, lastY, items.map(function (i) { return i.id; }), moving) : null;
    if (D && D.paintDrop) D.paintDrop(null);
    if (target && items.some(function (i) { return !i.parents || i.parents[0] !== target.id; })) {
      moving.forEach(function (m) {
        m.classList.remove('moving');
        m.style.transform = '';
        m.style.visibility = 'hidden';
      });
      D.moveItems(items, target.id).then(function () {
        moving.forEach(function (m) { if (m.isConnected) m.style.visibility = ''; });
        layout();
      });
      dragState = null;
      return;
    }
    var dx = dragState.dx;
    var dy = dragState.dy;
    var taken = new Set();
    icons.forEach(function (o) { if (moving.indexOf(o) === -1) { var c = cellOf(o); taken.add(key(c.c, c.r)); } });
    moving.forEach(function (m) {
      var from = cellOf(m);
      var targetCell = nearestFree(from.c + Math.round(dx / CELL_W), from.r + Math.round(dy / CELL_H), taken);
      taken.add(key(targetCell.c, targetCell.r));
      pos[keyOf(m)] = targetCell;
      m.classList.remove('moving');
      m.style.transform = '';
    });
    layout();
    save();
    dragState = null;
  }

  /* --- zaznaczanie ramką ------------------------------------------------ */

  function onDesktopPointerDown(e) {
    if (e.button !== 0 || e.target !== desktop) return;
    if (window.UI95) window.UI95.closeContextMenu();
    var additive = e.ctrlKey || e.metaKey;
    var base = additive ? new Set(selected) : new Set();
    if (!additive) { selected = new Set(); renderSelection(); }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    var area = desktop.getBoundingClientRect();
    var sx = e.clientX - area.left + desktop.scrollLeft;
    var sy = e.clientY - area.top + desktop.scrollTop;
    var box = null;
    var pointer = e.pointerId;

    function move(ev) {
      if (ev.pointerId !== pointer) return;
      var x = ev.clientX - area.left + desktop.scrollLeft;
      var y = ev.clientY - area.top + desktop.scrollTop;
      if (!box) {
        if (Math.abs(x - sx) < 3 && Math.abs(y - sy) < 3) return;
        box = document.createElement('div');
        box.className = 'marquee';
        desktop.appendChild(box);
        document.body.classList.add('selecting');
      }
      var l = Math.min(sx, x);
      var t = Math.min(sy, y);
      var w = Math.abs(x - sx);
      var h = Math.abs(y - sy);
      box.style.left = l + 'px';
      box.style.top = t + 'px';
      box.style.width = w + 'px';
      box.style.height = h + 'px';
      var next = new Set(base);
      icons.forEach(function (icon) {
        var r = icon.getBoundingClientRect();
        var il = r.left - area.left + desktop.scrollLeft;
        var it = r.top - area.top + desktop.scrollTop;
        if (il < l + w && il + r.width > l && it < t + h && it + r.height > t) next.add(icon);
      });
      selected = next;
      renderSelection();
    }

    function end(ev) {
      if (ev.pointerId !== pointer) return;
      desktop.removeEventListener('pointermove', move);
      desktop.removeEventListener('pointerup', end);
      desktop.removeEventListener('pointercancel', end);
      try { desktop.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
      if (box) box.remove();
      document.body.classList.remove('selecting');
    }

    try { desktop.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
    desktop.addEventListener('pointermove', move);
    desktop.addEventListener('pointerup', end);
    desktop.addEventListener('pointercancel', end);
  }

  /* --- ikony z Dysku Google ---------------------------------------------- */

  function iconId(icon) {
    var use = $('use', icon);
    return use ? (use.getAttribute('href') || '').replace('#', '') : 'ico-info';
  }

  function defaultIconOf(icon) {
    var item = itemOf(icon);
    if (item && drive()) return drive().defaultIconOf(item);
    if (icon.dataset.signin) return 'ico-gdrive';
    return icon.dataset.defaultIcon || 'ico-program';
  }

  function effectiveIconOf(icon) {
    var item = itemOf(icon);
    if (item && drive()) return drive().iconOf(item);
    var u = window.UI95;
    var custom = u && u.getCustomIcon && u.getCustomIcon(keyOf(icon));
    return custom || defaultIconOf(icon);
  }

  function applyIcons() {
    var D = window.Desktop;
    icons.forEach(function (icon) {
      var id = effectiveIconOf(icon);
      var use = $('use', icon);
      if (use) use.setAttribute('href', '#' + id);
      if (icon.dataset.open && D && D.setIcon) D.setIcon(icon.dataset.open, id);
    });
  }

  function changeIcon(icon) {
    if (!window.UI95 || !window.UI95.pickIcon) return;
    window.UI95.pickIcon({
      key: keyOf(icon),
      name: labelOf(icon),
      current: effectiveIconOf(icon),
      defaultIcon: defaultIconOf(icon)
    });
  }

  function makeIcon(w) {
    var el = document.createElement('button');
    el.type = 'button';
    el.className = 'desktop-icon';
    el.dataset.key = w.key;
    el.dataset.dynamic = '1';
    var s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(SVG_NS, 'use');
    u.setAttribute('href', '#' + w.icon);
    s.appendChild(u);
    var label = document.createElement('span');
    label.className = 'icon-label';
    el.appendChild(s);
    el.appendChild(label);
    wireIcon(el);
    el.addEventListener('dblclick', function () { openIcon(el); });
    if (window.matchMedia('(pointer: coarse)').matches) el.addEventListener('click', function () { openIcon(el); });
    return el;
  }

  function updateIcon(el, w) {
    el._item = w.item || null;
    el.dataset.signin = w.signin ? '1' : '';
    if (w.item && drive().isFolder(w.item)) el.dataset.folder = '1'; else delete el.dataset.folder;
    // Przeciąganie na pulpit prawdziwego komputera (eksport pliku) działa tylko dla plików z Dysku Google.
    el.draggable = !!(w.item && !w.item.garage && !drive().isFolder(w.item));
    el.title = w.title;
    var label = $('.icon-label', el);
    if (label.textContent !== w.label) label.textContent = w.label;
    var use = $('use', el);
    if (use) use.setAttribute('href', '#' + w.icon);
  }

  function sync(detail) {
    var D = drive();
    if (!desktop || !D) return;
    signedIn = !!detail.signedIn;
    var u = window.UI95;
    var wanted = [];
    if (detail.configured && !detail.signedIn) {
      var signIcon = (u && u.getCustomIcon && u.getCustomIcon('gsignin')) || 'ico-gdrive';
      wanted.push({ key: 'gsignin', label: 'Zaloguj do Google', icon: signIcon, signin: true, title: 'Kliknij dwukrotnie, aby zalogować się do Dysku Google – pulpit pokaże wtedy Twoje pliki' });
    }
    (detail.items || []).forEach(function (item) {
      wanted.push({ key: 'd:' + item.id, label: item.name, icon: D.iconOf(item), item: item, title: item.name });
    });
    var keys = new Set(wanted.map(function (w) { return w.key; }));

    icons.forEach(function (el) {
      if (el.dataset.dynamic && !keys.has(keyOf(el))) { selected.delete(el); el.remove(); }
    });
    icons = Array.prototype.slice.call(layer.querySelectorAll('.desktop-icon'));
    wanted.forEach(function (w) {
      var el = icons.filter(function (i) { return keyOf(i) === w.key; })[0];
      if (!el) { el = makeIcon(w); layer.appendChild(el); icons.push(el); }
      updateIcon(el, w);
    });
    var pruned = false;
    if (detail.loaded) {
      Object.keys(pos).forEach(function (k) {
        if (k.indexOf('d:') === 0 && !keys.has(k)) { delete pos[k]; pruned = true; }
      });
    }
    layout();
    if (pruned) save();
    renderSelection();
  }

  function parentOfKey(key) {
    var id = key.slice(2).replace(/\/$/, '');
    return id.slice(0, id.lastIndexOf('/') + 1);
  }

  function showGarageError(err) {
    if (window.UI95 && window.UI95.message) {
      window.UI95.message('Garage', '<p>' + window.UI95.esc(err && err.message || 'Nieznany błąd Garage.') + '</p>', 'ico-warning');
    }
  }

  function garageSync(items, loaded, folder) {
    if (!desktop) return;
    var wanted = (items || []).map(function (item) {
      return {
        key: 'g:' + item.id,
        label: item.name,
        icon: item.isFolder ? 'ico-folder' : (item.mimeType && item.mimeType.indexOf('text') === 0 ? 'ico-txt' : 'ico-file'),
        item: item,
        title: item.name
      };
    });
    var keys = new Set(wanted.map(function (w) { return w.key; }));
    icons.forEach(function (el) {
      if (el.dataset.dynamic && el.dataset.key.indexOf('g:') === 0 && !keys.has(el.dataset.key)) {
        selected.delete(el);
        el.remove();
      }
    });
    icons = Array.prototype.slice.call(layer.querySelectorAll('.desktop-icon'));
    wanted.forEach(function (w) {
      var el = icons.filter(function (i) { return keyOf(i) === w.key; })[0];
      if (!el) { el = makeIcon(w); layer.appendChild(el); icons.push(el); }
      updateIcon(el, w);
    });
    if (loaded && folder) {
      var pruned = false;
      Object.keys(pos).forEach(function (k) {
        if (k.indexOf('g:') === 0 && !keys.has(k) && parentOfKey(k) === folder) { delete pos[k]; pruned = true; }
      });
      if (pruned) save();
    }
    layout();
    renderSelection();
    if (loaded && !garageReady) {
      garageReady = true;
      resolveGarageReady(true);
    }
  }

  function openIcon(icon) {
    var D = drive();
    var item = itemOf(icon);
    if (item && item.garage && window.Garage) {
      if (item.isFolder) window.Garage.openFolder(item).catch(showGarageError);
      else if (window.ImageViewer && window.ImageViewer.isImage(item.name)) window.ImageViewer.openGarage(item);
      else if (window.Notepad) window.Notepad.openGarage(item);
      return;
    }
    if (item && D) { D.openItem(item); return; }
    if (icon.dataset.signin && D) { D.signInDesktop(); return; }
    if (window.Desktop && icon.dataset.open) window.Desktop.open(icon.dataset.open);
  }

  function deleteSelected() {
    var D = drive();
    var items = selectedItems();
    var garageItems = items.filter(function (item) { return item && item.garage; });
    if (garageItems.length && window.Garage) {
      Promise.all(garageItems.map(function (item) { return window.Garage.removeItem(item); }));
      return;
    }
    if (D && items.length) D.removeItems(items);
  }

  /* Zmiana nazwy w miejscu etykiety (osobne pole nad ikoną – input w przycisku nie działa wszędzie). */
  function startRename(icon) {
    var D = drive();
    var item = itemOf(icon);
    if (!item || !D) return;
    var label = $('.icon-label', icon);
    var lr = label.getBoundingClientRect();
    var ar = layer.getBoundingClientRect();
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input icon-rename';
    input.value = item.name;
    input.maxLength = 255;
    input.setAttribute('aria-label', 'Nowa nazwa');
    input.style.left = (icon.offsetLeft) + 'px';
    input.style.top = Math.max(0, lr.top - ar.top) + 'px';
    layer.appendChild(input);
    label.style.visibility = 'hidden';
    input.focus();
    var dot = D.isFolder(item) ? -1 : item.name.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : item.name.length);

    var finished = false;
    function finish(commit) {
      if (finished) return;
      finished = true;
      var v = input.value.trim();
      input.remove();
      label.style.visibility = '';
      if (!commit || !v || v === item.name) return;
      if (/[\\/]/.test(v)) {
        window.UI95.message('Zmiana nazwy', '<p>Nazwa nie może zawierać znaków / i \\.</p>', 'ico-warning');
        return;
      }
      label.textContent = v;
      if (item.garage && window.Garage) window.Garage.renameItem(item, v);
      else D.renameItem(item, v);
    }
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); icon.focus({ preventScroll: true }); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); icon.focus({ preventScroll: true }); }
    });
    input.addEventListener('blur', function () { finish(true); });
    ['click', 'dblclick', 'pointerdown', 'contextmenu'].forEach(function (n) {
      input.addEventListener(n, function (e) { e.stopPropagation(); });
    });
  }

  /* --- upuszczanie plików z komputera ------------------------------------ */

  function folderIconAt(e) {
    var el = e.target && e.target.closest ? e.target.closest('.desktop-icon[data-folder]') : null;
    return el && itemOf(el) ? el : null;
  }

  function clearDropTarget() {
    icons.forEach(function (i) { i.classList.remove('drop-target'); });
  }

  function onDesktopDrag(e) {
    var D = drive();
    if (!D || !D.hasFiles(e.dataTransfer)) return;
    if (e.target.closest && e.target.closest('.window')) { clearDropTarget(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    var target = folderIconAt(e);
    icons.forEach(function (i) { i.classList.toggle('drop-target', i === target); });
  }

  function onDesktopDrop(e) {
    var D = drive();
    if (!D || !D.hasFiles(e.dataTransfer)) return;
    if (e.target.closest && e.target.closest('.window')) return;
    e.preventDefault();
    var target = folderIconAt(e);
    clearDropTarget();
    if (!target) pendingCell = cellAt(e.clientX, e.clientY);
    if (target && itemOf(target) && itemOf(target).garage) {
      var garageParent = itemOf(target).id;
      var entries = D.collect(e.dataTransfer);
      Promise.all(entries.map(function (entry) {
        if (!entry.plain) return Promise.resolve();
        return window.Garage.uploadFile(entry.plain, garageParent);
      }));
      return;
    }
    Promise.all(D.collect(e.dataTransfer).map(function (entry) {
      if (!entry.plain) return Promise.resolve();
      return window.Garage.uploadFile(entry.plain, window.Garage.currentFolder());
    }));
  }

  /* --- menu kontekstowe i właściwości ------------------------------------ */

  function showProperties(icon) {
    var D = window.Desktop;
    var item = itemOf(icon);
    var kind = icon.dataset.open;
    var rows;
    if (item) {
      if (item.garage) {
        rows = [['Typ:', item.isFolder ? 'Folder Garage' : 'Plik Garage'], ['Lokalizacja:', 'moj-bucket / pulpit'], ['Rozmiar:', window.UI95.formatSize(item.size || 0)], '-', ['Opis:', 'Obiekt przechowywany w Garage.']];
      } else {
        drive().showProperties(selectedItems().length > 1 ? selectedItems() : [item], 'Gdrive (Dysk Google)');
        return;
      }
    }
    if (kind === 'computer') {
      if (D) D.open('computer').then(function () { var button = document.querySelector('[data-computer="properties"]'); if (button) button.click(); });
      return;
    }
    if (kind === 'recycle') {
      if (D) D.open('recycle').then(function () { var button = document.querySelector('[data-recycle="settings"]'); if (button) button.click(); });
      return;
    }
    if (icon.dataset.signin) {
      rows = [['Typ:', 'Skrót (Dysk Google)'], '-', ['Opis:', 'Po zalogowaniu pulpit pokaże zawartość folderu „Pulpit A” z Twojego Dysku Google.']];
    } else if (kind === 'btc') {
      rows = [['Typ:', 'Aplikacja (wbudowana)'], ['Lokalizacja:', 'Ten pulpit'], '-', ['Opis:', 'Portfel BTC z zaszyfrowanymi danymi.']];
    } else {
      rows = [['Typ:', 'Aplikacja (strona WWW)'], ['Adres:', D ? D.appUrl(kind) : ''], '-', ['Opis:', 'Otwiera się w oknie na pulpicie; korzysta z jednego logowania.']];
    }
    window.UI95.properties({
      name: labelOf(icon),
      icon: effectiveIconOf(icon),
      rows: rows,
      onChangeIcon: function () { changeIcon(icon); }
    });
  }

  function copySelected(mode) {
    if (!selected.size) return;
    var keys = Array.from(selected).map(keyOf);
    desktopClipboard = { mode: mode, keys: keys, items: selectedItems().map(function (item) { return item ? Object.assign({}, item) : null; }).filter(Boolean) };
    icons.forEach(function (icon) { icon.classList.remove('cut'); });
    if (mode === 'cut') Array.from(selected).forEach(function (icon) { icon.classList.add('cut'); });
    var text = Array.from(selected).map(labelOf).join('\n');
    if (text && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(function () {});
  }

  function pasteDesktop() {
    if (desktopClipboard && desktopClipboard.items) {
      var G = window.Garage;
      if (!G) return;
      var mode = desktopClipboard.mode;
      var target = G.currentFolder();
      var operations = desktopClipboard.items.map(function (item) {
        return mode === 'cut' && G.moveItem ? G.moveItem(item, target) : G.copyItem ? G.copyItem(item, target) : Promise.resolve();
      });
      desktopClipboard = null;
      Promise.all(operations).then(function () { icons.forEach(function (icon) { icon.classList.remove('cut'); }); }).catch(showGarageError);
      return;
    }
    if (!navigator.clipboard || !navigator.clipboard.readText) return;
    navigator.clipboard.readText().then(function (text) {
      if (!text) return;
      var G = window.Garage;
      if (!G || !G.createText) return;
      var name = 'Wklejony tekst.txt';
      G.createText(name, text, G.currentFolder()).then(function (item) {
        if (item) window.dispatchEvent(new CustomEvent('garage-desktop-refresh'));
      }).catch(showGarageError);
    }).catch(function () {});
  }

  function newMenu(targetCell) {
    var G = window.Garage;
    if (!G) return [{ label: 'Dokument tekstowy', run: function () { if (window.Notepad) window.Notepad.openNew(); } }];
    return [
      { label: 'Folder', run: function () { pendingCell = targetCell; G.createFolder('Nowy folder', G.currentFolder()).catch(showGarageError); } },
      { label: 'Dokument tekstowy', run: function () { pendingCell = targetCell; G.createText('Nowy dokument tekstowy.txt', '', G.currentFolder()).then(function (item) { if (window.Notepad) window.Notepad.openGarage(item); }).catch(showGarageError); } }
    ];
  }

  function onContextMenu(e) {
    if (!window.UI95) return;
    var icon = e.target.closest('.desktop-icon');
    if (!icon && e.target !== desktop) return;
    e.preventDefault();
    var D = window.Desktop;
    var drv = drive();
    if (icon) {
      if (!selected.has(icon)) selectOnly(icon);
      var items = selectedItems();
      var item = itemOf(icon);
      var single = selected.size === 1;
      var menu = [{ label: icon.dataset.signin ? 'Zaloguj do Google' : 'Otwórz', bold: true, disabled: !single, run: function () { openIcon(icon); } }];
      if (item) {
        if (!item.garage) menu.push({ label: 'Otwórz w Dysku Google', disabled: !single, run: function () { drv.openInDrive(item); } });
        menu.push('-');
        menu.push({ label: 'Usuń', disabled: items.length !== selected.size, run: deleteSelected });
        menu.push({ label: 'Zmień nazwę', disabled: !single, run: function () { startRename(icon); } });
        menu.push({ label: 'Zmień ikonę…', disabled: !single, run: function () { changeIcon(icon); } });
      } else {
        menu.push('-');
        menu.push({ label: 'Zmień ikonę…', disabled: !single, run: function () { changeIcon(icon); } });
      }
      menu.push('-');
      menu.push({ label: 'Wytnij', shortcut: 'Ctrl+X', disabled: !single && !item, run: function () { copySelected('cut'); } });
      menu.push({ label: 'Kopiuj', shortcut: 'Ctrl+C', disabled: !single && !item, run: function () { copySelected('copy'); } });
      menu.push({ label: 'Wklej', shortcut: 'Ctrl+V', disabled: !desktopClipboard, run: pasteDesktop });
      menu.push('-');
      menu.push({ label: 'Właściwości', disabled: !single && !item, run: function () { showProperties(icon); } });
      window.UI95.contextMenu(e.clientX, e.clientY, menu);
      return;
    }
    var clickCell = cellAt(e.clientX, e.clientY);
    selected = new Set();
    renderSelection();
    var up = (window.Garage && window.Garage.canGoUp && window.Garage.canGoUp())
      ? [{ label: 'Wyżej', run: function () { window.Garage.goUp().catch(showGarageError); } }, '-']
      : [];
    window.UI95.contextMenu(e.clientX, e.clientY, up.concat([
      { label: 'Kopiuj', shortcut: 'Ctrl+C', disabled: !selected.size, run: function () { copySelected('copy'); } },
      { label: 'Wytnij', shortcut: 'Ctrl+X', disabled: !selected.size, run: function () { copySelected('cut'); } },
      { label: 'Wklej', shortcut: 'Ctrl+V', disabled: !desktopClipboard, run: pasteDesktop },
      '-',
      { label: 'Uporządkuj ikony', run: arrange },
      { label: 'Odśwież', run: function () { if (D && D.refreshAll) D.refreshAll(); } },
      '-',
      { label: 'Nowy', submenu: newMenu(clickCell) }
    ]));
  }

  function wireIcon(icon) {
    icon.addEventListener('pointerdown', onIconPointerDown);
    icon.addEventListener('dragstart', onIconDragStart);
    icon.addEventListener('drag', onIconDrag);
    icon.addEventListener('dragend', onIconDragEnd);
    icon.addEventListener('keydown', function (e) {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        var r = icon.getBoundingClientRect();
        onContextMenu({ target: icon, preventDefault: function () {}, clientX: r.left + 20, clientY: r.top + 20 });
      } else if (e.key === 'F2' && itemOf(icon)) {
        e.preventDefault();
        startRename(icon);
      } else if (e.key === 'Delete' && itemOf(icon)) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Enter' && icon.dataset.dynamic) {
        e.preventDefault();
        openIcon(icon);
      }
    });
  }

  function init() {
    desktop = $('#desktop');
    layer = $('#icon-layer');
    if (!desktop || !layer) return;
    icons = Array.prototype.slice.call(layer.querySelectorAll('.desktop-icon'));
    icons.forEach(function (icon) {
      icon.dataset.key = icon.dataset.open;
      icon.dataset.defaultIcon = iconId(icon);
      wireIcon(icon);
    });
    load();
    applyIcons();
    layout();
    desktop.addEventListener('pointerdown', onDesktopPointerDown);
    desktop.addEventListener('contextmenu', onContextMenu);
    desktop.addEventListener('dragenter', onDesktopDrag);
    desktop.addEventListener('dragover', onDesktopDrag);
    desktop.addEventListener('dragleave', function (e) { if (!desktop.contains(e.relatedTarget)) clearDropTarget(); });
    desktop.addEventListener('drop', onDesktopDrop);
    document.addEventListener('keydown', function (e) {
      var target = e.target;
      var editable = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (editable || (target && target.closest && target.closest('.window'))) return;
      var ctrl = e.ctrlKey || e.metaKey;
      var k = e.key.toLowerCase();
      if (ctrl && k === 'c') { e.preventDefault(); copySelected('copy'); }
      else if (ctrl && k === 'x') { e.preventDefault(); copySelected('cut'); }
      else if (ctrl && k === 'v') { e.preventDefault(); pasteDesktop(); }
    });
    window.addEventListener('resize', function () {
      var nextMode = layoutMode();
      if (nextMode !== activeLayoutMode) {
        activeLayoutMode = nextMode;
        pos = {};
        load();
        var saved = remoteLayouts[activeLayoutMode];
        if (saved && typeof saved === 'object') pos = Object.assign({}, saved);
      }
      layout();
    });
    window.addEventListener('garage-desktop', function (e) {
      var detail = e.detail || {};
      var items = (detail.items || []).map(function (item) { item.garage = true; return item; });
      if (detail.loaded && !remoteLayoutLoaded && !remoteLayoutDisabled) {
        if (!remoteLayoutLoad) {
          remoteLayoutLoad = loadRemoteLayout().catch(function (err) {
            remoteLayoutDisabled = true;
            console.warn('Nie udało się pobrać układu ikon:', err.message);
            return false;
          }).then(function () {
            garageSync(items, true, detail.folder);
            remoteLayoutLoad = null;
          });
        }
        return;
      }
      garageSync(items, !!detail.loaded, detail.folder);
    });
    window.addEventListener('drive-desktop', function () { /* Gdrive jest osobnym oknem, nie pulpitem. */ });
    window.addEventListener('icon-custom-change', applyIcons);
    var G = window.Garage;
    if (G) garageSync(G.items(), G.isUnlocked(), G.currentFolder ? G.currentFolder() : null);

      window.DesktopIcons = {
        ready: function () { return garageReadyPromise; }
      };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
