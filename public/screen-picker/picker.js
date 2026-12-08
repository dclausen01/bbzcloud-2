'use strict';

// Auswahlfenster für die Bildschirmfreigabe. Bewusst ohne React/Build-Schritt:
// das Fenster muss auch dann sofort funktionieren, wenn der Renderer der
// Haupt-App gerade hängt oder neu lädt. Gesteuert von
// public/services/ScreenShare.js über die Bridge `window.screenPicker`.
(function () {
  const api = window.screenPicker;

  const el = {
    subtitle: document.getElementById('subtitle'),
    tabs: Array.from(document.querySelectorAll('[role="tab"]')),
    countScreen: document.getElementById('count-screen'),
    countWindow: document.getElementById('count-window'),
    refresh: document.getElementById('refresh'),
    panel: document.getElementById('panel'),
    grid: document.getElementById('grid'),
    empty: document.getElementById('empty'),
    loading: document.getElementById('loading'),
    audioRow: document.getElementById('audio-row'),
    audio: document.getElementById('audio'),
    cancel: document.getElementById('cancel'),
    share: document.getElementById('share'),
  };

  const state = {
    sources: [],
    tab: 'screen',
    selectedId: null,
    refreshing: false,
    finished: false,
    lastRefresh: 0,
  };

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
  }

  // Theme sofort aus der URL setzen, damit nichts hell aufblitzt.
  applyTheme(new URLSearchParams(window.location.search).get('theme'));

  if (!api) {
    // Ohne Bridge (Fehlkonfiguration) gibt es nichts zu tun.
    el.loading.textContent = 'Die Auswahl konnte nicht geladen werden.';
    return;
  }

  // -------------------------------------------------------------------------
  // Ergebnis
  // -------------------------------------------------------------------------

  function finishWithSelection() {
    if (state.finished || !selectedSource()) return;
    state.finished = true;
    api.select(state.selectedId, el.audio.checked && !el.audioRow.hidden);
  }

  function cancel() {
    if (state.finished) return;
    state.finished = true;
    api.cancel();
  }

  // -------------------------------------------------------------------------
  // Darstellung
  // -------------------------------------------------------------------------

  function selectedSource() {
    return state.sources.find((s) => s.id === state.selectedId) || null;
  }

  function visibleSources() {
    return state.sources.filter((s) => s.type === state.tab);
  }

  function updateCounts() {
    const screens = state.sources.filter((s) => s.type === 'screen').length;
    const windows = state.sources.filter((s) => s.type === 'window').length;
    el.countScreen.textContent = screens > 1 ? `(${screens})` : '';
    el.countWindow.textContent = windows ? `(${windows})` : '';
  }

  function createImage(src, className) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.draggable = false;
    if (className) img.className = className;
    return img;
  }

  function createTile(source) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.setAttribute('role', 'radio');
    tile.dataset.id = source.id;
    tile.title = source.name;

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    if (source.thumbnail) {
      thumb.appendChild(createImage(source.thumbnail));
    } else if (source.icon) {
      thumb.appendChild(createImage(source.icon, 'placeholder-icon'));
    } else {
      const text = document.createElement('span');
      text.className = 'placeholder-text';
      text.textContent = 'Keine Vorschau';
      thumb.appendChild(text);
    }

    const label = document.createElement('div');
    label.className = 'label';
    if (source.icon) label.appendChild(createImage(source.icon));
    const name = document.createElement('span');
    name.textContent = source.name;
    label.appendChild(name);

    tile.append(thumb, label);

    tile.addEventListener('click', () => select(source.id));
    tile.addEventListener('dblclick', () => {
      select(source.id);
      finishWithSelection();
    });
    return tile;
  }

  function tiles() {
    return Array.from(el.grid.querySelectorAll('.tile'));
  }

  // Roving tabindex: nur die ausgewählte (sonst die erste) Kachel ist per Tab
  // erreichbar, innerhalb der Gruppe geht es mit den Pfeiltasten weiter.
  function syncSelection() {
    const all = tiles();
    const hasSelected = all.some((t) => t.dataset.id === state.selectedId);
    all.forEach((tile, index) => {
      const checked = tile.dataset.id === state.selectedId;
      tile.setAttribute('aria-checked', checked ? 'true' : 'false');
      tile.tabIndex = checked || (!hasSelected && index === 0) ? 0 : -1;
    });
    el.share.disabled = !selectedSource();
  }

  function render() {
    const focusedId = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.id
      : null;

    el.grid.textContent = '';
    const items = visibleSources();
    items.forEach((source) => el.grid.appendChild(createTile(source)));

    el.loading.hidden = true;
    el.empty.hidden = items.length > 0;
    el.empty.textContent = state.tab === 'screen'
      ? 'Kein Bildschirm gefunden.'
      : 'Keine Fenster gefunden.';
    updateCounts();
    syncSelection();

    // Fokus nach dem Neuaufbau (Aktualisieren) an derselben Kachel halten.
    if (focusedId) {
      const again = tiles().find((t) => t.dataset.id === focusedId);
      if (again) again.focus();
    }
  }

  function select(id) {
    state.selectedId = id;
    syncSelection();
  }

  function selectTab(tab, { focusTab = false } = {}) {
    if (tab !== 'screen' && tab !== 'window') return;
    const changed = state.tab !== tab;
    state.tab = tab;

    el.tabs.forEach((button) => {
      const active = button.dataset.tab === tab;
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
      if (active && focusTab) button.focus();
    });
    el.panel.setAttribute('aria-labelledby', `tab-${tab}`);
    el.grid.setAttribute('aria-labelledby', `tab-${tab}`);

    if (changed) state.selectedId = null;
    preselectSingleScreen();
    render();
  }

  // Bei genau einem Bildschirm ist die Auswahl eindeutig.
  function preselectSingleScreen() {
    if (state.tab !== 'screen' || state.selectedId) return;
    const screens = state.sources.filter((s) => s.type === 'screen');
    if (screens.length === 1) state.selectedId = screens[0].id;
  }

  function setSources(sources) {
    state.sources = Array.isArray(sources) ? sources : [];
    if (state.selectedId && !selectedSource()) state.selectedId = null;
  }

  async function refresh() {
    if (state.refreshing || state.finished) return;
    state.refreshing = true;
    el.refresh.disabled = true;
    try {
      const sources = await api.refresh();
      if (sources && !state.finished) {
        setSources(sources);
        preselectSingleScreen();
        render();
      }
    } finally {
      state.refreshing = false;
      state.lastRefresh = Date.now();
      el.refresh.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // Bedienung
  // -------------------------------------------------------------------------

  el.tabs.forEach((button) => {
    button.addEventListener('click', () => selectTab(button.dataset.tab));
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        selectTab(state.tab === 'screen' ? 'window' : 'screen', { focusTab: true });
      }
    });
  });

  el.grid.addEventListener('keydown', (event) => {
    const all = tiles();
    const index = all.indexOf(document.activeElement);
    if (index === -1) return;

    let next = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = all[(index + 1) % all.length];
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = all[(index - 1 + all.length) % all.length];
        break;
      case 'Home':
        next = all[0];
        break;
      case 'End':
        next = all[all.length - 1];
        break;
      case 'Enter':
        // Enter auf einer Kachel: auswählen und sofort freigeben
        event.preventDefault();
        select(all[index].dataset.id);
        finishWithSelection();
        return;
      default:
        return;
    }
    event.preventDefault();
    select(next.dataset.id);
    next.focus();
  });

  el.refresh.addEventListener('click', refresh);
  el.cancel.addEventListener('click', cancel);
  el.share.addEventListener('click', finishWithSelection);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  });

  // Wer zwischendurch ein anderes Programm öffnet (z. B. die Präsentation, die
  // er zeigen will), findet beim Zurückkommen die aktuelle Fensterliste vor.
  window.addEventListener('focus', () => {
    if (Date.now() - state.lastRefresh > 1500) refresh();
  });

  api.onThemeChanged(applyTheme);

  // -------------------------------------------------------------------------
  // Start
  // -------------------------------------------------------------------------

  api.init().then((data) => {
    if (!data) {
      cancel();
      return;
    }
    applyTheme(data.theme);
    el.audioRow.hidden = !data.audioOffered;

    if (data.origin) {
      el.subtitle.textContent = '';
      const host = document.createElement('strong');
      host.textContent = data.origin;
      el.subtitle.append(
        host,
        ' möchte Ihren Bildschirm teilen. Wählen Sie aus, was die anderen Teilnehmenden sehen sollen.'
      );
    }

    setSources(data.sources);
    state.lastRefresh = Date.now();
    const hasScreens = state.sources.some((s) => s.type === 'screen');
    state.tab = hasScreens ? 'window' : 'screen'; // erzwingt "changed" in selectTab
    selectTab(hasScreens ? 'screen' : 'window');

    // Fokus in die Auswahl, damit Pfeiltasten/Enter sofort funktionieren.
    const first = tiles().find((t) => t.tabIndex === 0);
    if (first) first.focus();
  }).catch(() => cancel());
})();
