// Lokale Anbindung an das Bitwarden-CLI (`bw serve`, Vault Management API, Standard-Port 8087): nur LESEN, nur Loopback.
// Der Browser darf `bw serve` nicht direkt ansprechen (es blockiert Anfragen mit Origin-Header), daher ruft unser Server es auf.
// Hinweis: Die Endpunkte (/status, /unlock, /sync, /list/object/items|folders) folgen der veröffentlichten Vault Management API,
// wurden hier aber nur gegen einen Nachbau getestet, nicht gegen ein echtes Bitwarden.
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::Duration,
};

/// Das Bitwarden-CLI: zuerst neben dem Programm (tools/bw, tragbar auf dem Stick), sonst das im System-PATH.
pub struct Cli {
    pub path: PathBuf,
    pub bundled: bool,
}

pub fn find_cli(exe_dir: Option<&Path>) -> Cli {
    let name = format!("bw{}", std::env::consts::EXE_SUFFIX);
    if let Some(d) = exe_dir {
        for p in [d.join("tools").join(&name), d.join(&name)] {
            if p.is_file() {
                return Cli {
                    path: p,
                    bundled: true,
                };
            }
        }
    }
    Cli {
        path: PathBuf::from(name),
        bundled: false,
    }
}

/// Startet `bw`. Das mitgelieferte CLI legt seine Daten auf dem Stick ab (BITWARDENCLI_APPDATA_DIR), nicht auf dem fremden Rechner.
pub fn command(cli: &Cli, data_dir: &Path) -> Command {
    let mut c = Command::new(&cli.path);
    if cli.bundled {
        let _ = std::fs::create_dir_all(data_dir);
        c.env("BITWARDENCLI_APPDATA_DIR", data_dir);
    }
    c
}

/// Nur http(s)-Adressen ohne Leerzeichen/Steuerzeichen (landet als Argument bei `bw config server`).
/// Der Host wird exakt geprüft: `http://` nur für die eigene Maschine, sonst würde ein Präfix wie
/// `http://127.0.0.1.evil.example` fälschlich durchgehen.
pub fn valid_server(s: &str) -> bool {
    if s.len() >= 200 || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let (https, rest) = if let Some(r) = s.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = s.strip_prefix("http://") {
        (false, r)
    } else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let hostname = host.split(':').next().unwrap_or("");
    if hostname.is_empty()
        || !hostname
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    {
        return false;
    }
    https || hostname == "localhost" || hostname == "127.0.0.1"
}

