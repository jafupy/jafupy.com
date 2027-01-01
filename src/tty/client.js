import { Ghostty, Terminal, FitAddon } from 'ghostty-web';
import { executeGame } from '$/tty/execution.js';

import { forwardPongPointer } from '$/tty/pointer.mjs';

export async function mountTerminal(game = 'Snake') {
  const element = document.querySelector('#terminal');
  const status = document.querySelector('#terminal-status');
  const fit = new FitAddon();
  let terminal, session, busy = false, ended = false;

  function state(value, message = '') {
    element.dataset.state = value;
    status.textContent = message;
    document.documentElement.dataset.ttyState = value;
  }
  function sendInput(data) {
    if (session && !ended) void session.input(data).catch(failure);
    else if (data === '\r') {
      if (element.dataset.state === 'sync-error') {
        state('syncing');
        void finish().then(synced => {
          if (!synced) return;
          state('exited');
          terminal.reset();
          message(`Workspace synced. Press Enter to restart ${game}.`);
        });
      } else void start();
    }
  }
  function terminalFontSize() {
    return Math.min(window.innerWidth, window.innerHeight) < 500 || window.innerWidth < 430 ? 11 : 14;
  }
  function message(text) {
    if (terminal) terminal.writeln(text);
    else element.textContent = text;
  }
  function failure(error) {
    state('error', error.message);
    message(`\r\n${error.message}`);
  }
  async function finish() {
    try {
      await session?.close();
      session = undefined;
      busy = false;
      element.classList.remove('fixed');
      fit.fit();
      return true;
    } catch (error) {
      state('sync-error', error.message);
      terminal.reset();
      message(`Workspace not synced: ${error.message}\r\nPress Enter to retry before leaving.`);
      return false;
    }
  }
  async function start() {
    if (busy || session) return;
    busy = true;
    ended = false;
    state('starting');
    fit.fit();
    const rect = element.getBoundingClientRect();
    element.style.setProperty('--terminal-width', `${rect.width}px`);
    element.style.setProperty('--terminal-height', `${rect.height}px`);
    element.classList.add('fixed');
    terminal.reset();
    let result, error, stopPointer;
    try {
      session = await executeGame({
        game,
        columns: terminal.cols, rows: terminal.rows,
        output: bytes => new Promise(resolve => terminal.write(bytes, resolve)),
        storage: text => { element.dataset.storage = text; },
      });
      if (game === 'Pong') {
        stopPointer = forwardPongPointer(element, terminal, data => {
          if (!ended) void session.input(data).catch(failure);
        });
      }
      state('running');
      terminal.focus();
      result = await session.done;
    } catch (cause) { error = cause; }
    finally { stopPointer?.(); }
    ended = true;
    if (!await finish()) return;
    terminal.reset();
    if (error) failure(error);
    else {
      state('exited');
      if (!result.ok) message(`Process exited: ${result.reason} (${result.exitCode})`);
    }
    message(`Press Enter to restart ${game}.`);
  }

  try {
    state('loading');
    const fontSize = terminalFontSize();
    await document.fonts.load(`${fontSize}px "JetBrainsMono Nerd Font Mono"`);
    const ghostty = await Ghostty.load('/tty/vendor/ghostty-vt.wasm');
    terminal = new Terminal({
      ghostty, fontFamily: '"JetBrainsMono Nerd Font Mono", monospace', fontSize,
      scrollback: 500, cursorBlink: false,
      theme: { background: '#101820', foreground: '#dbe5ec', green: '#a3e635', red: '#fb7185' },
    });
    terminal.loadAddon(fit);
    terminal.open(element);
    fit.fit();
    terminal.focus();
    terminal.onData(sendInput);
    const controls = document.querySelector('#touch-controls');
    if (controls) {
      controls.hidden = false;
      const keys = {
        enter: '\r', i: 'i', l: 'l', space: ' ', escape: '\x1b',
        up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D',
      };
      controls.addEventListener('click', event => {
        const button = event.target.closest('button[data-key]');
        const input = button && keys[button.dataset.key];
        if (!input) return;
        sendInput(input);
        terminal.focus();
      });
    }
    // SDK 0.19.1 cannot reliably resize the guest TTY. Keep its grid fixed
    // while running; the viewport still occupies the entire window.
    new ResizeObserver(() => { if (!session && !busy) fit.fit(); }).observe(element.parentElement);
  } catch (error) { failure(error); return; }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session) void session.flush().catch(error => { status.textContent = error.message; });
  });
  window.addEventListener('pagehide', () => { if (session) void session.stop().catch(() => {}); });
  void start();
}
