# BBZ Cloud - Agent Documentation

## 1. Projektübersicht

**BBZ Cloud** ist eine Electron-basierte Desktop-Anwendung, die als Unified Interface für verschiedene Bildungswebanwendungen (Moodle, Schul.cloud, Nextcloud, Office 365, etc.) dient. Sie bietet eine zentrale Navigation, integriertes Fenstermanagement und zusätzliche Produktivitäts-Tools für Lehrer und Schüler des BBZ Rendsburg-Eckernförde.

### Tech Stack
- **Framework**: Electron (v42)
- **Frontend**: React (v18.3.1)
- **UI Library**: Chakra UI (v2)
- **Build Tool**: Vite (Renderer-Bundling) + Electron Builder (Packaging)
- **State/Storage**:
  - `electron-store`: Fenstereinstellungen, Basiskonfiguration
  - `sqlite3`: Komplexe Daten (Todos, Custom Apps, Dokumenten-Metadaten)
  - `keytar`: Sichere Speicherung von Anmeldeinformationen
  - `fs-extra` & `zlib`: Dateisystemoperationen und Kompression

## 2. Architektur

### Main Process (`public/electron.js`)
Der Main Process steuert den Lebenszyklus der Anwendung und native Funktionen:
- **Fenstermanagement**: Hauptfenster, Splash Screen, Tray-Icon und separate WebView-Fenster.
- **IPC Kommunikation**: Umfangreiche Handler für Datenbankzugriffe, Dateisystemoperationen und Systeminteraktionen.
- **Auto-Update**: Integration von `electron-updater`.
- **Power Monitor**: Reagiert auf System-Suspend/Resume (wichtig für Session-Erhalt).
- **macOS Optimierungen**: Spezifische Garbage Collection und Cache-Bereinigung für WebViews.

### Renderer Process (`src/`)
Die Benutzeroberfläche basiert auf React und ist modular aufgebaut:
- **`App.js`**: Hauptkomponente, verwaltet den globalen State, Shortcuts und WebViews.
- **`SettingsContext.js`**: Verwaltet App-Einstellungen, Navigations-Buttons und Custom Apps.
- **`WebViewContainer.js`**: Wrapper für die Electron `<webview>` Tags mit Zoom- und Navigationssteuerung.
- **`DatabaseService.js`** (via IPC): Schnittstelle zur SQLite-Datenbank.

### Datenhaltung
1.  **Settings**: Gespeichert in `electron-store` (JSON) und SQLite.
2.  **Credentials**: E-Mail, Passwörter für Dienste werden sicher im System-Keychain via `node-keytar` abgelegt.
3.  **Secure Storage**: Verschlüsselte Speicherung von Dokumenten (AES-Verschlüsselung mit komprimierten Inhalten).

## 3. Kernfunktionen & Besonderheiten

### WebView-Architektur
- **Partitionierung**: Nutzt `persist:main` um Sessions (Cookies, LocalStorage) über App-Neustarts hinweg zu erhalten.
- **Injection**: Injeziert `webview-preload.js` um Webseiten-Shortcuts abzufangen und an den Main Process zu senden.
- **Zoom-Steuerung**: Individueller Zoom pro WebView, globaler Zoom und Navbar-Zoom.

### BigBlueButton / Greenlight 3
Der BBB-Server läuft auf Greenlight 3 (React-SPA) statt Greenlight 2 (Rails):
- Loginseite: `https://bbb.bbz-rd-eck.de/signin` (vorher `/b/signin`) — `URLS.BBB_SIGNIN`.
- Räume: `https://bbb.bbz-rd-eck.de/rooms/<friendly-id>` bzw. `/rooms/<friendly-id>/join` (vorher `/b/<friendly-id>`).
- **Konferenzen laufen seit 2.6 in der App.** Greenlight 3 wechselt per
  `window.location.replace(joinUrl)` im selben Tab zur Konferenz
  (`/bigbluebutton/api/join?…` → `/html5client/…`), die Konferenz läuft also im
  BBB-Tab. BBB-Links aus anderen Apps (z. B. Moodle) öffnen per `window.open`
  ein App-Popup (`webview.html`). Bis 2.5 wurden Konferenzen an den
  System-Browser übergeben (`externalLinks.js`), weil die Bildschirmfreigabe
  in Electron fehlte — siehe „Bildschirmfreigabe“ unten.
- Login-Wächter und Auto-Login greifen in der Konferenz nicht: der Wächter
  prüft nur `/signin` und die Startseite `/`, die Injection liefert auf
  `/html5client/…` `NO_FORM`.
- Weil Greenlight 3 eine SPA ist, feuert beim Ab-/Anmelden kein `dom-ready`.
  Der Auto-Login wird deshalb zusätzlich bei `did-navigate`/`did-navigate-in-page`
  auf die `/signin`-Route ausgelöst (`WebViewContainer.js`).

### Bildschirmfreigabe (`public/services/ScreenShare.js`)
Electron lehnt `navigator.mediaDevices.getDisplayMedia()` ab, solange kein
`session.setDisplayMediaRequestHandler` gesetzt ist — Jitsi, BBB und die
schul.cloud-Videofunktion konnten in der App deshalb nie den Bildschirm teilen
(Kamera/Mikrofon gingen, weil Electron diese Berechtigungen ohne eigenen
Handler selbst erteilt).
- `ScreenShare.installAll()` setzt den Handler in `app.on('ready')` auf
  `defaultSession`, `persist:main` und jede später erzeugte Session
  (`session-created`). Gilt damit für WebContentsViews, `<webview>` in
  Popup-Fenstern und alle übrigen Fenster.
- Die Freigabe wird **automatisch erlaubt**; der Nutzer wählt in einem eigenen
  Fenster (`public/screen-picker/`, modal zum anfragenden Fenster) zwischen
  „Gesamter Bildschirm" und einzelnem Fenster. Das Fenster ist bewusst ohne
  React gebaut (Sandbox, strikte CSP, Bridge `window.screenPicker`).
