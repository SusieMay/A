/* Prosty terminal GCP. Łączy się z proxy SSH wskazanym przez GCP_SSH_URL. */
(function () {
  'use strict';

  var socket = null;
  var terminal = null;
  var input = null;
  var line = '';

  function url() {
    var meta = document.querySelector('meta[name="gcp-ssh-url"]');
    return meta && meta.content ? meta.content.trim() : '';
  }

  function append(text, cls) {
    if (!terminal) return;
    var span = document.createElement('span');
    if (cls) span.className = cls;
    span.textContent = text;
    terminal.appendChild(span);
    terminal.scrollTop = terminal.scrollHeight;
  }

  function clearPrompt() {
    var prompt = terminal && terminal.querySelector('.cmd-prompt');
    if (!prompt) return;
    prompt.textContent = '';
  }

  function writePrompt() {
    if (!terminal) return;
    append('gcp@vm:~$ ', 'cmd-prompt');
  }

  function connect() {
    var endpoint = url();
    if (!endpoint) {
      append('CMD nie ma skonfigurowanego proxy SSH GCP. Dodaj meta name="gcp-ssh-url" wewnątrz index.html.\r\n', 'cmd-error');
      writePrompt();
      return;
    }
    append('Łączenie z GCP VM…\r\n', 'cmd-muted');
    socket = new WebSocket(endpoint);
    socket.addEventListener('open', function () {
      append('Połączono.\r\n', 'cmd-ok');
      writePrompt();
    });
    socket.addEventListener('message', function (event) {
      append(String(event.data).replace(/\r/g, ''), '');
    });
    socket.addEventListener('error', function () {
      append('\r\nBłąd połączenia SSH/WS.\r\n', 'cmd-error');
      writePrompt();
    });
    socket.addEventListener('close', function () {
      append('\r\nPołączenie zamknięte.\r\n', 'cmd-muted');
      writePrompt();
    });
  }

  function open() {
    var desktop = window.Desktop;
    if (!desktop) return;
    desktop.open('cmd');
  }

  function initWindow() {
    terminal = document.querySelector('#cmd-output');
    input = document.querySelector('#cmd-input');
    if (!terminal || !input) return;

    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        var command = input.value;
        input.value = '';
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'stdin', data: command + '\n' }));
        } else if (command) {
          append(command + '\r\n', '');
          append('Brak aktywnego połączenia SSH.\r\n', 'cmd-error');
          writePrompt();
        }
        return;
      }
      if (event.key === 'c' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        append('^C\r\n', 'cmd-muted');
        if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'signal', signal: 'SIGINT' }));
        writePrompt();
      }
    });

    var reconnect = document.querySelector('#cmd-reconnect');
    if (reconnect) reconnect.addEventListener('click', function () {
      if (socket) socket.close();
      terminal.textContent = '';
      connect();
    });

    var disconnect = document.querySelector('#cmd-disconnect');
    if (disconnect) disconnect.addEventListener('click', function () {
      if (socket) socket.close();
      socket = null;
      append('\r\nRozłączono.\r\n', 'cmd-muted');
    });

    var clear = document.querySelector('#cmd-clear');
    if (clear) clear.addEventListener('click', function () { terminal.textContent = ''; writePrompt(); });

    connect();
  }

  window.Cmd = { open: open, init: initWindow };
})();
