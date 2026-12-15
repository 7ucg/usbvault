# USB Vault

Ein verschlüsselter, tragbarer Tresor für Passwörter, 2FA-Codes, Notizen und Dateien. Er liegt **auf deinem USB-Stick** und läuft von dort: ein einziges Programm, keine Installation, kein Konto, keine Cloud.

*English in short: a portable, encrypted password and 2FA vault that runs from a USB stick. One Rust binary serves a React UI on `127.0.0.1`; data is encrypted with XChaCha20-Poly1305 (Argon2id key derivation). Free software under the MIT license.*

[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-blue.svg)](LICENSE)

- [Schnellstart](#schnellstart)
- [Was kann das Tool?](#was-kann-das-tool)
- [Daten übernehmen (Import)](#daten-übernehmen-import)
- [Authenticator (2FA)](#authenticator-2fa)
- [Automatisch starten beim Einstecken](#automatisch-starten-beim-einstecken)
- [Im Netzwerk nutzen (Handy, Tablet, andere PCs)](#im-netzwerk-nutzen-handy-tablet-andere-pcs)
- [Bitwarden verbinden](#bitwarden-verbinden)
- [Sicherheit](#sicherheit)
- [Grenzen](#grenzen)
- [Selbst bauen](#selbst-bauen)
- [Mitmachen, Fehler melden, Änderungen](#mitmachen-fehler-melden-änderungen)

## Schnellstart

1. **Programm auf den Stick legen.** Lege den Ordner `usbvault/` mit dem Programm auf den Stick (selbst gebaut, siehe [Selbst bauen](#selbst-bauen); fertige Programme gibt es erst, wenn ein Release veröffentlicht ist). Auf dem Stick liegt außerdem `START-HIER.html`, das dir je nach Gerät zeigt, welche Datei du starten musst.
2. **Starten.**
   - Windows: `usbvault.exe` doppelklicken. Bei der SmartScreen-Warnung „Weitere Informationen → Trotzdem ausführen“ (das Programm ist nicht signiert).
   - Linux: `usbvault-linux.com` doppelklicken oder im Terminal starten. Ist der Stick ohne Ausführrecht eingehängt, kopiere die Datei auf die Platte und starte sie mit `USBVAULT_DIR=/Pfad/zum/Stick/usbvault/vault`.
3. **Der Browser öffnet sich** auf `http://127.0.0.1:47831`. Beim ersten Start legst du ein **Master-Passwort** fest und bekommst einen **Recovery-Key**. Der Recovery-Key wird nur einmal angezeigt. Bewahre ihn getrennt vom Stick auf (Papier oder anderer Passwortmanager).
4. **Arbeiten.** Einträge anlegen oder Daten importieren. Mit „Sperren“ oder „Beenden“ in der linken Leiste schließt du den Tresor wieder. Danach kannst du den Stick abziehen.

Ist der Stick noch nicht eingerichtet, geht das in der Oberfläche unter **Stick einrichten** (Formatieren und Programm kopieren, alles per Klick, mit Sicherheitsabfrage). Der Tresor lässt sich **nur auf USB-Sticks** anlegen, nie auf einer eingebauten SSD oder Festplatte.

Der Tresor liegt im Ordner `vault/` neben dem Programm. Kopierst du den ganzen Ordner `usbvault/`, hast du ein vollständiges Abbild.

## Was kann das Tool?

| Bereich | Funktionen |
|---|---|
| **Einträge** | Logins, Notizen, Dateien (auch Bilder, ZIPs, beliebige Formate), Passkeys, VPN-Konfigurationen (WireGuard `.conf`, OpenVPN `.ovpn`), Authenticator-Konten, Anwendungen, Karten (Kartennummer-Prüfung, Marke), WLAN (mit QR-Code zum Scannen) |
| **Dateien ansehen und bearbeiten** | Eingebauter Viewer: **Text** (`.txt`, `.md`, `.json`, `.log`, `.conf` …) anzeigen und bearbeiten, **CSV/TSV** als Tabelle (sortieren, suchen, Zellen ändern, Zeilen und Spalten hinzufügen oder löschen, Trennzeichen und Zeilenende bleiben erhalten), **PDF** seitenweise mit Zoom (pdf.js, nur Ansicht). Neue `.txt` und `.csv` über „Neu“. Bilder, Audio und Video spielen direkt ab. Text und CSV bis 5 MB |
| **Ordnen** | Favoriten, Tags, Sortierung nach Name, Änderung oder Erstellung, Suche, Schnellsuche mit Strg+K |
| **Sicherheit der Einträge** | Passwort-Generator, Stärke-Anzeige, Sicherheitscheck (schwach, doppelt, alt, ohne 2FA), Passwort-Verlauf (letzte 10), Geheimnisse werden nach 20 s wieder verborgen, Zwischenablage wird automatisch geleert |
| **Papierkorb** | Gelöschtes bleibt 30 Tage im Papierkorb, mit „Rückgängig“ |
| **Sicherungen** | Sicherung erstellen, zurückspielen, löschen. Vor jedem Zurückspielen wird der aktuelle Stand automatisch gesichert |
| **Recovery** | Recovery-Key erneuern, Master-Passwort ändern. Alte Schlüssel werden auch in bestehenden Sicherungen auf dem Stick ungültig |
| **Authenticator** | Live-2FA-Codes (TOTP, Steam Guard), Hinzufügen per QR-Bild, von Hand oder per Import |
| **Import / Export** | Siehe unten. Export als Bitwarden-JSON, Authenticator-JSON oder `otpauth://`-Liste |
| **Netzwerk** | Optional: Tresor per HTTPS im WLAN/LAN von Handy, Tablet und anderen PCs öffnen (QR-Code, Zertifikats-Fingerabdruck, Brute-Force-Bremse) |
| **Geräte** | Erkennt Windows, Linux, macOS, Android und iOS und passt Hinweise und Tastenkürzel an |
| **Anleitung** | Eingebaute Anleitung (linke Leiste → „Anleitung“) mit Themen und Export-Schritten für jede unterstützte App |
| **Oberfläche** | Hell/Dunkel, Handy-Layout, Auto-Sperre bei Inaktivität mit Countdown |

**Tastenkürzel:** `Strg+K` (Mac: `⌘K`) Schnellsuche · `/` Suche · `n` neuer Eintrag · `j` / `k` nächster / voriger Eintrag · `Strg+S` speichern · `?` alle Kürzel · `Esc` schließen.

## Daten übernehmen (Import)

Unter **Import & Export** wählst du zuerst deine alte App und siehst Schritt für Schritt, wie du die Daten dort herausbekommst (die Anleitung dazu steht auch hier unten). Danach ziehst du die Exportdatei in das Fenster. Das Format wird erkannt, du siehst vorher eine Vorschau mit Duplikat-Erkennung. Auf Wunsch werden die importierten Einträge mit einem Tag `import-<Datum>` markiert, damit du den ganzen Import mit einem Klick wieder rückgängig machen kannst.

| Quelle | So exportierst du | Format |
|---|---|---|
| **Bitwarden** | Web-Tresor → Tools → Tresor exportieren | `.json` (unverschlüsselt) oder `.csv` |
| **Google Passwortmanager / Chrome / Edge** | `passwords.google.com` → Einstellungen → Passwörter exportieren, oder `chrome://password-manager/settings` | `.csv` |
| **Microsoft Edge / Authenticator-Passwörter** | `edge://wallet/passwords` → Menü → Kennwörter exportieren (die Authenticator-App hat das Ausfüllen 2025 eingestellt, die Passwörter liegen in Edge) | `.csv` |
| **Firefox** | `about:logins` → Menü → Passwörter exportieren | `.csv` |
| **LastPass** | Erweiterte Optionen → Exportieren | `.csv` |
| **1Password** | Datei → Exportieren | `.csv` |
| **KeePass / KeePassXC** | Datenbank → Exportieren | `.csv` oder `.xml` |
| **Proton Pass** | Einstellungen → Exportieren | `.csv` |
| **Dashlane** | Datei → Exportieren | `.csv` |
| **Apple Passwörter / Safari** | Ablage → Alle Passwörter in Datei exportieren (inkl. Verifizierungscodes) | `.csv` |
| **Andere** (NordPass, Keeper, RoboForm, Enpass …) | Beliebige Liste mit Spalten wie `name`, `url`, `username`, `password` | `.csv` oder `.json` |
| **WireGuard / OpenVPN** | Konfigurationsdatei | `.conf` / `.ovpn` (auch per Drag & Drop als VPN-Eintrag) |

Die Authenticator-Apps stehen im nächsten Abschnitt.

> **Wichtig:** Exportdateien enthalten alle Passwörter im Klartext. Lösche sie nach dem Import endgültig (auch aus dem Papierkorb und aus den Downloads). Das Repo ignoriert solche Dateien in `.gitignore`, damit sie nicht versehentlich eingecheckt werden.

## Authenticator (2FA)

Der Bereich **Authenticator** zeigt die aktuellen Codes aller Einträge, die ein 2FA-Secret haben, mit Countdown. Ein Klick kopiert den Code. Unterstützt werden TOTP nach RFC 6238 (SHA-1/256/512, 6–8 Stellen, beliebiges Intervall) und Steam Guard.

Konten hinzufügen:

- **Kamera:** „Kamera starten“ und den QR-Code vor die Kamera halten (am Handy die Rückkamera). Mehrere Codes nacheinander gehen auch, etwa der Google-Authenticator-Export. Die Kamera braucht HTTPS oder den Rechner selbst (`127.0.0.1`); über den [Netzwerk-Zugriff](#im-netzwerk-nutzen-handy-tablet-andere-pcs) funktioniert sie daher auf dem Handy. Es werden keine Bilder gespeichert oder gesendet.
- **QR-Bild** (in der App mit Schritt-für-Schritt-Anleitung je Authenticator-App): Bilddatei wählen, hineinziehen oder mit `Strg+V` einen Screenshot einfügen. Der QR-Code wird lokal im Browser gelesen. Auch der „Konten übertragen“-Code von Google Authenticator funktioniert.
- **Von Hand:** Dienst, Konto und Secret eintippen (oder einen `otpauth://`-Link einfügen).
- **Import:** Aegis (JSON, unverschlüsselt), 2FAS (Backup ohne Passwort), Raivo (JSON), Bitwarden Authenticator (JSON), Google Authenticator („Konten übertragen“) oder eine Liste mit `otpauth://`-Links.

Nicht unterstützt: HOTP (zählerbasiert) und verschlüsselte Exporte von Aegis und 2FAS. Exportiere dort unverschlüsselt und lösche die Datei danach.

## Automatisch starten beim Einstecken

Ein Programm kann nicht von selbst vom Stick starten: Windows hat Autorun für USB-Sticks seit Windows 7 abgeschaltet, Linux und macOS kannten es nie, und mit reinem Strom (Netzteil, Powerbank) läuft nichts, weil der Stick keinen Prozessor hat. Möglich ist eine **einmalige Einrichtung pro Rechner**, die beim Einstecken des Sticks `usbvault` startet. Entsperrt wird danach wie immer nur mit dem Master-Passwort.

### Linux (systemd + udisks, ohne Root)

1. UUID deines Sticks nachsehen: `lsblk -o LABEL,UUID`. Nur dieser eine Stick löst den Start aus, ein anderer Stick nicht.
2. Skript `~/.local/bin/usbvault-watch` anlegen (UUID anpassen) und ausführbar machen (`chmod +x ~/.local/bin/usbvault-watch`):

```sh
#!/bin/sh
UUID="6BA9-2628"   # <- deine UUID
armed=1
udisksctl monitor | while read -r _; do
  MP=$(findmnt -rn -S "UUID=$UUID" -o TARGET 2>/dev/null)
  APP="$MP/usbvault/usbvault-linux.com"
  if [ -n "$MP" ] && [ -x "$APP" ]; then
    if [ "$armed" = 1 ] && ! pgrep -f "$APP" >/dev/null; then
      armed=0
      nohup "$APP" >/dev/null 2>&1 &
    fi
  else
    armed=1   # Stick ist weg: beim nächsten Einstecken wieder starten
  fi
done
```

3. Dienst `~/.config/systemd/user/usbvault-watch.service` anlegen:

```ini
[Unit]
Description=USB Vault beim Einstecken starten

[Service]
ExecStart=%h/.local/bin/usbvault-watch
Restart=on-failure

[Install]
WantedBy=default.target
```

4. Einschalten: `systemctl --user daemon-reload && systemctl --user enable --now usbvault-watch.service`
5. Wieder entfernen: `systemctl --user disable --now usbvault-watch.service`, dann die beiden Dateien löschen.

Nach dem Beenden des Programms startet es bei noch steckendem Stick nicht von selbst neu, erst nach erneutem Einstecken. Öffnet sich der Browser nicht von allein, rufe `http://127.0.0.1:47831` auf. Das Skript ist in der Logik getestet (drei Ereignisse ergeben einen Start, ein fremder Stick keinen), der Dienst selbst mit einem echten Ausstecken und Einstecken noch nicht.

### Windows

- **Beim Anmelden, wenn der Stick steckt:** `Win+R`, `shell:startup` öffnen und dort die Datei `usbvault-start.bat` anlegen:

```bat
@echo off
for %%d in (D E F G H I J K L M N) do if exist %%d:\usbvault\usbvault.exe (start "" %%d:\usbvault\usbvault.exe & goto :eof)
```

- **Beim Einstecken:** In der Aufgabenplanung eine Aufgabe mit dem Trigger „Bei einem Ereignis“ (Protokoll `Microsoft-Windows-DriverFrameworks-UserMode/Operational`, Ereignis-ID 2003, das Protokoll muss dort zuerst aktiviert werden) und der Aktion `usbvault-start.bat` anlegen. Diese Variante ist ungetestet.

## Im Netzwerk nutzen (Handy, Tablet, andere PCs)

Standardmäßig ist der Tresor nur an dem Rechner erreichbar, an dem der Stick steckt. Willst du ihn auch von Handy, Tablet oder anderen Computern im selben WLAN/LAN öffnen, schaltest du das in **Einstellungen → Zugriff im Netzwerk** ein:

1. **Im Netzwerk freigeben** klicken (Tresor muss entsperrt sein). Du siehst die Adressen (`https://192.168.x.x:47832`) und einen QR-Code.
2. Auf dem anderen Gerät die Adresse im Browser öffnen oder den QR-Code scannen.
3. Der Browser warnt beim ersten Mal vor dem Zertifikat, weil es nur für deinen Tresor erzeugt wurde (selbstsigniert, SHA-256-Fingerabdruck steht in den Einstellungen). Vergleiche den Fingerabdruck und bestätige die Ausnahme.
4. Mit dem Master-Passwort anmelden. Mehrere Geräte können gleichzeitig angemeldet sein.

Was dabei gilt:

- **HTTPS ist Pflicht.** Passwörter laufen nie im Klartext durchs Netz, und Browser stellen 2FA-Codes (Web Crypto) und die Zwischenablage nur über HTTPS bereit. Das Zertifikat liegt verschlüsselt im Tresor (`vault/tls.enc`) und bleibt damit bei jedem Start gleich.
- **Standardmäßig aus.** Nach jedem Start schaltest du es neu ein, oder du setzt den Haken „Nach dem Entsperren automatisch einschalten“.
- **Nur private Netze.** Clients außerhalb von `10.x`, `172.16–31.x`, `192.168.x`, Link-Local und ULA werden abgewiesen. Der Host-Header wird geprüft (Schutz vor DNS-Rebinding).
- **Weniger Rechte als am Gerät.** Über das Netzwerk gibt es kein Beenden, kein Stick-Einrichten, keine Bitwarden-Anbindung und keine Netzwerk-Einstellungen. Einen neuen Tresor legst du nur am Gerät an.
- **Brute-Force-Bremse.** Nach 5 Fehlversuchen steigt die Wartezeit (2, 4, 8 … höchstens 17 Minuten), getrennt für Gerät und Netzwerk. Ein Angreifer im WLAN kann dich also nicht aussperren. Fehlversuche aus dem Netzwerk zeigt dir die Einstellungsseite am Gerät mit der Adresse des Absenders an, bis du sie bestätigst.
- **Firewall.** Das Programm lauscht auf allen Netzwerkschnittstellen (`0.0.0.0`). Ob der Port von außen ankommt, entscheidet die Firewall des Rechners: Fedora Workstation lässt Ports ab 1025 bereits zu, Windows fragt beim ersten Mal („Zugriff zulassen“, nur private Netzwerke). Ist UFW aktiv (blockiert oft trotz offener firewalld-Zone), bietet die Oberfläche „Port in der Firewall öffnen“ an und gibt ihn nur für dein Heimnetz frei (`ufw allow from 192.168.x.0/24 to any port 47832 proto tcp`); bei firewalld gilt die Freigabe bis zum Neustart. Von Hand: `sudo ufw allow from 192.168.0.0/16 to any port 47832 proto tcp` bzw. `sudo firewall-cmd --add-port=47832/tcp`. Ob eine Firewall Verbindungen verwirft, siehst du mit `journalctl -k | grep "UFW BLOCK"`.
- **Handy erreicht die Adresse nicht?** Prüfe: (1) gleiches WLAN/LAN wie der Rechner, nicht Gastnetz, nicht mobile Daten, kein VPN; (2) Router ohne „Geräteisolation“ (bei der Fritz!Box: WLAN-Gerät darf mit anderen Geräten kommunizieren; der Gastzugang trennt Geräte immer); (3) die Adresse stimmt (bei mehreren Netzwerkkarten zeigt die Oberfläche alle). Tippst du die Adresse ohne `https://` ein, leitet das Programm automatisch auf HTTPS um.
- **Nicht in öffentlichen WLANs** (Café, Hotel, Bahn) einschalten: Jeder dort sieht die Anmeldeseite und kann Passwörter raten.
- „Sperren“ sperrt den Tresor für alle Geräte. „Beenden“ oder das Abziehen des Sticks beendet den Zugang.

## Bitwarden verbinden

Zusätzlich zum Datei-Import kannst du direkt aus deinem Bitwarden-Konto übernehmen. Dafür braucht das Tool das offizielle **Bitwarden-CLI** (`bw`). Es liegt nicht im Repo (eigene Lizenz). Lade die passende Datei von [github.com/bitwarden/clients/releases](https://github.com/bitwarden/clients/releases) (Release `cli-v…`) und lege sie als `usbvault/tools/bw` (Windows: `bw.exe`) neben das Programm.

In der Oberfläche unter **Import & Export → Bitwarden** meldest du dich auf einem von drei Wegen an: **API-Schlüssel** (Bitwarden-Web → Einstellungen → Sicherheit → Schlüssel), **E-Mail + Master-Passwort** (inklusive Zwei-Faktor-Code oder Code für neue Geräte) oder **SSO**. Optional merkt sich das Tool die Anmeldung **verschlüsselt in deinem Tresor** (nicht im Klartext). Der Zugriff ist nur lesend, über `127.0.0.1`, und die Sitzung wird beim Beenden gelöscht.

## Sicherheit

- **Verschlüsselung:** Das Master-Passwort wird mit **Argon2id** (128 MiB, 3 Durchgänge, 2 Spuren) zu einem Schlüssel verarbeitet, der einen zufälligen 256-Bit-Tresorschlüssel entpackt. Einträge und Dateien werden mit **XChaCha20-Poly1305** verschlüsselt (mit Zusatzdaten, die Einträge an ihre Rolle binden) und vorher komprimiert. Der Recovery-Key entpackt denselben Tresorschlüssel.
- **Quantenresistent:** Es kommen nur symmetrische 256-Bit-Verfahren zum Einsatz. Ein Quantenrechner (Grover) halbiert deren Stärke auf 128 Bit, RSA oder elliptische Kurven gibt es hier nicht.
- **Standardmäßig nur lokal:** Das Programm lauscht auf `127.0.0.1` (Port 47831, sonst ein freier Port). Es sendet nichts ins Internet. Ausnahmen, die du selbst einschaltest: die Bitwarden-Anbindung (dann spricht das `bw`-CLI mit Bitwarden) und der [Zugriff im Netzwerk](#im-netzwerk-nutzen-handy-tablet-andere-pcs) (HTTPS, nur private Netze).
- **Schutz gegen fremde Zugriffe:** Prüfung von Host und Origin und ein Pflicht-Header bei Schreibzugriffen (CSRF), Cookie `HttpOnly` und `SameSite=Strict`, Größenlimits, nur ein Programmexemplar pro Tresor. Auf Linux wird zusätzlich geprüft, dass nur dein eigener Benutzer die Verbindung nutzen kann.
- **Nur auf USB-Sticks:** Die Laufwerkserkennung (Linux, Windows) verweigert das Anlegen eines Tresors auf SSD, HDD, Netzlaufwerk oder RAM-Disk.
- **Offener Code:** Der Quellcode ist öffentlich und überschaubar (Rust-Server in `src/`, Oberfläche in `ui/`). Prüfe ihn, bevor du ihm deine Passwörter anvertraust.

Sicherheitslücken bitte **nicht öffentlich** melden, sondern über [GitHub Security Advisories](https://github.com/7ucg/usbvault/security/advisories/new).

## Grenzen

Ehrlich vorweg:

- **Kein Browser-Autofill und keine Erweiterung.** Passwörter kopierst du aus dem Tresor.
- **Keine Synchronisation.** (Der Zugriff im Netzwerk zeigt denselben Tresor auf mehreren Geräten, kopiert aber nichts.) Der Tresor existiert einmal, auf dem Stick. Mach Sicherungen (Übersicht → „Jetzt sichern“) und kopiere den Ordner `backups/` zusätzlich auf einen anderen Datenträger. Kopien außerhalb des Sticks lassen sich nicht rückwirkend ungültig machen.
- **Passkeys** werden gespeichert und exportiert, aber nicht zum Anmelden benutzt.
- **Android und iOS** können keine Programme von einem Stick starten. Dort erreichst du den Tresor im selben WLAN über den Rechner (Zugriff im Netzwerk) oder nimmst ihn über einen Export/Import mit.
- **macOS:** Der Quellcode ist vorbereitet (siehe `.github/workflows/build.yml`), ein fertiges Programm gibt es noch nicht. Der Workflow ist noch nie gelaufen.
- Die Programme sind **nicht signiert** (Windows SmartScreen warnt).
- Das Tool ist neu und **nicht extern auditiert**. Verlass dich nicht allein darauf: halte eine zweite Sicherung wichtiger Zugänge bereit.

## Selbst bauen

Voraussetzungen: Rust (stable, Edition 2024), Node.js 22 oder neuer.

```bash
# Oberfläche bauen (erzeugt ui/dist/index.html, wird in die Binary eingebettet)
cd ui && npm ci && npm run build && cd ..

# Linux (statisch, läuft auf jeder Distribution)
rustup target add x86_64-unknown-linux-musl
cargo build --release --target x86_64-unknown-linux-musl   # → target/…/release/usbvault

# Windows (Cross-Build von Linux; braucht mingw-w64)
rustup target add x86_64-pc-windows-gnu
cargo build --release --target x86_64-pc-windows-gnu       # → usbvault.exe
```

`ui/dist/index.html` ist im Repo eingecheckt, `cargo build` funktioniert also auch ohne Node, solange du die Oberfläche nicht änderst.

Tests und Prüfungen:

```bash
cargo test                 # Rust: Krypto, Tresor, Papierkorb, Sicherungen, bw-Anbindung …
cd ui && npm test          # Importer und TOTP
cd ui && npm run lint
```

Entwicklung: Mit `USBVAULT_DIR=/tmp/test/vault USBVAULT_ALLOW_ANY_DRIVE=1 cargo run` startest du einen Test-Tresor außerhalb eines Sticks. Die Variable `USBVAULT_ALLOW_ANY_DRIVE` schaltet die Laufwerkprüfung ab und ist nur für Tests gedacht.

Aufbau:

```
src/main.rs      Server, Tresor-Format, Einträge, Sicherungen, API
src/bw.rs        Anbindung an das Bitwarden-CLI
src/drive.rs     Erkennung von USB-Sticks (nur dort darf ein Tresor entstehen)
src/net.rs       Zugriff im Netzwerk: private Adressen, Host-Prüfung, selbstsigniertes Zertifikat
src/peer.rs      Prüfung, dass die Verbindung vom eigenen Benutzer kommt (Linux)
src/setup.rs     Stick einrichten (formatieren, Programm kopieren)
ui/src/          React-Oberfläche, Importer (importers.ts), TOTP (totp.ts), QR (qr.ts)
assets/          START-HIER.html für den Stick
```

## Mitmachen, Fehler melden, Änderungen

- Fehler und Wünsche: [Issues](https://github.com/7ucg/usbvault/issues)
- Was sich geändert hat: [CHANGELOG.md](CHANGELOG.md)
- Das Tool zeigt dieselben Links unter **Einstellungen → Über USB Vault**.
- Pull Requests sind willkommen. Bitte mit Tests (`cargo test`, `npm test`) und ohne Abhängigkeiten, die nicht nötig sind.

Lizenz: [MIT](LICENSE).
