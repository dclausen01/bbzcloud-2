# macOS-App signieren und notarisieren

Stand: Anleitung vorbereitet. Der Umbau von `release.yml` folgt, sobald die
Secrets angelegt sind. Bis dahin baut der Mac-Job wie bisher ohne Signatur.

## Was es bringt

- Die App startet ohne Warnung von Gatekeeper. `xattr -cr` ist nicht mehr nötig.
- macOS erkennt die App nach einem Update als dieselbe App. Freigaben für den
  Schlüsselbund und die Bildschirmaufnahme bleiben deshalb erhalten (siehe
  `AGENT.md`, „Zugangsdaten im Schlüsselbund“).
- Automatische Updates funktionieren auch auf dem Mac. macOS setzt dafür eine
  signierte App voraus.

Gebraucht werden zwei Dinge:

1. **Der API-Schlüssel für App Store Connect** zum Notarisieren. Ihn gibt es
   schon aus dem Mobile-Repo.
2. **Ein Zertifikat „Developer ID Application“** zum Signieren. Es ist neu, und
   nur die Kontoinhaberin des Teams kann es anlegen.

Den Mac App Store nutzen wir nicht. Er verlangt die App-Sandbox, die Webviews,
Schlüsselbund und Bildschirmfreigabe stark einschränkt, und eine Prüfung jedes
Updates durch Apple.

## Was aus dem Mobile-Repo übernommen wird

GitHub-Secrets lassen sich nicht auslesen und nicht zwischen Repos kopieren. Die
Werte müssen also aus den Originalen kommen.

| Secret im Mobile-Repo | In bbzcloud-2 anlegen als | Woher der Wert kommt |
| --- | --- | --- |
| `ASC_KEY_ID` | `ASC_KEY_ID` | App Store Connect → Benutzer und Zugriff → Integrationen → App Store Connect API → Teamschlüssel, Spalte „Schlüssel-ID“ |
| `ASC_ISSUER_ID` | `ASC_ISSUER_ID` | dieselbe Seite, „Issuer-ID“ über der Tabelle |
| `ASC_KEY_P8_BASE64` | `ASC_KEY_P8_BASE64` | die gesicherte `.p8`-Datei, base64-kodiert, genau wie beim Mobile-Repo |
| `APPLE_TEAM_ID` | `APPLE_TEAM_ID` | developer.apple.com → Account → Membership details |

**Nicht übernehmen:** `IOS_DIST_CERT_P12_BASE64` und `IOS_DIST_CERT_PASSWORD`.
Das Zertifikat „Apple Distribution“ gilt nur für TestFlight und den App Store.
Eine Mac-App, die wir selbst verteilen, braucht „Developer ID Application“.

**Falls die `.p8`-Datei nicht mehr da ist:** Apple bietet sie nur einmal zum
Download an. Dann einen zweiten Teamschlüssel nur für die Desktop-App anlegen
(Rolle Admin oder Kontoinhaber nötig): Teamschlüssel → „+“, Name z. B. „GitHub
Actions BBZ Cloud Desktop“, Zugriff **App Manager**. Den alten Schlüssel nicht
widerrufen, sonst bricht der iOS-Upload im Mobile-Repo.

Der vorhandene Schlüssel hat den Zugriff App Manager oder Admin. Beides reicht
fürs Notarisieren.

## Neu: Zertifikat „Developer ID Application“

**Nur die Kontoinhaberin** kann Developer-ID-Zertifikate anlegen. Admin-Rechte
reichen nicht. Apple bietet Admins zwar ein „cloud-verwaltetes“
Developer-ID-Zertifikat an, das lässt sich aber nicht exportieren und deshalb
nicht in GitHub Actions nutzen.

Ein Zertifikat besteht aus zwei Teilen: dem privaten Schlüssel (geheim, bleibt
bei dem, der die Anfrage erstellt) und dem Zertifikat von Apple (nicht geheim).
Daraus ergeben sich zwei Wege.

### Weg A: Die Kontoinhaberin macht alles an ihrem Mac

1. **Anfrage erstellen:** Schlüsselbundverwaltung → Menü
   „Schlüsselbundverwaltung“ → „Zertifikatsassistent“ → „Zertifikat einer
   Zertifizierungsinstanz anfordern …“. E-Mail-Adresse und Name (z. B. „BBZ
   Cloud Developer ID“) eintragen, „Auf der Festplatte sichern“ wählen. Das
   ergibt eine `.certSigningRequest`-Datei.
