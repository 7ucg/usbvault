# Änderungen

Alle nennenswerten Änderungen an USB Vault. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).
Anleitung und Überblick: [README](README.md) · Quellcode: [github.com/7ucg/usbvault](https://github.com/7ucg/usbvault)

## [Unveröffentlicht]

## [0.2.0] – 2026-12-15

### Neu
- **Authenticator-Bereich:** Live-2FA-Codes aller Einträge, Hinzufügen per QR-Bild (Datei, Drag & Drop, `Strg+V`), von Hand oder per Import (Aegis, 2FAS, Raivo, Bitwarden Authenticator, Google „Konten übertragen“, `otpauth://`-Listen). Doppelte Secrets werden erkannt.
- **Übersichtsseite** mit Schnellstart, Zählern, Sicherheitswert (schwach, doppelt, alt), Sicherungsstatus und zuletzt geänderten Einträgen.
- **Schnellsuche** (`Strg+K`) und Tastenkürzel (`/`, `n`, `j`/`k`, `Strg+S`, `?`).
- **Papierkorb** mit „Rückgängig“; Gelöschtes wird nach 30 Tagen endgültig entfernt.
- **Passwort-Verlauf** (letzte 10) und Änderungszeit pro Eintrag.
- **Neue Typen:** Passkey, VPN (WireGuard/OpenVPN), Authenticator, Anwendung, Karte (Prüfsumme, Marke), WLAN (mit QR-Code).
- **Sicherungen** erstellen, zurückspielen und löschen; vor dem Zurückspielen wird der aktuelle Stand automatisch gesichert.
- **Recovery-Key erneuern.** Der Schlüsselkopf wird in alle Sicherungen auf dem Stick übernommen, damit alte Schlüssel dort ungültig werden.
- **Import markieren** (`import-<Datum>`) und komplett rückgängig machen.
- **Bitwarden-Anbindung** über das offizielle `bw`-CLI mit drei Anmeldewegen (API-Schlüssel, E-Mail + Passwort mit Zwei-Faktor-/Gerätecode, SSO). Die Anmeldung lässt sich verschlüsselt im Tresor merken.
- **Passwort-Generator**, Geräteerkennung (Windows, Linux, macOS, Android, iOS), Export als Bitwarden-JSON, Authenticator-JSON und `otpauth://`-Liste.
- **Über USB Vault** in den Einstellungen mit Version und Links zum Repository.
- README, Changelog, MIT-Lizenz und erweiterte `.gitignore`.

### Geändert
- Oberfläche neu aufgebaut: Sortierung, Gesundheits-Punkte in der Liste, Auto-Sperre-Countdown, Warnung bei ungespeicherten Änderungen, Geheimnisse werden nach 20 s verborgen, besseres Handy-Layout.

### Behoben
- Bitwarden-Anmeldung: kein erneuter Code-Versand mehr beim Eingeben des Codes (interaktive Sitzung statt `--nointeraction`).
- `bw serve` wird auf `127.0.0.1` gestartet (war nur über IPv6 erreichbar).
- Handy-Layout: Panel lief über den Rand.

### Sicherheit
- Eigener Arbeitsordner für das `bw`-CLI (Rechte 0700, wird beim Beenden gelöscht); Master-Passwort geht nur an einen Listener des eigenen Benutzers (fail closed).
- Die Benutzerprüfung der Verbindung (Linux) behandelt unbekannte Besitzer als fremd und akzeptiert nur Loopback-Adressen.

## [0.1.0] – 2026-12-15

Erste Version.

### Neu
- Verschlüsselter, tragbarer Tresor: Argon2id für das Master-Passwort, zufälliger Tresorschlüssel, XChaCha20-Poly1305 mit Zusatzdaten, Kompression, Recovery-Key.
- Rust-Programm mit React-Oberfläche auf `127.0.0.1` (fester Port 47831, ein Exemplar pro Tresor), alles per Oberfläche bedienbar.
- Einträge: Logins, Notizen, beliebige Dateien.
- **Import** aus Bitwarden, Google/Chrome/Edge, Firefox, LastPass, 1Password, KeePass/KeePassXC, Proton Pass, Dashlane und beliebigen CSV/JSON-Listen.
- **Stick einrichten** per Oberfläche (formatieren, Programm kopieren).
- Der Tresor entsteht **nur auf USB-Sticks**, nie auf SSD, HDD oder Netzlaufwerk.

### Sicherheit
- Origin- und Host-Prüfung, Pflicht-Header bei Schreibzugriffen, Cookie `HttpOnly`/`SameSite=Strict`, Größenlimits.
