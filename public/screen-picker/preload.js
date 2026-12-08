'use strict';

// Preload des Auswahlfensters für die Bildschirmfreigabe (läuft in der
// Sandbox). Gibt der Seite nur genau diese vier Aufrufe frei.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenPicker', {
  init: () => ipcRenderer.invoke('screen-picker:init'),
  refresh: () => ipcRenderer.invoke('screen-picker:refresh'),
  select: (id, withAudio) => ipcRenderer.send('screen-picker:select', { id, withAudio: !!withAudio }),
  cancel: () => ipcRenderer.send('screen-picker:cancel'),
  // electron.js schickt Themenwechsel an alle Nebenfenster
  onThemeChanged: (callback) => {
    ipcRenderer.on('theme-changed', (_event, theme) => callback(theme));
  },
});