2. **Zertifikat anlegen:** <https://developer.apple.com/account> → Certificates,
   IDs & Profiles → Certificates → „+“ → **Developer ID Application** →
   Continue → **G2 Sub-CA (Xcode 11.4.1 or later)** → Anfrage hochladen →
   Continue → Download. Die alte Zertifizierungsstelle läuft am 1. Februar
   2027 aus, deshalb G2.
3. **Exportieren:** Die heruntergeladene `.cer`-Datei doppelklicken. In der
   Schlüsselbundverwaltung unter „Meine Zertifikate“ erscheint „Developer ID
   Application: … (TEAMID)“ mit einem Dreieck davor, unter dem der private
   Schlüssel liegt. Rechtsklick → „Exportieren“ → Format „Persönlicher
   Informationsaustausch (.p12)“ → ein starkes Passwort vergeben.
4. **Kodieren:**

   ```bash
   base64 -i DeveloperID.p12 | pbcopy
   ```

   Der Inhalt der Zwischenablage ist der Wert für
   `MAC_DEVELOPER_ID_P12_BASE64`, das Passwort der Wert für
   `MAC_DEVELOPER_ID_PASSWORD`.

Alternativ legt Xcode das Zertifikat an: Settings → Accounts → Team →
„Manage Certificates …“ → „+“ → „Developer ID Application“. Danach wie in
Schritt 3 exportieren. Fehlt unter „Meine Zertifikate“ der private Schlüssel,
lässt sich keine `.p12` erzeugen. Dann Weg A von vorn oder Weg B.

### Weg B: Du erzeugst den Schlüssel, die Kontoinhaberin lädt nur hoch

Der private Schlüssel verlässt deinen Rechner nicht. Die Kontoinhaberin braucht
keinen Mac und bekommt nichts Geheimes. Geht mit `openssl` unter macOS, Linux
oder WSL.

1. **Schlüssel und Anfrage erzeugen:**

   ```bash
   openssl genrsa -out developer-id.key 2048
   openssl req -new -key developer-id.key -out developer-id.csr \
     -subj "/emailAddress=DEINE-E-MAIL/CN=BBZ Cloud Developer ID/C=DE"
   ```

2. `developer-id.csr` an die Kontoinhaberin schicken. Sie macht Schritt 2 aus
   Weg A mit dieser Datei und schickt dir die heruntergeladene
   `developerID_application.cer` zurück.
3. **`.p12` bauen** (die Verschlüsselungsoptionen sorgen dafür, dass der
   macOS-Schlüsselbund die Datei sicher einlesen kann):

   ```bash
   openssl x509 -inform DER -in developerID_application.cer -out developer-id.pem
   openssl pkcs12 -export -inkey developer-id.key -in developer-id.pem \
     -name "Developer ID Application" \
     -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1 \
     -out developer-id.p12
   ```

   `openssl` fragt nach einem Passwort. Das ist der Wert für
   `MAC_DEVELOPER_ID_PASSWORD`.
4. **Prüfen und kodieren:**

   ```bash
   # muss „Developer ID Application: … (TEAMID)“ zeigen
   openssl pkcs12 -in developer-id.p12 -nokeys | openssl x509 -noout -subject

   base64 -w0 developer-id.p12          # Linux/WSL
   base64 -i developer-id.p12 | pbcopy  # macOS
   ```

   Die Ausgabe ist der Wert für `MAC_DEVELOPER_ID_P12_BASE64`.

`developer-id.key` und `developer-id.p12` danach sicher aufbewahren, z. B. im
Passwortmanager, und vom Rechner löschen.

### Wichtig zum Zertifikat

- Gültig 5 Jahre. Pro Team gibt es höchstens 5 Developer-ID-Application-
  Zertifikate.
- Wer die `.p12` und das Passwort hat, kann Software im Namen des Teams
  signieren. Beides gehört nur in den Passwortmanager und in die GitHub-Secrets,
  nicht ins Repo, nicht in Chats, nicht in E-Mails.
- **Nicht leichtfertig widerrufen.** Apple kann damit auch schon verteilte
  Versionen sperren. Widerrufen nur, wenn der Schlüssel in falsche Hände geraten
  ist.

## Secrets in bbzcloud-2 anlegen

GitHub → `dclausen01/bbzcloud-2` → Settings → Secrets and variables → Actions →
„New repository secret“:

| Secret | Inhalt |
| --- | --- |
| `ASC_KEY_ID` | aus dem Mobile-Repo, siehe oben |
| `ASC_ISSUER_ID` | aus dem Mobile-Repo |
| `ASC_KEY_P8_BASE64` | aus dem Mobile-Repo |
| `APPLE_TEAM_ID` | aus dem Mobile-Repo |
| `MAC_DEVELOPER_ID_P12_BASE64` | neues Zertifikat als `.p12`, base64-kodiert |
| `MAC_DEVELOPER_ID_PASSWORD` | Passwort der `.p12` |

