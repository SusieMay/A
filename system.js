/* Systemowe okna Windows 95: Mój komputer i Kosz. */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (value) => window.UI95 ? window.UI95.esc(value) : String(value);
  let computerWindow;
  let recycleWindow;
  let selectedTrash = null;

  function windowShell(kind, title, icon, width, height, body) {
    const el = document.createElement('section');
    el.className = 'window app-window';
    el.id = 'win-' + kind;
    el.dataset.app = kind;
    el.dataset.title = title;
    el.dataset.icon = icon;
    el.dataset.w = String(width);
    el.dataset.h = String(height);
    el.hidden = true;
    el.innerHTML =
      '<div class="title-bar">' +
        '<svg class="title-bar-icon" aria-hidden="true"><use href="#' + icon + '"></use></svg>' +
        '<div class="title-bar-text">' + title + '</div>' +
        '<div class="title-bar-buttons">' +
          '<button type="button" data-minimize aria-label="Minimalizuj" title="Minimalizuj"></button>' +
          '<button type="button" data-maximize aria-label="Maksymalizuj" title="Maksymalizuj"></button>' +
          '<button type="button" data-close aria-label="Zamknij" title="Zamknij"></button>' +
        '</div>' +
      '</div>' + body;
    return el;
  }

  function percent(used, limit) {
    return limit ? Math.max(0, Math.min(100, used / limit * 100)) : 0;
  }

  function capacityRows(used) {
    const free = Math.max(0, window.Garage.limit - used);
    return [
      ['Typ:', 'Dysk sieciowy Garage'],
      ['System plików:', 'S3-compatible'],
      ['Pojemność:', window.UI95.formatSize(window.Garage.limit)],
      ['Używane:', window.UI95.formatSize(used)],
      ['Wolne:', window.UI95.formatSize(free)]
    ];
  }

  async function refreshComputer() {
    if (!computerWindow || !window.Garage) return;
    const meter = $('.computer-meter', computerWindow);
    const usedLabel = $('.computer-used', computerWindow);
    const stateLabel = $('.computer-state', computerWindow);
    meter.setAttribute('value', '0');
    meter.style.setProperty('--used-percent', '0%');
    stateLabel.textContent = 'Odczytywanie pojemności…';
    try {
      const used = await window.Garage.usage();
      const ratio = percent(used, window.Garage.limit);
      meter.setAttribute('value', String(ratio));
      meter.style.setProperty('--used-percent', ratio.toFixed(2) + '%');
      usedLabel.textContent = window.UI95.formatSize(used) + ' z ' + window.UI95.formatSize(window.Garage.limit);
      stateLabel.textContent = ratio >= 90 ? 'Mało wolnego miejsca' : 'Dysk działa poprawnie';
      computerWindow.dataset.used = String(used);
    } catch (error) {
      usedLabel.textContent = 'Pojemność niedostępna';
      stateLabel.textContent = error.message || 'Nie udało się odczytać zajętości dysku.';
    }
  }

  function showComputerProperties() {
    const used = Number(computerWindow.dataset.used) || 0;
    window.UI95.properties({
      name: 'Dysk lokalny (C:)',
      icon: 'ico-hdd',
      rows: capacityRows(used),
      onChangeIcon: function () {
        const icon = $('.desktop-icon[data-open="computer"]');
        if (icon && window.UI95.pickIcon) window.UI95.pickIcon({ key: 'computer', name: 'Mój komputer', current: 'ico-mycomp', defaultIcon: 'ico-mycomp' });
      }
    });
  }

  function renderTrash() {
    if (!recycleWindow || !window.Garage) return;
    const pane = $('.recycle-pane', recycleWindow);
    const items = window.Garage.trashItems();
    const restore = $('[data-recycle="restore"]', recycleWindow);
    const remove = $('[data-recycle="delete"]', recycleWindow);
    const props = $('[data-recycle="properties"]', recycleWindow);
    if (!items.some((item) => item.id === selectedTrash)) selectedTrash = null;
    pane.textContent = '';
    if (!items.length) {
      pane.innerHTML = '<div class="recycle-empty">Kosz jest pusty.</div>';
    } else {
      items.slice().sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt)).forEach((item) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'recycle-item' + (item.id === selectedTrash ? ' selected' : '');
        row.dataset.id = item.id;
        row.innerHTML =
          '<svg aria-hidden="true"><use href="#' + (item.isFolder ? 'ico-folder' : 'ico-file') + '"></use></svg>' +
          '<span class="recycle-name">' + esc(item.name) + '</span>' +
          '<span class="recycle-original">' + esc(item.originalId.replace('pulpit/', 'C:\\')) + '</span>' +
          '<span class="recycle-date">' + esc(window.UI95.formatDate(item.deletedAt)) + '</span>' +
          '<span class="recycle-size">' + esc(window.UI95.formatSize(item.size || 0)) + '</span>';
        row.addEventListener('click', function () { selectedTrash = item.id; renderTrash(); });
        row.addEventListener('dblclick', function () { restoreItem(item); });
        pane.appendChild(row);
      });
    }
    restore.disabled = !selectedTrash;
    remove.disabled = !selectedTrash;
    props.disabled = !selectedTrash;
    $('[data-recycle="empty"]', recycleWindow).disabled = !items.length;
    const bytes = items.reduce((total, item) => total + (Number(item.size) || 0), 0);
    $('.recycle-count', recycleWindow).textContent = 'Obiektów: ' + items.length;
    $('.recycle-space', recycleWindow).textContent = 'Rozmiar: ' + window.UI95.formatSize(bytes);
  }

  function selectedItem() {
    return window.Garage.trashItems().find((item) => item.id === selectedTrash) || null;
  }

  function showRecycleProperties() {
    const current = selectedItem();
    if (!current) return;
    window.UI95.properties({
      name: current.name,
      icon: current.isFolder ? 'ico-folder' : 'ico-file',
      rows: [
        ['Typ:', current.isFolder ? 'Folder' : 'Plik usunięty'],
        ['Poprzednia lokalizacja:', 'C:\\' + current.originalId.replace(/^pulpit\//, '')],
        ['Rozmiar:', window.UI95.formatSize(current.size || 0)],
        ['Usunięto:', window.UI95.formatDate(current.deletedAt)]
      ]
    });
  }

  function showTrashSettings() {
    const days = window.Garage.trashDays();
    window.UI95.dialog({
      title: 'Właściwości: Kosz',
      icon: 'ico-recycle',
      html: '<div class="recycle-settings">' +
        '<p>Skonfiguruj, kiedy pliki mają być usuwane trwale.</p>' +
        '<fieldset><legend>Automatyczne opróżnianie</legend>' +
          '<label><input type="checkbox" name="automatic"> Usuwaj elementy automatycznie</label>' +
          '<div class="recycle-days"><span>Po</span><input type="number" name="days" min="1" max="365"><span>dniach</span></div>' +
          '<p class="hint">Odznaczenie opcji powoduje zachowanie elementów, dopóki kosz nie zostanie opróżniony ręcznie.</p>' +
        '</fieldset></div>',
      onOpen: function (form) {
        form.elements.automatic.checked = days > 0;
        form.elements.days.value = days || 30;
        function sync() { form.elements.days.disabled = !form.elements.automatic.checked; }
        form.elements.automatic.addEventListener('change', sync);
        sync();
      },
      buttons: [
        { id: 'ok', label: 'OK', primary: true, action: function (form) {
          const automatic = form.elements.automatic.checked;
          const value = automatic ? Number(form.elements.days.value) : 0;
          if (automatic && (!Number.isInteger(value) || value < 1 || value > 365)) {
            const error = new Error('Podaj liczbę od 1 do 365.');
            error.field = 'days';
            throw error;
          }
          window.Garage.setTrashDays(value);
          return value;
        } },
        { id: 'cancel', label: 'Anuluj' }
      ]
    });
  }

  function confirmAction(title, html, icon, label, action) {
    return window.UI95.dialog({
      title,
      html,
      icon,
      buttons: [{ id: 'ok', label, primary: true, action }, { id: 'cancel', label: 'Anuluj' }]
    });
  }

  async function restoreItem(item) {
    const result = await confirmAction('Przywróć', '<p>Czy przywrócić <b>' + esc(item.name) + '</b> do poprzedniej lokalizacji?</p>', 'ico-folder-open', 'Przywróć', function () { return window.Garage.restoreTrashItem(item); });
    if (result && result.button === 'ok') { selectedTrash = null; renderTrash(); refreshComputer(); }
  }

  async function purgeItem(item) {
    const result = await confirmAction('Potwierdź usunięcie', '<p>Element <b>' + esc(item.name) + '</b> zostanie trwale usunięty. Tej operacji nie można cofnąć.</p>', 'ico-warning', 'Usuń', function () { return window.Garage.purgeTrashItem(item); });
    if (result && result.button === 'ok') { selectedTrash = null; renderTrash(); refreshComputer(); }
  }

  async function emptyTrash() {
    const result = await confirmAction('Opróżnij Kosz', '<p>Czy trwale usunąć wszystkie elementy z Kosza? Tej operacji nie można cofnąć.</p>', 'ico-warning', 'Opróżnij', function () { return window.Garage.emptyTrash(); });
    if (result && result.button === 'ok') { selectedTrash = null; renderTrash(); refreshComputer(); }
  }

  function initComputer() {
    computerWindow = windowShell('computer', 'Mój komputer', 'ico-mycomp', 520, 370,
      '<div class="window-body computer-body">' +
        '<div class="computer-toolbar"><button type="button" data-computer="refresh">Odśwież</button><button type="button" data-computer="properties">Właściwości</button></div>' +
        '<div class="computer-address"><span>Adres</span><div>Mój komputer</div></div>' +
        '<div class="computer-pane">' +
          '<button type="button" class="computer-drive" title="Kliknij dwukrotnie, aby zobaczyć właściwości dysku">' +
            '<svg aria-hidden="true"><use href="#ico-hdd"></use></svg>' +
            '<span class="computer-drive-copy"><b>Dysk lokalny (C:)</b><span class="computer-used">Pojemność niedostępna</span>' +
            '<span class="capacity-meter" role="progressbar" aria-label="Zajętość dysku"><span class="computer-meter-fill"></span></span></span>' +
          '</button>' +
          '<button type="button" class="computer-drive computer-recycle" title="Kliknij dwukrotnie, aby otworzyć Kosz">' +
            '<svg aria-hidden="true"><use href="#ico-recycle"></use></svg><span class="computer-drive-copy"><b>Kosz</b><span>Usunięte pliki i foldery</span></span>' +
          '</button>' +
        '</div><div class="computer-status"><span class="computer-state">Dysk sieciowy Garage</span><span>Pojemność: 20 GB</span></div>' +
      '</div>');
    document.querySelector('#desktop').appendChild(computerWindow);
    const meter = document.createElement('progress');
    meter.className = 'computer-meter';
    meter.max = 100;
    meter.value = 0;
    $('.computer-drive-copy .capacity-meter', computerWindow).replaceWith(meter);
    window.Desktop.register('computer', computerWindow, { title: 'Mój komputer', icon: 'ico-mycomp' });
    $('[data-computer="refresh"]', computerWindow).addEventListener('click', refreshComputer);
    $('[data-computer="properties"]', computerWindow).addEventListener('click', showComputerProperties);
    $('.computer-drive', computerWindow).addEventListener('dblclick', showComputerProperties);
    $('.computer-drive', computerWindow).addEventListener('contextmenu', function (event) {
      event.preventDefault();
      window.UI95.contextMenu(event.clientX, event.clientY, [
        { label: 'Właściwości', bold: true, run: showComputerProperties }
      ]);
    });
    $('.computer-recycle', computerWindow).addEventListener('dblclick', function () { window.Desktop.open('recycle'); });
  }

  function initRecycle() {
    recycleWindow = windowShell('recycle', 'Kosz', 'ico-recycle', 760, 450,
      '<div class="window-body recycle-body">' +
        '<div class="recycle-toolbar">' +
          '<button type="button" data-recycle="restore">Przywróć</button>' +
          '<button type="button" data-recycle="delete">Usuń</button>' +
          '<span class="tool-sep"></span>' +
          '<button type="button" data-recycle="empty">Opróżnij Kosz</button>' +
          '<button type="button" data-recycle="settings">Właściwości</button>' +
          '<span class="spacer"></span>' +
          '<button type="button" data-recycle="properties">Informacje</button>' +
        '</div>' +
        '<div class="recycle-head"><span>Nazwa</span><span>Poprzednia lokalizacja</span><span>Data usunięcia</span><span>Rozmiar</span></div>' +
        '<div class="recycle-pane" role="listbox" aria-label="Zawartość Kosza"></div>' +
        '<div class="recycle-status"><span class="recycle-count">Obiektów: 0</span><span class="recycle-space">Rozmiar: 0 B</span></div>' +
      '</div>');
    document.querySelector('#desktop').appendChild(recycleWindow);
    window.Desktop.register('recycle', recycleWindow, { title: 'Kosz', icon: 'ico-recycle' });
    $('[data-recycle="restore"]', recycleWindow).addEventListener('click', function () { const item = selectedItem(); if (item) restoreItem(item); });
    $('[data-recycle="delete"]', recycleWindow).addEventListener('click', function () { const item = selectedItem(); if (item) purgeItem(item); });
    $('[data-recycle="empty"]', recycleWindow).addEventListener('click', emptyTrash);
    $('[data-recycle="settings"]', recycleWindow).addEventListener('click', showTrashSettings);
    $('[data-recycle="properties"]', recycleWindow).addEventListener('click', showRecycleProperties);
    renderTrash();
  }

  function init() {
    if (!window.Desktop || !window.Garage || !window.UI95) return;
    initComputer();
    initRecycle();
    window.addEventListener('desktop-app-open', function (event) {
      if (event.detail.kind === 'computer') refreshComputer();
      if (event.detail.kind === 'recycle') renderTrash();
    });
    window.addEventListener('garage-trash-change', renderTrash);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
