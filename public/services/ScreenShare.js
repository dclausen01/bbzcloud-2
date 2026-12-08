'use strict';

/**
 * Bildschirmfreigabe (getDisplayMedia) für alle eingebetteten Seiten.
 *
 * Ohne `session.setDisplayMediaRequestHandler` lehnt Electron jeden Aufruf von
 * `navigator.mediaDevices.getDisplayMedia()` ab — Jitsi, BigBlueButton und die
 * Videofunktion von schul.cloud melden dann nur, dass die Freigabe nicht
 * möglich ist. Kamera und Mikrofon (getUserMedia) waren davon nie betroffen,
 * weil Electron diese Berechtigungen ohne eigenen Handler von selbst erteilt.
 *
 * Dieses Modul erteilt die Freigabe automatisch und lässt den Nutzer in einem
 * eigenen Fenster auswählen, WAS geteilt wird (ganzer Bildschirm oder ein
 * einzelnes Fenster) — so wie Chrome es tut.
 *
 * Plattformen:
 *   - Windows: eigenes Auswahlfenster; Computerton kann optional mitgesendet
 *     werden ('loopback' wird laut Electron-Doku nur unter Windows unterstützt).
 *   - macOS: eigenes Auswahlfenster. Voraussetzung ist die Systemberechtigung
 *     „Bildschirmaufnahme" (bzw. „Bildschirm- & Systemaudioaufnahme"). Fehlt
 *     sie, wird beim ersten Mal die macOS-Abfrage ausgelöst, danach ein
 *     Hinweis mit Direktlink in die Systemeinstellungen gezeigt.
 *     Bewusst NICHT `useSystemPicker`: experimentell, nur macOS 15+, und mit
 *     bekannten Hängern (electron/electron#45306).
 *   - Linux/X11: eigenes Auswahlfenster.
 *   - Linux/Wayland: Dort darf eine App Bildschirm und Fenster nicht selbst
 *     auflisten. `desktopCapturer.getSources` öffnet stattdessen den Dialog
 *     des Systems (xdg-desktop-portal/PipeWire) und liefert genau die eine
 *     dort gewählte Quelle zurück. Ein zweites, eigenes Fenster wäre doppelt
 *     und wird deshalb übersprungen.
 */

const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  screen,
  shell,
  systemPreferences,
  webContents,
} = require('electron');
const path = require('path');

const PICKER_DIR = path.join(__dirname, '..', 'screen-picker');
const THUMBNAIL_SIZE = { width: 320, height: 180 };
const MAC_PROMPT_KEY = 'screenShare.macPermissionRequested';
const MAC_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

const installedSessions = new WeakSet();

let config = {
  isDev: false,
  store: null,
  getFallbackWindow: () => null,
  getTheme: () => 'light',
};

// Es ist immer höchstens ein Auswahlfenster offen.
// { win, sources, audioOffered, origin, finish(result) }
let activePicker = null;
let ipcRegistered = false;

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function log(...args) {
  console.log('[ScreenShare]', ...args);
}

// Entspricht der Prüfung in WebRTC (DesktopCapturer::IsRunningUnderWayland):
// nur dann nutzt Chromium PipeWire und damit den Auswahldialog des Systems.
function isWaylandSession() {
  if (process.platform !== 'linux') return false;
  const type = (process.env.XDG_SESSION_TYPE || '').toLowerCase();
  return type.startsWith('wayland') && !!process.env.WAYLAND_DISPLAY;
}

function isLiveWindow(win) {
  return !!win && typeof win.isDestroyed === 'function' && !win.isDestroyed();
}