/// E-Mail-Adresse für `bw login <email>`: keine Leerzeichen/Steuerzeichen, kein führendes '-' (Argument-Einschleusung).
pub fn valid_email(s: &str) -> bool {
    s.len() < 200
        && s.contains('@')
        && !s.starts_with('-')
        && !s.chars().any(|c| c.is_whitespace() || c.is_control())
}
/// Zwei-Faktor-Art: leer = keine, 0 = Authenticator-App, 1 = E-Mail, 3 = YubiKey (FIDO2/Duo kann das CLI nicht, dafür gibt es den API-Schlüssel).
pub fn valid_method(s: &str) -> bool {
    s.is_empty() || ["0", "1", "3"].contains(&s)
}
/// Ein Code ohne Zwei-Faktor-Art ist unzulässig: bw wertet ihn dann nicht aus, startet den Anmeldeweg neu und verschickt eine NEUE E-Mail
/// (der zuvor eingetippte Code wird damit ungültig).
pub fn code_needs_method(method: &str, code: &str) -> bool {
    !code.is_empty() && method.is_empty()
}
pub fn valid_code(s: &str) -> bool {
    s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric())
}
/// SSO-Organisationskennung (leer = bw fragt nicht nach, nutzt die gespeicherte).
pub fn valid_identifier(s: &str) -> bool {
    s.len() <= 100
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

// ---------- Interaktive Anmeldesitzung (E-Mail + Passwort) ----------
// Für die Bestätigung eines neuen Geräts gibt es im bw KEINEN Parameter: der Code wird nur über eine interaktive Eingabe gelesen,
// und Bitwarden verschickt bei jedem Anmeldeversuch eine neue E-Mail. Darum bleibt EIN bw-Prozess offen, wir erkennen die
// Aufforderung in seiner Ausgabe und schreiben den Code in dieselbe Sitzung (so entsteht genau eine E-Mail).

/// Entfernt Terminal-Steuersequenzen (Farben, Cursor) aus der bw-Ausgabe.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\x1b' {
            if it.next_if_eq(&'[').is_some() {
                while it.next_if(|d| !d.is_ascii_alphabetic()).is_some() {}
                it.next(); // Endbuchstabe
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Letzte aussagekräftige Zeile (ohne Aufforderungen und Stacktrace-Zeilen), höchstens 200 Zeichen.
pub fn last_message(text: &str) -> String {
    text.replace('\r', "\n")
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| {
            !l.is_empty()
                && !l.starts_with("at ")
                && !l.contains("Enter OTP")
                && !l.contains("Two-step login code")
                && !l.contains("BW_SESSION")
        })
        .unwrap_or("")
        .chars()
        .take(200)
        .collect()
}

#[derive(Debug, PartialEq)]
pub enum PwState {
    Running,
    /// bw wartet auf einen Code: "device" = Bestätigung eines neuen Geräts, "twofactor" = Zwei-Faktor-Code
    NeedsCode(&'static str),
    /// Prozess beendet: (Erfolg, Meldung)
    Done(bool, String),
}

pub struct PwSession {
    child: std::process::Child,
    stdin: Option<std::process::ChildStdin>,
    out: Arc<Mutex<String>>,
    answered: usize, // so viel Ausgabe gehörte zu bereits beantworteten Aufforderungen
}

impl PwSession {
    pub fn start(mut cmd: Command) -> std::io::Result<PwSession> {
        use std::process::Stdio;
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn()?;
        let out = Arc::new(Mutex::new(String::new()));
        let streams: [Option<Box<dyn Read + Send>>; 2] = [
            child
                .stdout
                .take()
                .map(|s| Box::new(s) as Box<dyn Read + Send>),
            child
                .stderr
                .take()
                .map(|s| Box::new(s) as Box<dyn Read + Send>),
        ];
        for mut s in streams.into_iter().flatten() {
            let out = out.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                while let Ok(n) = s.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    if let Ok(mut o) = out.lock() {
                        if o.len() < 256 * 1024 {
                            o.push_str(&String::from_utf8_lossy(&buf[..n]));
                        }
                    }
                }
            });
        }
        let stdin = child.stdin.take();
        Ok(PwSession {
            child,
            stdin,
            out,
            answered: 0,
        })
    }

    fn text(&self) -> String {
        self.out.lock().map(|o| o.clone()).unwrap_or_default()
    }

    pub fn poll(&mut self) -> PwState {
        if let Ok(Some(status)) = self.child.try_wait() {
            std::thread::sleep(Duration::from_millis(150)); // restliche Ausgabe einsammeln
            let msg = last_message(&strip_ansi(&self.text()));
            return PwState::Done(
                status.success(),
                if status.success() {
                    "You are logged in!".into()
                } else {
                    msg
                },
            );
        }
        let raw = self.text();
        let new = strip_ansi(raw.get(self.answered..).unwrap_or(""));
        if new.contains("Two-step login method:") {
            self.kill(); // Listenauswahl lässt sich ohne Terminal nicht bedienen
            return PwState::Done(false, "Bitte die Zwei-Faktor-Art wählen (E-Mail-Code oder Authenticator-App) und erneut anmelden.".into());
        }
        if new.contains("New device verification required") {
            PwState::NeedsCode("device")
        } else if new.contains("Two-step login code") {
            PwState::NeedsCode("twofactor")
        } else {
            PwState::Running
        }
    }

    /// Schreibt den Code als Zeile in die laufende Sitzung (die E-Mail wurde schon verschickt, es kommt keine zweite).
    pub fn send_code(&mut self, code: &str) -> Result<(), String> {
        let stdin = self.stdin.as_mut().ok_or("keine laufende Anmeldung")?;
        writeln!(stdin, "{code}")
            .and_then(|_| stdin.flush())
            .map_err(|e| e.to_string())?;
        self.answered = self.text().len();
        Ok(())
    }

    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Wartet, bis `bw serve` auf 127.0.0.1:`port` antwortet (bis `timeout`). Endet der Prozess vorher, ist das ein Fehler.
