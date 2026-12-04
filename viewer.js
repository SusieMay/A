/* Podgląd obrazów w stylu Windows 95: pliki graficzne z Garage otwierają się w oknie z obrazem, a nie w Notatniku. */
(function () {
  'use strict';

  var IMAGE_MIME = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    ico: 'image/x-icon'
  };

  var counter = 0;
  var viewers = new Set();

  function UI() { return window.UI95; }
  function esc(t) { return UI().esc(t); }

  function extOf(name) {
    var m = /\.([^.]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function isImage(name) {
    return Object.prototype.hasOwnProperty.call(IMAGE_MIME, extOf(name));
  }

  function displayName(st) { return st.name || 'Obraz'; }

  function updateTitle(st) {
    window.Desktop.setTitle(st.kind, displayName(st) + ' - Podgląd obrazów');
  }

  function create(init) {
    var D = window.Desktop;
    if (!D || !UI()) return null;
    var kind = 'imageviewer-' + (++counter);

    var el = document.createElement('section');
    el.className = 'window app-window imageviewer-window';
    el.dataset.app = kind;
    el.dataset.title = 'Podgląd obrazów';
    el.dataset.icon = 'ico-file';
    el.dataset.w = '480';
    el.dataset.h = '360';
    el.hidden = true;
    el.innerHTML =
      '<div class="title-bar">' +
      '<svg class="title-bar-icon" aria-hidden="true"><use href="#ico-file"/></svg>' +
      '<div class="title-bar-text"></div>' +
      '<div class="title-bar-buttons">' +
      '<button type="button" data-minimize aria-label="Minimalizuj" title="Minimalizuj"></button>' +
      '<button type="button" data-maximize aria-label="Maksymalizuj" title="Maksymalizuj"></button>' +
      '<button type="button" data-close aria-label="Zamknij" title="Zamknij"></button>' +
      '</div></div>' +
      '<div class="window-body imageviewer-body">' +
      '<img class="iv-image" alt="">' +
      '</div>';

    var st = {
      kind: kind,
      el: el,
      img: el.querySelector('.iv-image'),
      name: init.name || '',
      garageId: init.garageId || null,
      url: init.url
    };
    viewers.add(st);

    D.register(kind, el, {
      title: displayName(st) + ' - Podgląd obrazów',
      icon: 'ico-file',
      onClosed: function () {
        viewers.delete(st);
        URL.revokeObjectURL(st.url);
        st.img.removeAttribute('src');
      }
    });

    st.img.alt = st.name;
    st.img.addEventListener('error', function () {
      UI().message('Podgląd obrazów', '<p>Nie udało się wyświetlić obrazu ' + esc(st.name) + '.</p>', 'ico-warning');
    });
    st.img.src = st.url;
    updateTitle(st);

    D.open(kind).then(function (ok) {
      if (!ok) D.requestClose(kind);
    });
    return st;
  }

  /* Obraz z Garage: pobranie treści i wyświetlenie jako obiekt URL; ponowne otwarcie tylko przenosi okno na wierzch. */
  function openGarage(file) {
    var existing = null;
    viewers.forEach(function (st) { if (st.garageId === file.id) existing = st; });
    if (existing) { window.Desktop.open(existing.kind); return Promise.resolve(existing); }
    var ext = extOf(file.name);
    return window.Garage.readBlob(file.id).then(function (blob) {
      var typed = new Blob([blob], { type: IMAGE_MIME[ext] || blob.type || 'application/octet-stream' });
      return create({ name: file.name, garageId: file.id, url: URL.createObjectURL(typed) });
    }, function (err) {
      UI().message('Podgląd obrazów', '<p>Nie udało się otworzyć pliku: ' + esc(err.message) + '</p>', 'ico-warning');
      return null;
    });
  }

  window.ImageViewer = { isImage: isImage, openGarage: openGarage };
})();