// Das Fenster, in dem die anfragende Seite läuft — als Elternfenster für den
// Auswahldialog. Seiten laufen als WebContentsView im Hauptfenster oder als
// <webview> in einem Popup-Fenster (webview.html).
function resolveParentWindow(request) {
  const candidates = [];
  try {
    const wc = request && request.frame ? webContents.fromFrame(request.frame) : null;
    if (wc) {
      if (wc.hostWebContents) candidates.push(BrowserWindow.fromWebContents(wc.hostWebContents));
      candidates.push(BrowserWindow.fromWebContents(wc));
    }
  } catch (_) { /* Frame bereits weg */ }

  try { candidates.push(BrowserWindow.getFocusedWindow()); } catch (_) { /* ignore */ }
  try { candidates.push(config.getFallbackWindow()); } catch (_) { /* ignore */ }

  const pickerWin = activePicker ? activePicker.win : null;
  return candidates.find((win) => isLiveWindow(win) && win !== pickerWin) || null;
}

// "https://meet.example.org" -> "meet.example.org" für die Anzeige
function displayOrigin(securityOrigin) {
  if (typeof securityOrigin !== 'string' || !securityOrigin) return '';
  try {
    const url = new URL(securityOrigin);
    return url.host || '';
  } catch (_) {
    return '';
  }
}

function imageToDataUrl(image, asJpeg) {
  if (!image || image.isEmpty()) return null;
  try {
    if (asJpeg) return `data:image/jpeg;base64,${image.toJPEG(75).toString('base64')}`;
    return image.toDataURL();
  } catch (_) {
    return null;
  }
}

async function fetchSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: THUMBNAIL_SIZE,
    fetchWindowIcons: true,
  });
  if (sources.some((s) => s.id.startsWith('screen:'))) return sources;

  // Electron wartet höchstens 3 s, bis Bildschirm- UND Fensterliste bereit
  // sind. Hängt die Fensterliste (unter X11 z. B. ohne Fenstermanager), kommt
  // gar nichts zurück — dann wenigstens die Bildschirme anbieten.
  log('Keine Bildschirme in der Gesamtliste, frage Bildschirme einzeln ab');
  const screens = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: THUMBNAIL_SIZE,
  });
  return [...screens, ...sources];
}

// Bildschirme verständlich benennen. Electron liefert je nach Plattform
// "Entire Screen", "Screen 1" oder den Monitornamen.
function screenLabel(source, index, total) {
  let isPrimary = false;
  try {
    isPrimary = total > 1 && String(screen.getPrimaryDisplay().id) === String(source.display_id);
  } catch (_) { /* ignore */ }
  if (total <= 1) return 'Gesamter Bildschirm';
  return `Bildschirm ${index + 1}${isPrimary ? ' (Hauptbildschirm)' : ''}`;
}

// Quellen in ein IPC-taugliches Format bringen. Das eigene Auswahlfenster
// wird herausgefiltert (taucht nach "Aktualisieren" sonst selbst auf).
function serializeSources(sources, excludeId) {
  const screens = sources.filter((s) => s.id.startsWith('screen:'));
  const windows = sources.filter((s) => !s.id.startsWith('screen:') && s.id !== excludeId);

  return [
    ...screens.map((s, i) => ({
      id: s.id,
      type: 'screen',
      name: screenLabel(s, i, screens.length),
      thumbnail: imageToDataUrl(s.thumbnail, true),
      icon: null,
    })),
    ...windows
      .filter((s) => (s.name || '').trim() !== '')
      .map((s) => ({
        id: s.id,
        type: 'window',
        name: s.name,
        thumbnail: imageToDataUrl(s.thumbnail, true),
        icon: imageToDataUrl(s.appIcon, false),
      })),
  ];
}

// ---------------------------------------------------------------------------
// macOS: Systemberechtigung „Bildschirmaufnahme"
// ---------------------------------------------------------------------------

