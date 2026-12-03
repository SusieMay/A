/* Terminal SSH GCP przez WebSocket→SSH na istniejącej VM. */
(function () {
  'use strict';

  var socket = null;
  var xterm = null;
  var initialized = false;
  var TOKEN_KEY = 'a.gcp-ssh-token';

  function url() {
    var meta = document.querySelector('meta[name="gcp-ssh-url"]');
    return meta && meta.content ? meta.content.trim() : '';
  }

  function savedToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; }
  }

  function rememberToken(token) {
    var remember = document.querySelector('#cmd-remember');
    if (!remember || !remember.checked) {
      try { sessionStorage.removeItem(TOKEN_KEY); } catch (error) {}
      return;
    }
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch (error) {}
  }

  function write(text, color) {
    if (!xterm) return;
    if (color) xterm.write('\u001b[' + color + 'm' + text + '\u001b[0m');
    else xterm.write(text);
  }

  function send(payload) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function fit() {
    if (!xterm) return;
    var host = document.querySelector('#cmd-output');
    if (!host) return;
    var width = Math.max(1, host.clientWidth - 10);
    var height = Math.max(1, host.clientHeight - 10);
    var cols = Math.max(20, Math.floor(width / 9));
    var rows = Math.max(5, Math.floor(height / 17));
    xterm.resize(cols, rows);
    send({ type: 'resize', cols: cols, rows: rows });
  }

  function disconnect(message) {
    if (socket) {
      socket.close();
      socket = null;
    }
    if (message) write('\r\n' + message + '\r\n', '33');
  }

  function connect() {
    var endpoint = url();
    var tokenInput = document.querySelector('#cmd-token');
    var token = tokenInput ? tokenInput.value.trim() : '';
    if (!endpoint) {
      write('CMD nie ma skonfigurowanego endpointu WSS /ssh.\r\n', '31');
      return;
    }
    if (!token) {
      write('Wpisz token dostępu SSH i kliknij Połącz.\r\n', '33');
      if (tokenInput) tokenInput.focus();
      return;
    }

    disconnect();
    write('Łączenie z VM 35.209.202.158…\r\n', '36');
    socket = new WebSocket(endpoint);
    socket.addEventListener('open', function () {
      var host = document.querySelector('#cmd-output');
      var cols = Math.max(20, Math.floor((host.clientWidth - 10) / 9));
      var rows = Math.max(5, Math.floor((host.clientHeight - 10) / 17));
      send({ type: 'auth', token: token, cols: cols, rows: rows });
      rememberToken(token);
      if (tokenInput) tokenInput.value = '';
    });
    socket.addEventListener('message', function (event) {
      if (typeof event.data !== 'string') return;
      try {
        var message = JSON.parse(event.data);
        if (message.type === 'stdout') write(String(message.data || ''));
        else if (message.type === 'error') write('\r\n' + String(message.message || 'Błąd SSH') + '\r\n', '31');
        else if (message.type === 'closed') write('\r\nPołączenie SSH zamknięte.\r\n', '33');
      } catch (error) {
        write(String(event.data));
      }
    });
    socket.addEventListener('error', function () {
      write('\r\nBłąd połączenia WSS.\r\n', '31');
    });
    socket.addEventListener('close', function () {
      socket = null;
    });
  }

  function open() {
    var desktop = window.Desktop;
    if (!desktop) return;
    desktop.open('cmd');
  }

  function initWindow() {
    var host = document.querySelector('#cmd-output');
    var reconnect = document.querySelector('#cmd-reconnect');
    var disconnectButton = document.querySelector('#cmd-disconnect');
    var tokenInput = document.querySelector('#cmd-token');
    var clear = document.querySelector('#cmd-clear');
    if (!host) return;

    if (!initialized) {
      if (!window.Terminal) {
        host.textContent = 'Nie udało się załadować biblioteki xterm.js.';
        return;
      }
      xterm = new window.Terminal({
        cursorBlink: true,
        convertEol: false,
        fontFamily: '"Cascadia Mono", "Courier New", monospace',
        fontSize: 15,
        lineHeight: 1.25,
        theme: {
          background: '#000000',
          foreground: '#e0e0e0',
          cursor: '#ffffff',
          selectionBackground: '#000080'
        },
        allowProposedApi: true,
        scrollback: 5000,
        tabStopWidth: 8
      });
      xterm.open(host);
      xterm.onData(function (data) { send({ type: 'stdin', data: data }); });
      initialized = true;
    }

    setTimeout(fit, 0);
    window.addEventListener('resize', fit);

    if (reconnect) reconnect.onclick = connect;
    if (disconnectButton) disconnectButton.onclick = function () { disconnect('Rozłączono.'); };
    if (clear) clear.onclick = function () { xterm.clear(); xterm.focus(); };

    if (tokenInput && !tokenInput.value) tokenInput.value = savedToken();
    if (!socket && tokenInput && tokenInput.value) setTimeout(connect, 0);
  }

  window.Cmd = { open: open, init: initWindow };
})();