pub fn wait_listening(
    port: u16,
    child: &mut std::process::Child,
    timeout: Duration,
) -> Result<(), String> {
    let end = std::time::Instant::now() + timeout;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            return Err(
                "bw serve hat sich sofort beendet (nicht angemeldet oder Port belegt?).".into(),
            );
        }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() {
            return Ok(());
        }
        if std::time::Instant::now() >= end {
            return Err(format!(
                "bw serve hat nach {} s nicht auf 127.0.0.1:{port} geantwortet.",
                timeout.as_secs()
            ));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

// ---------- Anmeldezustand von bw sichern/wiederherstellen (landet verschlüsselt im Tresor) ----------

/// Packt alle Dateien (flach) des bw-Datenordners in ein JSON {name: hex}. Höchstens 20 MB.
pub fn pack_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let mut map = std::collections::BTreeMap::new();
    let mut total = 0usize;
    for e in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type().is_ok_and(|t| t.is_file()) || name == "sso.log" {
            continue;
        }
        let data = std::fs::read(e.path()).map_err(|e| e.to_string())?;
        total += data.len();
        if total > 20 << 20 {
            return Err("bw-Zustand zu groß".into());
        }
        map.insert(name, hex::encode(data));
    }
    serde_json::to_vec(&map).map_err(|e| e.to_string())
}

/// Stellt die Dateien wieder her. Namen mit Pfadtrennern oder "." / ".." werden abgelehnt (Path-Traversal).
pub fn unpack_dir(bytes: &[u8], dir: &Path) -> Result<(), String> {
    let map: std::collections::BTreeMap<String, String> =
        serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    for name in map.keys() {
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
            return Err(format!("unzulässiger Dateiname: {name}"));
        }
    }
    for (name, h) in map {
        let data = hex::decode(h).map_err(|e| e.to_string())?;
        let p = dir.join(&name);
        std::fs::write(&p, data).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
        }
    }
    Ok(())
}

const MAX_RESPONSE: usize = 64 << 20;

/// Nur unprivilegierte Ports (kein Zugriff auf Systemdienste).
pub fn valid_port(p: u16) -> bool {
    p >= 1024
}

