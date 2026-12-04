/* Okno folderu Garage w stylu Eksploratora Windows 95: menu, pasek narzędzi, drzewo folderów i lista plików.
 * Pulpit zostaje bez zmian – zawartość folderu pokazuje się wyłącznie w oknie. */
(function () {
  'use strict';

  var ROOT = 'pulpit/';
  var counter = 0;
  var wins = new Set();

  var TB_ICONS = {
    up: '<path fill="#000" d="M1 6h6v1h1v1h7v7H1z"/><path fill="#ffd700" d="M2 7h4v1h1v1h7v5H2z"/><path fill="#008000" d="M10 1h1v1h1v1h1v1h-2v4h-2V4H8V3h1V2h1z"/>',
    cut: '<path fill="#000" d="M4 1h1v7H4zM10 1h1v7h-1zM3 8h3v1h1v3H6v1H3v-1H2V9h1zM9 8h3v1h1v3h-1v1H9v-1H8V9h1z"/><path fill="#00f" d="M4 10h1v1H4zM10 10h1v1h-1z"/>',
    copy: '<path fill="#000" d="M2 1h6v1h1v3H8V2H3v7h2v1H2z"/><path fill="#000" d="M6 5h5l3 3v7H6z"/><path fill="#fff" d="M7 6h3v3h3v5H7z"/>',
    paste: '<path fill="#000" d="M3 2h2V1h4v1h2v4h-1V3H9v1H5V3H4v9h2v1H3z"/><path fill="#ffd700" d="M4 3h1v1h4V3h1v3H4z"/><path fill="#000" d="M7 7h5l3 3v5H7z"/><path fill="#fff" d="M8 8h3v3h3v3H8z"/>',
    del: '<path fill="#c00" d="M3 2h2v1h1v1h1v1h2V4h1V3h1V2h2v2h-1v1h-1v1H9v2h1v1h1v1h1v1h1v2h-2v-1h-1v-1H9v-1H7v1H6v1H5v1H3v-2h1v-1h1V9h1V8h1V6H6V5H5V4H4V3H3z"/>',
    props: '<path fill="#000" d="M2 1h12v14H2z"/><path fill="#fff" d="M3 2h10v12H3z"/><path fill="#000" d="M4 4h5v1H4zM4 6h8v1H4zM4 8h8v1H4zM4 10h6v1H4z"/><path fill="#f00" d="M10 3h3v1h-3z"/>',
    large: '<path fill="#000" d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z"/><path fill="#ffd700" d="M2 2h4v4H2zM10 2h4v4h-4zM2 10h4v4H2zM10 10h4v4h-4z"/>',
    list: '<path fill="#000" d="M1 2h4v3H1zM1 7h4v3H1zM1 12h4v3H1zM9 2h4v3H9zM9 7h4v3H9zM9 12h4v3H9z"/><path fill="#ffd700" d="M2 3h2v1H2zM2 8h2v1H2zM2 13h2v1H2zM10 3h2v1h-2zM10 8h2v1h-2zM10 13h2v1h-2z"/>',
    details: '<path fill="#000" d="M1 2h3v2H1zM1 7h3v2H1zM1 12h3v2H1zM6 2h9v1H6zM6 7h9v1H6zM6 12h9v1H6z"/><path fill="#808080" d="M6 4h6v1H6zM6 9h6v1H6zM6 14h6v1H6z"/>'
  };

  function UI() { return window.UI95; }
  function G() { return window.Garage; }

  function pathOf(id) { return 'C:\\' + id.replace(/^pulpit\/?/, '').replace(/\/$/, '').replace(/\//g, '\\'); }
  function nameOf(id) { var p = id.replace(/\/$/, ''); return id === ROOT ? 'Pulpit' : p.slice(p.lastIndexOf('/') + 1); }
  function parentOf(id) { var p = id.replace(/\/$/, ''); return p.slice(0, p.lastIndexOf('/') + 1); }
  function byName(a, b) { return a.localeCompare(b, 'pl', { sensitivity: 'base', numeric: true }); }

  function fail(err) {
    UI().message('Garage', '<p>' + UI().esc(err && err.message || 'Nieznany błąd Garage.') + '</p>', 'ico-warning');
  }

  function isImage(item) { return window.ImageViewer && window.ImageViewer.isImage(item.name); }

  function iconOf(item) {
    if (item.isFolder) return 'ico-folder';
    return item.mimeType && item.mimeType.indexOf('text') === 0 ? 'ico-txt' : 'ico-file';
  }

  function typeOf(item) {
    if (item.isFolder) return 'Folder plików';
    var dot = item.name.lastIndexOf('.');
    return dot > 0 ? 'Plik ' + item.name.slice(dot + 1).toUpperCase() : 'Plik';
  }

  function openItem(item) {
    if (item.isFolder) return;
    item.garage = true;
    if (isImage(item)) window.ImageViewer.openGarage(item);
    else if (window.Notepad) window.Notepad.openGarage(item);
  }

  function tbButton(action, title, icon) {
    return '<button type="button" class="fx-btn" data-f="' + action + '" title="' + title + '" aria-label="' + title + '">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">' + TB_ICONS[icon] + '</svg></button>';
  }

  function create(startId) {
    var D = window.Desktop;
    if (!D || !UI() || !G()) return null;
    var kind = 'folder-' + (++counter);
    var st = { kind: kind, folder: startId, items: [], selected: new Set(), view: 'details', children: {}, expanded: new Set([ROOT]), clip: null };

    var el = document.createElement('section');
    el.className = 'window app-window folder-window';
    el.dataset.app = kind;
    el.dataset.title = nameOf(startId);
    el.dataset.icon = 'ico-folder-open';
    el.dataset.w = '640';
    el.dataset.h = '420';
    el.hidden = true;
    el.innerHTML =
      '<div class="title-bar">' +
      '<svg class="title-bar-icon" aria-hidden="true"><use href="#ico-folder-open"/></svg>' +
      '<div class="title-bar-text"></div>' +
      '<div class="title-bar-buttons">' +
      '<button type="button" data-minimize aria-label="Minimalizuj" title="Minimalizuj"></button>' +
      '<button type="button" data-maximize aria-label="Maksymalizuj" title="Maksymalizuj"></button>' +
      '<button type="button" data-close aria-label="Zamknij" title="Zamknij"></button>' +
      '</div></div>' +
      '<div class="window-body folder-body">' +
      '<ul class="np-menubar fx-menubar" aria-label="Menu"></ul>' +
      '<div class="fx-toolbar">' +
      '<div class="fx-address"><svg aria-hidden="true"><use href="#ico-hdd"/></svg><span class="fx-path"></span></div>' +
      tbButton('up', 'Do góry o jeden poziom', 'up') +
      '<span class="fx-sep"></span>' +
      tbButton('cut', 'Wytnij', 'cut') + tbButton('copy', 'Kopiuj', 'copy') + tbButton('paste', 'Wklej', 'paste') +
      '<span class="fx-sep"></span>' +
      tbButton('delete', 'Usuń', 'del') + tbButton('props', 'Właściwości', 'props') +
      '<span class="fx-sep"></span>' +
      tbButton('v-large', 'Duże ikony', 'large') + tbButton('v-list', 'Lista', 'list') + tbButton('v-details', 'Szczegóły', 'details') +
      '</div>' +
      '<div class="fx-panes">' +
      '<div class="fx-left"><div class="fx-caption">Wszystkie foldery</div><div class="fx-tree" role="tree"></div></div>' +
      '<div class="fx-right"><div class="fx-caption fx-contents"></div><div class="fx-head"><span>Nazwa</span><span>Rozmiar</span><span>Typ</span><span>Zmodyfikowano</span></div>' +
      '<div class="folder-pane" tabindex="0" role="listbox" aria-label="Zawartość folderu"></div></div>' +
      '</div>' +
      '<div class="fx-status"><span class="fx-count"></span><span class="fx-sel"></span></div>' +
      '</div>';

    var pane = el.querySelector('.folder-pane');
    var tree = el.querySelector('.fx-tree');
    function btn(a) { return el.querySelector('[data-f="' + a + '"]'); }

    function selectedItems() { return st.items.filter(function (i) { return st.selected.has(i.id); }); }

    function sorted() {
      return st.items.slice().sort(function (a, b) {
        if (!!a.isFolder !== !!b.isFolder) return a.isFolder ? -1 : 1;
        return byName(a.name, b.name);
      });
    }

    function folderIds(items) {
      return items.filter(function (i) { return i.isFolder; }).map(function (i) { return i.id; }).sort(function (a, b) { return byName(nameOf(a), nameOf(b)); });
    }

    function loadChildren(id) {
      if (st.children[id]) return Promise.resolve();
      return G().list(id).then(function (items) { st.children[id] = folderIds(items); }, function () { st.children[id] = []; });
    }

    function renderTree() {
      tree.textContent = '';
      function node(id, depth) {
        var row = document.createElement('div');
        row.className = 'fx-node' + (id === st.folder ? ' current' : '');
        row.style.paddingLeft = (depth * 16 + 2) + 'px';
        row.setAttribute('role', 'treeitem');
        var kids = st.children[id];
        var toggle = document.createElement('span');
        toggle.className = 'fx-toggle';
        if (!kids || kids.length) toggle.textContent = st.expanded.has(id) ? '−' : '+';
        toggle.addEventListener('click', function (e) {
          e.stopPropagation();
          if (st.expanded.has(id)) { st.expanded.delete(id); renderTree(); }
          else loadChildren(id).then(function () { st.expanded.add(id); renderTree(); });
        });
        var icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('aria-hidden', 'true');
        var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#' + (id === ROOT ? 'ico-hdd' : id === st.folder ? 'ico-folder-open' : 'ico-folder'));
        icon.appendChild(use);
        var label = document.createElement('span');
        label.className = 'fx-label';
        label.textContent = id === ROOT ? '(C:)' : nameOf(id);
        row.appendChild(toggle);
        row.appendChild(icon);
        row.appendChild(label);
        row.addEventListener('click', function () { go(id); });
        tree.appendChild(row);
        if (st.expanded.has(id) && kids) kids.forEach(function (k) { node(k, depth + 1); });
      }
      node(ROOT, 0);
    }

    function render() {
      D.setTitle(kind, nameOf(st.folder));
      el.querySelector('.fx-path').textContent = pathOf(st.folder);
      el.querySelector('.fx-contents').textContent = "Zawartość '" + pathOf(st.folder) + "'";
      var ids = new Set(st.items.map(function (i) { return i.id; }));
      st.selected.forEach(function (id) { if (!ids.has(id)) st.selected.delete(id); });
      var n = st.selected.size;
      btn('up').disabled = st.folder === ROOT;
      ['cut', 'copy', 'delete'].forEach(function (a) { btn(a).disabled = !n; });
      btn('paste').disabled = !st.clip;
      btn('props').disabled = n !== 1;
      ['large', 'list', 'details'].forEach(function (v) { btn('v-' + v).classList.toggle('pressed', st.view === v); });
      el.querySelector('.fx-head').hidden = st.view !== 'details';

      pane.textContent = '';
      pane.className = 'folder-pane view-' + st.view;
      sorted().forEach(function (item) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'folder-item' + (st.selected.has(item.id) ? ' selected' : '');
        row.title = item.name;
        row.innerHTML = '<svg aria-hidden="true"><use href="#' + iconOf(item) + '"></use></svg><span class="fi-name"></span>' +
          '<span class="fi-size"></span><span class="fi-type"></span><span class="fi-date"></span>';
        row.querySelector('.fi-name').textContent = item.name;
        row.querySelector('.fi-size').textContent = item.isFolder ? '' : UI().formatSize(item.size || 0);
        row.querySelector('.fi-type').textContent = typeOf(item);
        row.querySelector('.fi-date').textContent = UI().formatDate(item.modifiedTime) || '';
        row.addEventListener('click', function (e) {
          if (e.ctrlKey || e.metaKey) { if (st.selected.has(item.id)) st.selected.delete(item.id); else st.selected.add(item.id); }
          else st.selected = new Set([item.id]);
          render();
        });
        row.addEventListener('dblclick', function () { if (item.isFolder) go(item.id); else openItem(item); });
        pane.appendChild(row);
      });
      var bytes = st.items.reduce(function (s, i) { return s + (i.isFolder ? 0 : Number(i.size) || 0); }, 0);
      el.querySelector('.fx-count').textContent = 'Obiektów: ' + st.items.length;
      el.querySelector('.fx-sel').textContent = n ? 'Zaznaczono: ' + n : UI().formatSize(bytes);
      renderTree();
    }

    function reload() {
      return G().list(st.folder).then(function (items) {
        st.items = items;
        st.children[st.folder] = folderIds(items);
        render();
      }, fail);
    }

    function go(id) {
      st.folder = id;
      st.selected = new Set();
      var chain = [];
      for (var p = id; p.indexOf(ROOT) === 0; p = parentOf(p)) { chain.unshift(p); if (p === ROOT) break; }
      return Promise.all(chain.slice(0, -1).map(loadChildren)).then(function () {
        chain.forEach(function (c) { st.expanded.add(c); });
        return reload();
      });
    }

    function up() { if (st.folder !== ROOT) go(parentOf(st.folder)); }

    function removeSelected() {
      var items = selectedItems();
      if (!items.length) return;
      items.reduce(function (p, item) { return p.then(function () { return G().removeItem(item); }); }, Promise.resolve()).then(reload, fail);
    }

    function setClip(mode) {
      var items = selectedItems();
      if (items.length) { st.clip = { mode: mode, items: items.map(function (i) { return Object.assign({}, i); }) }; render(); }
    }

    function paste() {
      if (!st.clip) return;
      var clip = st.clip;
      st.clip = null;
      clip.items.reduce(function (p, item) {
        return p.then(function () { return clip.mode === 'cut' ? G().moveItem(item, st.folder) : G().copyItem(item, st.folder); });
      }, Promise.resolve()).then(reload, fail);
    }

    function newFolder() { G().createFolder('Nowy folder', st.folder).then(reload, fail); }

    function newText() {
      G().createText('Nowy dokument tekstowy.txt', '', st.folder).then(function (item) {
        item.garage = true;
        if (window.Notepad) window.Notepad.openGarage(item);
        return reload();
      }, fail);
    }

    function selectAll() { st.selected = new Set(st.items.map(function (i) { return i.id; })); render(); }

    function rename() {
      var item = selectedItems()[0];
      if (!item) return;
      UI().ask({
        title: 'Zmień nazwę', label: 'Nowa nazwa:', value: item.name, okLabel: 'OK', icon: iconOf(item),
        validate: function (v) {
          v = v.trim();
          if (!v) throw UI().fieldError('Podaj nazwę.', 'name');
          if (/[\\/]/.test(v)) throw UI().fieldError('Nazwa nie może zawierać znaków / i \\.', 'name');
          return v;
        }
      }).then(function (name) {
        if (name && name !== item.name) return G().renameItem(item, name).then(reload, fail);
        return null;
      });
    }

    function props() {
      var item = selectedItems()[0];
      if (!item) return;
      UI().properties({
        name: item.name,
        icon: iconOf(item),
        rows: [['Typ:', typeOf(item)], ['Lokalizacja:', pathOf(st.folder)], ['Rozmiar:', item.isFolder ? '' : UI().formatSize(item.size || 0)],
          ['Zmodyfikowano:', UI().formatDate(item.modifiedTime) || '']]
      });
    }

    function setView(v) { st.view = v; render(); }
    function isView(v) { return function () { return st.view === v; }; }

    UI().menubar(el.querySelector('.fx-menubar'), [
      { label: '&Plik', items: [
        { label: '&Nowy folder', run: newFolder },
        { label: 'Nowy &dokument tekstowy', run: newText },
        '-',
        { label: '&Usuń', run: removeSelected },
        { label: 'Zmień &nazwę', run: rename },
        { label: 'Wł&aściwości', run: props },
        '-',
        { label: '&Zamknij', run: function () { D.requestClose(kind); } }
      ] },
      { label: '&Edycja', items: [
        { label: 'Wy&tnij', shortcut: 'Ctrl+X', run: function () { setClip('cut'); } },
        { label: '&Kopiuj', shortcut: 'Ctrl+C', run: function () { setClip('copy'); } },
        { label: '&Wklej', shortcut: 'Ctrl+V', run: paste },
        '-',
        { label: 'Zaznacz &wszystko', shortcut: 'Ctrl+A', run: selectAll }
      ] },
      { label: '&Widok', items: [
        { label: 'Du&że ikony', type: 'check', checked: isView('large'), run: function () { setView('large'); } },
        { label: '&Lista', type: 'check', checked: isView('list'), run: function () { setView('list'); } },
        { label: '&Szczegóły', type: 'check', checked: isView('details'), run: function () { setView('details'); } },
        '-',
        { label: '&Odśwież', shortcut: 'F5', run: reload }
      ] },
      { label: '&Narzędzia', items: [{ label: '&Do góry', run: up }] },
      { label: 'Po&moc', items: [
        { label: '&Informacje', run: function () { UI().message('Eksplorator', '<p>Eksplorator – folder pulpitu przechowywany w Garage.</p>', 'ico-info'); } }
      ] }
    ]);

    btn('up').addEventListener('click', up);
    btn('cut').addEventListener('click', function () { setClip('cut'); });
    btn('copy').addEventListener('click', function () { setClip('copy'); });
    btn('paste').addEventListener('click', paste);
    btn('delete').addEventListener('click', removeSelected);
    btn('props').addEventListener('click', props);
    btn('v-large').addEventListener('click', function () { setView('large'); });
    btn('v-list').addEventListener('click', function () { setView('list'); });
    btn('v-details').addEventListener('click', function () { setView('details'); });

    pane.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey;
      var k = e.key.toLowerCase();
      if (e.key === 'Delete') { e.preventDefault(); removeSelected(); }
      else if (e.key === 'Backspace') { e.preventDefault(); up(); }
      else if (e.key === 'F5') { e.preventDefault(); reload(); }
      else if (e.key === 'F2') { e.preventDefault(); rename(); }
      else if (mod && k === 'x') { e.preventDefault(); setClip('cut'); }
      else if (mod && k === 'c') { e.preventDefault(); setClip('copy'); }
      else if (mod && k === 'v') { e.preventDefault(); paste(); }
      else if (mod && k === 'a') { e.preventDefault(); selectAll(); }
    });
    pane.addEventListener('click', function (e) { if (e.target === pane) { st.selected = new Set(); render(); } });
    pane.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      var row = e.target.closest('.folder-item');
      if (row) {
        var item = sorted()[Array.prototype.indexOf.call(pane.children, row)];
        if (item && !st.selected.has(item.id)) { st.selected = new Set([item.id]); render(); }
        UI().contextMenu(e.clientX, e.clientY, [
          { label: 'Otwórz', bold: true, run: function () { if (item.isFolder) go(item.id); else openItem(item); } },
          '-',
          { label: 'Wytnij', run: function () { setClip('cut'); } },
          { label: 'Kopiuj', run: function () { setClip('copy'); } },
          '-',
          { label: 'Usuń', run: removeSelected },
          { label: 'Zmień nazwę', run: rename },
          '-',
          { label: 'Właściwości', run: props }
        ]);
        return;
      }
      UI().contextMenu(e.clientX, e.clientY, [
        { label: 'Wklej', disabled: !st.clip, run: paste },
        '-',
        { label: 'Nowy folder', run: newFolder },
        { label: 'Nowy dokument tekstowy', run: newText },
        '-',
        { label: 'Odśwież', run: reload }
      ]);
    });
    pane.addEventListener('dragover', function (e) {
      if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1) e.preventDefault();
    });
    pane.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      e.preventDefault();
      Promise.all(Array.prototype.map.call(files, function (f) { return G().uploadFile(f, st.folder); })).then(reload, fail);
    });

    st.reload = reload;
    wins.add(st);
    D.register(kind, el, { title: nameOf(startId), icon: 'ico-folder-open', resizable: true, onClosed: function () { wins.delete(st); } });
    D.open(kind).then(function (ok) { if (ok) go(startId); else D.requestClose(kind); });
    return st;
  }

  /* Ten sam folder nie otwiera się drugi raz – okno wraca na wierzch. */
  function open(item) {
    var id = typeof item === 'string' ? item : item && item.id;
    if (!id) return null;
    var existing = null;
    wins.forEach(function (st) { if (st.folder === id) existing = st; });
    if (existing) { window.Desktop.open(existing.kind); return existing; }
    return create(id);
  }

  window.addEventListener('garage-desktop', function () { wins.forEach(function (st) { st.reload(); }); });

  window.FolderWindow = { open: open };
})();
