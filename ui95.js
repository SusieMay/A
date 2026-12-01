/* Wspólne elementy interfejsu Windows 95: pasek menu, menu kontekstowe, okna dialogowe i właściwości.
 *
 * Pozycja menu: { id, label, shortcut, type: 'radio' | 'check', checked, disabled, bold, run, submenu }
 * (checked i disabled mogą być funkcjami; w etykiecie „&X” podkreśla literę skrótu; '-' to separator).
 */
(function () {
  'use strict';

  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function val(v) { return typeof v === 'function' ? v() : v; }

  function setLabel(el, text) {
    el.textContent = '';
    var s = String(text);
    var i = s.indexOf('&');
    if (i === -1 || i === s.length - 1) { el.textContent = s; return; }
    el.appendChild(document.createTextNode(s.slice(0, i)));
    var u = document.createElement('u');
    u.textContent = s.charAt(i + 1);
    el.appendChild(u);
    el.appendChild(document.createTextNode(s.slice(i + 2)));
  }

  /* ------------------------------------------------------------------ *
   * Pozycje menu (wspólne dla paska menu i menu kontekstowego)
   * ------------------------------------------------------------------ */

  function buildItem(entry, pick) {
    var li = document.createElement('li');
    if (entry === '-') { li.setAttribute('role', 'separator'); return li; }
    var role = entry.type === 'radio' ? 'menuitemradio' : entry.type === 'check' ? 'menuitemcheckbox' : 'menuitem';
    li.setAttribute('role', role);
    li.tabIndex = -1;
    setLabel(li, entry.label);
    if (entry.bold) li.style.fontWeight = 'bold';
    if (entry.type) li.setAttribute('aria-checked', String(!!val(entry.checked)));
    var disabled = !!val(entry.disabled);
    if (disabled) li.setAttribute('aria-disabled', 'true');

    if (entry.submenu) {
      li.classList.add('has-sub');
      li.dataset.shortcut = '\u25B8';
      var sub = document.createElement('ul');
      sub.setAttribute('role', 'menu');
      entry.submenu.forEach(function (e) { sub.appendChild(buildItem(e, pick)); });
      li.appendChild(sub);
      li.addEventListener('mouseenter', function () {
        sub.classList.remove('flip');
        var r = li.getBoundingClientRect();
        if (r.right + 200 > window.innerWidth) sub.classList.add('flip');
      });
      li.addEventListener('click', function (e) { e.stopPropagation(); });
      return li;
    }
    if (entry.shortcut) li.dataset.shortcut = entry.shortcut;
    if (!disabled) {
      li.addEventListener('click', function (e) { e.stopPropagation(); pick(entry); });
    }
    return li;
  }

  /* ------------------------------------------------------------------ *
   * Pasek menu
   * ------------------------------------------------------------------ */

  function menubar(host, spec, run) {
    host.setAttribute('role', 'menubar');
    host.textContent = '';
    var tops = spec.map(function (group) {
      var li = document.createElement('li');
      li.setAttribute('role', 'menuitem');
      li.tabIndex = 0;
      li.setAttribute('aria-haspopup', 'true');
      li.setAttribute('aria-expanded', 'false');
      var label = document.createElement('span');
      label.className = 'menu-label';
      setLabel(label, group.label);
      li.appendChild(label);
      var ul = document.createElement('ul');
      ul.setAttribute('role', 'menu');
      li.appendChild(ul);
      host.appendChild(li);
      return { li: li, ul: ul, items: group.items };
    });

    function anyOpen() { return tops.some(function (g) { return g.li.getAttribute('aria-expanded') === 'true'; }); }
    function closeAll() { tops.forEach(function (g) { g.li.setAttribute('aria-expanded', 'false'); }); }

    function pick(entry) {
      closeAll();
      if (entry.run) entry.run(); else if (run) run(entry.id);
    }

    function openGroup(g, focusFirst) {
      closeAll();
      g.ul.textContent = '';
      g.items.forEach(function (e) { g.ul.appendChild(buildItem(e, pick)); });
      g.li.setAttribute('aria-expanded', 'true');
      if (focusFirst) {
        var first = g.ul.querySelector(':scope > li[role^=menuitem]:not([aria-disabled=true])');
        if (first) first.focus();
      }
    }

    tops.forEach(function (g) {
      g.li.addEventListener('mousedown', function (e) {
        if (e.target.closest('[role=menu]')) return;
        e.preventDefault();
        if (g.li.getAttribute('aria-expanded') === 'true') closeAll(); else openGroup(g, false);
      });
      g.li.addEventListener('mouseenter', function () {
        if (anyOpen() && g.li.getAttribute('aria-expanded') !== 'true') openGroup(g, false);
      });
    });

    host.addEventListener('keydown', function (e) {
      var active = document.activeElement;
      var gi = tops.findIndex(function (g) { return g.li === active || g.li.contains(active); });
      if (gi === -1) return;
      var g = tops[gi];
      var open = g.li.getAttribute('aria-expanded') === 'true';
      var items = Array.prototype.slice.call(g.ul.querySelectorAll(':scope > li[role^=menuitem]:not([aria-disabled=true])'));
      var idx = items.indexOf(active);
      if (e.key === 'Escape') { if (open) { e.preventDefault(); closeAll(); g.li.focus(); } }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        var n = tops[(gi + (e.key === 'ArrowRight' ? 1 : tops.length - 1)) % tops.length];
        if (open) openGroup(n, true); else n.li.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open) openGroup(g, true); else if (items.length) items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (open && items.length) items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (active === g.li) openGroup(g, true); else if (active.click) active.click();
      }
    });

    document.addEventListener('mousedown', function (e) { if (!host.contains(e.target)) closeAll(); }, true);
    window.addEventListener('blur', closeAll);
    return { close: closeAll };
  }

  /* ------------------------------------------------------------------ *
   * Menu kontekstowe (prawy przycisk)
   * ------------------------------------------------------------------ */

  var ctx = null;

  function closeContextMenu() {
    if (ctx) { ctx.remove(); ctx = null; }
  }

  function contextMenu(x, y, entries) {
    closeContextMenu();
    var ul = document.createElement('ul');
    ul.className = 'context-menu';
    ul.setAttribute('role', 'menu');
    function pick(entry) { closeContextMenu(); if (entry.run) entry.run(); }
    entries.forEach(function (e) { ul.appendChild(buildItem(e, pick)); });
    document.body.appendChild(ul);
    ul.style.left = Math.max(0, Math.min(x, window.innerWidth - ul.offsetWidth - 2)) + 'px';
    ul.style.top = Math.max(0, Math.min(y, window.innerHeight - ul.offsetHeight - 2)) + 'px';
    ul.addEventListener('keydown', function (e) {
      var items = Array.prototype.slice.call(ul.querySelectorAll(':scope > li[role^=menuitem]:not([aria-disabled=true])'));
      var i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (document.activeElement && document.activeElement.click) document.activeElement.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeContextMenu(); }
    });
    ctx = ul;
    var first = ul.querySelector(':scope > li[role^=menuitem]:not([aria-disabled=true])');
    if (first) first.focus({ preventScroll: true });
  }

  document.addEventListener('mousedown', function (e) { if (ctx && !e.target.closest('.context-menu')) closeContextMenu(); }, true);
  window.addEventListener('blur', closeContextMenu);
  window.addEventListener('resize', closeContextMenu);

  /* ------------------------------------------------------------------ *
   * Okna dialogowe
   * ------------------------------------------------------------------ */

  var activeDialog = null;

  function dialog(opts) {
    if (typeof opts === 'string') opts = { title: arguments[0], html: arguments[1], icon: arguments[2] };
    if (activeDialog) finishDialog(null);
    var buttons = opts.buttons || [{ id: 'ok', label: 'OK', primary: true }];
    return new Promise(function (resolve) {
      activeDialog = { buttons: buttons, resolve: resolve, lastFocus: document.activeElement, busy: false, locked: null };
      document.querySelector('#dialog-title').textContent = opts.title || 'Informacja';
      document.querySelector('#dialog-icon').setAttribute('href', '#' + (opts.icon || 'ico-info'));
      document.querySelector('#dialog-body').innerHTML = opts.html || '';
      document.querySelector('#dialog .dialog').classList.toggle('wide', !!opts.wide);
      setDialogError('');
      document.querySelector('#dialog-busy').hidden = true;
      var actions = document.querySelector('#dialog-actions');
      actions.textContent = '';
      buttons.forEach(function (button) {
        var element = document.createElement('button');
        element.type = button.primary ? 'submit' : 'button';
        element.textContent = button.label;
        if (button.primary) element.className = 'primary';
        else element.addEventListener('click', function () { runDialogButton(button); });
        actions.appendChild(element);
      });
      document.querySelector('#dialog').hidden = false;
      if (opts.onOpen) opts.onOpen(document.querySelector('#dialog-form'));
      focusDialog();
    });
  }

  function focusDialog(fieldName) {
    var form = document.querySelector('#dialog-form');
    var target = (fieldName && form.elements[fieldName]) ||
      document.querySelector('#dialog-body input:not([type=checkbox]):not([disabled])') ||
      document.querySelector('#dialog-actions .primary') || document.querySelector('#dialog-actions button');
    if (!target) return;
    target.focus();
    if (target.select && target.type !== 'date') target.select();
  }

  function setDialogError(text) {
    var error = document.querySelector('#dialog-error');
    error.textContent = text || '';
    error.hidden = !text;
  }

  function setDialogBusy(on, text) {
    if (!activeDialog) return;
    activeDialog.busy = on;
    document.querySelector('#dialog .dialog').classList.toggle('busy', on);
    document.querySelector('#dialog-busy').hidden = !on;
    document.querySelector('#dialog-busy-text').textContent = text || 'Proszę czekać…';
    if (on) {
      activeDialog.locked = Array.from(document.querySelectorAll('#dialog-form button, #dialog-form input')).filter(function (element) { return !element.disabled; });
      activeDialog.locked.forEach(function (element) { element.disabled = true; });
    } else if (activeDialog.locked) {
      activeDialog.locked.forEach(function (element) { element.disabled = false; });
      activeDialog.locked = null;
    }
  }

  function runDialogButton(button) {
    if (!activeDialog || activeDialog.busy) return;
    if (!button.action) { finishDialog({ button: button.id }); return; }
    var current = activeDialog;
    setDialogError('');
    var pending;
    try { pending = Promise.resolve(button.action(document.querySelector('#dialog-form'))); }
    catch (error) { pending = Promise.reject(error); }
    setDialogBusy(true, button.busyText);
    pending.then(function (value) {
      if (activeDialog !== current) return;
      setDialogBusy(false);
      finishDialog({ button: button.id, value: value });
    }, function (error) {
      if (activeDialog !== current) return;
      setDialogBusy(false);
      setDialogError((error && error.message) || String(error));
      focusDialog(error && error.field);
    });
  }

  function finishDialog(result) {
    var current = activeDialog;
    if (!current) return;
    activeDialog = null;
    document.querySelector('#dialog').hidden = true;
    if (current.lastFocus && current.lastFocus.focus && document.contains(current.lastFocus)) current.lastFocus.focus();
    current.resolve(result);
  }

  function cancelDialog() {
    if (activeDialog && !activeDialog.busy) finishDialog(null);
  }

  function fieldError(message, field) {
    var err = new Error(message);
    err.field = field;
    return err;
  }

  function message(title, html, icon) {
    return dialog({ title: title, icon: icon || 'ico-info', html: html });
  }

  /* Pole tekstowe z OK/Anuluj; zwraca tekst albo null. */
  function ask(opts) {
    return dialog({
      title: opts.title,
      icon: opts.icon || 'ico-info',
      html: '<div class="form-grid"><label for="ui95-name">' + esc(opts.label) + '</label>' +
        '<input type="text" id="ui95-name" name="name" maxlength="255" autocomplete="off" spellcheck="false"></div>',
      onOpen: function (form) { form.elements.name.value = opts.value || ''; },
      buttons: [
        {
          id: 'ok',
          label: opts.okLabel || 'OK',
          primary: true,
          action: function (form) {
            var v = form.elements.name.value;
            if (opts.validate) return opts.validate(v);
            v = v.trim();
            if (!v) throw fieldError('Podaj wartość.', 'name');
            return v;
          }
        },
        { id: 'cancel', label: 'Anuluj' }
      ]
    }).then(function (r) { return r && r.button === 'ok' ? r.value : null; });
  }

  /* ------------------------------------------------------------------ *
   * Ikony użytkownika (styl Windows 95 – SHELL32.DLL)
   * ------------------------------------------------------------------ */

  var CUSTOM_ICON_KEY = 'a.icons';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var ICONS = [
    { id: 'ico-mycomp', label: 'Mój komputer' },
    { id: 'ico-recycle', label: 'Kosz' },
    { id: 'ico-net', label: 'Otoczenie sieciowe' },
    { id: 'ico-globe', label: 'Internet' },
    { id: 'ico-briefcase', label: 'Aktówka' },
    { id: 'ico-folder', label: 'Folder' },
    { id: 'ico-folder-open', label: 'Otwarty folder' },
    { id: 'ico-folder-docs', label: 'Moje dokumenty' },
    { id: 'ico-gdrive', label: 'Folder Dysku Google' },
    { id: 'ico-program', label: 'Program (.exe)' },
    { id: 'ico-msdos', label: 'Wiersz polecenia MS-DOS' },
    { id: 'ico-windows', label: 'Flaga Windows 95' },
    { id: 'ico-floppy', label: 'Dyskietka 3,5"' },
    { id: 'ico-hdd', label: 'Dysk twardy' },
    { id: 'ico-cdrom', label: 'Dysk CD-ROM' },
    { id: 'ico-notepad', label: 'Notatnik' },
    { id: 'ico-txt', label: 'Dokument tekstowy' },
    { id: 'ico-file', label: 'Dokument' },
    { id: 'ico-paint', label: 'Rysunek (Paint)' },
    { id: 'ico-calc', label: 'Kalkulator' },
    { id: 'ico-speaker', label: 'Dźwięk' },
    { id: 'ico-mine', label: 'Saper' },
    { id: 'ico-cards', label: 'Karty (Pasjans)' },
    { id: 'ico-joystick', label: 'Gra (Joystick)' },
    { id: 'ico-tools', label: 'Panel sterowania' },
    { id: 'ico-book', label: 'Książka pomocy' },
    { id: 'ico-mail', label: 'Poczta' },
    { id: 'ico-clock-w95', label: 'Zegar' },
    { id: 'ico-wallet', label: 'Portfel BTC' },
    { id: 'ico-coin', label: 'Moneta BTC' },
    { id: 'ico-actions', label: 'Wykres i akcje' },
    { id: 'ico-chart', label: 'Wykres liniowy' },
    { id: 'ico-run', label: 'But biegowy' },
    { id: 'ico-trophy', label: 'Puchar' },
    { id: 'ico-key', label: 'Klucz' },
    { id: 'ico-lock', label: 'Kłódka' }
  ];

  var ICON_SET = new Set(ICONS.map(function (i) { return i.id; }));
  var customIcons = {};

  (function loadCustomIcons() {
    try {
      var raw = JSON.parse(localStorage.getItem(CUSTOM_ICON_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (k) {
          if (typeof raw[k] === 'string' && ICON_SET.has(raw[k])) customIcons[k] = raw[k];
        });
      }
    } catch (e) { customIcons = {}; }
  })();

  function saveCustomIcons() {
    try { localStorage.setItem(CUSTOM_ICON_KEY, JSON.stringify(customIcons)); } catch (e) { /* storage niedostępny */ }
  }

  function getCustomIcon(key) {
    return (key && customIcons[key]) || null;
  }

  function setCustomIcon(key, iconId) {
    if (!key) return;
    if (iconId && ICON_SET.has(iconId)) customIcons[key] = iconId;
    else delete customIcons[key];
    saveCustomIcons();
    window.dispatchEvent(new CustomEvent('icon-custom-change', { detail: { key: key, icon: customIcons[key] || null } }));
  }

  /* Okno „Zmień ikonę” w stylu Windows 95. */
  function pickIcon(opts) {
    opts = opts || {};
    var chosen = (opts.current && ICON_SET.has(opts.current)) ? opts.current : (opts.defaultIcon || 'ico-program');
    var buttons = [{ id: 'ok', label: 'OK', primary: true, action: function () { return chosen; } }];
    if (opts.defaultIcon) buttons.push({ id: 'default', label: 'Domyślna' });
    buttons.push({ id: 'cancel', label: 'Anuluj' });

    return dialog({
      title: 'Zmień ikonę' + (opts.name ? ' – ' + opts.name : ''),
      icon: chosen,
      wide: true,
      html: '<div class="icon-picker">' +
        '<div class="icon-picker-file"><span>Plik:</span><div class="drive-path">C:\\WINDOWS\\SYSTEM\\SHELL32.DLL</div></div>' +
        '<div>Wybierz ikonę z poniższej listy:</div>' +
        '<div class="icon-picker-grid" role="listbox" aria-label="Ikony Windows 95" tabindex="0"></div>' +
        '<div class="icon-picker-caption"></div>' +
        '</div>',
      onOpen: function (form) {
        var gridEl = form.querySelector('.icon-picker-grid');
        var captionEl = form.querySelector('.icon-picker-caption');
        var dlgIcon = document.getElementById('dialog-icon');
        var cells = [];

        function select(id, scroll) {
          chosen = id;
          if (dlgIcon) dlgIcon.setAttribute('href', '#' + id);
          var meta = ICONS.filter(function (x) { return x.id === id; })[0];
          captionEl.textContent = meta ? 'Ikona: ' + meta.label : '';
          cells.forEach(function (btn) {
            var on = btn.dataset.icon === id;
            btn.setAttribute('aria-selected', String(on));
            if (on && scroll) btn.scrollIntoView({ block: 'nearest' });
          });
        }

        ICONS.forEach(function (entry) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'icon-choice';
          btn.setAttribute('role', 'option');
          btn.dataset.icon = entry.id;
          btn.title = entry.label;
          btn.tabIndex = -1;
          var svg = document.createElementNS(SVG_NS, 'svg');
          svg.setAttribute('aria-hidden', 'true');
          var use = document.createElementNS(SVG_NS, 'use');
          use.setAttribute('href', '#' + entry.id);
          svg.appendChild(use);
          btn.appendChild(svg);
          btn.addEventListener('click', function () { select(entry.id, false); gridEl.focus({ preventScroll: true }); });
          btn.addEventListener('dblclick', function () { select(entry.id, false); form.requestSubmit(); });
          gridEl.appendChild(btn);
          cells.push(btn);
        });

        gridEl.addEventListener('keydown', function (e) {
          var idx = ICONS.findIndex(function (x) { return x.id === chosen; });
          if (idx < 0) idx = 0;
          var cols = Math.max(1, Math.round(gridEl.clientWidth / (cells[0] ? cells[0].offsetWidth + 4 : 46)));
          var next = idx;
          if (e.key === 'ArrowRight') next = Math.min(ICONS.length - 1, idx + 1);
          else if (e.key === 'ArrowLeft') next = Math.max(0, idx - 1);
          else if (e.key === 'ArrowDown') next = Math.min(ICONS.length - 1, idx + cols);
          else if (e.key === 'ArrowUp') next = Math.max(0, idx - cols);
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = ICONS.length - 1;
          else if (e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); return; }
          else return;
          e.preventDefault();
          select(ICONS[next].id, true);
        });

        select(chosen, true);
        setTimeout(function () { gridEl.focus({ preventScroll: true }); }, 0);
      },
      buttons: buttons
    }).then(function (r) {
      if (!r) return null;
      if (r.button === 'default') {
        if (opts.key) setCustomIcon(opts.key, null);
        return opts.defaultIcon || null;
      }
      if (r.button === 'ok' && r.value) {
        if (opts.key) setCustomIcon(opts.key, r.value === opts.defaultIcon ? null : r.value);
        return r.value;
      }
      return null;
    });
  }

  /* Okno „Właściwości” w stylu Windows 95: ikona, nazwa i tabela wierszy [etykieta, wartość]. */
  function properties(opts) {
    var rows = (opts.rows || []).map(function (r) {
      if (r === '-') return '<tr class="sep"><td colspan="2"><hr></td></tr>';
      return '<tr><td class="k">' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>';
    }).join('');
    var buttons = [];
    if (opts.onChangeIcon) buttons.push({ id: 'icon', label: 'Zmień ikonę…' });
    buttons.push({ id: 'ok', label: 'OK', primary: true });
    return dialog({
      title: 'Właściwości: ' + opts.name,
      icon: opts.icon || 'ico-info',
      html: '<div class="props"><p class="props-name"><b>' + esc(opts.name) + '</b></p><table class="props-table">' + rows + '</table></div>',
      buttons: buttons
    }).then(function (r) {
      if (r && r.button === 'icon' && opts.onChangeIcon) opts.onChangeIcon();
      return r;
    });
  }

  function formatSize(bytes) {
    var n = Number(bytes);
    if (!isFinite(n)) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)).toLocaleString('pl-PL') + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' MB';
    return (n / 1024 / 1024 / 1024).toLocaleString('pl-PL', { maximumFractionDigits: 2 }) + ' GB';
  }

  function formatDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  document.querySelector('#dialog [data-close]').addEventListener('click', cancelDialog);
  document.querySelector('#dialog-form').addEventListener('submit', function (event) {
    event.preventDefault();
    if (!activeDialog) return;
    var primary = activeDialog.buttons.filter(function (button) { return button.primary; })[0];
    if (primary) runDialogButton(primary);
  });
  document.querySelector('#dialog-form').addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
      event.preventDefault();
      var primary = activeDialog && activeDialog.buttons.filter(function (button) { return button.primary; })[0];
      if (primary) runDialogButton(primary);
    }
  });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape') cancelDialog(); });

  window.UI95 = {
    esc: esc,
    menubar: menubar,
    contextMenu: contextMenu,
    closeContextMenu: closeContextMenu,
    dialog: dialog,
    message: message,
    ask: ask,
    properties: properties,
    pickIcon: pickIcon,
    getCustomIcon: getCustomIcon,
    setCustomIcon: setCustomIcon,
    icons: ICONS,
    fieldError: fieldError,
    formatSize: formatSize,
    formatDate: formatDate
  };
})();
