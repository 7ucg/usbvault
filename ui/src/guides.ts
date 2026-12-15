// Anleitungen: wie man Daten aus anderen Apps herausbekommt und was das Tool sonst kann.
// Menünamen ändern sich zwischen App-Versionen; die Schritte sind sinngemäß gemeint.

export interface Src {
  id: string; name: string; group: 'Passwortmanager' | 'Browser & System' | 'Authenticator-Apps' | 'VPN & Sonstiges'
  format: string; steps: string[]; notes?: string[]; link?: { label: string; url: string }
  auth?: boolean // führt in den Authenticator-Bereich
}

export const SOURCES: Src[] = [
  { id: 'bitwarden', name: 'Bitwarden', group: 'Passwortmanager', format: '.json (unverschlüsselt) oder .csv',
    steps: ['Öffne den Web-Tresor (vault.bitwarden.com bzw. deinen Server) und melde dich an.', 'Gehe auf „Tools“ → „Tresor exportieren“.', 'Wähle als Format „.json“ (nicht „.json (verschlüsselt)“). JSON behält Ordner, Karten, Passkeys und Notizen; CSV ist einfacher, kennt aber weniger.', 'Bestätige mit deinem Master-Passwort und lade die Datei herunter.', 'Ziehe die Datei oben in das Importfenster.'],
    notes: ['Verschlüsselte Bitwarden-Exporte kann das Tool nicht lesen.', 'Ohne Datei geht es auch direkt: Unten bei „Bitwarden verbinden“ meldest du dich per API-Schlüssel, E-Mail oder SSO an (braucht das Bitwarden-CLI).'],
    link: { label: 'Bitwarden-Hilfe zum Export', url: 'https://bitwarden.com/help/export-your-data/' } },
  { id: 'lastpass', name: 'LastPass', group: 'Passwortmanager', format: '.csv',
    steps: ['Öffne LastPass im Browser (Erweiterung oder Web-Tresor).', 'Gehe auf „Erweiterte Optionen“ → „Exportieren“ und gib dein Master-Passwort ein.', 'Speichere das Ergebnis als CSV-Datei. Erscheinen die Daten nur als Text im Browser, kopiere alles in eine Textdatei mit der Endung .csv.'],
    notes: ['Sichere Notizen werden als Notizen übernommen, Ordner als Tags.'] },
  { id: '1password', name: '1Password', group: 'Passwortmanager', format: '.csv',
    steps: ['Öffne die 1Password-App am Computer und wähle den Tresor oder das Konto.', 'Gehe auf „Datei“ → „Exportieren“ und wähle das Format „CSV“ (nicht „.1pux“).', 'Bestätige mit deinem Passwort und speichere die Datei.'],
    notes: ['Die Formate .1pux und .1pif kann das Tool nicht lesen.', 'Einmalpasswörter (OTP) aus der Spalte „OTPAuth“ werden als 2FA-Secret übernommen.'] },
  { id: 'keepass', name: 'KeePass / KeePassXC', group: 'Passwortmanager', format: '.csv oder .xml',
    steps: ['Öffne deine Datenbank in KeePass oder KeePassXC.', 'KeePassXC: „Datenbank“ → „Exportieren“ → „In CSV-Datei“ (oder „In XML-Datei“). KeePass 2: „Datei“ → „Exportieren“ → „KeePass XML (2.x)“ oder „CSV“.', 'Speichere die Datei und ziehe sie in das Importfenster.'],
    notes: ['Die Datenbank selbst (.kdbx) kann das Tool nicht lesen, nur den Export.', 'XML behält Gruppen und Zusatzfelder am besten.'] },
  { id: 'proton', name: 'Proton Pass', group: 'Passwortmanager', format: '.csv',
    steps: ['Öffne Proton Pass und gehe auf „Einstellungen“ → „Exportieren“.', 'Wähle das Format „CSV“ (nicht die PGP-verschlüsselte Variante).', 'Lade die Datei herunter und ziehe sie in das Importfenster.'] },
  { id: 'dashlane', name: 'Dashlane', group: 'Passwortmanager', format: '.csv',
    steps: ['Öffne Dashlane (Web oder Desktop-App).', 'Gehe auf „Datei“ bzw. „Einstellungen“ → „Exportieren“ und wähle „In CSV-Datei“.', 'Bestätige mit deinem Master-Passwort und ziehe die Datei in das Importfenster.'] },
  { id: 'other-pm', name: 'Anderer Manager (NordPass, Keeper, RoboForm, Enpass …)', group: 'Passwortmanager', format: '.csv oder .json',
    steps: ['Suche in deiner App nach „Exportieren“ und wähle CSV.', 'Die Datei braucht eine Kopfzeile mit Spaltennamen wie name/title, url/website, username/login, password/passwort, note/notizen. Gängige Namen in Deutsch und Englisch werden erkannt.', 'Ziehe die Datei in das Importfenster und prüfe in der Vorschau, ob Name, Benutzer und Website stimmen.'],
    notes: ['Wird keine Passwort-Spalte erkannt, zeigt das Tool die gefundenen Spalten an. Benenne die Spalte dann in einem Texteditor um (zum Beispiel in „password“).'] },

  { id: 'google', name: 'Google Passwort-Manager / Chrome', group: 'Browser & System', format: '.csv',
    steps: ['Öffne passwords.google.com oder in Chrome die Adresse chrome://password-manager/settings.', 'Gehe auf „Einstellungen“ (Zahnrad) → „Passwörter exportieren“ bzw. „Passwörter herunterladen“.', 'Bestätige mit der Bildschirmsperre bzw. deinem Google-Passwort und speichere die Datei.', 'Ziehe die Datei in das Importfenster.'],
    notes: ['Edge, Brave, Opera und Vivaldi nutzen dasselbe CSV-Format (Adresse zum Beispiel edge://wallet/passwords).'] },
  { id: 'edge', name: 'Microsoft Edge / Authenticator-Passwörter', group: 'Browser & System', format: '.csv',
    steps: ['Öffne in Edge die Adresse edge://wallet/passwords (oder „Einstellungen“ → „Profile“ → „Kennwörter“).', 'Wähle beim Menü (drei Punkte) „Kennwörter exportieren“, bestätige mit Windows Hello oder deinem Passwort und speichere die CSV-Datei.', 'Ziehe die Datei in das Importfenster (Format wie bei Chrome).'],
    notes: ['Die Microsoft-Authenticator-App hat das automatische Ausfüllen 2025 eingestellt. Dort gespeicherte Passwörter liegen jetzt in Edge und werden mit deinem Microsoft-Konto synchronisiert, also auch von dort exportieren. Gab es in der App noch „Einstellungen → Autofill → Kennwörter exportieren“, geht das ebenfalls als CSV.', 'Gespeicherte Zahlungsdaten hat Microsoft gelöscht und sie lassen sich nicht übernehmen.'],
    link: { label: 'Microsoft: Änderungen am Autofill', url: 'https://support.microsoft.com/de-DE/authenticator/changes-to-microsoft-authenticator-autofill' } },
  { id: 'firefox', name: 'Firefox', group: 'Browser & System', format: '.csv',
    steps: ['Gib in Firefox die Adresse about:logins ein.', 'Öffne das Menü (drei Punkte oben rechts) → „Passwörter exportieren …“.', 'Bestätige die Warnung und die Bildschirmsperre, speichere die Datei und ziehe sie in das Importfenster.'] },
  { id: 'apple', name: 'Apple Passwörter / Safari', group: 'Browser & System', format: '.csv',
    steps: ['Öffne die App „Passwörter“ (macOS Sequoia oder neuer) oder in Safari „Einstellungen“ → „Passwörter“.', 'Gehe auf „Ablage“ bzw. „Datei“ → „Alle Passwörter in Datei exportieren …“ und bestätige mit Touch ID oder deinem Mac-Passwort.', 'Speichere die CSV-Datei und ziehe sie in das Importfenster.'],
    notes: ['Verifizierungscodes (2FA) aus Apple Passwörter werden mit übernommen.'] },

  { id: 'google-auth', name: 'Google Authenticator', group: 'Authenticator-Apps', format: 'QR-Code „Konten übertragen“', auth: true,
    steps: ['Öffne die App am Handy und tippe oben rechts auf dein Profilbild oder die drei Punkte → „Konten übertragen“ → „Konten exportieren“.', 'Wähle die Konten aus. Es erscheint ein QR-Code (pro Code bis zu 10 Konten, bei mehr gibt es mehrere Codes nacheinander).', 'Mache einen Screenshot vom QR-Code und schicke ihn an den Computer. Alternativ fotografierst du den Code scharf mit einem zweiten Gerät.', 'Öffne hier den Bereich „Authenticator“ → „QR-Bild“ und wähle oder füge das Bild ein (Strg+V). Mit einem zweiten Handy geht es auch direkt: „Kamera“ und den Code auf dem Bildschirm des alten Handys scannen.'],
    notes: ['Lösche den Screenshot danach endgültig. Er enthält alle Secrets im Klartext.', 'Der Code wird im Browser gelesen und nirgendwohin gesendet.'] },
  { id: 'aegis', name: 'Aegis (Android)', group: 'Authenticator-Apps', format: '.json (unverschlüsselt)', auth: true,
    steps: ['Öffne Aegis → „Einstellungen“ → „Backups“ bzw. „Tresor exportieren“.', 'Wähle „Unverschlüsselt (JSON)“, nicht die verschlüsselte Variante, und speichere die Datei.', 'Übertrage sie auf den Computer und öffne hier „Authenticator“ → „Import“.'],
    notes: ['HOTP-Einträge (zählerbasiert) werden übersprungen.', 'Gruppen aus Aegis werden zu Tags.'] },
  { id: '2fas', name: '2FAS', group: 'Authenticator-Apps', format: '.2fas (ohne Passwort)', auth: true,
    steps: ['Öffne 2FAS → „Einstellungen“ → „2FAS-Backup“ → „Exportieren“ bzw. „Einträge exportieren“.', 'Wähle die Variante ohne Passwortschutz und speichere die Datei.', 'Übertrage sie auf den Computer und öffne hier „Authenticator“ → „Import“.'],
    notes: ['Passwortgeschützte Backups kann das Tool nicht lesen.'] },
  { id: 'bw-auth', name: 'Bitwarden Authenticator', group: 'Authenticator-Apps', format: '.json oder .csv', auth: true,
    steps: ['Öffne die Bitwarden-Authenticator-App → „Einstellungen“ → „Exportieren“.', 'Wähle JSON oder CSV und speichere die Datei.', 'Öffne hier „Authenticator“ → „Import“.'],
    link: { label: 'Bitwarden-Hilfe zum Authenticator', url: 'https://bitwarden.com/help/authenticator-import-export/' } },
  { id: 'raivo', name: 'Raivo OTP (iOS)', group: 'Authenticator-Apps', format: '.json', auth: true,
    steps: ['Öffne Raivo → „Einstellungen“ → „Exportieren“ → „JSON“.', 'Übertrage die Datei auf den Computer und öffne hier „Authenticator“ → „Import“.'] },
  { id: 'ms-auth', name: 'Microsoft Authenticator', group: 'Authenticator-Apps', format: 'neu einrichten (kein Export)', auth: true,
    steps: ['Microsoft erlaubt keinen Export der 2FA-Secrets aus der App. Die Konten musst du einzeln neu einrichten. Lösche die App erst, wenn alles geklappt hat.', 'Microsoft-Konto (privat/Outlook/Xbox): Öffne account.microsoft.com/security, gehe zu den erweiterten Sicherheitsoptionen und füge eine „Authentifikator-App“ als Anmeldemethode hinzu. Wähle dabei „eine andere Authentifikator-App“. Microsoft zeigt einen QR-Code.', 'Geschäfts- oder Schulkonto: Öffne mysignins.microsoft.com/security-info → „Anmeldemethode hinzufügen“ → „Authentifikator-App“ → „Ich möchte eine andere Authentifikator-App verwenden“. Erlaubt deine Organisation das nicht, wende dich an die IT.', 'Lies den QR-Code hier im Bereich „Authenticator“ mit „Kamera“ oder „QR-Bild“ (Screenshot) ein und bestätige bei Microsoft den 6-stelligen Code.', 'Konten anderer Dienste (GitHub, Amazon, Google …), die du in der Microsoft-App hattest: dort jeweils in den Sicherheitseinstellungen „Authenticator-App neu einrichten“ und den neuen QR-Code einlesen.'],
    notes: ['Die Bestätigung per Push („Zahl eingeben“, Anmeldung genehmigen) bleibt an die Microsoft-App gebunden. Hier gibt es nur die Einmalcodes (TOTP), die Microsoft zusätzlich anbietet.', 'Hebe Wiederherstellungscodes der Dienste vorher auf.'],
    link: { label: 'Microsoft Q&A: Export von Authenticator-Daten', url: 'https://learn.microsoft.com/en-us/answers/questions/2282829/export-microsoft-authenticator-data' } },
  { id: 'authy', name: 'Authy und andere ohne Export', group: 'Authenticator-Apps', format: 'neu einrichten', auth: true,
    steps: ['Diese Apps erlauben keinen Export der Secrets. Du musst die Konten einzeln neu verbinden.', 'Öffne die Sicherheitseinstellungen des Dienstes (zum Beispiel GitHub, Google, Amazon) und starte dort „Authenticator-App einrichten“ bzw. „2FA neu einrichten“.', 'Der Dienst zeigt einen QR-Code und oft auch einen Schlüssel. Lies den QR-Code hier unter „Authenticator“ → „Kamera“ oder „QR-Bild“ ein oder tippe den Schlüssel unter „Von Hand“ ein.', 'Prüfe, dass der Code stimmt, und entferne das Konto erst dann aus der alten App.'],
    notes: ['Hebe vorher die Wiederherstellungscodes des Dienstes auf.'] },

  { id: 'vpn', name: 'WireGuard / OpenVPN', group: 'VPN & Sonstiges', format: '.conf / .ovpn',
    steps: ['Besorge die Konfigurationsdatei bei deinem VPN-Anbieter oder exportiere den Tunnel aus der WireGuard- bzw. OpenVPN-App.', 'Ziehe die Datei in das Importfenster oder direkt in die Eintragsliste. Sie wird als VPN-Eintrag mit Server und Protokoll gespeichert.'],
    notes: ['Die Datei enthält private Schlüssel. Lösche das Original, wenn du es nicht mehr brauchst.'] },
  { id: 'passkeys', name: 'Passkeys', group: 'VPN & Sonstiges', format: 'Bitwarden-JSON',
    steps: ['Passkeys lassen sich nur aus Bitwarden übernehmen: Exportiere dort als „.json (unverschlüsselt)“.', 'Beim Import landen sie als Passkey-Einträge im Tresor und bleiben beim Export wieder erhalten.'],
    notes: ['Das Tool speichert Passkeys, kann sich damit aber nicht anmelden.', 'Passkeys aus Apple, Google oder Windows lassen sich nicht exportieren.'] },
]

