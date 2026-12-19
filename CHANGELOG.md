# Änderungen

Alle nennenswerten Änderungen an USB Vault. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).
Anleitung und Überblick: [README](README.md) · Quellcode: [github.com/7ucg/usbvault](https://github.com/7ucg/usbvault)

## [Unveröffentlicht]

### Sicherheit
- **DoS über `Content-Length` behoben (kritisch):** Ein einzelner HTTP-Request mit riesigem `Content-Length` konnte den Prozess abbrechen (Speicher-Allokation im `Drop` von `tiny_http`). `tiny_http` liegt jetzt gepatcht als `vendor/tiny_http` bei (feste Puffergröße; tiny-http Issue #252). Gilt für Gerät und Netzwerk-Modus.
- **TLS-Kette im Netzwerk-Modus aktualisiert:** `rustls` 0.20 → 0.23 und `rcgen` 0.11 → 0.13 (behebt RUSTSEC-2024-0336, RUSTSEC-2025-0009, RUSTSEC-2026-0349; `cargo audit` ist wieder sauber). Anbieter: ring (keine C/NASM-Toolchain nötig).
- **Fehlversuche im Netzwerk werden je Quell-IP gezählt:** Ein Angreifer im WLAN kann den legitimen Netzwerk-Nutzer nicht mehr aussperren (bisher ein gemeinsamer Zähler für alle Netzwerk-Clients).
- **CSP:** `frame-ancestors 'none'` ergänzt (kein Clickjacking durch fremde Seiten).
- **Bitwarden-Serveradresse** wird exakt geprüft (`http://127.0.0.1.evil.example` wird jetzt abgelehnt).
- **Argon2-Parameter aus `vault.json`** werden auf plausible Werte geprüft (ein manipulierter Stick führt nicht mehr zum Absturz).
- Über das Netzwerk liefert `/api/state` ohne Sitzung keine Laufwerksdaten mehr.

### Behoben
- **Sicherungsnamen** bekommen ein Zufallssuffix. Zwei Sicherungen in derselben Sekunde überschreiben sich nicht mehr; das Sicherheitsnetz beim Zurückspielen zerstört die Quelle nicht mehr (stiller Datenverlust behoben).
- `POST /api/item` übernimmt `deleted`/`history`/`mtime` nicht mehr vom Client (kein direkter Papierkorb-Eintrag, kein gefälschter Verlauf).
- Der Geräte-Port begrenzt gleichzeitige Verbindungen (lokale Ressourcen-Erschöpfung).

### Neu
- Anleitung **Automatisch starten beim Einstecken** (README): Linux per systemd-Benutzerdienst und udisks ohne Root (nur für die UUID des eigenen Sticks), Windows per Startordner oder Aufgabenplanung.
- **Datei-Viewer und Editor:** Textdateien (txt, md, json, log, conf …) ansehen und bearbeiten, CSV/TSV als Tabelle (sortieren, suchen, bearbeiten, Zeilen/Spalten hinzufügen und löschen), PDF seitenweise mit Zoom und „Text kopieren“ (pdf.js, lokal im Browser). „Neue Textdatei“ und „Neue Tabelle (CSV)“ im Neu-Menü. Beim Speichern bleiben Trennzeichen, Zeilenende und Anführungszeichen-Regeln der CSV erhalten.
- Anleitung für **Microsoft**: Edge-/Authenticator-Passwörter (CSV) und Microsoft Authenticator (kein Export, mit Schritten zum Neu-Einrichten für privates und Geschäftskonto); Authy getrennt.
- **QR-Scanner mit Kamera** im Authenticator (Handy: Rückkamera, am Handy standardmäßig geöffnet). Mehrere Codes nacheinander möglich, doppelte werden erkannt, Bilder bleiben im Browser.
- **Zugriff im Netzwerk** (optional, Einstellungen): Der Tresor lässt sich per HTTPS im WLAN/LAN von Handy, Tablet und anderen Rechnern öffnen. Selbstsigniertes Zertifikat (verschlüsselt im Tresor gespeichert, Fingerabdruck und QR-Code in der Oberfläche), nur Clients aus privaten Netzen, Host-Prüfung gegen DNS-Rebinding, mehrere Sitzungen gleichzeitig, Brute-Force-Bremse (getrennt für Gerät und Netzwerk). Kein Beenden, Stick-Einrichten, Bitwarden oder Tresor-Anlegen über das Netzwerk. Standardmäßig aus. Einfaches `http://` auf dem Netzwerk-Port wird auf `https://` umgeleitet (statt einer leeren Antwort). Die Wartezeit nach Fehlversuchen wächst bis 17 Minuten; Fehlversuche aus dem Netzwerk werden am Gerät mit Absenderadresse angezeigt. Erkennt das Programm UFW oder firewalld, öffnet ein Knopf den Port (mit Passwortabfrage des Systems; bei UFW nur für das Heimnetz, bei firewalld bis zum Neustart).
- **Anleitung** in der App (linke Leiste, Schnellsuche): erklärt Erste Schritte, Import, Authenticator, Einträge, Sicherheitscheck, Sicherungen, Bitwarden, andere Geräte und Datenschutz.
- **Import-Anleitungen:** Unter „Import & Export“ und in der Anleitung wählst du deine alte App und bekommst die Export-Schritte (Bitwarden, LastPass, 1Password, KeePass, Proton Pass, Dashlane, Google/Chrome/Edge, Firefox, Apple Passwörter, Google Authenticator, Aegis, 2FAS, Bitwarden Authenticator, Raivo, Microsoft Authenticator/Authy, WireGuard/OpenVPN, Passkeys).
- Import erkennt **Apple Passwörter** (CSV) als eigene Quelle.

### Behoben
- Import: RoboForm-Spalte `Pwd` und deutsche Spaltennamen (`Titel`, `Kennwort`, `Bezeichnung`) werden erkannt; vorher blieb das Passwort leer.
- Apple-Passwörter-CSV wurde als „1Password“ gemeldet.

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