- **Windows:** Option „Computerton mitübertragen" (`audio: 'loopback'`), nur
  wenn die Seite Ton anfragt. Laut Electron-Doku gibt es Loopback nur unter
  Windows. Loopback nimmt den gesamten Systemton auf — auch die Konferenz
  selbst, daher der Echo-Hinweis im Dialog.
- **macOS:** braucht die Systemberechtigung „Bildschirm- & Systemaudioaufnahme"
  (ältere Versionen: „Bildschirmaufnahme"). Fehlt sie, löst der erste Versuch
  die macOS-Abfrage aus (Flag `screenShare.macPermissionRequested` im
  electron-store), jeder weitere zeigt einen Hinweis mit Direktlink in die
  Systemeinstellungen. Nach dem Erteilen muss die App neu gestartet werden.
  `useSystemPicker` wird bewusst nicht genutzt (experimentell, nur macOS 15+,
  bekannte Hänger).
- **Linux/Wayland** (`XDG_SESSION_TYPE=wayland` und `WAYLAND_DISPLAY`): Apps
  dürfen Bildschirme/Fenster dort nicht selbst auflisten. `getSources` öffnet
  den Systemdialog (xdg-desktop-portal/PipeWire) und liefert die eine
  gewählte Quelle — das eigene Auswahlfenster entfällt dann.
- **Linux/X11:** eigenes Auswahlfenster wie unter Windows.
- Abbrechen (Escape, „Abbrechen", Fenster schließen) lehnt mit `AbortError` ab;
  Jitsi wertet das als Abbruch durch den Nutzer.
- Seit 2.6 bleiben alle Konferenzen in der App (BBB im BBB-Tab, Jitsi/
  `meet.stashcat.com` und `stash.cat/l/…` im App-Popup). Das Popup
  (`webview.html`) sendet dafür denselben Chrome-User-Agent wie die
  App-Ansichten: mit „Electron/…“ im UA schalten ältere Jitsi-Versionen auf
  einen eigenen Electron-Bildschirmdialog um, und BBB prüft den Browser gegen
  eine Liste.

### Zugangsdaten im Schlüsselbund (`CredentialStore.js`)
Alle Felder eines Service liegen in **einem** Keychain-Eintrag als JSON
(Account `credentials`), nicht mehr in acht Einzel-Einträgen. Grund: macOS
fragt die Freigabe pro Eintrag ab — vorher also bis zu acht Dialoge, die sich
durch parallele `Promise.all`-Ladevorgänge auch noch gleichzeitig stapelten.

- `public/services/CredentialStore.js` ist der **einzige** Ort, der `keytar`
  direkt benutzt. Alles andere (electron.js, DatabaseService) geht darüber.
- Die IPC-Schnittstelle (`{service, account}`) bleibt unverändert — im
  Renderer musste nichts angepasst werden.
- **Migration**: Fehlt das Bündel, werden die Alt-Einträge einmalig
  sequenziell gelesen und zusammengefasst. Sie werden bewusst *nicht*
  gelöscht (Sicherheitsnetz); nur `remove()` räumt den jeweiligen Alt-Eintrag
  mit weg, damit gelöschte Zugangsdaten nicht wieder auftauchen.
- **Zwei Fallstricke**, die beim Ändern leicht wieder reinrutschen:
  1. Lesen–Ändern–Cache-Schreiben muss **ohne `await` dazwischen** ablaufen.
     Bei parallelen `set()`-Aufrufen bekommen sonst alle denselben Ausgangs-
     stand und überschreiben sich gegenseitig — am Ende überlebt nur das
     zuletzt gespeicherte Feld.
  2. Schreibvorgänge sind pro Service **verkettet** (`writeQueue`) und
     schreiben den Cache-Stand zum Ausführungszeitpunkt, nicht einen
     Schnappschuss. Sonst kann ein langsamer älterer Write einen neueren
     überholen.
- **Nicht gelöst**: Dass die Abfrage überhaupt erscheint, liegt an der
  fehlenden Code-Signatur des macOS-Builds (`build.mac` hat keine `identity`,
  kein `hardenedRuntime`, keine Notarisierung, keine `CSC_*`-Secrets in
  `release.yml`). Ohne stabile Developer-ID sieht macOS nach jedem Update
  eine andere App, die Keychain-ACL greift nicht mehr und selbst „Immer
  erlauben" hält nicht. Behebbar nur per Signierung + Notarisierung.

### Login-Wächter (`LOGIN_WATCHERS` in `WebViewContainer.js`)
**Ein** Timer prüft ab dem Mount alle 2,5 s, ob eine App noch eine Loginmaske
zeigt, und stösst dann die Injection an. Er läuft bewusst unabhängig von
`dom-ready`.

Vorher gab es fünf einzelne Intervalle, die erst *im* `dom-ready`-Handler
gestartet wurden. Wurde das Ereignis verpasst oder lief die erste Injection zu
früh (Maske noch nicht gerendert), existierte überhaupt kein Wiederholungs-
mechanismus — der Login blieb bis zum nächsten ausdrücklichen Reload liegen.
Das war die Ursache von „läuft, aber oft erst nach manuellem Reload".

Beim Ändern beachten:
- **`loginAttempts` mit zurücksetzen**, solange eine Loginmaske sichtbar ist.
  Sonst brauchen Läufe, die gar kein Formular vorgefunden haben, das Budget
  von `MAX_LOGIN_ATTEMPTS` (3) auf, und die App gibt für den Rest der Sitzung
  auf, ohne je einen echten Loginversuch gemacht zu haben.
- **`failedLogins` stoppt den Wächter** — nur so hört er bei tatsächlich
  falschen Zugangsdaten auf.
- **`submitAttempts` ist die eigentliche Bremse.** `loginAttempts` wird vom
  Wächter jeden Tick genullt, `MAX_LOGIN_ATTEMPTS` greift für überwachte Apps
  also nie. `submitAttempts` zählt nur *tatsächlich abgeschickte* Anmeldungen,
  wird vom Wächter nicht angefasst und stoppt nach `MAX_SUBMIT_ATTEMPTS` (5).
  Ohne das feuert die App bei falschem Passwort alle 2,5 s eine Anmeldung —
  Keycloak (Schulportal) und ADFS sperren dann das Konto.
  Zurückgesetzt wird der Zähler, wenn die Loginmaske verschwunden ist, sowie
  bei Reload und System-Resume.
- **Ein überholter Auslöser wird vorgemerkt, nicht verworfen**
  (`injectionRerunRef`). Der erste Schlüsselbund-Zugriff kann auf macOS
  minutenlang am Systemdialog hängen; verworfene Auslöser in dieser Zeit
  bedeuten verlorene Loginversuche.
- **Sperrzeiten gehören in den Speicher, nicht in `localStorage`.** Die
  WebUntis-Sperre lag früher dort und überlebte den App-Neustart — sie
  blockierte den Auto-Login dann selbst bei frisch dastehender Loginmaske.
- **Eine Sperre darf nur nach einem ERFOLGREICHEN Versuch gesetzt werden.**
  Das WebUntis-Skript meldete `SUCCESS`, sobald der Button geklickt war — ein
  fehlgeschlagener Login verbrannte damit drei Minuten, in denen gar nichts
  passierte. Jetzt wird geprüft, ob die Loginmaske verschwunden ist
  (`STILL_ON_LOGIN`), und ein ausdrückliches Reload hebt die Sperre auf.
- **Kein `window.location.reload()` im injizierten Skript.** Der Reload rennt
  dem Rückgabewert davon: wird das Dokument abgeräumt, bevor
  `executeJavaScript` auflöst, hängt die Injection bis `INJECTION_STALE_MS`
  (45 s) und alle Wiederholungen in dieser Zeit laufen ins Leere.

### Fokus-Schutz bei der Credential-Injection
Symptom, wenn das fehlt: Der Cursor springt in WebViews immer wieder aus
Textfeldern heraus, Eingaben sind praktisch unmöglich. Ursache sind die
periodischen Login-Checks (alle 2–5 s), die bei fehlerhafter „eingeloggt?"-
Erkennung dauerhaft weiterlaufen und dabei Felder befüllen und `focus()` rufen.
Schutzmechanismen:
1. `injectCredentials` bricht ab, wenn der Nutzer gerade tippt (`USER_IS_TYPING_JS`:
   fokussiertes editierbares Element **mit** Inhalt; ein leeres autofokussiertes
   Loginfeld zählt nicht, sonst blockiert es den Auto-Login).
2. `__bbzSafeFocus` (`SAFE_FOCUS_HELPER_JS`) fokussiert ein Feld nur, wenn nicht
   gerade woanders geschrieben wird.
3. Pro App läuft immer nur **eine** Injection gleichzeitig (`injectionInFlight`).
4. Login-Erkennung prüft **sichtbare** Elemente statt Seitentext. Konkret ersetzt:
   `document.body.textContent.includes('Verschlüsselungskennwort')` (schul.cloud)
   und `document.querySelector('form')` (WebUntis) — beide treffen auch die
   eingeloggte Oberfläche.
5. `ViewManager.show()` fokussiert die View nicht erneut, wenn sie bereits aktiv
   und sichtbar ist; `_applyBounds()` überspringt unveränderte Bounds. Der
   Renderer hängt den show/hide-Effekt nur an der App-ID, nicht am
   `activeWebView`-Objekt (das bei jeder Navigation neu erzeugt wird).

### Selbstheilung der WebContentsViews (`WebViewContainer.js`)
Drei Mechanismen, die alle ohne Zutun des Nutzers laufen. Sie ersetzen das,
wofür man vorher von Hand neu laden musste.

1. **Ladefehler wiederholen.** `did-fail-load` und `render-process-gone` kamen
   vom `ViewManager` schon immer im Renderer an, ausgewertet hat sie niemand:
   schlug der erste Ladeversuch fehl (Netz beim Start noch nicht oben, kurzer
   Aussetzer, überlasteter Server), stand die Ansicht bis zu einem Reload durch
   den Nutzer auf der Chromium-Fehlerseite. Jetzt wird nach 3 s / 10 s / 30 s /
   60 s und danach alle 5 Minuten erneut geladen; das `online`-Ereignis zieht
   den nächsten Versuch sofort vor. Unterrahmen (`isMainFrame === false`) und
   `ERR_ABORTED` (-3, kommt von eigenen Navigationen) zählen nicht.
2. **Leer gebliebene Seiten.** 6 s nach `did-stop-loading` wird geprüft, ob das
   Dokument praktisch leer ist (kein Text, < 5 Elemente) — das passiert, wenn
   eine SPA nicht gebootet hat. Höchstens `MAX_BLANK_RELOADS` (3) Anläufe mit
   30 s Abstand. Chromium-Fehlerseiten fallen hier *nicht* hinein, die haben
   Text; um die kümmert sich Punkt 1.
3. **Stille Sitzungsverluste (Outlook).** OWA verliert seine Sitzung, ohne eine
   Loginmaske zu zeigen: die Oberfläche bleibt stehen, aktualisiert nichts mehr
   und der Login-Wächter findet nichts, worauf er reagieren könnte. Jede Minute
   fragt deshalb ein `HEAD /owa/` (`redirect: 'manual'`) den Server: eine
   abgelaufene Sitzung antwortet mit 401/403/440 oder einer Umleitung
   (`opaqueredirect`). Zwei Treffer hintereinander lösen einen Reload aus.
   Zusätzlich wird Outlook nach `WCV_MAX_AGE_MS` (20 min) ohne erfolgreichen
   Ladevorgang aufgefrischt — im Hintergrund nach 20 min, als aktive App erst
   nach 40 min, und beim Wechsel auf die App wird das Alter ebenfalls geprüft.

4. **Weisse Seite nach einem Reload im Verborgenen.** `_applyBounds()`
   überspringt unveränderte Bounds (Schutz gegen den springenden Cursor). Wird
   das Dokument einer *unsichtbaren* View ersetzt, bekommt der neue Renderer
   beim Sichtbarwerden deshalb weder Bounds noch Resize und liefert nie ein
   Bild — die App stand als weisse Fläche da, bis der Nutzer von Hand neu lud.
   Beim allerersten `show()` fiel das nie auf, weil `appliedBounds` dort noch
   `null` ist und `setBounds()` damit erzwungen wird.
   `ViewManager.show()` setzt die Bounds jetzt bei jedem Wechsel von unsichtbar
   auf sichtbar neu; wurde das Dokument im Verborgenen ersetzt
   (`_markDocumentReplaced` aus `navigate`/`reload`/`reloadAll`), erzwingt
   `_forceRepaint()` zusätzlich eine echte Grössenänderung — ein `setBounds()`
   mit identischem Rechteck kann intern folgenlos bleiben.
   Zusätzlich prüft der Renderer 1,2 s nach dem Wechsel auf eine App, ob
   wirklich etwas zu sehen ist, und lädt sonst sofort nach.

Beim Ändern beachten:
- **Automatische Reloads unsichtbarer Ansichten sind heikel.** Bei „leere
  Seite" wird deshalb nur vorgemerkt (`pendingReloadRef`) und beim Wechsel auf
  die App nachgeholt: Chromium darf Hintergrundseiten verwerfen und stellt sie
  beim Sichtbarwerden selbst wieder her — ein Reload von aussen nimmt ihm das
  aus der Hand und bringt nichts, gesehen wird die Seite ohnehin erst beim
  Wechsel.
- **Der Leer-Test muss `document.readyState` prüfen.** Ohne das würde der
  Wechsel auf eine gerade ladende App deren Ladevorgang abschiessen.
- **Alter zählt ab `did-finish-load`/`did-navigate`, nicht ab
  `did-navigate-in-page`.** Eine Hash-Navigation innerhalb der SPA beweist
  keine lebende Verbindung — würde sie mitzählen, gälte ein toter Outlook als
  frisch, solange der Nutzer darin herumklickt.
- **`hasUnsavedText` prüft nur `contenteditable` und `<textarea>`.** Das trifft
  eine offene E-Mail in OWA. Nähme man auch `<input>` dazu, würde ein einziges
  Zeichen im Suchfeld den Reload dauerhaft blockieren.
- **`autoReloadWcv` setzt `failedLogins` und `submitAttempts` NICHT zurück.**
  Sonst gäbe ein automatischer Reload bei falschen Zugangsdaten alle 20 Minuten
  die nächste Runde Anmeldeversuche frei. Nur ausdrückliche Nutzeraktionen
  (Reload-Taste, Aufwachen aus dem Standby) dürfen das.
- **`WCV_MAX_AGE_MS` enthält bewusst nur Outlook.** WebUntis wird beim Aufwachen
  ohnehin ausdrücklich neu geladen, und ein Hintergrund-Reload während der
  Eingabe des Bestätigungscodes würde die Anmeldung abwürgen.
- **Die Ansichten werden gestaffelt erzeugt** (`WCV_CREATE_STAGGER_MS`, 250 ms).
  Vorher starteten alle elf Ladevorgänge im selben Tick und bremsten sich
  gegenseitig aus — einzelne blieben auf halber Strecke stehen. Das war die
  Ursache von „schul.cloud lädt nicht zuverlässig, nach einem Reload dann schon".

### BBZ Chat: falsches Verschlüsselungskennwort
Jeder `POST /api/login` legt serverseitig **ein neues Gerät in schul.cloud** an.
Vorher galt jede Fehlerantwort als „vorübergehend" und der Login-Wächter stiess
sie alle 2,5 s erneut an — bei falschem Verschlüsselungskennwort hiess das:
Spinner bleibt stehen, und in schul.cloud stapeln sich dutzende Geräte.

- Der injizierte Code liefert jetzt `{state, status, body}` statt eines Strings.
  Nur so lässt sich ein abgelehntes Kennwort von einer Serverstörung
  unterscheiden.
- **Die Antwort vollständig parsen, nur für den Renderer kürzen.** Bis 2.6.1
  wurde der Antworttext schon *vor* `JSON.parse` auf 500 Zeichen gekürzt. Eine
  erfolgreiche Antwort (`{token, user}`, das Token allein ~500 Zeichen) war
  dann kein gültiges JSON mehr und galt als `NO_TOKEN` → „Anmeldedaten
  abgelehnt“, obwohl schul.cloud die Anmeldung angenommen und ein Gerät
  angelegt hatte. Aufgefallen ist das erst, als Neustarts des Chat-Servers
  (ohne `SESSION_SECRET` gelten Tokens nur bis zum Neustart) eine frische
  Anmeldung erzwangen.
- **4xx (ausser 408/429) und „Antwort ohne Token" sind endgültig.**
  `stopBbzChatAutoLogin` setzt `failedLogins`, blendet das Overlay aus und zeigt
  einen dauerhaften Hinweis auf das Verschlüsselungskennwort.
- **`MAX_BBZCHAT_LOGIN_CALLS` (3) begrenzt auch die vorübergehenden Fälle.**
  Absichtlich viel niedriger als `MAX_SUBMIT_ATTEMPTS` — der Preis eines
  Fehlversuchs ist hier ein Geräteeintrag, kein blosser Log-Eintrag.
  Zurückgesetzt wird er erst, wenn der Login-Wächter keine Anmeldemaske mehr
  sieht — **nicht** schon beim Speichern des Tokens. Verwirft die App den Token
  beim Start wieder (privater Schlüssel lässt sich mit dem angegebenen Kennwort
  nicht entsperren), stünde sonst wieder ein volles Budget bereit und die
  Geräteliste wüchse in Endlosschleife weiter. Ausserdem zurückgesetzt bei
  Reload und beim Aufwachen aus dem Standby.
- **„Sitzung gilt, Anmeldemaske steht trotzdem da" ist ein eigener Zustand.**
  Der Wächter meldet dafür `'STALE_SESSION'` statt `false`, und die Antwort
  darauf ist ein **Reload, keine Anmeldung** — die Sitzung ist ja gültig, ein
  weiterer `/api/login` legt nur ein zusätzliches Gerät an. Entsteht nach dem
  Aufwachen: die App prüft ihren Token beim Start, das Netz ist noch nicht
  zurück, sie landet auf der Anmeldemaske und bleibt dort. Vorher meldete der
  Wächter hier „nichts zu tun" und der Nutzer sass bis zu einem Reload von Hand
  vor dem Formular.
  Höchstens `MAX_STALE_SESSION_RELOADS` (3) Versuche: hilft ein Reload nicht,
  liegt es an der Webanwendung.
  **Der Probe-Wrapper des Wächters muss Strings durchreichen** (`state`) und
  darf sie nicht mit `!!` zu `true` machen — sonst würde genau dieser Fall als
  „anmelden!" behandelt. Wahrheitswerte und DOM-Elemente (Nextcloud liefert
  ein Element) werden weiterhin im Seitenkontext zu `true`/`false`, weil ein
  Element nicht über die IPC-Grenze passt.
- **Nach `resume` wird erst geladen, wenn das Netz da ist.** `powerMonitor`
  meldet `resume`, sobald der Rechner läuft — WLAN und VPN brauchen danach noch
  Sekunden. Sofort neu zu laden lässt die Webanwendungen in einen Halbzustand
  starten (siehe `'STALE_SESSION'`). Gewartet wird auf `online`, danach noch
  `RESUME_SETTLE_MS` (2 s) für die Namensauflösung, höchstens aber
  `RESUME_NETWORK_TIMEOUT_MS` (30 s).
- **Geänderte Zugangsdaten geben den Auto-Login wieder frei.** `failedLogins`
  bleibt sonst für die ganze Sitzung stehen — richtig so, sonst legt jeder
  Fehlversuch ein weiteres Gerät an. Wer daraufhin das Verschlüsselungskennwort
  korrigiert, kam bisher aber erst nach einem Neustart weiter. Der periodische
  Zugangsdaten-Check vergleicht deshalb eine Prüfsumme (`fnv1a`, kein Klartext)
  und hebt die Sperre bei einer Änderung auf.
- **`bbzChatOverlayGaveUpRef` gegen den Dauer-Spinner.** Nach
  `BBZ_CHAT_OVERLAY_TIMEOUT_MS` (30 s) wird das Overlay ausgeblendet, damit der
  Nutzer die Seite darunter sieht. Ohne das Merkzeichen blendet der Wächter es
  2,5 s später wieder ein und es flackert dauerhaft.
- **Der Wächter blendet das Overlay auch dann aus, wenn er wegen
  `failedLogins` aussteigt.** Sonst schaut der Nutzer auf einen Ladekreis,
  hinter dem gar nichts mehr passiert.
- **Der schul.cloud-Sichtbarkeitseffekt darf bei fehlenden Zugangsdaten nicht
  vorzeitig aussteigen.** War die Ansicht gerade ausgeblendet (Overlay stand
  noch) und fiel `hasBbzChatCredentials` danach auf false, blieb sie für den
  Rest der Sitzung unsichtbar — und ein Reload half nicht, weil das Problem gar
  nicht die Seite war.

### Echter Reload statt Fragment-Navigation (`ViewManager.navigate`)
`forceReloadWcv` navigiert Outlook/WebUntis auf ihre konfigurierte URL
(`…/owa/#path=/mail`, `…#/basic/login`). Steht die View schon auf derselben
Adresse und unterscheidet sich nur das Fragment, macht Chromium aus `loadURL()`
eine Navigation **innerhalb** des Dokuments: nur `did-navigate-in-page`, die SPA
wechselt die Route, nichts wird neu geladen (in Electron nachgestellt). Damit
waren Reload-Taste, Resume-Handler und die gesamte Outlook-Selbstheilung
wirkungslos — „Reload bringt nichts, nur App-Neustart hilft“.
`ViewManager.navigate()` lädt in dem Fall jetzt mit `reloadIgnoringCache()`.

### Outlook: Keep-alive und Wiederverbinden
- **Keine Hintergrund-Drosselung** (`WCV_NO_BACKGROUND_THROTTLING`, nur
  Outlook): Chromium drosselt verborgene Seiten auf einen Timer pro Minute; OWA
  hält seine Serververbindung über solche Timer am Leben.
- **Keep-alive** ist der minütliche `HEAD /owa/` aus `WCV_HEALTH_PROBES`. Er
  läuft mit den Sitzungscookies und erkennt zugleich den Sitzungsverlust
  (Web Application Proxy antwortet dann mit 307 auf ADFS).
- **Wiederverbinden** (`reconnectApps`, `WCV_RECONNECT_APPS`) bei
  1. Zeitsprung zwischen zwei Gesundheitschecks > `SLEEP_GAP_MS` (Standby
     ohne `resume`, z. B. Windows Modern Standby),
  2. Netz zurück nach > `OFFLINE_RECONNECT_MS` offline.
  Ohne Netz wird auf `online` gewartet. Kein doppelter Reload, wenn `resume`
  oder ein anderer Ladevorgang seit dem Ereignis schon neu geladen hat;
  ungespeicherter Text verschiebt den Reload.

### Hängende Ladevorgänge (weiße Fläche + Dauer-Ladebalken)
Hängt ein Ladevorgang an einem blockierenden Stylesheet/Skript, beantwortet die
Seite `executeJavaScript` **überhaupt nicht** (in Electron nachgestellt). Der
alte Leer-Test gab bei `readyState !== 'complete'` ohnehin nur `LOADING` zurück
und wartete ohne Zeitlimit — genau dieser Fall wurde nie behoben, und der
minütliche Gesundheitscheck blieb an einer hängenden View für **alle** Apps
stehen. Jetzt:
- Probe mit Zeitlimit (`BLANK_PROBE_TIMEOUT_MS`), Ergebnis `NO_RESPONSE`.
- **Hängt schon die Hauptanfrage**, kommt kein `did-navigate`, die View hat
  keine URL und kein Dokument — sie ist durchsichtig, man sieht darunter nur
  den React-Ladebalken auf dunklem Grund (so im Nutzer-Screenshot). Der Test
  stieg ohne URL früher sofort aus. Jetzt gilt das nach
  `STUCK_NO_DOCUMENT_MS` (10 s) als hängend (`NO_DOCUMENT`); ein `reload()`
  schickt die Anfrage neu und behebt es (in Electron nachgestellt).
- Läuft der Ladevorgang seit `STUCK_LOAD_MS` (ab dem ersten
  `did-start-loading`) und die Seite antwortet nicht oder zeigt nichts
  (`LOADING_BLANK`, nur sichtbare Elemente gezählt — schul.cloud hat ein
  Dutzend `<script>`/`<link>` im Body), wird neu geladen (unsichtbar:
  beim Wechsel auf die App). `autoReloadWcv` setzt den Ladebeginn zurück.

### Abdunkeln während des Auto-Logins
Die WebContentsView liegt nativ über dem React-Renderer, deshalb wird die
Abdunklung als `div#__bbz_autofill_dim` in die Seite gelegt (`dimOnJs`,
`pointer-events: none`, räumt sich nach 20 s selbst ab). Abgedunkelt wird erst
**nach** der Zugangsdaten-Prüfung in `injectCredentialsImpl` und nur, wenn der
Login-Wächter der App eine Maske sieht — sonst flackert die Loginseite bei
fehlenden Zugangsdaten jeden Wächter-Tick. Aufgehellt wird im `finally` von
`injectCredentials`. BBZ Chat hat sein eigenes Overlay und ist ausgenommen.

### Besondere "Quirks" & Workarounds
- **Session-Reloads**: Webseiten wie **Outlook (OWA)** und **WebUntis** benötigen einen expliziten Reload nach System-Resume (Sleep/Wake), da ihre Sessions sonst ablaufen oder einfrieren. Dies wird im Main Process (`powerMonitor`) behandelt.
  - **Nur `resume` löst den Reload aus, nicht `unlock-screen`.** Beide Ereignisse
    schickten früher dasselbe `system-resumed`. Jedes Entsperren des Bildschirms
    — auch ohne Standby — lud damit alle Apps neu und verwarf Formulareingaben
    und Scroll-Positionen. `unlock-screen` korrigiert jetzt nur noch die
    Fensterposition (Monitorwechsel während der Sperre).
  - Läuft eine Sitzung während eines langen Sperrbildschirms *ohne* Standby ab,
    fängt das der Login-Wächter ab: er prüft alle 2,5 s auf eine sichtbare
    Loginmaske — seit dem Outlook-Eintrag auch dort — und injiziert von sich aus.
  - **Zeigt die Seite gar keine Loginmaske, greift der Login-Wächter nicht.**
    Genau das ist bei OWA der Fall; dafür gibt es den Gesundheitscheck (siehe
    „Selbstheilung der WebContentsViews"). Auf `resume` allein ist ebenfalls
    kein Verlass: Windows-Modern-Standby meldet nicht immer ein `resume`.
- **Benutzer-Filterung**: In `App.js` (`filterNavigationButtons`) wird anhand der E-Mail-Domain (`@bbz-rd-eck.de`) unterschieden, ob der Nutzer Lehrer (alle Apps) oder Schüler (eingeschränkte Apps) ist. Schüler erhalten Zugriff auf: `schulcloud`, `moodle`, `nextcloud`, `twonote`, `webuntis`, `wiki`. Die `notenapp` ist nur für Lehrkräfte; CryptPad steht seit 2.6.2 im Apps-Menü und ist dort für alle sichtbar.
- **macOS Memory Management**: Implementiert eine aggressive Cache-Bereinigung für Bilder und WebViews, um Speicherlecks unter macOS zu verhindern.
- **Fenster-Sichtbarkeit**: `ensureWindowBoundsVisible` stellt sicher, dass Fenster nicht außerhalb des sichtbaren Bildschirmbereichs wiederhergestellt werden (z.B. bei Monitorwechsel).

### Sicherheit
- **Secure Delete**: Dateien werden vor dem Löschen mehrfach überschrieben (`secureDelete` in `electron.js`).
- **Verschlüsselte Dokumente**: Dateien können importiert, komprimiert, verschlüsselt und lokal gespeichert werden. Beim Öffnen werden sie temporär entschlüsselt und überwacht.

### UI & UX
- **Command Palette** (`Ctrl+Shift+P`): Schnellzugriff auf alle Funktionen.
- **Todo-System**: Integrierte Todo-Liste mit Kontextmenü-Support ("Als Todo hinzufügen").
- **Custom Apps**: Nutzer können eigene URLs als "Apps" hinzufügen.
- **Keyboard Shortcuts**: Umfangreiches System, das globale Shortcuts (`Ctrl+Shift+...`) und WebView-spezifische Shortcuts (`Ctrl+F`, `F5`) vereinheitlicht.

## 4. Konfiguration

Wichtige Konfigurationsdateien:
- **`src/utils/constants.js`**: Enthält alle statischen URLs, Fehlermeldungen, Timeouts und Konfigurationsobjekte. Hier sollten URL-Änderungen vorgenommen werden.
- **`src/context/SettingsContext.js`**: Definiert die Standard-Apps (`standardApps`) und Navigationsbuttons (`defaultSettings.navigationButtons`) mit deren Sichtbarkeit und Button-Varianten. Die `standardApps` erscheinen im "Apps"-Dropdown-Menü (`CustomAppsMenu.js`).
- **`src/theme.js`**: Definiert Farb-Paletten und Button-Varianten für Chakra UI. Jeder Navigationsbutton hat eine passende Farb-Variante (z.B. `nextcloud`, `moodle`, `blue`).
- **`src/components/AppIcon.js`**: Mappt Button-IDs auf SVG-Dateien in `assets/icons/`. Icons ohne Eintrag fallen auf `link.svg` zurück.
- **`package.json`**: Definiert Build-Konfigurationen für Electron Builder (Icons, AppIds, File Associations).

### Navigationsbuttons vs. Apps-Dropdown
- **Navigationsbuttons** (definiert in `SettingsContext.js` → `defaultSettings.navigationButtons`): Hauptleiste, immer sichtbar, haben WebViews im Hauptfenster mit Credential-Injection. Schlüssel: `schulcloud` (auch BBZ Chat via `useBbzChat`-Toggle), `moodle`, `bbb`, `outlook`, `nextcloud`, `twonote` (seit 2.6.3), `notenapp` (nur Lehrkräfte), `taskcards`, `webuntis`, `fobizz`, `wiki`, `schulportal`.
- **Apps-Dropdown** (`standardApps` + Custom Apps): Öffnen in separatem Fenster, keine automatische Credential-Injection. Enthält u.a. `MS Office` (https://m365.cloud.microsoft/apps/?auth=2) und `CryptPad` (bis 2.6.1 in der Leiste). Apps-Menü-Einträge laufen als `<webview>`, nicht als WebContentsView — eine ID darf deshalb nicht zugleich in `WCV_APPS` stehen. Für CryptPad läuft im `dom-ready` der Webviews `CRYPTPAD_POPUP_FIX_JS` (unterdrückt „Popups blockiert“).

## 5. Entwicklung

### Scripts
- `npm start`: Startet React im Browser (für UI-Dev).
- `npm run electron-dev`: Startet React und Electron parallel.
- `npm run build`: Baut die React-App.
- `npm run dist`: Erstellt Installationspakete für das aktuelle OS.
- `npm run release`: Baut und veröffentlicht (via GitHub Actions).

### Assets
Icons und Bilder liegen unter `assets/`. Es gibt spezifische Logiken für Tray-Icons (Windows vs. macOS/Linux) und Badges (Benachrichtigungs-Indikatoren).

## 6. Credential-Injection (Auto-Login)

Die automatische Anmeldung ist in `WebViewContainer.js` implementiert und wird an drei Stellen ausgelöst:
1. **`dom-ready`**: Initiale Prüfung + periodischer 5s-Intervall-Check.
2. **`did-navigate`**: Prüfung nach jeder Seitennavigation.
3. **`injectCredentials()`**: Der eigentliche Injection-Code (Switch-Statement nach Button-ID).

### Unterstützte Dienste und Login-Flows

| Dienst | Ablauf |
|--------|--------|
| **BigBlueButton** | Greenlight 3: Auf der Startseite `/` (dorthin leitet eine abgelaufene Sitzung um, `/rooms` → `/`) erst den sichtbaren „Anmelden“-Button klicken (`btn-brand`, keine ID; ein zweiter steckt versteckt im Mobilmenü). Danach auf `/signin`: `#signInFormEmail` + `#signInFormPwd` → `button[type="submit"]` im Formular. Werte über den nativen `value`-Setter + gebubbletes `input`-Event (react-hook-form ignoriert direkt gesetzte `.value`). Alte Greenlight-2-Selektoren (`#session_email`/`#session_password`/`.signin-button`) bleiben als Fallback. |
| **Outlook** | `#userNameInput` + `#passwordInput` → `#submitButton` (ADFS) |
| **Nextcloud** | Klick auf `a[href*="user_saml/saml/login"]` ("BBZ ADFS") → dann wie Outlook (ADFS) |
| **Moodle** | `input#username` + `input#password` → `button#loginbtn` |
| **schul.cloud** | E-Mail-Schritt: `input#email` (seit dem Angular-20-Relaunch, vorher `input#username`; `SCHULCLOUD_EMAIL_SELECTOR`) → Button „Mit E-Mail fortfahren“ (`.text-button-primary`). **Nicht** `button[type=submit]` nehmen — „Anmeldung mit QR-Code“ und „Hier registrieren“ sind ebenfalls Submit-Buttons. Danach `input[type="password"]`. |
| **Wiki** | Auto-Login **vorübergehend abgeschaltet** (`AUTO_LOGIN_DISABLED`, Umstellung auf LDAP). Der Handler bleibt im Code. |
| **BBZ Chat** | Direkter API-Call: `fetch('/api/login', {email, password, securityPassword})` → Token in `localStorage('schulchat_token')` speichern → `webview.reload()`. Umgeht die React-19-Login-Form komplett. Webview-ID ist `schulcloud` (URL-Erkennung via `chat.bbz-rd-eck.com`). |
| **WebUntis** | Periodenbasiert, eigene Selektor-Logik |
| **Schulportal** | Keycloak: `input#username` + `input#password` → `input#kc-login` |
| **NotenApp** | `https://noten.bbz-rd-eck.com`, serverseitiges Formular `form[action="/login"]`: `username` = Lehrerkürzel aus dem **WebUntis-Login** (`webuntisEmail`), `password` = normales Passwort, `angemeldet_bleiben` angehakt, `requestSubmit()`. Ohne WebUntis-Login keine Anmeldung. Fehlversuch erkennt man an `p.err` („Benutzername oder Passwort ist falsch.“) — nach einem eigenen Versuch stoppt der Auto-Login mit Meldung (Kontosperre vermeiden). |
| **Twonote** | `https://twonotes.bbz-rd-eck.com`, Notizbuch-App des BBZ (Ersatz für OneNote), für alle. LDAP wie Moodle: Schul-E-Mail (klein) + Schulpasswort. Skript und Wächter in `src/utils/twonoteLogin.js`. Abgemeldet zeigt die Kopfleiste `button.account` mit aria-label „Anmelden“; in breiter Ansicht öffnet er erst das Konto-Menü (`[data-menu="konto"] button[data-konto="open"]`), schmal gleich `dialog.accountdialog` mit `username`/`password`. Twonote lädt beim Anmelden keine Seite neu, das Skript wartet deshalb selbst auf das Ergebnis (Fenster zu = angemeldet). „Benutzername oder Passwort falsch“, „Kein Twonote-Konto“ und „Zu viele Versuche“ (`[role="alert"]`) stoppen den Auto-Login mit Meldung. Offline fehlt der Knopf, dann passiert nichts. Läuft die Sitzung ab, steht wieder „Anmelden“ da und der Wächter meldet neu an. Gleiche Logik in der mobilen App. |

**Nicht (mehr) unterstützt:** Für `handbook`, `antraege` und `office` existierten
Handler, die nie erreichbar waren — die Dropdown-App „Handbuch" hat die ID
`Handbuch` (also `handbuch`, nicht `handbook`), `antraege` gibt es gar nicht, und
`office` ist kein Navigationsbutton (die Dropdown-App heißt `MSOffice`). Die
Handler wurden entfernt. Soll das Handbuch tatsächlich automatisch angemeldet
werden, ist das eine bewusste Entscheidung: es würde erstmals ADFS-Zugangsdaten
an `viflow.bbz-rd-eck.de` senden.

Die Credentials (E-Mail, Passwort) werden aus dem System-Keychain (`keytar`) geladen. Nextcloud verwendet dieselben Zugangsdaten wie Outlook (ADFS-Domain-Login). BBZ Chat nutzt zusätzlich das `schulcloudEncryptionPassword` (Fallback: Hauptpasswort).

### BBZ Chat / schul.cloud Umschaltung
Der `schulcloud`-Navigationsbutton kann zwischen schul.cloud und BBZ Chat umgeschaltet werden (`useBbzChat`-Toggle in Einstellungen). Die Webview-ID bleibt `schulcloud`, die URL wird über `URLS.BBZ_CHAT` / `URLS.SCHULCLOUD` gesteuert. Die Credential-Injection erkennt den aktiven Dienst an der **tatsächlich angezeigten** URL (`getLiveURL()` → `view:getState` im Main-Prozess, Host `chat.bbz-rd-eck.com`), nicht am URL-Cache `wcvUrlsRef`.

**Warum nicht der Cache:** `wcvUrlsRef` wird nur aus `did-navigate` gefüllt. „🔃 App neu laden“ (Einstellungen) lädt nur das Hauptfenster neu; die WebContentsViews laufen weiter und navigieren nicht. Der Cache war danach leer, die Injection hielt BBZ Chat für schul.cloud, fand das E-Mail-Feld nicht (es hat keine `id`), füllte nur das Passwort aus und klickte alle 2,5 s auf „Anmelden“. Deshalb jetzt: (1) `seedWcvUrls` füllt den Cache beim Mount aus `view:getState`, (2) die schul.cloud-Formularlogik bricht auf dem Chat-Host ab (`onBbzChat`).

**Ablehnung durch den Server:** Neuere stashcat-chat-Server antworten auf `/api/login` mit `{ error, stage }` (`credentials`, `unlock`, `session`) und schreiben `[Login] /api/login fehlgeschlagen (…)` ins `server.log`. `describeBbzChatLoginError` zeigt Schritt und Servermeldung in der Stopp-Meldung an; die Meldung hat eine feste Toast-ID (`BBZ_CHAT_STOP_TOAST_ID`) und stapelt sich bei wiederholten Reloads nicht mehr.

**BBZ Chat Credential-Injection (Direkter API-Ansatz):**
Statt die React-19-Login-Form zu manipulieren (Fiber-Traversal, `__reactProps$`, native setter — alles fragil bei React 19), wird `POST /api/login` direkt per `fetch()` im Webview-Kontext aufgerufen. Der zurückgegebene Token wird in `localStorage('schulchat_token')` gespeichert und die Seite neu geladen. Die stashcat-chat App (https://github.com/dclausen01/stashcat-chat) erkennt den Token beim Start via `restoreToken()` und überspringt die Login-Seite.

**Wichtig — Race Condition bei `dom-ready`:**
Der `schulcloud`-Webview ruft `injectCredentials` direkt beim `dom-ready`-Event auf (wie alle anderen Apps). Zusätzlich läuft ein periodischer Check (alle 5s) als Fallback für Multi-Step-Flows (schul.cloud Verschlüsselungsseite). Der direkte Aufruf ist notwendig, weil der `useEffect` in `WebViewContainer.js` Dependencies hat, deren Änderung den `setInterval` cleart — und `dom-ready` feuert nicht erneut.

## 7. Bekannte Probleme / ToDos
- Die Erkennung von Benachrichtigungs-Badges für **schul.cloud** basiert auf Pixel-Analyse des Favicons (siehe `NOTIFICATION_CONFIG` in constants.js) und kann je nach Webseiten-Update fragil sein.
- Für **BBZ Chat** wird stattdessen `document.title` geparst (Pattern: `(N) BBZ Chat`). Der `update-badge` IPC-Handler akzeptiert sowohl Zahlen (BBZ Chat: Anzahl ungelesener Nachrichten) als auch Booleans (schul.cloud Legacy). Auf macOS wird `app.dock.setBadge()` für die Dock-Badge-Anzeige genutzt.
- PDF-Handling innerhalb von WebViews erfordert oft spezielle Konfiguration in `electron.js` (Plugins aktiviert).