export interface Topic { id: string; title: string; icon: string; paras: string[]; bullets?: string[]; go?: { label: string; view: 'import' | 'auth' | 'generator' | 'audit' | 'settings' | 'stick' | 'trash' } }

export const TOPICS: Topic[] = [
  { id: 'start', title: 'Erste Schritte', icon: 'lock', paras: ['Starte das Programm vom Stick. Beim ersten Mal legst du ein Master-Passwort fest und bekommst einen Recovery-Key.'],
    bullets: ['Das Master-Passwort kann niemand zurücksetzen. Der Recovery-Key ist der einzige Notweg, er wird nur einmal angezeigt. Bewahre ihn getrennt vom Stick auf (Papier oder anderer Passwortmanager).', '„Sperren“ schließt den Tresor, „Beenden“ stoppt das Programm. Danach kannst du den Stick abziehen.', 'Nach einer Zeit ohne Eingabe sperrt sich der Tresor selbst (einstellbar unter „Einstellungen“).', 'Einen neuen Stick richtest du unter „Stick einrichten“ ein. Der Tresor lässt sich nur auf USB-Sticks anlegen.'], go: { label: 'Stick einrichten', view: 'stick' } },
  { id: 'import', title: 'Daten aus anderen Apps übernehmen', icon: 'download', paras: ['Unter „Import & Export“ wählst du deine alte App und siehst Schritt für Schritt, wie du die Daten dort herausbekommst. Danach ziehst du die Datei in das Fenster.'],
    bullets: ['Vor dem Import siehst du eine Vorschau. Duplikate werden erkannt.', 'Importierte Einträge bekommen auf Wunsch einen Tag (import-Datum). Damit lässt sich der ganze Import mit einem Klick zurücknehmen.', 'Exportdateien enthalten alle Passwörter im Klartext. Lösche sie nach dem Import endgültig, auch aus dem Papierkorb und den Downloads.'], go: { label: 'Import öffnen', view: 'import' } },
  { id: 'auth', title: 'Authenticator (2FA-Codes)', icon: 'clock', paras: ['Der Bereich „Authenticator“ zeigt die Codes aller Einträge mit 2FA-Secret. Ein Klick kopiert den Code.'],
    bullets: ['Neue Konten: Kamera scannen, QR-Bild (Datei, Ziehen oder Strg+V), von Hand oder per Import. Am Handy ist die Kamera gleich vorausgewählt (über den Zugriff im Netzwerk, HTTPS).', 'Der QR-Code, den ein Dienst beim Einrichten zeigt, lässt sich als Screenshot einfügen.', 'Bei jedem Dienst solltest du die Wiederherstellungscodes separat aufbewahren. Der Tresor ersetzt sie nicht.'], go: { label: 'Authenticator öffnen', view: 'auth' } },
  { id: 'items', title: 'Einträge und Typen', icon: 'key', paras: ['Es gibt Logins, Authenticator-Konten, Passkeys, VPN-Konfigurationen, Anwendungen, Karten, WLAN-Zugänge, Notizen und Dateien.'],
    bullets: ['WLAN-Einträge zeigen einen QR-Code, den du mit dem Handy scannen kannst.', 'Karten prüfen die Nummer (Luhn) und erkennen die Marke.', 'Dateien und VPN-Konfigurationen ziehst du einfach in die Liste. Texte (.txt, .md, .json …), CSV-Tabellen und PDFs öffnen sich direkt im Tresor: Text und CSV lassen sich bearbeiten, PDFs ansehen. Neue Dateien legst du über „Neu“ an.', 'Favoriten und Tags helfen beim Ordnen. Die Schnellsuche (Strg+K) findet alles.'] },
  { id: 'safety', title: 'Passwörter erzeugen und prüfen', icon: 'wand', paras: ['Der Generator erzeugt starke Passwörter und Passphrasen. Der Sicherheitscheck zeigt schwache, doppelt verwendete und alte Passwörter und Logins ohne 2FA.'],
    bullets: ['In der Liste markieren Punkte Einträge mit Handlungsbedarf.', 'Zu jedem Passwort merkt sich das Tool die letzten 10 Versionen (unter „Verlauf“ im Eintrag).'], go: { label: 'Sicherheitscheck', view: 'audit' } },
  { id: 'backup', title: 'Papierkorb, Sicherungen und Recovery', icon: 'archive', paras: ['Gelöschtes bleibt 30 Tage im Papierkorb. Sicherungen kopieren den Tresor in den Ordner backups auf dem Stick.'],
    bullets: ['Mach regelmäßig eine Sicherung (Übersicht → „Jetzt sichern“) und kopiere den Ordner backups zusätzlich auf einen anderen Datenträger.', 'Beim Zurückspielen wird der aktuelle Stand vorher automatisch gesichert.', 'Unter „Einstellungen“ erneuerst du den Recovery-Key oder änderst das Master-Passwort. Alte Schlüssel werden dabei auch in den Sicherungen auf dem Stick ungültig. Kopien außerhalb des Sticks lassen sich nicht widerrufen.'], go: { label: 'Einstellungen', view: 'settings' } },
  { id: 'bw', title: 'Bitwarden verbinden', icon: 'link', paras: ['Statt einer Exportdatei kannst du dich direkt mit deinem Bitwarden-Konto verbinden und von dort übernehmen. Dafür braucht das Tool das offizielle Bitwarden-CLI.'],
    bullets: ['Lege die Datei bw (Windows: bw.exe) in den Ordner usbvault/tools/ neben das Programm. Die Datei findest du bei den Bitwarden-Releases auf GitHub („cli-v…“).', 'Anmelden geht per API-Schlüssel, E-Mail + Master-Passwort (mit Zwei-Faktor- oder Gerätecode) oder SSO.', 'Auf Wunsch merkt sich das Tool die Anmeldung verschlüsselt in deinem Tresor.'], go: { label: 'Import öffnen', view: 'import' } },
  { id: 'devices', title: 'Mit anderen Geräten', icon: 'globe', paras: ['Der Stick funktioniert an Windows- und Linux-Rechnern. Android und iOS erlauben keine Programme von einem Stick.'],
    bullets: ['Im selben WLAN oder LAN erreichst du den Tresor auch von Handy, Tablet und anderen Computern: „Einstellungen“ → „Zugriff im Netzwerk“. Die Seite läuft dann per HTTPS auf deinem Rechner, die Adresse und ein QR-Code stehen dort.', 'Auf dem Handy nutzt du für unterwegs eine App wie Bitwarden. Exportiere dafür aus dem Tresor (Import & Export → Export) und lösche die Datei danach.', 'Das Tool erkennt das Gerät und passt Hinweise und Tastenkürzel an.'] },
  { id: 'autostart', title: 'Automatisch starten beim Einstecken', icon: 'power', paras: ['Vom Stick selbst startet nichts: Windows hat Autorun für USB-Sticks abgeschaltet, Linux und macOS kennen es nicht. Du kannst aber einmalig pro Rechner einen kleinen Starter einrichten, der beim Einstecken deines Sticks das Tool öffnet.'], bullets: ['Linux: ein systemd-Benutzerdienst mit udisks, ohne Root, nur für die UUID deines Sticks.', 'Windows: ein Skript im Autostart-Ordner (shell:startup) oder eine Aufgabe der Aufgabenplanung.', 'Die genauen Schritte mit fertigem Skript stehen in der README im Abschnitt „Automatisch starten beim Einstecken“ (Einstellungen → Über USB Vault → Anleitung).', 'Entsperrt wird weiterhin nur mit dem Master-Passwort.'] },
  { id: 'privacy', title: 'Datenschutz und Grenzen', icon: 'shield', paras: ['Das Programm läuft standardmäßig nur auf 127.0.0.1 und sendet nichts ins Internet. Ausnahmen, die du selbst einschaltest: die Bitwarden-Anbindung und der Zugriff im Netzwerk (HTTPS, nur private Netze).'],
    bullets: ['Kein Browser-Autofill, keine Synchronisation: Passwörter kopierst du aus dem Tresor.', 'Das Tool ist neu und nicht extern geprüft. Halte wichtige Zugänge zusätzlich an einem zweiten Ort bereit.', 'Der Quellcode ist offen (siehe „Einstellungen“ → „Über USB Vault“).'] },
]