async function ensureMacScreenAccess(parent) {
  if (process.platform !== 'darwin') return true;
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return true;

  // Ein Zugriff mit Vorschaubild löst beim allerersten Mal die macOS-Abfrage
  // aus und trägt BBZ Cloud in die Liste der Systemeinstellungen ein. Ohne
  // diesen Schritt fänden Nutzer die App dort gar nicht.
  try {
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 16, height: 16 } });
  } catch (_) { /* ignore */ }
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return true;

  // Erstes Mal: macOS zeigt gerade seinen eigenen Dialog — keinen zweiten
  // darüberlegen.
  const alreadyAsked = config.store ? config.store.get(MAC_PROMPT_KEY) === true : false;
  if (!alreadyAsked) {
    if (config.store) config.store.set(MAC_PROMPT_KEY, true);
    log('macOS-Berechtigung angefragt');
    return false;
  }

  const options = {
    type: 'info',
    buttons: ['Systemeinstellungen öffnen', 'Abbrechen'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    title: 'Bildschirm freigeben',
    message: 'BBZ Cloud darf den Bildschirm noch nicht aufnehmen.',
    detail:
      'Bitte erlauben Sie „BBZ Cloud" in den Systemeinstellungen unter ' +
      '„Datenschutz & Sicherheit" → „Bildschirm- & Systemaudioaufnahme" ' +
      '(ältere macOS-Versionen: „Bildschirmaufnahme").\n\n' +
      'Anschließend muss BBZ Cloud einmal beendet und neu gestartet werden.',
  };
  const { response } = isLiveWindow(parent)
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  if (response === 0) shell.openExternal(MAC_SETTINGS_URL);
  return false;
}

// ---------------------------------------------------------------------------
// Auswahlfenster
// ---------------------------------------------------------------------------

function registerIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  const fromPicker = (event) =>
    activePicker && isLiveWindow(activePicker.win) && event.sender === activePicker.win.webContents;

  ipcMain.handle('screen-picker:init', (event) => {
    if (!fromPicker(event)) return null;
    return {
      sources: serializeSources(activePicker.sources, activePicker.win.getMediaSourceId()),
      audioOffered: activePicker.audioOffered,
      origin: activePicker.origin,
      theme: config.getTheme() === 'dark' ? 'dark' : 'light',
    };
  });

  ipcMain.handle('screen-picker:refresh', async (event) => {
    if (!fromPicker(event)) return null;
    const picker = activePicker;
    try {
      const sources = await fetchSources();
      if (activePicker !== picker || !isLiveWindow(picker.win)) return null;
      picker.sources = sources;
      return serializeSources(sources, picker.win.getMediaSourceId());
    } catch (err) {
      log('Aktualisieren fehlgeschlagen:', err && err.message);
      return null;
    }
  });

  ipcMain.on('screen-picker:select', (event, payload) => {
    if (!fromPicker(event)) return;
    const id = payload && typeof payload.id === 'string' ? payload.id : null;
    const source = id ? activePicker.sources.find((s) => s.id === id) : null;
    activePicker.finish(source ? { source, withAudio: !!(payload && payload.withAudio) } : null);
  });

  ipcMain.on('screen-picker:cancel', (event) => {
    if (!fromPicker(event)) return;
    activePicker.finish(null);
  });
}

