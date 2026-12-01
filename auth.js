/* Minimalny dostawca sesji dla powloki A. */
(function () {
  'use strict';

  var REMEMBER_KEY = 'btc95.supabase.remember';
  var LOCK_KEY = 'a.lock';
  var FORMAT = 'btc95-vault';
  var encoder = new TextEncoder();
  var decoder = new TextDecoder();
  var memory = new Map();
  var state = { client: null, user: null, password: null };

  function remembered() {
    try { return localStorage.getItem(REMEMBER_KEY) === '1'; } catch (error) { return false; }
  }

  var storage = {
    getItem: function (key) {
      try { return sessionStorage.getItem(key) || (remembered() ? localStorage.getItem(key) : null); }
      catch (error) { return memory.get(key) || null; }
    },
    setItem: function (key, value) {
      try {
        var keep = remembered() ? localStorage : sessionStorage;
        var drop = remembered() ? sessionStorage : localStorage;
        keep.setItem(key, value);
        drop.removeItem(key);
      } catch (error) { memory.set(key, value); }
    },
    removeItem: function (key) {
      try { sessionStorage.removeItem(key); localStorage.removeItem(key); } catch (error) { /* storage unavailable */ }
      memory.delete(key);
    }
  };

  function client() {
    if (state.client) return state.client;
    var config = window.A_SUPABASE;
    if (!config || !window.supabase) throw new Error('Konfiguracja Supabase nie jest dostępna.');
    state.client = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { storage: storage, storageKey: 'btc95.supabase.auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    state.client.auth.onAuthStateChange(function (_event, session) {
      state.user = session && session.user || null;
      if (!session) state.password = null;
    });
    return state.client;
  }

  function lockState() {
    try { return JSON.parse(localStorage.getItem(LOCK_KEY) || '{}') || {}; } catch (error) { return {}; }
  }

  function lockWait() { return Math.max(0, Math.ceil(((lockState().until || 0) - Date.now()) / 1000)); }

  function recordFail() {
    var value = lockState();
    value.fails = (value.fails || 0) + 1;
    if (value.fails >= 10) {
      value.level = (value.level || 0) + 1;
      value.until = Date.now() + Math.min(30 * Math.pow(2, value.level - 1), 900) * 1000;
      value.fails = 0;
    }
    try { localStorage.setItem(LOCK_KEY, JSON.stringify(value)); } catch (error) { /* storage unavailable */ }
  }

  function b64decode(value) {
    var binary = atob(String(value).replace(/\s+/g, ''));
    return Uint8Array.from(binary, function (char) { return char.charCodeAt(0); });
  }

  function vaultDecrypt(envelope, password, kind) {
    if (!window.crypto || !window.crypto.subtle) return Promise.reject(new Error('WebCrypto wymaga HTTPS.'));
    if (!envelope || envelope.format !== FORMAT || (kind && envelope.kind !== kind)) {
      return Promise.reject(new Error('Nieprawidłowy plik zaszyfrowany.'));
    }
    return crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          { name: 'PBKDF2', hash: 'SHA-256', salt: b64decode(envelope.kdf.salt), iterations: envelope.kdf.iterations },
          base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      })
      .then(function (key) {
        return crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: b64decode(envelope.cipher.iv), additionalData: encoder.encode(FORMAT + ':v1:' + envelope.kind) },
          key, b64decode(envelope.ciphertext));
      })
      .then(function (value) { return JSON.parse(decoder.decode(value)); })
      .catch(function () { throw new Error('Nieprawidłowe hasło lub uszkodzony plik zaszyfrowany.'); });
  }

  function login(email, password, rememberSession) {
    var wait = lockWait();
    if (wait > 0) return Promise.reject(new Error('Zbyt wiele prób. Odczekaj ' + wait + ' s.'));
    try { localStorage.setItem(REMEMBER_KEY, rememberSession ? '1' : '0'); } catch (error) { /* storage unavailable */ }
    return client().auth.signInWithPassword({ email: email, password: password }).then(function (result) {
      if (result.error) throw result.error;
      try { localStorage.removeItem(LOCK_KEY); } catch (error) { /* storage unavailable */ }
      state.user = result.data.user;
      state.password = password;
      return result.data;
    }).catch(function (error) {
      recordFail();
      throw error;
    });
  }

  function lock() {
    return (state.client ? state.client.auth.signOut() : Promise.resolve()).then(function () {
      state.user = null;
      state.password = null;
      try { localStorage.removeItem(REMEMBER_KEY); } catch (error) { /* storage unavailable */ }
    });
  }

  var ready = Promise.resolve().then(function () {
    return client().auth.getSession();
  }).then(function (result) {
    state.user = result.data && result.data.session && result.data.session.user || null;
  }, function () { state.user = null; });

  window.AAuth = {
    ready: ready,
    isEncrypted: function () { return true; },
    isUnlocked: function () { return !!state.user; },
    isRemembered: remembered,
    password: function () { return state.password; },
    supabaseClient: function () { return client(); },
    vaultDecrypt: vaultDecrypt,
    login: login,
    lock: lock,
    refresh: function () {},
    dialog: function (options) { return window.UI95 ? window.UI95.dialog(options) : Promise.resolve(null); }
  };
})();
