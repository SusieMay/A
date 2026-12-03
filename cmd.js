/* Terminal SSH GCP przez WebSocket→SSH na istniejącej VM. */
(function () {
  'use strict';

  var socket = null;
  var xterm = null;
  var initialized = false;

  function url() {
    var meta = document.querySelector('meta[name="gcp-ssh-url"]');
    return meta && meta.content ? meta.content.trim() : '';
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
    if (!endpoint) {
      write('CMD nie ma skonfigurowanego endpointu WSS /ssh.\r\n', '31');
      return;
    }

    var auth = window.AAuth;
    if (!auth || !auth.supabaseClient) {
      write('Sesja Supabase nie jest dostępna. Zaloguj się ponownie.\r\n', '31');
      return;
    }

    disconnect();
    auth.supabaseClient().auth.getSession().then(function (result) {
      var accessToken = result && result.data && result.data.session && result.data.session.access_token;
      if (!accessToken) {
        write('\r\nBrak aktywnej sesji Supabase. Zaloguj się ponownie.\r\n', '31');
        return;
      }

      socket = new WebSocket(endpoint);
      socket.addEventListener('open', function () {
        var host = document.querySelector('#cmd-output');
        var cols = Math.max(20, Math.floor((host.clientWidth - 10) / 9));
        var rows = Math.max(5, Math.floor((host.clientHeight - 10) / 17));
        send({ type: 'auth', token: accessToken, cols: cols, rows: rows });
      });
      var bannerPending = true;
      var bannerBuffer = '';
      socket.addEventListener('message', function (event) {
      if (typeof event.data !== 'string') return;
      try {
        var message = JSON.parse(event.data);
        if (message.type === 'stdout') {
          var text = String(message.data || '');
          if (bannerPending) {
            bannerBuffer += text;
            var promptMatch = bannerBuffer.match(/[^\r\n]*@[^\r\n]*:[^\r\n]*[$#]\s*/);
            if (promptMatch) {
              bannerPending = false;
              var promptStart = bannerBuffer.indexOf(promptMatch[0]);
              write(bannerBuffer.slice(promptStart));
              bannerBuffer = '';
            }
          } else {
            write(text);
          }
        }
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
    }).catch(function (error) {
      write('\r\nNie udało się odczytać sesji Supabase: ' + String(error.message || error) + '\r\n', '31');
    });
  }

  function open() {
    var desktop = window.Desktop;
    if (!desktop) return;
    desktop.open('cmd');
  }

  function initWindow() {
    var host = document.querySelector('#cmd-output');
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
      xterm.focus();
      xterm.onData(function (data) { send({ type: 'stdin', data: data }); });
      initialized = true;
    }

    setTimeout(fit, 0);
    window.addEventListener('resize', fit);

    if (!socket) setTimeout(connect, 0);
  }

  window.Cmd = { open: open, init: initWindow };
})();
