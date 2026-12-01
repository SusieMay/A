/* Notatnik w stylu Windows 95: wiele okien, Plik / Edycja / Szukaj / Pomoc, zapis na Dysk Google lub na komputer. */
(function () {
  'use strict';

  var TEXT_EXT = /\.(txt|log|ini|md|csv|json|bat|cfg|conf|xml|html?|css|js)$/i;
  var MAX_BYTES = 5 * 1024 * 1024;

  var counter = 0;
  var docs = new Set();

  function UI() { return window.UI95; }
  function esc(t) { return UI().esc(t); }
  function pad(n) { return String(n).padStart(2, '0'); }

  function isTextFile(name, mime) {
    return TEXT_EXT.test(String(name || '')) || mime === 'text/plain';
  }

  function displayName(st) { return st.name || 'Bez tytułu'; }

  function updateTitle(st) {
    window.Desktop.setTitle(st.kind, displayName(st) + ' - Notatnik');
  }

  /* ------------------------------------------------------------------ *
   * Zapisywanie
   * ------------------------------------------------------------------ */

  function download(name, text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function saveAs(st) {
    var D = window.Drive;
    var hasDrive = !!(D && D.isConfigured());
    return UI().dialog({
      title: 'Zapisz jako',
      icon: 'ico-notepad',
      html: '<div class="form-grid">' +
        '<label for="np-fname">Nazwa pliku:</label>' +
        '<input type="text" id="np-fname" name="fname" maxlength="200" autocomplete="off" spellcheck="false">' +
        '<label for="np-dest">Zapisz w:</label>' +
        '<select id="np-dest" name="dest"><option value="drive">Dysk Google (Pulpit)</option>' +
        '<option value="local">Ten komputer (pobierz plik)</option></select></div>',
      onOpen: function (form) {
        form.elements.fname.value = st.name || 'Bez tytułu.txt';
        if (!hasDrive) {
          form.elements.dest.value = 'local';
          form.elements.dest.options[0].disabled = true;
        } else if (!st.driveId && !D.isSignedIn()) {
          form.elements.dest.value = 'drive';
        }
      },
      buttons: [
        {
          id: 'ok',
          label: 'Zapisz',
          primary: true,
          busyText: 'Zapisywanie…',
          action: function (form) {
            var name = form.elements.fname.value.trim();
            if (!name) throw UI().fieldError('Podaj nazwę pliku.', 'fname');
            if (/[\\/]/.test(name)) throw UI().fieldError('Nazwa nie może zawierać znaków / i \\.', 'fname');
            if (!/\.[A-Za-z0-9]{1,8}$/.test(name)) name += '.txt';
            var text = st.ta.value;
            var dest = form.elements.dest.value;
            var done;
            if (dest === 'drive') {
              done = D.ensureSignedIn().then(function () { return D.createText(name, text, 'root'); }).then(function (f) { st.driveId = f.id; });
            } else {
              download(name, text);
              st.driveId = null;
              done = Promise.resolve();
            }
            return done.then(function () {
              st.name = name;
              st.dirty = false;
              updateTitle(st);
            });
          }
        },
        { id: 'cancel', label: 'Anuluj' }
      ]
    }).then(function (r) { return !!(r && r.button === 'ok'); });
  }

  function save(st) {
    if (st.garageId) {
      return window.Garage.saveText(st.garageId, st.ta.value).then(function () {
        st.dirty = false;
        return true;
      }, function (err) {
        return UI().message('Notatnik', '<p>Nie udało się zapisać: ' + esc(err.message) + '</p>', 'ico-warning').then(function () { return false; });
      });
    }
    if (!st.driveId) return saveAs(st);
    return window.Drive.saveText(st.driveId, st.ta.value).then(function () {
      st.dirty = false;
      return true;
    }, function (err) {
      return UI().message('Notatnik', '<p>Nie udało się zapisać: ' + esc(err.message) + '</p>', 'ico-warning').then(function () { return false; });
    });
  }

  /* Pytanie „Czy zapisać zmiany?”; true = można kontynuować. */
  function confirmDiscard(st) {
    if (!st.dirty) return Promise.resolve(true);
    return UI().dialog({
      title: 'Notatnik',
      icon: 'ico-warning',
      html: '<p>Tekst w pliku <b>' + esc(displayName(st)) + '</b> został zmieniony.</p><p>Czy zapisać zmiany?</p>',
      buttons: [
        { id: 'yes', label: 'Tak', primary: true },
        { id: 'no', label: 'Nie' },
        { id: 'cancel', label: 'Anuluj' }
      ]
    }).then(function (r) {
      var b = r ? r.button : 'cancel';
      if (b === 'no') return true;
      if (b === 'yes') return save(st);
      return false;
    });
  }

  /* ------------------------------------------------------------------ *
   * Edycja i szukanie
   * ------------------------------------------------------------------ */

  function insertText(st, text) {
    st.ta.focus();
    if (!document.execCommand('insertText', false, text)) {
      st.ta.setRangeText(text, st.ta.selectionStart, st.ta.selectionEnd, 'end');
      st.ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function insertDate(st) {
    var d = new Date();
    insertText(st, pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' ' + pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear());
  }

  function paste(st) {
    st.ta.focus();
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) { insertText(st, t); }, function () {
        UI().message('Notatnik', '<p>Przeglądarka nie zezwoliła na odczyt schowka. Użyj skrótu Ctrl+V.</p>');
      });
    } else {
      UI().message('Notatnik', '<p>Ta przeglądarka nie pozwala wkleić ze schowka z menu. Użyj skrótu Ctrl+V.</p>');
    }
  }

  function cmd(st, name) {
    st.ta.focus();
    document.execCommand(name);
  }

  function deleteSel(st) {
    st.ta.focus();
    if (st.ta.selectionStart === st.ta.selectionEnd) document.execCommand('forwardDelete');
    else document.execCommand('delete');
  }

  function findNext(st) {
    var ta = st.ta;
    var needle = st.find.matchCase ? st.find.text : st.find.text.toLowerCase();
    var hay = st.find.matchCase ? ta.value : ta.value.toLowerCase();
    if (!needle) return false;
    var idx;
    if (st.find.up) idx = ta.selectionStart === 0 ? -1 : hay.lastIndexOf(needle, ta.selectionStart - 1);
    else idx = hay.indexOf(needle, ta.selectionEnd);
    if (idx < 0) return false;
    ta.focus();
    ta.setSelectionRange(idx, idx + needle.length);
    var line = ta.value.slice(0, idx).split('\n').length - 1;
    var lh = parseFloat(getComputedStyle(ta).lineHeight) || 16;
    if (line * lh < ta.scrollTop || line * lh > ta.scrollTop + ta.clientHeight - lh * 2) {
      ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 2);
    }
    return true;
  }

  function findDialog(st) {
    return UI().dialog({
      title: 'Znajdź',
      icon: 'ico-notepad',
      html: '<div class="form-grid"><label for="np-find">Znajdź:</label>' +
        '<input type="text" id="np-find" name="find" autocomplete="off" spellcheck="false">' +
        '<label for="np-dir">Kierunek:</label>' +
        '<select id="np-dir" name="dir"><option value="down">W dół</option><option value="up">W górę</option></select></div>' +
        '<label class="checkbox"><input type="checkbox" name="matchcase"> Uwzględniaj wielkość liter</label>',
      onOpen: function (form) {
        var sel = st.ta.value.slice(st.ta.selectionStart, st.ta.selectionEnd);
        form.elements.find.value = sel && sel.indexOf('\n') === -1 ? sel : st.find.text;
        form.elements.dir.value = st.find.up ? 'up' : 'down';
        form.elements.matchcase.checked = st.find.matchCase;
      },
      buttons: [
        {
          id: 'ok',
          label: 'Znajdź następny',
          primary: true,
          action: function (form) {
            var text = form.elements.find.value;
            if (!text) throw UI().fieldError('Wpisz tekst do znalezienia.', 'find');
            st.find = { text: text, matchCase: form.elements.matchcase.checked, up: form.elements.dir.value === 'up' };
            if (!findNext(st)) throw UI().fieldError('Nie można odnaleźć „' + text + '”.', 'find');
          }
        },
        { id: 'cancel', label: 'Anuluj' }
      ]
    }).then(function () { st.ta.focus(); });
  }

  function findAgain(st) {
    if (!st.find.text) { findDialog(st); return; }
    if (!findNext(st)) UI().message('Notatnik', '<p>Nie można odnaleźć „' + esc(st.find.text) + '”.</p>').then(function () { st.ta.focus(); });
  }

  /* ------------------------------------------------------------------ *
   * Plik: Nowy / Otwórz / Zapisz
   * ------------------------------------------------------------------ */

  function newDoc(st) {
    confirmDiscard(st).then(function (ok) {
      if (!ok) return;
      st.ta.value = '';
      st.name = '';
      st.driveId = null;
      st.dirty = false;
      updateTitle(st);
      st.ta.focus();
    });
  }

  function openLocal(st) {
    confirmDiscard(st).then(function (ok) {
      if (ok) { st.picker.value = ''; st.picker.click(); }
    });
  }

  function loadLocalFile(st, file) {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      UI().message('Notatnik', '<p>Plik jest za duży dla Notatnika (maks. 5 MB).</p>', 'ico-warning');
      return;
    }
    file.text().then(function (text) {
      st.ta.value = text;
      st.name = file.name;
      st.driveId = null;
      st.dirty = false;
      updateTitle(st);
      st.ta.scrollTop = 0;
      st.ta.setSelectionRange(0, 0);
      st.ta.focus();
    }, function () {
      UI().message('Notatnik', '<p>Nie udało się odczytać pliku.</p>', 'ico-warning');
    });
  }

  function about() {
    UI().message('Informacje o programie Notatnik',
      '<p><b>Notatnik</b><br>Imitacja Notatnika z Windows 95.</p>' +
      '<p>Pliki otwarte z Dysku Google zapisują się z powrotem na Dysk (Plik → Zapisz). ' +
      'Nowy dokument można zapisać na Dysku albo pobrać na komputer.</p>', 'ico-notepad');
  }

  function help() {
    UI().message('Tematy Pomocy: Notatnik',
      '<p><b>Skróty:</b></p><p class="hint">Ctrl+S – zapisz<br>F3 – znajdź następny<br>F5 – wstaw godzinę i datę<br>Ctrl+Z / X / C / V – cofnij, wytnij, kopiuj, wklej<br>Ctrl+A – zaznacz wszystko</p>' +
      '<p>Zawijanie wierszy włączysz w menu Edycja.</p>', 'ico-notepad');
  }

  /* ------------------------------------------------------------------ *
   * Okno
   * ------------------------------------------------------------------ */

  function menuSpec(st) {
    return [
      {
        label: '&Plik',
        items: [
          { label: '&Nowy', run: function () { newDoc(st); } },
          { label: '&Otwórz…', run: function () { openLocal(st); } },
          { label: '&Zapisz', shortcut: 'Ctrl+S', run: function () { save(st); } },
          { label: 'Zapisz &jako…', run: function () { saveAs(st); } },
          '-',
          { label: 'Za&kończ', run: function () { window.Desktop.requestClose(st.kind); } }
        ]
      },
      {
        label: '&Edycja',
        items: [
          { label: '&Cofnij', shortcut: 'Ctrl+Z', run: function () { cmd(st, 'undo'); } },
          '-',
          { label: 'Wy&tnij', shortcut: 'Ctrl+X', run: function () { cmd(st, 'cut'); } },
          { label: '&Kopiuj', shortcut: 'Ctrl+C', run: function () { cmd(st, 'copy'); } },
          { label: '&Wklej', shortcut: 'Ctrl+V', run: function () { paste(st); } },
          { label: '&Usuń', shortcut: 'Del', run: function () { deleteSel(st); } },
          '-',
          { label: 'Zaznacz &wszystko', run: function () { st.ta.focus(); st.ta.select(); } },
          { label: 'Data/&godzina', shortcut: 'F5', run: function () { insertDate(st); } },
          '-',
          {
            label: 'Zawijanie w&ierszy',
            type: 'check',
            checked: function () { return st.wrap; },
            run: function () {
              st.wrap = !st.wrap;
              st.ta.setAttribute('wrap', st.wrap ? 'soft' : 'off');
              st.ta.classList.toggle('wrap', st.wrap);
              st.ta.focus();
            }
          }
        ]
      },
      {
        label: '&Szukaj',
        items: [
          { label: '&Znajdź…', shortcut: 'Ctrl+F', run: function () { findDialog(st); } },
          { label: 'Znajdź &następny', shortcut: 'F3', run: function () { findAgain(st); } }
        ]
      },
      {
        label: 'Po&moc',
        items: [
          { label: '&Tematy Pomocy', run: help },
          '-',
          { label: '&Informacje o programie Notatnik', run: about }
        ]
      }
    ];
  }

  function create(init) {
    var D = window.Desktop;
    if (!D || !UI()) return null;
    var kind = 'notepad-' + (++counter);

    var el = document.createElement('section');
    el.className = 'window app-window notepad-window';
    el.dataset.app = kind;
    el.dataset.title = 'Bez tytułu - Notatnik';
    el.dataset.icon = 'ico-notepad';
    el.dataset.w = '560';
    el.dataset.h = '400';
    el.hidden = true;
    el.innerHTML =
      '<div class="title-bar">' +
      '<svg class="title-bar-icon" aria-hidden="true"><use href="#ico-notepad"/></svg>' +
      '<div class="title-bar-text"></div>' +
      '<div class="title-bar-buttons">' +
      '<button type="button" data-minimize aria-label="Minimalizuj" title="Minimalizuj"></button>' +
      '<button type="button" data-maximize aria-label="Maksymalizuj" title="Maksymalizuj"></button>' +
      '<button type="button" data-close aria-label="Zamknij" title="Zamknij"></button>' +
      '</div></div>' +
      '<div class="window-body notepad-body">' +
      '<ul class="np-menubar" aria-label="Menu Notatnika"></ul>' +
      '<textarea class="np-text" spellcheck="false" wrap="off" aria-label="Tekst dokumentu"></textarea>' +
      '<input type="file" hidden accept=".txt,.log,.ini,.md,.csv,.json,.bat,.cfg,.conf,.xml,.html,.css,.js,text/*">' +
      '</div>';

    var st = {
      kind: kind,
      el: el,
      ta: el.querySelector('.np-text'),
      picker: el.querySelector('input[type=file]'),
      name: init.name || '',
      driveId: init.driveId || null,
      garageId: init.garageId || null,
      dirty: false,
      wrap: false,
      find: { text: '', matchCase: false, up: false }
    };
    docs.add(st);

    D.register(kind, el, {
      title: displayName(st) + ' - Notatnik',
      icon: 'ico-notepad',
      beforeClose: function () { return confirmDiscard(st); },
      onClosed: function () { docs.delete(st); }
    });

    st.ta.value = init.text || '';
    st.ta.addEventListener('input', function () { st.dirty = true; });
    st.ta.addEventListener('keydown', function (e) {
      if (e.key === 'F5') { e.preventDefault(); insertDate(st); }
      else if (e.key === 'F3') { e.preventDefault(); findAgain(st); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(st); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); findDialog(st); }
    });
    st.picker.addEventListener('change', function () { loadLocalFile(st, st.picker.files && st.picker.files[0]); });
    UI().menubar(el.querySelector('.np-menubar'), menuSpec(st));
    updateTitle(st);

    D.open(kind).then(function (ok) {
      if (ok) st.ta.focus();
      else D.requestClose(kind);
    });
    return st;
  }

  function openNew() { return create({}); }

  /* Plik z Dysku Google: odczyt treści, a jeśli jest już otwarty – tylko przeniesienie na wierzch. */
  function openDrive(file) {
    var existing = null;
    docs.forEach(function (st) { if (st.driveId === file.id) existing = st; });
    if (existing) { window.Desktop.open(existing.kind); return Promise.resolve(existing); }
    return window.Drive.readText(file.id).then(function (text) {
      return create({ name: file.name, driveId: file.id, text: text });
    }, function (err) {
      UI().message('Notatnik', '<p>Nie udało się otworzyć pliku: ' + esc(err.message) + '</p>', 'ico-warning');
      return null;
    });
  }

  window.addEventListener('beforeunload', function (e) {
    var dirty = false;
    docs.forEach(function (st) { if (st.dirty) dirty = true; });
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  function openGarage(file) {
    var existing = null;
    docs.forEach(function (st) { if (st.garageId === file.id) existing = st; });
    if (existing) { window.Desktop.open(existing.kind); return Promise.resolve(existing); }
    return window.Garage.readText(file.id).then(function (text) {
      return create({ name: file.name, garageId: file.id, text: text });
    }, function (err) {
      UI().message('Notatnik', '<p>Nie udało się otworzyć pliku: ' + esc(err.message) + '</p>', 'ico-warning');
      return null;
    });
  }

  window.Notepad = { openNew: openNew, openDrive: openDrive, openGarage: openGarage, isTextFile: isTextFile };
})();
