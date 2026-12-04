/* Pulpit Windows 95: okna aplikacji, pasek zadań, menu Start, ekran logowania i SSO.
 *
 * - Okna aplikacji B, S i I są ładowane w ramkach iframe.
 * - Przeciąganie za pasek tytułu (gdy okno nie jest zmaksymalizowane), z-order, minimalizacja.
 * - Jedno logowanie: hasło do portfela BTC odblokowuje pulpit, a dane (e-mail + to samo hasło)
 *   są przekazywane do ramek przez postMessage (tylko do ramki, którą sami utworzyliśmy,
 *   z kontrolą źródła i originu; nic nie trafia do storage). Wylogowanie z dowolnej aplikacji
 *   wylogowuje wszystkie, a bezczynność (15 min) liczona jest na poziomie pulpitu.
 */
(function () {
  'use strict';

  var IDLE_MS = 15 * 60 * 1000;
  var USER_KEY = 'a.user';
  var WIN_POS_KEY = 'a.win.pos';
  var DEFAULT_W = 900;
  var DEFAULT_H = 600;
  var CHILD_KEY_RE = /^(spyridon|invest)\.auth/;
  var MOBILE_MQ = '(max-width: 720px)';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function auth() { return window.AAuth || null; }

  var desktop = null;
  var apps = {};
  var zTop = 10;
  var activeKind = null;
  var openedCount = 0;
  var session = null;            // Hasło jest trzymane wyłącznie w pamięci powłoki.
  var lastActivity = Date.now();
  var bootScreen = null;
  var bootText = null;

  /* ------------------------------------------------------------------ *
   * Adresy aplikacji
   * ------------------------------------------------------------------ */

  function inferPagesBase() {
    var host = String(location.hostname || '');
    if (/\.github\.io$/i.test(host)) return location.protocol + '//' + host;
    return location.origin;
  }

  function appUrl(kind) {
    var metaName = { btc: 'a-btc-url', runs: 'a-runs-url', actions: 'a-actions-url' }[kind];
    var meta = document.querySelector('meta[name="' + metaName + '"]');
    if (meta && meta.content) return meta.content;
    var path = { btc: '/B/', runs: '/S/', actions: '/I/' }[kind];
    return inferPagesBase() + path;
  }

  function originOf(url) {
    try { return new URL(url, location.href).origin; } catch (e) { return ''; }
  }

  /* ------------------------------------------------------------------ *
   * Uwierzytelnienie
   * ------------------------------------------------------------------ */

  function needsLogin() {
    var b = auth();
    return !!b && b.isEncrypted() && !b.isUnlocked();
  }

  function isAuthed() { return !needsLogin(); }

  function emit() { window.dispatchEvent(new CustomEvent('desktop-change')); }

  /* ------------------------------------------------------------------ *
   * Okna
   * ------------------------------------------------------------------ */

  function isMobile() { return window.matchMedia(MOBILE_MQ).matches; }

  /* Zapamiętane położenia okien (tylko aplikacje wbudowane, nie notatniki). */
  function loadWinPos() {
    try { return JSON.parse(localStorage.getItem(WIN_POS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveWinPos(kind, x, y) {
    var a = apps[kind];
    if (!a || a.dynamic || !isFinite(x) || !isFinite(y)) return;
    var all = loadWinPos();
    all[kind] = { x: Math.round(x), y: Math.round(y) };
    try { localStorage.setItem(WIN_POS_KEY, JSON.stringify(all)); } catch (e) { /* magazyn niedostępny */ }
  }

  /* Każde okno ma stały rozmiar (data-w / data-h). Położenie wraca do miejsca, w którym zostało zamknięte. */
  function place(a) {
    var el = a.el;
    var dw = desktop.clientWidth;
    var dh = desktop.clientHeight;
    var width = clamp(Number(el.dataset.w) || DEFAULT_W, 300, Math.max(300, dw - 16));
    var height = clamp(Number(el.dataset.h) || DEFAULT_H, 200, Math.max(200, dh - 16));
    el.style.width = width + 'px';
    el.style.height = height + 'px';

    var saved = a.dynamic ? null : loadWinPos()[a.kind];
    var left;
    var top;
    if (saved) {
      left = saved.x;
      top = saved.y;
    } else {
      var n = openedCount % 6;
      left = 112 + n * 28;
      top = 10 + n * 28;
    }
    el.style.left = clamp(left, 60 - width, Math.max(0, dw - 60)) + 'px';
    el.style.top = clamp(top, 0, Math.max(0, dh - 24)) + 'px';
  }

  function createTask(a) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'task-button';
    btn.dataset.app = a.kind;
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + a.icon);
    svg.appendChild(use);
    var label = document.createElement('span');
    label.textContent = a.title;
    btn.appendChild(svg);
    btn.appendChild(label);
    btn.addEventListener('click', function () {
      if (a.minimized) { open(a.kind); return; }
      if (activeKind === a.kind) minimize(a.kind);
      else focus(a.kind);
    });
    $('#task-list').appendChild(btn);
    a.task = btn;
  }

  function updateTasks() {
    Object.keys(apps).forEach(function (k) {
      var a = apps[k];
      if (a.task) a.task.classList.toggle('active', activeKind === k && !a.minimized);
    });
  }

  function focus(kind) {
    var a = apps[kind];
    if (!a || !a.opened || a.minimized) return;
    activeKind = kind;
    a.el.style.zIndex = String(++zTop);
    Object.keys(apps).forEach(function (k) { apps[k].el.classList.toggle('active', k === kind); });
    updateTasks();
    emit();
  }

  function activateTopmost() {
    var best = null;
    Object.keys(apps).forEach(function (k) {
      var a = apps[k];
      if (!a.opened || a.minimized) return;
      if (!best || Number(a.el.style.zIndex || 0) > Number(apps[best].el.style.zIndex || 0)) best = k;
    });
    if (best) focus(best);
    else { activeKind = null; Object.keys(apps).forEach(function (k) { apps[k].el.classList.remove('active'); }); updateTasks(); emit(); }
  }

  function loadFrame(a) {
    if (!a.frame) return;
    var src = a.frame.getAttribute('src');
    if (!src || src === 'about:blank') a.frame.src = appUrl(a.kind);
  }

  function unloadFrame(a) {
    if (a.frame) a.frame.src = 'about:blank';
  }

  function open(kind) {
    var a = apps[kind];
    if (!a) return Promise.resolve(false);
    closeStart();
    if (needsLogin()) {
      return promptLogin().then(function (ok) { return ok ? open(kind) : false; });
    }
    if (!a.opened) {
      a.opened = true;
      a.minimized = false;
      a.el.hidden = false;
      place(a);
      if (isMobile()) setMaximized(kind, true);
      createTask(a);
      loadFrame(a);
      if (kind === 'cmd' && window.Cmd) window.Cmd.init();
      openedCount++;
      window.dispatchEvent(new CustomEvent('desktop-app-open', { detail: { kind: kind } }));
    } else if (a.minimized) {
      a.minimized = false;
      a.el.hidden = false;
    }
    focus(kind);
    return Promise.resolve(true);
  }

  function minimize(kind) {
    var a = apps[kind];
    if (!a || !a.opened) return;
    a.minimized = true;
    a.el.hidden = true;
    a.el.classList.remove('active');
    if (activeKind === kind) activeKind = null;
    activateTopmost();
  }

  function close(kind) {
    var a = apps[kind];
    if (!a || !a.opened) return;
    if (!a.el.classList.contains('maximized')) saveWinPos(kind, parseFloat(a.el.style.left), parseFloat(a.el.style.top));
    a.opened = false;
    a.minimized = false;
    a.el.hidden = true;
    a.el.classList.remove('active', 'maximized');
    setMaxLabels(a, false);
    if (a.task) { a.task.remove(); a.task = null; }
    unloadFrame(a);
    if (activeKind === kind) activeKind = null;
    if (a.dynamic) { delete apps[kind]; a.el.remove(); }
    if (a.onClosed) { try { a.onClosed(); } catch (e) { /* ignorujemy błędy sprzątania */ } }
    activateTopmost();
  }

  /* Zamknięcie z możliwością wstrzymania (np. pytanie „Zapisać zmiany?”). */
  function requestClose(kind) {
    var a = apps[kind];
    if (a && !a.opened && a.dynamic) {
      delete apps[kind];
      a.el.remove();
      if (a.onClosed) a.onClosed();
      return Promise.resolve(true);
    }
    if (!a || !a.opened) return Promise.resolve(true);
    if (!a.beforeClose) { close(kind); return Promise.resolve(true); }
    return Promise.resolve(a.beforeClose()).then(function (ok) {
      if (ok === false) return false;
      close(kind);
      return true;
    });
  }

  function setTitle(kind, title) {
    var a = apps[kind];
    if (!a) return;
    a.title = title;
    var t = $('.title-bar-text', a.el);
    if (t) t.textContent = title;
    if (a.task) { var s = $('span', a.task); if (s) s.textContent = title; }
  }

  function setIcon(kind, iconId, keepStartMenu) {
    if (!iconId) return;
    var a = apps[kind];
    var el = a ? a.el : $('#win-' + kind);
    if (a) a.icon = iconId;
    if (el) {
      el.dataset.icon = iconId;
      var ti = $('.title-bar-icon use', el);
      if (ti) ti.setAttribute('href', '#' + iconId);
    }
    if (a && a.task) { var tu = $('use', a.task); if (tu) tu.setAttribute('href', '#' + iconId); }
    if (!keepStartMenu) {
      var sm = $('#start-menu li[data-open="' + kind + '"] use');
      if (sm) sm.setAttribute('href', '#' + iconId);
    }
  }

  /* Okna tworzone w trakcie działania (Notatnik). */
  function register(kind, el, opts) {
    opts = opts || {};
    var a = {
      kind: kind,
      el: el,
      frame: null,
      title: opts.title || el.dataset.title,
      icon: opts.icon || el.dataset.icon,
      origin: location.origin,
      opened: false,
      minimized: false,
      task: null,
      dynamic: true,
      beforeClose: opts.beforeClose || null,
      onClosed: opts.onClosed || null
    };
    apps[kind] = a;
    desktop.appendChild(el);
    wireDrag(a);
    if (opts.resizable) wireResize(a);
    return a;
  }

  function setMaxLabels(a, max) {
    var b = $('[data-maximize]', a.el);
    if (!b) return;
    b.setAttribute('aria-label', max ? 'Przywróć' : 'Maksymalizuj');
    b.title = max ? 'Przywróć' : 'Maksymalizuj';
  }

  function setMaximized(kind, on) {
    var a = apps[kind];
    if (!a) return;
    a.el.classList.toggle('maximized', on);
    setMaxLabels(a, on);
    emit();
  }

  function toggleMaximize(kind) {
    var a = apps[kind];
    if (!a || !a.opened) return;
    setMaximized(kind, !a.el.classList.contains('maximized'));
    focus(kind);
  }

  function isMaximized(kind) {
    return !!apps[kind] && apps[kind].el.classList.contains('maximized');
  }

  function isActive(kind) {
    var a = apps[kind];
    return !!a && a.opened && !a.minimized && activeKind === kind;
  }

  /* --- przeciąganie okien -------------------------------------------- */

  function wireDrag(a) {
    var bar = $('.title-bar', a.el);

    bar.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button')) return;
      focus(a.kind);
      if (a.el.classList.contains('maximized')) return;

      var rect = a.el.getBoundingClientRect();
      var area = desktop.getBoundingClientRect();
      var dx = e.clientX - rect.left;
      var dy = e.clientY - rect.top;
      var pointer = e.pointerId;

      try { bar.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
      document.body.classList.add('dragging');

      function move(ev) {
        if (ev.pointerId !== pointer) return;
        var x = ev.clientX - dx - area.left;
        var y = ev.clientY - dy - area.top;
        // Pasek tytułu zawsze zostaje w zasięgu myszy.
        a.el.style.left = clamp(x, 60 - rect.width, area.width - 60) + 'px';
        a.el.style.top = clamp(y, 0, area.height - 24) + 'px';
      }

      function end(ev) {
        if (ev.pointerId !== pointer) return;
        document.body.classList.remove('dragging');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', end);
        bar.removeEventListener('pointercancel', end);
        try { bar.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
        saveWinPos(a.kind, parseFloat(a.el.style.left), parseFloat(a.el.style.top));
      }

      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', end);
      bar.addEventListener('pointercancel', end);
      e.preventDefault();
    });

    bar.addEventListener('dblclick', function (e) {
      if (!e.target.closest('button')) toggleMaximize(a.kind);
    });

    a.el.addEventListener('pointerdown', function () { focus(a.kind); }, true);

    $('[data-minimize]', a.el).addEventListener('click', function () { minimize(a.kind); });
    $('[data-maximize]', a.el).addEventListener('click', function () { toggleMaximize(a.kind); });
    $('[data-close]', a.el).addEventListener('click', function () { requestClose(a.kind); });
  }

  /* Uchwyt w prawym dolnym rogu zmienia rozmiar okna (minimum 300x200). */
  function wireResize(a) {
    var grip = document.createElement('div');
    grip.className = 'window-grip';
    a.el.appendChild(grip);
    grip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || a.el.classList.contains('maximized')) return;
      e.preventDefault();
      e.stopPropagation();
      focus(a.kind);
      var startX = e.clientX;
      var startY = e.clientY;
      var w0 = a.el.offsetWidth;
      var h0 = a.el.offsetHeight;
      var left = parseFloat(a.el.style.left) || 0;
      var top = parseFloat(a.el.style.top) || 0;
      var pointer = e.pointerId;
      try { grip.setPointerCapture(pointer); } catch (err) { /* stare przeglądarki */ }
      document.body.classList.add('dragging');

      function move(ev) {
        if (ev.pointerId !== pointer) return;
        a.el.style.width = clamp(w0 + ev.clientX - startX, 300, Math.max(300, desktop.clientWidth - left)) + 'px';
        a.el.style.height = clamp(h0 + ev.clientY - startY, 200, Math.max(200, desktop.clientHeight - top)) + 'px';
      }

      function end(ev) {
        if (ev.pointerId !== pointer) return;
        document.body.classList.remove('dragging');
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        try { grip.releasePointerCapture(pointer); } catch (err) { /* j.w. */ }
      }

      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
  }

  /* Okno wypada poza ekran po zmianie rozmiaru przeglądarki – przywróć je w zasięg. */
  function keepInView() {
    var dw = desktop.clientWidth;
    var dh = desktop.clientHeight;
    Object.keys(apps).forEach(function (k) {
      var a = apps[k];
      if (!a.opened || a.el.classList.contains('maximized')) return;
      var left = parseFloat(a.el.style.left) || 0;
      var top = parseFloat(a.el.style.top) || 0;
      a.el.style.left = clamp(left, 60 - a.el.offsetWidth, Math.max(0, dw - 60)) + 'px';
      a.el.style.top = clamp(top, 0, Math.max(0, dh - 24)) + 'px';
    });
  }

  /* ------------------------------------------------------------------ *
   * Menu Start
   * ------------------------------------------------------------------ */

  function closeStart() {
    var menu = $('#start-menu');
    var button = $('#start-button');
    if (menu.hidden) return;
    menu.hidden = true;
    button.classList.remove('active');
    button.setAttribute('aria-expanded', 'false');
  }

  function openStart() {
    var menu = $('#start-menu');
    var button = $('#start-button');
    menu.hidden = false;
    button.classList.add('active');
    button.setAttribute('aria-expanded', 'true');
  }

  function startItems() { return $$('#start-menu li[role=menuitem]'); }

  function runStart(item) {
    closeStart();
    if (item.dataset.open) { open(item.dataset.open); return; }
    switch (item.dataset.start) {
      case 'refresh': refreshAll(); break;
      case 'notepad': if (window.Notepad) window.Notepad.openNew(); break;
      case 'cmd': open('cmd'); break;
      case 'logout': confirmLogout(); break;
    }
  }

  /* Start → Odśwież dane we wszystkich oknach aplikacji. */
  function refreshAll() {
    ['btc', 'runs', 'actions'].forEach(function (kind) {
      var a = apps[kind];
      if (!a || !a.opened || !a.frame || !a.frame.contentWindow) return;
      try { a.frame.contentWindow.postMessage({ type: 'a-refresh' }, a.origin); } catch (e) { /* ramka niedostępna */ }
    });
    if (window.Drive) window.Drive.refresh();
  }

  function initStart() {
    $('#start-button').addEventListener('click', function () {
      if ($('#start-menu').hidden) { openStart(); startItems()[0].focus(); } else closeStart();
    });

    startItems().forEach(function (item) {
      item.addEventListener('click', function (e) { e.stopPropagation(); runStart(item); });
      item.addEventListener('keydown', function (e) {
        var items = startItems();
        var i = items.indexOf(item);
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); runStart(item); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      });
    });

    document.addEventListener('mousedown', function (e) {
      if (!e.target.closest('#start-menu') && !e.target.closest('#start-button')) closeStart();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeStart();
    });
  }

  function showAbout() {
    window.UI95.dialog({
      title: 'O programie',
      icon: 'ico-windows',
      html: '<p><b>Pulpit</b><br>Jedno miejsce dla trzech aplikacji: <b>BTC Portfolio</b>, <b>Bieganie</b> i <b>Akcje</b>.</p>' +
        '<p>Jedno logowanie obejmuje wszystkie okna. Wylogowanie z dowolnej aplikacji kończy sesję w pozostałych, ' +
        'a po 15 minutach bezczynności pulpit wylogowuje się sam (chyba że wybrano „Zapamiętaj”).</p>' +
        '<p class="muted">Motyw na podstawie classic-stylesheets (MIT) © Niels Sonnich Poulsen.</p>'
    });
  }

  function confirmLogout() {
    if (!window.UI95) { logout(); return; }
    window.UI95.dialog({
      title: 'Wylogowanie',
      icon: 'ico-key',
      html: '<p>Czy wylogować ze wszystkich aplikacji?</p><p class="hint">Okna zostaną zamknięte, a hasło usunięte z pamięci przeglądarki.</p>',
      buttons: [{ id: 'ok', label: 'Wyloguj', primary: true }, { id: 'cancel', label: 'Anuluj' }]
    }).then(function (r) { if (r && r.button === 'ok') logout(); });
  }

  /* ------------------------------------------------------------------ *
   * Ekran logowania
   * ------------------------------------------------------------------ */

  var login = { screen: null, form: null, user: null, pass: null, remember: null, error: null, notice: null, ok: null };
  var loginPromise = null;
  var loginResolve = null;
  var loginBusy = false;

  function readUser() { try { return localStorage.getItem(USER_KEY) || ''; } catch (e) { return ''; } }
  function writeUser(v) { try { if (v) localStorage.setItem(USER_KEY, v); else localStorage.removeItem(USER_KEY); } catch (e) { /* storage niedostępny */ } }

  function setLoginError(msg) {
    login.error.textContent = msg || '';
    login.error.hidden = !msg;
  }

  function setLoginBusy(on) {
    loginBusy = on;
    login.ok.disabled = on;
    login.form.classList.toggle('busy', on);
  }

  function setLoginLoading(on, text) {
    login.loading.hidden = !on;
    if (text) login.loadingText.textContent = text;
  }

  function setDesktopLoading(on, text) {
    if (!bootScreen) return;
    bootScreen.hidden = !on;
    if (text && bootText) bootText.textContent = text;
  }

  function loadGarageForDesktop(password) {
    var garage = window.Garage;
    return garage && garage.activate ? garage.activate(password) : Promise.resolve(false);
  }

  function setInert(on) {
    var targets = [desktop, $('.taskbar'), $('#start-menu')];
    targets.forEach(function (t) { if (t) { if (on) t.setAttribute('inert', ''); else t.removeAttribute('inert'); } });
  }

  function hideLogin(result) {
    login.screen.hidden = true;
    setLoginLoading(false);
    setInert(false);
    login.pass.value = '';
    setLoginError('');
    var resolve = loginResolve;
    loginPromise = null;
    loginResolve = null;
    if (resolve) resolve(result);
  }

  function promptLogin(notice) {
    if (loginPromise) return loginPromise;
    closeStart();
    login.user.value = readUser();
    login.pass.value = '';
    login.remember.checked = false;
    login.notice.textContent = notice || '';
    login.notice.hidden = !notice;
    setLoginLoading(false);
    setLoginError('');
    setLoginBusy(false);
    login.screen.hidden = false;
    setInert(true);
    (login.user.value ? login.pass : login.user).focus();
    loginPromise = new Promise(function (resolve) { loginResolve = resolve; });
    return loginPromise;
  }

  function submitLogin() {
    if (loginBusy) return;
    var b = auth();
    if (!b) { setLoginError('Nie można wczytać modułu portfela. Odśwież stronę.'); return; }
    var email = login.user.value.trim();
    var password = login.pass.value;
    if (!/^\S+@\S+\.\S+$/.test(email)) { setLoginError('Podaj poprawny adres e-mail konta Inwestowanie.'); login.user.focus(); return; }
    if (!password) { setLoginError('Wpisz hasło.'); login.pass.focus(); return; }

    setLoginError('');
    setLoginBusy(true);
    setLoginLoading(true, 'Logowanie i ładowanie danych…');
    b.login(email, password, login.remember.checked).then(function () {
      session = { email: email };
      writeUser(email);
      touch();
      setLoginLoading(true, 'Ładowanie plików Garage…');
      return loadGarageForDesktop(password);
    }).then(function () {
      setLoginBusy(false);
      setLoginLoading(false);
      hideLogin(true);
      emit();
    }).catch(function (err) {
      setLoginBusy(false);
      setLoginLoading(false);
      setLoginError((err && err.message) || 'Nieprawidłowe hasło.');
      login.pass.focus();
      login.pass.select();
    });
  }

  function initLogin() {
    login.screen = $('#login-screen');
    login.form = $('#login-form');
    login.user = $('#login-user');
    login.pass = $('#login-pass');
    login.remember = $('#login-remember');
    login.error = $('#login-error');
    login.notice = $('#login-notice');
    login.loading = $('#login-loading');
    login.loadingText = $('#login-loading-text');
    login.ok = $('#login-ok');
    login.form.addEventListener('submit', function (e) { e.preventDefault(); submitLogin(); });
    login.screen.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !loginBusy) { e.preventDefault(); hideLogin(false); }
    });
  }

  /* ------------------------------------------------------------------ *
   * Wylogowanie i bezczynność
   * ------------------------------------------------------------------ */

  function clearChildSessions() {
    [window.sessionStorage, window.localStorage].forEach(function (store) {
      try {
        for (var i = store.length - 1; i >= 0; i--) {
          var key = store.key(i);
          if (key && (CHILD_KEY_RE.test(key) || key === 'btc95.supabase.auth' || /^sb-(swrpjlcnkrkzbwrmezwf|ocuykffaolvyavgxqkfu)-auth-token$/.test(key))) store.removeItem(key);
        }
      } catch (e) { /* storage niedostępny */ }
    });
  }

  function logout(reason) {
    session = null;
    Object.keys(apps).forEach(close);
    clearChildSessions();
    if (window.Drive) window.Drive.signOut();
    closeStart();
    var b = auth();
    if (b) b.lock();
    if (b && b.isEncrypted()) promptLogin(reason || '');
    emit();
  }

  function touch() { lastActivity = Date.now(); }

  function initIdle() {
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (name) {
      document.addEventListener(name, touch, { capture: true, passive: true });
    });
    setInterval(function () {
      var b = auth();
      if (!b || !b.isEncrypted() || !b.isUnlocked() || b.isRemembered()) return;
      if (Date.now() - lastActivity > IDLE_MS) logout('Sesja została zakończona po 15 minutach bezczynności.');
    }, 15000);
  }

  /* ------------------------------------------------------------------ *
   * SSO z ramkami
   * ------------------------------------------------------------------ */

  function appBySource(source) {
    var found = null;
    Object.keys(apps).forEach(function (k) {
      var a = apps[k];
      if (a.frame && a.opened && a.frame.contentWindow === source) found = a;
    });
    return found;
  }

  function onMessage(e) {
    var a = appBySource(e.source);
    if (!a || e.origin !== a.origin) return;
    var data = e.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'a-activity') { touch(); return; }
    if (data.type === 'a-logout-request') { logout('Wylogowano z aplikacji.'); return; }
    if (data.type === 'a-sso-request') {
      var b = auth();
      var password = b && b.isUnlocked() ? b.password() : null;
      var client = b && b.supabaseClient ? b.supabaseClient() : null;
      if (client && client.auth && client.auth.getSession) {
        client.auth.getSession().then(function (result) {
          var stored = result.data && result.data.session;
          if (stored) {
            var reply = {
              type: 'a-sso',
              accessToken: stored.access_token,
              refreshToken: stored.refresh_token,
              remember: b.isRemembered()
            };
            try { e.source.postMessage(reply, a.origin); } catch (err) { /* ramka zamknięta */ }
            return;
          }
          var fallback = (session && session.email && password)
            ? { type: 'a-sso', email: session.email, password: password, remember: b.isRemembered() }
            : { type: 'a-sso', none: true };
          try { e.source.postMessage(fallback, a.origin); } catch (err) { /* ramka zamknięta */ }
        }, function () {
          try { e.source.postMessage({ type: 'a-sso', none: true }, a.origin); } catch (err) { /* ramka zamknięta */ }
        });
      } else {
        try { e.source.postMessage({ type: 'a-sso', none: true }, a.origin); } catch (err) { /* ramka zamknięta */ }
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * Start
   * ------------------------------------------------------------------ */

  function initIcons() {
    var coarse = window.matchMedia('(pointer: coarse)').matches;
    $$('.desktop-icon').forEach(function (icon) {
      var kind = icon.dataset.open;
      icon.addEventListener('dblclick', function () { open(kind); });
      icon.addEventListener('keydown', function (e) { if (e.key === 'Enter') open(kind); });
      if (coarse) icon.addEventListener('click', function () { open(kind); });
    });
    desktop.addEventListener('mousedown', function (e) {
      if (e.target === desktop) {
        activeKind = null;
        Object.keys(apps).forEach(function (k) { apps[k].el.classList.remove('active'); });
        updateTasks();
        emit();
      }
    });
  }

  function initClock() {
    function tick() {
      var now = new Date();
      $('#tray-clock').textContent = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    }
    tick();
    setInterval(tick, 15000);
  }

  function initAirQuality() {
    var CACHE_KEY = 'a.air-quality';
    var CACHE_MS = 15 * 60 * 1000;
    var DEFAULT_COORDS = { latitude: 50.0614, longitude: 19.9366 };
    var button = $('#tray-aqi');
    var label = $('#tray-aqi-label');
    if (!button || !label) return;

    function category(aqi) {
      if (aqi <= 50) return { name: 'Dobra', className: 'aqi-good' };
      if (aqi <= 100) return { name: 'Umiarkowana', className: 'aqi-moderate' };
      if (aqi <= 150) return { name: 'Niezdrowa dla wrażliwych', className: 'aqi-sensitive' };
      if (aqi <= 200) return { name: 'Niezdrowa', className: 'aqi-unhealthy' };
      if (aqi <= 300) return { name: 'Bardzo niezdrowa', className: 'aqi-very-unhealthy' };
      return { name: 'Niebezpieczna', className: 'aqi-hazardous' };
    }

    function display(data) {
      var current = data && data.current;
      var aqi = Number(current && current.us_aqi);
      if (!Number.isFinite(aqi)) return;
      var pm25 = Number(current.pm2_5);
      var pm10 = Number(current.pm10);
      var cat = category(aqi);
      ['aqi-good', 'aqi-moderate', 'aqi-sensitive', 'aqi-unhealthy', 'aqi-very-unhealthy', 'aqi-hazardous'].forEach(function (name) {
        button.classList.remove(name);
      });
      button.classList.add(cat.className);
      button.hidden = false;
      label.textContent = 'AQI ' + Math.round(aqi);
      var details = cat.name;
      if (Number.isFinite(pm25)) details += ' · PM2.5 ' + pm25.toFixed(1) + ' μg/m³';
      if (Number.isFinite(pm10)) details += ' · PM10 ' + pm10.toFixed(1) + ' μg/m³';
      button.title = details;
      button.setAttribute('aria-label', 'Jakość powietrza: ' + details);
    }

    function fetchAndCache(coords) {
      var url = 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + encodeURIComponent(coords.latitude) + '&longitude=' + encodeURIComponent(coords.longitude) + '&current=us_aqi,pm2_5,pm10&timezone=auto';
      fetch(url, { cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('AQI HTTP ' + response.status);
        return response.json();
      }).then(function (data) {
        display(data);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data: data })); } catch (error) { /* storage unavailable */ }
      }).catch(function () { /* cached value remains if available */ });
    }

    try {
      var cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (cached && cached.data && Date.now() - cached.at < CACHE_MS) {
        display(cached.data);
      }
    } catch (error) { /* storage unavailable */ }

    button.addEventListener('click', function () {
      if (!button.title || !window.UI95 || !window.UI95.message) return;
      window.UI95.message('Jakość powietrza', '<p>' + window.UI95.esc(button.title) + '</p><p class="hint">Źródło: Open-Meteo</p>', 'ico-globe');
    });

    if (!navigator.geolocation) {
      fetchAndCache(DEFAULT_COORDS);
      setInterval(function () { fetchAndCache(DEFAULT_COORDS); }, CACHE_MS);
      return;
    }

    navigator.geolocation.getCurrentPosition(function (position) {
      fetchAndCache({ latitude: position.coords.latitude, longitude: position.coords.longitude });
      setInterval(function () { fetchAndCache({ latitude: position.coords.latitude, longitude: position.coords.longitude }); }, CACHE_MS);
    }, function () {
      fetchAndCache(DEFAULT_COORDS);
      setInterval(function () { fetchAndCache(DEFAULT_COORDS); }, CACHE_MS);
    }, { enableHighAccuracy: false, timeout: 5000, maximumAge: CACHE_MS });
  }

  /* Blokada przybliżania i oddalania pulpitu (Ctrl+kółko/gładzik, Ctrl + +/-/0, gesty dotyku). */
  function lockZoom(w) {
    if (!w) return;
    try {
      if (w.__zoomLocked) return;
      var doc = w.document;
      if (!doc) return;
      w.__zoomLocked = true;
      w.addEventListener('wheel', function (e) {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
      }, { passive: false, capture: true });
      w.addEventListener('keydown', function (e) {
        if (!(e.ctrlKey || e.metaKey)) return;
        if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_' || e.key === '0' ||
            e.code === 'Equal' || e.code === 'Minus' || e.code === 'Digit0' ||
            e.code === 'NumpadAdd' || e.code === 'NumpadSubtract' || e.code === 'Numpad0') {
          e.preventDefault();
        }
      }, { capture: true });
      ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
        w.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false, capture: true });
      });
      doc.addEventListener('touchmove', function (e) {
        if (e.touches && e.touches.length > 1) e.preventDefault();
      }, { passive: false, capture: true });
    } catch (e) { /* ramka z innego originu */ }
  }

  function init() {
    desktop = $('#desktop');
    lockZoom(window);
    ['btc', 'runs', 'actions', 'drive', 'cmd'].forEach(function (kind) {
      var el = $('#win-' + kind);
      var frame = $('iframe', el);   // Dysk pozostaje lokalnym narzędziem powłoki.
      if (frame) frame.addEventListener('load', function () { lockZoom(frame.contentWindow); });
      apps[kind] = {
        kind: kind,
        el: el,
        frame: frame,
        title: el.dataset.title,
        icon: el.dataset.icon,
        origin: frame ? originOf(appUrl(kind)) : location.origin,
        opened: false,
        minimized: false,
        task: null
      };
    });

    Object.keys(apps).forEach(function (k) { wireDrag(apps[k]); });
    initStart();
    initLogin();
    initIcons();
    initClock();
    initAirQuality();
    initIdle();
    window.addEventListener('message', onMessage);
    window.addEventListener('resize', keepInView);
    bootScreen = $('#desktop-boot');
    bootText = $('#desktop-boot-text');
    var b = auth();
    if (!b) return;
    b.ready.then(function () {
      if (needsLogin()) { promptLogin(); setDesktopLoading(false); return; }
      if (b.isEncrypted()) session = { email: readUser() };   // hasło z poprzedniej sesji w tej karcie
      setDesktopLoading(false);
      loadGarageForDesktop(b.password()).then(emit, function (err) {
        if (window.UI95 && window.UI95.message) {
          window.UI95.message('Garage', '<p>' + window.UI95.esc((err && err.message) || 'Nie udało się wczytać Garage.') + '</p>', 'ico-warning');
        }
        emit();
      });
    });
  }

  window.Desktop = {
    open: open,
    close: close,
    minimize: minimize,
    focus: focus,
    toggleMaximize: toggleMaximize,
    isMaximized: isMaximized,
    isActive: isActive,
    closeStart: closeStart,
    promptLogin: promptLogin,
    logout: logout,
    isAuthed: isAuthed,
    register: register,
    refreshAll: refreshAll,
    requestClose: requestClose,
    setTitle: setTitle,
    setIcon: setIcon,
    appUrl: appUrl,
    isOpen: function (kind) { return !!apps[kind] && apps[kind].opened; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
