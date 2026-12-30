// Twonote (https://twonotes.bbz-rd-eck.com): automatische Anmeldung.
//
// Twonote ist die Notizbuch-App des BBZ (Ersatz fuer OneNote). Es prueft
// gegen das LDAP der Schule, also mit Schul-E-Mail und Schulpasswort wie bei
// Moodle. Die App arbeitet zuerst auf dem Geraet; angemeldet wird nur fuer die
// Synchronisierung.
//
// Abgemeldet steht oben rechts der Knopf `button.account` mit aria-label
// "Anmelden" (angemeldet: "Konto: <Name>, <Rolle>"). In breiter Ansicht
// oeffnet er zuerst das Konto-Menue `[data-menu="konto"]` mit
// "Bei Twonote anmelden" (`button[data-konto="open"]`), in schmaler Ansicht
// gleich das Anmeldefenster `dialog.accountdialog`. Darin `username`,
// `password` und ein Submit-Knopf. Fehler stehen in `[role="alert"]`:
//   401 "Benutzername oder Passwort falsch"
//   403 "Kein Twonote-Konto"
//   429 "Zu viele Versuche – bitte kurz warten"
// Diese drei stoppen die automatische Anmeldung (Kontosperre vermeiden).
//
// Twonote laedt beim Anmelden keine Seite neu. Deshalb wartet das Skript
// selbst auf das Ergebnis, statt auf das naechste dom-ready zu hoffen.
// Ist der Server nicht erreichbar, fehlt der Knopf ganz: dann nichts tun.
//
// Dieselbe Logik steckt in der mobilen App (bbzcloud-mobil,
// lib/services/login/login_scripts.dart, `_twonote`).

// Login-Waechter: true, solange eine Anmeldung aussteht.
export const TWONOTE_LOGIN_WATCHER = `(function() {
                const d = document.querySelector('dialog.accountdialog');
                if (d && d.open && d.querySelector('input[name="password"]')) return true;
                const b = document.querySelector('button.account');
                return !!(b && b.getAttribute('aria-label') === 'Anmelden');
              })()`;

// Liefert { state, submitted, error }:
//   success   angemeldet (das Anmeldefenster ist zu)
//   invalid   Twonote lehnt ab (falsches Passwort, kein Konto, zu viele Versuche)
//   still     abgeschickt, aber kein eindeutiges Ergebnis (z. B. Serverfehler)
//   retry     Anmeldefenster nicht gefunden oder Eingabe nicht uebernommen
//   none      nichts zu tun (angemeldet oder offline)
// `after`: Es gab schon einen eigenen Versuch; eine dann noch stehende
// Ablehnung gilt als Antwort darauf.
export const buildTwonoteLoginJs = (user, pass, after) => `(async function() {
  const u = ${JSON.stringify(user)};
  const p = ${JSON.stringify(pass)};
  const after = ${after ? 'true' : 'false'};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (s) => document.querySelector(s);
  const shown = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const setVal = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const form = () => {
    const d = q('dialog.accountdialog');
    if (!d || !d.open) return null;
    const user = d.querySelector('input[name="username"]');
    const pw = d.querySelector('input[name="password"]');
    const btn = d.querySelector('button[type="submit"]');
    return user && pw && btn ? { d, user, pw, btn } : null;
  };
  const failure = (d) => {
    const e = d.querySelector('[role="alert"]');
    return e ? e.textContent.trim().slice(0, 200) : '';
  };
  const refused = (t) => /falsch|kein twonote-konto|zu viele/i.test(t);
  try {
    let acc = null;
    for (let i = 0; i < 50 && !(acc = q('button.account')) && !form(); i++) await sleep(100);
    let f = form();
    if (!f) {
      if (!acc || acc.getAttribute('aria-label') !== 'Anmelden') return { state: 'none' };
      acc.click();
      let item = null;
      for (let i = 0; i < 10 && !(f = form()); i++) {
        await sleep(100);
        item = q('[data-menu="konto"] button[data-konto="open"]');
        if (item && shown(item)) break;
      }
      if (!f && item && shown(item)) {
        item.click();
        for (let i = 0; i < 20 && !(f = form()); i++) await sleep(100);
      }
      if (!f) return { state: 'retry' };
    }
    // Eine Meldung, die schon vor dem Klick dastand, ist nicht die Antwort.
    // Verschwindet sie, zaehlt auch dieselbe Meldung wieder als Antwort.
    let before = failure(f.d);
    if (after && refused(before)) return { state: 'invalid', error: before };
    setVal(f.user, u);
    setVal(f.pw, p);
    await sleep(150);
    if (f.user.value !== u || f.pw.value !== p) return { state: 'retry' };
    f.btn.click();
    for (let i = 0; i < 80; i++) {
      await sleep(100);
      if (!f.d.isConnected || !f.d.open) return { state: 'success', submitted: true };
      const t = failure(f.d);
      if (!t) before = '';
      else if (t !== before) {
        return { state: refused(t) ? 'invalid' : 'still', submitted: true, error: t };
      }
    }
    return { state: 'still', submitted: true };
  } catch (e) {
    return { state: 'retry', error: String(e && e.message || e).slice(0, 200) };
  }
})()`;