/// Dekodiert einen "Transfer-Encoding: chunked"-Rumpf.
fn dechunk(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = vec![];
    loop {
        let nl = b.windows(2).position(|w| w == b"\r\n")?;
        let size = usize::from_str_radix(
            std::str::from_utf8(&b[..nl])
                .ok()?
                .split(';')
                .next()?
                .trim(),
            16,
        )
        .ok()?;
        b = &b[nl + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(b.get(..size)?);
        b = b.get(size + 2..)?;
    }
}

/// Einfacher HTTP/1.1-Aufruf an 127.0.0.1:`port`. Liefert (Statuscode, Rumpf).
pub fn call(
    port: u16,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(2))
        .map_err(|_| format!("`bw serve` ist auf Port {port} nicht erreichbar. Starte es mit: bw serve --hostname 127.0.0.1 --port {port} (ohne --hostname lauscht es oft nur auf IPv6 und ist dann nicht erreichbar)."))?;
    // Erst den Besitzer genau dieser Verbindung prüfen, dann senden: kein Passwort an einen Prozess eines anderen Benutzers
    let client_port = s.local_addr().map(|a| a.port()).unwrap_or(0);
    if !crate::peer::peer_is_me(port, client_port, Duration::from_secs(2)) {
        return Err("Der Prozess auf diesem Port gehört nicht deinem Benutzer (oder konnte nicht geprüft werden). Es werden keine Daten gesendet.".into());
    }
    s.set_read_timeout(Some(Duration::from_secs(60))).ok();
    let payload = body.unwrap_or("");
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: application/json\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw = vec![];
    s.take(MAX_RESPONSE as u64)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or("ungültige Antwort von bw serve")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .ok_or("ungültiger Statuscode")?;
    let rest = &raw[split + 4..];
    let chunked = head.lines().any(|l| {
        l.to_ascii_lowercase().starts_with("transfer-encoding:")
            && l.to_ascii_lowercase().contains("chunked")
    });
    let body = if chunked {
        dechunk(rest).ok_or("ungültige Chunk-Antwort")?
    } else {
        rest.to_vec()
    };
    Ok((status, String::from_utf8_lossy(&body).to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_bodies_are_decoded() {
        assert_eq!(
            dechunk(b"5\r\nhello\r\n6;ext=1\r\n world\r\n0\r\n\r\n").unwrap(),
            b"hello world"
        );
        assert_eq!(dechunk(b"0\r\n\r\n").unwrap(), b"");
        assert!(dechunk(b"zz\r\nabc").is_none(), "kaputte Größe");
        assert!(dechunk(b"9\r\nkurz\r\n").is_none(), "zu kurz");
    }

    #[test]
    fn finds_cli_next_to_program_and_validates_server() {
        let d = std::env::temp_dir().join(format!("uv-cli-{}", std::process::id()));
        std::fs::create_dir_all(d.join("tools")).unwrap();
        assert!(!find_cli(Some(&d)).bundled, "nichts da → System-PATH");
        let name = format!("bw{}", std::env::consts::EXE_SUFFIX);
        std::fs::write(d.join("tools").join(&name), b"x").unwrap();
        let c = find_cli(Some(&d));
        assert!(c.bundled && c.path.ends_with(format!("tools/{name}")));
        let _ = std::fs::remove_dir_all(&d);
        assert!(
            valid_server("https://vault.bitwarden.eu") && valid_server("http://localhost:8080")
        );
        assert!(
            !valid_server("ftp://x")
                && !valid_server("https://a b")
                && !valid_server("https://x\n--evil")
                && !valid_server("http://evil.example")
                && !valid_server("http://127.0.0.1.evil.example")
                && !valid_server("http://localhost.evil.example")
        );
    }

    #[test]
    fn login_inputs_are_validated() {
        assert!(
            valid_email("a@b.de")
                && !valid_email("ab.de")
                && !valid_email("-x@b.de")
                && !valid_email("a b@c.de")
                && !valid_email("a@b\n.de")
        );
        assert!(
            valid_method("")
                && valid_method("0")
                && valid_method("1")
                && valid_method("3")
                && !valid_method("2")
                && !valid_method("1 --evil")
        );
        assert!(
            valid_code("") && valid_code("249213") && !valid_code("12 34") && !valid_code("--x")
        );
        assert!(
            valid_identifier("")
                && valid_identifier("meine-firma_1")
                && !valid_identifier("-evil")
                && !valid_identifier("a b")
                && !valid_identifier("a/b")
        );
    }

    #[test]
    fn strips_ansi_and_picks_last_message() {
        assert_eq!(
            strip_ansi("\x1b[32m?\x1b[39m Code \x1b[2K\x1b[1G ok"),
            "? Code  ok"
        );
        let t = "? New device verification required. Enter OTP sent to login email: 1\nInvalid New Device OTP\n    at Foo (bw.js:1)\n";
        assert_eq!(last_message(t), "Invalid New Device OTP");
    }

    #[cfg(unix)]
    fn fake_bw(body: &str) -> Command {
        use std::os::unix::fs::PermissionsExt;
        let p = std::env::temp_dir().join(format!("fakebw-{}-{}", std::process::id(), body.len()));
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        Command::new(p)
    }

    #[cfg(unix)]
    fn wait_for(s: &mut PwSession, want: impl Fn(&PwState) -> bool) -> PwState {
        for _ in 0..100 {
            let st = s.poll();
            if want(&st) {
                return st;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        s.poll()
    }

    #[cfg(unix)]
    #[test]
    fn session_asks_for_code_then_logs_in_with_one_process() {
        // wie bw: Aufforderung auf stderr, liest EINE Zeile von stdin, meldet Erfolg nur beim richtigen Code
        let mut s = PwSession::start(fake_bw("echo 'New device verification required. Enter OTP sent to login email:' >&2; read c; [ \"$c\" = 123456 ] && echo 'You are logged in!' || { echo 'Invalid New Device OTP' >&2; exit 1; }")).unwrap();
        assert_eq!(
            wait_for(&mut s, |x| matches!(x, PwState::NeedsCode(_))),
            PwState::NeedsCode("device")
        );
        s.send_code("123456").unwrap();
        assert_eq!(
            wait_for(&mut s, |x| matches!(x, PwState::Done(..))),
            PwState::Done(true, "You are logged in!".into())
        );
    }

    #[cfg(unix)]
    #[test]
    fn session_reports_wrong_code_and_unanswerable_method_list() {
        let mut s = PwSession::start(fake_bw(
            "echo 'Two-step login code:' >&2; read c; echo 'Invalid code' >&2; exit 1",
        ))
        .unwrap();
        assert_eq!(
            wait_for(&mut s, |x| matches!(x, PwState::NeedsCode(_))),
            PwState::NeedsCode("twofactor")
        );
        s.send_code("000000").unwrap();
        assert_eq!(
            wait_for(&mut s, |x| matches!(x, PwState::Done(..))),
            PwState::Done(false, "Invalid code".into())
        );
        let mut m =
            PwSession::start(fake_bw("echo 'Two-step login method:' >&2; sleep 30")).unwrap();
        let st = wait_for(&mut m, |x| matches!(x, PwState::Done(..)));
        assert!(
            matches!(st, PwState::Done(false, ref t) if t.contains("Zwei-Faktor-Art")),
            "{st:?}"
        );
    }

    #[test]
    fn state_dir_roundtrip_and_traversal_is_rejected() {
        let t = std::env::temp_dir().join(format!("uv-state-{}", std::process::id()));
        let (a, c) = (t.join("a"), t.join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&c).unwrap();
        std::fs::write(a.join("data.json"), b"{\"x\":1}").unwrap();
        std::fs::write(a.join("sso.log"), b"nicht sichern").unwrap();
        std::fs::create_dir_all(a.join("unterordner")).unwrap(); // Unterordner werden übersprungen
        let packed = pack_dir(&a).unwrap();
        assert!(!String::from_utf8_lossy(&packed).contains("sso.log"));
        unpack_dir(&packed, &c).unwrap();
        assert_eq!(std::fs::read(c.join("data.json")).unwrap(), b"{\"x\":1}");
        assert!(!c.join("sso.log").exists());
        for bad in ["../evil", "a/b", "..", ""] {
            let j = serde_json::json!({ bad: "00" }).to_string();
            assert!(unpack_dir(j.as_bytes(), &c).is_err(), "{bad}");
        }
        assert!(!t.join("evil").exists());
        let _ = std::fs::remove_dir_all(&t);
    }

    #[cfg(unix)]
    #[test]
    fn wait_listening_detects_late_listener_and_dead_process() {
        use std::net::TcpListener;
        let free = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = free.local_addr().unwrap().port();
        drop(free);
        let mut alive = Command::new("sleep").arg("5").spawn().unwrap();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600)); // bw braucht einen Moment, bis es lauscht
            let l = TcpListener::bind(("127.0.0.1", port)).unwrap();
            let _ = l.accept();
        });
        assert!(wait_listening(port, &mut alive, Duration::from_secs(5)).is_ok());
        let _ = alive.kill();
        let _ = alive.wait();
        drop(t);
        let mut dead = Command::new("true").spawn().unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert!(
            wait_listening(1, &mut dead, Duration::from_secs(1))
                .unwrap_err()
                .contains("beendet")
        );
    }

    #[test]
    fn only_unprivileged_ports() {
        assert!(!valid_port(22) && !valid_port(80) && valid_port(8087));
    }

    #[test]
    fn talks_to_a_local_server_and_reports_missing_one() {
        use std::net::TcpListener;
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = c.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            assert!(
                req.starts_with("POST /unlock HTTP/1.1")
                    && req.contains("Host: localhost:")
                    && !req.to_lowercase().contains("origin:")
            );
            c.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n").unwrap();
        });
        let (code, body) = call(port, "POST", "/unlock", Some("{\"password\":\"x\"}")).unwrap();
        t.join().unwrap();
        assert_eq!((code, body.as_str()), (200, "{\"a\":1}"));
        assert!(
            call(port, "GET", "/status", None)
                .unwrap_err()
                .contains("nicht erreichbar")
        );
    }
}
