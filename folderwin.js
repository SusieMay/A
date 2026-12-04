/* Okno folderu Garage (jak Eksplorator): zawartość folderu pokazuje się w oknie, a pulpit zostaje bez zmian. */
(function () {
  'use strict';

  var ROOT = 'pulpit/';
  var counter = 0;
  var wins = new Set();

  function UI() { return window.UI95; }
  function G() { return window.Garage; }

  function pathOf(id) { return 'C:\\' + id.replace(/\/$/, '').replace(/\//g, '\\'); }
  function nameOf(id) { var p = id.replace(/\/$/, ''); return p.slice(p.lastIndexOf('/') + 1) || 'Pulpit'; }
  function parentOf(id) { var p = id.replace(/\/$/, ''); return p.slice(0, p.lastIndexOf('/') + 1); }

  function fail(err) {
    UI().message('Garage', '<p>' + UI().esc(err && err.message || 'Nieznany błąd Garage.') + '</p>', 'ico-warning');
  }

  function iconOf(item) {
    if (item.isFolder) return 'ico-folder';
    if (window.ImageViewer && window.ImageViewer.isImage(item.name)) return 'ico-file';
    return item.mimeType && item.mimeType.indexOf('text') === 0 ? 'ico-txt' : 'ico-file';
  }

  function openItem(item) {
    if (item.isFolder) return null;
    item.garage = true;
    if (window.ImageViewer && window.ImageViewer.isImage(item.name)) window.ImageViewer.openGarage(item);
    else if (window.Notepad) window.Notepad.openGarage(item);
    return null;
  }

  function create(startId) {
    var D = window.Desktop;
    if (!D || !UI() || !G()) return null;
    var kind = 'folder-' + (++counter);
    var st = { kind: kind, folder: startId, items: [], selected: null, back: [] };

    var el = document.createElement('section');
    el.className = 'window app-window folder-window';
    el.dataset.app = kind;
    el.dataset.title = nameOf(startId);
    el.dataset.icon = 'ico-folder-open';
    el.dataset.w = '600';
    el.dataset.h = '400';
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
      '<div class="folder-toolbar">' +
      '<button type="button" data-f="up">Wyżej</button>' +
      '<button type="button" data-f="folder">Nowy folder</button>' +
      '<button type="button" data-f="delete">Usuń</button>' +
      '<button type="button" data-f="refresh">Odśwież</button>' +
      '</div>' +
      '<div class="computer-address"><span>Adres</span><div class="folder-path"></div></div>' +
      '<div class="folder-pane" tabindex="0" role="listbox" aria-label="Zawartość folderu"></div>' +
      '<div class="recycle-status"><span class="folder-count"></span><span class="folder-sel"></span></div>' +
      '</div>';

    var pane = el.querySelector('.folder-pane');
    var up = el.querySelector('[data-f="up"]');
    var del = el.querySelector('[data-f="delete"]');

    function render() {
      var D2 = window.Desktop;
      var title = nameOf(st.folder);
      D2.setTitle(kind, title);
      el.querySelector('.folder-path').textContent = pathOf(st.folder);
      up.disabled = st.folder === ROOT || st.folder.indexOf(ROOT) !== 0;
      if (!st.items.some(function (i) { return i.id === st.selected; })) st.selected = null;
      del.disabled = !st.selected;
      pane.textContent = '';
      st.items.slice().sort(function (a, b) {
        if (!!a.isFolder !== !!b.isFolder) return a.isFolder ? -1 : 1;
        return a.name.localeCompare(b.name, 'pl', { sensitivity: 'base', numeric: true });
      }).forEach(function (item) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'folder-item' + (item.id === st.selected ? ' selected' : '');
        row.innerHTML = '<svg aria-hidden="true"><use href="#' + iconOf(item) + '"></use></svg><span></span>';
        row.lastChild.textContent = item.name;
        row.title = item.name;
        row.addEventListener('click', function () { st.selected = item.id; render(); });
        row.addEventListener('dblclick', function () { if (item.isFolder) go(item.id); else openItem(item); });
        pane.appendChild(row);
      });
      if (!st.items.length) {
        var empty = document.createElement('div');
        empty.className = 'recycle-empty';
        empty.textContent = 'Ten folder jest pusty.';
        pane.appendChild(empty);
      }
      el.querySelector('.folder-count').textContent = 'Obiektów: ' + st.items.length;
      var sel = st.items.filter(function (i) { return i.id === st.selected; })[0];
      el.querySelector('.folder-sel').textContent = sel && !sel.isFolder ? UI().formatSize(sel.size || 0) : '';
    }

    function reload() {
      return G().list(st.folder).then(function (items) { st.items = items; render(); }, fail);
    }

    function go(id) { st.folder = id; st.selected = null; return reload(); }

    function remove() {
      var item = st.items.filter(function (i) { return i.id === st.selected; })[0];
      if (!item) return;
      G().removeItem(item).then(reload, fail);
    }

    up.addEventListener('click', function () { go(parentOf(st.folder)); });
    del.addEventListener('click', remove);
    el.querySelector('[data-f="refresh"]').addEventListener('click', reload);
    el.querySelector('[data-f="folder"]').addEventListener('click', function () {
      G().createFolder('Nowy folder', st.folder).then(reload, fail);
    });
    pane.addEventListener('keydown', function (e) {
      if (e.key === 'Delete') { e.preventDefault(); remove(); }
      else if (e.key === 'Backspace' && !up.disabled) { e.preventDefault(); go(parentOf(st.folder)); }
    });
    pane.addEventListener('click', function (e) { if (e.target === pane) { st.selected = null; render(); } });
    pane.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1) e.preventDefault(); });
    pane.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      e.preventDefault();
      Promise.all(Array.prototype.map.call(files, function (f) { return G().uploadFile(f, st.folder); })).then(reload, fail);
    });

    st.reload = reload;
    wins.add(st);
    D.register(kind, el, { title: nameOf(startId), icon: 'ico-folder-open', onClosed: function () { wins.delete(st); } });
    D.open(kind).then(function (ok) { if (ok) reload(); else D.requestClose(kind); });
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