## Was der Workflow dann macht

Folgt, sobald die Secrets da sind. Geplant für den Job `build-mac` in
`.github/workflows/release.yml`:

| Secret | wird für electron-builder zu |
| --- | --- |
| `MAC_DEVELOPER_ID_P12_BASE64` | `CSC_LINK` |
| `MAC_DEVELOPER_ID_PASSWORD` | `CSC_KEY_PASSWORD` |
| `ASC_KEY_P8_BASE64` | Datei im Runner-Temp-Ordner, Pfad in `APPLE_API_KEY` |
| `ASC_KEY_ID` | `APPLE_API_KEY_ID` |
| `ASC_ISSUER_ID` | `APPLE_API_ISSUER` |
| `APPLE_TEAM_ID` | Prüfung, dass die App mit dem richtigen Team signiert ist |

Außerdem:

- `build.mac` in `package.json` bekommt eine Datei mit Berechtigungen
  (Entitlements). Hardened Runtime ist bei electron-builder Standard. Damit
  sperrt macOS Kamera und Mikrofon, solange die Berechtigungen dafür fehlen.
  Jitsi und BigBlueButton brauchen sie. Dazu kommen die Hinweistexte, die macOS
  beim ersten Zugriff auf Kamera und Mikrofon zeigt.
- electron-builder notarisiert die App für arm64 und x64 und heftet das Ticket
  an (Stapling). Das dauert meist ein paar Minuten pro Architektur, selten
  länger.
- Ein Prüfschritt kontrolliert die Signatur mit `codesign`, Gatekeeper mit
  `spctl` („Notarized Developer ID“) und das Ticket mit `stapler`.
- Fehlen die Secrets, etwa bei Pull Requests, baut der Job wie heute ohne
  Signatur und zeigt einen Hinweis. electron-builder signiert bei Pull Requests
  ohnehin nicht.
- README: Der `xattr`-Hinweis fällt mit der ersten signierten Version weg.

## Was sich für Nutzerinnen und Nutzer ändert

- **Einmal von Hand aktualisieren:** Wer eine unsignierte Version hat, bekommt
  die erste signierte nicht automatisch. Das liegt daran, dass macOS
  automatische Updates nur für signierte Apps zulässt. Also einmal das DMG
  herunterladen und die App im Programme-Ordner ersetzen. Danach laufen
  Updates automatisch.
- **Einmal Freigaben bestätigen:** Die signierte App ist für macOS eine neue
  App. Die Abfrage zum Schlüsselbund kommt noch einmal („Immer erlauben“
  wählen), ebenso die Berechtigung „Bildschirm- & Systemaudioaufnahme“. Danach
  bleiben beide über Updates hinweg erhalten.

## Checkliste fürs Gespräch mit der Kontoinhaberin

- [ ] Weg A oder B festlegen.
- [ ] Zertifikat „Developer ID Application“ (G2) anlegen.
- [ ] Weg A: `.p12` und Passwort auf sicherem Weg übergeben, z. B. als geteilter
      Eintrag im Passwortmanager. Weg B: nur die `.cer`-Datei zurückschicken.
- [ ] Unter developer.apple.com → Account prüfen, ob neue Vereinbarungen
      bestätigt werden müssen. Offene Vereinbarungen lassen die Notarisierung
      scheitern.
- [ ] Falls die `.p8`-Datei fehlt: neuen Teamschlüssel anlegen (siehe oben).

## Fehlerbilder

| Meldung im Lauf | Ursache |
| --- | --- |
| „skipped macOS code signing … cannot find valid "Developer ID Application" identity“ | `.p12` enthält ein anderes Zertifikat (z. B. Apple Distribution) oder keinen privaten Schlüssel |
| „MAC verification failed“ / „wrong password“ | `MAC_DEVELOPER_ID_PASSWORD` passt nicht zur `.p12` |
| Notarisierung: HTTP 401 | Key-ID, Issuer-ID und `.p8` gehören nicht zusammen, oder der Schlüssel wurde widerrufen |
| Notarisierung: HTTP 403, Hinweis auf „agreement“ | Die Kontoinhaberin muss neue Vereinbarungen bei developer.apple.com bestätigen |
| Notarisierung: Status „Invalid“ | Das Protokoll von Apple steht im Lauf. Meist ist eine Datei in der App nicht signiert. |
