/* Garage S3-compatible storage for desktop files. */
(function () {
  'use strict';

  const ACCESS_KEY = 'GK8f464d58208536f22a25ecd2';
  const PREFIX = 'pulpit/';
  const TRASH_PREFIX = 'kosz/';
  const LIMIT = 20 * 1024 * 1024 * 1024;
  const SECRET_KEY_KEY = 'a.garage.secret';
  const DEVICE_SECRET_KEY = 'a.garage.secret.device';
  const DEVICE_KEY_DB = 'a.garage.device-key';
  const DEVICE_KEY_STORE = 'keys';
  const DEVICE_KEY_NAME = 'garage';
  const TRASH_KEY = 'a.garage.trash';
  const RECYCLE_DAYS_KEY = 'a.recycle.days';

  const state = { secret: null, usage: 0, usageLoaded: false, items: [], trail: [], current: PREFIX };
  let activationPromise = null;
  async function garageFunction(payload) {
    const client = window.AAuth && window.AAuth.supabaseClient && window.AAuth.supabaseClient();
    if (!client) throw new Error('Zaloguj się do Supabase, aby używać Garage.');
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    const accessToken = sessionData && sessionData.session && sessionData.session.access_token;
    if (sessionError || !accessToken) throw new Error('Sesja Supabase wygasła. Zaloguj się ponownie.');
    const { data, error } = await client.functions.invoke('garage-proxy', {
      body: payload,
      headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (error) {
      let message = error.message || 'Nie udało się połączyć z proxy Garage.';
      const status = error.context && error.context.status;
      try {
        const detail = await error.context.json();
        if (detail && detail.error) message = detail.reason ? detail.error + ' (' + detail.reason + ')' : detail.error;
      } catch (e) { /* szczegóły nie są dostępne */ }
      throw new Error((status ? 'Garage proxy (' + status + '): ' : '') + message);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }

  function openDeviceKeyDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DEVICE_KEY_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DEVICE_KEY_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Nie można otworzyć lokalnego magazynu Garage.'));
    });
  }

  async function getDeviceKey() {
    const db = await openDeviceKeyDb();
    const existing = await new Promise((resolve, reject) => {
      const request = db.transaction(DEVICE_KEY_STORE, 'readonly').objectStore(DEVICE_KEY_STORE).get(DEVICE_KEY_NAME);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    if (existing) { db.close(); return existing; }

    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(DEVICE_KEY_STORE, 'readwrite');
      transaction.objectStore(DEVICE_KEY_STORE).put(key, DEVICE_KEY_NAME);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Nie można zapisać lokalnego klucza Garage.'));
    });
    db.close();
    return key;
  }

  function fromBase64(value) {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  }

  async function rememberedSecret() {
    const raw = localStorage.getItem(DEVICE_SECRET_KEY);
    if (!raw) return null;
    const envelope = JSON.parse(raw);
    const key = await getDeviceKey();
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) }, key, fromBase64(envelope.ciphertext));
    return new TextDecoder().decode(data);
  }

  async function request(method, keyName, body, extraHeaders) {
    if (!state.secret) throw new Error('Garage nie jest odblokowany. Zaloguj się do Supabase.');
    const contentType = extraHeaders && (extraHeaders['Content-Type'] || extraHeaders['content-type']);
    const signed = await garageFunction({ action: 'presign', method, key: keyName, contentType });
    let response;
    try {
      response = await fetch(signed.url, { method, headers: signed.headers || {}, body: body == null ? undefined : body });
    } catch (error) {
      if (error instanceof TypeError) throw new Error('Przeglądarka nie może połączyć się z Garage (sprawdź CORS na bucketcie moj-bucket).');
      throw error;
    }
    if (!response.ok) throw new Error('Garage zwróciło błąd ' + response.status + ': ' + (await response.text().catch(() => '')));
    return response;
  }

  function xmlText(xml, tag) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return Array.from(doc.getElementsByTagName(tag)).map((n) => n.textContent);
  }

  async function list(prefix) {
    if (!state.secret) throw new Error('Garage nie jest odblokowany.');
    const result = await garageFunction({ action: 'list', prefix: prefix || PREFIX });
    return result.items || [];
  }

  async function usagePrefix(prefix) {
    const result = await garageFunction({ action: 'usage', prefix });
    return Number(result.total || 0);
  }

  async function usage() {
    const totals = await Promise.all([usagePrefix(PREFIX), usagePrefix(TRASH_PREFIX)]);
    state.usage = totals[0] + totals[1];
    state.usageLoaded = true;
    return state.usage;
  }

  function inPrefix(prefix) { return (prefix || PREFIX).replace(/^\/+/, '') || PREFIX; }

  async function createFolder(name, parent) {
    const parentKey = inPrefix(parent);
    const key = parentKey + name.replace(/\/+$/, '') + '/';
    await request('PUT', key, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
    await refreshDesktop(parentKey);
    return { id: key, name, mimeType: 'folder', isFolder: true, size: 0, modifiedTime: new Date().toISOString() };
  }

  async function uploadFile(file, parent, onProgress) {
    await usage();
    if (state.usage + file.size > LIMIT) throw new Error('Limit Garage wynosi 20 GB.');
    const key = inPrefix(parent) + file.name;
    const contentType = file.type || 'application/octet-stream';
    const signed = await garageFunction({ action: 'presign', method: 'PUT', key, contentType });
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', signed.url);
      Object.entries(signed.headers || {}).forEach(([name, value]) => xhr.setRequestHeader(name, value));
      xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress && onProgress(event.loaded / event.total); };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Przesyłanie odrzucone (' + xhr.status + ').'));
      xhr.onerror = () => reject(new Error('Błąd sieci podczas przesyłania.'));
      xhr.send(file);
    });
    await refreshDesktop(inPrefix(parent));
    return { id: key, name: file.name, mimeType: file.type || 'file', size: file.size, modifiedTime: new Date().toISOString(), isFolder: false };
  }

  async function readText(id) {
    const response = await request('GET', id);
    return response.text();
  }

  async function readBlob(id) {
    const response = await request('GET', id);
    return response.blob();
  }

  async function saveText(id, text) {
    await request('PUT', id, new Blob([text], { type: 'text/plain' }), { 'Content-Type': 'text/plain; charset=UTF-8' });
    await refreshDesktop(PREFIX);
  }

  async function createText(name, text, parent) {
    const key = inPrefix(parent) + name;
    await request('PUT', key, new Blob([text], { type: 'text/plain' }), { 'Content-Type': 'text/plain; charset=UTF-8' });
    await refreshDesktop(inPrefix(parent));
    return { id: key, name, mimeType: 'text/plain', size: text.length, modifiedTime: new Date().toISOString(), isFolder: false };
  }

  function loadTrash() {
    try {
      const saved = JSON.parse(localStorage.getItem(TRASH_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch (error) {
      return [];
    }
  }

  function saveTrash(items) {
    localStorage.setItem(TRASH_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('garage-trash-change', { detail: { items } }));
  }

  function recycleDays() {
    const raw = localStorage.getItem(RECYCLE_DAYS_KEY);
    if (raw === null) return 30;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 && value <= 365 ? value : 30;
  }

  function setRecycleDays(days) {
    const value = Math.max(0, Math.min(365, Math.round(Number(days) || 0)));
    localStorage.setItem(RECYCLE_DAYS_KEY, String(value));
    return value;
  }

  async function moveObject(source, target) {
    const response = await request('GET', source);
    const blob = await response.blob();
    await request('PUT', target, blob, { 'Content-Type': blob.type || 'application/octet-stream' });
    await request('DELETE', source);
    return blob.size;
  }

  async function copyObject(source, target) {
    const response = await request('GET', source);
    const blob = await response.blob();
    await request('PUT', target, blob, { 'Content-Type': blob.type || 'application/octet-stream' });
    return blob.size;
  }

  async function collectItemParts(item) {
    if (!item.isFolder) return [item];
    const parts = [item];
    const children = await list(item.id);
    for (const child of children) parts.push(...await collectItemParts(child));
    return parts;
  }

  async function removeItem(item) {
    const stamp = Date.now().toString(36);
    const root = TRASH_PREFIX + stamp + '/' + item.name.replace(/\//g, '_') + (item.isFolder ? '/' : '');
    const parts = await collectItemParts(item);
    const moved = [];
    let size = 0;
    for (const part of parts) {
      const target = part.id === item.id ? root : root + part.id.slice(item.id.length);
      if (part.isFolder) {
        await request('PUT', target, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
        await request('DELETE', part.id);
      } else {
        size += await moveObject(part.id, target);
      }
      moved.push({ id: target, originalId: part.id, isFolder: part.isFolder });
    }
    const record = {
      id: stamp,
      name: item.name,
      originalId: item.id,
      isFolder: item.isFolder,
      mimeType: item.mimeType,
      size,
      deletedAt: new Date().toISOString(),
      parts: moved
    };
    saveTrash(loadTrash().concat(record));
    await Promise.all([refreshDesktop(PREFIX), usage()]);
  }

  async function restoreTrashItem(record) {
    const parts = record.parts.slice().sort((a, b) => Number(b.isFolder) - Number(a.isFolder));
    for (const part of parts) {
      if (part.isFolder) await request('PUT', part.originalId, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
      else await moveObject(part.id, part.originalId);
    }
    for (const part of parts.filter((entry) => entry.isFolder)) await request('DELETE', part.id);
    saveTrash(loadTrash().filter((entry) => entry.id !== record.id));
    await Promise.all([refreshDesktop(PREFIX), usage()]);
  }

  async function purgeTrashItem(record) {
    await Promise.all(record.parts.map((part) => request('DELETE', part.id)));
    saveTrash(loadTrash().filter((entry) => entry.id !== record.id));
    await usage();
  }

  async function emptyTrash() {
    const records = loadTrash();
    for (const record of records) await purgeTrashItem(record);
    saveTrash([]);
  }

  async function cleanExpiredTrash() {
    const days = recycleDays();
    if (!days) return [];
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const expired = loadTrash().filter((item) => Date.parse(item.deletedAt) < cutoff);
    for (const record of expired) await purgeTrashItem(record);
    return expired;
  }

  async function copyItem(item, parent) {
    if (!item || !item.id) return false;
    const base = parent ? parent.replace(/\/$/, '') + '/' : PREFIX;
    const stamp = Date.now().toString(36);
    const targetName = item.name.replace(/\//g, '_') + ' - kopia';
    const target = item.isFolder ? base + targetName + '/' : base + targetName;
    if (item.isFolder) {
      await request('PUT', target, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
      const children = await collectItemParts(item);
      for (const child of children) {
        if (child === item || child.isFolder) continue;
        const relative = child.id.slice(item.id.length);
        await copyObject(child.id, target + relative);
      }
    } else {
      await copyObject(item.id, target);
    }
    await refreshDesktop(PREFIX);
    return true;
  }

  async function moveItem(item, parent) {
    if (!item || !item.id) return false;
    const base = parent ? parent.replace(/\/$/, '') + '/' : PREFIX;
    const target = item.isFolder ? base + item.name.replace(/\//g, '_') + '/' : base + item.name.replace(/\//g, '_');
    if (item.isFolder) {
      await request('PUT', target, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
      const children = await collectItemParts(item);
      for (const child of children) {
        if (child === item || child.isFolder) continue;
        const relative = child.id.slice(item.id.length);
        await moveObject(child.id, target + relative);
      }
      await request('DELETE', item.id);
    } else {
      await moveObject(item.id, target);
    }
    await refreshDesktop(PREFIX);
    return true;
  }

  async function renameItem(item, name) {
    // Klucz folderu kończy się na '/', więc rodzica liczymy bez niego.
    const parent = item.id.replace(/\/$/, '').replace(/[^/]*$/, '');
    const safeName = name.replace(/\//g, '_');
    const target = parent + safeName + (item.isFolder ? '/' : '');
    if (target === item.id) return;
    if (item.isFolder) {
      await request('PUT', target, new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
      const parts = await collectItemParts(item);
      for (const part of parts) {
        if (part === item || part.isFolder) continue;
        await moveObject(part.id, target + part.id.slice(item.id.length));
      }
      // Puste podfoldery są znacznikami – trzeba je odtworzyć pod nową nazwą i usunąć stare.
      for (const part of parts) {
        if (part === item || !part.isFolder) continue;
        await request('PUT', target + part.id.slice(item.id.length), new Uint8Array(), { 'Content-Type': 'application/octet-stream' });
      }
      for (const part of parts.filter((p) => p.isFolder).reverse()) await request('DELETE', part.id);
    } else {
      await moveObject(item.id, target);
    }
    await refreshDesktop(parent);
  }

  /* Odświeża pulpit dla bieżącego folderu. Argument zachowany dla zgodności wywołań, nie jest używany. */
  async function refreshDesktop() {
    const folder = state.current;
    const items = await list(folder);
    if (folder !== state.current) return;
    state.items = items;
    window.dispatchEvent(new CustomEvent('garage-desktop', { detail: { items, folder, signedIn: !!state.secret, configured: true, loaded: true } }));
    if (window.DesktopIcons && window.DesktopIcons.ready) await window.DesktopIcons.ready();
  }

  function currentFolder() { return state.current; }

  function canGoUp() { return state.trail.length > 0; }

  /* Wejście do folderu Garage (dwuklik) zamiast otwierania Dysku Google. */
  async function openFolder(item) {
    if (!item || !item.isFolder || !item.id) return false;
    state.trail.push({ id: item.id, name: item.name });
    state.current = item.id;
    await refreshDesktop();
    return true;
  }

  async function goUp() {
    if (!state.trail.length) return false;
    state.trail.pop();
    state.current = state.trail.length ? state.trail[state.trail.length - 1].id : PREFIX;
    await refreshDesktop();
    return true;
  }

  async function unlock(password) {
    const remote = await garageFunction({ action: 'credentials' });
    if (remote.configured) {
      state.secret = true;
      localStorage.removeItem(SECRET_KEY_KEY);
      localStorage.removeItem(DEVICE_SECRET_KEY);
      indexedDB.deleteDatabase(DEVICE_KEY_DB);
      await Promise.all([refreshDesktop(PREFIX), cleanExpiredTrash()]);
      return true;
    }

    let secret = null;
    try {
      secret = await rememberedSecret();
    } catch (error) {
      console.warn('Nie udało się odczytać lokalnego sejfu Garage; próbuję starszego szyfrowania.', error.message);
    }

    const raw = localStorage.getItem(SECRET_KEY_KEY);
    if (!secret && raw && password) {
      if (!window.AAuth || !window.AAuth.vaultDecrypt) throw new Error('Moduł szyfrowania nie jest gotowy.');
      const envelope = JSON.parse(raw);
      const value = await window.AAuth.vaultDecrypt(envelope, password, 'garage-secret');
      secret = value && (value.secretAccessKey || value.secret);
    }
    if (!secret) return false;

    await garageFunction({ action: 'save-credentials', accessKeyId: ACCESS_KEY, secretAccessKey: secret });
    state.secret = true;
    localStorage.removeItem(SECRET_KEY_KEY);
    localStorage.removeItem(DEVICE_SECRET_KEY);
    indexedDB.deleteDatabase(DEVICE_KEY_DB);
    await Promise.all([refreshDesktop(PREFIX), cleanExpiredTrash()]);
    return true;
  }

  function unlockGarageOrConfigure() {
    if (!window.UI95 || !window.UI95.dialog) throw new Error('Okno Garage nie jest dostępne.');
    return window.UI95.dialog({
      title: 'Odblokuj Garage',
      icon: 'ico-lock',
      html: '<p>Klucz Garage jest zaszyfrowany poprzednim hasłem Garage. Wpisz je tutaj; hasło Supabase nie odszyfrowuje klucza Garage.</p>' +
        '<label for="garage-old-password">Poprzednie hasło Garage:</label>' +
        '<input type="password" id="garage-old-password" name="password" autocomplete="current-password">',
      buttons: [
        {
          id: 'unlock', label: 'Odblokuj', primary: true,
          action: function (form) {
            const password = form.elements.password.value;
            if (!password) throw new Error('Wpisz poprzednie hasło Garage.');
            return unlock(password);
          }
        },
        { id: 'configure', label: 'Skonfiguruj ponownie', action: function () { return true; } },
        { id: 'cancel', label: 'Anuluj' }
      ]
    }).then((result) => {
      if (!result) return false;
      if (result.button === 'configure') return configure();
      return !!result.value;
    });
  }

  async function configure() {
    const secret = window.prompt('Wklej Secret Access Key dla bucketu moj-bucket');
    if (!secret) return false;
    await garageFunction({ action: 'save-credentials', accessKeyId: ACCESS_KEY, secretAccessKey: secret });
    state.secret = true;
    localStorage.removeItem(SECRET_KEY_KEY);
    localStorage.removeItem(DEVICE_SECRET_KEY);
    indexedDB.deleteDatabase(DEVICE_KEY_DB);
    await refreshDesktop(PREFIX);
    return true;
  }

  function activate(supabasePassword) {
    if (state.secret) return Promise.resolve(true);
    if (activationPromise) return activationPromise;
    activationPromise = (async function () {
      try {
        if (await unlock(supabasePassword)) return true;
        if (localStorage.getItem(SECRET_KEY_KEY)) return await unlockGarageOrConfigure();
        return await configure();
      } catch (error) {
        if (error && error.message === 'Nieprawidłowe hasło lub uszkodzony plik zaszyfrowany.') {
          try { return await unlockGarageOrConfigure(); }
          catch (unlockError) { error = unlockError; }
        }
        console.warn(error.message);
        const message = error && error.message === 'Failed to fetch'
          ? 'Nie udało się połączyć z Garage przez Supabase.'
          : (error && error.message || 'Nieznany błąd Garage.');
        if (window.UI95 && window.UI95.message) {
          window.UI95.message('Garage', '<p>' + window.UI95.esc(message) + '</p>', 'ico-warning');
        }
        return false;
      }
    })().finally(function () { activationPromise = null; });
    return activationPromise;
  }

  window.Garage = {
    activate,
    isConfigured: () => !!localStorage.getItem(SECRET_KEY_KEY) || !!localStorage.getItem(DEVICE_SECRET_KEY),
    isUnlocked: () => !!state.secret,
    configure,
    unlock,
    refreshDesktop,
    usage,
    limit: LIMIT,
    list,
    createFolder,
    uploadFile,
    readText,
    readBlob,
    saveText,
    createText,
    copyItem,
    moveItem,
    removeItem,
    renameItem,
    currentFolder,
    canGoUp,
    openFolder,
    goUp,
    trashItems: loadTrash,
    trashDays: recycleDays,
    setTrashDays: setRecycleDays,
    restoreTrashItem,
    purgeTrashItem,
    emptyTrash,
    isFolder: (item) => !!item.isFolder,
    items: () => state.items.slice()
  };

})();