function openPicker(parent, sources, audioOffered, origin) {
  registerIpc();

  return new Promise((resolve) => {
    const dark = config.getTheme() === 'dark';
    const hasParent = isLiveWindow(parent);

    const win = new BrowserWindow({
      parent: hasParent ? parent : undefined,
      modal: hasParent,
      width: 860,
      height: 640,
      minWidth: 560,
      minHeight: 440,
      show: false,
      title: 'Bildschirm freigeben',
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      backgroundColor: dark ? '#1A202C' : '#FFFFFF',
      webPreferences: {
        preload: path.join(PICKER_DIR, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: config.isDev,
        spellcheck: false,
      },
    });
    win.setMenu(null);

    let done = false;
    const picker = {
      win,
      sources,
      audioOffered,
      origin,
      finish(result) {
        if (done) return;
        done = true;
        if (activePicker === picker) activePicker = null;
        resolve(result);
        if (isLiveWindow(win)) win.close();
      },
    };
    activePicker = picker;

    win.on('closed', () => picker.finish(null));
    // Der Dialog navigiert nie; alles andere wäre ein Fehler.
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('ready-to-show', () => {
      if (!isLiveWindow(win)) return;
      win.show();
      win.focus();
    });

    win.loadFile(path.join(PICKER_DIR, 'index.html'), { query: { theme: dark ? 'dark' : 'light' } })
      .catch((err) => {
        log('Auswahlfenster konnte nicht geladen werden:', err && err.message);
        picker.finish(null);
      });
  });
}

// ---------------------------------------------------------------------------
// Handler für getDisplayMedia
// ---------------------------------------------------------------------------

async function handleDisplayMediaRequest(request, callback) {
  let answered = false;
  const answer = (streams) => {
    if (answered) return;
    answered = true;
    try {
      callback(streams);
    } catch (err) {
      // Wirft, wenn die anfragende Seite inzwischen weg ist.
      log('Antwort nicht mehr zustellbar:', err && err.message);
    }
  };

  try {
    log('Anfrage von', request.securityOrigin || '(unbekannt)',
      '| Ton angefragt:', !!request.audioRequested);

    // Läuft schon eine Auswahl, kein zweites Fenster stapeln.
    if (activePicker) {
      if (isLiveWindow(activePicker.win)) activePicker.win.focus();
      answer(null);
      return;
    }

    const parent = resolveParentWindow(request);

    if (!(await ensureMacScreenAccess(parent))) {
      answer(null);
      return;
    }

    if (isWaylandSession()) {
      // Öffnet den Auswahldialog des Systems und liefert die gewählte Quelle.
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length) {
        log('Auswahl im Systemdialog abgebrochen');
        answer(null);
        return;
      }
      answer({ video: sources[0] });
      return;
    }

    const sources = await fetchSources();
    if (!sources.length) {
      log('Keine Quellen gefunden');
      answer(null);
      return;
    }

    const audioOffered = process.platform === 'win32' && !!request.audioRequested;
    const choice = await openPicker(parent, sources, audioOffered, displayOrigin(request.securityOrigin));
    if (!choice) {
      log('Freigabe abgebrochen');
      answer(null);
      return;
    }

    const streams = { video: choice.source };
    if (audioOffered && choice.withAudio) streams.audio = 'loopback';
    log('Freigabe:', choice.source.id, streams.audio ? '(mit Computerton)' : '');
    answer(streams);
  } catch (err) {
    console.error('[ScreenShare] Fehler bei der Bildschirmfreigabe:', err);
    answer(null);
  }
}

// ---------------------------------------------------------------------------
// Öffentliche API
// ---------------------------------------------------------------------------

/**
 * Konfiguriert das Modul. Einmal vor install() aufrufen.
 * @param {object} opts
 * @param {boolean} [opts.isDev]
 * @param {{get: Function, set: Function}} [opts.store] electron-store
 * @param {() => Electron.BrowserWindow|null} [opts.getFallbackWindow]
 * @param {() => string} [opts.getTheme] 'light' | 'dark'
 */
function configure(opts = {}) {
  config = { ...config, ...opts };
}

/**
 * Installiert den Handler auf einer Session (mehrfacher Aufruf ist harmlos).
 * @param {Electron.Session} ses
 */
function install(ses) {
  if (!ses || installedSessions.has(ses)) return;
  installedSessions.add(ses);
  ses.setDisplayMediaRequestHandler(handleDisplayMediaRequest);
}

/**
 * Installiert den Handler auf der Standard-Session, der App-Partition und
 * auf jeder später erzeugten Session. Erst nach app 'ready' aufrufen.
 * @param {Electron.Session[]} sessions
 */
function installAll(sessions = []) {
  sessions.forEach(install);
  app.on('session-created', install);
  log('Handler installiert', isWaylandSession() ? '(Wayland: Systemdialog)' : '');
}

module.exports = {
  configure,
  install,
  installAll,
  // für Tests
  _internal: { isWaylandSession, serializeSources, screenLabel, displayOrigin, handleDisplayMediaRequest },
};
