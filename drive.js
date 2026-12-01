/* Dysk Google na pulpicie: Eksplorator w stylu Windows 95 z przeciąganiem plików z komputera.
 *
 * - Logowanie przez Google Identity Services. Token zostaje w sessionStorage tej karty,
 *   więc odświeżenie (F5) nie wymaga ponownego logowania, dopóki Google go nie unieważni
 *   (zwykle po około godzinie). Zamknięcie karty token kasuje. Wylogowanie też.
 * - Zakres `drive.file`: aplikacja widzi wyłącznie pliki i foldery, które sama utworzyła.
 *   Wszystko ląduje w folderze „Pulpit A” w Moim Dysku (tworzonym przy pierwszym użyciu).
 * - Widoki: duże ikony, małe ikony, lista, szczegóły; zaznaczanie ramką, Ctrl/Shift, klawiatura.
 * - Wytnij / kopiuj / wklej, zmiana nazwy w miejscu, usuwanie (do kosza Dysku), właściwości.
 * - Pliki tekstowe otwierają się w Notatniku (notepad.js).
 * - Identyfikator klienta OAuth (publiczny) podaje się w <meta name="a-drive-client-id">.
 */
(function () {
  'use strict';

  const API = 'https://www.googleapis.com/drive/v3/';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
  const GIS_SRC = 'https://accounts.google.com/gsi/client';
  const FOLDER = 'application/vnd.google-apps.folder';
  const ROOT_NAME = 'Pulpit A';
  const SMALL_UPLOAD = 4 * 1024 * 1024;
  const FIELDS = 'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,parents';
  const VIEW_KEY = 'a.drive.view';
  const SORT_KEY = 'a.drive.sort';
  const TOKEN_KEY = 'a.gdrive.token';
  const ROOT_CACHE_KEY = 'a.gdrive.root';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const U = () => window.UI95;

  const state = {
    token: null,
    expires: 0,
    tokenClient: null,
    tokenDone: null,
    gis: null,
    root: null,
    rootPromise: null,
    trail: [],
    items: [],
    selected: new Set(),
    anchor: -1,
    loading: false,
    note: '',
    pending: null,
    chain: Promise.resolve(),
    message: '',
    clip: null,
    rootItems: [],
    desktopLoaded: false,
    view: 'large',
    sortKey: 'name',
    sortDir: 1
  };

  let ui = null;

  /* ------------------------------------------------------------------ *
   * Pomocnicze
   * ------------------------------------------------------------------ */

  function clientId() {
    const m = document.querySelector('meta[name="a-drive-client-id"]');
    return (m && m.content || '').trim();
  }

  function hasToken() { return !!state.token && Date.now() < state.expires; }
  function current() { return state.trail.length ? state.trail[state.trail.length - 1] : null; }
  function ready() { return hasToken() && state.trail.length > 0; }
  function isFolder(item) { return item.mimeType === FOLDER; }

  function extOf(name) {
    const m = /\.([^.]+)$/.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  function isText(item) {
    return !isFolder(item) && !!(window.Notepad && window.Notepad.isTextFile(item.name, item.mimeType));
  }

  function typeOf(item) {
    if (isFolder(item)) return 'Folder plików';
    const e = extOf(item.name);
    if (e === 'txt') return 'Dokument tekstowy';
    return e ? 'Plik ' + e.toUpperCase() : 'Plik';
  }

  function defaultIconOf(item) {
    if (isFolder(item)) return 'ico-folder';
    return isText(item) ? 'ico-txt' : 'ico-file';
  }

  function iconOf(item) {
    const custom = U() && U().getCustomIcon && U().getCustomIcon('d:' + item.id);
    return custom || defaultIconOf(item);
  }

  function changeItemIcon(item) {
    if (!item || !U() || !U().pickIcon) return;
    U().pickIcon({
      key: 'd:' + item.id,
      name: item.name,
      current: iconOf(item),
      defaultIcon: defaultIconOf(item)
    });
  }

  function pathText() {
    return state.trail.length ? state.trail.map((t) => t.name).join(' \\ ') : 'Dysk Google';
  }

  /* --- pulpit = folder główny na Dysku -------------------------------- */

  function saveRootCache(list) {
    try { sessionStorage.setItem(ROOT_CACHE_KEY, JSON.stringify(list)); } catch (e) { /* tryb prywatny */ }
  }

  function loadRootCache() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(ROOT_CACHE_KEY) || 'null');
      return Array.isArray(raw) ? raw : null;
    } catch (e) { return null; }
  }

  function clearRootCache() {
    try { sessionStorage.removeItem(ROOT_CACHE_KEY); } catch (e) { /* j.w. */ }
  }

  function emitDesktop(items, loaded) {
    const list = (items || []).slice().sort((a, b) => {
      if (isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1;
      return a.name.localeCompare(b.name, 'pl', { sensitivity: 'base', numeric: true });
    });
    state.rootItems = list;
    if (loaded) {
      state.desktopLoaded = true;
      saveRootCache(list);
    }
    // Gdrive jest osobnym widokiem i nie pojawia się na pulpicie Garage.

  }

  function refreshDesktop() {
    if (!hasToken()) { emitDesktop([], false); return Promise.resolve(); }
    return ensureRoot().then((root) => listFolder(root.id)).then((items) => emitDesktop(items, true), () => {});
  }

  function loadPrefs() {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      if (['large', 'small', 'list', 'details'].indexOf(v) !== -1) state.view = v;
      const s = JSON.parse(localStorage.getItem(SORT_KEY) || 'null');
      if (s && ['name', 'type', 'size', 'date'].indexOf(s.key) !== -1) { state.sortKey = s.key; state.sortDir = s.dir === -1 ? -1 : 1; }
    } catch (e) { /* storage niedostępny */ }
  }

  function savePrefs() {
    try {
      localStorage.setItem(VIEW_KEY, state.view);
      localStorage.setItem(SORT_KEY, JSON.stringify({ key: state.sortKey, dir: state.sortDir }));
    } catch (e) { /* storage niedostępny */ }
  }

  /* ------------------------------------------------------------------ *
   * Logowanie Google
   * ------------------------------------------------------------------ */

  function loadGis() {
    if (state.gis) return state.gis;
    state.gis = new Promise((resolve, reject) => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) { resolve(); return; }
      const s = document.createElement('script');
      s.src = GIS_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { state.gis = null; reject(new Error('Nie udało się wczytać logowania Google (sprawdź połączenie lub blokadę reklam).')); };
      document.head.appendChild(s);
    });
    return state.gis;
  }

  function signIn() {
    const id = clientId();
    if (!id) return Promise.reject(new Error('Brak identyfikatora klienta Google.'));
    return loadGis().then(() => new Promise((resolve, reject) => {
      if (!state.tokenClient) {
        state.tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: id,
          scope: SCOPE,
          callback: (resp) => { if (state.tokenDone) state.tokenDone.ok(resp); },
          error_callback: (err) => { if (state.tokenDone) state.tokenDone.fail(err); }
        });
      }
      state.tokenDone = {
        ok: (resp) => {
          if (!resp || resp.error || !resp.access_token) {
            reject(new Error((resp && (resp.error_description || resp.error)) || 'Logowanie nie powiodło się.'));
            return;
          }
          if (!window.google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
            reject(new Error('Nie przyznano dostępu do Dysku Google.'));
            return;
          }
          state.token = resp.access_token;
          state.expires = Date.now() + (Number(resp.expires_in) || 3600) * 1000 - 60000;
          saveToken();
          resolve();
        },
        fail: (err) => reject(new Error(err && err.type === 'popup_closed' ? 'Zamknięto okno logowania Google.' : 'Nie udało się zalogować do Google.'))
      };
      state.tokenClient.requestAccessToken();
    }));
  }

  function ensureSignedIn() { return hasToken() ? Promise.resolve() : signIn(); }

  /* Token przeżywa F5 (sessionStorage tej karty), ale nie zamknięcie karty ani wylogowanie. */
  function saveToken() {
    try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: state.token, expires: state.expires })); } catch (e) { /* tryb prywatny */ }
  }

  function clearToken() {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* j.w. */ }
  }

  function loadToken() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
      if (!saved || typeof saved.token !== 'string' || !(saved.expires > Date.now())) { clearToken(); return false; }
      state.token = saved.token;
      state.expires = saved.expires;
      return true;
    } catch (e) { clearToken(); return false; }
  }

  function signOut() {
    const token = state.token;
    state.token = null;
    state.expires = 0;
    state.desktopLoaded = false;
    clearToken();
    clearRootCache();
    state.root = null;
    state.rootPromise = null;
    state.trail = [];
    state.items = [];
    state.selected.clear();
    state.pending = null;
    state.clip = null;
    state.note = '';
    state.message = '';
    emitDesktop([], false);
    if (U()) U().closeContextMenu();
    try {
      if (token && window.google && window.google.accounts && window.google.accounts.oauth2) {
        window.google.accounts.oauth2.revoke(token, function () {});
      }
    } catch (e) { /* brak biblioteki */ }
    render();
  }

  function expired() {
    state.token = null;
    state.expires = 0;
    state.desktopLoaded = false;
    clearToken();
    clearRootCache();
    state.note = 'Sesja Google wygasła. Zaloguj się ponownie.';
    emitDesktop([], false);
    render();
    return new Error(state.note);
  }

  /* ------------------------------------------------------------------ *
   * API Dysku
   * ------------------------------------------------------------------ */

  function request(pathOrUrl, init) {
    if (!hasToken()) return Promise.reject(expired());
    const url = /^https:/.test(pathOrUrl) ? pathOrUrl : API + pathOrUrl;
    init = init || {};
    init.headers = Object.assign({ Authorization: 'Bearer ' + state.token }, init.headers || {});
    return fetch(url, init).then((res) => {
      if (res.status === 401) throw expired();
      if (!res.ok) {
        return res.json().catch(() => ({})).then((body) => {
          throw new Error((body && body.error && body.error.message) || ('Błąd Dysku Google (' + res.status + ').'));
        });
      }
      return res;
    });
  }

  function api(pathOrUrl, init) {
    return request(pathOrUrl, init).then((res) => (res.status === 204 ? null : res.json()));
  }

  function jsonInit(method, body) {
    return { method, headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) };
  }

  function enc(id) { return encodeURIComponent(id); }

  function ensureRoot() {
    if (state.root) return Promise.resolve(state.root);
    if (state.rootPromise) return state.rootPromise;
    const q = "trashed=false and mimeType='" + FOLDER + "' and appProperties has { key='adesktop' and value='root' }";
    state.rootPromise = api('files?' + new URLSearchParams({ q, fields: 'files(id,name,appProperties)', pageSize: '10', spaces: 'drive' }))
      .then((r) => {
        if (r && r.files && r.files.length) return r.files[0];
        throw new Error('Nie znaleziono folderu „Pulpit A” na Dysku Google.');
      })
      .then(async (root) => {
        // Przy pierwszym użyciu pulpit dostaje podfolder „Dysk Google”. Po jego usunięciu nie wraca.
        // Tryb read-only: folder „Pulpit A” nigdy nie jest tworzony ani zmieniany.
        return root;
      })
      .then((f) => { state.root = f; return f; })
      .finally(() => { state.rootPromise = null; });
    return state.rootPromise;
  }

  function ensureTrail() {
    if (state.trail.length) return Promise.resolve(current());
    return ensureRoot().then((root) => {
      if (!state.trail.length) state.trail = [{ id: root.id, name: 'Pulpit' }];
      return current();
    });
  }

  /* 'root' = pulpit, brak = bieżący folder Eksploratora, inaczej id folderu. */
  function resolveParent(where) {
    if (where === 'root') return ensureRoot().then((r) => r.id);
    if (where) return Promise.resolve(where);
    return ensureTrail().then((c) => c.id);
  }

  async function listFolder(id) {
    const out = [];
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        q: "'" + id + "' in parents and trashed=false",
        fields: 'nextPageToken,files(' + FIELDS + ')',
        pageSize: '1000',
        spaces: 'drive'
      });
      if (pageToken) params.set('pageToken', pageToken);
      const r = await api('files?' + params);
      (r.files || []).forEach((f) => out.push(f));
      pageToken = r.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  function createFolder(name, parentId) {
    return api('files?fields=' + FIELDS, jsonInit('POST', { name, mimeType: FOLDER, parents: [parentId] }));
  }

  function multipart(meta, blob) {
    const boundary = 'a' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(meta),
      '\r\n--' + boundary + '\r\nContent-Type: ' + (blob.type || 'application/octet-stream') + '\r\n\r\n',
      blob,
      '\r\n--' + boundary + '--'
    ]);
    return api(UPLOAD + '?uploadType=multipart&fields=' + FIELDS, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body
    });
  }

  async function resumable(meta, file, onProgress) {
    if (!hasToken()) throw expired();
    const res = await fetch(UPLOAD + '?uploadType=resumable&fields=id', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + state.token,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': file.type || 'application/octet-stream',
        'X-Upload-Content-Length': String(file.size)
      },
      body: JSON.stringify(meta)
    });
    if (res.status === 401) throw expired();
    const location = res.headers.get('Location');
    if (!res.ok || !location || location.indexOf('https://www.googleapis.com/') !== 0) {
      throw new Error('Dysk Google odrzucił przesyłanie (' + res.status + ').');
    }
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', location);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Błąd przesyłania (' + xhr.status + ').')));
      xhr.onerror = () => reject(new Error('Błąd sieci podczas przesyłania.'));
      xhr.send(file);
    });
  }

  function uploadFile(file, parentId, onProgress) {
    const meta = { name: file.name, parents: [parentId] };
    return file.size <= SMALL_UPLOAD ? multipart(meta, file) : resumable(meta, file, onProgress);
  }

  /* --- udostępnione Notatnikowi ---------------------------------------- */

  function readText(id) {
    return request('files/' + enc(id) + '?alt=media').then((res) => res.text());
  }

  /* URL do pobrania pliku bezpośrednio przez przeglądarkę/system (np. przy przeciąganiu ikony
   * na pulpit prawdziwego komputera) – token w query, bo system operacyjny nie dołączy nagłówka Authorization. */
  function downloadUrlFor(id) {
    if (!hasToken()) return null;
    return API + 'files/' + enc(id) + '?alt=media&access_token=' + encodeURIComponent(state.token);
  }

  function saveText(id, text) {
    return api(UPLOAD + '/' + enc(id) + '?uploadType=media&fields=id,name,modifiedTime', {
      method: 'PATCH',
      headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
      body: new Blob([text], { type: 'text/plain' })
    }).then((r) => { if (ready()) reload(true); return r; });
  }

  /* where: patrz resolveParent (brak = bieżący folder Eksploratora). */
  function createText(name, text, where) {
    return resolveParent(where).then((id) => multipart({ name, parents: [id] }, new Blob([text], { type: 'text/plain' })))
      .then((f) => { if (ready()) reload(true); return refreshDesktop().then(() => f); });
  }

  /* ------------------------------------------------------------------ *
   * Przeciąganie plików z komputera
   * ------------------------------------------------------------------ */

  function hasFiles(dt) {
    return !!dt && Array.prototype.indexOf.call(dt.types || [], 'Files') !== -1;
  }

  /* Musi zostać wywołane synchronicznie w obsłudze `drop` (inaczej wpisy znikają). */
  function collect(dt) {
    const entries = [];
    const items = dt && dt.items ? Array.prototype.slice.call(dt.items) : [];
    items.forEach((item) => {
      if (item.kind !== 'file') return;
      const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
      if (entry) entries.push(entry);
      else { const f = item.getAsFile(); if (f) entries.push({ plain: f }); }
    });
    if (!items.length && dt && dt.files) Array.prototype.forEach.call(dt.files, (f) => entries.push({ plain: f }));
    return entries;
  }

  function readAll(reader) {
    return new Promise((resolve, reject) => {
      const all = [];
      (function next() {
        reader.readEntries((batch) => {
          if (!batch.length) resolve(all);
          else { batch.forEach((b) => all.push(b)); next(); }
        }, reject);
      })();
    });
  }

  async function flatten(entry, dirs, out) {
    if (entry.plain) { out.push({ dirs, file: entry.plain }); return; }
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      out.push({ dirs, file });
      return;
    }
    if (entry.isDirectory) {
      const sub = dirs.concat(entry.name);
      out.push({ dirs: sub, file: null });
      const kids = await readAll(entry.createReader());
      for (const kid of kids) await flatten(kid, sub, out);
    }
  }

  async function ensureDir(dirs, baseId, cache) {
    let key = '';
    let parent = baseId;
    for (const name of dirs) {
      key += '/' + name;
      if (!cache.has(key)) cache.set(key, (await createFolder(name, parent)).id);
      parent = cache.get(key);
    }
    return parent;
  }

  async function runUpload(entries, parentId) {
    const base = { id: await resolveParent(parentId) };
    const list = [];
    for (const entry of entries) await flatten(entry, [], list);
    const files = list.filter((x) => x.file);
    const cache = new Map();
    const failed = [];
    let done = 0;
    for (const item of list) {
      try {
        const parent = await ensureDir(item.dirs, base.id, cache);
        if (item.file) {
          const label = (item.dirs.concat(item.file.name)).join('/');
          setMessage('Przesyłanie ' + (done + 1) + '/' + files.length + ': ' + label);
          await uploadFile(item.file, parent, (p) => setMessage('Przesyłanie ' + (done + 1) + '/' + files.length + ': ' + label + ' ' + Math.round(p * 100) + '%'));
          done++;
        }
      } catch (err) {
        if (!hasToken()) { failed.push('Sesja wygasła – przerwano przesyłanie.'); break; }
        failed.push((item.file ? item.file.name : item.dirs.join('/')) + ': ' + err.message);
      }
    }
    setMessage(failed.length ? 'Przesłano ' + done + ' z ' + files.length + ' plików.' : 'Przesłano plików: ' + done + '.');
    if (failed.length) {
      U().message('Dysk Google', '<p>Nie wszystko udało się przesłać:</p><p class="hint">' + failed.slice(0, 5).map(U().esc).join('<br>') + (failed.length > 5 ? '<br>…' : '') + '</p>', 'ico-warning');
    }
    if (ready() && current().id === base.id) await reload();
    await refreshDesktop();
  }

  /* parentId: brak = bieżący folder Eksploratora, 'root' = pulpit, inaczej id folderu. */
  function upload(entries, parentId) {
    if (!entries || !entries.length) return Promise.resolve();
    if (!clientId()) { if (window.Desktop) window.Desktop.open('drive'); render(); return Promise.resolve(); }
    if (!hasToken()) {
      state.pending = (state.pending || []).concat([{ entries, parentId }]);
      state.note = 'Zaloguj się do Google, aby przesłać pliki.';
      if (window.Desktop) window.Desktop.open('drive');
      render();
      return Promise.resolve();
    }
    state.chain = state.chain.then(() => runUpload(entries, parentId)).catch((err) => setMessage(err.message));
    return state.chain;
  }

  /* ------------------------------------------------------------------ *
   * Widok
   * ------------------------------------------------------------------ */

  function setMessage(text) {
    state.message = text || '';
    if (ui) ui.msg.textContent = state.message;
  }

  function svg(icon) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + icon);
    s.appendChild(u);
    return s;
  }

  function span(cls, text) {
    const s = document.createElement('span');
    s.className = cls;
    if (text !== undefined) s.textContent = text;
    return s;
  }

  function note(text, buttonLabel, onClick) {
    const box = document.createElement('div');
    box.className = 'drive-note';
    const p = document.createElement('p');
    p.textContent = text;
    box.appendChild(p);
    if (buttonLabel) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'primary';
      b.textContent = buttonLabel;
      b.addEventListener('click', onClick);
      box.appendChild(b);
    }
    return box;
  }

  function sortItems() {
    const dir = state.sortDir;
    const byName = (a, b) => a.name.localeCompare(b.name, 'pl', { sensitivity: 'base', numeric: true });
    const cmp = {
      name: byName,
      type: (a, b) => typeOf(a).localeCompare(typeOf(b), 'pl') || byName(a, b),
      size: (a, b) => (Number(a.size) || 0) - (Number(b.size) || 0) || byName(a, b),
      date: (a, b) => (new Date(a.modifiedTime) - new Date(b.modifiedTime)) || byName(a, b)
    }[state.sortKey];
    state.items.sort((a, b) => {
      if (isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1;
      return dir * cmp(a, b);
    });
  }

  function itemEl(item, index) {
    const el = document.createElement('div');
    el.className = 'drive-item';
    el.setAttribute('role', 'option');
    el.dataset.index = String(index);
    el.dataset.id = item.id;
    if (isFolder(item)) el.dataset.folder = '1';
    el.title = item.name;
    if (state.clip && state.clip.mode === 'cut' && state.clip.items.some((c) => c.id === item.id)) el.classList.add('cut');
    const name = span('c-name');
    name.appendChild(svg(iconOf(item)));
    name.appendChild(span('label', item.name));
    el.appendChild(name);
    if (state.view === 'details') {
      el.appendChild(span('c-size', isFolder(item) ? '' : U().formatSize(item.size || 0)));
      el.appendChild(span('c-type', typeOf(item)));
      el.appendChild(span('c-date', U().formatDate(item.modifiedTime)));
    }
    return el;
  }

  function headEl() {
    const head = document.createElement('div');
    head.className = 'drive-head';
    [['name', 'Nazwa'], ['size', 'Rozmiar'], ['type', 'Typ'], ['date', 'Zmodyfikowano']].forEach(([key, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.sort = key;
      b.textContent = label + (state.sortKey === key ? (state.sortDir === 1 ? '  \u25B2' : '  \u25BC') : '');
      head.appendChild(b);
    });
    return head;
  }

  function render() {
    if (!ui) return;
    const pane = ui.pane;
    pane.textContent = '';
    pane.className = 'drive-pane view-' + state.view;
    const signed = hasToken();

    if (ready()) pane.dataset.folderId = current().id;
    else delete pane.dataset.folderId;
    ui.path.textContent = ready() ? pathText() : 'Dysk Google';
    ui.msg.textContent = state.message;
    if (window.Desktop && window.Desktop.setTitle) window.Desktop.setTitle('drive', ready() ? current().name : 'Dysk Google');
    if (window.Desktop && window.Desktop.setIcon) {
      const winIcon = ready() && state.trail.length > 1
        ? ((U() && U().getCustomIcon && U().getCustomIcon('d:' + current().id)) || 'ico-folder')
        : 'ico-gdrive';
      window.Desktop.setIcon('drive', winIcon, true);
    }
    updateToolbar();

    if (!clientId()) {
      pane.classList.add('empty');
      pane.appendChild(note('Dysk Google nie jest jeszcze skonfigurowany. Wpisz identyfikator klienta OAuth w pliku index.html (meta „a-drive-client-id”) – instrukcja w README.'));
      ui.count.textContent = '';
      return;
    }
    if (!signed) {
      pane.classList.add('empty');
      const text = state.note || 'Zaloguj się do Google, aby zobaczyć swoje pliki. Aplikacja ma dostęp tylko do folderu „' + ROOT_NAME + '”, który sama tworzy.';
      pane.appendChild(note(text, 'Zaloguj do Google', onSignInClick));
      ui.count.textContent = '';
      return;
    }
    if (state.loading && !state.items.length) {
      pane.classList.add('empty');
      pane.appendChild(note('Ładowanie…'));
      ui.count.textContent = '';
      return;
    }
    if (state.view === 'details') pane.appendChild(headEl());
    if (!state.items.length) {
      pane.classList.add('empty');
      pane.appendChild(note('Ten folder jest pusty. Przeciągnij tu pliki z komputera albo kliknij prawym przyciskiem.'));
    }
    state.items.forEach((item, index) => pane.appendChild(itemEl(item, index)));
    updateSelection();
  }

  function updateSelection() {
    if (!ui) return;
    Array.prototype.forEach.call(ui.pane.querySelectorAll('.drive-item'), (el) => {
      const item = state.items[Number(el.dataset.index)];
      const on = !!item && state.selected.has(item.id);
      el.classList.toggle('selected', on);
      el.setAttribute('aria-selected', String(on));
    });
    const sel = selectedItems();
    if (!ready()) ui.count.textContent = '';
    else if (!sel.length) ui.count.textContent = 'Obiektów: ' + state.items.length;
    else {
      const bytes = sel.reduce((s, i) => s + (isFolder(i) ? 0 : Number(i.size) || 0), 0);
      ui.count.textContent = 'Zaznaczono: ' + sel.length + (bytes ? ' (' + U().formatSize(bytes) + ')' : '');
    }
    updateToolbar();
  }

  function updateToolbar() {
    if (!ui) return;
    const ok = ready();
    const n = state.selected.size;
    ui.btn.up.disabled = !ok || state.trail.length < 2;
    ui.btn.cut.disabled = !ok || !n;
    ui.btn.copy.disabled = !ok || !n;
    ui.btn.paste.disabled = !ok || !state.clip;
    ui.btn.del.disabled = !ok || !n;
    ui.btn.props.disabled = !ok;
    ['large', 'small', 'list', 'details'].forEach((v) => {
      ui.btn[v].setAttribute('aria-pressed', String(state.view === v));
      ui.btn[v].disabled = !ok;
    });
  }

  function selectedItems() { return state.items.filter((i) => state.selected.has(i.id)); }

  async function reload(keepSelection) {
    if (!hasToken()) { render(); return; }
    state.loading = true;
    try {
      const cur = await ensureTrail();
      const items = await listFolder(cur.id);
      if (!current() || current().id !== cur.id) return;
      state.items = items;
      if (state.trail.length === 1) emitDesktop(items, true);
      sortItems();
      if (!keepSelection) { state.selected.clear(); state.anchor = -1; }
      else state.selected = new Set(items.filter((i) => state.selected.has(i.id)).map((i) => i.id));
    } catch (err) {
      setMessage(err.message);
    } finally {
      state.loading = false;
      render();
    }
  }

  /* Po zalogowaniu: lista folderu w Eksploratorze (jeśli otwarty), ikony pulpitu i odłożone przesyłanie. */
  function bootstrap(explorerOpen) {
    const open = explorerOpen || (window.Desktop && window.Desktop.isOpen && window.Desktop.isOpen('drive'));
    return Promise.all([open ? reload() : null, refreshDesktop()]).then(() => {
      if (state.pending && hasToken()) {
        const pending = state.pending;
        state.pending = null;
        return pending.reduce((p, job) => p.then(() => upload(job.entries, job.parentId)), Promise.resolve());
      }
      return null;
    });
  }

  function onSignInClick() {
    state.note = '';
    signIn().then(bootstrap, (err) => { state.note = err.message; render(); });
  }

  /* Wykonuje akcję po zalogowaniu (np. z menu pulpitu) – trzeba wywołać z gestu użytkownika. */
  function withSignIn(fn) {
    if (!clientId()) { if (window.Desktop) window.Desktop.open('drive'); return Promise.resolve(); }
    const go = hasToken() ? Promise.resolve() : signIn().then(bootstrap);
    return go.then(fn, (err) => {
      if (window.Desktop) window.Desktop.open('drive');
      state.note = err && err.message ? err.message : '';
      render();
    });
  }

  function navigateInto(item) {
    state.trail.push({ id: item.id, name: item.name });
    state.items = [];
    state.selected.clear();
    reload();
  }

  function goUp() {
    if (state.trail.length < 2) return;
    state.trail.pop();
    state.items = [];
    state.selected.clear();
    reload();
  }

  function openInDrive(item) {
    if (item && typeof item.webViewLink === 'string' && item.webViewLink.indexOf('https://') === 0) {
      window.open(item.webViewLink, '_blank', 'noopener,noreferrer');
    }
  }

  /* Otwiera Eksplorator w folderze z pulpitu (item = null: sam pulpit). */
  function openFolder(item) {
    return ensureRoot().then((root) => {
      const top = { id: root.id, name: 'Pulpit' };
      state.trail = item ? [top, { id: item.id, name: item.name }] : [top];
      state.items = [];
      state.selected.clear();
      const D = window.Desktop;
      return D ? D.open('drive') : true;
    }).then(() => reload());
  }

  function openItem(item) {
    if (!item) return;
    if (isFolder(item)) { navigateInto(item); return; }
    if (isText(item) && window.Notepad) { window.Notepad.openDrive(item); return; }
    if (typeof item.webViewLink === 'string' && item.webViewLink.indexOf('https://') === 0) {
      window.open(item.webViewLink, '_blank', 'noopener,noreferrer');
    }
  }

  function setView(v) {
    state.view = v;
    savePrefs();
    render();
  }

  function setSort(key) {
    if (state.sortKey === key) state.sortDir = -state.sortDir; else { state.sortKey = key; state.sortDir = 1; }
    savePrefs();
    sortItems();
    render();
  }

  function selectOnly(id) {
    state.selected = new Set([id]);
    state.anchor = state.items.findIndex((i) => i.id === id);
    updateSelection();
  }

  function selectAll() {
    state.items.forEach((i) => state.selected.add(i.id));
    updateSelection();
  }

  function invertSelection() {
    state.selected = new Set(state.items.filter((i) => !state.selected.has(i.id)).map((i) => i.id));
    updateSelection();
  }

  /* ------------------------------------------------------------------ *
   * Działania
   * ------------------------------------------------------------------ */

  function guard(promise) {
    return promise.catch((err) => {
      setMessage(err.message);
      U().message('Dysk Google', '<p>' + U().esc(err.message) + '</p>', 'ico-warning');
    });
  }

  function validName(v) {
    v = v.trim();
    if (!v) throw U().fieldError('Podaj nazwę.', 'name');
    if (/[\\/]/.test(v)) throw U().fieldError('Nazwa nie może zawierać znaków / i \\.', 'name');
    return v;
  }

  /* Odświeża Eksplorator (jeśli pokazuje ten folder) oraz ikony pulpitu. */
  function afterChange(parentId) {
    const jobs = [refreshDesktop()];
    if (ready() && current().id === parentId) jobs.push(reload(true));
    return Promise.all(jobs);
  }

  /* where: patrz resolveParent (brak = bieżący folder Eksploratora, 'root' = pulpit). */
  function newFolder(where) {
    if (!where && !ready()) return Promise.resolve();
    return U().ask({ title: 'Nowy folder', label: 'Nazwa:', value: 'Nowy folder', okLabel: 'Utwórz', icon: 'ico-folder', validate: validName }).then((name) => {
      if (!name) return null;
      return guard(resolveParent(where).then((parentId) => createFolder(name, parentId).then((f) => afterChange(parentId).then(() => {
        if (ready() && current().id === parentId) selectOnly(f.id);
      }))));
    });
  }

  function newTextFile(where) {
    if (!where && !ready()) return Promise.resolve();
    return U().ask({ title: 'Nowy dokument tekstowy', label: 'Nazwa:', value: 'Nowy dokument tekstowy.txt', okLabel: 'Utwórz', icon: 'ico-txt', validate: validName }).then((name) => {
      if (!name) return null;
      return guard(resolveParent(where).then((parentId) => multipart({ name, parents: [parentId] }, new Blob([''], { type: 'text/plain' })).then((f) => afterChange(parentId).then(() => {
        if (ready() && current().id === parentId) selectOnly(f.id);
        if (window.Notepad) window.Notepad.openDrive(f);
      }))));
    });
  }

  /* Zmiana nazwy elementu (też z pulpitu). Zwraca Promise rozwiązywane po odświeżeniu widoków. */
  function renameItem(item, name) {
    return guard(api('files/' + enc(item.id) + '?fields=id', jsonInit('PATCH', { name })).then(() => Promise.all([refreshDesktop(), ready() ? reload(true) : null])));
  }

  function startRename() {
    const items = selectedItems();
    if (items.length !== 1 || !ready()) return;
    const item = items[0];
    const el = ui.pane.querySelector('.drive-item[data-index="' + state.items.indexOf(item) + '"]');
    if (!el) return;
    const label = el.querySelector('.label');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.value = item.name;
    input.maxLength = 255;
    input.setAttribute('aria-label', 'Nowa nazwa');
    label.replaceWith(input);
    input.focus();
    const dot = isFolder(item) ? -1 : item.name.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : item.name.length);

    let finished = false;
    function finish(commit) {
      if (finished) return;
      finished = true;
      const v = input.value.trim();
      if (commit && v && v !== item.name) {
        if (/[\\/]/.test(v)) {
          render();
          U().message('Zmiana nazwy', '<p>Nazwa nie może zawierać znaków / i \\.</p>', 'ico-warning');
          return;
        }
        renameItem(item, v);
      } else {
        render();
      }
    }
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); ui.pane.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); ui.pane.focus(); }
    });
    input.addEventListener('blur', () => finish(true));
    ['click', 'dblclick', 'pointerdown', 'contextmenu'].forEach((n) => input.addEventListener(n, (e) => e.stopPropagation()));
  }

  function remove() { return removeItems(selectedItems()); }

  function removeItems(items) {
    if (!items.length || !hasToken()) return Promise.resolve();
    const esc = U().esc;
    const names = items.slice(0, 4).map((i) => '<b>' + esc(i.name) + '</b>').join(', ') + (items.length > 4 ? ' i ' + (items.length - 4) + ' inne' : '');
    return U().dialog({
      title: items.length > 1 ? 'Potwierdź usunięcie wielu plików' : 'Potwierdź usunięcie pliku',
      icon: 'ico-warning',
      html: '<p>Czy na pewno chcesz przenieść do kosza Dysku Google: ' + names + '?</p><p class="hint">Elementy można przywrócić z kosza na drive.google.com.</p>',
      buttons: [
        {
          id: 'ok',
          label: 'Tak',
          primary: true,
          busyText: 'Usuwanie…',
          action: () => Promise.all(items.map((i) => api('files/' + enc(i.id) + '?fields=id', jsonInit('PATCH', { trashed: true }))))
        },
        { id: 'cancel', label: 'Nie' }
      ]
    }).then((r) => {
      if (r && r.button === 'ok') {
        if (U() && U().setCustomIcon) items.forEach((i) => U().setCustomIcon('d:' + i.id, null));
        if (state.clip) state.clip.items = state.clip.items.filter((c) => !items.some((i) => i.id === c.id));
        if (state.clip && !state.clip.items.length) state.clip = null;
        state.selected.clear();
        return Promise.all([refreshDesktop(), ready() ? reload() : null]);
      }
      return null;
    });
  }

  function clipSet(mode) {
    const items = selectedItems();
    const cur = current();
    if (!items.length || !cur) return;
    state.clip = { mode, items: items.map((i) => ({ id: i.id, name: i.name, folder: isFolder(i), parent: cur.id })) };
    setMessage((mode === 'cut' ? 'Wycięto: ' : 'Skopiowano: ') + items.length);
    render();
  }

  /* Czy dest leży w przeciąganym folderze (albo jest nim samym). */
  function folderContains(folderId, destId) {
    if (folderId === destId) return true;
    const idx = state.trail.findIndex((t) => t.id === folderId);
    if (idx === -1) return false;
    if (state.trail.some((t, i) => i > idx && t.id === destId)) return true;
    const cur = state.trail.length ? state.trail[state.trail.length - 1] : null;
    return !!(cur && state.trail.findIndex((t) => t.id === cur.id) >= idx && state.items.some((i) => i.id === destId));
  }

  function afterMove(fromIds, toId) {
    const jobs = [refreshDesktop()];
    if (ready()) {
      const cur = current().id;
      if (cur === toId || fromIds.indexOf(cur) !== -1) jobs.push(reload(true));
    }
    return Promise.all(jobs);
  }

  /* Przenosi elementy Dysku do folderu: znikają ze starego miejsca (pulpit albo bieżący folder). */
  function moveItems(items, folderId) {
    items = (items || []).filter((i) => i && i.id && i.id !== folderId);
    if (!items.length || !folderId || !hasToken()) return Promise.resolve(false);
    if (items.some((i) => isFolder(i) && folderContains(i.id, folderId))) {
      U().message('Dysk Google', '<p>Nie można przenieść folderu do jego własnego wnętrza.</p>', 'ico-warning');
      return Promise.resolve(false);
    }
    setMessage('Przenoszenie…');
    return ensureRoot().then((root) => {
      const from = [];
      const jobs = items.map((i) => {
        const parent = (i.parents && i.parents[0]) || root.id;
        if (parent === folderId) return Promise.resolve();
        from.push(parent);
        return api('files/' + enc(i.id) + '?addParents=' + enc(folderId) + '&removeParents=' + enc(parent) + '&fields=id', jsonInit('PATCH', {}));
      });
      return Promise.all(jobs).then(() => {
        setMessage('Przeniesiono elementów: ' + items.length);
        return afterMove(from, folderId).then(() => true);
      });
    }).catch((err) => {
      setMessage(err.message || 'Nie udało się przenieść.');
      U().message('Dysk Google', '<p>' + U().esc(err.message || 'Nie udało się przenieść.') + '</p>', 'ico-warning');
      return refreshDesktop().then(() => false);
    });
  }

  /* Folder pod kursorem: ikona na pulpicie, wiersz w Eksploratorze albo otwarty folder (tło okna). */
  function dropTargetAt(x, y, excludeIds, hide) {
    (hide || []).forEach((n) => { n.style.pointerEvents = 'none'; });
    const el = document.elementFromPoint(x, y);
    (hide || []).forEach((n) => { n.style.pointerEvents = ''; });
    if (!el || !el.closest) return null;
    const skip = new Set(excludeIds || []);
    const icon = el.closest('.desktop-icon[data-folder]');
    if (icon) {
      const id = (icon.dataset.key || '').replace(/^d:/, '');
      return id && !skip.has(id) ? { id: id, el: icon } : null;
    }
    const row = el.closest('.drive-item[data-folder]');
    if (row) return row.dataset.id && !skip.has(row.dataset.id) ? { id: row.dataset.id, el: row } : null;
    if (el.closest('.drive-head') || el.closest('.drive-note') || el.closest('input')) return null;
    const pane = el.closest('#drive-pane');
    if (pane && pane.dataset.folderId && !skip.has(pane.dataset.folderId)) return { id: pane.dataset.folderId, el: pane };
    return null;
  }

  function paintDrop(target) {
    document.querySelectorAll('.desktop-icon.drop-target, .drive-item.drop-target').forEach((n) => n.classList.remove('drop-target'));
    const pane = $('#drive-pane');
    if (pane) pane.classList.remove('drop-over');
    if (!target) return;
    if (target.el && target.el.id === 'drive-pane') target.el.classList.add('drop-over');
    else if (target.el) target.el.classList.add('drop-target');
  }

  function paste() {
    const cur = current();
    const clip = state.clip;
    if (!clip || !cur || !ready()) return Promise.resolve();
    const jobs = clip.items.map((c) => {
      if (clip.mode === 'cut') {
        if (c.parent === cur.id) return Promise.resolve();
        return api('files/' + enc(c.id) + '?addParents=' + enc(cur.id) + '&removeParents=' + enc(c.parent) + '&fields=id', jsonInit('PATCH', {}));
      }
      if (c.folder) return Promise.reject(new Error('Kopiowanie folderów nie jest obsługiwane przez Dysk Google (użyj Wytnij i Wklej).'));
      const name = c.parent === cur.id ? 'Kopia ' + c.name : c.name;
      return api('files/' + enc(c.id) + '/copy?fields=id', jsonInit('POST', { name, parents: [cur.id] }));
    });
    return guard(Promise.all(jobs).then(() => {
      if (clip.mode === 'cut') state.clip = null;
      setMessage('Wklejono elementów: ' + clip.items.length);
      return Promise.all([reload(), refreshDesktop()]);
    }));
  }

  async function countChildren(id) {
    const list = await listFolder(id);
    return { files: list.filter((x) => !isFolder(x)).length, folders: list.filter(isFolder).length, bytes: list.reduce((s, x) => s + (isFolder(x) ? 0 : Number(x.size) || 0), 0) };
  }

  /* sel: elementy (z pulpitu); brak = zaznaczenie w Eksploratorze albo bieżący folder. */
  async function showProperties(items, whereText) {
    if (!items && !ready()) return;
    const U95 = U();
    const sel = items || selectedItems();
    const where = whereText || pathText();
    try {
      if (sel.length === 1) {
        const item = sel[0];
        const rows = [['Typ:', typeOf(item)], ['Lokalizacja:', where], '-'];
        if (isFolder(item)) {
          const c = await countChildren(item.id);
          rows.push(['Rozmiar:', U95.formatSize(c.bytes)], ['Zawiera:', 'plików: ' + c.files + ', folderów: ' + c.folders]);
        } else {
          rows.push(['Rozmiar:', U95.formatSize(item.size || 0) + ' (' + Number(item.size || 0).toLocaleString('pl-PL') + ' bajtów)']);
        }
        rows.push('-', ['Utworzono:', U95.formatDate(item.createdTime)], ['Zmodyfikowano:', U95.formatDate(item.modifiedTime)]);
        U95.properties({ name: item.name, icon: iconOf(item), rows, onChangeIcon: () => changeItemIcon(item) });
      } else if (sel.length > 1) {
        const types = new Set(sel.map(typeOf));
        const bytes = sel.reduce((s, i) => s + (isFolder(i) ? 0 : Number(i.size) || 0), 0);
        U95.properties({
          name: 'Wybrano ' + sel.length + ' elementów',
          icon: 'ico-file',
          rows: [['Typ:', types.size === 1 ? Array.from(types)[0] : 'Wiele typów'], ['Lokalizacja:', where], '-', ['Rozmiar:', U95.formatSize(bytes)],
            ['Zawiera:', 'plików: ' + sel.filter((i) => !isFolder(i)).length + ', folderów: ' + sel.filter(isFolder).length]]
        });
      } else {
        const cur = current();
        const meta = await api('files/' + enc(cur.id) + '?fields=id,name,createdTime,modifiedTime');
        const c = await countChildren(cur.id);
        U95.properties({
          name: cur.name,
          icon: 'ico-folder',
          rows: [['Typ:', 'Folder plików'], ['Lokalizacja:', state.trail.length > 1 ? state.trail.slice(0, -1).map((t) => t.name).join(' \\ ') : 'Dysk Google'], '-',
            ['Rozmiar:', U95.formatSize(c.bytes)], ['Zawiera:', 'plików: ' + c.files + ', folderów: ' + c.folders], '-',
            ['Utworzono:', U95.formatDate(meta.createdTime)], ['Zmodyfikowano:', U95.formatDate(meta.modifiedTime)]]
        });
      }
    } catch (err) {
      guard(Promise.reject(err));
    }
  }

  function pickFiles() {
    ui.picker.value = '';
    ui.picker.click();
  }

  /* ------------------------------------------------------------------ *
   * Menu
   * ------------------------------------------------------------------ */

  const has = () => state.selected.size > 0;
  const off = () => !ready() || true;

  function viewEntries() {
    return [['large', 'Duże &ikony'], ['small', '&Małe ikony'], ['list', '&Lista'], ['details', '&Szczegóły']].map(([v, label]) => ({
      label, type: 'radio', checked: () => state.view === v, disabled: off, run: () => setView(v)
    }));
  }

  function sortEntries() {
    return [['name', 'według &nazwy'], ['type', 'według &typu'], ['size', 'według &rozmiaru'], ['date', 'według &daty']].map(([k, label]) => ({
      label, type: 'radio', checked: () => state.sortKey === k, disabled: off, run: () => { state.sortKey = k; state.sortDir = 1; savePrefs(); sortItems(); render(); }
    }));
  }

  function menuSpec() {
    return [
      {
        label: '&Plik',
        items: [
          { label: 'Nowy &folder', disabled: off, run: () => newFolder() },
          { label: 'Nowy &dokument tekstowy', disabled: off, run: () => newTextFile() },
          '-',
          { label: '&Otwórz', disabled: () => off() || state.selected.size !== 1, run: () => openItem(selectedItems()[0]) },
          { label: 'Zmień &nazwę', shortcut: 'F2', disabled: () => off() || state.selected.size !== 1, run: startRename },
          { label: 'Zmień &ikonę…', disabled: () => off() || state.selected.size !== 1, run: () => changeItemIcon(selectedItems()[0]) },
          { label: '&Usuń', shortcut: 'Del', disabled: () => off() || !has(), run: remove },
          { label: 'Otwórz w &Dysku Google', disabled: () => off() || state.selected.size !== 1, run: () => openInDrive(selectedItems()[0]) },
          '-',
          { label: 'Wła&ściwości', shortcut: 'Alt+Enter', disabled: off, run: () => showProperties() },
          '-',
          { label: 'Prześ&lij pliki z komputera…', disabled: off, run: pickFiles },
          '-',
          { label: '&Zamknij', run: () => window.Desktop && window.Desktop.requestClose('drive') }
        ]
      },
      {
        label: '&Edycja',
        items: [
          { label: 'Wy&tnij', shortcut: 'Ctrl+X', disabled: () => off() || !has(), run: () => clipSet('cut') },
          { label: '&Kopiuj', shortcut: 'Ctrl+C', disabled: () => off() || !has(), run: () => clipSet('copy') },
          { label: '&Wklej', shortcut: 'Ctrl+V', disabled: () => off() || !state.clip, run: paste },
          '-',
          { label: 'Zaznacz &wszystko', shortcut: 'Ctrl+A', disabled: off, run: selectAll },
          { label: '&Odwróć zaznaczenie', disabled: off, run: invertSelection }
        ]
      },
      {
        label: '&Widok',
        items: viewEntries().concat(['-', { label: 'Wyżej', shortcut: 'Backspace', disabled: () => off() || state.trail.length < 2, run: goUp }, { label: '&Odśwież', shortcut: 'F5', disabled: off, run: () => reload() }])
      },
      {
        label: 'Ułó&ż ikony',
        items: sortEntries()
      },
      {
        label: 'Po&moc',
        items: [{
          label: '&Informacje o Eksploratorze',
          run: () => U().message('Dysk Google', '<p><b>Eksplorator Dysku Google</b></p><p>Pliki trafiają do folderu <b>' + ROOT_NAME + '</b> na Twoim Dysku. Przeciągnij pliki z komputera do okna albo na ikonę na pulpicie.</p>', 'ico-gdrive')
        }]
      }
    ];
  }

  function onContextMenu(e) {
    e.preventDefault();
    if (!ready()) { U().closeContextMenu(); return; }
    if (e.target.closest('input')) return;
    const el = e.target.closest('.drive-item');
    if (el) {
      const item = state.items[Number(el.dataset.index)];
      if (item && !state.selected.has(item.id)) selectOnly(item.id);
      const n = state.selected.size;
      U().contextMenu(e.clientX, e.clientY, [
        { label: 'Otwórz', bold: true, disabled: n !== 1, run: () => openItem(selectedItems()[0]) },
        { label: 'Otwórz w Dysku Google', disabled: n !== 1, run: () => openInDrive(selectedItems()[0]) },
        '-',
        { label: 'Wytnij', run: () => clipSet('cut') },
        { label: 'Kopiuj', run: () => clipSet('copy') },
        '-',
        { label: 'Usuń', run: remove },
        { label: 'Zmień nazwę', disabled: n !== 1, run: startRename },
        { label: 'Zmień ikonę…', disabled: n !== 1, run: () => changeItemIcon(selectedItems()[0]) },
        '-',
        { label: 'Właściwości', run: () => showProperties() }
      ]);
      return;
    }
    state.selected.clear();
    updateSelection();
    U().contextMenu(e.clientX, e.clientY, [
      { label: 'Widok', submenu: viewEntries() },
      { label: 'Ułóż ikony', submenu: sortEntries() },
      '-',
      { label: 'Odśwież', run: () => reload() },
      '-',
      { label: 'Wklej', disabled: !state.clip, run: paste },
      '-',
      { label: 'Nowy', submenu: [{ label: 'Folder', run: () => newFolder() }, { label: 'Dokument tekstowy', run: () => newTextFile() }] },
      '-',
      { label: 'Właściwości', run: () => showProperties() }
    ]);
  }

  /* ------------------------------------------------------------------ *
   * Zdarzenia
   * ------------------------------------------------------------------ */

  let ignoreClick = false;

  function onPaneClick(e) {
    if (ignoreClick) { ignoreClick = false; return; }
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) { setSort(sortBtn.dataset.sort); return; }
    const el = e.target.closest('.drive-item');
    if (!el) return;
    const index = Number(el.dataset.index);
    const item = state.items[index];
    if (!item) return;
    if (e.shiftKey && state.anchor >= 0) {
      const a = Math.min(state.anchor, index);
      const b = Math.max(state.anchor, index);
      if (!(e.ctrlKey || e.metaKey)) state.selected.clear();
      for (let i = a; i <= b; i++) state.selected.add(state.items[i].id);
    } else if (e.ctrlKey || e.metaKey) {
      if (state.selected.has(item.id)) state.selected.delete(item.id); else state.selected.add(item.id);
      state.anchor = index;
    } else {
      state.selected = new Set([item.id]);
      state.anchor = index;
    }
    updateSelection();
  }

  /* Zaznaczanie ramką (niebieski prostokąt) po przeciągnięciu z pustego miejsca. */
  function onPanePointerDown(e) {
    if (e.button !== 0 || !ready()) return;
    if (e.target.closest('.drive-item') || e.target.closest('.drive-head') || e.target.closest('input') || e.target.closest('.drive-note')) return;
    const pane = ui.pane;
    const rect = pane.getBoundingClientRect();
    if (e.clientX - rect.left >= pane.clientWidth + pane.clientLeft || e.clientY - rect.top >= pane.clientHeight + pane.clientTop) return;   // pasek przewijania
    pane.focus({ preventScroll: true });
    const additive = e.ctrlKey || e.metaKey;
    const base = additive ? new Set(state.selected) : new Set();
    const sx = e.clientX - rect.left - pane.clientLeft + pane.scrollLeft;
    const sy = e.clientY - rect.top - pane.clientTop + pane.scrollTop;
    const pointer = e.pointerId;
    let box = null;

    function move(ev) {
      if (ev.pointerId !== pointer) return;
      const x = ev.clientX - rect.left - pane.clientLeft + pane.scrollLeft;
      const y = ev.clientY - rect.top - pane.clientTop + pane.scrollTop;
      if (!box) {
        if (Math.abs(x - sx) < 3 && Math.abs(y - sy) < 3) return;
        box = document.createElement('div');
        box.className = 'marquee';
        pane.appendChild(box);
      }
      const l = Math.min(sx, x);
      const t = Math.min(sy, y);
      const w = Math.abs(x - sx);
      const h = Math.abs(y - sy);
      box.style.left = l + 'px';
      box.style.top = t + 'px';
      box.style.width = w + 'px';
      box.style.height = h + 'px';
      const next = new Set(base);
      Array.prototype.forEach.call(pane.querySelectorAll('.drive-item'), (el) => {
        const il = el.offsetLeft;
        const it = el.offsetTop;
        if (il < l + w && il + el.offsetWidth > l && it < t + h && it + el.offsetHeight > t) {
          const item = state.items[Number(el.dataset.index)];
          if (item) next.add(item.id);
        }
      });
      state.selected = next;
      updateSelection();
    }

    function end(ev) {
      if (ev.pointerId !== pointer) return;
      pane.removeEventListener('pointermove', move);
      pane.removeEventListener('pointerup', end);
      pane.removeEventListener('pointercancel', end);
      try { pane.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
      if (box) box.remove();
      else if (!additive) { state.selected.clear(); updateSelection(); }
    }

    try { pane.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
    pane.addEventListener('pointermove', move);
    pane.addEventListener('pointerup', end);
    pane.addEventListener('pointercancel', end);
    e.preventDefault();
  }

  /* Przeciągnięcie zaznaczenia na folder przenosi tam pliki (znikają z bieżącego miejsca). */
  function onItemPointerDown(e) {
    if (e.button !== 0 || !ready() || window.matchMedia('(pointer: coarse)').matches) return;
    const el = e.target.closest('.drive-item');
    if (!el || e.target.closest('input')) return;
    const index = Number(el.dataset.index);
    const item = state.items[index];
    if (!item || e.shiftKey || e.ctrlKey || e.metaKey) return;
    if (!state.selected.has(item.id)) {
      state.selected = new Set([item.id]);
      state.anchor = index;
      updateSelection();
    }
    const movingIds = Array.from(state.selected);
    const startX = e.clientX;
    const startY = e.clientY;
    const pointer = e.pointerId;
    let dragging = false;

    function nodes() {
      return Array.prototype.filter.call(ui.pane.querySelectorAll('.drive-item'), (n) => movingIds.indexOf(n.dataset.id) !== -1);
    }

    function move(ev) {
      if (ev.pointerId !== pointer) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        dragging = true;
        document.body.classList.add('dragging');
        nodes().forEach((n) => n.classList.add('moving'));
        try { ui.pane.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
      }
      nodes().forEach((n) => { n.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; });
      const items = state.items.filter((i) => movingIds.indexOf(i.id) !== -1);
      const target = dropTargetAt(ev.clientX, ev.clientY, movingIds, nodes());
      paintDrop(target && items.some((i) => !i.parents || i.parents[0] !== target.id) ? target : null);
    }

    function end(ev) {
      if (ev.pointerId !== pointer) return;
      ui.pane.removeEventListener('pointermove', move);
      ui.pane.removeEventListener('pointerup', end);
      ui.pane.removeEventListener('pointercancel', end);
      try { ui.pane.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
      const dragged = nodes();
      dragged.forEach((n) => { n.classList.remove('moving'); n.style.transform = ''; });
      document.body.classList.remove('dragging');
      const items = state.items.filter((i) => movingIds.indexOf(i.id) !== -1);
      const target = dragging ? dropTargetAt(ev.clientX, ev.clientY, movingIds, dragged) : null;
      paintDrop(null);
      if (!target || !items.some((i) => !i.parents || i.parents[0] !== target.id)) return;
      ignoreClick = true;
      dragged.forEach((n) => { n.style.visibility = 'hidden'; });
      moveItems(items, target.id).then(() => {
        dragged.forEach((n) => { if (n.isConnected) n.style.visibility = ''; });
      });
    }

    ui.pane.addEventListener('pointermove', move);
    ui.pane.addEventListener('pointerup', end);
    ui.pane.addEventListener('pointercancel', end);
  }

  function moveSelection(delta, extend) {
    if (!state.items.length) return;
    let i = state.anchor >= 0 ? state.anchor + delta : (delta > 0 ? 0 : state.items.length - 1);
    i = Math.max(0, Math.min(state.items.length - 1, i));
    if (extend && state.anchor >= 0) state.selected.add(state.items[i].id);
    else state.selected = new Set([state.items[i].id]);
    state.anchor = i;
    updateSelection();
    const el = ui.pane.querySelector('.drive-item[data-index="' + i + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function onPaneKey(e) {
    if (!ready() || e.target.matches('input')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Delete') { e.preventDefault(); remove(); }
    else if (e.key === 'F2') { e.preventDefault(); startRename(); }
    else if (e.key === 'F5') { e.preventDefault(); reload(); }
    else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); showProperties(); }
    else if (e.key === 'Enter') { const s = selectedItems(); if (s.length === 1) { e.preventDefault(); openItem(s[0]); } }
    else if (e.key === 'Backspace') { e.preventDefault(); goUp(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); moveSelection(-1, e.shiftKey); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); moveSelection(1, e.shiftKey); }
    else if (ctrl && k === 'a') { e.preventDefault(); selectAll(); }
    else if (ctrl && k === 'x') { e.preventDefault(); clipSet('cut'); }
    else if (ctrl && k === 'c') { e.preventDefault(); clipSet('copy'); }
    else if (ctrl && k === 'v') { e.preventDefault(); paste(); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = ui.pane.getBoundingClientRect();
      onContextMenu({ target: ui.pane, preventDefault() {}, clientX: r.left + 24, clientY: r.top + 24 });
    }
  }

  function wireDropTarget(target, onDrop, overClass) {
    let depth = 0;
    target.addEventListener('dragenter', (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth++;
      target.classList.add(overClass);
    });
    target.addEventListener('dragover', (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    target.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) target.classList.remove(overClass);
    });
    target.addEventListener('drop', (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      target.classList.remove(overClass);
      onDrop(collect(e.dataTransfer));
    });
  }

  function init() {
    const win = $('#win-drive');
    if (!win || !window.UI95) return;
    loadPrefs();
    const btn = (name) => $('[data-drive="' + name + '"]', win);
    ui = {
      win,
      pane: $('#drive-pane'),
      path: $('#drive-path'),
      count: $('#drive-count'),
      msg: $('#drive-msg'),
      picker: $('#drive-picker'),
      btn: {
        up: btn('up'), cut: btn('cut'), copy: btn('copy'), paste: btn('paste'), del: btn('delete'), props: btn('props'),
        large: btn('large'), small: btn('small'), list: btn('list'), details: btn('details')
      }
    };

    U().menubar($('#drive-menubar'), menuSpec());

    ui.btn.up.addEventListener('click', goUp);
    ui.btn.cut.addEventListener('click', () => clipSet('cut'));
    ui.btn.copy.addEventListener('click', () => clipSet('copy'));
    ui.btn.paste.addEventListener('click', paste);
    ui.btn.del.addEventListener('click', remove);
    ui.btn.props.addEventListener('click', () => showProperties());
    ['large', 'small', 'list', 'details'].forEach((v) => ui.btn[v].addEventListener('click', () => setView(v)));
    ui.picker.addEventListener('change', () => {
      const files = Array.prototype.map.call(ui.picker.files || [], (f) => ({ plain: f }));
      upload(files);
    });

    ui.pane.addEventListener('click', onPaneClick);
    ui.pane.addEventListener('pointerdown', onPanePointerDown);
    ui.pane.addEventListener('pointerdown', onItemPointerDown);
    ui.pane.addEventListener('dblclick', (e) => {
      const el = e.target.closest('.drive-item');
      if (el && !e.target.closest('input')) openItem(state.items[Number(el.dataset.index)]);
    });
    ui.pane.addEventListener('contextmenu', onContextMenu);
    ui.pane.addEventListener('keydown', onPaneKey);

    // Upuszczenie plików w oknie Eksploratora (na pulpicie obsługuje to icons.js).
    wireDropTarget(ui.pane, (entries) => upload(entries), 'drop-over');

    // Upuszczony obok celu plik nie może otworzyć się w karcie i wyrzucić pulpitu.
    ['dragover', 'drop'].forEach((name) => {
      document.addEventListener(name, (e) => { if (hasFiles(e.dataTransfer)) e.preventDefault(); });
    });

    window.addEventListener('desktop-app-open', (e) => {
      if (!e.detail || e.detail.kind !== 'drive') return;
      render();
      if (hasToken()) bootstrap(true);
    });
    window.addEventListener('icon-custom-change', () => {
      if (ready()) render();
    });

    render();
    if (loadToken()) {
      const cached = loadRootCache();
      if (cached) state.rootItems = cached;
      refreshDesktop();
    }
  }

  window.Drive = {
    collect,
    upload,
    signOut,
    refresh: () => Promise.all([ready() ? reload(true) : null, refreshDesktop()]),
    isConfigured: () => !!clientId(),
    isSignedIn: hasToken,
    isLoaded: () => state.desktopLoaded,
    ensureSignedIn,
    readText,
    saveText,
    createText,
    downloadUrlFor,
    hasFiles,
    withSignIn,
    signInDesktop: () => withSignIn(() => null),
    openFolder,
    openItem: (item) => (isFolder(item) ? openFolder(item) : openItem(item)),
    openInDrive,
    moveItems,
    dropTargetAt,
    paintDrop,
    newFolder,
    newTextFile,
    renameItem,
    removeItems,
    showProperties,
    validName,
    isFolder,
    defaultIconOf,
    iconOf,
    isText,
    items: () => state.rootItems.slice()
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
